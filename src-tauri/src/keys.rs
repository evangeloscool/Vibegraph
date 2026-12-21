//! "Remember on this PC": AI keys in a file only this Windows account can read (DPAPI).
//! Written only when the user ticks the box, and deleted when they untick it.

use tauri::Manager;

fn file(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("keys.bin"))
}

/// The remembered keys as JSON, or nothing.
#[tauri::command]
pub fn load_keys(app: tauri::AppHandle) -> Option<String> {
    let sealed = std::fs::read(file(&app).ok()?).ok()?;
    String::from_utf8(crypt(&sealed, false).ok()?).ok()
}

/// Remembers the keys, or forgets them when there is nothing to keep.
#[tauri::command]
pub fn save_keys(app: tauri::AppHandle, keys: Option<String>) -> Result<(), String> {
    let path = file(&app)?;
    let Some(keys) = keys else {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    };
    let sealed = crypt(keys.as_bytes(), true)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, sealed).map_err(|e| e.to_string())
}

/// Pages the app links to: where keys are made, and the Privacy window's links. Nothing else can be
/// opened from the interface.
const NOTICE_PAGES: [&str; 12] = [
    "https://aistudio.google.com/apikey",
    "https://platform.openai.com/api-keys",
    "https://openrouter.ai/settings/keys",
    "https://console.groq.com/keys",
    "https://console.mistral.ai/api-keys",
    "https://ai.google.dev/gemini-api/terms",
    "https://policies.google.com/privacy",
    "https://huggingface.co/privacy",
    "https://www.jsdelivr.com/terms/privacy-policy-jsdelivr-net",
    "https://privacy.microsoft.com/privacystatement",
    "https://huggingface.co/onnx-community/EdgeTAM-ONNX",
    "https://huggingface.co/onnx-community/depth-anything-v2-small",
];

#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    if !NOTICE_PAGES.contains(&url.as_str()) {
        return Err("Unknown page".into());
    }
    open(&url)
}

/// Opens the licence texts of the included software, installed next to the app.
#[tauri::command]
pub fn open_licences(app: tauri::AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .resolve("THIRD_PARTY_NOTICES.txt", tauri::path::BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err("Licence file missing".into());
    }
    let path = path.to_string_lossy();
    open(path.strip_prefix(r"\\?\").unwrap_or(&path))
}

fn open(what: &str) -> Result<(), String> {
    #[cfg(windows)]
    let started = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", what])
        .spawn();
    #[cfg(target_os = "macos")]
    let started = std::process::Command::new("open").arg(what).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let started = std::process::Command::new("xdg-open").arg(what).spawn();
    started.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn crypt(data: &[u8], seal: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let none = std::ptr::null();
    // SAFETY: `input` points at `data` for the whole call; Windows allocates `out`, freed below.
    unsafe {
        let ok = if seal {
            CryptProtectData(
                &input,
                none,
                none.cast(),
                none.cast(),
                none.cast(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                none.cast(),
                none.cast(),
                none.cast(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err("Windows could not protect the keys".into());
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}

#[cfg(not(windows))]
fn crypt(_data: &[u8], _seal: bool) -> Result<Vec<u8>, String> {
    Err("Remembering keys works on Windows only".into())
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn keys_are_unreadable_on_disk_and_come_back() {
        let text = r#"{"geminiKey":"test-only-κλειδί"}"#;
        let sealed = super::crypt(text.as_bytes(), true).unwrap();
        assert!(!sealed.windows(9).any(|w| w == b"test-only"));
        assert_eq!(super::crypt(&sealed, false).unwrap(), text.as_bytes());
        assert!(super::crypt(b"not sealed", false).is_err());
    }
}
