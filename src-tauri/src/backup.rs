use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit,
};
use anyhow::{anyhow, ensure, Context, Result};
use argon2::{Algorithm, Argon2, Params, Version};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs::File,
    io::{Read, Write},
    path::Path,
    sync::Mutex,
};
use tauri::State;
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

// Format 1 fixes the algorithm and cost: magic | salt (16) | nonce (12) | ciphertext with tag.
const MAGIC: &[u8] = b"SHELLX-BACKUP\x01";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const MAX_SIZE: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy, Hash, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Group {
    Profile,
    Login,
}

impl Group {
    fn name(self) -> &'static str {
        match self {
            Self::Profile => "profile",
            Self::Login => "login",
        }
    }

}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Secret {
    group: Group,
    id: String,
    password: String,
}

impl Drop for Secret {
    fn drop(&mut self) {
        self.password.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    data: Value,
    secrets: Vec<Secret>,
}

type Ids = HashSet<(Group, String)>;

fn credential_ids(data: &Value) -> Result<Ids> {
    let mut ids = Ids::new();
    let obj = data.as_object().context("Expected a ShellX backup.")?;
    ensure!(
        obj.len() == 7
            && data["version"].as_u64() == Some(1)
            && (obj
                .get("defaultLoginId")
                .is_some_and(|v| v.is_null() || v.is_string())),
        "Unsupported ShellX backup format."
    );
    for (name, keys) in [
        (
            "profiles",
            &[
                "id",
                "name",
                "host",
                "port",
                "protocol",
                "username",
                "authType",
                "legacyKex",
                "reconnectMode",
                "tabColor",
                "logMode",
                "logFolder",
                "savedLoginId",
                "folderId",
            ][..],
        ),
        ("profileFolders", &["id", "name", "parentId"]),
        ("commands", &["id", "name", "command", "folderId"]),
        ("commandFolders", &["id", "name", "parentId"]),
        ("savedLogins", &["id", "name", "username"]),
    ] {
        let records = data[name]
            .as_array()
            .context("Invalid record collection.")?;
        for record in records {
            let item = record.as_object().context("Invalid record.")?;
            ensure!(
                item.iter().all(|(k, v)| keys.contains(&k.as_str())
                    && (v.is_null() || v.is_string() || v.is_number() || (k == "legacyKex" && v.is_boolean()))),
                "Unexpected field in {name}."
            );
            let id = record["id"].as_str().context("Missing record ID.")?;
            let group = match name {
                "profiles" => Group::Profile,
                "savedLogins" => Group::Login,
                _ => continue,
            };
            crate::desktop::credential_key(group.name(), id)?;
            ensure!(
                ids.insert((group, id.to_owned())),
                "Duplicate credential ID."
            );
        }
    }
    Ok(ids)
}

fn cipher(password: &str, salt: &[u8]) -> Result<Aes256Gcm> {
    let mut key = Zeroizing::new([0u8; 32]);
    let params = Params::new(65536, 3, 4, Some(32))
        .map_err(|_| anyhow!("Invalid encryption parameters."))?;
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key[..])
        .map_err(|_| anyhow!("Backup key derivation failed."))?;
    Ok(Aes256Gcm::new((&*key).into()))
}

fn seal(doc: &Document, password: &str) -> Result<Vec<u8>> {
    ensure!(!password.is_empty(), "Choose a backup password.");
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut salt).map_err(|_| anyhow!("Secure random source unavailable."))?;
    getrandom::fill(&mut nonce).map_err(|_| anyhow!("Secure random source unavailable."))?;
    let plain = Zeroizing::new(serde_json::to_vec(doc)?);
    let sealed = cipher(password, &salt)?
        .encrypt(
            (&nonce).into(),
            Payload {
                msg: &plain,
                aad: MAGIC,
            },
        )
        .map_err(|_| anyhow!("Encryption failed."))?;
    Ok([MAGIC, &salt, &nonce, &sealed].concat())
}

fn decode(bytes: &[u8], password: Option<&str>) -> Result<Document> {
    let doc = if let Some(body) = bytes.strip_prefix(MAGIC) {
        let password = password.context("Enter the backup password.")?;
        ensure!(
            body.len() >= SALT_LEN + NONCE_LEN + 16,
            "Incomplete encrypted backup."
        );
        let (salt, rest) = body.split_at(SALT_LEN);
        let (nonce, sealed) = rest.split_at(NONCE_LEN);
        let nonce: &[u8; NONCE_LEN] = nonce.try_into()?;
        let plain = Zeroizing::new(
            cipher(password, salt)?
                .decrypt(
                    nonce.into(),
                    Payload {
                        msg: sealed,
                        aad: MAGIC,
                    },
                )
                .map_err(|_| anyhow!("Incorrect backup password or damaged backup file."))?,
        );
        serde_json::from_slice::<Document>(&plain).context("Invalid encrypted backup contents.")?
    } else {
        Document {
            data: serde_json::from_slice(bytes).context("Invalid ShellX JSON backup.")?,
            secrets: vec![],
        }
    };
    let mut ids = credential_ids(&doc.data)?;
    for item in &doc.secrets {
        ensure!(
            ids.remove(&(item.group, item.id.clone())),
            "Duplicate or unreferenced credential."
        );
    }
    Ok(doc)
}

trait Vault {
    fn read(&self, group: Group, id: &str) -> Result<Option<String>>;
    fn set(&self, group: Group, id: &str, value: Option<&str>) -> Result<()>;
}

struct SystemVault;
impl Vault for SystemVault {
    fn read(&self, group: Group, id: &str) -> Result<Option<String>> {
        match crate::desktop::credential_entry(group.name(), id)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }
    fn set(&self, group: Group, id: &str, value: Option<&str>) -> Result<()> {
        let entry = crate::desktop::credential_entry(group.name(), id)?;
        match value {
            Some(password) => entry.set_password(password)?,
            None => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(e) => return Err(e.into()),
            },
        }
        Ok(())
    }
}

fn encode(data: Value, password: Option<&str>, vault: &impl Vault) -> Result<Vec<u8>> {
    let ids = credential_ids(&data)?;
    let bytes = if let Some(password) = password {
        let mut secrets = Vec::new();
        for (group, id) in ids {
            if let Some(password) = vault.read(group, &id)? {
                secrets.push(Secret {
                    group,
                    id,
                    password,
                });
            }
        }
        seal(&Document { data, secrets }, password)?
    } else {
        serde_json::to_vec_pretty(&data)?
    };
    ensure!(bytes.len() <= MAX_SIZE, "Backup exceeds the 16 MiB limit.");
    Ok(bytes)
}
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().context("Invalid backup path.")?)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}
#[tauri::command]
pub async fn backup_export(data: Value, password: Option<String>) -> Result<bool, String> {
    let password = password.map(Zeroizing::new);
    let extension = if password.is_some() {
        "shellx-backup"
    } else {
        "json"
    };
    let name = format!(
        "ShellX-{}.{}",
        chrono::Local::now().format("%Y-%m-%d"),
        extension
    );
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Export ShellX backup")
        .add_filter("ShellX backup", &[extension])
        .set_file_name(name)
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let bytes = encode(data, password.as_ref().map(|p| p.as_str()), &SystemVault).map_err(msg)?;
    atomic_write(file.path(), &bytes).map_err(msg)?;
    Ok(true)
}
fn msg(e: anyhow::Error) -> String {
    format!("{e:#}")
}
fn read_backup(path: &Path) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_SIZE as u64 + 1)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= MAX_SIZE, "Backup exceeds the 16 MiB limit.");
    Ok(bytes)
}

struct Previous {
    group: Group,
    id: String,
    value: Option<Zeroizing<String>>,
}

#[derive(Default)]
struct CredentialChanges {
    written: Vec<Previous>,
    attempted: bool,
    failed: bool,
}
impl CredentialChanges {
    fn apply(&mut self, doc: &Document, allowed: &Ids, vault: &impl Vault) -> Result<()> {
        ensure!(!self.attempted, "This import has already been applied.");
        self.attempted = true;
        let result = (|| -> Result<()> {
            for secret in &doc.secrets {
                if !allowed.contains(&(secret.group, secret.id.clone())) {
                    continue;
                }
                let value = vault.read(secret.group, &secret.id)?.map(Zeroizing::new);
                vault.set(secret.group, &secret.id, Some(&secret.password))?;
                self.written.push(Previous {
                    group: secret.group,
                    id: secret.id.clone(),
                    value,
                });
            }
            Ok(())
        })();
        if let Err(e) = result {
            self.failed = true;
            self.rollback(vault)
                .context("Import failed and credential restoration needs to be retried.")?;
            return Err(e);
        }
        Ok(())
    }
    fn rollback(&mut self, vault: &impl Vault) -> Result<()> {
        while let Some(prev) = self.written.last() {
            vault.set(
                prev.group,
                &prev.id,
                prev.value.as_ref().map(|p| p.as_str()),
            )?;
            self.written.pop();
        }
        Ok(())
    }
}
struct Import {
    token: String,
    bytes: Vec<u8>,
    doc: Option<Document>,
    changes: CredentialChanges,
}
#[derive(Default)]
pub struct Backups(Mutex<Option<Import>>);
impl Backups {
    fn with<T>(&self, token: &str, f: impl FnOnce(&mut Import) -> Result<T>) -> Result<T, String> {
        let mut state = self.0.lock().unwrap();
        let item = state
            .as_mut()
            .filter(|s| s.token == token)
            .ok_or("Backup is no longer open.")?;
        f(item).map_err(msg)
    }
}
#[tauri::command]
pub async fn backup_open(state: State<'_, Backups>) -> Result<Option<Value>, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Import ShellX backup")
        .add_filter("ShellX backups", &["json", "shellx-backup"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let bytes = read_backup(file.path()).map_err(msg)?;
    let token = Uuid::new_v4().to_string();
    let info = json!({"token":token,"encrypted":bytes.starts_with(MAGIC)});
    let mut state = state.0.lock().unwrap();
    if state.as_ref().is_some_and(|i| i.changes.attempted) {
        return Err("Finish the current import first.".into());
    }
    *state = Some(Import {
        token,
        bytes,
        doc: None,
        changes: Default::default(),
    });
    Ok(Some(info))
}
#[tauri::command]
pub async fn backup_preview(
    state: State<'_, Backups>,
    token: String,
    password: Option<String>,
) -> Result<Value, String> {
    let password = password.map(Zeroizing::new);
    state.with(&token, |i| {
        ensure!(!i.changes.attempted, "Import is already in progress.");
        i.doc = None;
        let doc = decode(&i.bytes, password.as_ref().map(|p| p.as_str()))?;
        let preview = doc.data.clone();
        i.doc = Some(doc);
        Ok(preview)
    })
}
#[tauri::command]
pub async fn backup_apply(
    state: State<'_, Backups>,
    token: String,
    profile_ids: Vec<String>,
    login_ids: Vec<String>,
) -> Result<(), String> {
    let mut allowed = Ids::new();
    allowed.extend(profile_ids.into_iter().map(|id| (Group::Profile, id)));
    allowed.extend(login_ids.into_iter().map(|id| (Group::Login, id)));
    state.with(&token, |i| {
        i.changes.apply(
            i.doc.as_ref().context("Preview the backup first.")?,
            &allowed,
            &SystemVault,
        )
    })
}
#[tauri::command]
pub async fn backup_finish(
    state: State<'_, Backups>,
    token: String,
    rollback: bool,
) -> Result<(), String> {
    let mut state = state.0.lock().unwrap();
    let item = state
        .as_mut()
        .filter(|s| s.token == token)
        .ok_or("Backup is no longer open.")?;
    if rollback {
        item.changes.rollback(&SystemVault).map_err(msg)?;
    } else if item.changes.failed && !item.changes.written.is_empty() {
        return Err("Restore the previous credentials before closing.".into());
    }
    *state = None;
    Ok(())
}
#[cfg(test)]
mod backup_tests {
    use super::*;

    struct FixtureVault;
    impl Vault for FixtureVault {
        fn read(&self, _: Group, _: &str) -> Result<Option<String>> {
            Ok(Some("fixture-password".into()))
        }
        fn set(&self, _: Group, _: &str, _: Option<&str>) -> Result<()> {
            unreachable!()
        }
    }

    #[test]
    fn legacy_ids_keep_their_passwords_and_references() {
        use crate::desktop::credential_key;
        let id = Uuid::new_v4().to_string();
        assert_eq!(credential_key("profile", &id).unwrap(), format!("profile:{id}"));
        assert_ne!(credential_key("login", "Login-1").unwrap(), credential_key("login", "login-1").unwrap());
        for invalid in ["", "a:b", "a/b", "one two", &"a".repeat(129)] {
            assert!(credential_key("login", invalid).is_err());
        }
        let data = json!({"version":1,"profiles":[{"id":"device-1","savedLoginId":"login-1","host":"bad host"}],
            "savedLogins":[{"id":"login-1","name":"Operators","username":"user"}],"commands":[],
            "commandFolders":[],"profileFolders":[],"defaultLoginId":"login-1"});
        let bytes = encode(data.clone(), Some("test"), &FixtureVault).unwrap();
        let doc = decode(&bytes, Some("test")).unwrap();
        assert_eq!(doc.data, data);
        assert_eq!(doc.secrets.len(), 2);
        assert!(doc.secrets.iter().any(|s| s.id == "login-1" && s.password == "fixture-password"));
    }

    #[test]
    fn backup_round_trip_and_integrity() {
        let data = json!({"version":1,"profiles":[],"savedLogins":[{"id":Uuid::new_v4().to_string(),"name":"test","username":"user"}],"commands":[],"commandFolders":[],"profileFolders":[],"defaultLoginId":null});
        let plain = encode(data.clone(), None, &FixtureVault).unwrap();
        let plain_doc = decode(&plain, None).unwrap();
        assert_eq!(plain_doc.data, data);
        assert!(plain_doc.secrets.is_empty());
        let mut encrypted = encode(data.clone(), Some("test passphrase"), &FixtureVault).unwrap();
        let doc = decode(&encrypted, Some("test passphrase")).unwrap();
        assert_eq!(doc.data, data);
        assert_eq!(doc.secrets[0].password, "fixture-password");
        assert!(decode(&encrypted, Some("wrong")).is_err());
        *encrypted.last_mut().unwrap() ^= 1;
        assert!(decode(&encrypted, Some("test passphrase")).is_err());
    }
}
