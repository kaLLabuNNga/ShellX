use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::File,
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub session_id: String,
    pub host: String,
    pub port: Option<u16>,
    #[serde(default)]
    pub username: String,
    pub auth_type: Option<String>,
    pub password: Option<String>,
    pub key_id: Option<String>,
    pub passphrase: Option<String>,
    #[serde(default)]
    pub prompt_passphrase: bool,
    pub cols: Option<u32>,
    pub rows: Option<u32>,
    pub auto_log: Option<AutoLog>,
    pub serial: Option<crate::wire::SerialSettings>,
}
#[derive(Deserialize)]
pub struct AutoLog {
    name: String,
    folder: Option<PathBuf>,
}

#[tauri::command]
pub async fn pick_log_folder() -> Option<PathBuf> {
    rfd::AsyncFileDialog::new()
        .set_title("Choose log folder")
        .pick_folder()
        .await
        .map(|p| p.path().to_owned())
}

fn create_log(
    folder: &std::path::Path,
    name: &str,
    stamp: &str,
) -> std::io::Result<(File, PathBuf)> {
    let name: String = name
        .chars()
        .take(80)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    // Windows reserves device names even when followed by an extension.
    let mut name = name.trim_matches([' ', '.']).to_owned();
    if name.is_empty() {
        name.push_str("session");
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "NUL" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
    ) || stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
        .is_some_and(|n| {
            matches!(
                n,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    {
        name.insert(0, '_');
    }
    for i in 1u64.. {
        let suffix = if i == 1 {
            String::new()
        } else {
            format!("_{i}")
        };
        let path = folder.join(format!("{name}_{stamp}{suffix}.log"));
        match File::options().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((file, path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    unreachable!()
}

pub enum Input {
    Data(String),
    Size(u32, u32),
    Answer(String, Vec<String>),
    CancelAuth(String),
}
pub struct Session {
    pub files: std::sync::OnceLock<crate::sftp::Access>,
    pub app: AppHandle,
    pub id: String,
    pub host: String,
    auto_log: Option<AutoLog>,
    input: mpsc::Sender<Input>,
    log: Mutex<Option<(File, PathBuf)>>,
}
// Serialize output directly from the transport buffer, preserving the existing event schema.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Output<'a> {
    r#type: &'static str,
    session_id: &'a str,
    bytes: &'a [u8],
}

impl Session {
    fn remember_log(&self, path: &std::path::Path) {
        let desktop = self.app.state::<crate::desktop::Desktop>();
        let mut paths = desktop.logs.lock().unwrap();
        if self.app.state::<Sessions>().get(&self.id).is_ok_and(|s| std::ptr::eq(s.as_ref(), self)) {
            paths.insert(self.id.clone(), path.to_owned());
        }
    }

    pub fn event(&self, kind: &str, mut details: Value) {
        details["type"] = json!(kind);
        details["sessionId"] = json!(self.id);
        let _ = self.app.emit("session-event", details);
    }
    pub fn output(&self, data: &[u8]) -> Result<()> {
        let mut active = self.log.lock().unwrap();
        if let Some((file, _)) = active.as_mut() {
            if let Err(e) = file.write_all(data) {
                active.take();
                self.event("log-error", json!({"message":e.to_string()}));
            }
        }
        drop(active);
        let _ = self.app.emit("session-event", Output {
            r#type: "data",
            session_id: &self.id,
            bytes: data,
        });
        Ok(())
    }
}
pub struct Ready(Option<oneshot::Sender<Result<(), String>>>);
impl Ready {
    pub fn connected(&mut self, s: &Session, port: u32, username: &str) {
        let mut log_path = None;
        if let Some(settings) = &s.auto_log {
            let open = || -> Result<(File, PathBuf)> {
                let folder = match &settings.folder {
                    Some(folder) if folder.is_absolute() => folder.clone(),
                    Some(_) => return Err(anyhow!("Log folder must be an absolute path.")),
                    None => {
                        let folder = s.app.path().document_dir()?.join("ShellX Logs");
                        std::fs::create_dir_all(&folder)?;
                        folder
                    }
                };
                let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
                Ok(create_log(&folder, &settings.name, &stamp)?)
            };
            match open() {
                Ok((file, path)) => {
                    s.remember_log(&path);
                    log_path = Some(path.clone());
                    *s.log.lock().unwrap() = Some((file, path));
                }
                Err(e) => s.event("log-error", json!({"message":e.to_string()})),
            }
        }
        s.event(
            "connected",
            json!({"host":s.host,"port":port,"username":username,"logPath":log_path}),
        );
        if let Some(tx) = self.0.take() {
            let _ = tx.send(Ok(()));
        }
    }
}
type Entry = (Arc<Session>, oneshot::Sender<()>);
#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Entry>>);
impl Sessions {
    pub(crate) fn get(&self, id: &str) -> Result<Arc<Session>, String> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .map(|(s, _)| s.clone())
            .ok_or_else(|| "Session closed.".into())
    }
}
#[tauri::command]
pub async fn connect(app: AppHandle, mut request: Request, protocol: String) -> Result<(), String> {
    Uuid::parse_str(&request.session_id).map_err(|_| "Invalid session ID.")?;
    if request.host.trim().is_empty() || request.host.len() > 253 {
        return Err("Invalid host.".into());
    }
    let id = request.session_id.clone();
    let (input, mut rx) = mpsc::channel(256);
    let s = Arc::new(Session {
        files: Default::default(),
        app: app.clone(),
        id: id.clone(),
        host: request.host.clone(),
        auto_log: request.auto_log.take(),
        input,
        log: Mutex::default(),
    });
    let (cancel, closed) = oneshot::channel();
    {
        let sessions = app.state::<Sessions>();
        let mut map = sessions.0.lock().unwrap();
        if map.contains_key(&id) {
            return Err("Session already open.".into());
        }
        map.insert(id.clone(), (s.clone(), cancel));
    }
    let (tx, ready) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let mut ready = Ready(Some(tx));
        let result = tokio::select! {
            biased;
            _=closed=>None,
            r=async { match protocol.as_str(){
                "local"=>crate::local::run(&request,&s,&mut rx,&mut ready).await,
                "ssh"=>crate::ssh::run(&mut request,&s,&mut rx,&mut ready).await,
                "telnet"=>crate::wire::telnet(&mut request,&s,&mut rx,&mut ready).await,
                "serial"=>crate::wire::serial(&request,&s,&mut rx,&mut ready).await,
                _=>Err(anyhow!("Unknown protocol.")),
            }}=>Some(r)
        };
        let state = app.state::<Sessions>();
        let mut map = state.0.lock().unwrap();
        if map
            .get(&id)
            .is_some_and(|(current, _)| Arc::ptr_eq(current, &s))
        {
            map.remove(&id);
            match result {
                Some(Err(e)) => {
                    let msg = e.to_string();
                    let initial = ready.0.is_some();
                    s.event(
                        "error",
                        json!({"message":msg,"reconnectable":!initial && protocol!="serial" && protocol!="local"}),
                    );
                    if let Some(tx) = ready.0.take() {
                        let _ = tx.send(Err(msg));
                    }
                }
                Some(Ok(())) => s.event("closed", json!({})),
                None => {}
            }
        }
    });
    ready.await.map_err(|_| "Connection closed.".to_string())?
}
#[tauri::command]
pub fn disconnect(state: State<Sessions>, desktop: State<crate::desktop::Desktop>, session_id: String) -> bool {
    let removed = state.0.lock().unwrap().remove(&session_id).is_some();
    desktop.logs.lock().unwrap().remove(&session_id);
    removed
}
async fn send(state: State<'_, Sessions>, id: String, input: Input) -> bool {
    let Ok(s) = state.get(&id) else { return false };
    s.input.send(input).await.is_ok()
}
#[tauri::command]
pub async fn write(
    state: State<'_, Sessions>,
    session_id: String,
    data: String,
) -> Result<bool, String> {
    Ok(send(state, session_id, Input::Data(data)).await)
}
#[tauri::command]
pub async fn resize(
    state: State<'_, Sessions>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<bool, String> {
    Ok(send(
        state,
        session_id,
        Input::Size(cols.clamp(1, 1000), rows.clamp(1, 500)),
    )
    .await)
}
#[tauri::command]
pub async fn answer(
    state: State<'_, Sessions>,
    session_id: String,
    challenge_id: String,
    responses: Option<Vec<String>>,
) -> Result<bool, String> {
    let input = match responses {
        Some(answers) => Input::Answer(challenge_id, answers),
        None => Input::CancelAuth(challenge_id),
    };
    Ok(send(state, session_id, input).await)
}
#[tauri::command]
pub async fn logging(app: AppHandle, session_id: String, start: bool) -> Result<Value, String> {
    let s = app.state::<Sessions>().get(&session_id)?;
    if start {
        if let Some((_, path)) = s.log.lock().unwrap().as_ref() {
            return Ok(json!({"started":true,"path":path}));
        }
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let name = format!(
            "shellx-{}-{stamp}.log",
            s.host
                .replace(|c: char| !c.is_ascii_alphanumeric() && c != '.', "_")
        );
        let Some(file) = rfd::AsyncFileDialog::new()
            .set_title("Save session log")
            .set_file_name(name)
            .save_file()
            .await
        else {
            return Ok(json!({"started":false}));
        };
        let path = file.path().to_path_buf();
        let current = app.state::<Sessions>().get(&session_id)?;
        if !Arc::ptr_eq(&s, &current) {
            return Err("The session was restarted.".into());
        }
        let mut active = s.log.lock().unwrap();
        if let Some((_, path)) = active.as_ref() {
            return Ok(json!({"started":true,"path":path}));
        }
        let mut log = File::create(&path).map_err(|e| e.to_string())?;
        writeln!(
            log,
            "# ShellX session log\n# Host: {}\n# Raw terminal output follows.\n",
            s.host
        )
        .map_err(|e| e.to_string())?;
        s.remember_log(&path);
        *active = Some((log, path.clone()));
        Ok(json!({"started":true,"path":path}))
    } else {
        let log = s.log.lock().unwrap().take();
        Ok(json!({"stopped":log.is_some(),"path":log.map(|(_,p)|p)}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn output_event_keeps_the_byte_array_contract() {
        let output = Output { r#type: "data", session_id: "one", bytes: &[0, 27, 128, 255] };
        assert_eq!(serde_json::to_value(output).unwrap(),
            json!({"type":"data","sessionId":"one","bytes":[0,27,128,255]}));
    }
    #[test]
    fn concurrent_names_do_not_overwrite_logs_or_escape_the_folder() {
        let folder = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&folder).unwrap();
        let (_, first) = create_log(&folder, "../CON:test", "stamp").unwrap();
        let (_, second) = create_log(&folder, "../CON:test", "stamp").unwrap();
        assert_eq!(first.parent(), Some(folder.as_path()));
        assert_ne!(first, second);
        assert!(second.to_string_lossy().ends_with("_stamp_2.log"));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
