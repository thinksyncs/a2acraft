use std::sync::Mutex;
#[cfg(target_os = "macos")]
use std::sync::atomic::Ordering;
use tauri::{
    menu::{
        CheckMenuItem, Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
        WINDOW_SUBMENU_ID,
    },
    AppHandle, Manager, WebviewWindow, Wry,
};
use tauri_plugin_dialog::DialogExt;

use crate::{language::label, window_diagnostics, Desktop};
#[cfg(target_os = "macos")]
use crate::responses_key::{self, Provider};

struct Controls {
    view: Submenu<Wry>,
    reading: CheckMenuItem<Wry>,
    focus_chat: MenuItem<Wry>,
    zoom_step: Mutex<i32>,
    #[cfg(target_os = "macos")]
    original_tab_behavior: Mutex<Option<bool>>,
}

fn title(id: &str) -> Option<&'static str> {
    Some(match id {
        "responses-key" => label("Responses APIキーを設定…", "Set Responses API Key…"),
        "gemini-key" => label("Gemini APIキーを設定…", "Set Gemini API Key…"),
        "view" => label("表示", "View"),
        "window" => label("ウィンドウ", "Window"),
        "saved-reload" => label("画面を再読み込み", "Save and Reload"),
        "zoom-in" => label("拡大", "Zoom In"),
        "zoom-out" => label("縮小", "Zoom Out"),
        "zoom-reset" => label("実際のサイズ", "Actual Size"),
        "screen-reading" => label("画面の読み取りに対応", "Screen Reader Support"),
        "focus-chat" => label("会話履歴と入力欄を移動", "Focus Chat or Message Box"),
        "diagnose-window" => label("表示の診断", "Window Diagnostics"),
        "recover-window" => label("表示を復帰", "Bring Window into View"),
        _ => return None,
    })
}

pub(crate) fn translate(app: &AppHandle) -> tauri::Result<()> {
    let Some(controls) = app.try_state::<Controls>() else { return Ok(()); };
    let mut menus = vec![controls.view.clone()];
    controls.view.set_text(title("view").unwrap())?;
    if let Some(MenuItemKind::Submenu(window)) = app.menu().and_then(|menu| menu.get(WINDOW_SUBMENU_ID)) {
        window.set_text(title("window").unwrap())?;
        menus.push(window);
    }
    for submenu in menus {
        for item in submenu.items()? {
            if let Some(title) = title(item.id().as_ref()) {
                match item {
                    MenuItemKind::MenuItem(entry) => entry.set_text(title)?,
                    MenuItemKind::Check(entry) => entry.set_text(title)?,
                    _ => {}
                }
            }
        }
    }
    Ok(())
}

pub(crate) fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    let mut view = None;
    for item in menu.items()? {
        if let MenuItemKind::Submenu(sub) = item {
            if sub.text()? == "View" {
                sub.set_text(title("view").unwrap())?;
                view = Some(sub);
                break;
            }
        }
    }
    let view = match view {
        Some(existing) => existing,
        None => {
            let view = Submenu::new(app, title("view").unwrap(), true)?;
            menu.append(&view)?;
            view
        }
    };

    view.prepend(&MenuItem::with_id(
        app,
        "saved-reload",
        title("saved-reload").unwrap(),
        true,
        Some("CmdOrCtrl+R"),
    )?)?;
    for (id, title, key) in [
        ("zoom-in", title("zoom-in").unwrap(), "CmdOrCtrl+Equal"),
        ("zoom-out", title("zoom-out").unwrap(), "CmdOrCtrl+Minus"),
        ("zoom-reset", title("zoom-reset").unwrap(), "CmdOrCtrl+0"),
    ] {
        view.append(&MenuItem::with_id(app, id, title, true, Some(key))?)?;
    }

    #[cfg(target_os = "macos")]
    for id in ["responses-key", "gemini-key"] {
        view.append(&MenuItem::with_id(app, id, title(id).unwrap(), true, None::<&str>)?)?;
    }

    let reading = CheckMenuItem::with_id(
        app,
        "screen-reading",
        title("screen-reading").unwrap(),
        false,
        false,
        None::<&str>,
    )?;
    let focus_chat = MenuItem::with_id(
        app,
        "focus-chat",
        title("focus-chat").unwrap(),
        false,
        Some("F6"),
    )?;
    view.append_items(&[&PredefinedMenuItem::separator(app)?, &reading, &focus_chat])?;
    if let Some(MenuItemKind::Submenu(window)) = menu.get(WINDOW_SUBMENU_ID) {
        window.set_text(title("window").unwrap())?;
        window.prepend(&PredefinedMenuItem::separator(app)?)?;
        window.prepend(&MenuItem::with_id(
            app,
            "diagnose-window",
            title("diagnose-window").unwrap(),
            true,
            None::<&str>,
        )?)?;
        window.prepend(&MenuItem::with_id(
            app,
            "recover-window",
            title("recover-window").unwrap(),
            true,
            None::<&str>,
        )?)?;
    }
    app.manage(Controls {
        view,
        reading,
        focus_chat,
        zoom_step: Mutex::new(0),
        #[cfg(target_os = "macos")]
        original_tab_behavior: Mutex::default(),
    });
    app.manage(window_diagnostics::History::default());
    Ok(menu)
}

pub(crate) fn restore_preferences(window: &WebviewWindow) -> Result<(), String> {
    let state = window.state::<Desktop>();
    let enabled = state.settings.lock().map_err(|e| e.to_string())?["accessibilitySupportEnabled"]
        .as_bool()
        .unwrap_or(false);
    apply_reading(window, enabled).map_err(|e| e.to_string())
}

fn apply_reading(window: &WebviewWindow, enabled: bool) -> tauri::Result<()> {
    let controls = window.state::<Controls>();
    #[cfg(target_os = "macos")]
    {
        // WKWebView exposes its accessibility tree to VoiceOver automatically.
        // Full keyboard navigation is per-view; restore the WebKit default
        // when the user turns the additional keyboard support off.
        let handle = window.app_handle().clone();
        window.with_webview(move |native| {
            use objc2_web_kit::WKWebView;
            // SAFETY: Tauri supplies this window's live WKWebView on the main
            // thread for the duration of this callback.
            unsafe {
                let web = &*native.inner().cast::<WKWebView>();
                let preferences = web.configuration().preferences();
                let controls = handle.state::<Controls>();
                let mut original = controls
                    .original_tab_behavior
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if enabled {
                    original.get_or_insert_with(|| preferences.tabFocusesLinks());
                    preferences.setTabFocusesLinks(true);
                } else if let Some(default) = original.take() {
                    preferences.setTabFocusesLinks(default);
                }
            }
        })?;
    }
    controls.reading.set_enabled(true)?;
    controls.reading.set_checked(enabled)?;
    controls.focus_chat.set_enabled(enabled)
}

fn toggle_reading(window: &WebviewWindow) -> Result<(), String> {
    let controls = window.state::<Controls>();
    let state = window.state::<Desktop>();
    let enabled = controls.reading.is_checked().map_err(|e| e.to_string())?;
    if let Err(error) = state.set_setting_value("accessibilitySupportEnabled", Some(enabled.into()))
    {
        let _ = controls.reading.set_checked(!enabled);
        return Err(error);
    }
    apply_reading(window, enabled).map_err(|e| e.to_string())
}

pub(crate) fn reveal(window: &WebviewWindow) -> Result<(), String> {
    window_diagnostics::reveal(window).map_err(|e| e.to_string())
}

fn zoom(window: &WebviewWindow, action: &str) -> tauri::Result<()> {
    let controls = window.state::<Controls>();
    let mut step = controls.zoom_step.lock().unwrap_or_else(|e| e.into_inner());
    let next = match action {
        "zoom-in" => (*step + 1).min(8),
        "zoom-out" => (*step - 1).max(-4),
        _ => 0,
    };
    window.set_zoom(1.2_f64.powi(next))?;
    *step = next;
    Ok(())
}

pub(crate) fn handle(app: &AppHandle, event: MenuEvent) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let action = event.id().as_ref();
    let result = match action {
        #[cfg(target_os = "macos")]
        "responses-key" | "gemini-key" => {
            let Some(state) = app.try_state::<Desktop>() else { return; };
            // Smoke mode exists only in debug builds, all of which are disabled here.
            if !state.normal_profile || cfg!(debug_assertions) { return; }
            let provider = if action == "gemini-key" { Provider::Gemini } else { Provider::OpenAI };
            configure_api_key(app, provider);
            return;
        }
        "recover-window" => reveal(&window),
        "diagnose-window" => { window_diagnostics::show(window); return; }
        "saved-reload" if app.try_state::<Desktop>().is_some() => {
            crate::lifecycle::request_reload(&window);
            return;
        }
        "screen-reading" if app.try_state::<Desktop>().is_some() => toggle_reading(&window),
        "focus-chat" => window.eval(
            "(() => {const list=document.querySelector('.chat-panel.selected .messages'),input=document.getElementById('prompt');if(list?.getClientRects().length&&input?.getClientRects().length)(list.contains(document.activeElement)?input:list).focus()})()"
        ).map_err(|e| e.to_string()),
        "zoom-in" | "zoom-out" | "zoom-reset" => zoom(&window, action).map_err(|e| e.to_string()),
        _ => return,
    };
    if result.is_err() {
        app.dialog()
            .message(label("表示設定を変更できませんでした。", "Could not change the display settings."))
            .title("A2ACraft")
            .show(|_| {});
    }
}

#[cfg(target_os = "macos")]
fn configure_api_key(app: &AppHandle, provider: Provider) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(state) = handle.try_state::<Desktop>() else {
            return;
        };
        if state.api_key_busy.swap(true, Ordering::AcqRel) {
            return;
        }

        let japanese = label("ja", "en") == "ja";
        let action = match responses_key::configure(provider, japanese) {
            Ok(0) => {
                state.api_key_busy.store(false, Ordering::Release);
                return;
            }
            Ok(action) => action,
            Err(message) => {
                state.api_key_busy.store(false, Ordering::Release);
                handle.dialog().message(message).title("A2ACraft").show(|_| {});
                return;
            }
        };
        let update_handle = handle.clone();
        // The modal is finished. A stalled backend can take seconds to stop.
        tauri::async_runtime::spawn_blocking(move || {
            let Some(state) = update_handle.try_state::<Desktop>() else {
                return;
            };
            let key = if action == 2 { None } else { responses_key::read(provider) };
            let saved_but_unreadable = action == 1 && key.is_none();
            let value = key.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null);
            let problem = if state.request(provider.sidecar_action(), value).is_err() {
                // Graceful shutdown also empties the private control pipe.
                let backend = state.backend.lock().unwrap_or_else(|e| e.into_inner()).take();
                drop(backend);
                Some(label("A2ACraftを再起動してください。", "Restart A2ACraft."))
            } else if saved_but_unreadable {
                Some(label("保存したキーを読み取れません。", "Cannot read the saved key."))
            } else {
                None
            };
            state.api_key_busy.store(false, Ordering::Release);
            if let Some(message) = problem {
                let dialog_handle = update_handle.clone();
                let _ = update_handle.run_on_main_thread(move || {
                    dialog_handle.dialog().message(message).title("A2ACraft").show(|_| {});
                });
            }
        });
    });
}
