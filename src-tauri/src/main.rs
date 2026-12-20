#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{
    error::Error,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Manager, Url, WebviewUrl, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

mod backend;
#[cfg(target_os = "macos")]
mod responses_key;
mod desktop_menu;
mod language;
use language::label;
#[cfg(target_os = "macos")]
mod sample_recorder;
mod window_diagnostics;
mod lifecycle;
use lifecycle::{defer_close, CloseState};
mod policy;
#[cfg(target_os = "macos")]
mod instance;
#[cfg(target_os = "macos")]
mod sample_snapshot;

struct Desktop {
    bridge_key: String,
    origin: String,
    #[cfg(target_os = "macos")]
    normal_profile: bool,
    #[cfg(target_os = "macos")]
    responses_key_busy: AtomicBool,
    awaiting_app_navigation: AtomicBool,
    startup_events: mpsc::Sender<StartupStage>,
    data_dir: PathBuf,
    initial_settings: Value,
    settings: Mutex<Value>,
    close: Mutex<CloseState>,
    backend: Mutex<Option<backend::Backend>>,
    #[cfg(debug_assertions)]
    smoke: bool,
}

fn read_json(file: &Path) -> Result<Option<Value>, Box<dyn Error>> {
    policy::permitted_location(file)?;
    match fs::read(file) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn read_profile_settings(profile: &Path, practice_defaults: Option<&Path>) -> Result<Value, Box<dyn Error>> {
    let mut settings = read_json(&profile.join("desktop-settings.json"))?;
    if settings.is_none() {
        if let Some(normal_profile) = practice_defaults {
            settings = read_json(&normal_profile.join("desktop-settings.json"))?;
            if let Some(inherited) = settings.as_mut().and_then(Value::as_object_mut) {
                inherited.remove("workDirectory");
            }
        }
    }
    let settings = settings.unwrap_or(json!({}));
    if !settings.is_object() {
        return Err("Invalid desktop settings file".into());
    }
    Ok(settings)
}

fn write_private_json(target: &Path, value: &Value) -> Result<(), String> {
    policy::permitted_location(target)?;
    let directory = target.parent().ok_or("Invalid desktop file")?;
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    let tmp = directory.join(format!(".desktop-{:016x}.tmp", u64::from_be_bytes(random)));
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp).map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), Box<dyn Error>> {
        file.write_all(&serde_json::to_vec_pretty(value)?)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, target)?;
        Ok(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&tmp);
        return Err(error.to_string());
    }
    Ok(())
}

impl Desktop {
    fn public_settings(&self, saved: &Value) -> Value {
        json!({
            "codexPath": saved["codexPath"].as_str().unwrap_or(""),
            "uiLanguage": saved["uiLanguage"].as_str().filter(|s| matches!(*s, "en" | "ja")),
            "workDirectory": saved["workDirectory"].as_str().unwrap_or(""),
            "restartRequired": (["codexPath", "workDirectory"].iter().any(|key| saved[*key] != self.initial_settings[*key]))
        })
    }

    fn set_setting(&self, key: &str, value: Option<String>) -> Result<Value, String> {
        self.set_setting_value(key, value.map(Value::String))
    }

    fn set_setting_value(&self, key: &str, value: Option<Value>) -> Result<Value, String> {
        let mut saved = self.settings.lock().map_err(|e| e.to_string())?;
        let mut next = saved.clone();
        let object = next.as_object_mut().ok_or("Invalid desktop settings")?;
        if let Some(value) = value {
            object.insert(key.into(), value);
        } else {
            object.remove(key);
        }
        write_private_json(&self.data_dir.join("desktop-settings.json"), &next)?;
        *saved = next;
        Ok(self.public_settings(&saved))
    }

    fn request(&self, action: &str, value: Value) -> Result<Value, String> {
        let guard = self.backend.lock().map_err(|e| e.to_string())?;
        guard
            .as_ref()
            .ok_or("Desktop backend has closed")?
            .request(action, value)
    }
}

// Both callers authorize the external navigation before passing it here.
async fn open_approved_external(app: &tauri::AppHandle, value: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if let Some(url) = policy::trusted_login_url(value) {
        return open_browser_login(url, false).await;
    }
    app.opener().open_url(value, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
async fn open_browser_login(url: Url, use_safari: bool) -> Result<(), String> {
    use block2::{DynBlock, RcBlock};
    use std::ffi::{c_char, CString};
    extern "C" {
        fn a2acraft_open_browser_login(
            address: *const c_char,
            use_safari: bool,
            finished: &DynBlock<dyn Fn(i32)>,
        );
    }
    let address = CString::new(url.as_str()).map_err(|_| "BROWSER_OPEN_FAILED")?;
    let (send, mut receive) = tauri::async_runtime::channel(1);
    {
        let finished = RcBlock::new(move |opened: i32| {
            let _ = send.try_send(opened != 0);
        });
        // AppKit retains the callback until LaunchServices completes the opening request.
        unsafe { a2acraft_open_browser_login(address.as_ptr(), use_safari, &finished) };
    }
    match receive.recv().await {
        Some(true) => Ok(()),
        _ => Err("BROWSER_OPEN_FAILED".into()),
    }
}

#[cfg(target_os = "macos")]
async fn focus_returned_chat(window: &WebviewWindow, url: &Url) -> Result<bool, String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn a2acraft_focus_returned_chat(view: *mut c_void, expected_url: *const c_char) -> bool;
    }
    let expected = CString::new(url.as_str()).map_err(|_| "Invalid return URL")?;
    let (send, mut result) = tauri::async_runtime::channel(1);
    window.with_webview(move |webview| {
        // AppKit checks the current document and window again on its main thread.
        let focused = unsafe { a2acraft_focus_returned_chat(webview.inner().cast(), expected.as_ptr()) };
        let _ = send.try_send(focused);
    }).map_err(|e| e.to_string())?;
    result.recv().await.ok_or_else(|| "Webview closed".into())
}

#[tauri::command]
async fn desktop_request(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, Desktop>,
    action: String,
    bridge_key: String,
    value: Value,
) -> Result<Value, String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main"
        || url.path() != "/"
        || bridge_key != state.bridge_key
        || state.awaiting_app_navigation.load(Ordering::SeqCst)
        || !policy::is_app_url(&url, &state.origin)
    {
        return Err("Desktop request rejected".into());
    }
    #[cfg(target_os = "macos")]
    if app.try_state::<sample_recorder::Recorder>().is_some() {
        if !sample_recorder::is_sample_url(&url, &state.origin) { return Err("Not the sample village".into()); }
        match action.as_str() {
            "sampleFrame" | "sampleDone" => return sample_recorder::request(window,action,value).await,
            "windowState" | "useLanguage" | "settingsRead" | "uiRead" | "uiSave" | "mapRead" | "mapSave" | "flushRegistered" | "flushComplete" | "startupReady" | "close" => {}
            _ => return Err("Unavailable in a fictional recording".into()),
        }
    }
    match action.as_str() {
        #[cfg(target_os = "macos")]
        "focusReturnedChat" => {
            if !state.normal_profile || !policy::is_first_app_url(&url, &state.origin, "?view=chat") {
                return Err("Desktop request rejected".into());
            }
            return Ok(Value::Bool(focus_returned_chat(&window, &url).await?));
        }
        #[cfg(debug_assertions)]
        "qaReport" if state.smoke => {
            println!("TAURI_QA {}", value);
        }
        "minimize" => window.minimize().map_err(|e| e.to_string())?,
        "toggleMaximize" => {
            if window.is_maximized().map_err(|e| e.to_string())? {
                window.unmaximize()
            } else {
                window.maximize()
            }
            .map_err(|e| e.to_string())?;
        }
        "close" => window.close().map_err(|e| e.to_string())?,
        "windowState" => {
            return Ok(json!({"maximized":window.is_maximized().map_err(|e|e.to_string())?}))
        }
        "openExternal" => {
            let url = value.as_str().ok_or("Invalid URL")?;
            if !policy::trusted_external(url) {
                let data = state.data_dir.join("data");
                let read = |name: &str| read_json(&data.join(name)).ok().flatten().unwrap_or(Value::Null);
                if !policy::registered_project_link(
                    url,
                    &read("world-artifacts.json"),
                    &read("projects.json"),
                ) && !policy::registered_handoff_link(url, &read("todos.json")) {
                    return Err("External URL rejected".into());
                }
            }
            open_approved_external(&app, url).await?;
        }
        #[cfg(target_os = "macos")]
        "openLoginInSafari" => {
            let url = value
                .as_str()
                .and_then(policy::trusted_login_url)
                .ok_or("External URL rejected")?;
            open_browser_login(url, true).await?;
            return Ok(Value::Bool(true));
        }
        "uiRead" | "uiSave" | "mapRead" | "mapSave" => return state.request(&action, value),
        "settingsSetLanguage" | "useLanguage" => {
            let lang = value.as_str().filter(|s| matches!(*s, "en" | "ja")).ok_or("Unsupported language")?;
            if action == "settingsSetLanguage" {
                state.set_setting("uiLanguage", Some(lang.to_owned()))?;
            }
            language::select(lang);
            desktop_menu::translate(&app).map_err(|e| e.to_string())?;
            return Ok(Value::Null);
        }
        "settingsChooseCodex" => {
            if let Some(file) = app
                .dialog()
                .file()
                .set_title(label("Codex 実行ファイルを選択", "Choose the Codex executable"))
                .blocking_pick_file()
            {
                let path = file.into_path().map_err(|e| e.to_string())?;
                policy::executable(&path)?;
                return state.set_setting(
                    "codexPath",
                    Some(path.to_str().ok_or("Invalid executable path")?.into()),
                );
            }
        }
        "settingsResetCodex" => return state.set_setting("codexPath", None),
        "settingsSetWorkspace" | "settingsChooseWorkspace" => {
            let chosen = if action == "settingsSetWorkspace" {
                Some(PathBuf::from(value.as_str().ok_or("Invalid workspace")?))
            } else {
                app.dialog()
                    .file()
                    .set_title(label("専用作業フォルダを選択", "Choose a dedicated workspace"))
                    .blocking_pick_folder()
                    .map(|p| p.into_path())
                    .transpose()
                    .map_err(|e| e.to_string())?
            };
            if let Some(path) = chosen {
                policy::permitted_location(&path)?;
                let result = state.request("prepareWorkspace", json!(path))?;
                return state.set_setting(
                    "workDirectory",
                    Some(result.as_str().ok_or("Invalid workspace")?.into()),
                );
            }
        }
        "settingsRead" => {}
        "flushRegistered" => {
            state.close.lock().map_err(|e| e.to_string())?.registered = true;
            let _ = state.startup_events.send(StartupStage::SaveListenerReady);
        }
        "startupReady" => {
            let _ = state.startup_events.send(StartupStage::RendererReady);
        }
        "flushComplete" => {
            if let Some(id) = value["id"].as_u64() {
                lifecycle::complete(&window, id, value["ok"] == true);
            }
        }
        _ => return Err("Unknown desktop action".into()),
    }
    if action.starts_with("settings") {
        let saved = state.settings.lock().map_err(|e| e.to_string())?;
        return Ok(state.public_settings(&saved));
    }
    Ok(json!({"ok":true}))
}

#[cfg(not(target_os = "macos"))]
// runtime-wry acknowledges the SetCookie message even when WebKit rejects
// the write. Verify the session before sending the first authenticated GET.
fn install_session(window: &WebviewWindow, token: String) -> Result<(), &'static str> {
    let window = window.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for _ in 0..3 {
            let cookie = tauri::webview::Cookie::build(("chat_ui_session", token.clone()))
                .domain("127.0.0.1")
                .path("/")
                .http_only(true)
                .same_site(tauri::webview::cookie::SameSite::Strict)
                .build();
            // This store belongs solely to the newly-created incognito window.
            // cookies_for_url filters IPv4 literals incorrectly on WKWebView.
            if window.set_cookie(cookie).is_ok()
                && window.cookies().is_ok_and(|cookies| {
                    cookies.iter().any(|c| {
                        c.name() == "chat_ui_session"
                            && c.value() == token
                            && c.domain() == Some("127.0.0.1")
                            && c.path() == Some("/")
                            && c.http_only() == Some(true)
                    })
                })
            {
                let _ = sender.send(true);
                return;
            }
            std::thread::sleep(Duration::from_millis(120));
        }
        let _ = sender.send(false);
    });
    match receiver.recv_timeout(Duration::from_secs(12)) {
        Ok(true) => Ok(()),
        _ => Err(label("アプリ専用の接続を確認できませんでした。A2ACraftをもう一度開いてください。", "Could not establish a private connection. Reopen A2ACraft to try again.")),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum StartupStage {
    LaunchRequested,
    BootstrapNavigation,
    BootstrapLoaded,
    AppNavigation,
    AppDocumentLoaded,
    SaveListenerReady,
    RendererReady,
}

fn await_renderer(events: mpsc::Receiver<StartupStage>) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut last = StartupStage::LaunchRequested;
    let mut save_ready = false;
    let mut screen_ready = false;
    while let Ok(stage) = events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        eprintln!("A2ACraft startup: {stage:?}");
        // Registration happens before the saved state and first view are loaded.
        // The two IPC callbacks may arrive in either order.
        save_ready |= stage == StartupStage::SaveListenerReady;
        screen_ready |= stage == StartupStage::RendererReady;
        if save_ready && screen_ready { return Ok(()); }
        last = last.max(stage);
    }
    Err(format!("{} ({last:?})", label("アプリ画面の起動を確認できませんでした。", "The app screen did not become ready.")))
}

#[cfg(test)]
mod startup_tests {
    use super::*;

    #[test]
    fn practice_inherits_preferences_without_using_the_normal_work_directory() {
        let mut suffix = [0u8; 8];
        getrandom::fill(&mut suffix).unwrap();
        let profile = std::env::temp_dir().canonicalize().unwrap()
            .join(format!("a2acraft-profile-{:016x}", u64::from_be_bytes(suffix)));
        let practice = profile.join("practice");
        fs::create_dir(&profile).unwrap();
        fs::create_dir(&practice).unwrap();

        let normal = json!({"uiLanguage":"en", "workDirectory":"/normal-work"});
        write_private_json(&profile.join("desktop-settings.json"), &normal).unwrap();
        assert_eq!(read_profile_settings(&practice, Some(&profile)).unwrap(), json!({"uiLanguage":"en"}));
        assert_eq!(read_profile_settings(&profile, None).unwrap(), normal);

        let custom = json!({"uiLanguage":"ja", "workDirectory":"/practice-work"});
        write_private_json(&practice.join("desktop-settings.json"), &custom).unwrap();
        assert_eq!(read_profile_settings(&practice, Some(&profile)).unwrap(), custom);
        fs::remove_dir_all(profile).unwrap();
    }

    #[test]
    fn startup_waits_for_both_the_save_listener_and_the_first_view() {
        use StartupStage::*;
        for stage in [AppDocumentLoaded, SaveListenerReady, RendererReady] {
            let (sent, events) = mpsc::channel();
            sent.send(stage).unwrap();
            sent.send(stage).unwrap();
            drop(sent);
            assert!(await_renderer(events).unwrap_err().contains(&format!("{stage:?}")));
        }
        for stages in [[SaveListenerReady, RendererReady], [RendererReady, SaveListenerReady]] {
            let (sent, events) = mpsc::channel();
            for stage in stages { sent.send(stage).unwrap(); }
            assert!(await_renderer(events).is_ok());
        }
    }
}

#[cfg(target_os = "macos")]
fn startup_cover(window: &WebviewWindow, status: Option<&'static str>) -> Result<(), String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn a2acraft_startup_cover(view: *mut c_void, status: *const c_char) -> bool;
    }
    let status = status.map(CString::new).transpose().map_err(|e| e.to_string())?;
    let (sent, result) = mpsc::sync_channel(1);
    window.with_webview(move |webview| {
        let text = status.as_ref().map_or(std::ptr::null(), |value| value.as_ptr());
        // The borrowed AppKit objects and status text only live for this call.
        let applied = unsafe { a2acraft_startup_cover(webview.inner().cast(), text) };
        let _ = sent.try_send(applied);
    }).map_err(|e| e.to_string())?;
    match result.recv_timeout(Duration::from_secs(10)) {
        Ok(true) => Ok(()),
        _ => Err(label("起動画面を表示できませんでした。", "Could not display the startup screen.").into()),
    }
}

#[cfg(target_os = "macos")]
fn request_launch_session(window: &WebviewWindow, url: &Url, proof: String) -> Result<(), String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn a2acraft_request_session(view: *mut c_void, url: *const c_char, proof: *const c_char) -> bool;
    }

    let address = CString::new(url.as_str()).map_err(|_| "Invalid startup address")?;
    let proof = CString::new(proof).map_err(|_| "Invalid launch proof")?;
    let (sent, result) = mpsc::sync_channel(1);
    window.with_webview(move |webview| {
        // The WKWebView lives on the main thread. loadRequest copies the NSURLRequest.
        let accepted = unsafe { a2acraft_request_session(webview.inner().cast(), address.as_ptr(), proof.as_ptr()) };
        let _ = sent.try_send(accepted);
    }).map_err(|e| e.to_string())?;
    match result.recv_timeout(Duration::from_secs(10)) {
        Ok(true) => Ok(()),
        _ => Err(label("WebKitで接続を開始できませんでした。", "WebKit could not start the session request.").into()),
    }
}

fn setup_desktop(app: &tauri::AppHandle) -> Result<(), Box<dyn Error>> {
    let demo = std::env::args().any(|arg| arg == "--demo");
    let practice = !demo && std::env::args().any(|arg| arg == "--practice");
    let base_dir = app.path().app_data_dir()?;
    #[cfg(debug_assertions)]
    let base_dir = std::env::var_os("CHAT_UI_TAURI_TEST_DIR")
        .map(PathBuf::from)
        .unwrap_or(base_dir);
    #[cfg(target_os = "macos")]
    let recording_profile = sample_recorder::fresh_profile(&std::env::args().skip(1).collect::<Vec<_>>())?;
    #[cfg(not(target_os = "macos"))]
    let recording_profile: Option<PathBuf> = None;
    let recording = recording_profile.is_some();
    let data_dir = if let Some(profile) = recording_profile {
        #[cfg(target_os = "macos")]
        app.manage(sample_recorder::Recorder::new(&profile));
        profile
    } else if demo {
        base_dir.join("demo")
    } else if practice {
        base_dir.join("practice")
    } else {
        base_dir.clone()
    };
    policy::permitted_location(&data_dir)?;
    fs::create_dir_all(&data_dir)?;
    #[cfg(target_os = "macos")]
    {
        let Some((lock, activations)) = instance::claim(&data_dir)? else {
            app.exit(0);
            return Ok(());
        };
        app.manage(lock);
        let handle = app.clone();
        activations.listen(move || reveal_main(&handle));
    }
    let settings = read_profile_settings(&data_dir, practice.then_some(base_dir.as_path()))?;
    #[cfg(target_os = "macos")]
    if settings["uiLanguage"].as_str().is_none() {
        extern "C" { fn a2acraft_prefers_japanese() -> bool; }
        // No renderer is available yet to negotiate the system language.
        if unsafe { a2acraft_prefers_japanese() } {
            language::select("ja");
            desktop_menu::translate(app)?;
        }
    }
    if let Some(lang) = settings["uiLanguage"].as_str() {
        language::select(lang);
        desktop_menu::translate(app)?;
    }
    #[cfg(debug_assertions)]
    let smoke = !demo
        && std::env::args().any(|arg| arg == "--smoke-test")
        && std::env::var_os("CHAT_UI_TAURI_TEST_DIR").is_some()
        && settings["codexPath"]
            .as_str()
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("CODEX_BIN").map(PathBuf::from))
            .is_some_and(|p| p.file_name().is_some_and(|n| n == "fake-codex.mjs"));
    let platform = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(windows) {
        "win32"
    } else {
        "linux"
    };
    let normal_profile = !practice && !demo && !recording;
    // The native bridge is only for the top-level application, never a resident document.
    let bridge_key = backend::session_secret()?;
    let script = include_str!("../bridge.js")
        .replace("__A2A_BRIDGE_KEY__", &bridge_key)
        .replace("__CHAT_UI_PLATFORM__", &serde_json::to_string(platform)?)
        .replace("__CHAT_UI_NORMAL_PROFILE__", if normal_profile { "true" } else { "false" })
        .replace(
            "__CHAT_UI_PRACTICE__",
            if practice { "true" } else { "false" },
        )
        .replace(
            "__CHAT_UI_VERSION__",
            &serde_json::to_string(&app.package_info().version.to_string())?,
        );
    #[cfg(debug_assertions)]
    let script = if smoke {
        script + &include_str!("../smoke.js").replace("__A2A_BRIDGE_KEY__", &bridge_key)
    } else {
        script
    };
    let script = if recording { String::from(include_str!("../sample-input-guard.js")) + &script } else { script };
    #[cfg(target_os = "macos")]
    let recording_query = sample_recorder::QUERY;
    #[cfg(not(target_os = "macos"))]
    let recording_query = "";
    let (launch_mode, query) = if recording {
        ("record", recording_query)
    } else if demo {
        ("demo", "?desktop=1&demo=1&village=sample&projects=sample&subagents=sample")
    } else {
        ("normal", "?desktop=1")
    };
    let navigation = app.clone();
    let (startup_events, wait_startup) = mpsc::channel();
    let handle = app.clone();
    let window =
        tauri::WebviewWindowBuilder::new(app, "main", WebviewUrl::App("desktop-startup.html".into()))
            .title(if demo {
                "A2ACraft · Demo"
            } else if practice {
                label("A2ACraft · 練習用の街", "A2ACraft · Practice Village")
            } else {
                "A2ACraft"
            })
            .inner_size(1280., 800.)
            .min_inner_size(920., 620.)
            .visible(!cfg!(target_os = "macos"))
            .incognito(true)
            .disable_drag_drop_handler()
            .initialization_script(script)
            .on_navigation(move |url| {
                if let Some(state) = navigation.try_state::<Desktop>() {
                    if state.awaiting_app_navigation.load(Ordering::SeqCst) {
                        if cfg!(target_os = "macos") && policy::is_session_start_url(url, &state.origin) {
                            let _ = state.startup_events.send(StartupStage::BootstrapNavigation);
                            return true;
                        }
                        if !policy::is_first_app_url(url, &state.origin, query) { return false; }
                        state.awaiting_app_navigation.store(false, Ordering::SeqCst);
                        let _ = state.startup_events.send(StartupStage::AppNavigation);
                    }
                    #[cfg(target_os = "macos")]
                    if recording { return sample_recorder::is_sample_url(url, &state.origin); }
                    return policy::is_app_url(url, &state.origin);
                }
                policy::is_startup_url(url)
            })
            .on_page_load(move |window, payload| {
                if payload.event() != tauri::webview::PageLoadEvent::Finished { return; }
                if let Some(state) = window.try_state::<Desktop>() {
                    let stage = if policy::is_session_start_url(payload.url(), &state.origin) {
                        StartupStage::BootstrapLoaded
                    } else if policy::is_first_app_url(payload.url(), &state.origin, query) {
                        StartupStage::AppDocumentLoaded
                    } else { return; };
                    let _ = state.startup_events.send(stage);
                }
            })
            .on_new_window(move |url, _| {
                if !recording && policy::trusted_external(url.as_str()) {
                    // WebKit needs its decision immediately; the approved URL opens outside the webview.
                    let app = handle.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = open_approved_external(&app, url.as_str()).await;
                    });
                }
                tauri::webview::NewWindowResponse::Deny
            })
            .on_download(|_, _| false)
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny)
            .build()?;
    #[cfg(target_os = "macos")]
    {
        startup_cover(&window, Some(label("保存した会話と地図を読み込んでいます…", "Loading your saved chats and map…")))?;
        window.show()?;
        let _ = window.set_focus();
    }
    let (backend, origin, credential, backend_exit) = backend::start(app, &data_dir, &settings, practice, demo, launch_mode)?;
    app.manage(Desktop {
        bridge_key,
        origin: origin.clone(),
        #[cfg(target_os = "macos")]
        normal_profile,
        #[cfg(target_os = "macos")]
        responses_key_busy: AtomicBool::new(false),
        awaiting_app_navigation: AtomicBool::new(true),
        startup_events,
        data_dir,
        initial_settings: settings.clone(),
        settings: Mutex::new(settings),
        close: Mutex::default(),
        backend: Mutex::new(Some(backend)),
        #[cfg(debug_assertions)]
        smoke,
    });
    app.add_capability(
        json!({"identifier":"desktop-session","windows":["main"],"local":false,
        "remote":{"urls":[format!("{origin}/")]},"permissions":["allow-desktop-request"]})
        .to_string(),
    )?;
    crate::desktop_menu::restore_preferences(&window)?;
    #[cfg(target_os = "macos")]
    startup_cover(&window, Some(label("作業画面を開いています…", "Opening your workspace…")))?;
    #[cfg(target_os = "macos")]
    request_launch_session(&window, &Url::parse(&format!("{origin}{}", policy::SESSION_START_PATH))?, credential)?;
    #[cfg(not(target_os = "macos"))]
    {
        install_session(&window, credential)?;
        window.navigate(Url::parse(&format!("{origin}/{query}"))?)?;
    }
    await_renderer(wait_startup)?;
    #[cfg(target_os = "macos")]
    startup_cover(&window, None)?;
    #[cfg(target_os = "macos")]
    if recording { sample_recorder::start(&window)?; }
    std::thread::spawn(move || {
        if backend_exit.recv().is_ok() {
            lifecycle::backend_lost(window);
        }
    });
    Ok(())
}

#[cfg(target_os = "macos")]
fn reveal_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = crate::desktop_menu::reveal(&window);
    }
}

fn stop_desktop_runtime(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<Desktop>() {
        let backend = state.backend.lock().unwrap_or_else(|e| e.into_inner()).take();
        drop(backend);
    }
    // Release the profile only after the sidecar has closed its store and pipes.
    #[cfg(target_os = "macos")]
    if let Some(owner) = app.try_state::<instance::InstanceLock>() {
        owner.release();
    }
}

fn desktop_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

#[cfg(test)]
#[test]
fn startup_page_is_embedded_in_the_desktop_context() {
    let context = desktop_context();
    let asset = context.assets().get(&"desktop-startup.html".into()).expect("bundled startup page");
    let page = std::str::from_utf8(&asset).unwrap();
    assert!(page.contains("保存した会話と地図を読み込んでいます"));
    assert!(page.contains("default-src 'none'"));
    assert!(!page.contains("<script src="));
}

fn main() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .menu(desktop_menu::build)
        .on_menu_event(desktop_menu::handle)
        .on_page_load(window_diagnostics::page_event)
        .invoke_handler(tauri::generate_handler![desktop_request])
        .on_window_event(|window, event| {
            window_diagnostics::window_event(window, event);
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window
                    .get_webview_window("main")
                    .is_some_and(|w| defer_close(&w))
                {
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            // Let the native event loop service WebKit and window creation
            // while the backend starts and the isolated session is installed.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(error) = setup_desktop(&handle) {
                    #[cfg(target_os = "macos")]
                    sample_recorder::stop(&handle, "startup");
                    let message: String = error.to_string().chars().take(240).collect();
                    eprintln!("A2ACraft startup failed: {message}");
                    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogResult};
                    let retry = label("再起動してやり直す", "Restart and Retry");
                    let handle_on_dismiss = handle.clone();
                    handle
                        .dialog()
                        .message(message)
                        .title(label("A2ACraft を起動できませんでした", "A2ACraft could not start"))
                        .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                        .buttons(MessageDialogButtons::OkCancelCustom(
                            retry.into(), label("終了", "Quit").into(),
                        ))
                        .show_with_result(move |result| {
                            if matches!(result, MessageDialogResult::Custom(s) if s == retry) {
                                lifecycle::retry_startup(&handle_on_dismiss);
                            } else {
                                handle_on_dismiss.exit(1);
                            }
                        });
                }
            });
            Ok(())
        })
        .build(desktop_context());
    match result {
        Ok(app) => app.run(|app, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => reveal_main(app),
            tauri::RunEvent::ExitRequested { api, .. } => {
                if app
                    .get_webview_window("main")
                    .is_some_and(|w| defer_close(&w))
                {
                    api.prevent_exit();
                }
            }
            tauri::RunEvent::Exit => {
                #[cfg(target_os = "macos")]
                sample_recorder::stop(app, "closed");
                stop_desktop_runtime(app);
            }
            _ => {}
        }),
        Err(error) => {
            eprintln!("A2ACraft startup failed: {error}");
            std::process::exit(1);
        }
    }
}
