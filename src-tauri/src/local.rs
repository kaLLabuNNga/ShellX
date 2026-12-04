use crate::session::{Input, Ready, Request, Session};
use anyhow::{Context, Result};
use portable_pty::{native_pty_system, Child, CommandBuilder, PtySize};
use std::io::{Read, Write};
use tauri::Manager;
use tokio::sync::mpsc;

struct Shell(Box<dyn Child + Send + Sync>);
impl Drop for Shell {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn size(cols: u32, rows: u32) -> PtySize {
    PtySize {
        cols: cols.clamp(1, 1000) as u16,
        rows: rows.clamp(1, 500) as u16,
        ..Default::default()
    }
}

pub async fn run(
    r: &Request,
    s: &Session,
    rx: &mut mpsc::Receiver<Input>,
    ready: &mut Ready,
) -> Result<()> {
    let pair = native_pty_system().openpty(size(r.cols.unwrap_or(80), r.rows.unwrap_or(24)))?;
    #[cfg(windows)]
    let mut cmd = CommandBuilder::new(
        std::path::PathBuf::from(
            std::env::var_os("SystemRoot").context("Missing Windows system directory")?,
        )
        .join("System32/WindowsPowerShell/v1.0/powershell.exe"),
    );
    #[cfg(not(windows))]
    let mut cmd = CommandBuilder::new("/bin/sh");
    #[cfg(windows)]
    cmd.arg("-NoLogo");
    cmd.cwd(s.app.path().home_dir()?);
    let mut reader = pair.master.try_clone_reader()?;
    let mut writer = pair.master.take_writer()?;
    let mut shell = Shell(
        pair.slave
            .spawn_command(cmd)
            .context("Could not start the local shell")?,
    );
    drop(pair.slave);
    let mut master = Some(pair.master);
    let (tx, mut output) = mpsc::channel(32);
    tokio::task::spawn_blocking(move || {
        let mut buf = [0; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.blocking_send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    });
    ready.connected(s, 0, "");
    let mut poll = tokio::time::interval(std::time::Duration::from_millis(150));
    loop {
        tokio::select! {
            bytes = output.recv() => match bytes { Some(data) => s.output(&data)?, None => break },
            input = rx.recv() => match input {
                Some(Input::Data(data)) => writer.write_all(data.as_bytes())?,
                Some(Input::Size(w,h)) => if let Some(pty) = &master { pty.resize(size(w,h))?; },
                None => break, _ => {}
            },
            _ = poll.tick(), if master.is_some() => if shell.0.try_wait()?.is_some() {
                let pty = master.take();
                tokio::task::spawn_blocking(move || drop(pty));
            }
        }
    }
    Ok(())
}
