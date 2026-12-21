//! Saving projects and exports.

// Only a native dialog can grant a destination. The webview retains an opaque tab ID.
#[derive(Default)]
pub struct ProjectLocations(std::sync::Mutex<std::collections::HashMap<String, std::path::PathBuf>>);

#[tauri::command]
pub async fn save_document(
    window: tauri::WebviewWindow,
    locations: tauri::State<'_, ProjectLocations>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        _ => return Err("Missing file contents".into()),
    };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    let name = percent_decode(header("x-name"));
    let ext = name.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
    if name.contains(['/', '\\', ':']) || !matches!(ext, "vibegraph" | "png" | "jpg" | "webp" | "tif" | "psd" | "psb")
    {
        return Err("Invalid output name".into());
    }
    let id = header("x-project").to_owned();
    let project = ext == "vibegraph" && !id.is_empty();
    let prior = if project && header("x-save-as") != "1" {
        locations
            .0
            .lock()
            .map_err(|_| "Save state unavailable")?
            .get(&id)
            .cloned()
    } else {
        None
    };
    let path = if let Some(path) = prior {
        path
    } else {
        let filters = match ext {
            "jpg" => vec!["jpg", "jpeg"],
            "tif" => vec!["tif", "tiff"],
            _ => vec![ext],
        };
        let Some(file) = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title(if project { "Save Project As" } else { "Export As" })
            .set_file_name(&name)
            .add_filter(ext.to_uppercase(), &filters)
            .save_file()
            .await
        else {
            return Ok(None);
        };
        let path = file.path().to_owned();
        if !filters
            .iter()
            .any(|e| path.extension().is_some_and(|x| x.eq_ignore_ascii_case(e)))
        {
            return Err(format!("Choose a .{ext} filename"));
        }
        path
    };
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || write_safely(&target, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    if project {
        let mut paths = locations.0.lock().map_err(|_| "Save state unavailable")?;
        paths.retain(|_, p| p != &path);
        paths.insert(id, path.clone());
    }
    Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
}

// Replace only after a complete write, so a failed save leaves the original intact.
fn write_safely(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::{
        fs,
        io::Write,
        sync::atomic::{AtomicU64, Ordering},
    };
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let temp = path.with_file_name(format!(
        ".vibegraph-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&temp)?;
    let result = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    let result = result.and_then(|_| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

/// Native "choose folder" dialog. None when cancelled.
#[tauri::command]
pub async fn pick_export_folder() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .set_title("Export photos to folder")
        .pick_folder()
        .await
        .map(|h| h.path().display().to_string())
}

/// Writes one exported file (raw IPC body) into a folder. Headers: `x-dir`, `x-name` (URI-encoded).
/// Only the bare file name is used (no paths), and existing files are never overwritten:
/// a clash becomes `name (1).jpg`, `name (2).jpg`, ...  Returns the path written.
#[tauri::command]
pub async fn write_export_file(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        _ => return Err("write_export_file expects the file bytes as the request body".into()),
    };
    let header = |k: &str| -> Result<String, String> {
        let v = request.headers().get(k).ok_or(format!("missing {k}"))?;
        let v = v.to_str().map_err(|e| e.to_string())?;
        Ok(percent_decode(v))
    };
    let dir = std::path::PathBuf::from(header("x-dir")?);
    let name = header("x-name")?;
    if !dir.is_dir() {
        return Err(format!("Folder not found: {}", dir.display()));
    }
    let name = std::path::Path::new(&name)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty() && *n != "." && *n != "..")
        .ok_or("Invalid file name")?
        .to_string();
    let p = std::path::Path::new(&name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("photo").to_string();
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    let mut path = dir.join(&name);
    let mut n = 1;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    tokio::fs::write(&path, bytes)
        .await
        .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    Ok(path.display().to_string())
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    #[test]
    fn percent_decoding() {
        assert_eq!(
            super::percent_decode("C%3A%5CUsers%5Cme%5CPhotos"),
            "C:\\Users\\me\\Photos"
        );
        assert_eq!(super::percent_decode("DSC_0010-edit.jpg"), "DSC_0010-edit.jpg");
        assert_eq!(super::percent_decode("caf%C3%A9.jpg"), "café.jpg");
        assert_eq!(super::percent_decode("50%"), "50%");
    }
}
