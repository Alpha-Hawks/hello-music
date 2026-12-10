use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};

pub const NATIVE_HOST_NAME: &str = "com.hellomusic.desktop";
pub const NATIVE_PROTOCOL_VERSION: u32 = 1;
pub const STABLE_CHROME_EXTENSION_ID: &str = "pkddffeebcmhhanjcigilehaeonkkfih";
pub const HOST_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Maximum inbound Native Messaging / Named Pipe frame size (4 MiB).
pub const MAX_INBOUND_FRAME_BYTES: usize = 4 * 1024 * 1024;
/// Chrome's Native Messaging limit for messages sent from native host -> Chrome (1 MiB).
pub const MAX_CHROME_OUTBOUND_BYTES: usize = 1024 * 1024;

/// Validates a 32-character lowercase Chrome extension ID (`a`..=`p`).
pub fn is_valid_chrome_extension_id(id: &str) -> bool {
    let trimmed = id.trim();
    trimmed.len() == 32 && trimmed.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

/// Per-user Windows Named Pipe path connecting `hellomusic-native-host.exe` to `hello-music.exe`.
pub fn named_pipe_name() -> String {
    let raw_user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "default".to_string());
    let clean_user: String = raw_user
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    format!(r"\\.\pipe\hellomusic-desktop-v1-{clean_user}")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YtmTabTrackState {
    pub available: bool,
    #[serde(default)]
    pub user_signed_in: bool,
    pub tab_id: Option<i64>,
    pub video_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub duration_sec: f64,
    pub position_sec: f64,
    pub playback_state: String,
    pub can_play_pause: bool,
    pub can_next: bool,
    pub can_previous: bool,
    pub can_seek: bool,
    pub updated_at: u64,
}

impl Default for YtmTabTrackState {
    fn default() -> Self {
        Self {
            available: false,
            user_signed_in: false,
            tab_id: None,
            video_id: None,
            title: String::new(),
            artist: String::new(),
            album: None,
            artwork_url: None,
            duration_sec: 0.0,
            position_sec: 0.0,
            playback_state: "idle".to_string(),
            can_play_pause: false,
            can_next: false,
            can_previous: false,
            can_seek: false,
            updated_at: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtmPlaybackCommand {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seek_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConnectionSnapshot {
    pub is_desktop_app: bool,
    pub native_host_registered: bool,
    pub native_host_manifest_path: Option<String>,
    pub unpacked_extension_dir: Option<String>,
    pub allowed_extension_ids: Vec<String>,
    pub extension_connected: bool,
    pub extension_version: Option<String>,
    pub last_heartbeat_at: Option<u64>,
    pub ytm: YtmTabTrackState,
}

/// Validates that a parsed JSON value is a well-formed v1 Native Messaging object.
pub fn validate_v1_message(val: &serde_json::Value) -> Result<&str, String> {
    let obj = val
        .as_object()
        .ok_or_else(|| "Message must be a JSON object".to_string())?;
    let ver = obj
        .get("version")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| "Missing numeric 'version' field".to_string())?;
    if ver != NATIVE_PROTOCOL_VERSION as u64 {
        return Err(format!(
            "Unsupported protocol version {ver} (expected {NATIVE_PROTOCOL_VERSION})"
        ));
    }
    let msg_type = obj
        .get("type")
        .and_then(|t| t.as_str())
        .ok_or_else(|| "Missing string 'type' field".to_string())?;
    if msg_type.is_empty() || msg_type.len() > 64 {
        return Err("Invalid 'type' length".to_string());
    }
    Ok(msg_type)
}

/// Reads one Chrome Native Messaging frame (4-byte little-endian length + UTF-8 JSON).
pub fn read_native_frame<R: Read>(reader: &mut R) -> io::Result<Option<serde_json::Value>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > MAX_INBOUND_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Invalid Native Messaging frame size: {len} bytes"),
        ));
    }
    let mut payload = vec![0u8; len];
    reader.read_exact(&mut payload)?;
    let parsed: serde_json::Value = serde_json::from_slice(&payload)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("Malformed JSON: {e}")))?;
    Ok(Some(parsed))
}

/// Writes one Chrome Native Messaging frame (4-byte little-endian length + UTF-8 JSON).
pub fn write_native_frame<W: Write>(writer: &mut W, value: &serde_json::Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
    if bytes.len() > MAX_CHROME_OUTBOUND_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!(
                "Outbound Native Messaging payload ({}) exceeds Chrome 1 MiB limit",
                bytes.len()
            ),
        ));
    }
    let len_bytes = (bytes.len() as u32).to_le_bytes();
    writer.write_all(&len_bytes)?;
    writer.write_all(&bytes)?;
    writer.flush()?;
    Ok(())
}

pub fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn validates_chrome_extension_ids() {
        assert!(is_valid_chrome_extension_id(STABLE_CHROME_EXTENSION_ID));
        assert!(!is_valid_chrome_extension_id("short"));
        assert!(!is_valid_chrome_extension_id("pkddffeebcmhhanjcigilehaeonkkfiz")); // 'z' invalid
        assert!(!is_valid_chrome_extension_id("PKDDFFEEBCMHHAJNCIGILEHAEONKKFIH")); // uppercase invalid
    }

    #[test]
    fn native_frame_roundtrip_and_eof() {
        let msg = serde_json::json!({
            "version": 1,
            "type": "hello",
            "extensionId": STABLE_CHROME_EXTENSION_ID,
            "extensionVersion": "1.0.0",
            "sentAt": 12345
        });
        let mut buf = Vec::new();
        write_native_frame(&mut buf, &msg).expect("write frame");
        assert_eq!(
            u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize,
            buf.len() - 4
        );

        let mut cursor = Cursor::new(buf);
        let decoded = read_native_frame(&mut cursor)
            .expect("read frame")
            .expect("some frame");
        assert_eq!(validate_v1_message(&decoded).unwrap(), "hello");
        assert_eq!(decoded, msg);

        // Clean EOF returns Ok(None)
        assert!(read_native_frame(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn rejects_wrong_protocol_version() {
        let bad = serde_json::json!({ "version": 99, "type": "hello" });
        assert!(validate_v1_message(&bad).is_err());
    }

    #[test]
    fn generates_safe_user_scoped_pipe_name() {
        let name = named_pipe_name();
        assert!(name.starts_with(r"\\.\pipe\hellomusic-desktop-v1-"));
    }
}
