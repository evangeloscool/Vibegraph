mod ai;
mod files;
mod keys;
mod mask_ops;
mod raw;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            {
                use tauri::Manager;
                use windows_core::Interface;
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                let window = app.get_webview_window("main").ok_or("Missing main window")?;
                window.with_webview(|webview| {
                    // Called on the WebView UI thread. DOM handlers provide the editor menus.
                    let configure = || unsafe {
                        let settings = webview.controller().CoreWebView2()?.Settings()?;
                        settings.SetAreDefaultContextMenusEnabled(false)?;
                        settings.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)
                    };
                    if let Err(error) = configure() {
                        eprintln!("WebView shortcut configuration failed: {error}");
                    }
                })?;
            }
            Ok(())
        })
        .manage(files::ProjectLocations::default())
        .invoke_handler(tauri::generate_handler![
            ai::get_env_config,
            ai::stream_openui_panel,
            ai::ideogram_edit,
            ai::gemini_image_edit,
            mask_ops::inpaint_content_aware,
            ai::gemini_label_object,
            raw::decode_raw,
            raw::raw_thumbnail,
            files::save_document,
            files::pick_export_folder,
            files::write_export_file,
            keys::load_keys,
            keys::save_keys,
            keys::open_link,
            keys::open_licences
        ])
        .run(tauri::generate_context!())
        .expect("error while running Vibegraph");
}
