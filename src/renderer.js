import './tauri-bridge.js';
import { setupSftp } from './sftp.js';
import { libraryTree, fillFolderSelect, createRowSelection } from './library-tree.mjs';
import { createSessionRow } from './session-list.mjs';
import { savedCredentials } from './connection-auth.mjs';
import { canBroadcastTo, recipients, targetLabel, queueInput, formatDuration } from './session-routing.mjs';
import { normalizeLocalBackup, validateBackup, mergeBackup, validHost, validTabColor } from './backup-data.mjs';
import { setupSafePaste } from './safe-paste.mjs';
import { setupBackupUI } from './backup-ui.js';
import { setupUpdates } from './update-ui.mjs';
import { setupUsage } from './usage.mjs';
import { version } from '../package.json';
import { persistBackupMetadata, persistEdit } from './backup-storage.mjs';
import { showHostTrust, closeHostTrust, showAuthFields } from './ssh-prompts.js';
import { loadSettings, setupTerminalSettings, shortcutMatches, terminalOptions } from './terminal-settings.mjs';
import { attachManagerMenu } from './manager-menu.js';
import { trackEcho, terminalReply } from './recent-commands.mjs';
import { setupRecentCommands } from './recent-ui.js';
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
let nextSessionNumber = 1;
const profileAuthTypes = new Set(['interactive', 'agent', 'password', 'key']);
let activeSessionId = null;
let selectedKey = null;
let toastTimer;
let managerOpen = true;
const files = setupSftp({ activeSession, showToast, scheduleActiveTerminalFit, updateManagerPanel });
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
const queuedKeys = [];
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

function bindEditor(dialog, close) {
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  // A text selection may start in the editor and end over the backdrop.
  let startedOutside = false;
  dialog.addEventListener('pointerdown', event => {
    startedOutside = event.isPrimary && event.button === 0 && event.target === dialog;
  }, true);
  dialog.addEventListener('pointercancel', () => { startedOutside = false; });
  dialog.addEventListener('click', event => {
    if (startedOutside && event.target === dialog) close();
    startedOutside = false;
  });
}

// Keep focus inside WebView2 when tabbing past the first or last control.
for (const dialog of document.querySelectorAll('.modal-editor, #savedLoginsDialog, #usageConsent')) {
  dialog.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    // Escape must dismiss only the top dialog, even if WebView2 grouped two openings.
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) dialog.requestClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button, input, select, textarea, summary')]
      .filter(field => field.tabIndex >= 0 && !field.disabled && field.checkVisibility());
    if (event.target !== (event.shiftKey ? controls[0] : controls.at(-1))) return;
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0]).focus();
  });
  dialog.addEventListener('input', event => {
    if (event.target.matches('[aria-invalid], select, [type="checkbox"]')) clearFieldError(dialog);
  });
}

function clearFieldError(dialog) {
  const field = dialog.querySelector('[aria-invalid="true"]');
  if (!field) return;
  field.removeAttribute('aria-invalid');
  field.removeAttribute('aria-describedby');
  dialog.querySelector('.field-error')?.remove();
}

function fieldError(id, message) {
  const field = $(id);
  const dialog = field.closest('dialog');
  clearFieldError(dialog);
  const error = document.createElement('span');
  error.className = 'editor-error field-error';
  error.id = id + 'Error';
  error.setAttribute('role', 'alert');
  error.textContent = message;
  const group = field.closest('.profile-options-grid');
  if (group) group.append(error);
  else field.after(error);
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', error.id);
  field.focus({ preventScroll: true });
  (group || field.parentElement).scrollIntoView({ block: 'nearest' });
}

function closeEditor(dialog, fallback) {
  if (!dialog.open) return;
  clearFieldError(dialog);
  dialog.close();
  // Native focus restoration cannot return to a collapsed menu or a replaced row.
  if (document.activeElement === document.body || dialog.contains(document.activeElement)) fallback.focus();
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
    if (field.type === 'password' || field.id === 'pastePreview' || field.selectionStart == null) return;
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

let durationTimer;
function updateDuration() {
  const session = activeSession();
  const clock = $('connectionDuration');
  clock.hidden = session?.status !== 'connected';
  clock.textContent = clock.hidden ? '' : formatDuration(performance.now() - session.connectedAt);
}

function setStatus(text, state = 'idle') {
  clearInterval(durationTimer);
  updateDuration();
  if (state === 'connected') durationTimer = setInterval(updateDuration, 1000);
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
  const visible = managerOpen && !files.visible();
  $('workspace').classList.toggle('panel-open', visible);
  const titles = { active: 'Active Sessions', sessions: 'Saved profiles', commands: 'Command Manager' };
  $('managerTitle').textContent = titles[activeManager] || titles.sessions;
  $('managerPanel').setAttribute('aria-label', $('managerTitle').textContent);
  $('activeManager').classList.toggle('hidden', activeManager !== 'active');
  $('openActive').classList.toggle('active', visible && activeManager === 'active');
  $('openActive').setAttribute('aria-pressed', String(visible && activeManager === 'active'));
  $('sessionManager').classList.toggle('hidden', activeManager !== 'sessions');
  $('commandManager').classList.toggle('hidden', activeManager !== 'commands');
  $('openSessions').classList.toggle('active', visible && activeManager === 'sessions');
  $('openCommands').classList.toggle('active', visible && activeManager === 'commands');
  $('openSessions').setAttribute('aria-pressed', String(visible && activeManager === 'sessions'));
  $('openCommands').setAttribute('aria-pressed', String(visible && activeManager === 'commands'));
  scheduleActiveTerminalFit();
}

const profileRows = createRowSelection();

function renderSessionManager() {
  files.sync();
  $('activeCount').textContent = sessions.size ? ' ' + sessions.size : '';
  $('sessionCount').textContent = sessions.size + (sessions.size === 1 ? ' open session' : ' open sessions');
  profileRows.select(activeSession()?.profileId);
  $('sessionEmpty').classList.toggle('hidden', sessions.size > 0);
  for (const session of sessions.values()) {
    if (session.tab.dataset.status !== session.status) session.tab.dataset.status = session.status;
    session.tab.querySelector('.tab-reconnect').classList.toggle('hidden', !['error', 'closed'].includes(session.status) || Boolean(session.reconnecting));
    session.listEntry.update(session.id === activeSessionId);
  }
  updateSendToAllButton();
}

function loadCommands() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shellx.commands') || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.command === 'string') : [];
  } catch { return []; }
}

function saveCommands(next = commands) {
  localStorage.setItem('shellx.commands', JSON.stringify(next));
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
  fillFolderSelect(select, commandFolders, selectedId);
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
        ...(validTabColor(profile.tabColor) ? { tabColor: profile.tabColor } : {}),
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

function saveProfileOrder(next) {
  if (libraryBusy) return false;
  try { persistBackupMetadata(localStorage, { profiles: next }); }
  catch (error) { showToast('Could not move the profile. ' + error.message); return false; }
  profiles = next;
  return true;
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

let libraryBusy = false;
function libraryError(message) {
  const field = $('savedLoginsDialog').open ? $('savedLoginError')
    : $('profileDialog').open ? $('profileError') : null;
  if (!field) return showToast(message);
  field.textContent = message;
  field.scrollIntoView({ block: 'nearest' });
}

async function editLibrary(data, secret) {
  if (libraryBusy) return false;
  libraryBusy = true;
  const controls = [$('profileDialog'), $('savedLoginsDialog'), $('sessionManager')];
  for (const control of controls) control.inert = true;
  try {
    await persistEdit(localStorage, data, window.shellx, secret);
  } catch (error) {
    libraryError('Changes could not be saved. ' + error.message);
    return false;
  } finally {
    for (const control of controls) control.inert = false;
    libraryBusy = false;
  }
  if (data.profiles) profiles = data.profiles;
  if (data.savedLogins) savedLogins = data.savedLogins;
  if (Object.hasOwn(data, 'selectedLoginId')) {
    selectedSavedLoginId = data.selectedLoginId;
    resetConnectionAuth();
  }
  $('profileError').textContent = $('savedLoginError').textContent = '';
  if (data.profiles) renderProfiles();
  if (data.savedLogins) renderSavedLogins();
  return true;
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

function selectSavedLogin(id) {
  try { localStorage.setItem('shellx.selected-saved-login', id); }
  catch (error) {
    $('savedLoginSelect').value = selectedSavedLoginId;
    libraryError('Could not select the login. ' + error.message);
    return;
  }
  selectedSavedLoginId = id;
  resetConnectionAuth();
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
      selectSavedLogin(login.id);
      renderSavedLogins();
    });
    const remove = document.createElement('button');
    remove.className = 'profile-action delete';
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Delete ${login.name}`);
    remove.addEventListener('click', async () => {
      const data = { savedLogins: savedLogins.filter(item => item.id !== login.id) };
      if (defaultId === login.id) data.defaultLoginId = null;
      if (selectedSavedLoginId === login.id) data.selectedLoginId = '';
      // Do not reactivate an older profile password after removing a shared login.
      data.profiles = profiles.map(item => item.savedLoginId === login.id
        ? { ...item, savedLoginId: null, authType: 'interactive', username: '' } : item);
      if (await editLibrary(data, { group: 'login', id: login.id, password: null })) {
        if (editingSavedLoginId === login.id) closeSavedLoginForm();
      }
    });
    actions.append(use, remove);
    row.append(edit, actions);
    list.append(row);
  }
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
  clearFieldError($('savedLoginsDialog'));
  $('savedLoginError').textContent = '';
  try { editingSavedLoginHasPassword = login ? Boolean(await window.shellx.getSavedLoginPassword(login.id)) : false; }
  catch (error) { libraryError('Could not read the login password. ' + error.message); return; }
  if (!$('savedLoginsDialog').open || (login && !savedLogins.includes(login))) return;
  editingSavedLoginId = login?.id || null;
  $('savedLoginName').value = login?.name || '';
  $('savedLoginUsername').value = login?.username || '';
  $('savedLoginPassword').value = '';
  $('savedLoginDefault').checked = login?.id === defaultSavedLoginId();
  $('saveSavedLogin').textContent = login ? 'Save changes' : 'Save';
  $('savedLoginForm').classList.remove('hidden');
  $('savedLoginName').focus();
}

function closeSavedLoginForm() {
  $('savedLoginError').textContent = '';
  clearFieldError($('savedLoginsDialog'));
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

function populateFolderSelect(select, selectedId = null) {
  fillFolderSelect(select, folders, selectedId);
}

function createProfileItem(profile, depth = 0) {
  const row = document.createElement('div');
  row.className = 'profile-item';
  row.dataset.profileId = profile.id;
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
    let secret;
    if (profile.protocol === 'ssh' && profile.authType === 'password' && !profile.savedLoginId) {
      try {
        const password = await window.shellx.getProfilePassword(profile.id);
        if (!profiles.includes(profile)) return;
        if (password) secret = { group: 'profile', id: copy.id, password };
      } catch (error) { showToast('Could not duplicate profile. ' + error.message); return; }
    }
    await editLibrary({ profiles: [...profiles, copy] }, secret);
  });
  const remove = document.createElement('button');
  remove.className = 'profile-action delete';
  remove.type = 'button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Delete ${profile.name}`);
  remove.addEventListener('click', async () => {
    await editLibrary({ profiles: profiles.filter(item => item.id !== profile.id) },
      { group: 'profile', id: profile.id, password: null });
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
    const next = [...profiles];
    const sourceIndex = next.findIndex((item) => item.id === draggedProfileItem.id);
    const [source] = next.splice(sourceIndex, 1);
    const targetIndex = next.findIndex((item) => item.id === targetProfile.id);
    next.splice(targetIndex + (before ? 0 : 1), 0, source);
    saveProfileOrder(next);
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
      const next = profiles.map(item => item.id === draggedProfileItem.id ? { ...item, folderId: targetId } : item);
      if (!saveProfileOrder(next)) return;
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


function openFolderSessions(items) {
  for (const profile of items) void connectProfile(profile);
}

function applyTabColor(tab, color) {
  tab.classList.toggle('colored-tab', Boolean(color));
  tab.style.setProperty('--tab-color', color || '');
}

function renderProfiles() {
  const colors = new Map(profiles.map(profile => [profile.id, profile.tabColor]));
  for (const session of sessions.values()) applyTabColor(session.tab, session.tabColor ?? colors.get(session.profileId));
  const list = $('profileList');
  const fragment = document.createDocumentFragment();
  const query = $('profileSearch').value.trim().toLocaleLowerCase();
  const tree = libraryTree(folders, profiles);
  const searchText = profile => `${profile.name} ${profile.host} ${profile.username}`;
  profileRows.clear();
  for (const {folder, item, depth, collapsed} of tree.rows(query, collapsedFolderIds, searchText)) {
    if (item) {
      const row = createProfileItem(item, depth);
      profileRows.add(item.id, row);
      fragment.append(row);
      continue;
    }
    const row = document.createElement('div');
    row.className = 'folder-item';
    attachManagerMenu(row, () => {
      const items = tree.allItemsIn(folder.id);
      return [['Open all sessions (' + items.length + ')', () => openFolderSessions(items), items.length > 0]];
    });
    makeProfileDraggable(row, 'folder', folder.id);
    enableProfileDrop(row, folder.id);
    row.style.marginLeft = `${depth * 14}px`;
    const label = document.createElement('button');
    label.className = 'folder-label';
    label.type = 'button';
    label.textContent = folder.name;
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
    fragment.append(row);
  }
  profileRows.select(activeSession()?.profileId);
  list.replaceChildren(fragment);
  $('profileEmpty').textContent = query ? 'No matching profiles or folders.' : 'No saved profiles or folders yet.';
  $('profileEmpty').classList.toggle('hidden', list.childElementCount > 0);
}

function setupTabColorPicker(swatches, input) {
  function select(color = '') {
    input.value = color || '#4285d4';
    input.dataset.color = color.toLowerCase();
    for (const button of swatches.children) {
      button.setAttribute('aria-pressed', String(button.dataset.color === input.dataset.color));
    }
  }
  for (const [name, color] of Object.entries({
    Default: '', Red: '#e05252', Orange: '#ed8b2f', Yellow: '#d9ac22', Green: '#28ae70',
    Teal: '#16b3bf', Blue: '#4285d4', Purple: '#a270e5', Pink: '#de629e'
  })) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.title = name;
    swatch.setAttribute('aria-label', name);
    swatch.dataset.color = color;
    swatch.style.backgroundColor = color;
    swatch.onclick = () => select(color);
    swatches.append(swatch);
  }
  input.oninput = () => select(input.value);
  return select;
}

const selectTabColor = setupTabColorPicker($('tabColors'), $('profileTabColor'));
const selectSessionColor = setupTabColorPicker($('sessionColors'), $('sessionTabColor'));

function openTabColor(session) {
  const dialog = $('tabColorDialog');
  const profile = profiles.find(item => item.id === session.profileId);
  $('tabColorTarget').textContent = targetLabel(session);
  $('saveColorRow').hidden = !profile;
  $('saveProfileColor').checked = false;
  selectSessionColor(session.tabColor ?? profile?.tabColor);
  dialog.returnValue = '';
  dialog.onclose = async () => {
    dialog.onclose = null;
    if (dialog.returnValue !== 'apply' || sessions.get(session.id) !== session) return;
    const color = $('sessionTabColor').dataset.color;
    if (profile && $('saveProfileColor').checked) {
      if (!profiles.includes(profile) || libraryBusy) return showToast('Profile changed. Please try again.');
      const updated = { ...profile };
      if (color) updated.tabColor = color;
      else delete updated.tabColor;
      if (!await editLibrary({ profiles: profiles.map(item => item === profile ? updated : item) })) return;
      delete session.tabColor;
    } else {
      // An empty override explicitly clears a profile color for just this tab.
      session.tabColor = color === (profile?.tabColor || '') ? undefined : color;
    }
    applyTabColor(session.tab, color);
  };
  dialog.showModal();
}

async function openProfileForm(profile = null, sourceSession = null) {
  $('profileError').textContent = '';
  try {
    editingProfileHasPassword = profile?.authType === 'password' && Boolean(await window.shellx.getProfilePassword(profile.id));
  } catch (error) { showToast('Could not read the profile password. ' + error.message); return; }
  if (profile && !profiles.includes(profile)) return;
  editingProfileId = profile?.id || null;
  $('profileName').value = profile?.name || sourceSession?.host || '';
  $('profileHost').value = profile?.host || sourceSession?.host || $('host').value.trim();
  const original = profile || profiles.find(item => item.id === sourceSession?.profileId);
  selectTabColor(sourceSession?.tabColor ?? original?.tabColor);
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
  $('profileDialog').showModal();
}

function closeProfileForm() {
  if (libraryBusy) return;
  editingProfileId = null;
  closeEditor($('profileDialog'), $('profileNew').querySelector('summary'));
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

function releaseUnusedKey(id) {
  if (!id || selectedKey?.id === id) return;
  for (const session of sessions.values()) if (session.connectionRequest?.keyId === id) return;
  window.shellx.releaseKey(id).catch(error => showToast(error.message));
}

function clearConnectionSecrets() {
  $('password').value = '';
  $('passphrase').value = '';
  const previous = selectedKey;
  selectedKey = null;
  releaseUnusedKey(previous?.id);
  $('keyName').textContent = '';
}

function resetConnectionAuth() {
  clearConnectionSecrets();
  $('username').value = '';
  $('authType').value = 'interactive';
  updateAuthForm();
}

function connectProfile(profile, submittedAddress = null) {
  if (!validHost(profile.host)) {
    showToast('Correct the host in “' + profile.name + '” before connecting.');
    return;
  }
  if (profile.protocol !== 'ssh' || profile.savedLoginId || profile.authType !== 'key') {
    return connect(profile, submittedAddress);
  }
  queuedKeys.push({ profile, submittedAddress });
  requestNextKey();
}

// Only the key picker uses a shared form. Other folder sessions start immediately.
function requestNextKey() {
  if (pendingProfileConnection || !queuedKeys.length) return;
  pendingProfileConnection = { ...queuedKeys.shift(), port: $('port').value };
  const { profile } = pendingProfileConnection;
  clearConnectionSecrets();
  $('port').value = String(profile.port);
  $('username').value = profile.username;
  $('authType').value = 'key';
  $('optionsTitle').textContent = 'Choose a key for ' + profile.name + ' · ' + profile.host + ':' + profile.port;
  openConnectionOptions();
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
  const fragment = document.createDocumentFragment();
  const query = $('commandSearch').value.trim().toLocaleLowerCase();
  const appendCommand = (command, depth = 0) => {
    const row = document.createElement('div');
    row.className = 'command-item';
    row.style.marginLeft = `${depth * 14}px`;
    makeCommandDraggable(row, 'command', command.id);
    enableCommandDrop(row, 'command', command.id);
    const send = document.createElement('button');
    send.className = 'command-send';
    send.setAttribute('aria-describedby', 'commandTargets');
    send.type = 'button';
    const name = document.createElement('span');
    name.className = 'command-name';
    name.textContent = command.name;
    send.append(name);
    send.addEventListener('click', () => {
      const session = activeSession();
      void sendInput(session, `${command.command}\r`, command.name);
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
    fragment.append(row);
  };
  const tree = libraryTree(commandFolders, commands);
  for (const {folder, item, depth, collapsed} of tree.rows(query, collapsedCommandFolders)) {
    if (item) {
      appendCommand(item, depth);
      continue;
    }
    const row = document.createElement('div');
    row.className = 'folder-item';
    row.style.marginLeft = `${depth * 14}px`;
    makeCommandDraggable(row, 'folder', folder.id);
    enableCommandDrop(row, 'folder', folder.id);
    const label = document.createElement('button');
    label.type = 'button'; label.className = 'folder-label'; label.textContent = folder.name;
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
    actions.append(add, rename, remove); row.append(label, actions); fragment.append(row);
  }
  list.replaceChildren(fragment);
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
  $('commandError').textContent = '';
  $('commandDialog').showModal();
}

function closeCommandForm() {
  editingCommandId = null;
  closeEditor($('commandDialog'), $('addCommand'));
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
  if (files.visible()) files.hide();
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
  return paneSlots.filter(Boolean).map(id => sessions.get(id));
}

function renderTerminalLayout() {
  const visible = visibleSessions();
  const terminalArea = $('terminals');
  const visibleIds = new Set(visible.map((session) => session.id));
  for (const [id, session] of sessions) {
    const shown = visibleIds.has(id);
    if (!shown) session.resumeFit = true;
    session.pane.classList.toggle('active', shown);
    session.pane.classList.toggle('current', id === activeSessionId);
    session.ciscoHighlighter.setVisible(shown);
    session.pane.style.order = String(paneSlots.indexOf(id));
  }
  terminalArea.querySelectorAll('.empty-slot').forEach(element => element.remove());
  const split = splitSessionCount > 1 && Boolean(activeSessionId);
  terminalArea.classList.toggle('split-view', split);
  terminalArea.classList.toggle('stacked', stackedSplit);
  for (let count = 2; count <= 8; count++) terminalArea.classList.toggle('split-count-' + count, split && count === splitSessionCount);
  for (const session of sessions.values()) session.pane.querySelector('.pane-footer')?.remove();
  terminalArea.classList.toggle('broadcasting', sendToAll);
  // Update the toast offset on layout changes, not on every xterm DOM mutation.
  const hasFooter = split || (sendToAll && Boolean(activeSessionId));
  $('toast').classList.toggle('above-footer', hasFooter);
  if (!hasFooter) return;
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
    const name = session => '#' + session.number + ' · ' + session.host;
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
      target.title = 'Include ' + targetLabel(session) + ' in Send to All';
      target.setAttribute('aria-label', target.title);
      target.onchange = () => {
        if (target.checked) sendTargetIds.add(current);
        else sendTargetIds.delete(current);
        updateSendToAllButton();
      };
      const label = document.createElement('label');
      label.className = 'send-target-label';
      const description = document.createElement('span');
      description.textContent = 'Include in Send to All';
      label.title = target.title;
      label.append(target, description);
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
    const caption = document.createElement('span');
    caption.textContent = session ? name(session) : 'Choose session';
    trigger.append(caption);
    trigger.title = session ? targetLabel(session) : 'Choose session';
    trigger.setAttribute('aria-label', 'Choose session for pane ' + (index + 1) + ', ' + trigger.title);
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
        option.textContent = (session.id === current ? '✓ ' : '') + targetLabel(session);
        option.title = targetLabel(session);
        if (session.id === current) option.setAttribute('aria-current', 'true');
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
      // A full endpoint can be wider than its pane.
      if (menu.getBoundingClientRect().left < 0) menu.classList.add('align-left');
      (menu.querySelector('[aria-current]') || menu.firstElementChild)?.focus();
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
  const menu = event.target.closest('.pane-options, #splitMenu');
  if (!menu) return;
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault();
    if (menu === $('splitMenu')) {
      menu.classList.add('hidden');
      $('splitView').setAttribute('aria-expanded', 'false');
      $('splitView').focus();
    } else {
      menu.previousElementSibling.focus();
      closePaneOptions();
    }
  }
  const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const buttons = [...menu.querySelectorAll('button')];
  buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length].focus();
});

function fitVisibleTerminals() {
  const visible = visibleSessions();
  for (const session of visible) {
    if (session.resumeFit) {
      // Let xterm resume its renderer before fitting, or its scrollbar keeps the old height.
      session.resumeFit = false;
      scheduleActiveTerminalFit();
      continue;
    }
    session.fit.fit();
    if (session.status !== 'connected') continue;
    const { cols, rows } = session.terminal;
    const size = cols + 'x' + rows;
    if (session.sentSize === size) continue;
    session.sentSize = size;
    window.shellx.resize(session.id, cols, rows).then(sent => {
      if (!sent && session.sentSize === size) session.sentSize = null;
    }).catch(() => { if (session.sentSize === size) session.sentSize = null; });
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
  button.querySelector('.layout-preview')?.remove();
  for (const item of document.querySelectorAll('[data-split-count]')) {
    const selected = Number(item.dataset.splitCount) === splitSessionCount && Boolean(item.dataset.stacked) === stackedSplit;
    const inMenu = $('splitMenu').contains(item);
    item.setAttribute(inMenu ? 'aria-checked' : 'aria-pressed', String(selected));
    if (!selected) continue;
    if (inMenu) button.prepend(item.querySelector('.layout-preview').cloneNode(true));
    button.classList.toggle('active', inMenu);
    button.title = 'More layouts · Current: ' + item.getAttribute('aria-label');
    button.setAttribute('aria-label', button.title);
  }
}

function setSplitSessionCount(count) {
  const previous = splitSessionCount;
  splitSessionCount = Math.max(1, Math.min(8, Number(count) || 1));
  paneSlots = paneSlots.slice(0, splitSessionCount);
  if (activeSessionId && (previous === 1 || !paneSlots.includes(activeSessionId))) paneSlots[0] = activeSessionId;
  $('splitMenu').classList.add('hidden');
  $('splitView').setAttribute('aria-expanded', 'false');
  updateSplitViewButton();
  activeSession()?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  renderTerminalLayout();
  scheduleActiveTerminalFit();
}

function updateSendToAllButton() {
  const button = $('sendToAll');
  const targets = selectedConnectedSessions();
  const source = activeSession();
  const actual = recipients(source, targets, sendToAll);
  const targetIds = new Set(actual.map(session => session.id));
  const local = source?.protocol === 'local';
  const hint = actual.length ? (actual.length === 1 ? 'Send to ' : 'Send to ' + actual.length + ' sessions\n') +
    actual.map(targetLabel).join('\n') : 'No connected target';
  if ($('commandTargets').textContent !== hint) {
    $('commandTargets').textContent = hint;
    $('commandTargets').parentElement.scrollTop = 0;
  }
  for (const session of sessions.values()) {
    const label = (sendToAll ? '#' + session.number + ' ' : '') + (session.profileName || session.host);
    const tabLabel = session.tab.querySelector('.tab-label');
    if (tabLabel.textContent !== label) tabLabel.textContent = label;
    const marked = sendToAll && !local && targetIds.has(session.id);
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
  $('broadcastStatus').textContent = local ? 'PowerShell · Local only' : actual.length ? label : 'Send to All · No active targets';
  $('broadcastStatus').classList.toggle('hidden', !sendToAll);
  if (!$('sendTargetPanel').hidden) renderSendTargets(count);
  updateTabScrollButtons();
}

function selectedConnectedSessions() {
  return [...sessions.values()].filter(session => canBroadcastTo(session) && sendTargetIds.has(session.id));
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
    const available = canBroadcastTo(session);
    const checkbox = row.querySelector('input');
    checkbox.checked = sendTargetIds.has(session.id);
    checkbox.disabled = !available;
    row.querySelector('.send-target-name').textContent = targetLabel(session);
    row.querySelector('.send-target-status').textContent = session.protocol === 'local' ? 'Local terminal'
      : session.authPrompt || session.status === 'authenticating' ? 'Signing in'
      : session.status === 'connecting' ? 'Connecting'
      : available ? '' : 'Disconnected';
  }
  for (const row of rows.values()) row.remove();
  const summary = activeSession()?.protocol === 'local' ? 'PowerShell is local. Group input is paused.'
    : count ? `${count} connected target${count === 1 ? '' : 's'} selected` : 'No connected targets';
  if ($('sendTargetSummary').textContent !== summary) $('sendTargetSummary').textContent = summary;
}

function showSendTargetPanel(open) {
  if ($('sendTargetPanel').hidden === !open) return;
  $('sendTargetPanel').hidden = !open;
  $('sendToAllTargets').setAttribute('aria-expanded', String(open));
  if (open) renderSendTargets(selectedConnectedSessions().length);
  else $('sendTargetList').replaceChildren();
}

const inputFailures = new Set();
let failureTimer;
function inputTargets(source) {
  return recipients(source, sendToAll ? selectedConnectedSessions() : [], sendToAll);
}

const pasteIntoSession = setupSafePaste($, activeSession, inputTargets, showToast);

const recent = setupRecentCommands({
  get: $, showToast,
  save: command => openCommandForm({ command }),
  discardHistoryInput: () => { for (const session of sessions.values()) session.echo.discard(); },
  insert(command) {
    const session = activeSession();
    if (!session || session.status !== 'connected' || session.authPrompt) {
      showToast('Select a connected session to insert a command.');
      return;
    }
    const targets = inputTargets(session);
    const editing = targets.some(target => target.echo.editing);
    const inserted = sendInput(session, command);
    const sequences = new Map(targets.map(target => [target, target.inputSequence]));
    session.terminal.focus();
    return async () => {
      if (!await inserted || session !== activeSession()) return;
      // Never send Enter to a new recipient or submit a line edited between clicks.
      const current = inputTargets(session);
      if (current.length !== sequences.size || current.some(target => sequences.get(target) !== target.inputSequence)) {
        return showToast('Targets or input changed. Check the terminals before pressing Enter.');
      }
      if (editing) return showToast('Check the existing input before pressing Enter.');
      if (await sendInput(session, '\r')) recent.record(command);
      session.terminal.focus();
    };
  },
});

async function sendInput(source, data, commandName) {
  const targets = inputTargets(source);
  if (!targets.length) { showToast('No connected target for this input.'); return; }
  if (commandName) $('commandFailure').textContent = '';
  const queued = queueInput(targets, data, window.shellx.write);
  for (const target of targets) {
    if (!terminalReply(data)) target.inputSequence++;
    if (commandName) target.echo.reset();
    else target.echo.input(data, recent.enabled ? queued.then(failed => !failed.includes(target)) : null);
  }
  const failed = await queued;
  if (commandName && failed.length < targets.length) recent.record(data.slice(0, -1));
  if (!failed.length) return true;
  if (commandName) {
    const message = 'Could not queue “' + commandName + '” for ' + failed.map(targetLabel).join(', ');
    $('commandFailure').textContent = message;
    $('commandFailure').scrollIntoView({ block: 'nearest' });
    showToast(message);
    return;
  }
  for (const target of failed) inputFailures.add(targetLabel(target));
  failureTimer ??= setTimeout(() => {
    showToast('Input could not be queued for ' + [...inputFailures].join(', '));
    inputFailures.clear();
    failureTimer = null;
  }, 400);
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
  // Fill empty panes first. In a full layout an unassigned tab takes the focused pane.
  const slot = paneSlots.indexOf(activeSessionId);
  if (splitSessionCount > 1 && slot >= 0 && !paneSlots.includes(sessionId) &&
      paneSlots.every(id => sessions.has(id))) {
    paneSlots[slot] = sessionId;
  }
  activeSessionId = sessionId;
  for (const [id, item] of sessions) {
    item.tab.classList.toggle('active', id === sessionId);
  }
  session.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  renderTerminalLayout();
  $('welcome').classList.add('hidden');
  $('logging').disabled = session.status !== 'connected';
  updateLoggingButton(session.logging);
  $('dimensions').textContent = `${session.terminal.cols} × ${session.terminal.rows}`;
  if (session.status === 'connected') setConnectedStatus(session);
  else setStatus(session.statusText || 'Connecting…', session.status === 'error' ? 'error' : 'connecting');
  renderSessionManager();
  scheduleActiveTerminalFit();
  const previousFocus = document.activeElement;
  requestAnimationFrame(() => {
    // A user may already have moved on to the target picker or another control.
    if (activeSessionId !== sessionId || pendingProfileConnection) return;
    if (document.activeElement !== previousFocus && document.activeElement !== document.body) return;
    focusSession(session);
  });
}

function focusSession(session) {
  if (files.fullScreen()) return;
  const input = session.pane.querySelector('.ssh-auth input');
  if (input) input.focus();
  else session.terminal.focus();
}

function setConnectedStatus(session) {
  const protocol = session.protocol === 'local' ? 'PowerShell' : session.protocol.toUpperCase();
  const host = session.protocol === 'local' ? '' : ` · ${session.username ? `${session.username}@` : ''}${session.host}${session.port ? ':' + session.port : ''}`;
  setStatus(`Connected · ${protocol}${host}`, 'connected');
}

function disposeSession(session) {
  files.disconnect(session);
  const sessionId = session.id;
  if (findSession === session) closeFind(false);
  session.reconnectCancelled = true;
  clearTimeout(session.reconnectTimer);
  window.shellx.disconnect(sessionId);
  session.ciscoHighlighter.dispose();
  session.terminal.dispose();
  closeHostTrust(session.id);
  tabStripObserver.unobserve(session.tab);
  session.tab.remove();
  session.listEntry.row.remove();
  session.pane.remove();
  sessions.delete(sessionId);
  releaseUnusedKey(session.connectionRequest?.keyId);
  sendTargetIds.delete(sessionId);
}

function removeSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return;
  disposeSession(session);
  refreshAfterClose();
}

function refreshAfterClose() {
  if (![...sessions.values()].some(item => item.protocol !== 'local')) {
    sendToAll = false;
    sendTargetIds.clear();
    showSendTargetPanel(false);
  }
  updateCloseAllButton();
  if (!sessions.has(activeSessionId)) {
    activeSessionId = null;
    const next = paneSlots.find(id => sessions.has(id)) || sessions.keys().next().value;
    if (next) return selectSession(next);
    $('welcome').classList.remove('hidden');
    $('logging').disabled = true;
    updateLoggingButton(false);
    setStatus('Ready');
    $('dimensions').textContent = '— × —';
  }
  renderTerminalLayout();
  renderSessionManager();
  if (sessions.size) scheduleActiveTerminalFit();
}

function createSessionTab({ id, host, port, username, protocol, profileName, profileId }) {
  const tab = document.createElement('button');
  tab.className = 'tab';
  if (profileId) applyTabColor(tab, profiles.find(profile => profile.id === profileId)?.tabColor);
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
      ['Tab color…', () => openTabColor(session)],
      ['Save as profile…', () => openProfileForm(null, session), !['serial','local'].includes(session.protocol)],
      ['Save terminal output…', () => exportTerminal(session)],
      ['Close session', () => removeSession(id)]
    ];
  });
  tab.innerHTML = `<span class="tab-send-target" title="Send to All target" hidden><span class="sr-only">Send to All target: </span><svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.2 4.8a4.5 4.5 0 0 0 0 6.4m5.6-6.4a4.5 4.5 0 0 1 0 6.4M3.3 2.9a7.1 7.1 0 0 0 0 10.2m9.4-10.2a7.1 7.1 0 0 1 0 10.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/></svg></span><span class="tab-label"></span><span class="tab-reconnect hidden" role="button" tabindex="0" title="Reconnect session" aria-label="Reconnect session">↻</span><span class="tab-close" aria-label="Close session">×</span>`;
  tab.querySelector('.tab-label').textContent = profileName || host;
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
  // Capture native paste before xterm consumes it.
  screen.addEventListener('paste', event => {
    event.preventDefault();
    event.stopPropagation();
    void pasteIntoSession(sessions.get(id), event.clipboardData?.getData('text/plain'));
  }, true);
  terminal.attachCustomKeyEventHandler((event) => {
    if (shortcutMatches(event, preferences.copyKey) || shortcutMatches(event, preferences.pasteKey)) {
      event.preventDefault();
      if (event.type === 'keydown' && !event.repeat) {
        if (shortcutMatches(event, preferences.copyKey)) copySelection();
        else void pasteIntoSession(sessions.get(id));
      }
      return false;
    }
    const current = sessions.get(id);
    if (event.type === 'keydown' && event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey && current && (current.status === 'connected' || current.authPrompt)) {
      current.terminal.scrollToBottom();
      if (sendToAll && canBroadcastTo(current)) {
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
    if (preferences.rightPaste) await pasteIntoSession(sessions.get(id));
  });
  terminal.onData((data) => {
    const current = sessions.get(id);
    if (current?.authPrompt) handleAuthInput(current, data);
    else if (current?.status === 'connected') {
      void sendInput(current, data);
    }
  });

  const session = { id, host, port, username, protocol, profileName, profileId, tab, pane, terminal, fit, ciscoHighlighter, status: 'connecting', statusText: `Connecting to ${host}…`, logging: false, logPath: null };
  session.inputSequence = 0;
  session.echo = trackEcho(terminal, recent.record);
  session.listEntry = createSessionRow(session, { selectSession, openProfileForm, removeSession });
  $('sessionList').append(session.listEntry.row);
  session.number = nextSessionNumber++;
  tab.title = targetLabel(session);
  sessions.set(id, session);
  session.search = search;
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
      challenge.buffer = '';
      challenge.responses.length = 0;
      session.authPrompt = null;
      window.shellx.cancelAuth(session.id, challenge.id).catch(error => showToast(error.message));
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

// A terminal status event can arrive before the corresponding Tauri promise settles.
// A late completion must never unlock another tab's pending login.
async function connect(profile = null, submittedAddress = null) {
  if (!profile && pendingProfileConnection) return;
  const protocol = profile?.protocol ?? $('protocol').value;
  if (protocol === 'serial') return connectDevice('serial');
  const host = profile?.host ?? $('host').value.trim();
  const port = profile?.port ?? Number($('port').value || (protocol === 'telnet' ? 23 : 22));
  const loginId = (profile ? profile.savedLoginId : selectedSavedLoginId) || null;
  const authType = protocol !== 'ssh' ? 'interactive' : loginId ? 'password' : profile?.authType ?? $('authType').value;
  const username = protocol === 'ssh' && !loginId ? profile?.username ?? $('username').value.trim() : '';
  const manualPassword = authType === 'password' && !loginId && !profile;
  if (!profile && !validHost(host)) {
    $('host').focus();
    showToast('Enter a host without spaces, up to 253 bytes.');
    return;
  }
  if (!profile) {
    const pending = [...sessions.values()].find(item => item.starting && !item.profileId &&
      item.host === host && item.port === port && item.protocol === protocol && item.savedLoginId === loginId &&
      item.connectionRequest.authType === authType && item.connectionRequest.username === username);
    if (pending) {
      selectSession(pending.id);
      showToast('This connection is already starting.');
      return;
    }
  }
  if (manualPassword && !$('password').value) return optionError('password', 'Enter your SSH password.');
  if (authType === 'key' && !selectedKey) return optionError('chooseKey', 'Choose an SSH private key first.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) return optionError('port', 'Enter a valid port from 1 to 65535.');

  const id = crypto.randomUUID();
  const request = { sessionId: id, host, port, username, authType };
  const secrets = {};
  if (manualPassword) secrets.password = $('password').value;
  if (authType === 'key') {
    request.keyId = selectedKey.id;
    request.promptPassphrase = Boolean($('passphrase').value);
    secrets.passphrase = $('passphrase').value;
  }
  const session = createSessionTab({ id, host, port, username, protocol, profileName: profile?.name, profileId: profile?.id });
  if (profile ? submittedAddress === $('host').value : $('host').value.trim() === host) $('host').value = '';
  session.savedLoginId = loginId;
  session.connectionRequest = request;
  if (!pendingProfileConnection) resetConnectionAuth();
  session.starting = true;
  try {
    session.fit.fit();
    await connectSessionTransport(session, secrets);
  } catch (error) {
    if (!sessions.has(id) || !session.starting) return;
    session.status = 'error';
    session.statusText = error.message;
    session.tab.classList.add('error');
    renderSessionManager();
    session.terminal.writeln(`\r\n\x1b[31mConnection failed: ${error.message}\x1b[0m`);
    showRestartHint(session);
    if (activeSessionId === id) setStatus(`Connection failed · ${error.message}`, 'error');
  } finally {
    session.starting = false;
  }
}

async function refreshSerialPorts() {
  const select = $('serialPort');
  const previous = select.value;
  try {
    const ports = await window.shellx.listSerial();
    $('optionsError').textContent = '';
    select.replaceChildren(new Option(ports.length ? 'Select COM port' : 'No COM ports found', ''),
      ...ports.map(port => new Option(port.path, port.path)));
    if (ports.some(port => port.path === previous)) select.value = previous;
  } catch (error) {
    select.replaceChildren(new Option('COM ports unavailable', ''));
    if ($('connectionOptions').open && $('protocol').value === 'serial') {
      $('optionsError').textContent = error.message;
      $('optionsError').scrollIntoView({ block: 'nearest' });
    } else showToast(error.message);
  }
}

async function connectDevice(protocol) {
  const local = protocol === 'local';
  const host = local ? 'Local terminal' : $('serialPort').value;
  const baudRate = Number($('serialBaud').value);
  if (!host) { showToast('Choose a COM port.'); return; }
  if (!local && (!Number.isInteger(baudRate) || baudRate < 1 || baudRate > 4000000)) {
    return optionError('serialBaud', 'Enter a baud rate from 1 to 4000000.');
  }
  const id = crypto.randomUUID();
  const session = createSessionTab({ id, host, port: local ? null : baudRate, username: '', protocol });
  session.starting = true;
  session.connectionRequest = local ? {sessionId:id, host, cols:session.terminal.cols, rows:session.terminal.rows} : { sessionId: id, host, serial: {
    baudRate, dataBits: Number($('serialBits').value), stopBits: Number($('serialStop').value),
    parity: $('serialParity').value, flow: $('serialFlow').value
  } };
  try {
    await connectSessionTransport(session);
  } catch (error) {
    if (!sessions.has(id) || !session.starting) return;
    session.status = 'error';
    session.statusText = error.message;
    session.tab.classList.add('error');
    session.terminal.writeln(error.message);
    showRestartHint(session);
    renderSessionManager();
    if (activeSessionId === id) setStatus(error.message, 'error');
  } finally {
    session.starting = false;
  }
}

async function connectSessionTransport(session, secrets = {}) {
  const credentials = await savedCredentials(session, () => {
    if (libraryBusy) throw new Error('Authentication settings are being saved. Try again.');
    return { profiles, savedLogins };
  }, window.shellx);
  if (sessions.get(session.id) !== session) return;
  const request = {
    ...session.connectionRequest, ...credentials, ...secrets,
    cols: session.terminal.cols, rows: session.terminal.rows
  };
  const profile = profiles.find(item => item.id === session.profileId);
  const automatic = profile?.logMode === 'always' || (profile?.logMode !== 'never' && $('autoLogEnabled').checked);
  if (automatic) request.autoLog = {
    name: profile?.name || session.host,
    folder: profile?.logFolder || $('defaultLogFolder').value || null
  };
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
      await connectSessionTransport(session);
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
  const copy = createSessionTab({ id, host: source.host, port: source.port, protocol: source.protocol, username: source.username, profileName: source.profileName, profileId: source.profileId });
  copy.connectionRequest = { ...request, sessionId: id };
  copy.savedLoginId = source.savedLoginId;
  try {
    copy.fit.fit();
    await connectSessionTransport(copy);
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
  if (disconnectFirst) files.disconnect(session);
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
    await connectSessionTransport(session);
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
  const profileKey = Boolean(pendingProfileConnection);
  const isSerial = !profileKey && $('protocol').value === 'serial';
  const isTelnet = !profileKey && $('protocol').value === 'telnet';
  $('savedLoginOption').classList.toggle('hidden', isSerial || profileKey);
  $('authType').disabled = $('port').disabled = $('username').disabled = profileKey;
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
  updateSavedLoginSummary();
  if (isSerial) void refreshSerialPorts();
  $('protocol').title = isTelnet ? 'Telnet is unencrypted' : 'SSH';
  updateAuthForm();
}

$('protocol').addEventListener('change', () => {
  resetConnectionAuth();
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
  updateAuthForm();
  $('connectionOptions').showModal();
}

function optionError(id, message) {
  if (!$('connectionOptions').open) openConnectionOptions();
  fieldError(id, message);
}

function closeConnectionOptions() {
  $('optionsTitle').textContent = 'Connection options';
  $('optionsError').textContent = '';
  closeEditor($('connectionOptions'), $('openConnectionOptions'));
}

function cancelConnectionOptions() {
  if (pendingProfileConnection) {
    $('port').value = pendingProfileConnection.port;
  }
  pendingProfileConnection = null;
  resetConnectionAuth();
  closeConnectionOptions();
  requestNextKey();
}

function saveConnectionOptions() {
  const connectAfterOptions = pendingProfileConnection;
  if (connectAfterOptions && !selectedKey) return optionError('chooseKey', 'Choose an SSH private key first.');
  if (!connectAfterOptions) {
    if ($('protocol').value === 'serial') {
      if (!$('serialBaud').value || !$('serialBaud').validity.valid) return optionError('serialBaud', 'Enter a baud rate from 1 to 4000000.');
    } else if (!$('port').validity.valid) return optionError('port', 'Enter a valid port from 1 to 65535.');
  }
  if (connectAfterOptions) $('port').value = connectAfterOptions.port;
  pendingProfileConnection = null;
  closeConnectionOptions();
  if (connectAfterOptions) {
    void connect(connectAfterOptions.profile, connectAfterOptions.submittedAddress);
    requestNextKey();
  }
}

$('authType').addEventListener('change', () => { clearConnectionSecrets(); updateAuthForm(); });
$('openConnectionOptions').addEventListener('click', openConnectionOptions);
$('closeConnectionOptions').addEventListener('click', cancelConnectionOptions);
$('saveOptions').addEventListener('click', saveConnectionOptions);
bindEditor($('connectionOptions'), cancelConnectionOptions);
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
    activeSession()?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    showToast('Send to All is off.');
    return;
  }
  const targets = [...sessions.values()].filter(canBroadcastTo);
  if (!targets.length) { showToast('Connect to a device before enabling Send to All.'); return; }
  sendTargetIds.clear();
  for (const session of targets) sendTargetIds.add(session.id);
  sendToAll = true;
  renderTerminalLayout();
  scheduleActiveTerminalFit();
  updateSendToAllButton();
  activeSession()?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  showToast(`Send to All is on for ${targets.length} session${targets.length === 1 ? '' : 's'}.`);
});
$('closeAllSessions').addEventListener('click', () => {
  queuedKeys.length = 0;
  if (pendingProfileConnection) cancelConnectionOptions();
  for (const session of sessions.values()) disposeSession(session);
  refreshAfterClose();
  showToast('All sessions closed.');
});
$('splitView').addEventListener('click', () => {
  const menu = $('splitMenu');
  const open = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !open);
  $('splitView').setAttribute('aria-expanded', String(open));
  if (open) (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button')).focus();
});
document.querySelectorAll('[data-split-count]').forEach((button) => {
  const count = Number(button.dataset.splitCount);
  const preview = document.createElement('span');
  preview.className = 'layout-preview';
  preview.setAttribute('aria-hidden', 'true');
  const cols = button.dataset.stacked || count === 1 ? 1 : count <= 4 ? 2 : count <= 6 ? 3 : 4;
  preview.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
  const cells = cols * Math.ceil(count / cols);
  for (let i = 0; i < cells; i++) {
    const cell = document.createElement('i');
    if (i >= count) cell.className = 'empty';
    preview.append(cell);
  }
  button.prepend(preview);
  button.addEventListener('click', () => {
    stackedSplit = Boolean(button.dataset.stacked);
    setSplitSessionCount(count);
    usage.layout(count, stackedSplit);
    const session = activeSession();
    if (session) focusSession(session);
    else (button.closest('#splitMenu') ? $('splitView') : button).focus();
  });
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('#profileNew') || event.target.closest('#profileNew button')) $('profileNew').open = false;
  if (!event.target.closest('.view-controls')) {
    $('splitMenu').classList.add('hidden');
    $('splitView').setAttribute('aria-expanded', 'false');
  }
});

$('openLocal').addEventListener('click', () => { void connectDevice('local'); });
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
    managerOpen = files.hide() || !managerOpen || activeManager !== panel;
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
  if (!files.hide() && managerOpen && activeManager === 'commands') managerOpen = false;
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
savedLoginsDialog.addEventListener('cancel', event => { if (libraryBusy) event.preventDefault(); });
for (const id of ['openSavedLogins', 'openSettingsLogins']) {
  $(id).addEventListener('click', () => {
    savedLoginsDialog.showModal();
    $('closeSavedLogins').focus();
  });
}
$('closeSavedLogins').addEventListener('click', () => savedLoginsDialog.close());
savedLoginsDialog.addEventListener('close', closeSavedLoginForm);
$('savedLoginSelect').addEventListener('change', () => {
  selectSavedLogin($('savedLoginSelect').value);
  updateSavedLoginSummary();
});
$('addSavedLogin').addEventListener('click', () => { void openSavedLoginForm(); });
$('cancelSavedLogin').addEventListener('click', closeSavedLoginForm);
$('saveSavedLogin').addEventListener('click', async () => {
  const name = $('savedLoginName').value.trim();
  const username = $('savedLoginUsername').value.trim();
  const password = $('savedLoginPassword').value;
  if (!name) return fieldError('savedLoginName', 'Enter a login name.');
  if (!username) return fieldError('savedLoginUsername', 'Enter a user name.');
  const loginId = editingSavedLoginId || crypto.randomUUID();
  if (!password && !editingSavedLoginHasPassword) {
    return fieldError('savedLoginPassword', 'Enter a password to save this login securely.');
  }
  const login = { id: loginId, name, username };
  const data = { savedLogins: editingSavedLoginId
    ? savedLogins.map(item => item.id === loginId ? login : item)
    : [...savedLogins, login] };
  if ($('savedLoginDefault').checked) {
    if (defaultSavedLoginId() !== loginId) data.defaultLoginId = data.selectedLoginId = loginId;
  } else if (defaultSavedLoginId() === loginId) {
    data.defaultLoginId = null;
  }
  const secret = password ? { group: 'login', id: loginId, password } : null;
  if (await editLibrary(data, secret)) closeSavedLoginForm();
});
$('addProfile').addEventListener('click', () => {
  selectedFolderId = null;
  $('profileNew').querySelector('summary').focus();
  void openProfileForm();
});
$('profileSearch').addEventListener('input', renderProfiles);
enableProfileDrop($('profileRootDrop'), null);
$('cancelProfile').addEventListener('click', closeProfileForm);
$('closeProfileDialog').addEventListener('click', closeProfileForm);
bindEditor($('profileDialog'), closeProfileForm);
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
  if (!name) return fieldError('profileName', 'Enter a profile name.');
  if (!validHost(host)) return fieldError('profileHost', 'Enter a host without spaces, up to 253 bytes.');
  if (savedLoginId && !savedLogins.some(item => item.id === savedLoginId)) return fieldError('profileSavedLogin', 'Choose an available saved login.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) return fieldError('profilePort', 'Enter a valid port from 1 to 65535.');
  const profileId = editingProfileId || crypto.randomUUID();
  const safeAuthType = profileAuthTypes.has(authType) ? authType : 'interactive';
  const shouldStorePassword = safeAuthType === 'password' && $('saveProfilePassword').checked;
  const enteredPassword = $('profilePassword').value;
  let secret;
  if (!savedLoginId && protocol === 'ssh') {
    if (!shouldStorePassword && editingProfileId) {
      secret = { group: 'profile', id: profileId, password: null };
    } else if (shouldStorePassword && enteredPassword) {
      secret = { group: 'profile', id: profileId, password: enteredPassword };
    } else if (shouldStorePassword && !editingProfileHasPassword) {
      return fieldError('profilePassword', 'Enter a password to save it securely.');
    }
  }
  const folderId = $('profileFolder').value || null;
  const profile = { id: profileId, name, host, port, protocol, username, authType: safeAuthType, folderId, savedLoginId, reconnectMode: $('profileReconnectMode').value, logMode: $('profileLogMode').value, logFolder: $('profileLogFolder').value };
  if ($('profileTabColor').dataset.color) profile.tabColor = $('profileTabColor').value;
  const next = editingProfileId ? profiles.map(item => item.id === profileId ? profile : item) : [...profiles, profile];
  if (await editLibrary({ profiles: next }, secret)) closeProfileForm();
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
bindEditor($('commandDialog'), closeCommandForm);
$('saveCommand').addEventListener('click', () => {
  const name = $('commandName').value.trim();
  const command = $('commandText').value.trim();
  const folderId = $('commandFolder').value || null;
  if (!name) return fieldError('commandName', 'Enter a command name.');
  if (!command) return fieldError('commandText', 'Enter a command.');
  const next = editingCommandId
    ? commands.map(item => item.id === editingCommandId ? { ...item, name, command, folderId } : item)
    : [...commands, { id: crypto.randomUUID(), name, command, folderId }];
  try {
    saveCommands(next);
  } catch (error) {
    $('commandError').textContent = 'Could not save this command. ' + error.message;
    $('commandError').scrollIntoView({ block: 'nearest' });
    return;
  }
  commands = next;
  renderCommandManager();
  closeCommandForm();
});
function backupSnapshot(options) {
  if (libraryBusy) throw new Error('Wait for the current edit to finish.');
  return normalizeLocalBackup({
    version: 1, profiles, profileFolders: folders, commands, commandFolders, savedLogins,
    defaultLoginId: defaultSavedLoginId() || null
  }, options);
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
  commit: commitBackup, api: window.shellx, setImporting: value => { libraryBusy = value; }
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
updateCloseAllButton();
updateMaximizeButton(false);
updateManagerPanel();

$('chooseKey').addEventListener('click', async () => {
  try {
    const pending = pendingProfileConnection;
    const key = await window.shellx.selectPrivateKey();
    if (!key) return;
    if (pending !== pendingProfileConnection || !$('connectionOptions').open || $('authType').value !== 'key') {
      releaseUnusedKey(key.id);
      return;
    }
    const previous = selectedKey;
    selectedKey = key;
    releaseUnusedKey(previous?.id);
    $('passphrase').value = '';
    $('keyName').textContent = selectedKey.name;
    updateAuthForm();
    clearFieldError($('connectionOptions'));
    $('passphrase').focus();
  } catch (error) {
    if ($('connectionOptions').open) fieldError('chooseKey', error.message);
  }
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
  } catch (error) {
    if (field === 'profileLogFolder' && $('profileDialog').open) libraryError(error.message);
    else showToast(error.message);
  }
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
  if (event.type === 'sftp-progress') return files.progress(session, event);
  if (event.type === 'sftp-read') return files.readChunk(session, event);
  if (event.type === 'error' || event.type === 'closed') files.disconnect(session);
  if (event.type === 'host-trust') {
    showHostTrust(event, showToast);
    return;
  }
  if (['closed','error','connected'].includes(event.type)) {
    session.echo.reset();
    session.inputSequence++;
    session.starting = false;
    closeHostTrust(session.id);
    session.pane.querySelector('.ssh-auth')?.remove();
  }
  if (event.type === 'data') session.terminal.write(event.data);
  if (event.type === 'log-error') {
    setLoggingState(session, false);
    showToast('Logging failed for ' + session.host + ': ' + event.message);
  }
  if (event.type === 'connected') {
    usage.connected(session.protocol);
    if (!['serial','local'].includes(session.protocol)) {
      recentHosts = [session.host, ...recentHosts.filter(h => h.toLowerCase() !== session.host.toLowerCase())].slice(0,40);
      try { localStorage.setItem('shellx.recentHosts', JSON.stringify(recentHosts)); }
      catch { showToast('Connected, but the recent host list could not be saved.'); }
    }
    session.authPrompt = null;
    session.status = 'connected';
    session.connectedAt = performance.now();
    session.sentSize = null;
    setLoggingState(session, Boolean(event.logPath), event.logPath);
    session.username = event.username || session.connectionRequest?.username || '';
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
    if (session.status === 'error') return;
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
    else showRestartHint(session);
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
const usage = setupUsage($, version, showToast);
