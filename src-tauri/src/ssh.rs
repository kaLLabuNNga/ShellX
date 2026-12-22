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
use zeroize::Zeroizing;

struct TrustQuestion {
    details: Value,
    answer: tokio::sync::oneshot::Sender<String>,
}

pub(crate) struct Verify {
    questions: tokio::sync::mpsc::Sender<TrustQuestion>,
    accepted: Option<String>,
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
        if self.accepted.as_ref() == Some(&fingerprint) {
            return Ok(true);
        }
        let desktop = self.app.state::<crate::desktop::Desktop>();
        let _guard = desktop.trust.lock().await;
        let entry = keyring::Entry::new("ShellX SSH host", &self.endpoint)?;
        let known = match entry.get_password() {
            Ok(s) => Some(s),
            Err(keyring::Error::NoEntry) => crate::desktop::legacy_host(&self.endpoint)?,
            Err(e) => return Err(e.into()),
        };
        if known.as_ref() == Some(&fingerprint) {
            return Ok(true);
        }
        let (answer, response) = tokio::sync::oneshot::channel();
        let details = json!({"endpoint": self.endpoint, "previous": known, "presented": fingerprint, "algorithm": key.algorithm().to_string()});
        self.questions
            .send(TrustQuestion { details, answer })
            .await
            .map_err(|_| anyhow!("Host verification closed."))?;
        let decision = response.await?;
        let remember = (known.is_none() && decision == "remember")
            || (known.is_some() && decision == "replace");
        if remember {
            entry.set_password(&fingerprint)?;
        } else if known.is_some() || decision != "once" {
            bail!("SSH host key verification cancelled.");
        }
        self.accepted = Some(fingerprint);
        Ok(true)
    }
}
async fn prompt(
    s: &Session,
    rx: &mut Receiver<Input>,
    name: &str,
    instructions: &str,
    prompts: Vec<Value>,
    interactive: bool,
) -> Result<Vec<String>> {
    if prompts.len() > 20 {
        bail!("Too many authentication prompts.")
    }
    let id = uuid::Uuid::new_v4().to_string();
    s.event(
        "auth-prompt",
        json!({"challengeId":id,"name":name,"instructions":instructions,"prompts":prompts,"interactive":interactive}),
    );
    while let Some(input) = rx.recv().await {
        match input {
            Input::CancelAuth(challenge) if challenge == id => bail!("Authentication cancelled."),
            Input::Answer(challenge, answers) if challenge == id && answers.len() == prompts.len() =>
            {
                return Ok(answers);
            }
            _ => {}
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
        false,
    )
    .await?
    .remove(0))
}
pub async fn run(
    r: &mut Request,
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
    let (questions, mut pending) = tokio::sync::mpsc::channel(1);
    let verifier = Verify {
        questions,
        accepted: None,
        endpoint: format!("{}:{}", r.host.to_lowercase(), port),
        app: s.app.clone(),
    };
    let mut config = client::Config {
        keepalive_interval: None,
        ..Default::default()
    };
    config.preferred.kex.to_mut().push(russh::kex::DH_G14_SHA1);
    let mut conn = tokio::time::timeout(
        Duration::from_secs(120),
        async {
            let handshake = client::connect_stream(Arc::new(config), tcp, verifier);
            tokio::pin!(handshake);
            loop {
                tokio::select! {
                    result = &mut handshake => return result,
                    Some(question) = pending.recv() => {
                        let id = uuid::Uuid::new_v4().to_string();
                        let mut details = question.details;
                        details["challengeId"] = json!(id);
                        s.event("host-trust", details);
                        loop {
                            match rx.recv().await {
                                Some(Input::Answer(challenge, answers)) if challenge == id && answers.len() == 1 => {
                                    let _ = question.answer.send(answers[0].clone());
                                    break;
                                }
                                None => bail!("Host verification cancelled."),
                                _ => {}
                            }
                        }
                    }
                }
            }
        },
    )
    .await
    .context("Timed out waiting for the SSH handshake or server trust decision.")??;
    let user = if r.username.trim().is_empty() {
        ask(s, rx, "Username: ", true).await?
    } else {
        r.username.clone()
    };
    use client::AuthResult;
    use russh::MethodKind;
    let mode = r.auth_type.as_deref().unwrap_or("interactive");
    let mut result = match mode {
        "interactive" => conn.authenticate_none(&user).await?,
        "password" => {
            let password = Zeroizing::new(match r.password.take() {
                Some(password) => password,
                None => ask(s, rx, "Password: ", false).await?,
            });
            conn.authenticate_password(&user, password.as_str()).await?
        }
        "key" => {
            let desktop = s.app.state::<crate::desktop::Desktop>();
            let path = desktop
                .keys
                .lock()
                .unwrap()
                .get(r.key_id.as_deref().unwrap_or(""))
                .cloned()
                .context("Select a private key.")?;
            let passphrase = match r.passphrase.take() {
                Some(value) => Some(Zeroizing::new(value)),
                None if r.prompt_passphrase => {
                    Some(Zeroizing::new(ask(s, rx, "Key passphrase: ", false).await?))
                }
                None => None,
            };
            let key = russh::keys::load_secret_key(
                path,
                passphrase
                    .as_ref()
                    .map(|p| p.as_str())
                    .filter(|v| !v.is_empty()),
            )?;
            drop(passphrase);
            let hash = conn.best_supported_rsa_hash().await?.flatten();
            conn.authenticate_publickey(&user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?
        }
        "agent" => {
            #[cfg(windows)]
            let mut agent = {
                let pipe = std::env::var("SSH_AUTH_SOCK")
                    .ok()
                    .filter(|s| s.starts_with(r"\\.\pipe\"))
                    .unwrap_or_else(|| r"\\.\pipe\openssh-ssh-agent".to_owned());
                AgentClient::connect_named_pipe(pipe).await?
            };
            #[cfg(unix)]
            let mut agent = AgentClient::connect_env().await?;
            let hash = conn.best_supported_rsa_hash().await?.flatten();
            let mut last = None;
            for identity in agent.request_identities().await? {
                let attempt = conn
                    .authenticate_publickey_with(
                        &user,
                        identity.public_key().into_owned(),
                        hash,
                        &mut agent,
                    )
                    .await?;
                let rejected = matches!(
                    &attempt,
                    AuthResult::Failure {
                        partial_success: false,
                        ..
                    }
                );
                last = Some(attempt);
                if !rejected {
                    break;
                }
            }
            last.context("SSH agent has no identities.")?
        }
        _ => bail!("Unknown authentication method."),
    };
    let mut allow_discovery = mode == "interactive";
    let mut tried_password = mode == "password";
    let mut tried_interactive = false;
    while let AuthResult::Failure {
        remaining_methods,
        partial_success,
    } = result
    {
        if !allow_discovery && !partial_success {
            bail!("SSH authentication failed.");
        }
        allow_discovery = false;
        if !tried_interactive && remaining_methods.contains(&MethodKind::KeyboardInteractive) {
            use client::KeyboardInteractiveAuthResponse as Response;
            tried_interactive = true;
            let mut step = conn
                .authenticate_keyboard_interactive_start(&user, None)
                .await?;
            result = loop {
                match step {
                    Response::Success => break AuthResult::Success,
                    Response::Failure {
                        remaining_methods,
                        partial_success,
                    } => {
                        allow_discovery = mode == "interactive";
                        break AuthResult::Failure {
                            remaining_methods,
                            partial_success,
                        };
                    }
                    Response::InfoRequest {
                        name,
                        instructions,
                        prompts,
                    } => {
                        let fields = prompts
                            .into_iter()
                            .map(|p| json!({"prompt":p.prompt,"echo":p.echo}))
                            .collect();
                        let answers = prompt(s, rx, &name, &instructions, fields, true).await?;
                        step = conn
                            .authenticate_keyboard_interactive_respond(answers)
                            .await?;
                    }
                }
            };
        } else if !tried_password && remaining_methods.contains(&MethodKind::Password) {
            tried_password = true;
            let password = Zeroizing::new(ask(s, rx, "Password: ", false).await?);
            result = conn.authenticate_password(&user, password.as_str()).await?;
        } else {
            bail!("No further compatible SSH authentication method. Check the profile's key or login settings.");
        }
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
    let _files_lifetime = crate::sftp::attach(s, conn);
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
