#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use hellomusic_desktop_lib::ipc::DesktopIpcHub;
use hellomusic_desktop_lib::protocol::{DesktopConnectionSnapshot, YtmPlaybackCommand};
use hellomusic_desktop_lib::proxy::{
    build_http_client, handle_hmproxy_request, handle_local_bridge_method,
};
use hellomusic_desktop_lib::registry::ensure_native_host_registered;
use serde_json::json;
use std::path::PathBuf;
use std::process::Command;
use tauri::{Manager, State};

struct AppState {
    hub: DesktopIpcHub,
    http_client: reqwest::Client,
    extension_dir: Option<PathBuf>,
}

fn locate_bundled_extension_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("resources").join("chrome-extension"));
        candidates.push(res_dir.join("chrome-extension"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("chrome-extension"));
            candidates.push(dir.join("chrome-extension"));
            // Dev mode fallback: web/extension/.output/chrome-mv3
            candidates.push(
                dir.join("..")
                    .join("..")
                    .join("..")
                    .join("extension")
                    .join(".output")
                    .join("chrome-mv3"),
            );
        }
    }
    candidates
        .into_iter()
        .find(|p| p.join("manifest.json").is_file())
        .and_then(|p| p.canonicalize().ok().or(Some(p)))
}

fn open_in_windows_shell(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("cmd")
            .args(["/C", "start", "", target])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open {target}: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("Windows shell opener is only supported on Windows.".to_string())
    }
}

#[tauri::command]
fn desktop_get_status(state: State<'_, AppState>) -> DesktopConnectionSnapshot {
    state.hub.snapshot()
}

#[tauri::command]
fn desktop_register_native_host(
    state: State<'_, AppState>,
    extra_extension_id: Option<String>,
) -> Result<DesktopConnectionSnapshot, String> {
    ensure_native_host_registered(None, extra_extension_id.as_deref())?;
    Ok(state.hub.snapshot())
}

#[tauri::command]
async fn desktop_ytm_command(
    state: State<'_, AppState>,
    command: YtmPlaybackCommand,
) -> Result<bool, String> {
    if command.action == "openTab" && !state.hub.is_extension_connected() {
        open_in_windows_shell("https://music.youtube.com/")?;
        return Ok(true);
    }
    state.hub.send_ytm_command(command)?;
    Ok(true)
}

#[tauri::command]
async fn desktop_bridge_call(
    state: State<'_, AppState>,
    request: serde_json::Value,
    timeout_ms: Option<u64>,
) -> Result<serde_json::Value, String> {
    let method = request
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let req_id = request
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("desktop-0")
        .to_string();
    let params = request.get("params").cloned().unwrap_or_else(|| json!({}));

    // Whenever the Chrome Extension is connected over Native Messaging, route full bridge requests
    // (`ping`, `yt.authState`, `yt.fetch`, `spotify.*`, `discord.*`, `ytm.*`, `lyrics.*`) through it!
    if state.hub.is_extension_connected() {
        if let Ok(resp) = state
            .hub
            .call_extension_bridge(request, timeout_ms.unwrap_or(18_000))
            .await
        {
            return Ok(resp);
        }
    }

    // Standalone Mode fallback when Chrome or the Hello Music Extension is closed.
    match handle_local_bridge_method(&state.http_client, &method, params).await {
        Ok(result) => Ok(json!({
            "channel": "hellomusic-bridge",
            "protocol": 1,
            "direction": "to-page",
            "id": req_id,
            "ok": true,
            "result": result,
        })),
        Err((code, message)) => Ok(json!({
            "channel": "hellomusic-bridge",
            "protocol": 1,
            "direction": "to-page",
            "id": req_id,
            "ok": false,
            "error": { "code": code, "message": message },
        })),
    }
}

#[tauri::command]
fn desktop_open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("Only http:// and https:// URLs may be opened externally.".to_string());
    }
    open_in_windows_shell(trimmed)
}

#[tauri::command]
fn desktop_open_chrome_extensions_page() -> Result<bool, String> {
    #[cfg(windows)]
    {
        // Try launching Google Chrome directly at chrome://extensions/ if installed, else open default browser.
        let candidates = [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ];
        let mut user_chrome = None;
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let p = PathBuf::from(local)
                .join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe");
            if p.is_file() {
                user_chrome = Some(p);
            }
        }
        let found = user_chrome.or_else(|| {
            candidates
                .iter()
                .map(PathBuf::from)
                .find(|p| p.is_file())
        });
        if let Some(chrome_exe) = found {
            Command::new(chrome_exe)
                .arg("chrome://extensions/")
                .spawn()
                .map_err(|e| format!("Failed to open Chrome Extensions page: {e}"))?;
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
fn desktop_open_extension_folder(state: State<'_, AppState>) -> Result<String, String> {
    let dir = state
        .extension_dir
        .clone()
        .ok_or_else(|| "Bundled unpacked Chrome Extension folder was not found.".to_string())?;
    let clean_str = dir
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();
    #[cfg(windows)]
    {
        // Highlight the `chrome-extension` folder in Explorer so the user can drag-and-drop it straight onto chrome://extensions!
        Command::new("explorer.exe")
            .arg(format!("/select,{clean_str}"))
            .spawn()
            .map_err(|e| format!("Failed to open Explorer at {clean_str}: {e}"))?;
    }
    Ok(clean_str)
}

fn main() {
    let proxy_client = build_http_client();
    let command_client = proxy_client.clone();

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("hmproxy", move |_ctx, request, responder| {
            let client = proxy_client.clone();
            tauri::async_runtime::spawn(async move {
                let response = handle_hmproxy_request(client, request).await;
                responder.respond(response);
            });
        })
        .setup(move |app| {
            // Self-register/repair Native Messaging host on every desktop startup (covers both Installer & Portable builds).
            if let Err(err) = ensure_native_host_registered(None, None) {
                eprintln!("Hello Music Desktop: native host self-registration note: {err}");
            }

            let ext_dir = locate_bundled_extension_dir(app.handle());
            let hub = DesktopIpcHub::new(ext_dir.clone());

            #[cfg(windows)]
            hub.start_named_pipe_server(app.handle().clone());

            app.manage(AppState {
                hub,
                http_client: command_client,
                extension_dir: ext_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_get_status,
            desktop_register_native_host,
            desktop_ytm_command,
            desktop_bridge_call,
            desktop_open_external_url,
            desktop_open_chrome_extensions_page,
            desktop_open_extension_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hello Music Desktop");
}
