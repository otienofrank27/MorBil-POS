use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

mod hardware;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeInfo {
    pub platform: &'static str,
    pub arch: &'static str,
    pub app_version: String,
    pub storage_mode: &'static str,
}

fn settings_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data directory: {e}"))?;
    Ok(dir.join("morbil_pos_settings.json"))
}

#[tauri::command]
fn get_desktop_runtime_info(app: tauri::AppHandle) -> DesktopRuntimeInfo {
    DesktopRuntimeInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        app_version: app.package_info().version.to_string(),
        storage_mode: "tauri-app-data-json",
    }
}

#[tauri::command]
fn load_local_settings(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = settings_file_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Failed to read local settings: {e}"))?;
    Ok(Some(content))
}

#[tauri::command]
fn save_local_settings(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    let path = settings_file_path(&app)?;
    fs::write(&path, payload).map_err(|e| format!("Failed to write local settings: {e}"))
}

#[tauri::command]
fn clear_local_settings(app: tauri::AppHandle) -> Result<(), String> {
    let path = settings_file_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Failed to clear local settings: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            load_local_settings,
            save_local_settings,
            clear_local_settings,
            hardware::printer::list_installed_printers,
            hardware::printer::get_printer_status,
            hardware::printer::print_raw_escpos,
            hardware::printer::print_windows_document,
            hardware::printer::print_network_escpos,
            hardware::scanner::list_scanner_capabilities,
            hardware::scanner::validate_hardware_barcode
        ])
        .run(tauri::generate_context!())
        .expect("error while running MorBil POS desktop application");
}
