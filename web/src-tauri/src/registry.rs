use crate::protocol::{
    is_valid_chrome_extension_id, NATIVE_HOST_NAME, STABLE_CHROME_EXTENSION_ID,
};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct NativeHostRegistration {
    pub registered: bool,
    pub manifest_path: PathBuf,
    pub host_exe_path: PathBuf,
    pub extension_ids: Vec<String>,
}

const CHROMIUM_REGISTRY_ROOTS: &[&str] = &[
    r"Software\Google\Chrome\NativeMessagingHosts",
    r"Software\Chromium\NativeMessagingHosts",
    r"Software\Microsoft\Edge\NativeMessagingHosts",
    r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts",
];

fn manifest_storage_dir() -> PathBuf {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(local_app_data)
            .join("HelloMusic")
            .join("NativeMessagingHosts")
    } else {
        std::env::temp_dir()
            .join("HelloMusic")
            .join("NativeMessagingHosts")
    }
}

fn custom_ids_config_path() -> PathBuf {
    manifest_storage_dir().join("extension-ids.json")
}

pub fn load_allowed_extension_ids(extra_id: Option<&str>) -> Vec<String> {
    let mut ids = vec![STABLE_CHROME_EXTENSION_ID.to_string()];
    let cfg_path = custom_ids_config_path();
    if let Ok(raw) = fs::read_to_string(&cfg_path) {
        if let Ok(saved) = serde_json::from_str::<Vec<String>>(&raw) {
            for id in saved {
                let clean = id.trim().to_string();
                if is_valid_chrome_extension_id(&clean) && !ids.contains(&clean) {
                    ids.push(clean);
                }
            }
        }
    }
    if let Some(extra) = extra_id {
        let clean = extra.trim().to_string();
        if is_valid_chrome_extension_id(&clean) && !ids.contains(&clean) {
            ids.push(clean);
        }
    }
    ids
}

fn save_allowed_extension_ids(ids: &[String]) {
    let dir = manifest_storage_dir();
    let _ = fs::create_dir_all(&dir);
    if let Ok(serialized) = serde_json::to_string_pretty(ids) {
        let _ = fs::write(custom_ids_config_path(), serialized);
    }
}

/// Locates `hellomusic-native-host.exe` next to the running binary or inside Tauri's binaries/resources folder.
pub fn locate_native_host_exe() -> Option<PathBuf> {
    let current = std::env::current_exe().ok()?;
    if current
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case("hellomusic-native-host.exe"))
        .unwrap_or(false)
    {
        return Some(current);
    }
    let dir = current.parent()?;
    let candidates = [
        dir.join("hellomusic-native-host.exe"),
        dir.join("binaries").join("hellomusic-native-host.exe"),
        dir.join("resources").join("hellomusic-native-host.exe"),
    ];
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Builds the exact Chrome Native Messaging Host JSON manifest.
pub fn build_native_host_manifest(host_exe_path: &Path, extension_ids: &[String]) -> String {
    let origins: Vec<String> = extension_ids
        .iter()
        .filter(|id| is_valid_chrome_extension_id(id))
        .map(|id| format!("chrome-extension://{}/", id.trim()))
        .collect();

    let payload = json!({
        "name": NATIVE_HOST_NAME,
        "description": "Hello Music Desktop Native Messaging Host",
        "path": host_exe_path.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": origins,
    });
    serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string())
}

/// Writes `com.hellomusic.desktop.json` and registers HKCU NativeMessagingHosts keys on Windows.
pub fn ensure_native_host_registered(
    explicit_host_exe: Option<PathBuf>,
    extra_extension_id: Option<&str>,
) -> Result<NativeHostRegistration, String> {
    if let Some(extra) = extra_extension_id {
        if !extra.trim().is_empty() && !is_valid_chrome_extension_id(extra) {
            return Err(format!(
                "Invalid Chrome Extension ID '{}': expected 32 lowercase characters a-p.",
                extra.trim()
            ));
        }
    }

    let host_exe = explicit_host_exe
        .or_else(locate_native_host_exe)
        .ok_or_else(|| "hellomusic-native-host.exe could not be found next to the application.".to_string())?;

    let extension_ids = load_allowed_extension_ids(extra_extension_id);
    save_allowed_extension_ids(&extension_ids);

    let manifest_content = build_native_host_manifest(&host_exe, &extension_ids);

    // Prefer writing next to the installed exe when writable, falling back to %LOCALAPPDATA%\HelloMusic\NativeMessagingHosts.
    let adjacent_manifest = host_exe
        .parent()
        .map(|p| p.join(format!("{NATIVE_HOST_NAME}.json")));

    let manifest_path = if let Some(adj) = adjacent_manifest.filter(|adj| fs::write(adj, &manifest_content).is_ok()) {
        // Also keep a mirror in %LOCALAPPDATA% for reference.
        let fallback_dir = manifest_storage_dir();
        let _ = fs::create_dir_all(&fallback_dir);
        let _ = fs::write(fallback_dir.join(format!("{NATIVE_HOST_NAME}.json")), &manifest_content);
        adj
    } else {
        let dir = manifest_storage_dir();
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create manifest directory {}: {e}", dir.display()))?;
        let path = dir.join(format!("{NATIVE_HOST_NAME}.json"));
        fs::write(&path, &manifest_content)
            .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
        path
    };

    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let manifest_str = manifest_path.to_string_lossy().to_string();
        for root in CHROMIUM_REGISTRY_ROOTS {
            let subkey_path = format!(r"{root}\{NATIVE_HOST_NAME}");
            let (key, _) = hkcu
                .create_subkey(&subkey_path)
                .map_err(|e| format!("Failed to register HKCU\\{subkey_path}: {e}"))?;
            key.set_value("", &manifest_str)
                .map_err(|e| format!("Failed to set default value on HKCU\\{subkey_path}: {e}"))?;
        }
    }

    Ok(NativeHostRegistration {
        registered: is_native_host_registered(),
        manifest_path,
        host_exe_path: host_exe,
        extension_ids,
    })
}

/// Checks whether `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.hellomusic.desktop` points to an existing manifest & exe.
pub fn is_native_host_registered() -> bool {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let subkey_path = format!(r"Software\Google\Chrome\NativeMessagingHosts\{NATIVE_HOST_NAME}");
        let Ok(key) = hkcu.open_subkey(&subkey_path) else {
            return false;
        };
        let Ok(manifest_str) = key.get_value::<String, _>("") else {
            return false;
        };
        let manifest_path = PathBuf::from(&manifest_str);
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            return false;
        };
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return false;
        };
        let Some(exe_str) = parsed.get("path").and_then(|v| v.as_str()) else {
            return false;
        };
        Path::new(exe_str).is_file()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn registered_manifest_path() -> Option<String> {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let subkey_path = format!(r"Software\Google\Chrome\NativeMessagingHosts\{NATIVE_HOST_NAME}");
        hkcu.open_subkey(&subkey_path)
            .ok()
            .and_then(|k| k.get_value::<String, _>("").ok())
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// Removes HKCU NativeMessagingHosts registry keys and local manifest files during uninstall.
pub fn unregister_native_host() -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Some(manifest_str) = registered_manifest_path() {
            let _ = fs::remove_file(manifest_str);
        }
        for root in CHROMIUM_REGISTRY_ROOTS {
            let subkey_path = format!(r"{root}\{NATIVE_HOST_NAME}");
            let _ = hkcu.delete_subkey_all(&subkey_path);
        }
    }
    let dir_manifest = manifest_storage_dir().join(format!("{NATIVE_HOST_NAME}.json"));
    let _ = fs::remove_file(dir_manifest);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_chrome_native_host_manifest() {
        let exe = PathBuf::from(r"C:\Program Files\Hello Music\hellomusic-native-host.exe");
        let ids = vec![STABLE_CHROME_EXTENSION_ID.to_string()];
        let json_str = build_native_host_manifest(&exe, &ids);
        let parsed: serde_json::Value = serde_json::from_str(&json_str).expect("valid json");
        assert_eq!(parsed["name"], NATIVE_HOST_NAME);
        assert_eq!(parsed["type"], "stdio");
        assert_eq!(
            parsed["allowed_origins"][0],
            format!("chrome-extension://{STABLE_CHROME_EXTENSION_ID}/")
        );
    }
}
