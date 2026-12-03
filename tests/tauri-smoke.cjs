// Run against the Windows release executable with an isolated WebView profile.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { generateKeyPairSync, createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Server, utils } = require('ssh2');

async function listen(server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

async function until(get, label) {
  for (let i = 0; i < 200; i++) {
    const value = await get();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + label);
}

async function test() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nodebox-smoke-'));
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const fingerprint = 'SHA256:' + createHash('sha256').update(utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');
  const password = randomUUID();
  const loginId = randomUUID();
  const ssh = new Server({ hostKeys: [privateKey] }, client => {
    client.on('error', () => {});
    client.on('authentication', auth => {
      if (auth.method === 'password' && auth.username === 'fixture' && auth.password === password) auth.accept();
      else auth.reject(['password']);
    });
    client.on('ready', () => client.on('session', accept => {
      accept().on('pty', allow => allow?.()).on('shell', allow => {
        const stream = allow();
        stream.on('data', data => stream.write(data));
      });
    }));
  });
  const telnet = net.createServer(socket => socket.pipe(socket));
  const portProbe = net.createServer();
  let child;
  let ws;
  try {
    const sshPort = await listen(ssh);
    const telnetPort = await listen(telnet);
    const debugPort = await listen(portProbe);
    await new Promise(resolve => portProbe.close(resolve));
    const profileDir = path.join(temp, 'nodebox');
    await fs.mkdir(profileDir);
    await fs.writeFile(path.join(temp, 'fixture.html'), '<title>Migration fixture</title>');
    const fixture = path.join(temp, 'fixture.cjs');
    await fs.writeFile(fixture, `
      const { app, BrowserWindow, safeStorage } = require('electron');
      const path = require('node:path');
      const fs = require('node:fs/promises');
      app.setPath('userData', process.env.NODEBOX_FIXTURE_PROFILE);
      app.whenReady().then(async () => {
        const win = new BrowserWindow({ show: false });
        await win.loadFile(path.join(__dirname, 'fixture.html'));
        const id = process.env.NODEBOX_FIXTURE_LOGIN;
        const login = JSON.stringify([{ id, name:'Migration fixture', username:'fixture' }]);
        await win.webContents.executeJavaScript('localStorage.setItem("nodebox.saved-logins",' + JSON.stringify(login) + ')');
        win.webContents.session.flushStorageData();
        await fs.writeFile(path.join(app.getPath('userData'),'profile-secrets.json'), JSON.stringify({['saved-login:'+id]:safeStorage.encryptString(process.env.NODEBOX_FIXTURE_SECRET).toString('base64')}));
        app.quit();
      }).catch(() => app.exit(1));
    `);
    const maker = spawn(require('electron'), [fixture], { windowsHide: true,
      env: { ...process.env, NODEBOX_FIXTURE_PROFILE:profileDir, NODEBOX_FIXTURE_SECRET:password, NODEBOX_FIXTURE_LOGIN:loginId } });
    assert.equal(await new Promise((resolve,reject) => maker.once('exit',resolve).once('error',reject)), 0, 'Electron fixture creation');
    await fs.writeFile(path.join(temp, 'nodebox', 'known-hosts.json'), JSON.stringify({['127.0.0.1:' + sshPort]: fingerprint}));
    child = spawn(path.resolve(process.argv[2] || path.join(__dirname, '../src-tauri/target/release/nodebox-desktop.exe')), [], {
      windowsHide: true,
      env: { ...process.env, APPDATA: temp, WEBVIEW2_USER_DATA_FOLDER: path.join(temp, 'wv'),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + debugPort }
    });
    const target = await until(async () => {
      if (child.exitCode !== null) throw new Error('Application exited: ' + child.exitCode);
      try { return (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find(p => p.type === 'page' && p.url.includes('tauri.localhost')); }
      catch { return false; }
    }, 'WebView');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let sequence = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    };
    async function evaluate(expression) {
      const id = ++sequence;
      const timer = AbortSignal.timeout(15000);
      const response = await new Promise((resolve, reject) => {
        timer.addEventListener('abort', () => reject(new Error('WebView operation timed out')), { once: true });
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      });
      if (response.error || response.result.exceptionDetails) throw new Error(response.result?.exceptionDetails?.exception?.description || 'WebView evaluation failed');
      return response.result.result.value;
    }
    await until(() => evaluate('Boolean(window.nodebox && document.querySelector("#host"))'), 'Nodebox UI');
    await evaluate('document.querySelector("#importElectron").click();true');
    await until(async () => {
      try { return await evaluate('Boolean(localStorage.getItem("nodebox.saved-logins"))'); } catch { return false; }
    }, 'saved login migration');
    try {
      assert.equal(await evaluate('window.nodebox.getSavedLoginPassword(' + JSON.stringify(loginId) + ').then(v=>v===' + JSON.stringify(password) + ')'), true);
    } finally { await evaluate('window.nodebox.deleteSavedLoginPassword(' + JSON.stringify(loginId) + ')'); }
    console.log('Electron profile and protected password import passed.');
    const ports = await evaluate('window.nodebox.listSerial()');
    assert.ok(Array.isArray(ports) && ports.every(p => typeof p.path === 'string'));
    console.log('Serial enumeration passed (' + ports.length + ' ports).');
    for (const [protocol, port] of [['ssh', sshPort], ['telnet', telnetPort]]) {
      const status = await evaluate('document.querySelector("#statusText").textContent');
      assert.ok(status);
      await evaluate('(async()=>{window.smokeOutput=""; window.smokeOff=await window.__TAURI__.event.listen("session-event",({payload})=>{ if(payload.type==="connected")window.smokeId=payload.sessionId; if(payload.type==="data")window.smokeOutput+=new TextDecoder().decode(Uint8Array.from(payload.bytes)); });return true;})()');
      await evaluate('document.querySelector("#protocol").value=' + JSON.stringify(protocol) + ';document.querySelector("#protocol").dispatchEvent(new Event("change"));document.querySelector("#host").value="127.0.0.1";document.querySelector("#port").value=' + port + ';document.querySelector("#username").value="fixture";document.querySelector("#authType").value="password";document.querySelector("#password").value=' + JSON.stringify(password) + ';document.querySelector("#host").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));true');
      await until(() => evaluate('document.querySelector("#statusText").textContent.includes(' + JSON.stringify(':' + port) + ') && document.querySelector("#statusText").textContent.startsWith("Connected")'), protocol + ' login');
      const id = await evaluate('window.smokeId');
      assert.ok(id, 'active session ID');
      const sample = 'Nodebox-é-' + randomUUID();
      await evaluate('window.nodebox.write(' + JSON.stringify(id) + ',' + JSON.stringify(sample) + ')');
      await until(() => evaluate('window.smokeOutput.includes(' + JSON.stringify(sample) + ')'), protocol + ' terminal echo');
      await evaluate('window.smokeOff();window.nodebox.disconnect(' + JSON.stringify(id) + ')');
      console.log(protocol.toUpperCase() + ' UI login and UTF-8 round trip passed.');
    }
    const interactiveId = randomUUID();
    await evaluate('(async ({id,port,password})=>{const prompts=[];const off=await window.__TAURI__.event.listen("session-event",({payload})=>{if(payload.sessionId===id && payload.type==="auth-prompt"){prompts.push(payload.prompts[0].echo);window.nodebox.respondAuth(id,payload.challengeId,[payload.prompts[0].echo?"fixture":password]);}});try{await window.nodebox.connect({sessionId:id,host:"127.0.0.1",port,username:"",authType:"interactive"});if(JSON.stringify(prompts)!=="[true,false]")throw new Error("Unexpected authentication prompt sequence");}finally{off();await window.nodebox.disconnect(id);}})(' + JSON.stringify({id:interactiveId,port:sshPort,password}) + ')');
    console.log('Interactive SSH username and hidden password prompts passed.');
  } finally {
    ws?.close();
    if (child && child.exitCode === null) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await stopped;
    }
    ssh.close();
    telnet.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
test().catch(error => { console.error(error.message); process.exitCode = 1; });
