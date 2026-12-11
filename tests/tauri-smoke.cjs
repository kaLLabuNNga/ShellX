// Run against the Windows release executable with an isolated WebView profile.
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { generateKeyPairSync, createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Server, AgentProtocol, utils } = require('ssh2');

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
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellx-smoke-'));
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const fingerprint = 'SHA256:' + createHash('sha256').update(utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');
  const password = randomUUID();
  const identity = utils.parseKey(utils.generateKeyPairSync('ed25519').private);
  const agentSocket = process.platform === 'win32' ? String.raw`\\.\pipe\shellx-test-` + randomUUID() : path.join(temp, 'agent.sock');
  const agent = net.createServer(socket => {
    const protocol = new AgentProtocol(false);
    protocol.on('identities', req => protocol.getIdentitiesReply(req, [identity]));
    protocol.on('sign', (req, key, data, flags) => protocol.signReply(req, identity.sign(data, flags.hash)));
    socket.pipe(protocol).pipe(socket);
  });
  const otp = '639142';
  let authAttempts = 0;
  const negotiated = [];
  const acceptTestClient = client => {
    client.on('handshake', result => negotiated.push(result.kex));
    client.on('error', () => {});
    let signed = false;
    client.on('authentication', auth => {
      authAttempts++;
      if (auth.username === 'mfa') {
        if (auth.method === 'publickey' && auth.key.data.equals(identity.getPublicSSH())) {
          if (!auth.signature) return auth.accept();
          if (identity.verify(auth.blob, auth.signature) === true) {
            signed = true;
            return auth.reject(['keyboard-interactive'], true);
          }
        }
        if (signed && auth.method === 'keyboard-interactive') {
          return auth.prompt([{prompt:'Verification code: ', echo:false}], answers => {
            if (answers[0] === otp) auth.accept(); else auth.reject();
          });
        }
        return auth.reject(['publickey']);
      }
      if (auth.method === 'password' && auth.username === 'fixture' && auth.password === password) auth.accept();
      else auth.reject(['password']);
    });
    client.on('ready', () => client.on('session', accept => {
      accept().on('pty', allow => allow?.()).on('shell', allow => {
        const stream = allow();
        stream.on('data', data => stream.write(data));
      });
    }));
  };
  const ssh = new Server({ hostKeys: [privateKey], algorithms: { kex: ['diffie-hellman-group14-sha1', 'diffie-hellman-group14-sha256'] } }, acceptTestClient);
  const legacy = new Server({ hostKeys: [privateKey], algorithms: { kex: ['diffie-hellman-group14-sha1'] } }, acceptTestClient);
  const telnetClients = [];
  const telnet = net.createServer(socket => {
    telnetClients.push(socket);
    socket.on('error', error => { if (error.code !== 'ECONNRESET') throw error; });
    socket.pipe(socket);
  });
  const portProbe = net.createServer();
  let rememberedTestTarget;
  let child;
  let ws;
  try {
    await new Promise((resolve, reject) => agent.once('error', reject).listen(agentSocket, resolve));
    const legacyPort = await listen(legacy);
    const sshPort = await listen(ssh);
    const telnetPort = await listen(telnet);
    const debugPort = await listen(portProbe);
    await new Promise(resolve => portProbe.close(resolve));
    const profileDir = path.join(temp, 'shellx');
    await fs.mkdir(profileDir);
    await fs.writeFile(path.join(temp, 'shellx', 'known-hosts.json'), JSON.stringify({['127.0.0.1:' + sshPort]: fingerprint, ['127.0.0.1:' + legacyPort]: fingerprint}));
    child = spawn(path.resolve(process.argv[2] || path.join(__dirname, '../src-tauri/target/release/shellx-desktop.exe')), [], {
      windowsHide: true,
      env: { ...process.env, APPDATA: temp, SSH_AUTH_SOCK: agentSocket, WEBVIEW2_USER_DATA_FOLDER: path.join(temp, 'wv'),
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
    async function send(method, params) {
      const id = ++sequence;
      const timer = AbortSignal.timeout(15000);
      const response = await new Promise((resolve, reject) => {
        timer.addEventListener('abort', () => reject(new Error('WebView operation timed out')), { once: true });
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
      if (response.error || response.result.exceptionDetails) throw new Error(response.result?.exceptionDetails?.exception?.description || 'WebView evaluation failed');
      return response.result;
    }
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
      return result.result.value;
    }
    await until(() => evaluate('Boolean(window.shellx && document.querySelector("#openTerminalSettings")?.onclick)'), 'ShellX UI');
    assert.ok(await evaluate(`(() => {
      const settings = document.querySelector('#settingsDialog');
      const panelTitle = document.querySelector('#managerTitle').textContent;
      document.querySelector('#openSettings').click();
      if (!settings.matches(':modal') || document.querySelector('#managerTitle').textContent !== panelTitle) return false;
      const visiblePanel = () => [...settings.querySelectorAll('[role="tabpanel"]:not([hidden])')].map(panel => panel.id).join(',');
      if (visiblePanel() !== 'settingsAppearance') return false;
      const appearance = document.querySelector('#settingsAppearanceTab');
      appearance.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}));
      if (visiblePanel() !== 'settingsTerminal' || document.activeElement.id !== 'settingsTerminalTab') return false;
      document.querySelector('#openTerminalSettings').click();
      const terminal = document.querySelector('#terminalSettings');
      if (!terminal.matches(':modal')) return false;
      terminal.close();
      document.querySelector('#settingsConnectionsTab').click();
      const manageLogins = document.querySelector('#openSettingsLogins');
      manageLogins.focus();
      manageLogins.click();
      const logins = document.querySelector('#savedLoginsDialog');
      if (!logins.matches(':modal') || !settings.matches(':modal')) return false;
      document.querySelector('#closeSavedLogins').click();
      if (logins.open || document.activeElement !== manageLogins) return false;
      document.querySelector('#settingsLoggingTab').click();
      if (visiblePanel() !== 'settingsLogging' || document.querySelector('#settingsLoggingTab').getAttribute('aria-selected') !== 'true') return false;
      settings.querySelector('button').click();
      const toggle = document.querySelector('#openSessionActions');
      const actions = document.querySelector('#sessionActions');
      toggle.click();
      if (!actions.hidden || toggle.getAttribute('aria-expanded') !== 'false' || localStorage.getItem('shellx.session-actions-expanded') !== 'false') return false;
      toggle.click();
      return !settings.open && !actions.hidden && document.querySelectorAll('.side-rail .rail-icon').length === 3;
    })()`), 'settings dialog, collapsible session actions and rail icons');
    await evaluate(`document.querySelector('#openSettings').click(); document.querySelector('#settingsUpdatesTab').click();`);
    const runningVersion = await evaluate('window.__TAURI__.app.getVersion()');
    const versionLabel = () => evaluate(`document.querySelector('#runningVersion').checkVisibility() && document.querySelector('#runningVersion').textContent`);
    await until(async () => await versionLabel() === `ShellX ${runningVersion}`, 'running version in Updates');
    await until(() => evaluate(`!document.querySelector('#checkForUpdates').disabled`), 'initial update check settled');
    await evaluate(`(() => {
      const originalCheck = window.shellx.checkForUpdate;
      window.shellx.checkForUpdate = async () => { throw new Error('Offline test'); };
      document.querySelector('#checkForUpdates').click();
      window.restoreUpdateCheck = () => { window.shellx.checkForUpdate = originalCheck; };
    })()`);
    await until(() => evaluate(`document.querySelector('#updateStatus').textContent.startsWith('Could not check')`), 'offline update check');
    assert.equal(await versionLabel(), `ShellX ${runningVersion}`);
    await evaluate(`window.shellx.checkForUpdate = async () => ({ version: '999.0.0', close: async () => {} }); document.querySelector('#checkForUpdates').click();`);
    await until(() => evaluate(`document.querySelector('#updateAvailable').checkVisibility()`), 'available update next to the running version');
    assert.equal(await evaluate(`document.querySelector('#updateVersion').textContent`), 'ShellX 999.0.0 is available');
    assert.equal(await versionLabel(), `ShellX ${runningVersion}`);
    await evaluate(`window.restoreUpdateCheck(); delete window.restoreUpdateCheck; document.querySelector('#settingsDialog').close();`);
    console.log('Updates shows the running version offline and alongside an available update.');
    assert.ok(await evaluate(`(() => {
      document.querySelector('#openBackupExport').click();
      const dlg = document.querySelector('#backupDialog');
      if (!dlg.open || !document.querySelector('#backupPasswordFields').hidden) return false;
      document.querySelector('#backupEncrypted').click();
      const visible = !document.querySelector('#backupPasswordFields').hidden;
      document.querySelector('#backupCancel').click();
      return visible && !dlg.open;
    })()`), 'backup dialog and password mode');
    await evaluate('localStorage.setItem("shellx.profiles",JSON.stringify([{id:crypto.randomUUID(),name:"Test router",logMode:"always",logFolder:' + JSON.stringify(profileDir) + ',host:"127.0.0.1",protocol:"telnet",port:' + telnetPort + '}]));localStorage.setItem("shellx.commands",JSON.stringify([{id:crypto.randomUUID(),name:"Version",command:"show version"}]));true');
    await evaluate('document.querySelector("#openTerminalSettings").click();true');
    assert.ok(await evaluate(`['body', '.topbar', '#terminalSettings', '#terminalSettings [name=fontSize]'].every(selector =>
      !document.querySelector(selector).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))`));
    const customize = async (name, value) => evaluate(`(() => {
      const field = document.querySelector('#terminalSettings [name=' + ${JSON.stringify(name)} + ']');
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event('input',{bubbles:true}));
      return field.value;
    })()`);
    assert.equal(await evaluate('document.querySelector("#terminalSettings pre") === null'), true);
    assert.equal(await customize('fontSize','18'), '18');
    await evaluate('document.querySelector("[name=findKey]").click();document.querySelector("[name=findKey]").dispatchEvent(new KeyboardEvent("keydown",{key:"k",altKey:true,shiftKey:true,bubbles:true,cancelable:true}));true');
    await evaluate('document.querySelector("#terminalSettings form").requestSubmit();true');
    assert.ok(await evaluate(`(() => {
      const rail=document.querySelector('.side-rail'), commands=document.querySelector('#openCommands'), transfer=new DataTransfer();
      if (![...rail.children].every(b=>b.draggable)) return false;
      commands.dispatchEvent(new DragEvent('dragstart',{dataTransfer:transfer}));
      rail.firstElementChild.dispatchEvent(new DragEvent('dragover',{clientY:0,cancelable:true}));
      commands.dispatchEvent(new DragEvent('dragend'));
      return rail.firstElementChild===commands;
    })()`));
    await evaluate('window.beforeReload=true;setTimeout(()=>location.reload(),0);true');
    await until(async () => {
      try { return await evaluate('!window.beforeReload && document.querySelector("#openTerminalSettings")?.onclick && !document.querySelector("#terminalSettings").open && !!window.shellx'); } catch { return false; }
    }, 'terminal settings reload');
    await evaluate('document.querySelector("#openTerminalSettings").click();true');
    assert.equal(await evaluate('document.querySelector(".side-rail").firstElementChild.id'), 'openCommands');
    assert.ok(await evaluate(`(() => {
      const address = document.querySelector('#profileList .profile-address');
      const original = address.textContent;
      address.textContent = '192.168.200.233';
      const range = document.createRange();
      range.selectNodeContents(address);
      const bounds = range.getBoundingClientRect();
      const fits = range.getClientRects().length === 1 && bounds.right <= address.getBoundingClientRect().right + 1;
      address.textContent = original;
      return fits;
    })()`), 'long IPv4 address fits on one line');
    assert.equal(await evaluate('document.querySelector("#terminalSettings [name=fontSize]").value'), '18');
    await evaluate('document.querySelector("#terminalSettings [data-reset]").click();document.querySelector("#terminalSettings [data-cancel]").click();true');
    console.log('Terminal settings persistence and cancellation passed.');
    await evaluate('let theme=document.querySelector("#shellxTheme");theme.value="light";theme.dispatchEvent(new Event("change"));true');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#app")).backgroundColor'), 'rgb(255, 255, 255)');
    await evaluate('document.querySelector("#openSyntaxSettings").click();document.querySelector("#addMatch").click();document.querySelector("#customMatches input").value="Uplink [A]";document.querySelector("#syntaxSettings form").requestSubmit();true');
    assert.equal(await evaluate('JSON.parse(localStorage.getItem("shellx.terminal-settings")).customRules[0].text'), 'Uplink [A]');
    assert.ok(await evaluate('[".topbar","#terminalSettings","#syntaxSettings","#openConnectionOptions","#shellxTheme"].every(selector=>parseInt(getComputedStyle(document.querySelector(selector)).backgroundColor.match(/[0-9]+/)[0])>210)'));
    console.log('Light theme, shortcut recording and custom syntax editor passed.');
    await evaluate(`(() => {
      window.originalCopyProfilePassword = window.shellx.copyProfilePassword;
      window.shellx.copyProfilePassword = async () => { throw new Error('Credential storage unavailable'); };
    })()`);
    for (const [selector, first] of [['#profileList .profile-item','Connect'], ['#commandList .command-item','Run']]) {
      if (first === 'Run') await evaluate('document.querySelector("#openCommands").click()');
      const labels = await evaluate(`(() => {
        const row = document.querySelector(${JSON.stringify(selector)});
        const prevented = !row.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
        if (!prevented) throw new Error('WebView menu was not suppressed');
        const items = [...document.querySelectorAll('.manager-context-menu:popover-open button')];
        items.find(b => b.textContent === 'Duplicate').click();
        return items.map(b => b.textContent);
      })()`);
      assert.deepEqual(labels, [first,'Edit','Duplicate','Delete']);
      await until(async () => {
        const result = await evaluate(`({ count: document.querySelectorAll(${JSON.stringify(selector)}).length, error: document.querySelector('#toast.visible')?.textContent })`);
        if (result.error?.startsWith('Could not duplicate')) throw new Error(result.error);
        return result.count === 2;
      }, `duplicate ${first === 'Run' ? 'command' : 'profile'} from menu`);
    }
    await evaluate('window.shellx.copyProfilePassword=window.originalCopyProfilePassword;delete window.originalCopyProfilePassword');
    console.log('Saved profile and command context menus passed.');
    assert.ok(await evaluate(`(() => {
      const field = document.querySelector('#host'), list = document.querySelector('#hostMatches');
      field.focus();
      if (!list.hidden) return false;
      field.value = 'Test router';
      field.dispatchEvent(new Event('input'));
      if (list.hidden || !list.children.length || field.hasAttribute('aria-activedescendant')) return false;
      field.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}));
      if (list.firstChild.getAttribute('aria-selected') !== 'true') return false;
      field.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      field.value = '';
      return list.hidden;
    })()`));

    const ports = await evaluate('window.shellx.listSerial()');
    assert.ok(Array.isArray(ports) && ports.every(p => typeof p.path === 'string'));
    console.log('Serial enumeration passed (' + ports.length + ' ports).');
    await evaluate('window.shellx.pickLogFolder=async()=>'+JSON.stringify(temp)+';document.querySelector("#browseDefaultLog").click();true');
    await until(() => evaluate('document.querySelector("#defaultLogFolder").value === '+JSON.stringify(temp)), 'default log folder');
    assert.equal(await evaluate('document.querySelector("#autoLogEnabled").checked'), false);
    await evaluate('document.querySelector("#globalLogging").click();true');
    assert.equal(await evaluate('document.querySelector("#autoLogEnabled").checked'), true);
    const legacyRequest = {sessionId:randomUUID(), host:'127.0.0.1', port:legacyPort, username:'fixture', authType:'password', password};
    assert.equal(await evaluate('window.shellx.connect('+JSON.stringify(legacyRequest)+').then(()=>true,e=>String(e))'), true);
    await evaluate('window.shellx.disconnect('+JSON.stringify(legacyRequest.sessionId)+')');
    assert.equal(negotiated.at(-1), 'diffie-hellman-group14-sha1');
    for (const [protocol, port, trigger] of [['ssh', sshPort, 'enter'], ['telnet', telnetPort, 'button'], ['telnet', telnetPort, 'profile']]) {
      if (trigger === 'button') {
        await evaluate('document.querySelector("#autoLogEnabled").click();true');
        assert.equal(await evaluate('document.querySelector("#globalLogging").getAttribute("aria-pressed")'), 'false');
      }
      const status = await evaluate('document.querySelector("#statusText").textContent');
      assert.ok(status);
      await evaluate('(async()=>{window.smokeOutput=""; window.smokeOff=await window.__TAURI__.event.listen("session-event",({payload})=>{ if(payload.type==="connected")window.smokeId=payload.sessionId; if(payload.type==="data")window.smokeOutput+=new TextDecoder().decode(Uint8Array.from(payload.bytes)); });return true;})()');
      if (trigger === 'profile') {
        await evaluate('document.querySelector("#host").value="next-device";document.querySelector("#profileList .profile-connect").click();true');
      } else {
        await evaluate('document.querySelector("#protocol").value=' + JSON.stringify(protocol) + ';document.querySelector("#protocol").dispatchEvent(new Event("change"));document.querySelector("#host").value="127.0.0.1";document.querySelector("#port").value=' + port + ';document.querySelector("#username").value="fixture";document.querySelector("#authType").value="password";document.querySelector("#password").value=' + JSON.stringify(password) + ';true');
        await evaluate(trigger === 'enter' ? 'document.querySelector("#host").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));true' : 'document.querySelector("#quickConnect").click();true');
      }
      assert.equal(await evaluate('document.querySelector("#host").value'), trigger === 'profile' ? 'next-device' : '');
      await until(() => evaluate('document.querySelector("#statusText").textContent.includes(' + JSON.stringify(':' + port) + ') && document.querySelector("#statusText").textContent.startsWith("Connected")'), protocol + ' login');
      if (protocol === 'ssh') assert.equal(negotiated.at(-1), 'diffie-hellman-group14-sha256');
      assert.equal(await evaluate('getComputedStyle(document.querySelector(".terminal-pane.active .xterm-rows")).fontSize'), '18px');
      await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"k",altKey:true,shiftKey:true,bubbles:true}));true');
      assert.ok(await evaluate('!document.querySelector("#terminalFind").classList.contains("hidden")'));
      await evaluate('document.querySelector("#findClose").click();true');
      const id = await evaluate('window.smokeId');
      assert.ok(id, 'active session ID');
      const sample = 'ShellX-é-' + randomUUID();
      await evaluate('window.shellx.write(' + JSON.stringify(id) + ',' + JSON.stringify(sample) + ')');
      await until(() => evaluate('window.smokeOutput.includes(' + JSON.stringify(sample) + ')'), protocol + ' terminal echo');
      assert.equal(await evaluate('document.querySelector("#logging").classList.contains("recording")'), trigger !== 'button');
      if (trigger !== 'button') {
        const folder = trigger === 'profile' ? profileDir : temp;
        const logs = (await fs.readdir(folder)).filter(f => f.endsWith('.log'));
        assert.equal(logs.length, 1);
        assert.ok(logs[0].startsWith(trigger === 'profile' ? 'Test router_' : '127.0.0.1_'));
        const output = await fs.readFile(path.join(folder,logs[0]), 'utf8');
        assert.ok(output.includes(sample) && !output.includes(password));
        await evaluate('document.querySelector("#logging").click();true');
        await until(() => evaluate('!document.querySelector("#logging").classList.contains("recording")'), 'manual stop');
      }
      await evaluate('window.shellx.saveTerminalOutput=async(name,text)=>{window.lastExport={name,text};return true};true');
      await until(async () => {
        await evaluate('document.querySelector(".tab.active").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));[...document.querySelectorAll(".manager-context-menu:popover-open button")].find(b=>b.textContent==="Save terminal output…").click();true');
        return evaluate('window.lastExport?.name.endsWith(".txt") && window.lastExport.text.includes(' + JSON.stringify(sample) + ')');
      }, 'terminal text export');
      if (trigger === 'button') {
        const tabCount = await evaluate('document.querySelectorAll(".tab").length');
        await evaluate(`(() => {
          document.querySelector('.tab.active').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
          [...document.querySelectorAll('.manager-context-menu:popover-open button')].find(button => button.textContent === 'Duplicate session').click();
        })()`);
        const duplicateId = await until(() => evaluate(`window.smokeId !== ${JSON.stringify(id)} && window.smokeId`), 'duplicate terminal connects');
        assert.equal(await evaluate('document.querySelectorAll(".tab").length'), tabCount + 1);
        const duplicateSample = 'Duplicate-' + randomUUID();
        await evaluate('window.shellx.write(' + JSON.stringify(duplicateId) + ',' + JSON.stringify(duplicateSample) + ')');
        await until(() => evaluate('window.smokeOutput.includes(' + JSON.stringify(duplicateSample) + ')'), 'duplicate terminal echo');
        await evaluate('document.querySelector(".tab.active .tab-close").click()');
        console.log('Duplicated Telnet session connected and echoed independently.');
      }
      await evaluate('window.smokeOff();window.shellx.disconnect(' + JSON.stringify(id) + ')');
      console.log(protocol.toUpperCase() + ' UI login and UTF-8 round trip passed.');
    }
    await evaluate('document.querySelector("#globalLogging").click();document.querySelector("#profileList .profile-action").click();true');
    await until(() => evaluate('document.querySelector("#profileName").checkVisibility()'), 'profile editor ready for pointer input');
    const coords = await evaluate(`(() => {
      window.shellx.writeClipboardText = async text => { window.copiedSelection = text; };
      const field = document.querySelector('#profileName');
      field.value = 'Selection test';
      field.scrollIntoView({block:'nearest'});
      const bounds = field.getBoundingClientRect();
      return {x:Math.ceil(bounds.left+parseFloat(getComputedStyle(field).paddingLeft)+1), y:Math.floor(bounds.top+bounds.height/2), outside:innerWidth-4};
    })()`);
    const mouse = (type,x,buttons) => send('Input.dispatchMouseEvent',{type,x,y:coords.y,buttons,button:'left',clickCount:1});
    await mouse('mousePressed',coords.x,1);
    for (const offset of [5, 15, 30, 60, 120]) await mouse('mouseMoved',coords.x+offset,1);
    await mouse('mouseMoved',coords.outside,1);
    await mouse('mouseReleased',coords.outside,0);
    assert.ok(await evaluate('document.querySelector("#profileName").checkVisibility()'));
    assert.equal(await evaluate('window.copiedSelection'), 'Selection test');
    await mouse('mousePressed',coords.outside,1);
    await mouse('mouseReleased',coords.outside,0);
    assert.equal(await evaluate('document.querySelector("#profileName").checkVisibility()'), false);
    await evaluate('document.querySelector("#profileList .profile-action").click();true');
    console.log('Dragging a selection outside the editor copies the text and keeps the editor open.');
    assert.ok(await evaluate('["profileLogMode","profileLogFolder","browseProfileLog","resetProfileLog"].every(id => document.querySelector("#profileDialog #"+id)?.checkVisibility())'), 'Logging controls visible in the open profile editor');
    await evaluate('document.querySelector("#profileLogMode").value="never";document.querySelector("#saveProfile").click();true');
    await until(() => evaluate('JSON.parse(localStorage.getItem("shellx.profiles")).some(p=>p.logMode==="never")'), 'profile policy saved');
    await evaluate('document.querySelector("#profileList .profile-connect").click();true');
    await until(() => evaluate('document.querySelector("#statusText").textContent.startsWith("Connected")'), 'excluded profile connected');
    assert.equal(await evaluate('document.querySelector("#logging").classList.contains("recording")'), false);
    assert.equal((await fs.readdir(profileDir)).filter(f => f.endsWith('.log')).length, 1);
    console.log('Global logging, shared controls, profile overrides, output folders and manual stop passed.');
    const setTarget = async (username, mode) => evaluate('(({port,username,mode})=>{document.querySelector("#protocol").value="ssh";document.querySelector("#protocol").dispatchEvent(new Event("change"));document.querySelector("#host").value="127.0.0.1";document.querySelector("#port").value=port;document.querySelector("#authType").value=mode;document.querySelector("#username").value=username;document.querySelector("#quickConnect").click();})('+JSON.stringify({port:sshPort,username,mode})+')');
    const knownPath = path.join(profileDir,'known-hosts.json');
    await fs.writeFile(knownPath, JSON.stringify({['127.0.0.1:'+sshPort]:'SHA256:previousTestKey'}));
    for (let i=0; i<2; i++) {
      const before = authAttempts;
      await setTarget('mfa','agent');
      await until(() => evaluate('document.querySelector("#hostTrust").open'), 'changed host dialog');
      assert.deepEqual(await evaluate('[...document.querySelectorAll("#trustKeys code")].map(e=>e.textContent)'), ['SHA256:previousTestKey',fingerprint]);
      assert.ok(await evaluate('document.activeElement.dataset.decision==="cancel" && document.querySelector("[data-decision=once]").hidden'));
      await evaluate('document.activeElement.click();true');
      await until(() => evaluate('document.querySelector(".tab.active.error") !== null'), 'cancelled connection');
      assert.equal(authAttempts,before);
    }
    await fs.writeFile(knownPath,'{}');
    await setTarget('mfa','agent');
    await until(() => evaluate('document.querySelector("#hostTrust").open'), 'first connection dialog');
    await evaluate('document.querySelector("[data-decision=once]").click();true');
    await until(() => evaluate('!!document.querySelector(".ssh-auth input")'), 'second factor after public key');
    assert.equal(await evaluate('document.querySelector(".ssh-auth input").type'), 'text');
    await evaluate('document.querySelector(".ssh-auth input").value='+JSON.stringify(otp)+';document.querySelector(".ssh-auth").requestSubmit();true');
    await until(() => evaluate('document.querySelector("#statusText").textContent.startsWith("Connected")'), 'agent plus OTP login');
    assert.ok(await evaluate('!document.querySelector(".ssh-auth") && !document.querySelector(".terminal-pane.active").textContent.includes('+JSON.stringify(otp)+')'));
    await fs.writeFile(knownPath, JSON.stringify({['127.0.0.1:'+sshPort]:fingerprint}));
    console.log('Changed key blocked before authentication, trust once and agent plus visible OTP passed.');
    await evaluate('const address=document.querySelector("#host");address.value="Test router";address.dispatchEvent(new Event("input"));document.querySelector("#hostMatches [role=option]").click();true');
    assert.equal(await evaluate('document.querySelector("#host").value'), '');
    await until(() => evaluate('document.querySelector("#statusText").textContent.startsWith("Connected")'), 'connection from address suggestion');
    await evaluate('(async()=>{window.localOutput="";window.localOff=await window.__TAURI__.event.listen("session-event",({payload:e})=>{if(e.type==="connected" && e.host==="Local terminal")window.localId=e.sessionId;if(e.sessionId===window.localId && e.type==="data")window.localOutput+=new TextDecoder().decode(Uint8Array.from(e.bytes));if(e.sessionId===window.localId && e.type==="closed")window.localExited=true});document.querySelector("#openLocal").click()})()');
    await until(() => evaluate('Boolean(window.localId) && window.localOutput.includes("PS ")'), 'local PowerShell prompt');
    await evaluate('window.shellx.resize(window.localId, 90, 30)');
    await evaluate('window.shellx.write(window.localId,"Write-Output (124 * 357)\\r")');
    await until(() => evaluate('window.localOutput.includes("44268")'), 'local PowerShell command output');
    await evaluate('window.shellx.write(window.localId,"exit\\r")');
    await until(() => evaluate('Boolean(window.localExited)'), 'local shell exit');
    await evaluate('window.localOff();true');
    console.log('Profile suggestion clearing and interactive local PowerShell start, resize, command and exit passed.');
    const interactiveId = randomUUID();
    await evaluate('(async ({id,port,password})=>{const prompts=[];const off=await window.__TAURI__.event.listen("session-event",({payload})=>{if(payload.sessionId===id && payload.type==="auth-prompt"){prompts.push(payload.prompts[0].echo);window.shellx.respondAuth(id,payload.challengeId,[payload.prompts[0].echo?"fixture":password]);}});try{await window.shellx.connect({sessionId:id,host:"127.0.0.1",port,username:"",authType:"interactive"});if(JSON.stringify(prompts)!=="[true,false]")throw new Error("Unexpected authentication prompt sequence");}finally{off();await window.shellx.disconnect(id);}})(' + JSON.stringify({id:interactiveId,port:sshPort,password}) + ')');
    console.log('Interactive SSH username and hidden password prompts passed.');
    if (process.platform === 'win32') {
      // The legacy fingerprint was used above, so this ephemeral endpoint had no credential entry.
      await fs.writeFile(knownPath, JSON.stringify({['127.0.0.1:'+sshPort]:'SHA256:previousTestKey'}));
      await setTarget('mfa','agent');
      await until(() => evaluate('document.querySelector("#hostTrust").open'), 'replacement decision');
      await evaluate('document.querySelector("[data-decision=replace]").click();true');
      await until(() => evaluate('!!document.querySelector(".ssh-auth")'), 'replacement persisted');
      rememberedTestTarget = '127.0.0.1:' + sshPort + '.ShellX SSH host';
      await evaluate('document.querySelector(".ssh-auth input").value='+JSON.stringify(otp)+';document.querySelector(".ssh-auth").requestSubmit();true');
      await until(() => evaluate('document.querySelector("#statusText").textContent.startsWith("Connected")'), 'login after replacement');
      await setTarget('mfa','agent');
      await until(() => evaluate('!!document.querySelector(".ssh-auth") && !document.querySelector("#hostTrust").open'), 'remembered replacement reused');
      await evaluate('document.querySelector(".ssh-auth input").value='+JSON.stringify(otp)+';document.querySelector(".ssh-auth").requestSubmit();true');
      await until(() => evaluate('document.querySelector("#statusText").textContent.startsWith("Connected")'), 'repeated login after replacement');
      console.log('Explicit host key replacement and subsequent verification passed.');
    }
    await evaluate(`(() => {
      const library = ['Parent', 'Child'].map((name, i) => ({id:crypto.randomUUID(), name}));
      library[1].parentId = library[0].id;
      localStorage.setItem('shellx.profile-folders',JSON.stringify(library));
      localStorage.setItem('shellx.profiles',JSON.stringify(library.map(folder => ({id:crypto.randomUUID(), name:folder.name, folderId:folder.id, protocol:'telnet', host:'127.0.0.1', port:${telnetPort}, logMode:'never'}))));
      window.beforeReload=true; setTimeout(()=>location.reload(),0);
    })()`);
    await until(async () => {
      try { return await evaluate('!window.beforeReload && !!document.querySelector("#profileList .folder-item")'); } catch { return false; }
    }, 'folder library');
    await evaluate(`document.querySelector('#profileList .folder-item').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));true`);
    assert.equal(await evaluate('document.querySelector(".manager-context-menu button").textContent'), 'Open all sessions (2)');
    await evaluate('document.querySelector(".manager-context-menu button").click();true');
    await until(() => evaluate('document.querySelectorAll("#tabList .tab.connected").length === 2'), 'nested folder connections');
    assert.ok(await evaluate(`(() => {
      const [a,b]=document.querySelectorAll('#tabList .tab');
      const transfer=new DataTransfer();
      a.dispatchEvent(new DragEvent('dragstart',{dataTransfer:transfer}));
      b.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,clientX:b.getBoundingClientRect().right}));
      a.dispatchEvent(new DragEvent('dragend'));
      document.querySelector('#openActive').click();
      return document.querySelector('#tabList').lastElementChild===a && document.querySelector('#sessionManager').classList.contains('hidden') &&
        document.querySelector('#managerTitle').textContent==='Active Sessions' && document.querySelector('#activeManager #sessionList').children.length===2;
    })()`));
    console.log('Folder launch, tab reordering and Active Sessions navigation passed.');
    await evaluate('document.querySelector("#sendToAll").click()');
    const targetCount = () => evaluate('Number(document.querySelector("#sendToAllCount").textContent)');
    assert.equal(await targetCount(), 2);
    const markedTabs = () => evaluate('document.querySelectorAll(".tab.send-target-tab").length');
    assert.equal(await markedTabs(), 2);
    await evaluate('document.querySelector("#sendToAllTargets").click()');
    assert.ok(await evaluate(`(() => {
      const panel = document.querySelector('#sendTargetPanel');
      const [first, second] = panel.querySelectorAll('input');
      if (panel.hidden || !first.checked || !second.checked) return false;
      second.focus();
      second.click();
      return document.activeElement === second;
    })()`));
    assert.equal(await targetCount(), 1);
    assert.equal(await markedTabs(), 1);
    await evaluate('document.querySelector("#sendTargetList input:not(:checked)").click()');
    await evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}))');
    assert.ok(await evaluate('document.querySelector("#sendTargetPanel").hidden && document.activeElement.id === "sendToAllTargets"'));
    assert.equal(await markedTabs(), 2);
    assert.equal(await evaluate('document.querySelector("#autoReconnectEnabled").checked'), false);
    await evaluate('document.querySelector("#autoReconnectEnabled").click()');
    const pair = telnetClients.slice(-2);
    for (const client of pair) client.resetAndDestroy();
    await until(async () => await targetCount() === 0, 'both targets disconnected');
    assert.equal(await markedTabs(), 0);
    assert.ok(await evaluate('document.querySelector(".send-target-checkbox:disabled")?.checked'));
    await until(async () => await targetCount() === 2, 'both targets automatically reconnected');
    const restored = telnetClients.slice(-2);
    const output = ['', ''];
    restored.forEach((socket,i) => socket.on('data', data => output[i] += data.toString()));
    await evaluate('document.querySelector(".command-send").click()');
    await until(() => output.every(s => s.includes('show version')), 'command delivered to both reconnected targets');
    await evaluate('document.querySelector(".send-target-checkbox").click()');
    assert.equal(await targetCount(),1);
    for (const socket of restored) socket.end();
    await until(() => evaluate('document.querySelectorAll(".tab.error").length === 2'), 'both sessions closed');
    await evaluate('document.querySelectorAll(".tab-reconnect").forEach(b => b.click())');
    await until(() => evaluate('document.querySelectorAll(".tab.connected").length === 2'), 'manual restart');
    assert.equal(await targetCount(),1);
    assert.equal(await markedTabs(), 1);
    await evaluate('document.querySelector("#sendToAll").click()');
    assert.equal(await markedTabs(), 0);
    assert.ok(await evaluate('document.querySelector("#sendToAllTargets").hidden'));
    console.log('Send to All preserves selections through simultaneous automatic and manual reconnects.');
    assert.ok(await evaluate('document.querySelector("#autoReconnectEnabled").checked && !document.querySelector(".tab-state")'));
    for (const mode of ['always', 'never']) {
      await evaluate('document.querySelector("#autoReconnectEnabled").click();document.querySelector("#profileList .profile-action").click();true');
      assert.equal(await evaluate('localStorage.getItem("shellx.autoReconnectEnabled")'), String(mode === 'never'));
      await until(() => evaluate('!document.querySelector("#profileDialog").classList.contains("hidden")'), 'profile editor');
      await evaluate('document.querySelector("#profileReconnectMode").value='+JSON.stringify(mode)+';document.querySelector("#saveProfile").click();true');
      await until(() => evaluate('JSON.parse(localStorage.getItem("shellx.profiles"))[0].reconnectMode') .then(value => value === mode), 'saved reconnect override');
      for (const client of telnetClients.slice(-2)) client.resetAndDestroy();
      await until(() => evaluate('document.querySelectorAll(".tab.connected").length === 0'), 'interrupted pair');
      // Tab order was reversed earlier, so the edited parent profile is last.
      await until(() => evaluate('document.querySelectorAll(".tab.connected").length === 1'), 'single automatic reconnect');
      assert.equal(await evaluate('document.querySelector("#tabList").lastElementChild.classList.contains("connected")'), mode === 'always');
      await evaluate('document.querySelector(".tab.error .tab-reconnect").click()');
      await until(() => evaluate('document.querySelectorAll(".tab.connected").length === 2'), 'manual restart with automatic reconnect off');
    }
    console.log('Automatic reconnect follows global policy and both profile overrides.');


  } finally {
    ws?.close();
    if (child && child.exitCode === null) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await stopped;
    }
    if (rememberedTestTarget) execFileSync('cmdkey.exe', ['/delete:' + rememberedTestTarget], { windowsHide: true });
    agent.close();
    legacy.close();
    ssh.close();
    telnet.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
test().catch(error => { console.error(error.message); process.exitCode = 1; });
