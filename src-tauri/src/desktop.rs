use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
};
use tauri::State;
use uuid::Uuid;
#[derive(Default)]
pub struct Desktop {
    pub keys: Mutex<HashMap<String, PathBuf>>,
    pub logs: Mutex<HashMap<String, PathBuf>>,
    pub trust: tokio::sync::Mutex<()>,
}
pub fn legacy_host(endpoint: &str) -> anyhow::Result<Option<String>> {
    let Some(dir) = std::env::var_os("APPDATA") else {
        return Ok(None);
    };
    let path = PathBuf::from(dir).join("shellx").join("known-hosts.json");
    match std::fs::read(path) {
        Ok(data) => Ok(serde_json::from_slice::<HashMap<String, String>>(&data)?.remove(endpoint)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
#[tauri::command]
pub async fn pick_key(state: State<'_, Desktop>) -> Result<Value, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Select an SSH private key")
        .pick_file()
        .await
    else {
        return Ok(Value::Null);
    };
    let id = Uuid::new_v4().to_string();
    state
        .keys
        .lock()
        .unwrap()
        .insert(id.clone(), file.path().into());
    Ok(json!({"id":id,"name":file.file_name()}))
}
#[tauri::command]
pub fn release_key(state: State<Desktop>, id: String) {
    state.keys.lock().unwrap().remove(&id);
}

#[tauri::command]
pub async fn save_terminal_output(name: String, text: String) -> Result<bool, String> {
    let filename = if name.starts_with("ShellX-")
        && name.ends_with(".txt")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    {
        name.as_str()
    } else {
        "ShellX-terminal.txt"
    };
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Save terminal output")
        .add_filter("Text files", &["txt"])
        .set_file_name(filename)
        .save_file()
        .await
    else {
        return Ok(false);
    };
    file.write(text.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn clipboard_read() -> Result<String, String> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.get_text())
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn clipboard_write(text: String) -> Result<(), String> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_text(text))
        .map_err(|e| e.to_string())
}
pub fn credential_key(group: &str, id: &str) -> anyhow::Result<String> {
    anyhow::ensure!(
        matches!(group, "profile" | "login")
            && (1..=128).contains(&id.len())
            && id.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
        "Invalid credential ID."
    );
    if Uuid::parse_str(id).is_ok() {
        return Ok(format!("{group}:{id}"));
    }
    // Keep legacy references stable and distinct even on case-insensitive vaults.
    let encoded: String = id.bytes().map(|b| format!("{b:02x}")).collect();
    Ok(format!("{group}:legacy:{encoded}"))
}

pub fn credential_entry(group: &str, id: &str) -> anyhow::Result<keyring::Entry> {
    Ok(keyring::Entry::new("ShellX", &credential_key(group, id)?)?)
}

#[tauri::command]
pub fn secret(
    group: String,
    id: String,
    action: String,
    password: Option<String>,
) -> Result<Value, String> {
    let entry = credential_entry(&group, &id).map_err(|e| e.to_string())?;
    match action.as_str() {
        "get" => match entry.get_password() {
            Ok(v) => Ok(json!(v)),
            Err(keyring::Error::NoEntry) => Ok(Value::Null),
            Err(e) => Err(e.to_string()),
        },
        "delete" => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(json!(true)),
            Err(e) => Err(e.to_string()),
        },
        "save" => entry
            .set_password(password.as_deref().ok_or("Missing password.")?)
            .map(|_| json!(true))
            .map_err(|e| e.to_string()),
        _ => Err("Unknown credential operation.".into()),
    }
}
#[tauri::command]
pub fn open_downloads() -> Result<(), String> {
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    std::process::Command::new(program)
        .arg("https://github.com/kaLLabuNNga/ShellX/releases")
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_log_folder(state: State<Desktop>, path: PathBuf) -> Result<(), String> {
    if !state.logs.lock().unwrap().values().any(|known| known == &path) {
        return Err("Unknown log.".into());
    }
    let folder = path.parent().ok_or("Invalid log path.")?;
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    std::process::Command::new(program)
        .arg(folder)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
