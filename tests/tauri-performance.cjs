// Run after pnpm run build:tauri. Measurements are local samples, not time thresholds.
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { attachWebView, listen, until } = require('./webview.cjs');

// The original 0.9.7 build serializes connections and predates the layout fixes.
const baseline = process.argv[3] === '--baseline';
if (baseline && !process.argv[2]) throw Error('A baseline executable is required.');

async function measureTabs({send,evaluate}) {
  await send('Emulation.setDeviceMetricsOverride', {width:900,height:600,mobile:false,deviceScaleFactor:1});
  await evaluate(`localStorage.setItem('shellx.profiles',JSON.stringify(Array.from({length:500},(_,i)=>({
    id:'device-'+i,name:'Test device '+i,host:'host-'+i,port:22,protocol:'ssh'
  })))); window.loadingProfiles=true;setTimeout(()=>location.reload(),0);true`);
  await until(async () => {
    try { return await evaluate('!window.loadingProfiles && document.querySelectorAll("[data-profile-id]").length === 500'); }
    catch { return false; }
  }, '500 profiles');
  await evaluate(`(() => {
    window.shellx.connect = async () => {};
    window.shellx.disconnect = async () => true;
    document.querySelector('[data-profile-id="device-0"] button').click();
  })()`);
  await until(() => evaluate("document.querySelectorAll('.tab').length === 1"),'first tab');
  await evaluate(`document.querySelector('[data-profile-id="device-1"] button').click()`);
  await until(() => evaluate("document.querySelectorAll('.tab').length === 2"),'second tab');
  const result = [];
  for (const visible of [true,false]) {
    if (!visible) await evaluate('document.querySelector("#openSessions").click()');
    await delay(250);
    result.push(await evaluate(`(() => {
      const tabs = [...document.querySelectorAll('#tabList .tab')];
      const list = document.getElementById('profileList');
      const panel = document.getElementById('sessionManager');
      panel.scrollTop = 320;
      const scroll = panel.scrollTop;
      const first = list.firstElementChild;
      const observer = new MutationObserver(()=>{});
      observer.observe(list,{childList:true});
      const times = [];
      let correct = true;
      for(let i=0;i<5;i++){
        const start = performance.now();
        tabs[i%2].click();
        document.body.getBoundingClientRect();
        times.push(performance.now()-start);
        correct &&= list.querySelector('.current')?.dataset.profileId === 'device-'+(i%2);
      }
      const inserted = observer.takeRecords().reduce((n,r)=>n+r.addedNodes.length,0);
      observer.disconnect();
      return {visible:${visible},times, median:times.slice().sort((a,b)=>a-b)[2], inserted, correct,
        sameNode:first===list.firstElementChild,scrollStable:scroll===panel.scrollTop};
    })()`));
  }
  return result;
}

const chunk = Buffer.from('Gi1/0/1 up 192.0.2.1/24 active café\r\n'.repeat(96));
const end = Buffer.from('END-TEST\r\n');
const chunks = 16;
const expected = Buffer.concat([...Array(chunks).fill(chunk),end]);

async function metrics(send) {
  const {metrics} = await send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(m => [m.name,m.value]));
}

function nativeUsage(pid) {
  const data = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    `$p = Get-Process -Id ${pid}\n$p.TotalProcessorTime.Ticks\n$p.WorkingSet64`], { windowsHide:true, encoding:'utf8' });
  const [ticks,bytes] = data.trim().split(/\s+/).map(Number);
  return {cpu:ticks / 10000, mib:Math.round(bytes / 1048576)};
}

async function replay({send,evaluate}, pid, clients, port, dir, count, panes, highlight, logging) {
  await fs.mkdir(dir);
  await evaluate(`(() => {
    const el = id => document.getElementById(id);
    el('openSyntaxSettings').click();
    el('ciscoHighlighting').checked = ${highlight};
    el('syntaxSettings').querySelector('form').requestSubmit();
    el('autoLogEnabled').checked = ${logging};
    el('defaultLogFolder').value = ${JSON.stringify(dir)};
    el('protocol').value = 'telnet';
    el('protocol').dispatchEvent(new Event('change'));
    el('port').value = ${port};
  })()`);
  for (let i=1;i<=count;i++) {
    await evaluate("document.getElementById('host').value='127.0.0.1';document.getElementById('quickConnect').click()");
    await until(()=> evaluate(`document.querySelectorAll('.tab.connected').length === ${i}`), 'session '+i);
  }
  await evaluate(`document.querySelector('[data-split-count="${panes}"]').click()`);
  await delay(250);
  assert.equal(clients.size,count);
  assert.equal(await evaluate("document.querySelectorAll('.terminal-pane.active .xterm-rows').length"),panes);
  const sockets = [...clients];
  let inputTime, probeRequest;
  const before = nativeUsage(pid);
  const initial = await metrics(send);
  const start = performance.now();
  for(let i=0;i<chunks;i++){
    for (const socket of sockets) socket.write(chunk);
    if (i===6) {
      const probe = performance.now();
      for (const socket of sockets) socket.once('data', () => { inputTime = performance.now()-probe; });
      probeRequest = send('Input.insertText',{text:'x'});
    }
    await delay(20);
  }
  for(const socket of sockets) socket.write(end);
  await evaluate(`new Promise((resolve,reject) => {
    const deadline = performance.now() + 10000;
    function frame() {
      const rows = [...document.querySelectorAll('.terminal-pane.active .xterm-rows')];
      if (rows.length === ${panes} && rows.every(el => el.textContent.includes('END-TEST'))) resolve(true);
      else if (performance.now()>deadline) reject(Error('Missing final line'));
      else requestAnimationFrame(frame);
    }
    frame();
  })`);
  const elapsed = Math.round(performance.now()-start);
  await probeRequest;
  await delay(180);
  const after = await metrics(send);
  const native = nativeUsage(pid);
  assert.ok(Number.isFinite(inputTime),'No input received by the loopback server');
  const hiddenDecorations = await evaluate("document.querySelectorAll('.terminal-pane:not(.active) .xterm-decoration').length");
  if (!baseline) assert.equal(hiddenDecorations,0,'Hidden panes should not retain decorations');
  if (highlight) {
    await until(()=>evaluate(`document.querySelectorAll('.terminal-pane.active:has(.xterm-decoration)').length === ${panes}`),'visible highlighting');
  }
  if (panes < count) {
    await evaluate(`document.querySelector('[data-split-count="${count}"]').click()`);
    await delay(500);
    const panesAfter = await evaluate(`(() => {
      const results = [];
      const save = window.shellx.saveTerminalOutput;
      window.shellx.saveTerminalOutput = async (_, text) => {
        results.push({lines:text.split('Gi1/0/1').length-1, inBuffer:text.includes('END-TEST')});
        return false;
      };
      try {
        const panes = document.querySelectorAll('.terminal-pane');
        document.querySelectorAll('#tabList .tab').forEach((tab,i)=>{
          tab.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
          const buttons = document.querySelectorAll('.manager-context-menu button');
          [...buttons].find(b=>b.textContent.startsWith('Save terminal output')).click();
          results[i].visible = panes[i].querySelector('.xterm-rows').textContent.includes('END-TEST');
        });
      } finally { window.shellx.saveTerminalOutput = save; }
      return results;
    })()`);
    assert.equal(panesAfter.length,count);
    assert.ok(panesAfter.every(p=>p.inBuffer && p.lines === chunks*96),JSON.stringify(panesAfter));
    if (baseline) console.log(JSON.stringify({restored:panesAfter.filter(p=>p.visible).length, count}));
    else assert.ok(panesAfter.every(p=>p.visible),JSON.stringify(panesAfter));
    if (highlight) await until(()=>evaluate(`document.querySelectorAll('.terminal-pane.active:has(.xterm-decoration)').length === ${count}`),'restored highlighting');
  }
  if (count === 4 && panes === 4 && !highlight && !logging) {
    await evaluate(`document.querySelector('[data-split-count="1"]').click()`);
    await delay(250);
    const atEnd = () => evaluate("document.querySelector('.terminal-pane.active .xterm-rows').textContent.includes('END-TEST')");
    assert.ok(await atEnd(), 'active terminal at the end before scrolling');
    await send('Input.dispatchMouseEvent',{ type:'mouseWheel', x:680,y:430,deltaX:0,deltaY:-600 });
    await until(async()=>!(await atEnd()),'scroll up in the active terminal');
    await delay(250);
    await evaluate("document.querySelector('#tabList .tab').click()");
    await delay(200);
    await evaluate("document.querySelector('#tabList .tab:last-child').click()");
    await delay(250);
    assert.equal(await atEnd(),false,'scrollback remains visible when returning to a tab');
  }
  await evaluate("document.getElementById('closeAllSessions').click()");
  await until(() => !clients.size, 'all sessions disconnected');
  const logs = await fs.readdir(dir);
  assert.equal(logs.length,logging ? count : 0);
  for(const name of logs) assert.ok((await fs.readFile(path.join(dir,name))).equals(expected), 'Log differs from replay');
  await send('HeapProfiler.collectGarbage');
  const closed = await metrics(send);
  return {count,panes,highlight,logging,elapsed,inputMs:+inputTime.toFixed(1),taskMs:Math.round((after.TaskDuration-initial.TaskDuration)*1000),
    nativeCpuMs:Math.round(native.cpu-before.cpu),nativeMiB:native.mib,heapMiB:Math.round(after.JSHeapUsedSize/1048576),
    closedHeapMiB:Math.round(closed.JSHeapUsedSize/1048576),hiddenDecorations,logs:logs.length};
}

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'shellx-perf-'));
  const clients = new Set();
  const server = net.createServer(socket => {
    clients.add(socket);
    socket.on('close',()=>clients.delete(socket));
    socket.on('error',error=>{ if(error.code!=='ECONNRESET') throw error; });
  });
  let child,view;
  try {
    const port = await listen(server);
    const probe = net.createServer();
    const debugPort = await listen(probe);
    await new Promise(resolve=>probe.close(resolve));
    child = spawn(path.resolve(process.argv[2] || path.join(__dirname,'../src-tauri/target/release/shellx-desktop.exe')),[],{
      windowsHide:true,env:{...process.env,APPDATA:temp,LOCALAPPDATA:temp,WEBVIEW2_USER_DATA_FOLDER:path.join(temp,'wv'),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+debugPort}
    });
    view = await attachWebView(child,debugPort);
    if (!baseline) {
      await view.evaluate('document.querySelector("#usageConsent button[value=decline]").click()');
      await until(() => view.evaluate('localStorage.getItem("shellx.usage.v1") === "off"'), 'declined usage statistics');
    }
    const tabs = await measureTabs(view);
    console.log(JSON.stringify({tabs}));
    if (!baseline) for (const sample of tabs) {
      assert.equal(sample.inserted,0);
      assert.ok(sample.correct && sample.sameNode && sample.scrollStable);
    }
    await view.evaluate("localStorage.removeItem('shellx.profiles'); window.reloading=true; setTimeout(()=>location.reload(),0);true");
    await until(async()=>{
      try { return await view.evaluate('!window.reloading && !!document.querySelector("#openSyntaxSettings")?.onclick'); }
      catch { return false; }
    },'terminal fixture');
    await view.send('Emulation.setDeviceMetricsOverride',{width:1360,height:860,mobile:false,deviceScaleFactor:1});
    await view.send('Performance.enable');
    let index = 0;
    for(const count of [1,4,8]) for(const panes of new Set([1,count])) {
      for(const highlight of [false,true]) for(const logging of [false,true]) {
        const result = await replay(view, child.pid, clients, port, path.join(temp,String(++index)), count, panes, highlight, logging);
        console.log(JSON.stringify(result));
      }
    }
  } finally {
    view?.ws.close();
    if (child?.pid && child.exitCode === null) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await stopped;
    }
    for(const socket of clients) socket.destroy();
    server.close();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
