import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './styles.css';

const $ = (id) => document.getElementById(id);
const sessions = new Map();
let activeSessionId = null;
let selectedKey = null;
let toastTimer;
let managerOpen = true;
let activeManager = 'sessions';
let editingCommandId = null;
let commands = loadCommands();

// Keep credentials and protocol choices from a previous renderer session out of the next launch.
$('host').value = '';
$('protocol').value = 'ssh';
$('port').value = '22';
$('username').value = '';
$('authType').value = 'interactive';
$('password').value = '';
$('passphrase').value = '';

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
}

function setStatus(text, state = 'idle') {
  $('statusText').textContent = text;
  $('connectionState').className = `state-dot ${state}`;
}

function updateManagerPanel() {
  $('workspace').classList.toggle('panel-open', managerOpen);
  $('managerTitle').textContent = activeManager === 'sessions' ? 'Session Manager' : 'Command Manager';
  $('managerPanel').setAttribute('aria-label', $('managerTitle').textContent);
  $('sessionManager').classList.toggle('hidden', activeManager !== 'sessions');
  $('commandManager').classList.toggle('hidden', activeManager !== 'commands');
  $('openSessions').classList.toggle('active', managerOpen && activeManager === 'sessions');
  $('openCommands').classList.toggle('active', managerOpen && activeManager === 'commands');
  $('openSessions').setAttribute('aria-pressed', String(managerOpen && activeManager === 'sessions'));
  $('openCommands').setAttribute('aria-pressed', String(managerOpen && activeManager === 'commands'));
}

function renderSessionManager() {
  const list = $('sessionList');
  list.replaceChildren();
  $('sessionEmpty').classList.toggle('hidden', sessions.size > 0);
  for (const session of sessions.values()) {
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
    name.textContent = session.username ? `${session.username}@${session.host}` : session.host;
    const subline = document.createElement('span');
    subline.className = 'session-subline';
    subline.textContent = session.status === 'connected' ? `SSH · ${session.port}` : session.statusText;
    details.append(name, subline);
    select.append(state, details);
    select.addEventListener('click', () => selectSession(session.id));
    const close = document.createElement('button');
    close.className = 'manager-session-close';
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', `Close ${name.textContent}`);
    close.addEventListener('click', () => removeSession(session.id));
    row.append(select, close);
    list.append(row);
  }
}

function loadCommands() {
  try {
    const parsed = JSON.parse(localStorage.getItem('nodebox.commands') || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.command === 'string') : [];
  } catch { return []; }
}

function saveCommands() {
  localStorage.setItem('nodebox.commands', JSON.stringify(commands));
}

function renderCommandManager() {
  const list = $('commandList');
  list.replaceChildren();
  $('commandEmpty').classList.toggle('hidden', commands.length > 0);
  for (const command of commands) {
    const row = document.createElement('div');
    row.className = 'command-item';
    const send = document.createElement('button');
    send.className = 'command-send';
    send.type = 'button';
    const name = document.createElement('span');
    name.className = 'command-name';
    name.textContent = command.name;
    const text = document.createElement('code');
    text.className = 'command-preview';
    text.textContent = command.command;
    send.append(name, text);
    send.addEventListener('click', () => {
      const session = activeSession();
      if (!session || session.status !== 'connected') { showToast('Connect to a device before sending a command.'); return; }
      window.nodebox.write(session.id, `${command.command}\r`);
      session.terminal.focus();
    });
    const actions = document.createElement('div');
    actions.className = 'command-actions';
    const edit = document.createElement('button');
    edit.className = 'command-action';
    edit.type = 'button';
    edit.textContent = 'Edit';
    edit.addEventListener('click', () => openCommandForm(command));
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
    actions.append(edit, remove);
    row.append(send, actions);
    list.append(row);
  }
}

function openCommandForm(command = null) {
  editingCommandId = command?.id || null;
  $('commandName').value = command?.name || '';
  $('commandText').value = command?.command || '';
  $('saveCommand').textContent = command ? 'Save changes' : 'Save';
  $('commandForm').classList.remove('hidden');
  $('commandName').focus();
}

function closeCommandForm() {
  editingCommandId = null;
  $('commandForm').classList.add('hidden');
  $('commandName').value = '';
  $('commandText').value = '';
  $('saveCommand').textContent = 'Save';
}

function activeSession() { return sessions.get(activeSessionId); }

function setLoggingState(session, active, filePath = null) {
  session.logging = active;
  session.logPath = filePath || session.logPath;
  if (session.id === activeSessionId) {
    $('logging').disabled = session.status !== 'connected';
    $('logging').classList.toggle('recording', active);
    $('logging').querySelector('span:last-child').textContent = active ? 'Stop logging' : 'Start logging';
  }
}

function selectSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return;
  activeSessionId = sessionId;
  for (const [id, item] of sessions) {
    item.tab.classList.toggle('active', id === sessionId);
    item.pane.classList.toggle('active', id === sessionId);
  }
  $('welcome').classList.add('hidden');
  $('logging').disabled = session.status !== 'connected';
  $('logging').classList.toggle('recording', session.logging);
  $('logging').querySelector('span:last-child').textContent = session.logging ? 'Stop logging' : 'Start logging';
  $('dimensions').textContent = `${session.terminal.cols} × ${session.terminal.rows}`;
  if (session.status === 'connected') setStatus(`Connected · ${session.username ? `${session.username}@` : ''}${session.host}:${session.port}`, 'connected');
  else setStatus(session.statusText || 'Connecting…', session.status === 'error' ? 'error' : 'connecting');
  renderSessionManager();
  requestAnimationFrame(() => {
    session.fit.fit();
    session.terminal.focus();
    if (session.status === 'connected') window.nodebox.resize(session.id, session.terminal.cols, session.terminal.rows);
  });
}

function removeSession(sessionId, disconnect = true) {
  const session = sessions.get(sessionId);
  if (!session) return;
  if (disconnect) window.nodebox.disconnect(sessionId);
  session.terminal.dispose();
  session.tab.remove();
  session.pane.remove();
  sessions.delete(sessionId);
  renderSessionManager();
  if (activeSessionId === sessionId) {
    activeSessionId = null;
    const next = sessions.keys().next().value;
    if (next) selectSession(next);
    else {
      $('welcome').classList.remove('hidden');
      $('logging').disabled = true;
      $('logging').classList.remove('recording');
      $('logging').querySelector('span:last-child').textContent = 'Start logging';
      setStatus('Ready');
      $('dimensions').textContent = '— × —';
    }
  }
}

function createSessionTab({ id, host, port, username }) {
  const tab = document.createElement('button');
  tab.className = 'tab';
  tab.type = 'button';
  tab.innerHTML = `<span class="tab-state"></span><span class="tab-label"></span><span class="tab-close" aria-label="Close session">×</span>`;
  tab.querySelector('.tab-label').textContent = username ? `${username}@${host}` : host;
  tab.addEventListener('click', (event) => {
    if (event.target.closest('.tab-close')) { removeSession(id); return; }
    selectSession(id);
  });
  $('tabs').append(tab);

  const pane = document.createElement('div');
  pane.className = 'terminal-pane';
  $('terminals').append(pane);

  const terminal = new Terminal({
    cursorBlink: true,
    convertEol: false,
    fontFamily: 'Cascadia Code, Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.35,
    scrollback: 10000,
    theme: { background: '#0c1116', foreground: '#d0d8e3', cursor: '#9fe0bd', selectionBackground: '#3c526d' }
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(pane);
  pane.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    queueMicrotask(() => {
      const selectedText = terminal.getSelection();
      if (!selectedText) return;
      window.nodebox.writeClipboardText(selectedText).catch((error) => {
        showToast(`Could not copy the terminal selection: ${error.message}`);
      });
    });
  });
  pane.addEventListener('contextmenu', async (event) => {
    event.preventDefault();
    const current = sessions.get(id);
    if (!current || (current.status !== 'connected' && !current.authPrompt)) return;
    try {
      const text = await window.nodebox.readClipboardText();
      if (text) current.terminal.paste(text);
    } catch (error) {
      showToast(`Could not paste from the clipboard: ${error.message}`);
    }
  });
  terminal.onData((data) => {
    const current = sessions.get(id);
    if (current?.authPrompt) handleAuthInput(current, data);
    else if (current?.status === 'connected') window.nodebox.write(id, data);
  });

  const session = { id, host, port, username, tab, pane, terminal, fit, status: 'connecting', statusText: `Connecting to ${host}…`, logging: false, logPath: null };
  sessions.set(id, session);
  renderSessionManager();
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
        window.nodebox.respondAuth(session.id, challenge.id, challenge.responses);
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
      window.nodebox.respondAuth(session.id, challenge.id, responses);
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

async function connect() {
  const protocol = $('protocol').value;
  if (protocol !== 'ssh') {
    showToast(`${protocol === 'telnet' ? 'Telnet' : 'Serial'} support is planned for a later milestone.`);
    return;
  }
  const host = $('host').value.trim();
  const port = Number($('port').value || 22);
  const username = $('username').value.trim();
  const authType = $('authType').value;
  if (!host) { $('host').focus(); showToast('Enter an IP address or DNS name.'); return; }
  if (authType === 'password' && !$('password').value) { $('password').focus(); showToast('Enter your SSH password.'); return; }
  if (authType === 'key' && !selectedKey) { showToast('Choose an SSH private key first.'); return; }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { $('port').focus(); showToast('Enter a valid port from 1 to 65535.'); return; }

  const id = crypto.randomUUID();
  const session = createSessionTab({ id, host, port, username });
  $('connect').disabled = true;
  try {
    session.fit.fit();
    await window.nodebox.connect({
      sessionId: id, host, port, username, authType,
      password: authType === 'password' ? $('password').value : undefined,
      keyId: authType === 'key' ? selectedKey.id : undefined,
      passphrase: authType === 'key' ? $('passphrase').value : undefined,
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
    session.tab.querySelector('.tab-state').classList.add('error');
    renderSessionManager();
    session.terminal.writeln(`\r\n\x1b[31mConnection failed: ${error.message}\x1b[0m`);
    if (activeSessionId === id) setStatus(`Connection failed · ${error.message}`, 'error');
  } finally {
    $('connect').disabled = false;
  }
}

$('connect').addEventListener('click', connect);
$('host').addEventListener('keydown', (event) => { if (event.key === 'Enter') connect(); });

function updateConnectionOptions(resetPort = false) {
  const protocol = $('protocol').value;
  const isSsh = protocol === 'ssh';
  const isSerial = protocol === 'serial';
  $('host').placeholder = isSerial ? 'Serial device (e.g. COM3)' : 'IP address or DNS name';
  $('host').setAttribute('aria-label', isSerial ? 'Serial device' : 'IP address or DNS name');
  if (resetPort) $('port').value = isSerial ? '' : (protocol === 'telnet' ? '23' : '22');
  $('portOption').classList.toggle('hidden', isSerial);
  $('serialOptionsNote').classList.toggle('hidden', !isSerial);
  document.querySelectorAll('.ssh-option').forEach((element) => element.classList.toggle('hidden', !isSsh));
  updateAuthForm();
}

function updateAuthForm() {
  const isSsh = $('protocol').value === 'ssh';
  const type = $('authType').value;
  $('passwordOption').classList.toggle('hidden', !isSsh || type !== 'password');
  $('keyOption').classList.toggle('hidden', !isSsh || type !== 'key');
  $('passphraseOption').classList.toggle('hidden', !isSsh || type !== 'key' || !selectedKey);
  $('keyName').classList.toggle('hidden', !selectedKey || type !== 'key');
}

function openConnectionOptions() {
  $('connectionOptions').classList.remove('hidden');
  updateConnectionOptions();
  $('closeConnectionOptions').focus();
}

function closeConnectionOptions() {
  $('connectionOptions').classList.add('hidden');
  $('openConnectionOptions').focus();
}

$('protocol').addEventListener('change', () => updateConnectionOptions(true));
$('authType').addEventListener('change', updateAuthForm);
$('openConnectionOptions').addEventListener('click', openConnectionOptions);
$('closeConnectionOptions').addEventListener('click', closeConnectionOptions);
$('saveOptions').addEventListener('click', closeConnectionOptions);
$('connectionOptions').addEventListener('click', (event) => { if (event.target === $('connectionOptions')) closeConnectionOptions(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('connectionOptions').classList.contains('hidden')) closeConnectionOptions();
});
$('authType').addEventListener('keydown', (event) => { if (event.key === 'Enter') closeConnectionOptions(); });
updateConnectionOptions();

$('openSessions').addEventListener('click', () => {
  if (managerOpen && activeManager === 'sessions') managerOpen = false;
  else { managerOpen = true; activeManager = 'sessions'; }
  updateManagerPanel();
});
$('openCommands').addEventListener('click', () => {
  if (managerOpen && activeManager === 'commands') managerOpen = false;
  else { managerOpen = true; activeManager = 'commands'; }
  updateManagerPanel();
});
$('closeManager').addEventListener('click', () => { managerOpen = false; updateManagerPanel(); });
$('addCommand').addEventListener('click', () => openCommandForm());
$('cancelCommand').addEventListener('click', closeCommandForm);
$('saveCommand').addEventListener('click', () => {
  const name = $('commandName').value.trim();
  const command = $('commandText').value.trim();
  if (!name || !command) { showToast('Enter a name and a command.'); return; }
  if (editingCommandId) {
    commands = commands.map((item) => item.id === editingCommandId ? { ...item, name, command } : item);
  } else {
    commands.push({ id: crypto.randomUUID(), name, command });
  }
  saveCommands();
  renderCommandManager();
  closeCommandForm();
});
renderCommandManager();
updateManagerPanel();

$('chooseKey').addEventListener('click', async () => {
  try {
    selectedKey = await window.nodebox.selectPrivateKey();
    if (!selectedKey) return;
    $('keyName').textContent = selectedKey.name;
    updateAuthForm();
    showToast(`Selected key: ${selectedKey.name}`);
  } catch (error) { showToast(error.message); }
});

$('logging').addEventListener('click', async () => {
  const session = activeSession();
  if (!session || session.status !== 'connected') return;
  try {
    if (session.logging) {
      const result = await window.nodebox.stopLogging(session.id);
      setLoggingState(session, false);
      showToast(result?.path ? `Log saved: ${result.path}` : 'Session logging stopped.');
    } else {
      const result = await window.nodebox.startLogging(session.id);
      if (!result?.started) return;
      setLoggingState(session, true, result.path);
      showToast(`Logging to ${result.path}`);
    }
  } catch (error) { showToast(error.message); }
});

window.nodebox.onSessionEvent((event) => {
  const session = sessions.get(event.sessionId);
  if (!session) return;
  if (event.type === 'data') session.terminal.write(event.data);
  if (event.type === 'connected') {
    session.status = 'connected';
    session.username = event.username;
    session.tab.querySelector('.tab-label').textContent = event.username ? `${event.username}@${event.host}` : event.host;
    session.statusText = `Connected to ${event.host}`;
    session.tab.querySelector('.tab-state').classList.add('connected');
    renderSessionManager();
    const identity = event.username ? ` as ${event.username}` : '';
    session.terminal.writeln(`\r\n\x1b[32mConnected to ${event.host}:${event.port}${identity}.\x1b[0m\r\n`);
    if (activeSessionId === session.id) {
      setStatus(`Connected · ${event.username ? `${event.username}@` : ''}${event.host}:${event.port}`, 'connected');
      $('logging').disabled = false;
      requestAnimationFrame(() => { session.fit.fit(); window.nodebox.resize(session.id, session.terminal.cols, session.terminal.rows); });
    }
  }
  if (event.type === 'auth-prompt') {
    const prompts = Array.isArray(event.prompts) ? event.prompts : [];
    session.status = 'authenticating';
    session.statusText = 'Waiting for login details…';
    renderSessionManager();
    session.authPrompt = { id: event.challengeId, prompts, index: 0, buffer: '', responses: [], echo: prompts[0]?.echo };
    if (event.name) session.terminal.writeln(`\r\n${event.name}`);
    if (event.instructions) session.terminal.writeln(event.instructions);
    if (prompts.length) session.terminal.write(prompts[0].prompt);
    else {
      session.authPrompt = null;
      window.nodebox.respondAuth(session.id, event.challengeId, []);
    }
    if (activeSessionId === session.id) {
      setStatus('Waiting for login details…', 'connecting');
      session.terminal.focus();
    }
  }
  if (event.type === 'error') {
    session.status = 'error';
    session.authPrompt = null;
    session.statusText = event.message;
    session.tab.querySelector('.tab-state').classList.add('error');
    renderSessionManager();
    session.terminal.writeln(`\r\n\x1b[31mSSH error: ${event.message}\x1b[0m`);
    if (activeSessionId === session.id) setStatus(`SSH error · ${event.message}`, 'error');
  }
  if (event.type === 'closed') {
    session.status = 'closed';
    session.tab.querySelector('.tab-state').classList.remove('connected');
    session.tab.querySelector('.tab-state').classList.add('error');
    renderSessionManager();
    if (activeSessionId === session.id) { $('logging').disabled = true; setStatus('Disconnected', 'idle'); }
  }
});

window.addEventListener('resize', () => {
  const session = activeSession();
  if (!session) return;
  requestAnimationFrame(() => {
    session.fit.fit();
    $('dimensions').textContent = `${session.terminal.cols} × ${session.terminal.rows}`;
    if (session.status === 'connected') window.nodebox.resize(session.id, session.terminal.cols, session.terminal.rows);
  });
});
