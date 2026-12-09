//! Hello Music Chrome Native Messaging Host (`com.hellomusic.desktop`).
//!
//! Bridges Chrome Extension (`chrome.runtime.connectNative("com.hellomusic.desktop")`)
//! over standard 32-bit little-endian length-prefixed stdio frames to the
//! Hello Music Desktop Application via a secure per-user Windows Named Pipe.
//!
//! CLI helper modes (used by the Windows installer, uninstaller, and automated test suite):
//! - `hellomusic-native-host.exe --register [ext_id]`
//! - `hellomusic-native-host.exe --unregister`
//! - `hellomusic-native-host.exe --self-test`

use hellomusic_desktop_lib::protocol::{
    is_valid_chrome_extension_id, named_pipe_name, now_epoch_ms, read_native_frame,
    validate_v1_message, write_native_frame, HOST_VERSION, NATIVE_PROTOCOL_VERSION,
};
use hellomusic_desktop_lib::registry::{ensure_native_host_registered, unregister_native_host};
use serde_json::json;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

fn verify_chrome_caller_arg(arg: &str) -> bool {
    let trimmed = arg.trim();
    if let Some(rest) = trimmed.strip_prefix("chrome-extension://") {
        let id = rest.trim_end_matches('/');
        return is_valid_chrome_extension_id(id);
    }
    false
}

fn write_stdout_locked(stdout_lock: &Arc<Mutex<io::Stdout>>, msg: &serde_json::Value) -> bool {
    let Ok(mut out) = stdout_lock.lock() else {
        return false;
    };
    write_native_frame(&mut *out, msg).is_ok()
}

fn launch_sibling_desktop_app() -> Result<(), String> {
    let current = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = current
        .parent()
        .ok_or_else(|| "Missing executable directory".to_string())?;

    let candidates: [PathBuf; 2] = [
        dir.join("hello-music.exe"),
        dir.parent()
            .map(|p| p.join("hello-music.exe"))
            .unwrap_or_else(|| dir.join("hello-music.exe")),
    ];

    let target = candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| "hello-music.exe was not found next to hellomusic-native-host.exe".to_string())?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        Command::new(&target)
            .current_dir(target.parent().unwrap_or(dir))
            .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)
            .spawn()
            .map_err(|e| format!("Failed to start {}: {e}", target.display()))?;
    }
    #[cfg(not(windows))]
    {
        Command::new(&target)
            .spawn()
            .map_err(|e| format!("Failed to start {}: {e}", target.display()))?;
    }

    Ok(())
}

async fn run_native_messaging_bridge() {
    let stdout = Arc::new(Mutex::new(io::stdout()));
    let pipe_connected = Arc::new(AtomicBool::new(false));
    let (to_pipe_tx, mut to_pipe_rx) = mpsc::unbounded_channel::<serde_json::Value>();
    let last_hello = Arc::new(Mutex::new(None::<serde_json::Value>));
    let last_ytm_state = Arc::new(Mutex::new(None::<serde_json::Value>));

    // Announce native host startup immediately; pipe connection updates follow automatically.
    let initial_status = json!({
        "version": NATIVE_PROTOCOL_VERSION,
        "type": "host.status",
        "hostVersion": HOST_VERSION,
        "desktopRunning": false,
        "pipeConnected": false,
        "sentAt": now_epoch_ms(),
    });
    let _ = write_stdout_locked(&stdout, &initial_status);

    // Spawn blocking stdin reader (Chrome closes stdin when the extension disconnects or reloads).
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<serde_json::Value>();
    std::thread::spawn(move || {
        let stdin = io::stdin();
        let mut handle = stdin.lock();
        while let Ok(Some(frame)) = read_native_frame(&mut handle) {
            if stdin_tx.send(frame).is_err() {
                break;
            }
        }
    });

    // Spawn Named Pipe connection + auto-reconnect worker.
    let pipe_stdout = stdout.clone();
    let pipe_flag = pipe_connected.clone();
    let hello_cache = last_hello.clone();
    let ytm_cache = last_ytm_state.clone();
    let pipe_task = tokio::spawn(async move {
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ClientOptions;

            let pipe_name = named_pipe_name();
            let mut reported_disconnected = true;

            loop {
                let client = match ClientOptions::new().open(&pipe_name) {
                    Ok(c) => c,
                    Err(_) => {
                        if !reported_disconnected {
                            reported_disconnected = true;
                            pipe_flag.store(false, Ordering::SeqCst);
                            let offline = json!({
                                "version": NATIVE_PROTOCOL_VERSION,
                                "type": "host.status",
                                "hostVersion": HOST_VERSION,
                                "desktopRunning": false,
                                "pipeConnected": false,
                                "sentAt": now_epoch_ms(),
                            });
                            let _ = write_stdout_locked(&pipe_stdout, &offline);
                        }
                        // Drain any queued messages while offline so stale queues don't pile up.
                        while to_pipe_rx.try_recv().is_ok() {}
                        tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                        continue;
                    }
                };

                pipe_flag.store(true, Ordering::SeqCst);
                reported_disconnected = false;

                let (reader, mut writer) = tokio::io::split(client);

                // Replay cached `hello` and latest `ytm.state` immediately on Desktop App attach/restart!
                let cached_msgs: Vec<serde_json::Value> = {
                    let mut v = Vec::new();
                    if let Some(h) = hello_cache.lock().unwrap().clone() {
                        v.push(h);
                    }
                    if let Some(y) = ytm_cache.lock().unwrap().clone() {
                        v.push(y);
                    }
                    v
                };
                let mut write_failed = false;
                for cached in cached_msgs {
                    let mut line = cached.to_string();
                    line.push('\n');
                    if writer.write_all(line.as_bytes()).await.is_err()
                        || writer.flush().await.is_err()
                    {
                        write_failed = true;
                        break;
                    }
                }
                if write_failed {
                    pipe_flag.store(false, Ordering::SeqCst);
                    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                    continue;
                }

                let mut lines = BufReader::new(reader).lines();
                loop {
                    tokio::select! {
                        inbound = lines.next_line() => {
                            match inbound {
                                Ok(Some(line)) => {
                                    if line.trim().is_empty() {
                                        continue;
                                    }
                                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&line) {
                                        if validate_v1_message(&parsed).is_ok() {
                                            if !write_stdout_locked(&pipe_stdout, &parsed) {
                                                return;
                                            }
                                        }
                                    }
                                }
                                _ => {
                                    // Pipe EOF: Desktop App closed or restarted.
                                    break;
                                }
                            }
                        }
                        outbound = to_pipe_rx.recv() => {
                            let Some(msg) = outbound else {
                                return;
                            };
                            let mut line = msg.to_string();
                            line.push('\n');
                            if writer.write_all(line.as_bytes()).await.is_err()
                                || writer.flush().await.is_err()
                            {
                                break;
                            }
                        }
                    }
                }

                pipe_flag.store(false, Ordering::SeqCst);
                reported_disconnected = true;
                let offline = json!({
                    "version": NATIVE_PROTOCOL_VERSION,
                    "type": "host.status",
                    "hostVersion": HOST_VERSION,
                    "desktopRunning": false,
                    "pipeConnected": false,
                    "sentAt": now_epoch_ms(),
                });
                let _ = write_stdout_locked(&pipe_stdout, &offline);
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
            }
        }
    });

    // Process frames arriving from the Chrome Extension over stdin.
    while let Some(frame) = stdin_rx.recv().await {
        let Ok(msg_type) = validate_v1_message(&frame) else {
            continue;
        };

        match msg_type {
            "hello" => {
                *last_hello.lock().unwrap() = Some(frame.clone());
                if pipe_connected.load(Ordering::SeqCst) {
                    let _ = to_pipe_tx.send(frame);
                } else {
                    let status = json!({
                        "version": NATIVE_PROTOCOL_VERSION,
                        "type": "host.status",
                        "hostVersion": HOST_VERSION,
                        "desktopRunning": false,
                        "pipeConnected": false,
                        "sentAt": now_epoch_ms(),
                    });
                    let _ = write_stdout_locked(&stdout, &status);
                }
            }
            "ytm.state" => {
                *last_ytm_state.lock().unwrap() = Some(frame.clone());
                if pipe_connected.load(Ordering::SeqCst) {
                    let _ = to_pipe_tx.send(frame);
                }
            }
            "heartbeat" => {
                if pipe_connected.load(Ordering::SeqCst) {
                    let _ = to_pipe_tx.send(frame);
                } else {
                    let seq = frame.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
                    let ack = json!({
                        "version": NATIVE_PROTOCOL_VERSION,
                        "type": "heartbeat.ack",
                        "seq": seq,
                        "desktopRunning": false,
                        "sentAt": now_epoch_ms(),
                    });
                    let _ = write_stdout_locked(&stdout, &ack);
                }
            }
            "desktop.launch" => {
                let req_id = frame
                    .get("requestId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                let reply = match launch_sibling_desktop_app() {
                    Ok(()) => json!({
                        "version": NATIVE_PROTOCOL_VERSION,
                        "type": "desktop.launchResult",
                        "requestId": req_id,
                        "launched": true,
                    }),
                    Err(err) => json!({
                        "version": NATIVE_PROTOCOL_VERSION,
                        "type": "desktop.launchResult",
                        "requestId": req_id,
                        "launched": false,
                        "error": err,
                    }),
                };
                let _ = write_stdout_locked(&stdout, &reply);
            }
            _ => {
                if pipe_connected.load(Ordering::SeqCst) {
                    let _ = to_pipe_tx.send(frame);
                }
            }
        }
    }

    pipe_task.abort();
}

fn run_self_test() -> Result<(), String> {
    let sample = json!({
        "version": NATIVE_PROTOCOL_VERSION,
        "type": "heartbeat",
        "seq": 1,
        "sentAt": now_epoch_ms(),
    });
    let mut buf = Vec::new();
    write_native_frame(&mut buf, &sample).map_err(|e| e.to_string())?;
    let mut cursor = io::Cursor::new(buf);
    let decoded = read_native_frame(&mut cursor)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Expected frame".to_string())?;
    let msg_type = validate_v1_message(&decoded)?;
    if msg_type != "heartbeat" {
        return Err(format!("Unexpected message type: {msg_type}"));
    }
    let pipe = named_pipe_name();
    println!("SELF_TEST_OK host={HOST_VERSION} pipe={pipe}");
    let _ = io::stdout().flush();
    Ok(())
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    if let Some(first) = args.first().map(|s| s.as_str()) {
        match first {
            "--register" => {
                let extra_id = args.get(1).map(|s| s.as_str());
                let exe = std::env::current_exe().ok();
                match ensure_native_host_registered(exe, extra_id) {
                    Ok(reg) => {
                        println!(
                            "Registered com.hellomusic.desktop -> {}",
                            reg.manifest_path.display()
                        );
                        std::process::exit(0);
                    }
                    Err(err) => {
                        eprintln!("Failed to register native host: {err}");
                        std::process::exit(1);
                    }
                }
            }
            "--unregister" => match unregister_native_host() {
                Ok(()) => {
                    println!("Unregistered com.hellomusic.desktop");
                    std::process::exit(0);
                }
                Err(err) => {
                    eprintln!("Failed to unregister native host: {err}");
                    std::process::exit(1);
                }
            },
            "--self-test" => match run_self_test() {
                Ok(()) => std::process::exit(0),
                Err(err) => {
                    eprintln!("Self-test failed: {err}");
                    std::process::exit(1);
                }
            },
            arg if arg.starts_with("chrome-extension://") => {
                if !verify_chrome_caller_arg(arg) {
                    eprintln!("Rejected invalid Chrome extension origin argument.");
                    std::process::exit(1);
                }
            }
            _ => {}
        }
    }

    run_native_messaging_bridge().await;
}
