const commonFields = ['id', 'name'];
const folderFields = [...commonFields, 'parentId'];
const recordFields = {
  profileFolders: folderFields,
  profiles: [...commonFields, 'host', 'port', 'protocol', 'username', 'authType', 'legacyKex', 'reconnectMode', 'logMode', 'logFolder', 'savedLoginId', 'folderId', 'tabColor'],
  commandFolders: folderFields,
  commands: [...commonFields, 'command', 'folderId'],
  savedLogins: [...commonFields, 'username']
};
const lists = Object.keys(recordFields);
const fields = ['version', ...lists, 'defaultLoginId'];
const invalidText = /[\u0000-\u001f\u007f]/;
const invalidCommand = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const idPattern = /^[a-zA-Z0-9._-]{1,128}$/;
const encoder = new TextEncoder();

export function validTabColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

export function validHost(host) {
  return typeof host === 'string' && host.length > 0 && !invalidText.test(host) &&
    !/\s/.test(host) && encoder.encode(host).length <= 253;
}

export function invalidHosts(data) {
  return data.profiles.filter(profile => !validHost(profile.host)).map(profile => profile.name);
}

function requireValue(condition, message) {
  if (!condition) throw new Error('Invalid ShellX backup: ' + message);
}

function checkObject(value, allowed, location) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), location + ' must be an object.');
  requireValue(Object.keys(value).every(key => allowed.includes(key)), location + ' contains an unknown field.');
}

function checkText(value, location, { optional = false, multiline = false } = {}) {
  requireValue(typeof value === 'string' && (optional || value.trim().length > 0) &&
    !(multiline ? invalidCommand : invalidText).test(value), location + ' must contain valid text.');
}

function checkFolderTree(folders, location) {
  const parentById = new Map(folders.map(item => [item.id, item.parentId]));
  const depths = new Map([[null, 0]]);
  for (const { id } of folders) {
    const path = new Set();
    let next = id;
    while (!depths.has(next)) {
      requireValue(parentById.has(next), location + ' references a missing parent folder.');
      requireValue(!path.has(next), location + ' contains a folder cycle.');
      path.add(next);
      next = parentById.get(next);
    }
    let depth = depths.get(next);
    requireValue(depth + path.size <= 256, location + ' exceeds the supported nesting depth.');
    for (const step of [...path].reverse()) depths.set(step, ++depth);
  }
  return parentById;
}

// Older local records predate profile authentication, folders and logging options.
// Only recognized metadata is allowed into the exported document.
export function normalizeLocalBackup(data, options) {
  const cleaned = { version: 1, defaultLoginId: data.defaultLoginId || null };
  for (const list of lists) {
    cleaned[list] = data[list].map(record => Object.fromEntries(
      recordFields[list].filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]])
    ));
  }
  const loginIds = new Set(cleaned.savedLogins.map(login => login.id));
  if (!loginIds.has(cleaned.defaultLoginId)) cleaned.defaultLoginId = null;
  for (const [folderList, itemList] of [['profileFolders','profiles'], ['commandFolders','commands']]) {
    const ids = new Set(cleaned[folderList].map(item => item.id));
    for (const folder of cleaned[folderList]) if (!ids.has(folder.parentId)) folder.parentId = null;
    for (const record of cleaned[itemList]) if (!ids.has(record.folderId)) record.folderId = null;
  }
  for (const profile of cleaned.profiles) {
    profile.protocol ??= 'ssh';
    profile.username ??= '';
    profile.authType ??= 'interactive';
    profile.reconnectMode ??= 'inherit';
    profile.logMode ??= 'inherit';
    profile.logFolder ??= '';
    if (!loginIds.has(profile.savedLoginId)) profile.savedLoginId = null;
  }
  return validateBackup(cleaned, options);
}

export function validateBackup(data, { recoverHosts = false } = {}) {
  checkObject(data, fields, 'File');
  requireValue(data.version === 1, 'unsupported file version.');
  const ids = {};
  for (const list of lists) {
    const entries = data[list];
    requireValue(Array.isArray(entries), list + ' must be a list.');
    ids[list] = new Set();
    for (const entry of entries) {
      checkObject(entry, recordFields[list], list);
      requireValue(typeof entry.id === 'string' && idPattern.test(entry.id), list + ' contains an invalid ID.');
      requireValue(!ids[list].has(entry.id), list + ' contains a duplicate ID.');
      ids[list].add(entry.id);
      checkText(entry.name, list + ' name');
    }
  }
  const profileFolders = checkFolderTree(data.profileFolders, 'Profile folders');
  const commandFolders = checkFolderTree(data.commandFolders, 'Command folders');
  function checkReference(id, validIds, location) {
    requireValue(id === null || validIds.has(id), location + ' references an unknown entry.');
  }
  checkReference(data.defaultLoginId, ids.savedLogins, 'Default login');
  for (const profile of data.profiles) {
    requireValue(profile.legacyKex === undefined || typeof profile.legacyKex === 'boolean', 'invalid legacy SSH setting.');
    requireValue(profile.tabColor === undefined || validTabColor(profile.tabColor), 'invalid tab color.');
    requireValue(validHost(profile.host) || (recoverHosts && typeof profile.host === 'string' && !invalidText.test(profile.host)),
      'invalid host in “' + profile.name + '”. Edit the profile and correct its host.');
    requireValue(Number.isInteger(profile.port) && profile.port > 0 && profile.port <= 65535, 'invalid port.');
    requireValue(['ssh','telnet'].includes(profile.protocol), 'unsupported protocol.');
    requireValue(['interactive','agent','password','key'].includes(profile.authType), 'unsupported authentication method.');
    requireValue(profile.reconnectMode === undefined || ['inherit','always','never'].includes(profile.reconnectMode), 'invalid automatic reconnect mode.');
    requireValue(['inherit','always','never'].includes(profile.logMode), 'invalid automatic logging mode.');
    checkText(profile.username, 'Profile username', { optional: true });
    checkText(profile.logFolder, 'Log folder', { optional: true });
    checkReference(profile.folderId, profileFolders, 'Profile');
    checkReference(profile.savedLoginId, ids.savedLogins, 'Profile login');
  }
  for (const command of data.commands) {
    checkText(command.command, 'Command', { multiline: true });
    checkReference(command.folderId, commandFolders, 'Command');
  }
  for (const login of data.savedLogins) checkText(login.username, 'Saved login username');
  return data;
}

export function mergeBackup(current, incoming, updateExisting = false, options) {
  validateBackup(current, options);
  validateBackup(incoming, options);
  const data = { version: 1, defaultLoginId: current.defaultLoginId || incoming.defaultLoginId };
  if (updateExisting && incoming.defaultLoginId !== null) data.defaultLoginId = incoming.defaultLoginId;
  const applied = {};
  for (const list of lists) {
    const before = current[list];
    const existing = new Set(before.map(item => item.id));
    const accepted = incoming[list].filter(item => updateExisting || !existing.has(item.id));
    applied[list] = accepted.map(item => item.id);
    // Keep destination-only entries in place. Fill matching slots in backup order
    // and append the remaining imported records, so a second import is idempotent.
    const replacing = new Set(applied[list]);
    let index = 0;
    data[list] = before.map(item => replacing.has(item.id) ? accepted[index++] : item);
    data[list] = data[list].concat(accepted.slice(index));
  }
  return { data: validateBackup(data, options), profileIds: applied.profiles, loginIds: applied.savedLogins };
}

// Compare the effective result, including references to logins skipped during a merge.
export function connectionChanges(current, next) {
  const index = entries => new Map(entries.map(item => [item.id, item]));
  const before = index(current.profiles);
  const oldLogins = index(current.savedLogins);
  const newLogins = index(next.savedLogins);
  const changes = [];
  function loginText(id, logins) {
    if (!id) return 'None';
    const login = logins.get(id);
    return login.name + ' (' + login.username + ', ' + id + ')';
  }
  function endpoint(profile, logins) {
    const auth = profile.savedLoginId ? loginText(profile.savedLoginId, logins)
      : profile.authType + (profile.username ? ' (' + profile.username + ')' : '');
    return profile.protocol.toUpperCase() + ' ' + profile.host + ':' + profile.port + ' · ' + auth;
  }
  for (const profile of next.profiles) {
    const old = before.get(profile.id);
    if (!old && !oldLogins.has(profile.savedLoginId)) continue;
    const from = old ? endpoint(old, oldLogins) : 'New profile using a local login';
    const to = endpoint(profile, newLogins);
    if (!old || from !== to || ['host','port','protocol','authType','username','savedLoginId'].some(key => old[key] !== profile[key])) {
      changes.push(profile.name + ' · ' + from + ' → ' + to);
    }
  }
  for (const login of next.savedLogins) {
    const old = oldLogins.get(login.id);
    if (old && old.username !== login.username) changes.push(login.name + ' · ' + old.username + ' → ' + login.username);
  }
  if (current.defaultLoginId !== next.defaultLoginId) {
    changes.push('Default login · ' + loginText(current.defaultLoginId, oldLogins) + ' → ' + loginText(next.defaultLoginId, newLogins));
  }
  return changes;
}
