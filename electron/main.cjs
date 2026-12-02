const { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');


const sessions = new Map();
const privateKeys = new Map();
let mainWindow;
let knownHosts = {};

function sendSessionEvent(sessionId, type, details = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('ssh:event', { sessionId, type, ...details });
}

function knownHostsPath() {
  return path.join(app.getPath('userData'), 'known-hosts.json');
}

function loadKnownHosts() {
  try { knownHosts = JSON.parse(fs.readFileSync(knownHostsPath(), 'utf8')); }
  catch { knownHosts = {}; }
}

function saveKnownHosts() {
  fs.mkdirSync(path.dirname(knownHostsPath()), { recursive: true });
  fs.writeFileSync(knownHostsPath(), JSON.stringify(knownHosts, null, 2), { mode: 0o600 });
}

function validSessionId(id) {
  return typeof id === 'string' && /^[a-f0-9-]{20,50}$/i.test(id);
}

function profileSecretsPath() {
  return path.join(app.getPath('userData'), 'profile-secrets.json');
}

function readProfileSecrets() {
  try {
    const secrets = JSON.parse(fs.readFileSync(profileSecretsPath(), 'utf8'));
    return secrets && typeof secrets === 'object' && !Array.isArray(secrets) ? secrets : {};
  } catch { return {}; }
}

function writeProfileSecrets(secrets) {
  fs.mkdirSync(path.dirname(profileSecretsPath()), { recursive: true });
  fs.writeFileSync(profileSecretsPath(), JSON.stringify(secrets), { mode: 0o600 });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Nodebox',
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#101318',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.removeMenu();
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  if (process.env.NODEBOX_DEV === '1') {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function assertLocalSender(event) {
  const url = event.senderFrame?.url || '';
  if (!url.startsWith('file://') && !url.startsWith('http://127.0.0.1:5173/')) {
    throw new Error('Blocked request from an untrusted page.');
  }
}

app.whenReady().then(() => {
  loadKnownHosts();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  for (const session of sessions.values()) session.client.end();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  for (const session of sessions.values()) {
    session.logStream?.end();
    session.client.end();
  }
});

ipcMain.handle('ssh:select-private-key', async (event) => {
  assertLocalSender(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select an SSH private key',
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const id = crypto.randomUUID();
  privateKeys.set(id, result.filePaths[0]);
  return { id, name: path.basename(result.filePaths[0]) };
});

ipcMain.handle('window:minimize', (event) => {
  assertLocalSender(event);
  mainWindow?.minimize();
});

ipcMain.handle('window:toggle-maximize', (event) => {
  assertLocalSender(event);
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});

ipcMain.handle('window:close', (event) => {
  assertLocalSender(event);
  mainWindow?.close();
});

ipcMain.handle('profiles:get-password', (event, profileId) => {
  assertLocalSender(event);
  if (!validSessionId(profileId) || !safeStorage.isEncryptionAvailable()) return null;
  const encrypted = readProfileSecrets()[profileId];
  if (typeof encrypted !== 'string') return null;
  try { return safeStorage.decryptString(Buffer.from(encrypted, 'base64')); }
  catch { return null; }
});

ipcMain.handle('profiles:save-password', (event, { profileId, password } = {}) => {
  assertLocalSender(event);
  if (!validSessionId(profileId)) throw new Error('Invalid profile identifier.');
  if (typeof password !== 'string' || password.length > 4096) throw new Error('Password must be 4096 characters or fewer.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure password storage is not available on this device.');
  const secrets = readProfileSecrets();
  if (password) secrets[profileId] = safeStorage.encryptString(password).toString('base64');
  else delete secrets[profileId];
  writeProfileSecrets(secrets);
  return Boolean(password);
});

ipcMain.handle('profiles:delete-password', (event, profileId) => {
  assertLocalSender(event);
  if (!validSessionId(profileId)) return false;
  const secrets = readProfileSecrets();
  if (!(profileId in secrets)) return false;
  delete secrets[profileId];
  writeProfileSecrets(secrets);
  return true;
});

ipcMain.handle('profiles:copy-password', (event, { sourceId, targetId } = {}) => {
  assertLocalSender(event);
  if (!validSessionId(sourceId) || !validSessionId(targetId)) throw new Error('Invalid profile identifier.');
  const secrets = readProfileSecrets();
  if (typeof secrets[sourceId] !== 'string') return false;
  secrets[targetId] = secrets[sourceId];
  writeProfileSecrets(secrets);
  return true;
});

function savedLoginSecretKey(loginId) {
  return `saved-login:${loginId}`;
}

ipcMain.handle('saved-logins:get-password', (event, loginId) => {
  assertLocalSender(event);
  if (!validSessionId(loginId) || !safeStorage.isEncryptionAvailable()) return null;
  const encrypted = readProfileSecrets()[savedLoginSecretKey(loginId)];
  if (typeof encrypted !== 'string') return null;
  try { return safeStorage.decryptString(Buffer.from(encrypted, 'base64')); }
  catch { return null; }
});

ipcMain.handle('saved-logins:save-password', (event, { loginId, password } = {}) => {
  assertLocalSender(event);
  if (!validSessionId(loginId)) throw new Error('Invalid saved login identifier.');
  if (typeof password !== 'string' || password.length > 4096) throw new Error('Password must be 4096 characters or fewer.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure password storage is not available on this device.');
  const secrets = readProfileSecrets();
  if (password) secrets[savedLoginSecretKey(loginId)] = safeStorage.encryptString(password).toString('base64');
  else delete secrets[savedLoginSecretKey(loginId)];
  writeProfileSecrets(secrets);
  return Boolean(password);
});

ipcMain.handle('saved-logins:delete-password', (event, loginId) => {
  assertLocalSender(event);
  if (!validSessionId(loginId)) return false;
  const secrets = readProfileSecrets();
  const key = savedLoginSecretKey(loginId);
  if (!(key in secrets)) return false;
  delete secrets[key];
  writeProfileSecrets(secrets);
  return true;
});

ipcMain.handle('tab:menu', (event, { sessionId, canRestart, canSave }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId)) return;
  const item = (label, action, enabled = true) => ({
    label, enabled, click: () => sendSessionEvent(sessionId, 'tab-action', { action })
  });
  Menu.buildFromTemplate([
    item('Restart session', 'restart', canRestart === true),
    item('Duplicate session', 'duplicate'),
    item('Save as profile…', 'save', canSave !== false),
    { type: 'separator' },
    item('Close session', 'close')
  ]).popup({ window: mainWindow });
});

ipcMain.handle('serial:list', event => {
  assertLocalSender(event);
  return require('serialport').SerialPort.list();
});

ipcMain.handle('serial:connect', async (event, { sessionId, host, serial }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId) || !/^COM[1-9]\d{0,4}$/i.test(host)) throw new Error('Choose a valid COM port.');
  const { baudRate, dataBits, stopBits, parity, flow } = serial;
  if (!Number.isInteger(baudRate) || baudRate < 1 || baudRate > 4000000 ||
      ![5, 6, 7, 8].includes(dataBits) || ![1, 2].includes(stopBits) ||
      !['none', 'even', 'odd', 'mark', 'space'].includes(parity) ||
      !['none', 'hardware', 'software'].includes(flow)) throw new Error('Invalid serial settings.');
  const { SerialPort } = require('serialport');
  const { StringDecoder } = require('node:string_decoder');
  const stream = new SerialPort({ path: host, baudRate, dataBits, stopBits, parity,
    rtscts: flow === 'hardware', xon: flow === 'software', xoff: flow === 'software', autoOpen: false });
  const session = { host, port: baudRate, protocol: 'serial', stream, logStream: null,
    client: { end: () => { if (stream.isOpen) stream.close(() => {}); } } };
  const decoder = new StringDecoder('utf8');
  sessions.set(sessionId, session);
  const emit = (type, details) => { if (!session.detached) sendSessionEvent(sessionId, type, details); };
  stream.on('data', bytes => {
    const data = decoder.write(bytes);
    if (!data) return;
    session.logStream?.write(data);
    emit('data', { data });
  });
  stream.on('error', error => emit('error', { message: error.message }));
  stream.on('close', error => {
    session.logStream?.end(decoder.end());
    if (sessions.get(sessionId) === session) sessions.delete(sessionId);
    if (error) emit('error', { message: error.message });
    else emit('closed');
  });
  await new Promise((resolve, reject) => stream.open(error => error ? reject(error) : resolve())).catch(error => {
    if (sessions.get(sessionId) === session) sessions.delete(sessionId);
    throw error;
  });
  if (session.detached) { session.client.end(); return; }
  emit('connected', { host, port: baudRate, username: '' });
});

ipcMain.handle('telnet:connect', (event, request) => {
  assertLocalSender(event);
  const { sessionId, host, port, cols, rows, username, password } = request || {};
  if (!validSessionId(sessionId)) throw new Error('Invalid session identifier.');
  if (typeof host !== 'string' || !host.trim() || host.length > 253) throw new Error('Enter a valid host name or IP address.');
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) throw new Error('Port must be between 1 and 65535.');
  const net = require('node:net');
  const { TelnetProtocol } = require('./telnet.cjs');
  const { TelnetLogin } = require('./telnet-login.cjs');
  const client = new net.Socket();
  const session = { client, stream: client, protocol: 'telnet', logStream: null, host: host.trim(), port: numericPort, username: '' };
  sessions.set(sessionId, session);
  const emit = (type, details) => {
    if (!session.detached) sendSessionEvent(sessionId, type, details);
  };
  const protocol = new TelnetProtocol((bytes) => { if (!client.destroyed) client.write(bytes); }, (data) => {
    session.logStream?.write(data);
    emit('data', { data });
    session.telnetLogin?.feed(data);
  }, cols, rows);
  session.telnet = protocol;
  if (typeof username === 'string' && username && typeof password === 'string' && password && !/[\r\n]/.test(username + password)) {
    session.telnetLogin = new TelnetLogin(username, password, (value) => { if (!client.destroyed) client.write(protocol.encode(value)); });
  }
  return new Promise((resolve, reject) => {
    let settled = false, finished = false;
    client.setTimeout(20000);
    client.once('connect', () => {
      client.setTimeout(0);
      settled = true;
      emit('connected', { host: session.host, port: numericPort, username: '', protocol: 'telnet' });
      resolve({ connected: true });
    });
    client.on('data', (data) => protocol.feed(data));
    client.on('timeout', () => client.destroy(Object.assign(new Error('Connection timed out.'), { code: 'ETIMEDOUT' })));
    client.on('error', (error) => {
      if (finished) return;
      finished = true;
      session.telnetLogin?.cancel();
      session.logStream?.end();
      if (sessions.get(sessionId) === session) sessions.delete(sessionId);
      emit('error', { message: error.message, reconnectable: settled && ['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code) });
      if (!settled) { settled = true; reject(error); }
    });
    client.on('close', () => {
      if (finished) return;
      finished = true;
      session.telnetLogin?.cancel();
      protocol.end();
      session.logStream?.end();
      if (sessions.get(sessionId) === session) sessions.delete(sessionId);
      emit('closed');
      if (!settled) { settled = true; reject(new Error('Connection closed before it was established.')); }
    });
    client.connect(numericPort, session.host);
  });
});

ipcMain.handle('ssh:connect', async (event, request) => {
  assertLocalSender(event);
  const { Client } = require('ssh2');
  const { sessionId, host, port, username, authType, password, keyId, passphrase, cols, rows } = request || {};
  if (!validSessionId(sessionId)) throw new Error('Invalid session identifier.');
  if (typeof host !== 'string' || !host.trim() || host.length > 253) throw new Error('Enter a valid host name or IP address.');
  const sshUsername = typeof username === 'string' ? username.trim() : '';
  if (sshUsername.length > 128) throw new Error('User name must be 128 characters or fewer.');
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) throw new Error('Port must be between 1 and 65535.');
  if (!['interactive', 'agent', 'password', 'key'].includes(authType)) throw new Error('Choose a supported authentication method.');
  if (authType === 'password' && (typeof password !== 'string' || password.length === 0)) throw new Error('Enter the SSH password.');
  if (authType === 'key' && !privateKeys.has(keyId)) throw new Error('Select an SSH private key first.');

  const cleanHost = host.trim();
  const hostKeyId = `${cleanHost.toLowerCase()}:${numericPort}`;
  const client = new Client();
  const session = { client, stream: null, logStream: null, host: cleanHost, port: numericPort, username: sshUsername };
  sessions.set(sessionId, session);
  const emit = (type, details) => {
    if (!session.detached) sendSessionEvent(sessionId, type, details);
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let finished = false;
    const fail = (error) => {
      if (finished) return;
      finished = true;
      const message = session.authFailureMessage || error.message || String(error);
      const reconnectable = settled && (['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code) || /keepalive timeout/i.test(message));
      emit('error', { message, reconnectable });
      session.logStream?.end();
      session.authChallenge = null;
      if (sessions.get(sessionId) === session) sessions.delete(sessionId);
      client.end();
      if (!settled) { settled = true; reject(new Error(message)); }
    };

    client.on('error', fail);
    const askForAuthInput = (name, instructions, prompts, respond) => {
      const safePrompts = prompts.slice(0, 20).map((item) => ({
        prompt: String(item.prompt || '').slice(0, 2048),
        echo: Boolean(item.echo)
      }));
      if (!mainWindow || mainWindow.isDestroyed()) {
        respond(safePrompts.map(() => ''));
        return;
      }
      const challengeId = crypto.randomUUID();
      session.authChallenge = {
        id: challengeId,
        respond,
        promptCount: safePrompts.length
      };
      emit('auth-prompt', {
        challengeId,
        name: String(name || '').slice(0, 256),
        instructions: String(instructions || '').slice(0, 2048),
        prompts: safePrompts
      });
    };

    client.on('keyboard-interactive', (name, instructions, _language, prompts, finish) => {
      askForAuthInput(name, instructions, prompts, finish);
    });
    client.on('ready', () => {
      client.shell({ term: 'xterm-256color', cols: Number(cols) || 100, rows: Number(rows) || 30 }, (error, stream) => {
        if (error) { fail(error); return; }
        session.stream = stream;
        stream.on('data', (chunk) => {
          const data = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
          session.logStream?.write(data);
          emit('data', { data });
        });
        stream.stderr.on('data', (chunk) => {
          const data = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
          session.logStream?.write(data);
          emit('data', { data });
        });
        stream.on('close', () => {
          if (finished) return;
          finished = true;
          session.logStream?.end();
          if (sessions.get(sessionId) === session) sessions.delete(sessionId);
          emit('closed');
          client.end();
        });
        emit('connected', { host: cleanHost, port: numericPort, username: session.username || sshUsername });
        if (!settled) { settled = true; resolve({ connected: true }); }
      });
    });

    client.on('close', () => {
      if (finished) return;
      finished = true;
      session.logStream?.end();
      session.authChallenge = null;
      if (sessions.get(sessionId) === session) sessions.delete(sessionId);
      emit('closed');
      if (!settled) { settled = true; reject(new Error('Connection closed before authentication completed.')); }
    });

    const config = {
      host: cleanHost,
      port: numericPort,
      username: sshUsername,
      readyTimeout: 20000,
      keepaliveInterval: 0,
      hostHash: 'sha256',
      tryKeyboard: true,
      hostVerifier: (fingerprintHex, callback) => {
        const fingerprint = `SHA256:${Buffer.from(fingerprintHex, 'hex').toString('base64').replace(/=+$/, '')}`;
        const trusted = knownHosts[hostKeyId];
        if (trusted === fingerprint) { callback(true); return; }

        dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: trusted ? 'SSH host key changed' : 'Trust this SSH server?',
          message: trusted
            ? `The SSH host key for ${cleanHost}:${numericPort} has changed.`
            : `This is the first connection to ${cleanHost}:${numericPort}. Verify its fingerprint with the server administrator before trusting it.`,
          detail: `${trusted ? `Previously trusted: ${trusted}\n\n` : ''}Presented fingerprint: ${fingerprint}`,
          buttons: ['Trust and remember', 'Trust once', 'Cancel'],
          defaultId: 2,
          cancelId: 2,
          noLink: true
        }).then(({ response }) => {
          if (response === 0) {
            knownHosts[hostKeyId] = fingerprint;
            saveKnownHosts();
          }
          callback(response === 0 || response === 1);
        }).catch(() => callback(false));
      }
    };

    if (authType === 'password') config.password = password;
    else if (authType === 'key') {
      try {
        config.privateKey = fs.readFileSync(privateKeys.get(keyId));
        if (passphrase) config.passphrase = passphrase;
      } catch (error) { fail(new Error(`Could not read the selected private key: ${error.message}`)); return; }
    } else if (authType === 'agent') {
      config.agent = process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined);
      if (!config.agent) {
        fail(new Error('No SSH agent is available. Start an SSH agent or choose a private key/password.'));
        return;
      }
    }
    if (authType === 'interactive') {
      let username = sshUsername;
      let startedAuth = false;
      config.authHandler = (methodsLeft, _partialSuccess, nextAuth) => {
        if (!startedAuth) {
          startedAuth = true;
          if (username) return { type: 'none', username };
          askForAuthInput('SSH login', 'Enter the account for this device.', [
            { prompt: 'Username: ', echo: true }
          ], (responses) => {
            username = responses[0];
            session.username = username;
            nextAuth({ type: 'none', username });
          });
          return;
        }
        const methods = Array.isArray(methodsLeft) ? methodsLeft : [];
        if (methods.includes('keyboard-interactive')) {
          return {
            type: 'keyboard-interactive',
            username,
            prompt: (name, instructions, _language, prompts, finish) => {
              askForAuthInput(name, instructions, prompts, finish);
            }
          };
        }
        if (methods.includes('password')) {
          if (!username) {
            session.authFailureMessage = 'This SSH server requires a user name for password authentication. Enter it in the optional Username field and connect again.';
            return false;
          }
          askForAuthInput('SSH login', '', [
            { prompt: 'Password: ', echo: false }
          ], (responses) => nextAuth({ type: 'password', username, password: responses[0] }));
          return;
        }
        return false;
      };
    }
    client.connect(config);
  });
});

ipcMain.handle('ssh:write', (event, { sessionId, data }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId) || typeof data !== 'string' || data.length > 100000) return false;
  const session = sessions.get(sessionId);
  const stream = session?.stream;
  if (!stream || stream.destroyed) return false;
  if (session.telnet) session.telnetLogin?.cancel();
  return stream.write(session.telnet ? session.telnet.encode(data) : data);
});

ipcMain.handle('clipboard:read-text', (event) => {
  assertLocalSender(event);
  return clipboard.readText('clipboard');
});

ipcMain.handle('clipboard:write-text', (event, text) => {
  assertLocalSender(event);
  if (typeof text !== 'string' || text.length > 10_000_000) {
    throw new Error('Clipboard text must be a string up to 10 MB.');
  }
  clipboard.writeText(text, 'clipboard');
  return true;
});

ipcMain.handle('ssh:auth-response', (event, { sessionId, challengeId, responses }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId) || typeof challengeId !== 'string' || !Array.isArray(responses)) return false;
  const challenge = sessions.get(sessionId)?.authChallenge;
  if (!challenge || challenge.id !== challengeId || responses.length !== challenge.promptCount || responses.length > 20) return false;
  if (responses.some((value) => typeof value !== 'string' || value.length > 4096)) return false;
  sessions.get(sessionId).authChallenge = null;
  challenge.respond(responses);
  return true;
});

ipcMain.handle('ssh:resize', (event, { sessionId, cols, rows }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId)) return false;
  const session = sessions.get(sessionId);
  const stream = session?.stream;
  if (!stream || stream.destroyed) return false;
  const safeCols = Math.min(500, Math.max(20, Number(cols) || 80));
  const safeRows = Math.min(300, Math.max(5, Number(rows) || 24));
  if (session.telnet) session.telnet.windowSize(safeCols, safeRows);
  else if (session.protocol !== 'serial') stream.setWindow(safeRows, safeCols, safeRows * 20, safeCols * 9);
  return true;
});

ipcMain.handle('ssh:disconnect', async (event, { sessionId }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId)) return false;
  const session = sessions.get(sessionId);
  if (!session) return false;
  session.logStream?.end();
  session.detached = true;
  sessions.delete(sessionId);
  if (session.protocol === 'serial' && session.stream.isOpen) {
    await new Promise(resolve => session.stream.close(resolve));
  } else session.client.end();
  return true;
});

ipcMain.handle('logging:start', async (event, { sessionId }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId)) throw new Error('Invalid session identifier.');
  const session = sessions.get(sessionId);
  if (!session?.stream) throw new Error('Connect to a server before starting a log.');
  if (session.logStream) return { started: true, path: session.logPath };

  const safeHost = session.host.replace(/[^a-z0-9.-]/gi, '_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save session log',
    defaultPath: path.join(app.getPath('documents'), `nodebox-${safeHost}-${stamp}.log`),
    filters: [{ name: 'Log files', extensions: ['log', 'txt'] }]
  });
  if (result.canceled || !result.filePath) return { started: false };

  const logStream = fs.createWriteStream(result.filePath, { flags: 'w' });
  session.logStream = logStream;
  session.logPath = result.filePath;
  logStream.write(`# Nodebox session log\n# Host: ${session.host}:${session.port}\n# Started: ${new Date().toISOString()}\n# Raw terminal output; ANSI escape sequences may be present.\n\n`);
  return { started: true, path: result.filePath };
});

ipcMain.handle('logging:stop', (event, { sessionId }) => {
  assertLocalSender(event);
  if (!validSessionId(sessionId)) return false;
  const session = sessions.get(sessionId);
  if (!session?.logStream) return false;
  session.logStream.end();
  session.logStream = null;
  const logPath = session.logPath;
  session.logPath = null;
  return { stopped: true, path: logPath };
});

ipcMain.handle('app:open-log-folder', async (event, filePath) => {
  assertLocalSender(event);
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return false;
  const { shell } = require('electron');
  await shell.showItemInFolder(filePath);
  return true;
});
