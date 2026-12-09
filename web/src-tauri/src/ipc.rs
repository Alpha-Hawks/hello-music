use crate::protocol::{
    named_pipe_name, now_epoch_ms, validate_v1_message, DesktopConnectionSnapshot,
    YtmPlaybackCommand, YtmTabTrackState, HOST_VERSION, NATIVE_PROTOCOL_VERSION,
};
use crate::registry::{
    is_native_host_registered, load_allowed_extension_ids, registered_manifest_path,
};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

/// Timeout after which an extension connection without heartbeats is marked disconnected.
const HEARTBEAT_WATCHDOG_MS: u64 = 28_000;

struct InnerState {
    active_client_id: u64,
    extension_connected: bool,
    extension_version: Option<String>,
    last_heartbeat_at: Option<u64>,
    ytm: YtmTabTrackState,
    outbound_tx: Option<mpsc::UnboundedSender<String>>,
    pending_bridge: HashMap<String, oneshot::Sender<serde_json::Value>>,
    unpacked_extension_dir: Option<PathBuf>,
}

#[derive(Clone)]
pub struct DesktopIpcHub {
    inner: Arc<Mutex<InnerState>>,
    next_id: Arc<AtomicU64>,
}

impl DesktopIpcHub {
    pub fn new(unpacked_extension_dir: Option<PathBuf>) -> Self {
        Self {
            inner: Arc::new(Mutex::new(InnerState {
                active_client_id: 0,
                extension_connected: false,
                extension_version: None,
                last_heartbeat_at: None,
                ytm: YtmTabTrackState::default(),
                outbound_tx: None,
                pending_bridge: HashMap::new(),
                unpacked_extension_dir,
            })),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }

    pub fn snapshot(&self) -> DesktopConnectionSnapshot {
        let mut guard = self.inner.lock().unwrap();
        let now = now_epoch_ms();
        if guard.extension_connected {
            if let Some(last_hb) = guard.last_heartbeat_at {
                if now.saturating_sub(last_hb) > HEARTBEAT_WATCHDOG_MS {
                    guard.extension_connected = false;
                    guard.outbound_tx = None;
                    guard.ytm = YtmTabTrackState::default();
                }
            }
        }
        DesktopConnectionSnapshot {
            is_desktop_app: true,
            native_host_registered: is_native_host_registered(),
            native_host_manifest_path: registered_manifest_path(),
            unpacked_extension_dir: guard
                .unpacked_extension_dir
                .as_ref()
                .map(|p| p.to_string_lossy().to_string()),
            allowed_extension_ids: load_allowed_extension_ids(None),
            extension_connected: guard.extension_connected,
            extension_version: guard.extension_version.clone(),
            last_heartbeat_at: guard.last_heartbeat_at,
            ytm: guard.ytm.clone(),
        }
    }

    pub fn is_extension_connected(&self) -> bool {
        self.snapshot().extension_connected
    }

    pub fn send_ytm_command(&self, command: YtmPlaybackCommand) -> Result<(), String> {
        let tx = {
            let guard = self.inner.lock().unwrap();
            if !guard.extension_connected {
                return Err("Chrome Extension is not connected.".to_string());
            }
            guard
                .outbound_tx
                .clone()
                .ok_or_else(|| "Named Pipe channel is closed.".to_string())?
        };
        let req_id = format!("cmd-{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let msg = json!({
            "version": NATIVE_PROTOCOL_VERSION,
            "type": "ytm.command",
            "requestId": req_id,
            "command": command,
        });
        tx.send(msg.to_string())
            .map_err(|_| "Failed to write command to Named Pipe.".to_string())
    }

    pub async fn call_extension_bridge(
        &self,
        request: serde_json::Value,
        timeout_ms: u64,
    ) -> Result<serde_json::Value, String> {
        let call_id = format!("br-{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let (resp_tx, resp_rx) = oneshot::channel();
        let outbound_tx = {
            let mut guard = self.inner.lock().unwrap();
            if !guard.extension_connected {
                return Err("Chrome Extension is not connected.".to_string());
            }
            let Some(tx) = guard.outbound_tx.clone() else {
                return Err("Named Pipe channel unavailable.".to_string());
            };
            guard.pending_bridge.insert(call_id.clone(), resp_tx);
            tx
        };

        let envelope = json!({
            "version": NATIVE_PROTOCOL_VERSION,
            "type": "bridge.request",
            "id": call_id,
            "request": request,
        });

        if outbound_tx.send(envelope.to_string()).is_err() {
            let mut guard = self.inner.lock().unwrap();
            guard.pending_bridge.remove(&call_id);
            return Err("Failed to send bridge request over Named Pipe.".to_string());
        }

        match tokio::time::timeout(std::time::Duration::from_millis(timeout_ms), resp_rx).await {
            Ok(Ok(response)) => Ok(response),
            Ok(Err(_)) => Err("Extension disconnected before replying.".to_string()),
            Err(_) => {
                let mut guard = self.inner.lock().unwrap();
                guard.pending_bridge.remove(&call_id);
                Err(format!(
                    "Timed out waiting for Chrome Extension response ({timeout_ms}ms)."
                ))
            }
        }
    }

    fn emit_status(&self, app: &AppHandle) {
        let snap = self.snapshot();
        let _ = app.emit("desktop://connection", &snap);
    }

    #[cfg(windows)]
    pub fn start_named_pipe_server(&self, app: AppHandle) {
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            use tokio::net::windows::named_pipe::ServerOptions;

            let pipe_name = named_pipe_name();
            let mut first = true;
            loop {
                let server_res = ServerOptions::new()
                    .first_pipe_instance(first)
                    .reject_remote_clients(true)
                    .create(&pipe_name);
                first = false;

                let server = match server_res {
                    Ok(s) => s,
                    Err(e) => {
                        eprintln!("Hello Music IPC: failed to create named pipe {pipe_name}: {e}");
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        continue;
                    }
                };

                if let Err(e) = server.connect().await {
                    eprintln!("Hello Music IPC: pipe connect error: {e}");
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                    continue;
                }

                let client_id = hub.next_id.fetch_add(1, Ordering::Relaxed);
                let client_hub = hub.clone();
                let client_app = app.clone();
                tokio::spawn(async move {
                    client_hub
                        .handle_pipe_client(client_id, server, client_app)
                        .await;
                });
            }
        });
    }

    #[cfg(windows)]
    async fn handle_pipe_client(
        &self,
        client_id: u64,
        pipe: tokio::net::windows::named_pipe::NamedPipeServer,
        app: AppHandle,
    ) {
        let (reader, mut writer) = tokio::io::split(pipe);
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        {
            let mut guard = self.inner.lock().unwrap();
            guard.active_client_id = client_id;
            guard.outbound_tx = Some(tx.clone());
            guard.last_heartbeat_at = Some(now_epoch_ms());
        }

        // Immediately announce to `hellomusic-native-host.exe` that Hello Music Desktop is running and connected.
        let welcome = json!({
            "version": NATIVE_PROTOCOL_VERSION,
            "type": "host.status",
            "hostVersion": HOST_VERSION,
            "desktopRunning": true,
            "pipeConnected": true,
            "appVersion": HOST_VERSION,
            "sentAt": now_epoch_ms(),
        });
        let _ = tx.send(welcome.to_string());

        let write_task = tokio::spawn(async move {
            while let Some(mut line) = rx.recv().await {
                line.push('\n');
                if writer.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if writer.flush().await.is_err() {
                    break;
                }
            }
        });

        let mut lines = BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if line.trim().is_empty() || line.len() > crate::protocol::MAX_INBOUND_FRAME_BYTES {
                continue;
            }
            let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            let Ok(msg_type) = validate_v1_message(&parsed) else {
                continue;
            };
            self.process_inbound_message(client_id, msg_type, &parsed, &tx, &app);
        }

        write_task.abort();

        // Clean up only if this client is still the active one (a newer reconnect may have already replaced it).
        let should_emit = {
            let mut guard = self.inner.lock().unwrap();
            if guard.active_client_id == client_id {
                guard.extension_connected = false;
                guard.outbound_tx = None;
                guard.ytm = YtmTabTrackState::default();
                guard.pending_bridge.clear();
                true
            } else {
                false
            }
        };
        if should_emit {
            self.emit_status(&app);
            let _ = app.emit("desktop://ytm-state", &YtmTabTrackState::default());
        }
    }

    fn process_inbound_message(
        &self,
        client_id: u64,
        msg_type: &str,
        parsed: &serde_json::Value,
        tx: &mpsc::UnboundedSender<String>,
        app: &AppHandle,
    ) {
        let now = now_epoch_ms();
        match msg_type {
            "hello" => {
                let ext_ver = parsed
                    .get("extensionVersion")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                {
                    let mut guard = self.inner.lock().unwrap();
                    guard.active_client_id = client_id;
                    guard.extension_connected = true;
                    guard.extension_version = ext_ver;
                    guard.last_heartbeat_at = Some(now);
                }
                let ack = json!({
                    "version": NATIVE_PROTOCOL_VERSION,
                    "type": "host.status",
                    "hostVersion": HOST_VERSION,
                    "desktopRunning": true,
                    "pipeConnected": true,
                    "appVersion": HOST_VERSION,
                    "sentAt": now,
                });
                let _ = tx.send(ack.to_string());
                self.emit_status(app);
            }
            "heartbeat" => {
                let seq = parsed.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
                let became_connected = {
                    let mut guard = self.inner.lock().unwrap();
                    let was = guard.extension_connected;
                    guard.active_client_id = client_id;
                    guard.extension_connected = true;
                    guard.last_heartbeat_at = Some(now);
                    !was
                };
                let ack = json!({
                    "version": NATIVE_PROTOCOL_VERSION,
                    "type": "heartbeat.ack",
                    "seq": seq,
                    "desktopRunning": true,
                    "sentAt": now,
                });
                let _ = tx.send(ack.to_string());
                if became_connected {
                    self.emit_status(app);
                }
            }
            "ytm.state" => {
                if let Some(state_val) = parsed.get("state") {
                    if let Ok(ytm_state) =
                        serde_json::from_value::<YtmTabTrackState>(state_val.clone())
                    {
                        {
                            let mut guard = self.inner.lock().unwrap();
                            guard.active_client_id = client_id;
                            guard.extension_connected = true;
                            guard.last_heartbeat_at = Some(now);
                            guard.ytm = ytm_state.clone();
                        }
                        let _ = app.emit("desktop://ytm-state", &ytm_state);
                        self.emit_status(app);
                    }
                }
            }
            "bridge.response" => {
                let Some(id) = parsed.get("id").and_then(|v| v.as_str()) else {
                    return;
                };
                let Some(resp) = parsed.get("response").cloned() else {
                    return;
                };
                let sender = {
                    let mut guard = self.inner.lock().unwrap();
                    guard.last_heartbeat_at = Some(now);
                    guard.pending_bridge.remove(id)
                };
                if let Some(ch) = sender {
                    let _ = ch.send(resp);
                }
            }
            "bridge.event" => {
                if let Some(payload) = parsed.get("payload") {
                    {
                        let mut guard = self.inner.lock().unwrap();
                        guard.last_heartbeat_at = Some(now);
                    }
                    let _ = app.emit("desktop://bridge-event", payload);
                }
            }
            _ => {}
        }
    }
}
