use crate::session::{Input, Ready, Request, Session};
use anyhow::{anyhow, bail, Context, Result};
use russh::{
    client,
    keys::{agent::client::AgentClient, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate},
    ChannelMsg,
};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tauri::Manager;
use tokio::sync::mpsc::Receiver;

struct Verify {
    endpoint: String,
    app: tauri::AppHandle,
}
impl client::Handler for Verify {
    type Error = anyhow::Error;
    async fn check_server_key(&mut self, presented: &PublicKeyOrCertificate) -> Result<bool> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = presented else {
            bail!("Unsupported SSH host certificate.")
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let desktop = self.app.state::<crate::desktop::Desktop>();
        let _guard = desktop.trust.lock().await;
        let entry = keyring::Entry::new("Nodebox SSH host", &self.endpoint)?;
        let known = match entry.get_password() {
            Ok(s) => Some(s),
            Err(keyring::Error::NoEntry) => crate::desktop::legacy_host(&self.endpoint)?,
            Err(e) => return Err(e.into()),
        };
        if known.as_ref() == Some(&fingerprint) {
            return Ok(true);
        }
        let detail = match known {
            Some(old) => format!("The host key changed. Previously trusted: {old}"),
            None => "First connection to this server.".into(),
        };
        let result = rfd::AsyncMessageDialog::new()
            .set_title("Trust this SSH server?")
            .set_description(format!(
                "{}\n{}\nPresented fingerprint: {}\nVerify this fingerprint before trusting it.",
                self.endpoint, detail, fingerprint
            ))
            .set_level(rfd::MessageLevel::Warning)
            .set_buttons(rfd::MessageButtons::YesNoCancelCustom(
                "Cancel".into(),
                "Trust once".into(),
                "Trust and remember".into(),
            ))
            .show()
            .await;
        match result {
            rfd::MessageDialogResult::Custom(label) if label == "Trust and remember" => {
                entry.set_password(&fingerprint)?;
                Ok(true)
            }
            rfd::MessageDialogResult::Custom(label) if label == "Trust once" => Ok(true),
            _ => Ok(false),
        }
    }
}
async fn prompt(
    s: &Session,
    rx: &mut Receiver<Input>,
    name: &str,
    instructions: &str,
    prompts: Vec<Value>,
) -> Result<Vec<String>> {
    if prompts.len() > 20 {
        bail!("Too many authentication prompts.")
    }
    let id = uuid::Uuid::new_v4().to_string();
    s.event(
        "auth-prompt",
        json!({"challengeId":id,"name":name,"instructions":instructions,"prompts":prompts}),
    );
    while let Some(input) = rx.recv().await {
        if let Input::Answer(challenge, answers) = input {
            if challenge == id && answers.len() == prompts.len() {
                return Ok(answers);
            }
        }
    }
    bail!("Authentication cancelled.")
}
async fn ask(s: &Session, rx: &mut Receiver<Input>, label: &str, echo: bool) -> Result<String> {
    Ok(prompt(
        s,
        rx,
        "SSH login",
        "",
        vec![json!({"prompt":label,"echo":echo})],
    )
    .await?
    .remove(0))
}
pub async fn run(
    r: &Request,
    s: &Session,
    rx: &mut Receiver<Input>,
    ready: &mut Ready,
) -> Result<()> {
    let port = r.port.filter(|&p| p != 0).context("Invalid SSH port.")?;
    let tcp = tokio::time::timeout(
        Duration::from_secs(20),
        tokio::net::TcpStream::connect((r.host.as_str(), port)),
    )
    .await??;
    let verifier = Verify {
        endpoint: format!("{}:{}", r.host.to_lowercase(), port),
        app: s.app.clone(),
    };
    let config = client::Config {
        keepalive_interval: None,
        ..Default::default()
    };
    let mut conn = tokio::time::timeout(
        Duration::from_secs(120),
        client::connect_stream(Arc::new(config), tcp, verifier),
    )
    .await
    .context("Timed out waiting for the SSH handshake or server trust decision.")??;
    let user = if r.username.trim().is_empty() {
        ask(s, rx, "Username: ", true).await?
    } else {
        r.username.clone()
    };
    let authenticated = match r.auth_type.as_deref().unwrap_or("interactive") {
        "interactive" => {
            use client::KeyboardInteractiveAuthResponse as Response;
            match conn.authenticate_none(&user).await? {
                russh::client::AuthResult::Success => true,
                russh::client::AuthResult::Failure {
                    remaining_methods, ..
                } if !remaining_methods.contains(&russh::MethodKind::KeyboardInteractive) => {
                    if !remaining_methods.contains(&russh::MethodKind::Password) {
                        bail!("The server requires a private key or an SSH agent.")
                    }
                    let password = ask(s, rx, "Password: ", false).await?;
                    conn.authenticate_password(&user, password).await?.success()
                }
                russh::client::AuthResult::Failure { .. } => {
                    let mut step = conn
                        .authenticate_keyboard_interactive_start(&user, None)
                        .await?;
                    loop {
                        match step {
                            Response::Success => break true,
                            Response::Failure {
                                remaining_methods, ..
                            } => {
                                if !remaining_methods.contains(&russh::MethodKind::Password) {
                                    break false;
                                }
                                let password = ask(s, rx, "Password: ", false).await?;
                                break conn.authenticate_password(&user, password).await?.success();
                            }
                            Response::InfoRequest {
                                name,
                                instructions,
                                prompts,
                            } => {
                                let prompts = prompts
                                    .into_iter()
                                    .map(|p| json!({"prompt":p.prompt,"echo":p.echo}))
                                    .collect();
                                let answers = prompt(s, rx, &name, &instructions, prompts).await?;
                                step = conn
                                    .authenticate_keyboard_interactive_respond(answers)
                                    .await?;
                            }
                        }
                    }
                }
            }
        }
        "password" => conn
            .authenticate_password(&user, r.password.as_deref().context("Missing password.")?)
            .await?
            .success(),
        "key" => {
            let desktop = s.app.state::<crate::desktop::Desktop>();
            let path = desktop
                .keys
                .lock()
                .unwrap()
                .get(r.key_id.as_deref().unwrap_or(""))
                .cloned()
                .context("Select a private key.")?;
            let key = russh::keys::load_secret_key(
                path,
                r.passphrase.as_deref().filter(|v| !v.is_empty()),
            )?;
            let hash = conn.best_supported_rsa_hash().await?.flatten();
            conn.authenticate_publickey(&user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?
                .success()
        }
        "agent" => {
            #[cfg(windows)]
            let mut agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await?;
            #[cfg(unix)]
            let mut agent = AgentClient::connect_env().await?;
            let hash = conn.best_supported_rsa_hash().await?.flatten();
            let mut ok = false;
            for identity in agent.request_identities().await? {
                if conn
                    .authenticate_publickey_with(
                        &user,
                        identity.public_key().into_owned(),
                        hash,
                        &mut agent,
                    )
                    .await?
                    .success()
                {
                    ok = true;
                    break;
                }
            }
            ok
        }
        _ => bail!("Unknown authentication method."),
    };
    if !authenticated {
        bail!("SSH authentication failed.");
    }
    let mut channel = conn.channel_open_session().await?;
    channel
        .request_pty(
            false,
            "xterm-256color",
            r.cols.unwrap_or(80),
            r.rows.unwrap_or(24),
            0,
            0,
            &[],
        )
        .await?;
    channel.request_shell(true).await?;
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Success) => break,
            Some(ChannelMsg::Failure) | Some(ChannelMsg::Close) | None => {
                bail!("Server declined the interactive shell.")
            }
            Some(ChannelMsg::Data { data }) => s.output(&data)?,
            _ => {}
        }
    }
    ready.connected(s, port.into(), &user);
    loop {
        tokio::select! {
            input=rx.recv()=>match input {
                Some(Input::Data(d))=>channel.data(d.as_bytes()).await?,
                Some(Input::Size(w,h))=>channel.window_change(w,h,0,0).await?,
                None=>break,_=>{}
            },
            msg=channel.wait()=>match msg{
                Some(ChannelMsg::Data{data})|Some(ChannelMsg::ExtendedData{data,..})=>s.output(&data)?,
                Some(ChannelMsg::Close)|Some(ChannelMsg::Eof)=>break,
                None=>return Err(anyhow!("SSH transport closed.")), _=>{}
            }
        }
    }
    Ok(())
}
