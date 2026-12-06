#[cfg(test)]
use serde_json::json;
use serde_json::Value;
use std::{fs, path::Path};
use tauri::Url;

// Only this bundled page may be loaded before the authenticated sidecar is ready.
pub fn is_startup_url(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "about:blank"
            | "tauri://localhost/desktop-startup.html"
            | "http://tauri.localhost/desktop-startup.html"
            | "https://tauri.localhost/desktop-startup.html"
    )
}

pub const SESSION_START_PATH: &str = "/desktop-session-start";

fn is_session_origin(url: &Url, origin: &str) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.origin().ascii_serialization() == origin
}

// The unprivileged document exists solely to commit the loopback site in WebKit.
pub fn is_session_start_url(url: &Url, origin: &str) -> bool {
    is_session_origin(url, origin)
        && url.path() == SESSION_START_PATH
        && url.query().is_none()
        && url.fragment().is_none()
}

pub fn is_first_app_url(url: &Url, origin: &str, launch_query: &str) -> bool {
    is_session_origin(url, origin) && url.path() == "/" && url.fragment().is_none()
        && url.query() == launch_query.strip_prefix('?')
}

pub fn is_app_url(url: &Url, origin: &str) -> bool {
    is_session_origin(url, origin) && url.path() != SESSION_START_PATH
}

fn secure_external_url(value: &str) -> Option<Url> {
    if value.len() > 8192 {
        return None;
    }
    Url::parse(value).ok().filter(|url| {
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port_or_known_default() == Some(443)
    })
}

fn is_login_host(url: &Url) -> bool {
    matches!(url.host_str(), Some("auth.openai.com" | "login.openai.com" | "chatgpt.com" | "auth.chatgpt.com"))
}

#[cfg(any(target_os = "macos", test))]
pub fn trusted_login_url(value: &str) -> Option<Url> {
    secure_external_url(value).filter(is_login_host)
}

pub fn trusted_external(value: &str) -> bool {
    secure_external_url(value).is_some_and(|url| {
        is_login_host(&url) || match url.host_str() {
            Some("microsoft.com") => {
                url.path() == "/devicelogin" && url.query().is_none() && url.fragment().is_none()
            }
            Some("teams.microsoft.com") => url.path().starts_with("/l/") && url.path().len() > 3,
            Some("cli.github.com") => {
                matches!(url.path(), "/" | "/manual/gh_auth_login")
                    && url.query().is_none()
                    && url.fragment().is_none()
            }
            _ => false,
        }
    })
}

// Validate lexical components before examining the filesystem. Never follow a
// symlink while validating an executable, workspace or application-owned file.
pub fn permitted_location(path: &Path) -> Result<(), String> {
    use std::path::Component;
    if !path.is_absolute() {
        return Err("An absolute path is required".into());
    }
    for part in path.components() {
        if part == Component::ParentDir {
            return Err("Parent path components are not allowed".into());
        }
        if let Component::Normal(name) = part {
            let name = name.to_string_lossy().to_ascii_lowercase();
            let compact: String = name.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            if name == ".ssh"
                || ["protonmail", "protondrive", "protonpass", "protonvpn"]
                    .iter()
                    .any(|prefix| compact.contains(prefix))
            {
                return Err("This location is protected".into());
            }
        }
    }
    let mut prefix = std::path::PathBuf::new();
    for part in path.components() {
        prefix.push(part);
        match fs::symlink_metadata(&prefix) {
            Ok(meta) if meta.is_symlink() => {
                return Err("Select a real path without symbolic links".into())
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

pub fn executable(path: &Path) -> Result<(), String> {
    permitted_location(path)?;
    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    if !path.is_absolute() || !metadata.is_file() {
        return Err("Codexの実行ファイルを絶対パスで指定してください。".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return Err("実行権限がありません。".into());
        }
    }
    #[cfg(windows)]
    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_none_or(|extension| !extension.eq_ignore_ascii_case("exe"))
    {
        return Err("Windowsではネイティブの.exeを指定してください。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_only_accepts_the_packaged_loading_document() {
        for url in [
            "tauri://localhost/desktop-startup.html",
            "http://tauri.localhost/desktop-startup.html",
        ] {
            assert!(is_startup_url(&Url::parse(url).unwrap()));
        }
        for url in [
            "tauri://localhost/index.html",
            "http://127.0.0.1:4317/desktop-startup.html",
            "https://example.org/desktop-startup.html",
            "tauri://localhost/desktop-startup.html?next=1",
        ] {
            assert!(!is_startup_url(&Url::parse(url).unwrap()));
        }
    }
    #[test]
    fn loopback_bootstrap_is_exact_and_cannot_use_desktop_commands() {
        let origin = "http://127.0.0.1:4317";
        let bootstrap = Url::parse(&format!("{origin}{SESSION_START_PATH}")).unwrap();
        assert!(is_session_start_url(&bootstrap, origin));
        assert!(!is_app_url(&bootstrap, origin));
        for suffix in ["?desktop=1", "#anything"] {
            let variant = Url::parse(&format!("{bootstrap}{suffix}")).unwrap();
            assert!(!is_session_start_url(&variant, origin));
            assert!(!is_app_url(&variant, origin));
        }
        for address in [
            "http://127.0.0.1:4317/?desktop=1",
            "http://127.0.0.1:4317/desktop-session-start/",
            "http://127.0.0.1:4320/desktop-session-start",
            "http://user@127.0.0.1:4317/desktop-session-start",
            "http://localhost:4317/desktop-session-start",
        ] {
            assert!(!is_session_start_url(&Url::parse(address).unwrap(), origin));
        }
    }
    #[test]
    fn launch_navigation_requires_the_selected_mode_at_the_expected_origin() {
        let origin = "http://127.0.0.1:4317";
        let query = "?desktop=1&demo=1";
        assert!(is_first_app_url(&Url::parse(&format!("{origin}/{query}")).unwrap(), origin, query));
        for address in [
            "http://127.0.0.1:4317/?desktop=1",
            "http://127.0.0.1:4317/?desktop=1&demo=1#bad",
            "http://127.0.0.1:4317/api/state?desktop=1&demo=1",
            "http://127.0.0.1:4318/?desktop=1&demo=1",
        ] {
            assert!(!is_first_app_url(&Url::parse(address).unwrap(), origin, query));
        }
    }

    #[test]
    fn urls_are_bounded_to_the_session_and_official_login() {
        assert!(is_app_url(
            &Url::parse("http://127.0.0.1:4317/?demo=1").unwrap(),
            "http://127.0.0.1:4317"
        ));
        for url in [
            "http://127.0.0.1:4318/",
            "http://localhost:4317/",
            "http://user@127.0.0.1:4317/",
        ] {
            assert!(!is_app_url(
                &Url::parse(url).unwrap(),
                "http://127.0.0.1:4317"
            ));
        }
        assert!(trusted_external("https://auth.openai.com/login"));
        for url in [
            "http://auth.openai.com/",
            "https://auth.openai.com.evil.test/",
            "https://user@auth.openai.com/",
            "https://auth.openai.com:444/",
            "file:///tmp/a",
        ] {
            assert!(!trusted_external(url));
        }
    }
    #[test]
    fn allows_only_official_github_cli_setup_pages() {
        for url in [
            "https://cli.github.com/",
            "https://cli.github.com/manual/gh_auth_login",
        ] {
            assert!(trusted_external(url));
            assert!(trusted_login_url(url).is_none());
        }
        for url in [
            "https://cli.github.com/manual/",
            "https://cli.github.com/?next=x",
            "https://cli.github.com/manual/gh_auth_login#other",
            "http://cli.github.com/",
            "https://cli.github.com.example.org/",
            "https://cli.github.com:8443/",
        ] {
            assert!(!trusted_external(url));
        }
    }
    #[test]
    fn teams_links_are_bounded_to_device_login_and_official_app_paths() {
        for url in [
            "https://microsoft.com/devicelogin",
            "https://microsoft.com:443/devicelogin",
            "https://teams.microsoft.com/l/message/19%3Aexample/123?tenantId=example",
        ] {
            assert!(trusted_external(url), "{url}");
        }
        for url in [
            "https://microsoft.com/",
            "https://microsoft.com/devicelogin?next=example",
            "https://microsoft.com/devicelogin#example",
            "https://microsoft.com/devicelogin?",
            "https://microsoft.com/devicelogin#",
            "https://microsoft.com/devicelogin/",
            "https://www.microsoft.com/devicelogin",
            "https://microsoft.com.evil.test/devicelogin",
            "http://microsoft.com/devicelogin",
            "https://user:secret@microsoft.com/devicelogin",
            "https://microsoft.com:444/devicelogin",
            "https://teams.microsoft.com/",
            "https://teams.microsoft.com/l/",
            "https://teams.microsoft.com/l/../download",
            "https://teams.microsoft.com.evil.test/l/message/123",
            "https://sub.teams.microsoft.com/l/message/123",
            "https://teams.cloud.microsoft/l/message/123",
            "http://teams.microsoft.com/l/message/123",
            "https://user@teams.microsoft.com/l/message/123",
            "https://teams.microsoft.com:444/l/message/123",
        ] {
            assert!(!trusted_external(url), "{url}");
        }
    }
    #[test]
    fn native_login_opener_only_receives_allowed_https_urls() {
        let address = "https://auth.openai.com/authorize?state=fixture%2Fvalue&example=a%2Bb";
        assert_eq!(trusted_login_url(address).unwrap().as_str(), address);
        for host in ["login.openai.com", "chatgpt.com", "auth.chatgpt.com"] {
            assert!(trusted_login_url(&format!("https://{host}/")).is_some());
        }
        for url in [
            "https://microsoft.com/devicelogin",
            "https://teams.microsoft.com/l/message/example",
            "https://auth.openai.com:444/",
            "https://user@auth.openai.com/",
            "https://auth.openai.com.invalid/",
            "http://chatgpt.com/",
        ] {
            assert!(trusted_login_url(url).is_none());
        }
    }
}

fn observed_pull_link(value: &str, url: &Url, pr: &Value) -> bool {
    let Some(saved) = pr["url"].as_str() else { return false; };
    if saved == value { return true; }
    let Some(path) = saved.strip_prefix("https://github.com/") else { return false; };
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() != 4 || parts[2] != "pull" || parts[3].parse::<u64>().unwrap_or(0) == 0 ||
        !url.path().starts_with(&format!("/{}/{}/", parts[0], parts[1])) {
        return false;
    }
    if value == format!("{saved}/files") { return true; }
    let matches_snapshot = |snapshot: &Value| {
        if let Some(sha) = snapshot["headSha"].as_str() {
            if sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit())
                && value == format!("{saved}/commits/{sha}") {
                return true;
            }
        }
        snapshot["delivery"]["latestRelease"]["url"].as_str() == Some(value)
            || [&snapshot["ci"]["checks"], &snapshot["delivery"]["evidence"]]
                .iter().any(|list| list.as_array().is_some_and(|items|
                    items.iter().any(|item| item["url"].as_str() == Some(value))))
    };
    matches_snapshot(&pr["github"]) || pr["githubHistory"].as_array()
        .is_some_and(|history| history.iter().any(matches_snapshot))
}

pub fn registered_project_link(value: &str, artifacts: &Value, projects: &Value) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    if value.len() > 8192 || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let local = matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return false;
    }
    artifacts["items"].as_array().is_some_and(|items| {
        items.iter().any(|item| {
            matches!(item["kind"].as_str(), Some("preview" | "tool"))
                && item["target"].as_str() == Some(value)
        })
    }) || (url.scheme() == "https"
        && url.host_str() == Some("github.com") && url.port_or_known_default() == Some(443)
        && projects["items"].as_array().is_some_and(|items| {
            items.iter().any(|project| {
                project["pullRequests"]
                    .as_array()
                    .is_some_and(|prs| prs.iter().any(|pr| observed_pull_link(value, &url, pr)))
            })
        }))
}

pub fn registered_handoff_link(value: &str, todos: &Value) -> bool {
    if value.len() > 8192 || todos["version"] != 1 {
        return false;
    }
    let Ok(target) = Url::parse(value) else { return false };
    if target.scheme() != "https" || !target.username().is_empty() || target.password().is_some() || target.as_str() != value {
        return false;
    }
    let Some(tasks) = todos["items"].as_array() else { return false };
    tasks.iter().any(|task| {
        if task["status"] != "done" { return false }
        let Some(run) = task["runs"].as_array().and_then(|runs| runs.last()) else { return false };
        if run["status"] != "completed" { return false }
        let Some(docs) = run["handoff"]["documents"].as_array() else { return false };
        docs.iter().any(|doc| {
            if !matches!(doc["kind"].as_str(), Some("verification" | "releaseGuide"))
                || doc["status"] == "unavailable" || doc["sourceAccess"] == "denied"
                || !["title", "source", "version"].iter().all(|key| doc[*key].as_str().is_some_and(|s| !s.trim().is_empty())) {
                return false;
            }
            let Some(saved) = doc["url"].as_str() else { return false };
            if !saved.as_bytes().get(..8).is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"https://"))
                || saved.encode_utf16().count() > 2000
                || saved.bytes().any(|b| b == b'\\' || b.is_ascii_control()) {
                return false;
            }
            // The webview passes a serialized href even if the saved address was a bare hostname.
            Url::parse(saved).is_ok_and(|url| url.as_str() == value)
        })
    })
}

#[cfg(test)]
mod project_link_tests {
    use super::*;
    #[test]
    fn opens_only_a_registered_handoff_on_the_current_completed_run() {
        let url = "https://docs.example.test/guide?v=2#release";
        let doc = json!({"kind":"releaseGuide","title":"Guide","source":"Operator","version":"2","url":"HTTPS://DOCS.Example.test:443/guide?v=2#release"});
        let mut todos = json!({"version":1,"items":[null,{"status":"done","runs":[
            {"status":"completed","handoff":{"documents":[null,doc]}}
        ]}]});
        assert!(registered_handoff_link(url, &todos));
        for other in ["https://docs.example.test/", "https://docs.example.test/guide?v=2", "https://docs.example.test/guide?v=1#release"] {
            assert!(!registered_handoff_link(other, &todos));
        }
        for (key, val) in [("kind","unknown"),("source",""),("version",""),("title",""),("status","unavailable"),("sourceAccess","denied")] {
            let mut changed = todos.clone();
            changed["items"][1]["runs"][0]["handoff"]["documents"][1][key] = json!(val);
            assert!(!registered_handoff_link(url, &changed));
        }
        for invalid in ["file:///tmp/guide", "https://user:secret@docs.example.test/guide", "http://127.0.0.1/guide"] {
            let mut changed = todos.clone();
            changed["items"][1]["runs"][0]["handoff"]["documents"][1]["url"] = json!(invalid);
            assert!(!registered_handoff_link(invalid, &changed));
        }
        todos["items"][1]["status"] = json!("todo");
        assert!(!registered_handoff_link(url, &todos));
        todos["items"][1]["status"] = json!("done");
        todos["items"][1]["runs"].as_array_mut().unwrap().push(json!({"status":"running"}));
        assert!(!registered_handoff_link(url, &todos));
    }

    #[test]
    fn opens_observed_checks_and_artifacts_for_the_matching_repo() {
        let pr = "https://github.com/o/r/pull/1";
        let run = "https://github.com/o/r/actions/runs/42";
        let other = "https://github.com/o/other/actions/runs/42";
        let sha = "a".repeat(40);
        let artifact = format!("{run}/artifacts/7");
        let projects = json!({"items":[{"pullRequests":[{"url":pr,"github":{
            "headSha":sha,"ci":{"checks":[{"url":run},{"url":other}]},"delivery":{"evidence":[{"url":artifact}]}
        }}]}]});
        for url in [run, &artifact, &format!("{pr}/files"), &format!("{pr}/commits/{sha}")] {
            assert!(registered_project_link(url, &Value::Null, &projects));
        }
        assert!(!registered_project_link(other, &Value::Null, &projects));
        assert!(!registered_project_link(&format!("{run}/artifacts/8"), &Value::Null, &projects));
    }
    #[test]
    fn opens_only_exact_saved_artifacts_and_prs() {
        let artifacts = json!({"items":[{"kind":"preview","target":"http://127.0.0.1:5132/"}]});
        let projects =
            json!({"items":[{"pullRequests":[{"url":"https://github.com/o/r/pull/1"}]}]});
        assert!(registered_project_link(
            "http://127.0.0.1:5132/",
            &artifacts,
            &projects
        ));
        assert!(registered_project_link(
            "https://github.com/o/r/pull/1",
            &artifacts,
            &projects
        ));
        assert!(!registered_project_link(
            "https://github.com/o/r/pull/2",
            &artifacts,
            &projects
        ));
        assert!(!registered_project_link(
            "http://127.0.0.1:5132/admin",
            &artifacts,
            &projects
        ));
        for target in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://user:secret@example.com/",
        ] {
            assert!(!registered_project_link(
                target,
                &json!({"items":[{"kind":"preview","target":target}]}),
                &projects
            ));
        }
    }
}
