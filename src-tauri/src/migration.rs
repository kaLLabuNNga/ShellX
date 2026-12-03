// Read Nodebox's legacy data only when the user requests the Windows import.
#[cfg(windows)]
mod windows {
    use aes_gcm::{
        aead::{Aead, KeyInit},
        Aes256Gcm, Nonce,
    };
    use anyhow::{bail, Context, Result};
    use base64::{engine::general_purpose::STANDARD, Engine};
    use rusty_leveldb::{Options, DB};
    use serde_json::Value;
    use std::{collections::BTreeMap, fs, os::windows::fs::OpenOptionsExt, path::Path};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };

    const SETTINGS: &[&str] = &[
        "profiles",
        "saved-logins",
        "commands",
        "folders",
        "profile-folders",
        "command-folders",
        "collapsed-profile-folders",
        "collapsed-command-folders",
        "default-saved-login",
        "selected-saved-login",
        "rail-order",
        "rail-labels",
        "toolbar-labels",
        "manager-width",
        "cisco-highlighting",
    ];

    fn decode(value: &[u8]) -> Result<String> {
        match value.split_first() {
            Some((1, text)) => Ok(text.iter().map(|&b| char::from(b)).collect()),
            Some((0, text)) if text.len() % 2 == 0 => Ok(String::from_utf16(
                &text
                    .chunks_exact(2)
                    .map(|p| u16::from_le_bytes([p[0], p[1]]))
                    .collect::<Vec<_>>(),
            )?),
            _ => anyhow::bail!("Unsupported preference encoding."),
        }
    }
    fn read_settings(dir: &Path) -> Result<BTreeMap<String, String>> {
        let source = dir.join("Local Storage").join("leveldb");
        anyhow::ensure!(
            source.join("CURRENT").is_file(),
            "No Electron Nodebox settings were found for this Windows account."
        );
        let _lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(source.join("LOCK"))
            .context("Close the Electron version of Nodebox before importing.")?;
        let temp = tempfile::tempdir()?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            let name = entry.file_name();
            let text = name.to_string_lossy();
            if text == "CURRENT"
                || text.starts_with("MANIFEST-")
                || [".log", ".ldb", ".sst"].iter().any(|e| text.ends_with(e))
            {
                fs::copy(entry.path(), temp.path().join(name))?;
            }
        }
        let mut db = DB::open(
            temp.path(),
            Options {
                create_if_missing: false,
                ..Options::default()
            },
        )?;
        for origin in ["file://", "http://127.0.0.1:5173"] {
            let mut settings = BTreeMap::new();
            for suffix in SETTINGS {
                let name = format!("nodebox.{suffix}");
                let key = format!("_{origin}\0\u{1}{name}");
                if let Some(value) = db.get(key.as_bytes()) {
                    settings.insert(name, decode(&value)?);
                }
            }
            if !settings.is_empty() {
                return Ok(settings);
            }
        }
        bail!("No Nodebox profiles or preferences were found.")
    }
    fn unprotect(data: &[u8]) -> Result<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: data.len().try_into()?,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB::default();
        // DPAPI allocates the result with LocalAlloc. Only use it after success.
        unsafe {
            if CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            ) == 0
            {
                return Err(std::io::Error::last_os_error().into());
            }
            let bytes = if output.cbData == 0 {
                Vec::new()
            } else {
                std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec()
            };
            LocalFree(output.pbData.cast());
            Ok(bytes)
        }
    }
    fn password(dir: &Path, encoded: &str) -> Result<String> {
        let blob = STANDARD.decode(encoded)?;
        if let Some(data) = blob.strip_prefix(b"v10") {
            let local: Value = serde_json::from_slice(&fs::read(dir.join("Local State"))?)?;
            let wrapped = STANDARD.decode(
                local["os_crypt"]["encrypted_key"]
                    .as_str()
                    .context("Missing Nodebox encryption key.")?,
            )?;
            let key = unprotect(
                wrapped
                    .strip_prefix(b"DPAPI")
                    .context("Unsupported key protection.")?,
            )?;
            anyhow::ensure!(data.len() >= 28, "Invalid encrypted password.");
            let cipher = Aes256Gcm::new_from_slice(&key)
                .map_err(|_| anyhow::anyhow!("Invalid encryption key."))?;
            let plain = cipher
                .decrypt(Nonce::from_slice(&data[..12]), &data[12..])
                .map_err(|_| anyhow::anyhow!("Could not authenticate saved password."))?;
            return Ok(String::from_utf8(plain)?);
        }
        Ok(String::from_utf8(unprotect(&blob)?)?)
    }
    pub fn import() -> Result<Value> {
        let dir = std::path::PathBuf::from(
            std::env::var_os("APPDATA").context("Missing Windows app data directory.")?,
        )
        .join("nodebox");
        let settings = read_settings(&dir)?;
        let secrets: BTreeMap<String, String> = match fs::read(dir.join("profile-secrets.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e.into()),
        };
        let mut unavailable = 0;
        for (setting, group, prefix) in [
            ("nodebox.profiles", "profile", ""),
            ("nodebox.saved-logins", "login", "saved-login:"),
        ] {
            let Some(items) = settings.get(setting) else {
                continue;
            };
            for row in serde_json::from_str::<Vec<Value>>(items)? {
                let Some(id) = row["id"]
                    .as_str()
                    .filter(|id| uuid::Uuid::parse_str(id).is_ok())
                else {
                    continue;
                };
                let Some(blob) = secrets.get(&format!("{prefix}{id}")) else {
                    continue;
                };
                let entry = keyring::Entry::new("Nodebox", &format!("{group}:{id}"))?;
                match entry.get_password() {
                    Ok(_) => continue,
                    Err(keyring::Error::NoEntry) => {}
                    Err(e) => return Err(e.into()),
                }
                match password(&dir, blob) {
                    Ok(value) => entry.set_password(&value)?,
                    Err(_) => unavailable += 1,
                }
            }
        }
        Ok(serde_json::json!({"settings":settings,"unavailable":unavailable}))
    }
}

#[tauri::command]
pub async fn import_electron() -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(windows::import)
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("{e:#}"))
    }
    #[cfg(not(windows))]
    {
        Err("Electron import is currently available on Windows.".into())
    }
}
