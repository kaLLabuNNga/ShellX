const libraryKeys = {
  profiles: 'profiles',
  profileFolders: 'profile-folders',
  commands: 'commands',
  commandFolders: 'command-folders',
  savedLogins: 'saved-logins',
  defaultLoginId: 'default-saved-login'
};

function write(storage, key, value) {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

export function persistBackupMetadata(storage, data) {
  const changes = Object.entries(libraryKeys).map(([field, suffix]) => {
    const key = 'nodebox.' + suffix;
    const value = field === 'defaultLoginId' ? data[field] : JSON.stringify(data[field]);
    return { key, value, previous: storage.getItem(key) };
  }).filter(change => change.previous !== change.value);

  const applied = [];
  try {
    for (const change of changes) {
      write(storage, change.key, change.value);
      applied.push(change);
    }
  } catch (error) {
    for (const change of applied.reverse()) write(storage, change.key, change.previous);
    throw error;
  }
}
