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
    await until(() => evaluate('Boolean(window.nodebox && document.querySelector("#openTerminalSettings")?.onclick)'), 'Nodebox UI');
    await evaluate('localStorage.setItem("nodebox.profiles",JSON.stringify([{id:crypto.randomUUID(),name:"Test router",host:"127.0.0.1",protocol:"telnet",port:' + telnetPort + '}]));localStorage.setItem("nodebox.commands",JSON.stringify([{id:crypto.randomUUID(),name:"Version",command:"show version"}]));true');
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
    await evaluate('window.beforeReload=true;setTimeout(()=>location.reload(),0);true');
    await until(async () => {
      try { return await evaluate('!window.beforeReload && document.querySelector("#openTerminalSettings")?.onclick && !document.querySelector("#terminalSettings").open && !!window.nodebox'); } catch { return false; }
    }, 'terminal settings reload');
    await evaluate('document.querySelector("#openTerminalSettings").click();true');
    assert.equal(await evaluate('document.querySelector("#terminalSettings [name=fontSize]").value'), '18');
    await evaluate('document.querySelector("#terminalSettings [data-reset]").click();document.querySelector("#terminalSettings [data-cancel]").click();true');
    console.log('Terminal settings persistence and cancellation passed.');
    await evaluate('let theme=document.querySelector("#nodeboxTheme");theme.value="light";theme.dispatchEvent(new Event("change"));true');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#app")).backgroundColor'), 'rgb(255, 255, 255)');
    await evaluate('document.querySelector("#openSyntaxSettings").click();document.querySelector("#addMatch").click();document.querySelector("#customMatches input").value="Uplink [A]";document.querySelector("#syntaxSettings form").requestSubmit();true');
    assert.equal(await evaluate('JSON.parse(localStorage.getItem("nodebox.terminal-settings")).customRules[0].text'), 'Uplink [A]');
    assert.equal(await evaluate('document.getElementById("importElectron")'), null);
    assert.ok(await evaluate('[".topbar","#terminalSettings","#syntaxSettings",".options-button","#nodeboxTheme"].every(selector=>parseInt(getComputedStyle(document.querySelector(selector)).backgroundColor.match(/[0-9]+/)[0])>210)'));
    console.log('Light theme, shortcut recording and custom syntax editor passed.');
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
      await until(() => evaluate('document.querySelectorAll(' + JSON.stringify(selector) + ').length === 2'), 'duplicate from menu');
    }
    console.log('Saved profile and command context menus passed.');
    const ports = await evaluate('window.nodebox.listSerial()');
    assert.ok(Array.isArray(ports) && ports.every(p => typeof p.path === 'string'));
    console.log('Serial enumeration passed (' + ports.length + ' ports).');
    for (const [protocol, port, trigger] of [['ssh', sshPort, 'enter'], ['telnet', telnetPort, 'button'], ['telnet', telnetPort, 'profile']]) {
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
      assert.equal(await evaluate('getComputedStyle(document.querySelector(".terminal-pane.active .xterm-rows")).fontSize'), '18px');
      await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"k",altKey:true,shiftKey:true,bubbles:true}));true');
      assert.ok(await evaluate('!document.querySelector("#terminalFind").classList.contains("hidden")'));
      await evaluate('document.querySelector("#findClose").click();true');
      const id = await evaluate('window.smokeId');
      assert.ok(id, 'active session ID');
      const sample = 'Nodebox-é-' + randomUUID();
      await evaluate('window.nodebox.write(' + JSON.stringify(id) + ',' + JSON.stringify(sample) + ')');
      await until(() => evaluate('window.smokeOutput.includes(' + JSON.stringify(sample) + ')'), protocol + ' terminal echo');
      await evaluate('window.nodebox.saveTerminalOutput=async(name,text)=>{window.lastExport={name,text};return true};true');
      await until(async () => {
        await evaluate('document.querySelector(".tab.active").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));[...document.querySelectorAll(".manager-context-menu:popover-open button")].find(b=>b.textContent==="Save terminal output…").click();true');
        return evaluate('window.lastExport?.name.endsWith(".txt") && window.lastExport.text.includes(' + JSON.stringify(sample) + ')');
      }, 'terminal text export');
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
