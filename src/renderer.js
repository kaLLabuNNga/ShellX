import './tauri-bridge.js';
import { normalizeLocalBackup, validateBackup, mergeBackup } from './backup-data.mjs';
import { setupBackupUI } from './backup-ui.js';
import { setupUpdates } from './update-ui.mjs';
import { persistBackupMetadata } from './backup-storage.mjs';
import { showHostTrust, closeHostTrust, showAuthFields } from './ssh-prompts.js';
import { loadSettings, setupTerminalSettings, shortcutMatches, terminalOptions } from './terminal-settings.mjs';
import { attachManagerMenu } from './manager-menu.js';
import { terminalText } from './terminal-text.mjs';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { createCiscoHighlighter } from './cisco-highlighting.mjs';

window.addEventListener('contextmenu', event => event.preventDefault(), { capture: true });

const $ = (id) => document.getElementById(id);
const sessions = new Map();
const profileAuthTypes = new Set(['interactive', 'agent', 'password', 'key']);
let activeSessionId = null;
let selectedKey = null;
let toastTimer;
let managerOpen = true;
let activeManager = 'sessions';
let editingCommandId = null;
let commands = loadCommands();
let commandFolders = loadCommandFolders();
let collapsedCommandFolders = loadCollapsedCommandFolders();
let editingCommandFolderId = null;
let draggedCommandItem = null;
let editingProfileId = null;
let profiles = loadProfiles();
let folders = loadFolders();
let collapsedFolderIds = loadCollapsedFolders();
let editingFolderId = null;
let draggedProfileItem = null;
let savedLogins = loadSavedLogins();
let editingSavedLoginId = null;
let editingSavedLoginHasPassword = false;
let selectedSavedLoginId = loadSavedLoginSelection();
let selectedFolderId = null;
let pendingProfileConnection = null;
let editingProfileHasPassword = false;
let terminalFitFrame = null;
let connectionInProgress = false;
let splitSessionCount = 1;
let paneSlots = [];
let stackedSplit = false;
let findSession = null;
let sendToAll = false;
const sendTargetIds = new Set();
let railLabelsVisible = false;
let toolbarLabelsVisible = false;
let ciscoHighlightingEnabled = localStorage.getItem('shellx.cisco-highlighting') !== 'false';
$('ciscoHighlighting').checked = ciscoHighlightingEnabled;

const preferences = loadSettings(localStorage);
function applyTerminalPreferences() {
  ciscoHighlightingEnabled = localStorage.getItem('shellx.cisco-highlighting') !== 'false';
  $('terminals').style.setProperty('--surface-deep', preferences.background);
  for (const session of sessions.values()) {
    session.terminal.options = terminalOptions(preferences);
    session.ciscoHighlighter.setEnabled(ciscoHighlightingEnabled);
  }
  scheduleActiveTerminalFit();
}
setupTerminalSettings(preferences, applyTerminalPreferences);
$('terminals').style.setProperty('--surface-deep', preferences.background);

// Keep credentials from a previous renderer session out of the next launch.
$('host').value = '';
$('port').value = '22';
$('username').value = '';
$('authType').value = 'interactive';
$('password').value = '';
$('passphrase').value = '';

function dismissOnBackdropClick(backdrop, close) {
  let startedOutside = false;
  backdrop.addEventListener('pointerdown', event => {
    startedOutside = event.isPrimary && event.button === 0 && event.target === backdrop;
  }, true);
  backdrop.addEventListener('pointercancel', () => { startedOutside = false; });
  backdrop.addEventListener('click', event => {
    if (startedOutside && event.target === backdrop) close();
    startedOutside = false;
  });
}

let selectionDialog;
let selectionField;
document.addEventListener('mousedown', event => {
  selectionDialog = event.button === 0 && event.target.closest('dialog, [role="dialog"]');
  selectionField = event.target.closest('textarea, input');
}, true);
document.addEventListener('mouseup', event => {
  const dialog = selectionDialog;
  const field = selectionField;
  selectionDialog = selectionField = null;
  if (!dialog || event.button !== 0 || !preferences.autoCopy) return;
  let text;
  if (field) {
    if (field.type === 'password' || field.selectionStart == null) return;
    text = field.value.slice(field.selectionStart, field.selectionEnd);
  } else {
    const selection = window.getSelection();
    if (selection?.rangeCount && dialog.contains(selection.anchorNode)) text = selection.toString();
  }
  if (text) window.shellx.writeClipboardText(text).catch(error => showToast(error.message));
}, true);

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
}

function showRestartHint(session) {
  session.terminal.writeln(`\x1b[36mPress ${preferences.restartKey} to reconnect, or click ↻ in the tab.\x1b[0m`);
}

function updateMaximizeButton(isMaximized) {
  const button = $('maximizeWindow');
  const label = isMaximized ? 'Restore down' : 'Maximize';
  button.textContent = isMaximized ? '❐' : '□';
  button.title = label;
  button.setAttribute('aria-label', label);
}

function setStatus(text, state = 'idle') {
  $('statusText').textContent = text;
  $('statusText').title = text;
  $('connectionState').className = `state-dot ${state}`;
}

function saveRailOrder() {
  const order = [...document.querySelectorAll('.side-rail .rail-button')].map((button) => button.id);
  localStorage.setItem('shellx.rail-order', JSON.stringify(order));
}

function restoreRailOrder() {
  let savedOrder = [];
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.rail-order') || '[]');
    if (Array.isArray(parsed)) savedOrder = parsed.filter((id) => typeof id === 'string');
  } catch { /* Use the default order. */ }
  const rail = document.querySelector('.side-rail');
  const buttons = new Map([...rail.querySelectorAll('.rail-button')].map((button) => [button.id, button]));
  const order = [...new Set([...savedOrder.filter((id) => buttons.has(id)), ...buttons.keys()])];
  for (const id of order) {
    const button = buttons.get(id);
    if (button) rail.append(button);
  }
}

function enableRailReorder() {
  const rail = document.querySelector('.side-rail');
  let draggedButton = null;
  for (const button of rail.querySelectorAll('.rail-button')) {
    button.draggable = true;
    button.addEventListener('dragstart', (event) => {
      draggedButton = button;
      button.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', button.id);
    });
    button.addEventListener('dragend', () => {
      button.classList.remove('dragging');
      rail.querySelectorAll('.drag-over').forEach((item) => item.classList.remove('drag-over'));
      if (draggedButton) saveRailOrder();
      draggedButton = null;
    });
    button.addEventListener('dragover', (event) => {
      if (!draggedButton || draggedButton === button) return;
      event.preventDefault();
      const bounds = button.getBoundingClientRect();
      const placeBefore = event.clientY < bounds.top + bounds.height / 2;
      rail.insertBefore(draggedButton, placeBefore ? button : button.nextSibling);
      rail.querySelectorAll('.drag-over').forEach((item) => item.classList.remove('drag-over'));
      button.classList.add('drag-over');
    });
    button.addEventListener('drop', (event) => event.preventDefault());
  }
}

function updateRailLabels() {
  $('workspace').classList.toggle('rail-labels', railLabelsVisible);
  $('showRailLabels').checked = railLabelsVisible;
}

function restoreRailLabels() {
  railLabelsVisible = localStorage.getItem('shellx.rail-labels') !== 'false';
  updateRailLabels();
}

function updateToolbarLabels() {
  $('app').classList.toggle('toolbar-labels', toolbarLabelsVisible);
  $('showToolbarLabels').checked = toolbarLabelsVisible;
}

function restoreToolbarLabels() {
  toolbarLabelsVisible = localStorage.getItem('shellx.toolbar-labels') !== 'false';
  updateToolbarLabels();
}

const minManagerWidth = 192;
const maxManagerWidth = 600;
let managerWidth = Number(localStorage.getItem('shellx.manager-width')) || 230;
managerWidth = Math.max(minManagerWidth, Math.min(maxManagerWidth, managerWidth));

function setManagerWidth(width, persist = false) {
  const workspace = $('workspace');
  const available = workspace.clientWidth - $('openSessions').parentElement.getBoundingClientRect().width - 320;
  managerWidth = Math.round(Math.max(minManagerWidth, Math.min(maxManagerWidth, available, width)));
  workspace.style.setProperty('--manager-width', `${managerWidth}px`);
  $('managerResize').setAttribute('aria-valuenow', String(managerWidth));
  if (persist) localStorage.setItem('shellx.manager-width', String(managerWidth));
  scheduleActiveTerminalFit();
}

function enableManagerResize() {
  const handle = $('managerResize');
  const workspace = $('workspace');
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !managerOpen) return;
    event.preventDefault();
    const initialX = event.clientX;
    const initialWidth = $('managerPanel').getBoundingClientRect().width;
    workspace.classList.add('resizing-manager');
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent) => setManagerWidth(initialWidth + moveEvent.clientX - initialX);
    const finish = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      workspace.classList.remove('resizing-manager');
      setManagerWidth(managerWidth, true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  });
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setManagerWidth(managerWidth + (event.key === 'ArrowRight' ? 10 : -10), true);
  });
  setManagerWidth(managerWidth);
}

function updateManagerPanel() {
  $('workspace').classList.toggle('panel-open', managerOpen);
  const titles = { active: 'Active Sessions', sessions: 'Saved profiles', commands: 'Command Manager' };
  $('managerTitle').textContent = titles[activeManager] || titles.sessions;
  $('managerPanel').setAttribute('aria-label', $('managerTitle').textContent);
  $('activeManager').classList.toggle('hidden', activeManager !== 'active');
  $('openActive').classList.toggle('active', managerOpen && activeManager === 'active');
  $('openActive').setAttribute('aria-pressed', String(managerOpen && activeManager === 'active'));
  $('sessionManager').classList.toggle('hidden', activeManager !== 'sessions');
  $('commandManager').classList.toggle('hidden', activeManager !== 'commands');
  $('openSessions').classList.toggle('active', managerOpen && activeManager === 'sessions');
  $('openCommands').classList.toggle('active', managerOpen && activeManager === 'commands');
  $('openSessions').setAttribute('aria-pressed', String(managerOpen && activeManager === 'sessions'));
  $('openCommands').setAttribute('aria-pressed', String(managerOpen && activeManager === 'commands'));
  scheduleActiveTerminalFit();
}

function renderSessionManager() {
  $('activeCount').textContent = sessions.size ? ' ' + sessions.size : '';
  $('sessionCount').textContent = sessions.size + (sessions.size === 1 ? ' open session' : ' open sessions');
  const profileId = sessions.get(activeSessionId)?.profileId;
  for (const row of $('profileList').querySelectorAll('[data-profile-id]')) {
    row.classList.toggle('current', row.dataset.profileId === profileId);
  }
  const list = $('sessionList');
  list.replaceChildren();
  $('sessionEmpty').classList.toggle('hidden', sessions.size > 0);
  for (const session of sessions.values()) {
    session.tab.dataset.status = session.status;
    session.tab.querySelector('.tab-reconnect').classList.toggle('hidden', !['error', 'closed'].includes(session.status) || Boolean(session.reconnecting));
    const row = document.createElement('div');
    row.className = `manager-session${session.id === activeSessionId ? ' active' : ''}`;
    const select = document.createElement('button');
    select.className = 'manager-session-select';
    select.type = 'button';
    const state = document.createElement('span');
    state.className = `session-state ${session.status}`;
    const details = document.createElement('span');
    details.className = 'session-details';
    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = session.host;
    const subline = document.createElement('span');
    subline.className = 'session-subline';
    subline.textContent = session.status === 'connected' ? `${(session.protocol || 'ssh').toUpperCase()} · ${session.port || 'Shell'}${session.username ? ` · ${session.username}` : ''}` : session.statusText;
    details.append(name, subline);
    select.append(state, details);
    select.addEventListener('click', () => selectSession(session.id));
    const save = document.createElement('button');
    save.className = 'manager-session-save';
    save.type = 'button';
    save.textContent = '＋';
    save.title = 'Save session as profile';
    save.setAttribute('aria-label', `Save ${name.textContent} as profile`);
    save.disabled = session.status !== 'connected' || ['serial','local'].includes(session.protocol);
    save.addEventListener('click', () => { void openProfileForm(null, session); });
    const close = document.createElement('button');
    close.className = 'manager-session-close';
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', `Close ${name.textContent}`);
    close.addEventListener('click', () => removeSession(session.id));
    row.append(select, save, close);
    list.append(row);
  }
  updateSendToAllButton();
  renderProfiles();
}

function loadCommands() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.commands') || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.command === 'string') : [];
  } catch { return []; }
}

function saveCommands() {
  localStorage.setItem('shellx.commands', JSON.stringify(commands));
}

function loadCommandFolders() {
  try { const data = JSON.parse(localStorage.getItem('shellx.command-folders') || '[]'); return Array.isArray(data) ? data.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string').map((item) => ({ id: item.id, name: item.name, parentId: typeof item.parentId === 'string' ? item.parentId : null })) : []; }
  catch { return []; }
}
function saveCommandFolders() { localStorage.setItem('shellx.command-folders', JSON.stringify(commandFolders)); }
function loadCollapsedCommandFolders() {
  try { const data = JSON.parse(localStorage.getItem('shellx.collapsed-command-folders') || '[]'); return new Set(Array.isArray(data) ? data.filter((id) => typeof id === 'string') : []); }
  catch { return new Set(); }
}
function saveCollapsedCommandFolders() { localStorage.setItem('shellx.collapsed-command-folders', JSON.stringify([...collapsedCommandFolders])); }

function populateCommandFolders(select, selectedId = null) {
  select.replaceChildren(new Option('No folder', ''));
  const append = (parentId, depth = 0, path = new Set()) => {
    for (const folder of commandFolders.filter((item) => item.parentId === parentId)) {
      if (path.has(folder.id)) continue;
      select.add(new Option(`${'— '.repeat(depth)}${folder.name}`, folder.id));
      append(folder.id, depth + 1, new Set([...path, folder.id]));
    }
  };
  append(null);
  select.value = commandFolders.some((folder) => folder.id === selectedId) ? selectedId : '';
}

function loadProfiles() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.profiles') || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((profile) => {
      const port = Number(profile?.port);
      if (!profile || typeof profile.id !== 'string' || typeof profile.name !== 'string' || typeof profile.host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535) return [];
      return [{
        id: profile.id,
        name: profile.name,
        host: profile.host,
        port,
        protocol: profile.protocol === 'telnet' ? 'telnet' : 'ssh',
        username: typeof profile.username === 'string' ? profile.username : '',
        reconnectMode: ['always', 'never'].includes(profile.reconnectMode) ? profile.reconnectMode : 'inherit',
        logMode: ['always','never'].includes(profile.logMode) ? profile.logMode : 'inherit',
        logFolder: typeof profile.logFolder === 'string' ? profile.logFolder : '',
        authType: profileAuthTypes.has(profile.authType) ? profile.authType : 'interactive',
        savedLoginId: typeof profile.savedLoginId === 'string' ? profile.savedLoginId : null,
        folderId: typeof profile.folderId === 'string' ? profile.folderId : null
      }];
    });
  } catch { return []; }
}

function saveProfiles() {
  localStorage.setItem('shellx.profiles', JSON.stringify(profiles));
}

function loadSavedLogins() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.saved-logins') || '[]');
    if (!Array.isArray(parsed)) return [];
    const ids = new Set();
    return parsed.flatMap((login) => {
      if (!login || typeof login.id !== 'string' || !login.id || ids.has(login.id) || typeof login.name !== 'string' || !login.name.trim() || typeof login.username !== 'string' || !login.username.trim()) return [];
      ids.add(login.id);
      return [{ id: login.id, name: login.name.trim(), username: login.username.trim() }];
    });
  } catch { return []; }
}

function saveSavedLogins() {
  localStorage.setItem('shellx.saved-logins', JSON.stringify(savedLogins));
}

function defaultSavedLoginId() {
  const id = localStorage.getItem('shellx.default-saved-login');
  return savedLogins.some((login) => login.id === id) ? id : '';
}

function loadSavedLoginSelection() {
  const stored = localStorage.getItem('shellx.selected-saved-login');
  if (stored === null) return defaultSavedLoginId();
  return savedLogins.some((login) => login.id === stored) ? stored : '';
}

function renderSavedLogins() {
  const list = $('savedLoginList');
  const select = $('savedLoginSelect');
  list.replaceChildren();
  select.replaceChildren();
  const emptyOption = document.createElement('option');
  emptyOption.value = '';
  emptyOption.textContent = 'No saved login';
  select.append(emptyOption);
  const defaultId = defaultSavedLoginId();
  $('savedLoginEmpty').classList.toggle('hidden', savedLogins.length > 0);
  for (const login of savedLogins) {
    const option = document.createElement('option');
    option.value = login.id;
    option.textContent = `${login.name} (${login.username})${login.id === defaultId ? ' · Default' : ''}`;
    select.append(option);

    const row = document.createElement('div');
    row.className = 'profile-item';
    const edit = document.createElement('button');
    edit.className = 'profile-connect';
    edit.type = 'button';
    const label = document.createElement('span');
    label.className = 'profile-line';
    label.textContent = `${login.name} – ${login.username}${login.id === defaultId ? ' · Default' : ''}`;
    edit.append(label);
    edit.addEventListener('click', () => { void openSavedLoginForm(login); });
    const actions = document.createElement('div');
    actions.className = 'profile-actions';
    const use = document.createElement('button');
    use.className = 'profile-action';
    use.type = 'button';
    use.textContent = 'Use';
    use.addEventListener('click', () => {
      selectedSavedLoginId = login.id;
      localStorage.setItem('shellx.selected-saved-login', login.id);
      renderSavedLogins();
    });
    const remove = document.createElement('button');
    remove.className = 'profile-action delete';
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Delete ${login.name}`);
    remove.addEventListener('click', async () => {
      savedLogins = savedLogins.filter((item) => item.id !== login.id);
      if (defaultId === login.id) localStorage.removeItem('shellx.default-saved-login');
      if (selectedSavedLoginId === login.id) {
        selectedSavedLoginId = defaultSavedLoginId();
        localStorage.setItem('shellx.selected-saved-login', selectedSavedLoginId);
      }
      saveSavedLogins();
      await window.shellx.deleteSavedLoginPassword(login.id).catch(() => {});
      renderSavedLogins();
    });
    actions.append(use, remove);
    row.append(edit, actions);
    list.append(row);
  }
  if (!savedLogins.some((login) => login.id === selectedSavedLoginId)) selectedSavedLoginId = defaultId;
  select.value = selectedSavedLoginId;
  updateSavedLoginSummary();
}

function updateSavedLoginSummary() {
  const name = $('savedLoginSelect').selectedOptions[0]?.textContent || '';
  const summary = $('savedLoginSummary');
  summary.textContent = name;
  summary.title = name;
  summary.classList.toggle('hidden', !selectedSavedLoginId || $('protocol').value === 'serial');
}

async function openSavedLoginForm(login = null) {
  editingSavedLoginId = login?.id || null;
  editingSavedLoginHasPassword = login ? Boolean(await window.shellx.getSavedLoginPassword(login.id).catch(() => null)) : false;
  $('savedLoginName').value = login?.name || '';
  $('savedLoginUsername').value = login?.username || '';
  $('savedLoginPassword').value = '';
  $('savedLoginDefault').checked = login?.id === defaultSavedLoginId();
  $('saveSavedLogin').textContent = login ? 'Save changes' : 'Save';
  $('savedLoginForm').classList.remove('hidden');
  $('savedLoginName').focus();
}

function closeSavedLoginForm() {
  editingSavedLoginId = null;
  editingSavedLoginHasPassword = false;
  $('savedLoginForm').classList.add('hidden');
  $('savedLoginName').value = '';
  $('savedLoginUsername').value = '';
  $('savedLoginPassword').value = '';
  $('savedLoginDefault').checked = false;
  $('saveSavedLogin').textContent = 'Save';
}

function loadFolders() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.profile-folders') || '[]');
    if (!Array.isArray(parsed)) return [];
    const ids = new Set();
    return parsed.flatMap((folder) => {
      if (!folder || typeof folder.id !== 'string' || !folder.id || ids.has(folder.id) || typeof folder.name !== 'string' || !folder.name.trim()) return [];
      ids.add(folder.id);
      return [{ id: folder.id, name: folder.name.trim(), parentId: typeof folder.parentId === 'string' ? folder.parentId : null }];
    });
  } catch { return []; }
}

function saveFolders() {
  localStorage.setItem('shellx.profile-folders', JSON.stringify(folders));
}

function loadCollapsedFolders() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.collapsed-profile-folders') || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch { return new Set(); }
}

function saveCollapsedFolders() {
  localStorage.setItem('shellx.collapsed-profile-folders', JSON.stringify([...collapsedFolderIds]));
}

function authTypeLabel(type) {
  return { interactive: 'Prompt', agent: 'SSH agent', password: 'Password', key: 'SSH key' }[type] || 'Prompt';
}

function populateFolderSelect(select, selectedId = null) {
  select.replaceChildren();
  const root = document.createElement('option');
  root.value = '';
  root.textContent = 'No folder';
  select.append(root);
  const appendOptions = (parentId, depth = 0, path = new Set()) => {
    for (const folder of folders.filter((item) => item.parentId === parentId)) {
      if (path.has(folder.id)) continue;
      const option = document.createElement('option');
      option.value = folder.id;
      option.textContent = `${'— '.repeat(depth)}${folder.name}`;
      select.append(option);
      appendOptions(folder.id, depth + 1, new Set([...path, folder.id]));
    }
  };
  appendOptions(null);
  select.value = folders.some((folder) => folder.id === selectedId) ? selectedId : '';
}

function createProfileItem(profile, depth = 0) {
  const row = document.createElement('div');
  row.className = 'profile-item';
  row.dataset.profileId = profile.id;
  row.classList.toggle('current', sessions.get(activeSessionId)?.profileId === profile.id);
  makeProfileDraggable(row, 'profile', profile.id);
  enableProfileReorder(row, profile);
  row.style.marginLeft = `${depth * 8}px`;
  const connect = document.createElement('button');
  connect.className = 'profile-connect';
  connect.type = 'button';
  const protocol = (profile.protocol || 'ssh').toUpperCase();
  connect.title = `Connect to ${profile.name} · ${protocol} · ${profile.host}`;
  for (const [className, text] of [['profile-line', profile.name], ['profile-protocol', protocol], ['profile-address', profile.host]]) {
    const field = document.createElement('span');
    field.className = className;
    field.textContent = text;
    connect.append(field);
  }
  connect.addEventListener('click', () => { void connectProfile(profile); });
  const actions = document.createElement('div');
  actions.className = 'profile-actions';
  const edit = document.createElement('button');
  edit.className = 'profile-action';
  edit.type = 'button';
  edit.textContent = 'Edit';
  edit.addEventListener('click', () => { void openProfileForm(profile); });
  const duplicate = document.createElement('button');
  duplicate.className = 'profile-action';
  duplicate.type = 'button';
  duplicate.textContent = '⧉';
  duplicate.title = `Duplicate ${profile.name}`;
  duplicate.setAttribute('aria-label', duplicate.title);
  duplicate.addEventListener('click', async () => {
    const copy = { ...profile, id: crypto.randomUUID(), name: `${profile.name.slice(0, 57)} (copy)` };
    if (profile.protocol === 'ssh' && profile.authType === 'password' && !profile.savedLoginId) {
      try { await window.shellx.copyProfilePassword(profile.id, copy.id); }
      catch (error) { showToast(`Could not duplicate profile: ${error.message}`); return; }
    }
    profiles.push(copy);
    saveProfiles();
    renderProfiles();
  });
  const remove = document.createElement('button');
  remove.className = 'profile-action delete';
  remove.type = 'button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Delete ${profile.name}`);
  remove.addEventListener('click', async () => {
    profiles = profiles.filter((item) => item.id !== profile.id);
    saveProfiles();
    await window.shellx.deleteProfilePassword(profile.id).catch(() => {});
    renderProfiles();
  });
  actions.classList.add('hidden');
  actions.append(edit, duplicate, remove);
  const more = document.createElement('button');
  more.className = 'profile-more';
  more.type = 'button';
  more.textContent = '···';
  more.setAttribute('aria-label', `Actions for ${profile.name}`);
  more.setAttribute('aria-haspopup', 'menu');
  row.append(connect, more, actions);
  attachManagerMenu(row, [['Connect', connect], ['Edit', edit], ['Duplicate', duplicate], ['Delete', remove]], more);
  return row;
}

function makeProfileDraggable(element, kind, id) {
  element.draggable = true;
  element.addEventListener('dragstart', (event) => {
    draggedProfileItem = { kind, id };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    $('profileRootDrop').hidden = false;
  });
  element.addEventListener('dragend', () => {
    draggedProfileItem = null;
    $('profileRootDrop').hidden = true;
    document.querySelectorAll('.drop-target, .drop-before, .drop-after').forEach((item) => item.classList.remove('drop-target', 'drop-before', 'drop-after'));
  });
}

function enableProfileReorder(element, targetProfile) {
  const canReorder = () => {
    if ($('profileSearch').value.trim() || draggedProfileItem?.kind !== 'profile' || draggedProfileItem.id === targetProfile.id) return false;
    const source = profiles.find((item) => item.id === draggedProfileItem.id);
    return Boolean(source) && (source.folderId || null) === (targetProfile.folderId || null);
  };
  element.addEventListener('dragover', (event) => {
    if (!canReorder()) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const before = event.clientY < element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2;
    element.classList.toggle('drop-before', before);
    element.classList.toggle('drop-after', !before);
  });
  element.addEventListener('dragleave', () => element.classList.remove('drop-before', 'drop-after'));
  element.addEventListener('drop', (event) => {
    if (!canReorder()) return;
    event.preventDefault();
    event.stopPropagation();
    const before = event.clientY < element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2;
    const sourceIndex = profiles.findIndex((item) => item.id === draggedProfileItem.id);
    const [source] = profiles.splice(sourceIndex, 1);
    const targetIndex = profiles.findIndex((item) => item.id === targetProfile.id);
    profiles.splice(targetIndex + (before ? 0 : 1), 0, source);
    saveProfiles();
    draggedProfileItem = null;
    $('profileRootDrop').hidden = true;
    renderProfiles();
  });
}

function canMoveProfileItem(targetId) {
  if (!draggedProfileItem) return false;
  if (draggedProfileItem.kind !== 'folder') return true;
  let current = targetId;
  const visited = new Set();
  while (current && !visited.has(current)) {
    if (current === draggedProfileItem.id) return false;
    visited.add(current);
    current = folders.find((item) => item.id === current)?.parentId || null;
  }
  return true;
}

function enableProfileDrop(element, targetId) {
  const folderSortPosition = (event) => {
    if ($('profileSearch').value.trim() || !targetId || draggedProfileItem?.kind !== 'folder') return null;
    const source = folders.find((item) => item.id === draggedProfileItem.id);
    const target = folders.find((item) => item.id === targetId);
    if (!source || !target || source.id === target.id || (source.parentId || null) !== (target.parentId || null)) return null;
    const bounds = element.getBoundingClientRect();
    const position = (event.clientY - bounds.top) / bounds.height;
    return position < 0.3 ? 'before' : position > 0.7 ? 'after' : null;
  };
  element.addEventListener('dragover', (event) => {
    if (!canMoveProfileItem(targetId)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const sortPosition = folderSortPosition(event);
    element.classList.toggle('drop-before', sortPosition === 'before');
    element.classList.toggle('drop-after', sortPosition === 'after');
    element.classList.toggle('drop-target', !sortPosition);
  });
  element.addEventListener('dragleave', () => element.classList.remove('drop-target', 'drop-before', 'drop-after'));
  element.addEventListener('drop', (event) => {
    if (!canMoveProfileItem(targetId)) return;
    event.preventDefault();
    event.stopPropagation();
    const sortPosition = folderSortPosition(event);
    if (sortPosition) {
      const sourceIndex = folders.findIndex((item) => item.id === draggedProfileItem.id);
      const [source] = folders.splice(sourceIndex, 1);
      const targetIndex = folders.findIndex((item) => item.id === targetId);
      folders.splice(targetIndex + (sortPosition === 'after' ? 1 : 0), 0, source);
      saveFolders();
    } else if (draggedProfileItem.kind === 'profile') {
      profiles = profiles.map((item) => item.id === draggedProfileItem.id ? { ...item, folderId: targetId } : item);
      saveProfiles();
    } else {
      folders = folders.map((item) => item.id === draggedProfileItem.id ? { ...item, parentId: targetId } : item);
      saveFolders();
    }
    if (targetId && !sortPosition) { collapsedFolderIds.delete(targetId); saveCollapsedFolders(); }
    draggedProfileItem = null;
    $('profileRootDrop').hidden = true;
    renderProfiles();
  });
}

let openingFolder = false;

function folderProfiles(folderId, seen = new Set()) {
  if (seen.has(folderId)) return [];
  seen.add(folderId);
  return profiles.filter(profile => profile.folderId === folderId).concat(
    folders.filter(folder => folder.parentId === folderId).flatMap(folder => folderProfiles(folder.id, seen))
  );
}

async function openFolderSessions(items) {
  if (openingFolder || connectionInProgress) return;
  openingFolder = true;
  try {
    for (const profile of items) {
      try { await connectProfile(profile); }
      catch (error) { showToast(error.message); }
    }
  } finally { openingFolder = false; }
}

function renderProfiles() {
  const list = $('profileList');
  list.replaceChildren();
  const query = $('profileSearch').value.trim().toLocaleLowerCase();
  const matchingFolders = new Set();
  const includeAncestors = (id) => { const seen = new Set(); while (id && !seen.has(id)) { seen.add(id); matchingFolders.add(id); id = folders.find((item) => item.id === id)?.parentId || null; } };
  if (query) {
    for (const folder of folders) if (folder.name.toLocaleLowerCase().includes(query)) includeAncestors(folder.id);
    for (const profile of profiles) if (`${profile.name} ${profile.host} ${profile.username}`.toLocaleLowerCase().includes(query)) includeAncestors(profile.folderId);
  }
  const matches = (profile) => !query || `${profile.name} ${profile.host} ${profile.username}`.toLocaleLowerCase().includes(query);
  for (const profile of profiles.filter((item) => !folders.some((folder) => folder.id === item.folderId) && matches(item))) list.append(createProfileItem(profile));
  const appendFolder = (folder, depth = 0, path = new Set()) => {
    if (path.has(folder.id) || (query && !matchingFolders.has(folder.id))) return;
    const nextPath = new Set([...path, folder.id]);
    const row = document.createElement('div');
    row.className = 'folder-item';
    attachManagerMenu(row, () => {
      const items = folderProfiles(folder.id);
      return [['Open all sessions (' + items.length + ')', () => openFolderSessions(items), items.length > 0 && !openingFolder && !connectionInProgress]];
    });
    makeProfileDraggable(row, 'folder', folder.id);
    enableProfileDrop(row, folder.id);
    row.style.marginLeft = `${depth * 14}px`;
    const label = document.createElement('button');
    label.className = 'folder-label';
    label.type = 'button';
    label.textContent = folder.name;
    const collapsed = !query && collapsedFolderIds.has(folder.id);
    label.title = collapsed ? `Expand ${folder.name}` : `Collapse ${folder.name}`;
    label.setAttribute('aria-expanded', String(!collapsed));
    label.addEventListener('click', () => {
      if (collapsedFolderIds.has(folder.id)) collapsedFolderIds.delete(folder.id);
      else collapsedFolderIds.add(folder.id);
      saveCollapsedFolders();
      renderProfiles();
    });
    const actions = document.createElement('div');
    actions.className = 'folder-actions';
    const add = document.createElement('button');
    add.className = 'folder-action';
    add.type = 'button';
    add.textContent = '+';
    add.title = 'New subfolder';
    add.addEventListener('click', () => openFolderForm(folder.id));
    const rename = document.createElement('button');
    rename.className = 'folder-action';
    rename.type = 'button';
    rename.textContent = '✎';
    rename.title = `Rename ${folder.name}`;
    rename.setAttribute('aria-label', rename.title);
    rename.addEventListener('click', () => openFolderForm(folder.parentId, folder));
    const remove = document.createElement('button');
    remove.className = 'folder-action delete';
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = 'Delete folder';
    remove.addEventListener('click', () => deleteFolder(folder));
    actions.append(add, rename, remove);
    row.append(label, actions);
    list.append(row);
    if (collapsed) return;
    for (const profile of profiles.filter((item) => item.folderId === folder.id && matches(item))) list.append(createProfileItem(profile, depth + 1));
    for (const child of folders.filter((item) => item.parentId === folder.id)) appendFolder(child, depth + 1, nextPath);
  };
  for (const folder of folders.filter((item) => !folders.some((candidate) => candidate.id === item.parentId))) appendFolder(folder);
  $('profileEmpty').textContent = query ? 'No matching profiles or folders.' : 'No saved profiles or folders yet.';
  $('profileEmpty').classList.toggle('hidden', list.childElementCount > 0);
}

async function openProfileForm(profile = null, sourceSession = null) {
  document.body.append($('profileDialog'));
  editingProfileId = profile?.id || null;
  editingProfileHasPassword = profile?.authType === 'password'
    ? Boolean(await window.shellx.getProfilePassword(profile.id).catch(() => null))
    : false;
  $('profileName').value = profile?.name || sourceSession?.host || '';
  $('profileHost').value = profile?.host || sourceSession?.host || $('host').value.trim();
  const original = profile || profiles.find(item => item.id === sourceSession?.profileId);
  $('profileReconnectMode').value = original?.reconnectMode || 'inherit';
  $('profileLogMode').value = profile?.logMode || 'inherit';
  $('profileLogFolder').value = profile?.logFolder || '';
  $('profileProtocol').value = profile?.protocol || sourceSession?.protocol || $('protocol').value;
  $('profilePort').value = String(profile?.port || sourceSession?.port || $('port').value || ($('profileProtocol').value === 'telnet' ? 23 : 22));
  $('profileUsername').value = profile ? profile.username : sourceSession ? sourceSession.username : $('username').value.trim();
  $('profileAuthType').value = profile?.authType || sourceSession?.connectionRequest?.authType || $('authType').value;
  const loginSelect = $('profileSavedLogin');
  loginSelect.replaceChildren(new Option('Use profile credentials', ''));
  for (const login of savedLogins) loginSelect.add(new Option(`${login.name} (${login.username})`, login.id));
  if (profile?.savedLoginId && !savedLogins.some((login) => login.id === profile.savedLoginId)) loginSelect.add(new Option('Saved login unavailable', profile.savedLoginId));
  loginSelect.value = profile?.savedLoginId || sourceSession?.savedLoginId || '';
  populateFolderSelect($('profileFolder'), profile?.folderId || (sourceSession ? null : selectedFolderId));
  $('profilePassword').value = '';
  $('saveProfilePassword').checked = editingProfileHasPassword;
  updateProfilePasswordForm();
  $('saveProfile').textContent = profile ? 'Save changes' : 'Save';
  $('profileDialogTitle').textContent = profile ? 'Edit session profile' : 'New session profile';
  $('profileDialog').classList.remove('hidden');
  $('profileName').focus();
}

function closeProfileForm() {
  editingProfileId = null;
  $('profileDialog').classList.add('hidden');
  $('profileName').value = '';
  $('profileHost').value = '';
  $('profileProtocol').value = 'ssh';
  $('profilePort').value = '22';
  $('profileUsername').value = '';
  populateFolderSelect($('profileFolder'));
  $('profileAuthType').value = 'interactive';
  $('profilePassword').value = '';
  $('saveProfilePassword').checked = false;
  editingProfileHasPassword = false;
  updateProfilePasswordForm();
  $('saveProfile').textContent = 'Save';
}

function openFolderForm(parentId = null, folder = null) {
  editingFolderId = folder?.id || null;
  $('folderName').value = folder?.name || '';
  $('folderParent').parentElement.classList.toggle('hidden', Boolean(folder));
  $('saveFolder').textContent = folder ? 'Save name' : 'Create folder';
  populateFolderSelect($('folderParent'), parentId);
  $('folderForm').classList.remove('hidden');
  closeProfileForm();
  $('folderName').focus();
}

function closeFolderForm() {
  editingFolderId = null;
  $('folderParent').parentElement.classList.remove('hidden');
  $('saveFolder').textContent = 'Create folder';
  $('folderForm').classList.add('hidden');
  $('folderName').value = '';
  populateFolderSelect($('folderParent'));
}

function deleteFolder(folder) {
  if (folders.some((item) => item.parentId === folder.id)) {
    showToast('Move or delete the subfolders before deleting this folder.');
    return;
  }
  if (profiles.some((item) => item.folderId === folder.id)) {
    showToast('Move or delete the profiles before deleting this folder.');
    return;
  }
  folders = folders.filter((item) => item.id !== folder.id);
  collapsedFolderIds.delete(folder.id);
  saveCollapsedFolders();
  if (selectedFolderId === folder.id) selectedFolderId = null;
  saveFolders();
  renderProfiles();
}

function promptForProfile(profile, submittedAddress, message) {
  return new Promise(resolve => {
    pendingProfileConnection = { profile, submittedAddress, resolve };
    openConnectionOptions();
    showToast(message);
  });
}

async function connectProfile(profile, submittedAddress = null) {
  $('protocol').value = profile.protocol || 'ssh';
  $('port').value = String(profile.port);
  updateProtocolUI();
  if (profile.protocol === 'telnet') return connect(profile, submittedAddress);
  if (profile.savedLoginId) {
    const login = savedLogins.find((item) => item.id === profile.savedLoginId);
    const password = login ? await window.shellx.getSavedLoginPassword(login.id).catch(() => null) : null;
    if (!login || !password) { showToast('Saved login is unavailable. Edit the profile and select another login.'); return; }
    $('username').value = login.username;
    $('password').value = password;
    $('authType').value = 'password';
    updateAuthForm();
    return connect(profile, submittedAddress);
  }
  $('username').value = profile.username;
  $('authType').value = profile.authType;
  updateAuthForm();
  if (profile.authType === 'password') {
    const savedPassword = await window.shellx.getProfilePassword(profile.id).catch(() => null);
    if (savedPassword) {
      $('password').value = savedPassword;
      return connect(profile, submittedAddress);
    }
    return promptForProfile(profile, submittedAddress, 'Enter the password and select Done to connect.');
  }
  if (profile.authType === 'key') {
    return promptForProfile(profile, submittedAddress, 'Choose the private key and select Done to connect.');
  }
  return connect(profile, submittedAddress);
}

function updateProfilePasswordForm() {
  const isTelnet = $('profileProtocol').value === 'telnet';
  const usesSavedLogin = Boolean($('profileSavedLogin').value);
  $('profileSavedLogin').options[0].textContent = isTelnet ? 'Enter login in terminal' : 'Use profile credentials';
  const isPassword = !isTelnet && !usesSavedLogin && $('profileAuthType').value === 'password';
  $('profileSavedLoginOption').classList.remove('hidden');
  $('profileAuthOption').classList.toggle('hidden', isTelnet);
  $('profileSshNote').classList.toggle('hidden', isTelnet);
  $('profileTelnetNote').classList.toggle('hidden', !isTelnet);
  $('profileAuthType').disabled = usesSavedLogin;
  $('profileUsernameOption').classList.toggle('hidden', isTelnet || usesSavedLogin);
  $('profilePasswordOption').classList.toggle('hidden', !isPassword);
  $('saveProfilePasswordOption').classList.toggle('hidden', !isPassword);
  if (!isPassword && !usesSavedLogin && !isTelnet) $('saveProfilePassword').checked = false;
}

function makeCommandDraggable(element, kind, id) {
  element.draggable = true;
  element.addEventListener('dragstart', (event) => { draggedCommandItem = { kind, id }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); $('commandRootDrop').hidden = false; });
  element.addEventListener('dragend', () => { draggedCommandItem = null; $('commandRootDrop').hidden = true; document.querySelectorAll('.drop-target, .drop-before, .drop-after').forEach((item) => item.classList.remove('drop-target', 'drop-before', 'drop-after')); });
}

function enableCommandDrop(element, targetKind, targetId) {
  const getOperation = (event) => {
    if (!draggedCommandItem || (draggedCommandItem.kind === targetKind && draggedCommandItem.id === targetId)) return null;
    if (targetKind === 'command') {
      if (draggedCommandItem.kind !== 'command' || $('commandSearch').value.trim()) return null;
      const source = commands.find((item) => item.id === draggedCommandItem.id);
      const target = commands.find((item) => item.id === targetId);
      if (!source || !target || (source.folderId || null) !== (target.folderId || null)) return null;
      const bounds = element.getBoundingClientRect();
      return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    }
    if (draggedCommandItem.kind === 'folder') {
      let id = targetId; const seen = new Set();
      while (id && !seen.has(id)) { if (id === draggedCommandItem.id) return null; seen.add(id); id = commandFolders.find((folder) => folder.id === id)?.parentId || null; }
      const source = commandFolders.find((folder) => folder.id === draggedCommandItem.id);
      const target = commandFolders.find((folder) => folder.id === targetId);
      if (source && target && ! $('commandSearch').value.trim() && (source.parentId || null) === (target.parentId || null)) {
        const bounds = element.getBoundingClientRect(); const position = (event.clientY - bounds.top) / bounds.height;
        if (position < 0.3) return 'before';
        if (position > 0.7) return 'after';
      }
    }
    return 'move';
  };
  element.addEventListener('dragover', (event) => { const op = getOperation(event); if (!op) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; element.classList.toggle('drop-before', op === 'before'); element.classList.toggle('drop-after', op === 'after'); element.classList.toggle('drop-target', op === 'move'); });
  element.addEventListener('dragleave', () => element.classList.remove('drop-before', 'drop-after', 'drop-target'));
  element.addEventListener('drop', (event) => {
    const op = getOperation(event); if (!op) return;
    event.preventDefault(); event.stopPropagation();
    if (op === 'move') {
      if (draggedCommandItem.kind === 'command') { commands = commands.map((item) => item.id === draggedCommandItem.id ? { ...item, folderId: targetId } : item); saveCommands(); }
      else { commandFolders = commandFolders.map((item) => item.id === draggedCommandItem.id ? { ...item, parentId: targetId } : item); saveCommandFolders(); }
      if (targetId) { collapsedCommandFolders.delete(targetId); saveCollapsedCommandFolders(); }
    } else {
      const items = draggedCommandItem.kind === 'command' ? commands : commandFolders;
      const index = items.findIndex((item) => item.id === draggedCommandItem.id);
      const [source] = items.splice(index, 1);
      const targetIndex = items.findIndex((item) => item.id === targetId);
      items.splice(targetIndex + (op === 'after' ? 1 : 0), 0, source);
      if (draggedCommandItem.kind === 'command') saveCommands(); else saveCommandFolders();
    }
    draggedCommandItem = null; $('commandRootDrop').hidden = true; renderCommandManager();
  });
}

function openCommandFolderForm(parentId = null, folder = null) {
  editingCommandFolderId = folder?.id || null;
  $('commandFolderName').value = folder?.name || '';
  $('commandFolderParentOption').classList.toggle('hidden', Boolean(folder));
  $('saveCommandFolder').textContent = folder ? 'Save name' : 'Create folder';
  populateCommandFolders($('commandFolderParent'), parentId);
  $('commandFolderForm').classList.remove('hidden');
  closeCommandForm();
  $('commandFolderName').focus();
}
function closeCommandFolderForm() {
  editingCommandFolderId = null; $('commandFolderForm').classList.add('hidden'); $('commandFolderName').value = ''; $('commandFolderParentOption').classList.remove('hidden');
}

function renderCommandManager() {
  const list = $('commandList');
  list.replaceChildren();
  const query = $('commandSearch').value.trim().toLocaleLowerCase();
  const matchingFolders = new Set();
  const includeParents = (id) => { const seen = new Set(); while (id && !seen.has(id)) { seen.add(id); matchingFolders.add(id); id = commandFolders.find((folder) => folder.id === id)?.parentId || null; } };
  if (query) {
    for (const folder of commandFolders) if (folder.name.toLocaleLowerCase().includes(query)) includeParents(folder.id);
    for (const command of commands) if (command.name.toLocaleLowerCase().includes(query)) includeParents(command.folderId);
  }
  const matches = (command) => !query || command.name.toLocaleLowerCase().includes(query);
  const appendCommand = (command, depth = 0) => {
    const row = document.createElement('div');
    row.className = 'command-item';
    row.style.marginLeft = `${depth * 14}px`;
    makeCommandDraggable(row, 'command', command.id);
    enableCommandDrop(row, 'command', command.id);
    const send = document.createElement('button');
    send.className = 'command-send';
    send.type = 'button';
    const name = document.createElement('span');
    name.className = 'command-name';
    name.textContent = command.name;
    send.append(name);
    send.addEventListener('click', () => {
      const session = activeSession();
      if (sendToAll && session?.protocol !== 'local') {
        sendToSelectedSessions(`${command.command}\r`);
      } else {
        if (!session || session.status !== 'connected' || session.authPrompt) { showToast('Connect to a device before sending a command.'); return; }
        window.shellx.write(session.id, `${command.command}\r`);
      }
      session?.terminal.focus();
    });
    const actions = document.createElement('div');
    actions.className = 'command-actions';
    const edit = document.createElement('button');
    edit.className = 'command-action';
    edit.type = 'button';
    edit.textContent = 'Edit';
    edit.addEventListener('click', () => openCommandForm(command));
    const duplicate = document.createElement('button');
    duplicate.className = 'command-action';
    duplicate.type = 'button';
    duplicate.textContent = '⧉';
    duplicate.title = `Duplicate ${command.name}`;
    duplicate.setAttribute('aria-label', duplicate.title);
    duplicate.addEventListener('click', () => { commands.push({ ...command, id: crypto.randomUUID(), name: `${command.name.slice(0, 57)} (copy)` }); saveCommands(); renderCommandManager(); });
    const remove = document.createElement('button');
    remove.className = 'command-action delete';
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Delete ${command.name}`);
    remove.addEventListener('click', () => {
      commands = commands.filter((item) => item.id !== command.id);
      saveCommands();
      renderCommandManager();
    });
    actions.append(edit, duplicate, remove);
    row.append(send, actions);
    attachManagerMenu(row, [['Run', send], ['Edit', edit], ['Duplicate', duplicate], ['Delete', remove]]);
    list.append(row);
  };
  for (const command of commands.filter((item) => !commandFolders.some((folder) => folder.id === item.folderId) && matches(item))) appendCommand(command);
  const appendFolder = (folder, depth = 0, path = new Set()) => {
    if (path.has(folder.id) || (query && !matchingFolders.has(folder.id))) return;
    const nextPath = new Set([...path, folder.id]);
    const row = document.createElement('div');
    row.className = 'folder-item';
    row.style.marginLeft = `${depth * 14}px`;
    makeCommandDraggable(row, 'folder', folder.id);
    enableCommandDrop(row, 'folder', folder.id);
    const label = document.createElement('button');
    label.type = 'button'; label.className = 'folder-label'; label.textContent = folder.name;
    const collapsed = !query && collapsedCommandFolders.has(folder.id);
    label.setAttribute('aria-expanded', String(!collapsed));
    label.title = collapsed ? `Expand ${folder.name}` : `Collapse ${folder.name}`;
    label.addEventListener('click', () => { if (collapsedCommandFolders.has(folder.id)) collapsedCommandFolders.delete(folder.id); else collapsedCommandFolders.add(folder.id); saveCollapsedCommandFolders(); renderCommandManager(); });
    const actions = document.createElement('div'); actions.className = 'folder-actions';
    const add = document.createElement('button'); add.type = 'button'; add.className = 'folder-action'; add.textContent = '+'; add.title = 'New subfolder'; add.setAttribute('aria-label', `New subfolder in ${folder.name}`); add.addEventListener('click', () => openCommandFolderForm(folder.id));
    const rename = document.createElement('button'); rename.type = 'button'; rename.className = 'folder-action'; rename.textContent = '✎'; rename.title = `Rename ${folder.name}`; rename.setAttribute('aria-label', rename.title); rename.addEventListener('click', () => openCommandFolderForm(folder.parentId, folder));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'folder-action delete'; remove.textContent = '×'; remove.title = `Delete ${folder.name}`; remove.setAttribute('aria-label', remove.title); remove.addEventListener('click', () => {
      if (commandFolders.some((item) => item.parentId === folder.id) || commands.some((item) => item.folderId === folder.id)) { showToast('Move or delete the contents before deleting this folder.'); return; }
      commandFolders = commandFolders.filter((item) => item.id !== folder.id); collapsedCommandFolders.delete(folder.id); saveCommandFolders(); saveCollapsedCommandFolders(); renderCommandManager();
    });
    actions.append(add, rename, remove); row.append(label, actions); list.append(row);
    if (collapsed) return;
    for (const command of commands.filter((item) => item.folderId === folder.id && matches(item))) appendCommand(command, depth + 1);
    for (const child of commandFolders.filter((item) => item.parentId === folder.id)) appendFolder(child, depth + 1, nextPath);
  };
  for (const folder of commandFolders.filter((item) => !commandFolders.some((candidate) => candidate.id === item.parentId))) appendFolder(folder);
  $('commandEmpty').textContent = query ? 'No matching commands or folders.' : 'No saved commands or folders yet.';
  $('commandEmpty').classList.toggle('hidden', list.childElementCount > 0);
}

function openCommandForm(command = null) {
  closeCommandFolderForm();
  editingCommandId = command?.id || null;
  $('commandName').value = command?.name || '';
  $('commandText').value = command?.command || '';
  populateCommandFolders($('commandFolder'), command?.folderId || null);
  $('saveCommand').textContent = command ? 'Save changes' : 'Save';
  $('commandDialogTitle').textContent = command ? 'Edit command' : 'New command';
  $('commandDialog').classList.remove('hidden');
  $('commandName').focus();
}

function closeCommandForm() {
  editingCommandId = null;
  $('commandDialog').classList.add('hidden');
  $('commandName').value = '';
  $('commandText').value = '';
  $('saveCommand').textContent = 'Save';
}

function activeSession() { return sessions.get(activeSessionId); }

function closeFind(restoreFocus = true) {
  const session = findSession;
  findSession = null;
  session?.search.clearDecorations();
  $('terminalFind').classList.add('hidden');
  if (restoreFocus) session?.terminal.focus();
  scheduleActiveTerminalFit();
}

function findMatch(backwards = false, incremental = false) {
  if (!findSession) return;
  const term = $('findTerm').value;
  if (!term) {
    findSession.search.clearDecorations();
    $('findCount').textContent = '';
    return;
  }
  const options = { incremental, decorations: {
    matchBackground: '#67582f', matchOverviewRuler: '#e8c568',
    activeMatchBackground: '#855419', activeMatchColorOverviewRuler: '#ffa638'
  } };
  const found = backwards ? findSession.search.findPrevious(term, options) : findSession.search.findNext(term, options);
  if (!found) $('findCount').textContent = '0 matches';
}

document.addEventListener('keydown', event => {
  if (!shortcutMatches(event, preferences.findKey) || !activeSession() || document.querySelector('dialog[open]') || event.target.closest?.('input,textarea,select') && !event.target.matches('.xterm-helper-textarea')) return;
  if (document.querySelector('[role="dialog"]:not(.hidden)')?.getClientRects().length) return;
  event.preventDefault();
  event.stopPropagation();
  findSession = activeSession();
  $('terminalFind').classList.remove('hidden');
  $('findTerm').focus();
  $('findTerm').select();
  findMatch(false, true);
  scheduleActiveTerminalFit();
}, true);
$('findTerm').addEventListener('input', () => findMatch(false, true));
$('terminalFind').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
  if (event.key === 'Enter' && event.target === $('findTerm')) { event.preventDefault(); findMatch(event.shiftKey); }
});
$('findClose').onclick = () => closeFind();
$('findNext').onclick = () => findMatch();
$('findPrevious').onclick = () => findMatch(true);

function visibleSessions() {
  const active = activeSession();
  if (!active) return [];
  if (splitSessionCount === 1) return [active];
  // Fill vacancies in place so closing one session preserves the other positions.
  const remaining = [...sessions.keys()].filter(id => !paneSlots.includes(id));
  paneSlots = Array.from({ length: splitSessionCount }, (_, index) =>
    sessions.has(paneSlots[index]) ? paneSlots[index] : remaining.shift());
  if (!paneSlots.includes(active.id)) return [active];
  return paneSlots.filter(Boolean).map(id => sessions.get(id));
}

function renderTerminalLayout() {
  const visible = visibleSessions();
  const terminalArea = $('terminals');
  const visibleIds = new Set(visible.map((session) => session.id));
  for (const [id, session] of sessions) {
    session.pane.classList.toggle('active', visibleIds.has(id));
    session.pane.style.order = String(paneSlots.indexOf(id));
  }
  terminalArea.querySelectorAll('.empty-slot').forEach(element => element.remove());
  const split = splitSessionCount > 1 && paneSlots.includes(activeSessionId);
  terminalArea.classList.toggle('split-view', split);
  terminalArea.classList.toggle('stacked', stackedSplit);
  for (let count = 2; count <= 8; count++) terminalArea.classList.toggle('split-count-' + count, split && count === splitSessionCount);
  for (const session of sessions.values()) session.pane.querySelector('.pane-footer')?.remove();
  terminalArea.classList.toggle('broadcasting', sendToAll);
  if (!split && (!sendToAll || !activeSessionId)) return;
  const slots = split ? paneSlots : [activeSessionId];
  slots.forEach((current, index) => {
    let pane = sessions.get(current)?.pane;
    if (!pane) {
      pane = document.createElement('div');
      pane.className = 'terminal-pane active empty-slot';
      pane.style.order = index;
      terminalArea.append(pane);
    }
    const footer = document.createElement('div');
    footer.className = 'pane-footer';
    const entries = [...sessions.values()];
    const name = session => (entries.indexOf(session) + 1) + ' · ' + session.host;
    pane.append(footer);
    for (const type of ['mousedown', 'mouseup', 'contextmenu']) footer.addEventListener(type, event => event.stopPropagation());
    const session = sessions.get(current);
    if (sendToAll && session && session.protocol !== 'local') {
      const target = document.createElement('input');
      target.type = 'checkbox';
      target.className = 'send-target-checkbox';
      target.dataset.sessionId = current;
      target.checked = sendTargetIds.has(current);
      target.disabled = session.status !== 'connected' || Boolean(session.authPrompt);
      target.title = 'Include ' + name(session) + ' in Send to All';
      target.setAttribute('aria-label', target.title);
      target.onchange = () => {
        if (target.checked) sendTargetIds.add(current);
        else sendTargetIds.delete(current);
        updateSendToAllButton();
      };
      const label = document.createElement('label');
      label.className = 'send-target-label';
      label.append(target, 'Include in Send to All');
      footer.append(label);
    }
    if (!split) {
      const caption = document.createElement('span');
      caption.textContent = name(session);
      footer.append(caption);
      return;
    }
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = current ? name(sessions.get(current)) + ' ▾' : 'Choose session ▾';
    trigger.setAttribute('aria-label', 'Choose session for pane ' + (index + 1));
    trigger.setAttribute('aria-expanded', 'false');
    footer.append(trigger);
    trigger.onclick = () => {
      const wasOpen = footer.querySelector('.pane-options');
      closePaneOptions();
      if (wasOpen) return;
      const menu = document.createElement('div');
      menu.className = 'pane-options';
      for (const session of entries) {
        const option = document.createElement('button');
        option.textContent = (session.id === current ? '✓ ' : '') + name(session);
        option.onclick = () => {
          const previous = paneSlots.indexOf(session.id);
          if (previous >= 0) paneSlots[previous] = current;
          paneSlots[index] = session.id;
          selectSession(session.id);
        };
        menu.append(option);
      }
      trigger.setAttribute('aria-expanded', 'true');
      footer.append(menu);
      menu.querySelector('button')?.focus();
    };
  });
}

function closePaneOptions() {
  for (const menu of document.querySelectorAll('.pane-options')) {
    menu.previousElementSibling.setAttribute('aria-expanded', 'false');
    menu.remove();
  }
}
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.pane-footer')) closePaneOptions();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.target.closest('.pane-options')) {
    event.target.closest('.pane-footer').querySelector('button').focus();
    closePaneOptions();
  }
});

function fitVisibleTerminals() {
  const visible = visibleSessions();
  for (const session of visible) {
    session.fit.fit();
    if (session.status === 'connected') window.shellx.resize(session.id, session.terminal.cols, session.terminal.rows);
  }
  const active = activeSession();
  if (active) $('dimensions').textContent = `${active.terminal.cols} × ${active.terminal.rows}`;
}

function scheduleActiveTerminalFit() {
  if (terminalFitFrame !== null) return;
  terminalFitFrame = requestAnimationFrame(() => {
    terminalFitFrame = null;
    fitVisibleTerminals();
  });
}

function updateSplitViewButton() {
  const button = $('splitView');
  const label = `Layout: ${splitSessionCount === 1 ? '1 session' : `${splitSessionCount} sessions`}`;
  button.classList.toggle('active', splitSessionCount > 1);
  button.title = label;
  button.setAttribute('aria-label', label);
  document.querySelectorAll('[data-split-count]').forEach((item) => item.classList.toggle('active', Number(item.dataset.splitCount) === splitSessionCount && Boolean(item.dataset.stacked) === stackedSplit));
}

function setSplitSessionCount(count) {
  const previous = splitSessionCount;
  splitSessionCount = Math.max(1, Math.min(8, Number(count) || 1));
  paneSlots = paneSlots.slice(0, splitSessionCount);
  if (activeSessionId && (previous === 1 || !paneSlots.includes(activeSessionId))) paneSlots[0] = activeSessionId;
  $('splitMenu').classList.add('hidden');
  $('splitView').setAttribute('aria-expanded', 'false');
  updateSplitViewButton();
  renderTerminalLayout();
  scheduleActiveTerminalFit();
}

function updateSendToAllButton() {
  const button = $('sendToAll');
  const targets = selectedConnectedSessions();
  const targetIds = new Set(targets.map(session => session.id));
  for (const session of sessions.values()) {
    const marked = sendToAll && targetIds.has(session.id);
    session.tab.classList.toggle('send-target-tab', marked);
    session.tab.querySelector('.tab-send-target').hidden = !marked;
  }
  for (const target of document.querySelectorAll('.send-target-checkbox')) {
    const session = sessions.get(target.dataset.sessionId);
    target.disabled = session?.status !== 'connected' || Boolean(session.authPrompt);
    target.checked = sendTargetIds.has(target.dataset.sessionId);
  }
  const count = targets.length;
  const label = sendToAll ? `Send to All: On · ${count} selected` : 'Send to All: Off';
  button.classList.toggle('active', sendToAll);
  button.setAttribute('aria-pressed', String(sendToAll));
  button.setAttribute('aria-label', label);
  button.title = label;
  $('sendToAllLabel').textContent = sendToAll ? 'Send to All: On' : 'Send to All';
  $('sendToAllTargets').hidden = !sendToAll;
  $('sendToAllTargets').setAttribute('aria-label', `Send to All targets (${count})`);
  $('sendToAllCount').textContent = String(count);
  $('sendToAllTargetLabel').textContent = count === 1 ? 'target' : 'targets';
  $('broadcastStatus').textContent = label;
  $('broadcastStatus').classList.toggle('hidden', !sendToAll);
  if (!$('sendTargetPanel').hidden) renderSendTargets(count);
  updateTabScrollButtons();
}

function canReceiveSendToAll(session) {
  return session.protocol !== 'local' && session.status === 'connected' && !session.authPrompt;
}

function selectedConnectedSessions() {
  return [...sessions.values()].filter(session => canReceiveSendToAll(session) && sendTargetIds.has(session.id));
}

function renderSendTargets(count) {
  const list = $('sendTargetList');
  const rows = new Map([...list.children].map(row => [row.dataset.sessionId, row]));
  for (const session of sessions.values()) {
    let row = rows.get(session.id);
    if (!row) {
      row = document.createElement('label');
      row.dataset.sessionId = session.id;
      row.innerHTML = '<input type="checkbox"><span class="send-target-name"></span><span class="send-target-status"></span>';
      row.querySelector('input').addEventListener('change', event => {
        if (event.target.checked) sendTargetIds.add(session.id);
        else sendTargetIds.delete(session.id);
        updateSendToAllButton();
      });
      list.append(row);
    }
    rows.delete(session.id);
    const available = canReceiveSendToAll(session);
    const checkbox = row.querySelector('input');
    checkbox.checked = sendTargetIds.has(session.id);
    checkbox.disabled = !available;
    row.querySelector('.send-target-name').textContent = session.profileName || session.host;
    row.querySelector('.send-target-status').textContent = session.protocol === 'local' ? 'Local terminal'
      : session.authPrompt || session.status === 'authenticating' ? 'Signing in'
      : session.status === 'connecting' ? 'Connecting'
      : available ? '' : 'Disconnected';
  }
  for (const row of rows.values()) row.remove();
  const summary = count ? `Input goes to ${count} session${count === 1 ? '' : 's'}` : 'No connected targets';
  if ($('sendTargetSummary').textContent !== summary) $('sendTargetSummary').textContent = summary;
}

function showSendTargetPanel(open) {
  $('sendTargetPanel').hidden = !open;
  $('sendToAllTargets').setAttribute('aria-expanded', String(open));
  if (open) renderSendTargets(selectedConnectedSessions().length);
}

function sendToSelectedSessions(data) {
  const targets = selectedConnectedSessions();
  if (!targets.length) { showToast('No connected sessions selected for Send to All.'); return; }
  for (const target of targets) window.shellx.write(target.id, data);
}

function updateLoggingButton(active) {
  const logging = $('logging');
  const label = active ? 'Stop logging' : 'Start logging';
  logging.classList.toggle('recording', active);
  logging.setAttribute('aria-label', label);
  logging.title = label;
  logging.querySelector('.toolbar-label').textContent = label;
  $('recordingStatus').classList.toggle('hidden', !active);
}

function updateCloseAllButton() {
  $('closeAllSessions').disabled = sessions.size === 0;
}

function setLoggingState(session, active, filePath = null) {
  session.logging = active;
  session.logPath = filePath || session.logPath;
  if (session.id === activeSessionId) {
    $('logging').disabled = session.status !== 'connected';
    updateLoggingButton(active);
  }
}

const tabStrip = $('tabStrip');
const tabList = $('tabList');
const scrollTabsLeft = $('scrollTabsLeft');
const scrollTabsRight = $('scrollTabsRight');

function updateTabScrollButtons() {
  const overflows = tabList.scrollWidth > tabStrip.clientWidth;
  scrollTabsLeft.hidden = scrollTabsRight.hidden = !overflows;
  scrollTabsLeft.disabled = tabList.scrollLeft <= 1;
  scrollTabsRight.disabled = tabList.scrollLeft + tabList.clientWidth >= tabList.scrollWidth - 1;
}

for (const [button, direction] of [[scrollTabsLeft, -1], [scrollTabsRight, 1]]) {
  button.addEventListener('click', () => {
    tabList.scrollBy({
      left: direction * Math.floor(tabList.clientWidth * 0.9),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
    updateTabScrollButtons();
  });
}
tabStrip.addEventListener('wheel', (event) => {
  if (event.ctrlKey || scrollTabsLeft.hidden) return;
  const mode = event.deltaMode;
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (!delta) return;
  const scale = mode === WheelEvent.DOM_DELTA_LINE ? tabList.offsetHeight
    : mode === WheelEvent.DOM_DELTA_PAGE ? tabList.clientWidth : 1;
  event.preventDefault();
  tabList.scrollLeft += delta * scale;
  updateTabScrollButtons();
}, { passive: false });
tabList.addEventListener('scroll', updateTabScrollButtons, { passive: true });
const tabStripObserver = new ResizeObserver(updateTabScrollButtons);
tabStripObserver.observe(tabStrip);

function selectSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return;
  if (findSession && findSession !== session) closeFind(false);
  activeSessionId = sessionId;
  for (const [id, item] of sessions) {
    item.tab.classList.toggle('active', id === sessionId);
  }
  updateTabScrollButtons();
  session.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  updateTabScrollButtons();
  renderTerminalLayout();
  $('welcome').classList.add('hidden');
  $('logging').disabled = session.status !== 'connected';
  updateLoggingButton(session.logging);
  $('dimensions').textContent = `${session.terminal.cols} × ${session.terminal.rows}`;
  if (session.status === 'connected') setConnectedStatus(session);
  else setStatus(session.statusText || 'Connecting…', session.status === 'error' ? 'error' : 'connecting');
  renderSessionManager();
  scheduleActiveTerminalFit();
  requestAnimationFrame(() => {
    if (session.pane.querySelector('.ssh-auth input')) session.pane.querySelector('.ssh-auth input').focus();
    else session.terminal.focus();
  });
}

function setConnectedStatus(session) {
  const protocol = session.protocol === 'local' ? 'PowerShell' : session.protocol.toUpperCase();
  const host = session.protocol === 'local' ? '' : ` · ${session.username ? `${session.username}@` : ''}${session.host}${session.port ? ':' + session.port : ''}`;
  setStatus(`Connected · ${protocol}${host}`, 'connected');
}

function removeSession(sessionId, disconnect = true) {
  const session = sessions.get(sessionId);
  if (!session) return;
  if (findSession === session) closeFind(false);
  session.reconnectCancelled = true;
  clearTimeout(session.reconnectTimer);
  if (disconnect) window.shellx.disconnect(sessionId);
  session.ciscoHighlighter.dispose();
  session.terminal.dispose();
  closeHostTrust(session.id);
  tabStripObserver.unobserve(session.tab);
  session.tab.remove();
  updateTabScrollButtons();
  session.pane.remove();
  sessions.delete(sessionId);
  sendTargetIds.delete(sessionId);
  renderSessionManager();
  updateCloseAllButton();
  if (activeSessionId === sessionId) {
    activeSessionId = null;
    const next = paneSlots.find(id => sessions.has(id)) || sessions.keys().next().value;
    if (next) selectSession(next);
    else {
      renderTerminalLayout();
      $('welcome').classList.remove('hidden');
      $('logging').disabled = true;
      updateLoggingButton(false);
      setStatus('Ready');
      $('dimensions').textContent = '— × —';
    }
  } else { renderTerminalLayout(); scheduleActiveTerminalFit(); }
}

function createSessionTab({ id, host, port, username, protocol, profileName }) {
  const tab = document.createElement('button');
  tab.className = 'tab';
  tab.draggable = true;
  tab.addEventListener('dragstart', event => {
    event.dataTransfer.setData('application/x-shellx-tab', id);
    event.dataTransfer.effectAllowed = 'move';
    tab.classList.add('tab-dragging');
  });
  const dropSide = event => event.clientX < tab.getBoundingClientRect().left + tab.offsetWidth / 2 ? 'before' : 'after';
  tab.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('application/x-shellx-tab')) return;
    event.preventDefault();
    tab.dataset.dropSide = dropSide(event);
  });
  tab.addEventListener('dragleave', () => delete tab.dataset.dropSide);
  tab.addEventListener('drop', event => {
    const source = sessions.get(event.dataTransfer.getData('application/x-shellx-tab'))?.tab;
    if (!source) return;
    event.preventDefault();
    if (source !== tab) tab[dropSide(event)](source);
    delete tab.dataset.dropSide;
  });
  tab.addEventListener('dragend', () => {
    tab.classList.remove('tab-dragging');
    for (const target of $('tabList').children) delete target.dataset.dropSide;
  });
  tab.type = 'button';
  tab.addEventListener('mousedown', event => { if (event.button === 2) event.preventDefault(); });
  attachManagerMenu(tab, () => {
    const session = sessions.get(id);
    return [
      ['Restart session', () => reconnectSession(id, true), !session.reconnecting && ['connected','error','closed'].includes(session.status)],
      ['Duplicate session', () => duplicateSession(session)],
      ['Save as profile…', () => openProfileForm(null, session), !['serial','local'].includes(session.protocol)],
      ['Save terminal output…', () => exportTerminal(session)],
      ['Close session', () => removeSession(id)]
    ];
  });
  tab.innerHTML = `<span class="tab-send-target" title="Send to All target" hidden><span class="sr-only">Send to All target: </span><svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.2 4.8a4.5 4.5 0 0 0 0 6.4m5.6-6.4a4.5 4.5 0 0 1 0 6.4M3.3 2.9a7.1 7.1 0 0 0 0 10.2m9.4-10.2a7.1 7.1 0 0 1 0 10.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/></svg></span><span class="tab-label"></span><span class="tab-reconnect hidden" role="button" tabindex="0" title="Reconnect session" aria-label="Reconnect session">↻</span><span class="tab-close" aria-label="Close session">×</span>`;
  tab.querySelector('.tab-label').textContent = profileName || host;
  tab.title = profileName ? profileName + ' · ' + host : host;
  tab.addEventListener('click', (event) => {
    if (event.target.closest('.tab-reconnect')) { void reconnectSession(id); return; }
    if (event.target.closest('.tab-close')) { removeSession(id); return; }
    selectSession(id);
  });
  tab.addEventListener('keydown', (event) => {
    if (!shortcutMatches(event, preferences.restartKey) || event.repeat || event.target !== tab) return;
    const current = sessions.get(id);
    if (!current || !['error', 'closed'].includes(current.status) || current.reconnecting) return;
    event.preventDefault();
    void reconnectSession(id);
  });
  tab.querySelector('.tab-reconnect').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); void reconnectSession(id); }
  });
  tabList.append(tab);
  tabStripObserver.observe(tab);

  const pane = document.createElement('div');
  pane.className = 'terminal-pane';
  $('terminals').append(pane);

  const terminal = new Terminal({
    allowProposedApi: true,
    convertEol: false,
    ...terminalOptions(preferences)
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const search = new SearchAddon();
  terminal.loadAddon(search);
  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    if (findSession?.id === id) $('findCount').textContent = resultIndex < 0 ? String(resultCount) : (resultIndex + 1) + ' / ' + resultCount;
  });
  const screen = document.createElement('div');
  screen.className = 'pane-screen';
  pane.append(screen);
  terminal.open(screen);
  const ciscoHighlighter = createCiscoHighlighter(terminal, ciscoHighlightingEnabled, preferences);
  function copySelection() {
    const text = terminal.getSelection();
    if (text) window.shellx.writeClipboardText(text).catch(error => showToast(`Could not copy selection: ${error.message}`));
  }
  async function pasteClipboard() {
    const current = sessions.get(id);
    if (!current || (current.status !== 'connected' && !current.authPrompt)) return;
    try {
      const text = await window.shellx.readClipboardText();
      if (text && sessions.get(id) === current) terminal.paste(text);
    } catch (error) { showToast(`Could not paste from the clipboard: ${error.message}`); }
  }
  terminal.attachCustomKeyEventHandler((event) => {
    if (shortcutMatches(event, preferences.copyKey) || shortcutMatches(event, preferences.pasteKey)) {
      event.preventDefault();
      if (event.type === 'keydown' && !event.repeat) {
        if (shortcutMatches(event, preferences.copyKey)) copySelection();
        else void pasteClipboard();
      }
      return false;
    }
    const current = sessions.get(id);
    if (event.type === 'keydown' && event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey && current && (current.status === 'connected' || current.authPrompt)) {
      current.terminal.scrollToBottom();
      if (sendToAll && current.status === 'connected' && !current.authPrompt) {
        for (const target of selectedConnectedSessions()) {
          if (target.id !== current.id) target.terminal.scrollToBottom();
        }
      }
    }
    if (event.type === 'keydown' && !event.repeat && shortcutMatches(event, preferences.restartKey) && current && ['error', 'closed'].includes(current.status) && !current.reconnecting && !current.authPrompt) {
      event.preventDefault();
      void reconnectSession(id);
      return false;
    }
    return true;
  });
  pane.addEventListener('mousedown', () => {
    if (activeSessionId !== id) selectSession(id);
  });
  pane.addEventListener('mouseup', (event) => {
    if (event.button === 0 && preferences.autoCopy) queueMicrotask(copySelection);
  });
  pane.addEventListener('contextmenu', async (event) => {
    if (event.target.closest('.ssh-auth')) return;
    event.preventDefault();
    if (preferences.rightPaste) await pasteClipboard();
  });
  terminal.onData((data) => {
    const current = sessions.get(id);
    if (current?.authPrompt) handleAuthInput(current, data);
    else if (current?.status === 'connected') {
      if (sendToAll && current.protocol !== 'local') {
        sendToSelectedSessions(data);
      } else window.shellx.write(id, data);
    }
  });

  const session = { id, host, port, username, protocol, profileName, tab, pane, terminal, fit, ciscoHighlighter, status: 'connecting', statusText: `Connecting to ${host}…`, logging: false, logPath: null };
  sessions.set(id, session);
  session.search = search;
  renderSessionManager();
  updateCloseAllButton();
  selectSession(id);
  terminal.writeln(`\x1b[90mConnecting to ${host}:${port}…\x1b[0m`);
  return session;
}

function handleAuthInput(session, data) {
  const challenge = session.authPrompt;
  if (!challenge) return;
  for (const character of data) {
    if (character === '\r' || character === '\n') {
      challenge.responses.push(challenge.buffer);
      challenge.buffer = '';
      session.terminal.write('\r\n');
      challenge.index += 1;
      if (challenge.index >= challenge.prompts.length) {
        session.authPrompt = null;
        window.shellx.respondAuth(session.id, challenge.id, challenge.responses);
        return;
      }
      const prompt = challenge.prompts[challenge.index];
      challenge.echo = prompt.echo;
      session.terminal.write(prompt.prompt);
    } else if (character === '\x03') {
      session.terminal.write('^C\r\n');
      const responses = [...challenge.responses, challenge.buffer];
      while (responses.length < challenge.prompts.length) responses.push('');
      session.authPrompt = null;
      window.shellx.respondAuth(session.id, challenge.id, responses);
      return;
    } else if (character === '\x7f' || character === '\b') {
      if (challenge.buffer.length) {
        challenge.buffer = challenge.buffer.slice(0, -1);
        if (challenge.echo) session.terminal.write('\b \b');
      }
    } else if (character >= ' ' && character !== '\x7f' && challenge.buffer.length < 4096) {
      challenge.buffer += character;
      if (challenge.echo) session.terminal.write(character);
    }
  }
}

async function connect(profile = null, submittedAddress = null) {
  if (connectionInProgress) return;
  if ($('protocol').value === 'serial') return connectDevice('serial');
  const protocol = $('protocol').value === 'telnet' ? 'telnet' : 'ssh';
  const host = profile ? profile.host : $('host').value.trim();
  const loginId = (profile ? profile.savedLoginId : selectedSavedLoginId) || null;
  let telnetLogin = null;
  if (protocol === 'telnet' && loginId) {
    const login = savedLogins.find((item) => item.id === loginId);
    const password = login ? await window.shellx.getSavedLoginPassword(login.id).catch(() => null) : null;
    if (!login || !password) { showToast('Saved login is unavailable. Edit it or choose No saved login.'); return; }
    if (/[\r\n]/.test(login.username + password)) { showToast('Telnet login details must not contain line breaks.'); return; }
    telnetLogin = { username: login.username, password };
  }
  if (protocol === 'ssh' && !profile && selectedSavedLoginId) {
    const login = savedLogins.find((item) => item.id === selectedSavedLoginId);
    const password = login ? await window.shellx.getSavedLoginPassword(login.id).catch(() => null) : null;
    if (!login || !password) {
      showToast('The selected saved login has no available password. Edit it in Settings or choose No saved login.');
      return;
    }
    $('username').value = login.username;
    $('password').value = password;
    $('authType').value = 'password';
    updateAuthForm();
  }
  const port = Number($('port').value || (protocol === 'telnet' ? 23 : 22));
  const username = protocol === 'ssh' ? $('username').value.trim() : telnetLogin?.username || '';
  const authType = protocol === 'ssh' ? $('authType').value : 'interactive';
  if (!host) { $('host').focus(); showToast('Enter an IP address or DNS name.'); return; }
  if (authType === 'password' && !$('password').value) { $('password').focus(); showToast('Enter your SSH password.'); return; }
  if (authType === 'key' && !selectedKey) { showToast('Choose an SSH private key first.'); return; }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { $('port').focus(); showToast('Enter a valid port from 1 to 65535.'); return; }

  connectionInProgress = true;
  const id = crypto.randomUUID();
  const session = createSessionTab({ id, host, port, username, protocol, profileName: profile?.name });
  if (profile ? submittedAddress === $('host').value : $('host').value.trim() === host) $('host').value = '';
  session.profileId = profile?.id;
  session.savedLoginId = loginId;
  session.connectionRequest = {
    sessionId: id, host, port, username, authType,
    password: protocol === 'telnet' ? telnetLogin?.password : authType === 'password' ? $('password').value : undefined,
    keyId: authType === 'key' ? selectedKey.id : undefined,
    passphrase: authType === 'key' ? $('passphrase').value : undefined
  };
  try {
    session.fit.fit();
    await connectSessionTransport(session, {
      ...session.connectionRequest,
      cols: session.terminal.cols, rows: session.terminal.rows
    });
    $('password').value = '';
    $('passphrase').value = '';
    $('username').value = '';
    $('authType').value = 'interactive';
    updateAuthForm();
  } catch (error) {
    session.status = 'error';
    session.statusText = error.message;
    session.tab.classList.add('error');
    renderSessionManager();
    session.terminal.writeln(`\r\n\x1b[31mConnection failed: ${error.message}\x1b[0m`);
    showRestartHint(session);
    if (activeSessionId === id) setStatus(`Connection failed · ${error.message}`, 'error');
  } finally {
    connectionInProgress = false;
  }
}

async function refreshSerialPorts() {
  const select = $('serialPort');
  const previous = select.value;
  try {
    const ports = await window.shellx.listSerial();
    select.replaceChildren(new Option(ports.length ? 'Select COM port' : 'No COM ports found', ''),
      ...ports.map(port => new Option(port.path, port.path)));
    if (ports.some(port => port.path === previous)) select.value = previous;
  } catch (error) {
    select.replaceChildren(new Option('COM ports unavailable', ''));
    showToast(error.message);
  }
}

async function connectDevice(protocol) {
  const local = protocol === 'local';
  const host = local ? 'Local terminal' : $('serialPort').value;
  const baudRate = Number($('serialBaud').value);
  if (!host) { showToast('Choose a COM port.'); return; }
  if (!local && (!Number.isInteger(baudRate) || baudRate < 1 || baudRate > 4000000)) {
    showToast('Enter a valid baud rate in Connection options.');
    return;
  }
  connectionInProgress = true;
  const id = crypto.randomUUID();
  const session = createSessionTab({ id, host, port: local ? null : baudRate, username: '', protocol });
  session.connectionRequest = local ? {sessionId:id, host, cols:session.terminal.cols, rows:session.terminal.rows} : { sessionId: id, host, serial: {
    baudRate, dataBits: Number($('serialBits').value), stopBits: Number($('serialStop').value),
    parity: $('serialParity').value, flow: $('serialFlow').value
  } };
  try {
    await connectSessionTransport(session, session.connectionRequest);
  } catch (error) {
    if (!sessions.has(id)) return;
    session.status = 'error';
    session.statusText = error.message;
    session.tab.classList.add('error');
    session.terminal.writeln(error.message);
    showRestartHint(session);
    renderSessionManager();
    if (activeSessionId === id) setStatus(error.message, 'error');
  } finally {
    connectionInProgress = false;
  }
}

function connectSessionTransport(session, request) {
  const profile = profiles.find(item => item.id === session.profileId);
  const automatic = profile?.logMode === 'always' || (profile?.logMode !== 'never' && $('autoLogEnabled').checked);
  if (automatic) request = { ...request, autoLog: {
    name: profile?.name || session.host,
    folder: profile?.logFolder || $('defaultLogFolder').value || null
  } };
  if (session.protocol === 'local') return window.shellx.connectLocal(request);
  if (session.protocol === 'serial') return window.shellx.connectSerial(request);
  return session.protocol === 'telnet' ? window.shellx.connectTelnet(request) : window.shellx.connect(request);
}

$('autoReconnectEnabled').checked = localStorage.getItem('shellx.autoReconnectEnabled') === 'true';
$('autoReconnectEnabled').onchange = event => localStorage.setItem('shellx.autoReconnectEnabled', String(event.target.checked));

function automaticReconnectEnabled(session) {
  const mode = profiles.find(item => item.id === session.profileId)?.reconnectMode;
  if (mode === 'always') return true;
  if (mode === 'never') return false;
  return $('autoReconnectEnabled').checked;
}

function scheduleReconnect(session, attempt = 1) {
  if (session.reconnectCancelled || !sessions.has(session.id)) return;
  if (attempt > 3 || !automaticReconnectEnabled(session)) {
    session.reconnecting = false;
    session.status = 'error';
    session.statusText = attempt > 3 ? 'Reconnect failed after 3 attempts.' : 'Automatic reconnect is off.';
    session.terminal.writeln('\r\n' + session.statusText);
    showRestartHint(session);
    renderSessionManager();
    if (activeSessionId === session.id) setStatus(session.statusText, 'error');
    return;
  }
  session.reconnecting = true;
  session.status = 'connecting';
  const delay = [2000, 5000, 10000][attempt - 1];
  session.statusText = `Reconnecting (${attempt}/3) in ${delay / 1000}s…`;
  session.terminal.writeln(`\r\n\x1b[33m${session.statusText}\x1b[0m`);
  renderSessionManager();
  if (activeSessionId === session.id) { $('logging').disabled = true; updateLoggingButton(false); setStatus(session.statusText, 'connecting'); }
  session.reconnectTimer = setTimeout(async () => {
    if (!automaticReconnectEnabled(session)) return scheduleReconnect(session, attempt);
    if (session.reconnectCancelled || !sessions.has(session.id)) return;
    try {
      await connectSessionTransport(session, { ...session.connectionRequest, cols: session.terminal.cols, rows: session.terminal.rows });
      if (session.reconnectCancelled || !sessions.has(session.id)) { window.shellx.disconnect(session.id); return; }
      session.reconnecting = false;
    } catch (error) {
      if (session.reconnectCancelled || !sessions.has(session.id)) return;
      session.authPrompt = null;
      if (/authentication|host key|private key|agent/i.test(error.message)) {
        session.reconnecting = false;
        session.status = 'error';
        session.statusText = error.message;
        session.terminal.writeln(`\r\n\x1b[31mReconnect stopped: ${error.message}\x1b[0m`);
        showRestartHint(session);
        renderSessionManager();
        if (activeSessionId === session.id) setStatus(`Reconnect stopped · ${error.message}`, 'error');
      } else scheduleReconnect(session, attempt + 1);
    }
  }, delay);
}

async function duplicateSession(source) {
  const request = source.connectionRequest;
  if (!request) return;
  const id = crypto.randomUUID();
  const copy = createSessionTab({ id, host: source.host, port: source.port, protocol: source.protocol, username: source.username, profileName: source.profileName });
  copy.profileId = source.profileId;
  copy.connectionRequest = { ...request, sessionId: id };
  copy.savedLoginId = source.savedLoginId;
  try {
    copy.fit.fit();
    await connectSessionTransport(copy, { ...copy.connectionRequest, cols: copy.terminal.cols, rows: copy.terminal.rows });
  } catch (error) {
    if (!sessions.has(id)) return;
    copy.status = 'error';
    copy.statusText = error.message;
    copy.tab.classList.add('error');
    copy.terminal.writeln('Connection failed: ' + error.message);
    showRestartHint(copy);
    renderSessionManager();
    if (activeSessionId === id) setStatus(copy.statusText, 'error');
  }
}

async function reconnectSession(sessionId, allowConnected = false) {
  const session = sessions.get(sessionId);
  if (!session || session.reconnecting || !(['error', 'closed'].includes(session.status) || (allowConnected && session.status === 'connected')) || !session.connectionRequest) return;
  const disconnectFirst = session.status === 'connected';
  session.reconnecting = true;
  session.reconnectCancelled = false;
  session.authPrompt = null;
  session.status = 'connecting';
  session.statusText = `Reconnecting to ${session.host}…`;
  session.tab.classList.remove('error', 'connected');
  selectSession(sessionId);
  session.terminal.writeln(`\r\n\x1b[33m${session.statusText}\x1b[0m`);
  try {
    if (disconnectFirst) {
      await window.shellx.disconnect(sessionId);
      if (!sessions.has(sessionId)) return;
      if (session.logging) setLoggingState(session, false);
    }
    await connectSessionTransport(session, { ...session.connectionRequest, cols: session.terminal.cols, rows: session.terminal.rows });
    if (session.reconnectCancelled || !sessions.has(sessionId)) { window.shellx.disconnect(sessionId); return; }
    session.reconnecting = false;
  } catch (error) {
    if (session.reconnectCancelled || !sessions.has(sessionId)) return;
    session.reconnecting = false;
    session.authPrompt = null;
    session.status = 'error';
    session.statusText = error.message;
    session.tab.classList.add('error');
    session.terminal.writeln(`\r\n\x1b[31mReconnect failed: ${error.message}\x1b[0m`);
    showRestartHint(session);
    renderSessionManager();
    if (activeSessionId === sessionId) setStatus(`Reconnect failed · ${error.message}`, 'error');
  }
}

const hostField = $('host');
const hostMatches = $('hostMatches');
let recentHosts = [];
try {
  const saved = JSON.parse(localStorage.getItem('shellx.recentHosts') || '[]');
  if (Array.isArray(saved)) recentHosts = saved.filter(h => typeof h === 'string').slice(0, 40);
} catch { /* Start with an empty history. */ }
let matches = [];
let highlighted = -1;
function closeHostMatches() {
  highlighted = -1;
  matches = [];
  hostMatches.replaceChildren();
  hostMatches.hidden = true;
  hostField.setAttribute('aria-expanded', 'false');
  hostField.removeAttribute('aria-activedescendant');
}
function chooseHostMatch(index) {
  const match = matches[index];
  closeHostMatches();
  if (!match) return;
  if (match.profile) void connectProfile(match.profile, hostField.value);
  else {
    hostField.value = match.host;
    void connect();
  }
}
hostField.addEventListener('input', () => {
  closeHostMatches();
  const query = hostField.value.trim().toLowerCase();
  if (!query) return;
  const found = profiles.filter(p => p.name.toLowerCase().includes(query) || p.host.toLowerCase().includes(query));
  const addresses = new Set(found.map(p => p.host.toLowerCase()));
  matches = [...found.map(profile => ({host:profile.host, profile})),
    ...recentHosts.filter(h => h.toLowerCase().includes(query) && !addresses.has(h.toLowerCase())).map(host => ({host}))].slice(0,5);
  matches.forEach(({host,profile}, index) => {
    const row = document.createElement('div');
    row.id = 'hostMatch-' + index;
    row.setAttribute('role','option');
    row.setAttribute('aria-selected','false');
    row.title = profile ? profile.name + ' · ' + host : host;
    row.textContent = profile ? profile.name : host;
    if (profile) {
      const detail = document.createElement('small');
      detail.textContent = ' · ' + host;
      row.append(detail);
    }
    row.onmousedown = e => e.preventDefault();
    row.onclick = () => chooseHostMatch(index);
    hostMatches.append(row);
  });
  hostMatches.hidden = !matches.length;
  hostField.setAttribute('aria-expanded', String(Boolean(matches.length)));
});
hostField.onblur = closeHostMatches;
$('quickConnect').addEventListener('click', () => { void connect(); });
$('host').addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (matches.length) {
    if (event.key === 'Escape') { event.preventDefault(); closeHostMatches(); return; }
    if (['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      highlighted = event.key === 'ArrowDown' ? Math.min(matches.length-1,highlighted+1) : highlighted < 0 ? matches.length-1 : Math.max(0,highlighted-1);
      [...hostMatches.children].forEach((row,i) => row.setAttribute('aria-selected',String(i===highlighted)));
      hostField.setAttribute('aria-activedescendant',hostMatches.children[highlighted].id);
      return;
    }
  }
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (highlighted >= 0) { chooseHostMatch(highlighted); return; }
  closeHostMatches();
  connect();
});

function updateAuthForm() {
  const type = $('authType').value;
  const isSerial = $('protocol').value === 'serial';
  const isTelnet = $('protocol').value === 'telnet';
  $('serialOptions').classList.toggle('hidden', !isSerial);
  $('portOption').classList.toggle('hidden', isSerial);
  $('credentialFootnote').classList.toggle('hidden', isSerial);
  $('usernameOption').classList.toggle('hidden', isSerial || isTelnet);
  $('authOption').classList.toggle('hidden', isSerial || isTelnet);
  $('telnetNotice').classList.toggle('hidden', !isTelnet);
  $('passwordOption').classList.toggle('hidden', isSerial || isTelnet || type !== 'password');
  $('keyOption').classList.toggle('hidden', isSerial || isTelnet || type !== 'key');
  $('passphraseOption').classList.toggle('hidden', isSerial || isTelnet || type !== 'key' || !selectedKey);
  $('keyName').classList.toggle('hidden', !selectedKey || type !== 'key');
}

function updateProtocolUI() {
  const isTelnet = $('protocol').value === 'telnet';
  const isSerial = $('protocol').value === 'serial';
  $('host').classList.toggle('hidden', isSerial);
  $('serialPort').classList.toggle('hidden', !isSerial);
  $('savedLoginSelect').disabled = isSerial;
  $('savedLoginOption').classList.toggle('hidden', isSerial);
  updateSavedLoginSummary();
  if (isSerial) void refreshSerialPorts();
  $('protocol').title = isTelnet ? 'Telnet is unencrypted' : 'SSH';
  updateAuthForm();
}

$('protocol').addEventListener('change', () => {
  if (['22', '23', ''].includes($('port').value)) $('port').value = $('protocol').value === 'telnet' ? '23' : '22';
  updateProtocolUI();
});

$('refreshSerial').onclick = refreshSerialPorts;
$('serialPort').addEventListener('keydown', event => {
  if (event.key === 'Enter' && $('serialPort').value) {
    event.preventDefault();
    void connect();
  }
});
$('serialPort').addEventListener('change', () => {
  if ($('serialPort').value) void connect();
});

function openConnectionOptions() {
  $('connectionOptions').classList.remove('hidden');
  updateAuthForm();
  $('closeConnectionOptions').focus();
}

function closeConnectionOptions() {
  $('connectionOptions').classList.add('hidden');
  $('openConnectionOptions').focus();
}

function cancelConnectionOptions() {
  pendingProfileConnection?.resolve();
  pendingProfileConnection = null;
  closeConnectionOptions();
}

function saveConnectionOptions() {
  const connectAfterOptions = pendingProfileConnection;
  pendingProfileConnection = null;
  closeConnectionOptions();
  if (connectAfterOptions) connectAfterOptions.resolve(connect(connectAfterOptions.profile, connectAfterOptions.submittedAddress));
}

$('authType').addEventListener('change', updateAuthForm);
$('openConnectionOptions').addEventListener('click', () => { pendingProfileConnection = null; openConnectionOptions(); });
$('closeConnectionOptions').addEventListener('click', cancelConnectionOptions);
$('saveOptions').addEventListener('click', saveConnectionOptions);
dismissOnBackdropClick($('connectionOptions'), cancelConnectionOptions);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('savedLoginsDialog').open && !$('connectionOptions').classList.contains('hidden')) cancelConnectionOptions();
});
$('authType').addEventListener('keydown', (event) => { if (event.key === 'Enter') saveConnectionOptions(); });
updateAuthForm();

$('minimizeWindow').addEventListener('click', () => {
  window.shellx.minimizeWindow().catch((error) => showToast(`Could not minimize the window: ${error.message}`));
});
$('maximizeWindow').addEventListener('click', async () => {
  try { updateMaximizeButton(await window.shellx.toggleMaximizeWindow()); }
  catch (error) { showToast(`Could not resize the window: ${error.message}`); }
});
$('closeWindow').addEventListener('click', () => {
  window.shellx.closeWindow().catch((error) => showToast(`Could not close the window: ${error.message}`));
});

$('sendToAllTargets').addEventListener('click', () => showSendTargetPanel($('sendTargetPanel').hidden));
const sendAllControl = $('sendToAll').parentElement;
document.addEventListener('pointerdown', event => {
  if (!sendAllControl.contains(event.target)) showSendTargetPanel(false);
});
sendAllControl.addEventListener('focusout', event => {
  if (event.relatedTarget && !sendAllControl.contains(event.relatedTarget)) showSendTargetPanel(false);
});
sendAllControl.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('sendTargetPanel').hidden) return;
  event.preventDefault();
  event.stopPropagation();
  showSendTargetPanel(false);
  $('sendToAllTargets').focus();
});
$('sendToAll').addEventListener('click', () => {
  if (sendToAll) {
    showSendTargetPanel(false);
    sendToAll = false;
    sendTargetIds.clear();
    renderTerminalLayout();
    scheduleActiveTerminalFit();
    updateSendToAllButton();
    renderSessionManager();
    showToast('Send to All is off.');
    return;
  }
  const targets = [...sessions.values()].filter(canReceiveSendToAll);
  if (!targets.length) { showToast('Connect to a device before enabling Send to All.'); return; }
  sendTargetIds.clear();
  for (const session of targets) sendTargetIds.add(session.id);
  sendToAll = true;
  renderTerminalLayout();
  scheduleActiveTerminalFit();
  updateSendToAllButton();
  renderSessionManager();
  showToast(`Send to All is on for ${targets.length} session${targets.length === 1 ? '' : 's'}.`);
});
$('closeAllSessions').addEventListener('click', () => {
  for (const sessionId of [...sessions.keys()]) removeSession(sessionId);
  showToast('All sessions closed.');
});
$('splitView').addEventListener('click', () => {
  const menu = $('splitMenu');
  const open = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !open);
  $('splitView').setAttribute('aria-expanded', String(open));
});
document.querySelectorAll('[data-split-count]').forEach((button) => {
  const count = Number(button.dataset.splitCount);
  const preview = document.createElement('span');
  preview.className = 'layout-preview';
  preview.setAttribute('aria-hidden', 'true');
  const cols = button.dataset.stacked || count === 1 ? 1 : count <= 4 ? 2 : count <= 6 ? 3 : 4;
  preview.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
  for (let i = 0; i < count; i++) preview.append(document.createElement('i'));
  button.prepend(preview);
  button.addEventListener('click', () => {
    stackedSplit = Boolean(button.dataset.stacked);
    setSplitSessionCount(count);
  });
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('#profileNew') || event.target.closest('#profileNew button')) $('profileNew').open = false;
  if (!event.target.closest('.view-controls')) {
    $('splitMenu').classList.add('hidden');
    $('splitView').setAttribute('aria-expanded', 'false');
  }
});

$('openLocal').addEventListener('click', () => { if (!connectionInProgress) void connectDevice('local'); });
const sessionActionsToggle = $('openSessionActions');
function setSessionActionsExpanded(expanded) {
  $('sessionActions').hidden = !expanded;
  const label = expanded ? 'Collapse session actions' : 'Expand session actions';
  sessionActionsToggle.setAttribute('aria-expanded', String(expanded));
  sessionActionsToggle.setAttribute('aria-label', label);
  sessionActionsToggle.title = label;
}
setSessionActionsExpanded(localStorage.getItem('shellx.session-actions-expanded') !== 'false');
sessionActionsToggle.addEventListener('click', () => {
  const expanded = $('sessionActions').hidden;
  setSessionActionsExpanded(expanded);
  localStorage.setItem('shellx.session-actions-expanded', String(expanded));
});
for (const [button, panel] of [['openActive', 'active'], ['openSessions', 'sessions']]) {
  $(button).addEventListener('click', () => {
    managerOpen = !managerOpen || activeManager !== panel;
    activeManager = panel;
    updateManagerPanel();
  });
}
$('showRailLabels').addEventListener('change', () => {
  railLabelsVisible = $('showRailLabels').checked;
  localStorage.setItem('shellx.rail-labels', String(railLabelsVisible));
  updateRailLabels();
  scheduleActiveTerminalFit();
});
$('showToolbarLabels').addEventListener('change', () => {
  toolbarLabelsVisible = $('showToolbarLabels').checked;
  localStorage.setItem('shellx.toolbar-labels', String(toolbarLabelsVisible));
  updateToolbarLabels();
});
$('openCommands').addEventListener('click', () => {
  if (managerOpen && activeManager === 'commands') managerOpen = false;
  else { managerOpen = true; activeManager = 'commands'; }
  updateManagerPanel();
});
const settingsDialog = $('settingsDialog');
const settingsPanels = settingsDialog.querySelector('.settings-panels');
const settingsTabs = [...settingsDialog.querySelectorAll('[role="tab"]')];
let selectedSettingsTab = settingsTabs[0];
function selectSettingsTab(tab) {
  for (const candidate of settingsTabs) {
    const active = candidate === tab;
    candidate.setAttribute('aria-selected', String(active));
    candidate.tabIndex = active ? 0 : -1;
    $(candidate.getAttribute('aria-controls')).hidden = !active;
  }
  selectedSettingsTab = tab;
  settingsPanels.scrollTop = 0;
  tab.focus();
}
for (const tab of settingsTabs) tab.addEventListener('click', () => selectSettingsTab(tab));
settingsDialog.querySelector('[role="tablist"]').addEventListener('keydown', (event) => {
  const index = settingsTabs.indexOf(selectedSettingsTab);
  const last = settingsTabs.length - 1;
  const next = { ArrowUp: (index + last) % settingsTabs.length, ArrowDown: (index + 1) % settingsTabs.length, Home: 0, End: last }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  selectSettingsTab(settingsTabs[next]);
});
$('openSettings').addEventListener('click', () => {
  settingsDialog.showModal();
  selectedSettingsTab.focus();
});
setupUpdates({ get: $, api: window.shellx, showSettings: () => {
  settingsDialog.showModal();
  selectSettingsTab($('settingsUpdatesTab'));
} });
$('closeManager').addEventListener('click', () => { managerOpen = false; updateManagerPanel(); });
const savedLoginsDialog = $('savedLoginsDialog');
for (const id of ['openSavedLogins', 'openSettingsLogins']) {
  $(id).addEventListener('click', () => {
    savedLoginsDialog.showModal();
    $('closeSavedLogins').focus();
  });
}
$('closeSavedLogins').addEventListener('click', () => savedLoginsDialog.close());
savedLoginsDialog.addEventListener('close', closeSavedLoginForm);
$('savedLoginSelect').addEventListener('change', () => {
  selectedSavedLoginId = $('savedLoginSelect').value;
  updateSavedLoginSummary();
  localStorage.setItem('shellx.selected-saved-login', selectedSavedLoginId);
  if (!selectedSavedLoginId) {
    $('username').value = '';
    $('password').value = '';
    $('authType').value = 'interactive';
    updateAuthForm();
  }
});
$('addSavedLogin').addEventListener('click', () => { void openSavedLoginForm(); });
$('cancelSavedLogin').addEventListener('click', closeSavedLoginForm);
$('saveSavedLogin').addEventListener('click', async () => {
  const name = $('savedLoginName').value.trim();
  const username = $('savedLoginUsername').value.trim();
  const password = $('savedLoginPassword').value;
  if (!name || !username) { showToast('Enter a login name and user name.'); return; }
  const loginId = editingSavedLoginId || crypto.randomUUID();
  if (!password && !editingSavedLoginHasPassword) {
    $('savedLoginPassword').focus();
    showToast('Enter a password to save this login securely.');
    return;
  }
  try {
    if (password) await window.shellx.saveSavedLoginPassword(loginId, password);
  } catch (error) {
    showToast(`Could not save the login password: ${error.message}`);
    return;
  }
  const login = { id: loginId, name, username };
  if (editingSavedLoginId) savedLogins = savedLogins.map((item) => item.id === editingSavedLoginId ? login : item);
  else savedLogins.push(login);
  if ($('savedLoginDefault').checked) {
    localStorage.setItem('shellx.default-saved-login', loginId);
    selectedSavedLoginId = loginId;
    localStorage.setItem('shellx.selected-saved-login', loginId);
  } else if (defaultSavedLoginId() === loginId) {
    localStorage.removeItem('shellx.default-saved-login');
  }
  saveSavedLogins();
  renderSavedLogins();
  closeSavedLoginForm();
});
$('addProfile').addEventListener('click', () => { selectedFolderId = null; void openProfileForm(); });
$('profileSearch').addEventListener('input', renderProfiles);
enableProfileDrop($('profileRootDrop'), null);
$('cancelProfile').addEventListener('click', closeProfileForm);
$('closeProfileDialog').addEventListener('click', closeProfileForm);
dismissOnBackdropClick($('profileDialog'), closeProfileForm);
$('addFolder').addEventListener('click', () => openFolderForm());
$('cancelFolder').addEventListener('click', closeFolderForm);
$('saveFolder').addEventListener('click', () => {
  const name = $('folderName').value.trim();
  const parentId = $('folderParent').value || null;
  if (!name) { $('folderName').focus(); showToast('Enter a folder name.'); return; }
  if (editingFolderId) {
    folders = folders.map((folder) => folder.id === editingFolderId ? { ...folder, name } : folder);
    saveFolders();
    closeFolderForm();
    renderProfiles();
    return;
  }
  if (parentId && !folders.some((folder) => folder.id === parentId)) { showToast('Choose a valid parent folder.'); return; }
  folders.push({ id: crypto.randomUUID(), name, parentId });
  saveFolders();
  closeFolderForm();
  renderProfiles();
});
$('profileAuthType').addEventListener('change', updateProfilePasswordForm);
$('profileSavedLogin').addEventListener('change', updateProfilePasswordForm);
$('profileProtocol').addEventListener('change', () => {
  if (['22', '23', ''].includes($('profilePort').value)) $('profilePort').value = $('profileProtocol').value === 'telnet' ? '23' : '22';
  updateProfilePasswordForm();
});
$('saveProfile').addEventListener('click', async () => {
  const name = $('profileName').value.trim();
  const host = $('profileHost').value.trim();
  const protocol = $('profileProtocol').value === 'telnet' ? 'telnet' : 'ssh';
  const port = Number($('profilePort').value || (protocol === 'telnet' ? 23 : 22));
  const username = protocol === 'ssh' ? $('profileUsername').value.trim() : '';
  const authType = protocol === 'ssh' ? $('profileAuthType').value : 'interactive';
  const savedLoginId = $('profileSavedLogin').value || null;
  if (savedLoginId && !savedLogins.some((login) => login.id === savedLoginId)) { showToast('Choose an available saved login.'); return; }
  if (!name || !host) { showToast('Enter a profile name and host.'); return; }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { $('profilePort').focus(); showToast('Enter a valid port from 1 to 65535.'); return; }
  const profileId = editingProfileId || crypto.randomUUID();
  const safeAuthType = profileAuthTypes.has(authType) ? authType : 'interactive';
  const shouldStorePassword = safeAuthType === 'password' && $('saveProfilePassword').checked;
  const enteredPassword = $('profilePassword').value;
  try {
    if (savedLoginId || protocol === 'telnet') {
      // Retain any existing profile password if the login source is changed later.
    } else if (safeAuthType !== 'password' || !shouldStorePassword) {
      await window.shellx.deleteProfilePassword(profileId);
    } else if (enteredPassword) {
      await window.shellx.saveProfilePassword(profileId, enteredPassword);
    } else if (!editingProfileHasPassword) {
      showToast('Enter a password to save it securely.');
      $('profilePassword').focus();
      return;
    }
  } catch (error) {
    showToast(`Could not save the password: ${error.message}`);
    return;
  }
  const folderId = $('profileFolder').value || null;
  const profile = { id: profileId, name, host, port, protocol, username, authType: safeAuthType, folderId, savedLoginId, reconnectMode: $('profileReconnectMode').value, logMode: $('profileLogMode').value, logFolder: $('profileLogFolder').value };
  if (editingProfileId) profiles = profiles.map((item) => item.id === editingProfileId ? profile : item);
  else profiles.push(profile);
  saveProfiles();
  renderProfiles();
  closeProfileForm();
});
$('addCommand').addEventListener('click', () => openCommandForm());
$('commandSearch').addEventListener('input', renderCommandManager);
enableCommandDrop($('commandRootDrop'), 'root', null);
$('addCommandFolder').addEventListener('click', () => openCommandFolderForm());
$('cancelCommandFolder').addEventListener('click', closeCommandFolderForm);
$('saveCommandFolder').addEventListener('click', () => {
  const name = $('commandFolderName').value.trim();
  const parentId = $('commandFolderParent').value || null;
  if (!name) { $('commandFolderName').focus(); showToast('Enter a folder name.'); return; }
  if (editingCommandFolderId) commandFolders = commandFolders.map((folder) => folder.id === editingCommandFolderId ? { ...folder, name } : folder);
  else {
    if (parentId && !commandFolders.some((folder) => folder.id === parentId)) { showToast('Choose a valid parent folder.'); return; }
    commandFolders.push({ id: crypto.randomUUID(), name, parentId });
  }
  saveCommandFolders(); closeCommandFolderForm(); renderCommandManager();
});
$('cancelCommand').addEventListener('click', closeCommandForm);
$('closeCommandDialog').addEventListener('click', closeCommandForm);
dismissOnBackdropClick($('commandDialog'), closeCommandForm);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!$('profileDialog').classList.contains('hidden')) closeProfileForm();
  if (!$('commandDialog').classList.contains('hidden')) closeCommandForm();
});
$('saveCommand').addEventListener('click', () => {
  const name = $('commandName').value.trim();
  const command = $('commandText').value.trim();
  const folderId = $('commandFolder').value || null;
  if (!name || !command) { showToast('Enter a name and a command.'); return; }
  if (editingCommandId) {
    commands = commands.map((item) => item.id === editingCommandId ? { ...item, name, command, folderId } : item);
  } else {
    commands.push({ id: crypto.randomUUID(), name, command, folderId });
  }
  saveCommands();
  renderCommandManager();
  closeCommandForm();
});
function backupSnapshot() {
  return normalizeLocalBackup({
    version: 1, profiles, profileFolders: folders, commands, commandFolders, savedLogins,
    defaultLoginId: defaultSavedLoginId() || null
  });
}

function commitBackup(data) {
  persistBackupMetadata(localStorage, data);
  profiles = data.profiles;
  folders = data.profileFolders;
  commands = data.commands;
  commandFolders = data.commandFolders;
  savedLogins = data.savedLogins;
  selectedSavedLoginId = loadSavedLoginSelection();
  renderProfiles();
  renderCommandManager();
  renderSavedLogins();
}

setupBackupUI({
  snapshot: backupSnapshot, validate: validateBackup, merge: mergeBackup,
  commit: commitBackup, api: window.shellx, onError: showToast
});
restoreRailOrder();
enableRailReorder();
restoreRailLabels();
restoreToolbarLabels();
enableManagerResize();
renderSessionManager();
renderCommandManager();
renderProfiles();
renderSavedLogins();
updateSplitViewButton();
updateSendToAllButton();
updateCloseAllButton();
updateMaximizeButton(false);
updateManagerPanel();

$('chooseKey').addEventListener('click', async () => {
  try {
    selectedKey = await window.shellx.selectPrivateKey();
    if (!selectedKey) return;
    $('keyName').textContent = selectedKey.name;
    updateAuthForm();
    showToast(`Selected key: ${selectedKey.name}`);
  } catch (error) { showToast(error.message); }
});

function displayGlobalLogging(enabled) {
  $('autoLogEnabled').checked = enabled;
  $('globalLogging').setAttribute('aria-pressed', String(enabled));
  $('globalLogging').title = 'Global Logging: ' + (enabled ? 'On' : 'Off');
}
function saveGlobalLogging(enabled) {
  localStorage.setItem('shellx.autoLogEnabled', String(enabled));
  displayGlobalLogging(enabled);
}
displayGlobalLogging(localStorage.getItem('shellx.autoLogEnabled') === 'true');
$('defaultLogFolder').value = localStorage.getItem('shellx.defaultLogFolder') || '';
$('globalLogging').onclick = () => saveGlobalLogging(!$('autoLogEnabled').checked);
$('autoLogEnabled').onchange = event => saveGlobalLogging(event.target.checked);
async function browseLogFolder(field) {
  try {
    const folder = await window.shellx.pickLogFolder();
    if (!folder) return;
    $(field).value = folder;
    if (field === 'defaultLogFolder') localStorage.setItem('shellx.defaultLogFolder', folder);
  } catch (error) { showToast(error.message); }
}
$('browseDefaultLog').onclick = () => browseLogFolder('defaultLogFolder');
$('browseProfileLog').onclick = () => browseLogFolder('profileLogFolder');
$('resetProfileLog').onclick = () => { $('profileLogFolder').value = ''; };

$('logging').addEventListener('click', async () => {
  const session = activeSession();
  if (!session || session.status !== 'connected') return;
  try {
    if (session.logging) {
      const result = await window.shellx.stopLogging(session.id);
      setLoggingState(session, false);
      showToast(result?.path ? `Log saved: ${result.path}` : 'Session logging stopped.');
    } else {
      const result = await window.shellx.startLogging(session.id);
      if (!result?.started) return;
      setLoggingState(session, true, result.path);
      showToast(`Logging to ${result.path}`);
    }
  } catch (error) { showToast(error.message); }
});

function exportTerminal(session) {
  const host = session.host.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  window.shellx.saveTerminalOutput(`ShellX-${host}-${stamp}.txt`, terminalText(session.terminal))
    .then(saved => { if (saved) showToast('Terminal output saved.'); })
    .catch(error => showToast(`Could not save terminal output: ${error.message}`));
}

window.shellx.onSessionEvent((event) => {
  const session = sessions.get(event.sessionId);
  if (!session) return;
  if (event.type === 'host-trust') {
    showHostTrust(event, showToast);
    return;
  }
  if (['closed','error','connected'].includes(event.type)) {
    closeHostTrust(session.id);
    session.pane.querySelector('.ssh-auth')?.remove();
  }
  if (event.type === 'data') session.terminal.write(event.data);
  if (event.type === 'log-error') {
    setLoggingState(session, false);
    showToast('Logging failed for ' + session.host + ': ' + event.message);
  }
  if (event.type === 'connected') {
    if (!['serial','local'].includes(session.protocol)) {
      recentHosts = [session.host, ...recentHosts.filter(h => h.toLowerCase() !== session.host.toLowerCase())].slice(0,40);
      localStorage.setItem('shellx.recentHosts', JSON.stringify(recentHosts));
    }
    session.authPrompt = null;
    session.status = 'connected';
    setLoggingState(session, Boolean(event.logPath), event.logPath);
    session.username = event.username || session.connectionRequest?.username || '';
    session.tab.querySelector('.tab-label').textContent = session.profileName || event.host;
    session.statusText = `Connected to ${event.host}`;
    session.tab.classList.remove('error');
    session.tab.classList.add('connected');
    renderSessionManager();
    const identity = event.username ? ` as ${event.username}` : '';
    session.terminal.writeln(`\r\n\x1b[32mConnected to ${event.host}${event.port ? ':' + event.port : ''}${identity}.\x1b[0m\r\n`);
    if (activeSessionId === session.id) {
      setConnectedStatus(session);
      $('logging').disabled = false;
      updateLoggingButton(session.logging);
      scheduleActiveTerminalFit();
    }
  }
  if (event.type === 'auth-prompt') {
    const prompts = Array.isArray(event.prompts) ? event.prompts : [];
    session.status = 'authenticating';
    session.statusText = 'Waiting for login details…';
    renderSessionManager();
    if (event.interactive && prompts.length) {
      session.authPrompt = null;
      showAuthFields(session, event, activeSessionId === session.id, showToast);
      if (activeSessionId === session.id) setStatus(session.statusText, 'connecting');
      return;
    }
    session.authPrompt = { id: event.challengeId, prompts, index: 0, buffer: '', responses: [], echo: prompts[0]?.echo };
    if (event.name) session.terminal.writeln(`\r\n${event.name}`);
    if (event.instructions) session.terminal.writeln(event.instructions);
    if (prompts.length) session.terminal.write(prompts[0].prompt);
    else {
      session.authPrompt = null;
      window.shellx.respondAuth(session.id, event.challengeId, []);
    }
    if (activeSessionId === session.id) {
      setStatus('Waiting for login details…', 'connecting');
      session.terminal.focus();
    }
  }
  if (event.type === 'error') {
    if (session.reconnecting) return;
    const wasConnected = session.status === 'connected';
    session.status = 'error';
    session.authPrompt = null;
    session.statusText = event.message;
    session.tab.classList.remove('connected');
    session.tab.classList.add('error');
    renderSessionManager();
    session.terminal.writeln(`\r\n\x1b[31m${(session.protocol || 'ssh').toUpperCase()} error: ${event.message}\x1b[0m`);
    if (activeSessionId === session.id) setStatus(`${(session.protocol || 'ssh').toUpperCase()} error · ${event.message}`, 'error');
    if (session.logging) {
      setLoggingState(session, false);
      session.terminal.writeln('\x1b[33mLogging stopped for this connection.\x1b[0m');
    }
    if (event.reconnectable && automaticReconnectEnabled(session)) scheduleReconnect(session);
    else if (wasConnected) showRestartHint(session);
  }
  if (event.type === 'closed') {
    if (session.reconnecting) return;
    session.status = 'closed';
    session.terminal.writeln('\r\n\x1b[33mSession disconnected.\x1b[0m');
    showRestartHint(session);
    if (session.logging) setLoggingState(session, false);
    session.tab.classList.remove('connected');
    session.tab.classList.add('error');
    renderSessionManager();
    if (activeSessionId === session.id) { $('logging').disabled = true; updateLoggingButton(false); setStatus('Disconnected', 'idle'); }
  }
});

const terminalAreaObserver = new ResizeObserver(() => scheduleActiveTerminalFit());
terminalAreaObserver.observe($('terminals'));
window.addEventListener('resize', scheduleActiveTerminalFit);
