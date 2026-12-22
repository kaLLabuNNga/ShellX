use crate::session::{Session, Sessions};
use anyhow::{bail, ensure, Context, Result};
use russh::{client::Handle, ChannelMsg};
use russh_sftp::{client::SftpSession, protocol::OpenFlags};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::{Manager, State};
use tokio::{
    fs,
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::{watch, OnceCell},
};

// Each connection owns its channel, folder grants and transfer controls. A reconnect
// with the same tab ID cannot inherit the previous transport's capabilities.
pub struct Access {
    ssh: Handle<crate::ssh::Verify>,
    channel: OnceCell<SftpSession>,
    roots: Mutex<Vec<PathBuf>>,
    picks: Mutex<Vec<PathBuf>>,
    chunk: Mutex<Option<(String, tokio::sync::oneshot::Sender<Vec<u8>>)>>,
    transfer: Mutex<Option<(String, watch::Sender<Control>)>>,
    closed: watch::Receiver<()>,
}

pub fn attach(session: &Session, ssh: Handle<crate::ssh::Verify>) -> watch::Sender<()> {
    let (guard, closed) = watch::channel(());
    let _ = session.files.set(Access {
        ssh,
        closed,
        channel: OnceCell::new(),
        roots: Mutex::default(),
        picks: Mutex::default(),
        chunk: Mutex::default(),
        transfer: Mutex::default(),
    });
    guard
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Control {
    Run,
    Pause,
    Cancel,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    List {
        #[serde(default)]
        recursive: bool,
        local: bool,
        path: String,
    },
    Choose,
    Pick,
    Mkdir {
        local: bool,
        path: String,
        name: String,
    },
    Rename {
        path: String,
        name: String,
        target: String,
    },
    Delete {
        path: String,
        name: String,
    },
    Transfer {
        dropped: Option<u64>,
        id: String,
        upload: bool,
        local: PathBuf,
        remote: String,
        name: String,
    },
    Control {
        id: String,
        action: Control,
    },
}

#[tauri::command]
pub async fn sftp(
    state: State<'_, Sessions>,
    session_id: String,
    request: Request,
) -> Result<Value, String> {
    let session = state.get(&session_id)?;
    let access = session
        .files
        .get()
        .ok_or("Connect to an SSH server first.")?;
    access
        .run(&session, request)
        .await
        .map_err(|e| format!("{e:#}"))
}

// WebView2 exposes Explorer drops as File objects, without granting native paths.
// Accept exactly one requested slice at a time for the matching session.
const BLOCK: usize = 256 * 1024;

#[tauri::command]
pub fn sftp_chunk(
    state: State<'_, Sessions>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or("Missing transfer header.")
    };
    let session = state.get(header("x-session")?)?;
    let access = session.files.get().ok_or("Session closed.")?;
    let key = header("x-chunk")?;
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Expected binary data.".into());
    };
    let mut pending = access.chunk.lock().unwrap();
    if data.len() > BLOCK || !pending.as_ref().is_some_and(|(id, _)| id == key) {
        return Err("Unexpected file data.".into());
    }
    let (_, tx) = pending.take().unwrap();
    let _ = tx.send(data.clone());
    Ok(())
}

fn is_link(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Reparse points include junctions, which can lead back to an ancestor.
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

fn remote_child(parent: &str, name: &str) -> Result<String> {
    ensure!(
        parent.starts_with('/')
            && !parent.contains('\0')
            && !matches!(name, "" | "." | "..")
            && !name.contains(['/', '\0']),
        "Invalid remote path."
    );
    Ok(format!("{}/{name}", parent.trim_end_matches('/')))
}

// Treat a remote directory entry as an untrusted leaf, including on Windows
// where drive prefixes, streams, device names and trailing dots have special meaning.
fn local_child(parent: &Path, name: &str) -> Result<PathBuf> {
    ensure!(
        !name.is_empty()
            && !name.ends_with(['.', ' '])
            && !name
                .chars()
                .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c)),
        "Invalid local file name."
    );
    let stem = name
        .split('.')
        .next()
        .unwrap()
        .trim_end()
        .to_ascii_uppercase();
    let device = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    ensure!(
        !matches!(
            stem.as_str(),
            "CON" | "PRN" | "NUL" | "AUX" | "CONIN$" | "CONOUT$"
        ) && !matches!(
            device,
            Some("1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
        ),
        "Reserved local file name."
    );
    Ok(parent.join(name))
}

fn display_path(path: &Path) -> Result<String> {
    let text = path.to_str().context("Unsupported local path.")?;
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return Ok(format!(r"\\{share}"));
    }
    Ok(text.strip_prefix(r"\\?\").unwrap_or(text).to_owned())
}

#[cfg(windows)]
fn free_space(folder: &Path) -> Option<u64> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let path: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let mut available = 0;
    // The UTF-16 buffer and writable output live through this synchronous call.
    let ok = unsafe { GetDiskFreeSpaceExW(path.as_ptr(), &mut available, null_mut(), null_mut()) };
    (ok != 0).then_some(available)
}

impl Access {
    async fn remote(&self) -> Result<&SftpSession> {
        self.channel
            .get_or_try_init(|| async {
                tokio::time::timeout(Duration::from_secs(15), async {
                    let mut ch = self.ssh.channel_open_session().await?;
                    ch.request_subsystem(true, "sftp").await?;
                    // SSH flow-control messages can precede the subsystem reply.
                    loop {
                        match ch.wait().await {
                            Some(ChannelMsg::Success) => break,
                            Some(ChannelMsg::Failure) => bail!("Server declined SFTP."),
                            Some(
                                ChannelMsg::Close
                                | ChannelMsg::Eof
                                | ChannelMsg::ExitStatus { .. }
                                | ChannelMsg::ExitSignal { .. }
                                | ChannelMsg::OpenFailure(_),
                            )
                            | None => bail!("SSH channel closed before SFTP was confirmed."),
                            Some(_) => continue,
                        }
                    }
                    let sftp = SftpSession::new(ch.into_stream()).await?;
                    sftp.set_timeout(30);
                    Ok::<_, anyhow::Error>(sftp)
                })
                .await
                .context("SFTP connection timed out.")?
            })
            .await
    }

    async fn grant(&self, path: &Path) -> Result<String> {
        let path = fs::canonicalize(path).await?;
        let label = display_path(&path)?;
        let mut roots = self.roots.lock().unwrap();
        if !roots.contains(&path) {
            roots.push(path);
        }
        Ok(label)
    }

    async fn folder(&self, path: &Path) -> Result<PathBuf> {
        let full = fs::canonicalize(path).await?;
        ensure!(
            self.roots
                .lock()
                .unwrap()
                .iter()
                .any(|root| full.starts_with(root)),
            "Use Choose folder to open another local directory."
        );
        Ok(full)
    }

    async fn run(&self, session: &Session, request: Request) -> Result<Value> {
        use Request::*;
        match request {
            Choose => {
                let Some(dir) = rfd::AsyncFileDialog::new()
                    .set_title("Choose local folder")
                    .pick_folder()
                    .await
                else {
                    return Ok(Value::Null);
                };
                return Ok(json!(self.grant(dir.path()).await?));
            }
            Pick => {
                let mut files = vec![];
                for item in rfd::AsyncFileDialog::new()
                    .set_title("Upload files")
                    .pick_files()
                    .await
                    .unwrap_or_default()
                {
                    let path = fs::canonicalize(item.path()).await?;
                    let meta = fs::metadata(&path).await?;
                    ensure!(meta.is_file(), "Choose regular files only.");
                    files.push(json!({"name":path.file_name().and_then(|n|n.to_str()), "local":display_path(path.parent().unwrap())?, "size":meta.len()}));
                    self.picks.lock().unwrap().push(path);
                }
                return Ok(json!(files));
            }
            List {
                local: true,
                recursive,
                mut path,
            } => {
                if path.is_empty() {
                    path = self.grant(&session.app.path().download_dir()?).await?;
                }
                if recursive {
                    ensure!(
                        !is_link(&fs::symlink_metadata(&path).await?),
                        "Cannot follow a directory link."
                    );
                }
                let folder = self.folder(Path::new(&path)).await?;
                let mut dir = fs::read_dir(&folder).await?;
                let mut rows = vec![];
                while let Some(entry) = dir.next_entry().await? {
                    let name = match entry.file_name().into_string() {
                        Ok(name) => name,
                        Err(_) if !recursive => continue,
                        Err(_) => bail!("Unsupported local file name."),
                    };
                    let meta = match entry.metadata().await {
                        Ok(meta) => meta,
                        Err(_) if !recursive => continue,
                        Err(e) => return Err(e.into()),
                    };
                    let special = is_link(&meta) || (!meta.is_file() && !meta.is_dir());
                    if special && !recursive {
                        continue;
                    }
                    let time = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs());
                    rows.push(
                        json!({"name": name, "special":special, "dir":meta.is_dir(), "size":meta.len(), "time":time}),
                    );
                }
                let root = self
                    .roots
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|p| folder.starts_with(p))
                    .min_by_key(|p| p.components().count())
                    .map(|p| display_path(p))
                    .transpose()?;
                #[cfg(windows)]
                let free = free_space(&folder);
                #[cfg(not(windows))]
                let free = None::<u64>;
                return Ok(
                    json!({"path":display_path(&folder)?, "root":root, "rows":rows, "free":free}),
                );
            }
            Mkdir {
                local: true,
                path,
                name,
            } => {
                fs::create_dir(local_child(&self.folder(Path::new(&path)).await?, &name)?).await?;
            }
            Control { id, action } => {
                let lock = self.transfer.lock().unwrap();
                let (_, tx) = lock
                    .as_ref()
                    .filter(|(key, _)| *key == id)
                    .context("Transfer ended.")?;
                tx.send_replace(action);
            }
            Transfer {
                dropped,
                id,
                upload,
                local,
                remote,
                name,
            } => {
                let (tx, rx) = watch::channel(self::Control::Run);
                {
                    let mut current = self.transfer.lock().unwrap();
                    ensure!(current.is_none(), "Transfer already running.");
                    *current = Some((id.clone(), tx));
                }
                let job = Job {
                    id,
                    session,
                    control: rx,
                    closed: self.closed.clone(),
                };
                let result = self
                    .copy(job, upload, &local, &remote, &name, dropped)
                    .await;
                self.chunk.lock().unwrap().take();
                self.transfer.lock().unwrap().take();
                result?;
            }
            List {
                local: false,
                path,
                recursive,
            } => {
                let s = self.remote().await?;
                let path = if recursive {
                    ensure!(
                        s.symlink_metadata(path.as_str()).await?.is_dir(),
                        "Cannot follow a directory link."
                    );
                    path
                } else {
                    s.canonicalize(if path.is_empty() { "." } else { &path })
                        .await?
                };
                ensure!(path.starts_with('/'), "Expected an absolute SFTP path.");
                let rows = s.read_dir(path.as_str()).await?.filter_map(|entry| {
                    let name = entry.file_name();
                    remote_child(&path, &name).ok()?;
                    let m = entry.metadata();
                    Some(json!({
                        "name": name, "dir": m.is_dir(), "special": !m.is_regular() && !m.is_dir(),
                        "size": m.size, "time": m.mtime, "mode": m.permissions
                    }))
                }).collect::<Vec<_>>();
                return Ok(json!({"path":path,"rows":rows}));
            }
            Mkdir {
                local: false,
                path,
                name,
            } => {
                self.remote()
                    .await?
                    .create_dir(remote_child(&path, &name)?)
                    .await?
            }
            Rename { path, name, target } => {
                let s = self.remote().await?;
                let dest = remote_child(&path, &target)?;
                ensure!(
                    !s.try_exists(dest.as_str()).await?,
                    "Destination already exists."
                );
                s.rename(remote_child(&path, &name)?, dest).await?;
            }
            Delete { path, name } => {
                let s = self.remote().await?;
                let child = remote_child(&path, &name)?;
                if s.symlink_metadata(child.as_str()).await?.is_dir() {
                    s.remove_dir(child).await?
                } else {
                    s.remove_file(child).await?
                }
            }
        }
        Ok(Value::Null)
    }

    async fn copy(
        &self,
        mut job: Job<'_>,
        upload: bool,
        local: &Path,
        remote: &str,
        name: &str,
        dropped: Option<u64>,
    ) -> Result<()> {
        let s = self.remote().await?;
        let remote = remote_child(remote, name)?;
        if upload {
            let (mut file, size) = if let Some(size) = dropped {
                (None, size)
            } else {
                let folder = fs::canonicalize(local).await?;
                let source = local_child(&folder, name)?;
                let picked = {
                    let mut picks = self.picks.lock().unwrap();
                    picks
                        .iter()
                        .position(|p| p == &source)
                        .map(|i| picks.swap_remove(i))
                        .is_some()
                };
                if !picked {
                    self.folder(&folder).await?;
                }
                let meta = fs::symlink_metadata(&source).await?;
                ensure!(meta.is_file() && !is_link(&meta), "Select a regular file.");
                (Some(fs::File::open(source).await?), meta.len())
            };
            ensure!(
                !s.try_exists(remote.as_str()).await?,
                "Remote file already exists."
            );
            let temp = format!("{}.{}.part", remote, uuid::Uuid::new_v4());
            let mut output = s
                .open_with_flags(
                    temp.as_str(),
                    OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE,
                )
                .await?;
            let input = file.as_mut().map(|f| f as &mut Reader);
            let result = job.stream(input, &mut output, Some(size)).await;
            let close = output.close().await;
            let result = async {
                result?;
                close?;
                // SFTP v3 RENAME fails if the destination already exists.
                s.rename(temp.as_str(), remote).await?;
                Ok(())
            }
            .await;
            if result.is_err() {
                let _ = s.remove_file(temp).await;
            }
            result
        } else {
            let folder = self.folder(local).await?;
            let target = local_child(&folder, name)?;
            ensure!(
                !fs::try_exists(&target).await?,
                "Local file already exists."
            );
            let meta = s.symlink_metadata(remote.as_str()).await?;
            ensure!(meta.is_regular(), "Select a regular file.");
            let mut input = s.open(remote).await?;
            let (file, temp) = tempfile::NamedTempFile::new_in(&folder)?.into_parts();
            let mut output = fs::File::from_std(file);
            job.stream(Some(&mut input), &mut output, meta.size).await?;
            drop(output);
            temp.persist_noclobber(target)?;
            Ok(())
        }
    }
}

struct Job<'a> {
    id: String,
    session: &'a Session,
    control: watch::Receiver<Control>,
    closed: watch::Receiver<()>,
}

type Reader = dyn AsyncRead + Unpin + Send;

impl Job<'_> {
    async fn stream(
        &mut self,
        mut input: Option<&mut Reader>,
        output: &mut (impl AsyncWrite + Unpin),
        size: Option<u64>,
    ) -> Result<()> {
        let mut buffer = vec![0; BLOCK];
        let mut done = 0u64;
        let mut last = Instant::now();
        let session = self.session;
        let id = &self.id;
        loop {
            let state = *self.control.borrow_and_update();
            if state == Control::Cancel {
                bail!("Cancelled");
            }
            tokio::select! {
                biased;
                _ = self.closed.changed() => bail!("SSH disconnected."),
                _ = self.control.changed() => continue,
                read = async {
                    if let Some(reader) = &mut input {
                        return Ok::<usize,anyhow::Error>(reader.read(&mut buffer).await?);
                    }
                    let remaining = size.context("Missing dropped file size.")? - done;
                    if remaining == 0 {return Ok(0)}
                    let length = remaining.min(BLOCK as u64) as usize;
                    let token = uuid::Uuid::new_v4().to_string();
                    let (tx,rx) = tokio::sync::oneshot::channel();
                    let access = session.files.get().context("Session closed.")?;
                    *access.chunk.lock().unwrap() = Some((token.clone(),tx));
                    session.event("sftp-read",json!({"id":id,"token":token,"offset":done,"length":length}));
                    let data = tokio::time::timeout(Duration::from_secs(30),rx).await.context("Reading dropped file timed out.")??;
                    ensure!(data.len() == length,"Could not read dropped file.");
                    buffer[..length].copy_from_slice(&data);
                    Ok(length)
                }, if state == Control::Run => {
                    let n = read?;
                    if n == 0 { break; }
                    done += n as u64;
                    ensure!(size.is_none_or(|total| done <= total), "Source size changed during transfer.");
                    output.write_all(&buffer[..n]).await?;
                    if last.elapsed() >= Duration::from_millis(150) {
                        self.session.event("sftp-progress", json!({"id": self.id, "bytes": done, "size": size}));
                        last = Instant::now();
                    }
                }
            }
        }
        ensure!(
            size.is_none_or(|total| done == total),
            "Incomplete transfer."
        );
        output.flush().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn download_stays_in_chosen_folder() {
        let root = Path::new("folder");
        for bad in [
            "..",
            ".",
            "../x",
            r"..\x",
            r"C:\x",
            "NUL.txt",
            "com1",
            "x:stream",
            "a.",
            "lpt².zip",
            "CON .txt",
            "a\0b",
        ] {
            assert!(local_child(root, bad).is_err(), "{bad}");
        }
        assert_eq!(
            local_child(root, "test 1.zip").unwrap(),
            root.join("test 1.zip")
        );
        assert!(remote_child("/", "../bad").is_err());
        assert_eq!(remote_child("/", "file").unwrap(), "/file");
    }
}
