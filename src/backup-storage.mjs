const libraryKeys = {
  profiles: 'profiles',
  profileFolders: 'profile-folders',
  commands: 'commands',
  commandFolders: 'command-folders',
  savedLogins: 'saved-logins',
  defaultLoginId: 'default-saved-login',
  selectedLoginId: 'selected-saved-login'
};

function write(storage, key, value) {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

export function persistBackupMetadata(storage, data) {
  const changes = Object.entries(libraryKeys).filter(([field]) => Object.hasOwn(data, field)).map(([field, suffix]) => {
    const key = 'shellx.' + suffix;
    const value = field === 'defaultLoginId' || field === 'selectedLoginId' ? data[field] : JSON.stringify(data[field]);
    return { key, value, previous: storage.getItem(key) };
  }).filter(change => change.previous !== change.value);

  const applied = [];
  try {
    for (const change of changes) {
      write(storage, change.key, change.value);
      applied.push(change);
    }
  } catch (error) {
    let incomplete = false;
    for (const change of applied.reverse()) {
      try { write(storage, change.key, change.previous); }
      catch { incomplete = true; }
    }
    if (incomplete) throw new Error('Local data could not be fully restored. Check storage before retrying.');
    throw error;
  }
}

// Keep the previous secret in memory only for the duration of this edit.
export async function persistEdit(storage, data, api, secret) {
  if (!secret) return persistBackupMetadata(storage, data);
  const { group, id, password } = secret;
  const login = group === 'login';
  const read = login ? api.getSavedLoginPassword : api.getProfilePassword;
  const save = login ? api.saveSavedLoginPassword : api.saveProfilePassword;
  const remove = login ? api.deleteSavedLoginPassword : api.deleteProfilePassword;
  const previous = await read(id);
  const apply = async value => {
    const ok = value == null ? await remove(id) : await save(id, value);
    if (ok !== true) throw new Error('Windows could not update the password.');
  };
  if (previous !== password) await apply(password);
  try {
    persistBackupMetadata(storage, data);
  } catch (error) {
    if (previous !== password) {
      try { await apply(previous); }
      catch { throw new Error('Storage failed and the previous password could not be restored. Check Windows Credential Manager before retrying.'); }
    }
    throw error;
  }
}
