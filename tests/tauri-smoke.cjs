// Run against the Windows release executable with an isolated WebView profile.
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { generateKeyPairSync, createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Server, AgentProtocol, utils } = require('ssh2');

const { attachWebView, listen, until } = require('./webview.cjs');
const { serveFiles, testFiles } = require('./sftp.cjs');

async function testEditorsAndLayouts(evaluate, send, reload) {
  async function press(key, code, modifiers = 0) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode:code, modifiers});
    }
  }
  async function checkTabCycle(first, last) {
    await evaluate(`el('${last}').focus()`);
    await press('Tab', 9);
    assert.equal(await evaluate('document.activeElement.id'), first);
    await press('Tab', 9, 8);
    assert.equal(await evaluate('document.activeElement.id'), last);
  }
  await evaluate(`
    window.el = id => document.getElementById(id);
    window.click = id => { el(id).focus(); el(id).click(); };
    window.hasError = id => {
      const field = el(id);
      const message = el(field.getAttribute('aria-describedby'));
      return document.activeElement === field && field.getAttribute('aria-invalid') === 'true'
        && message?.checkVisibility() && message.closest('dialog:modal') === field.closest('dialog:modal');
    };
    click('openConnectionOptions');
  `);
  await checkTabCycle('closeConnectionOptions', 'saveOptions');
  await evaluate("click('openSavedLogins'); click('addSavedLogin'); click('saveSavedLogin')");
  assert.ok(await evaluate("hasError('savedLoginName')"));
  await checkTabCycle('closeSavedLogins', 'saveSavedLogin');
  await press('Escape', 27);
  assert.ok(await evaluate("el('connectionOptions').matches(':modal') && document.activeElement === el('openSavedLogins')"));
  await evaluate("el('port').value = 65536; click('saveOptions')");
  assert.ok(await evaluate("hasError('port')"));
  await evaluate("el('port').value = 22; el('port').dispatchEvent(new Event('input',{bubbles:true}))");
  assert.ok(await evaluate("!el('port').hasAttribute('aria-invalid') && !el('connectionOptions').querySelector('.field-error')"));
  await press('Escape', 27);
  assert.equal(await evaluate('document.activeElement.id'), 'openConnectionOptions');

  await evaluate("el('profileNew').open = true; click('addProfile'); click('saveProfile')");
  assert.ok(await evaluate("hasError('profileName')"));
  await checkTabCycle('closeProfileDialog', 'saveProfile');
  await press('Escape', 27);
  assert.ok(await evaluate("document.activeElement.matches('#profileNew summary')"));
  await evaluate("click('openCommands'); click('addCommand'); el('commandName').value = 'Test'; click('saveCommand')");
  assert.ok(await evaluate("hasError('commandText')"));
  await checkTabCycle('closeCommandDialog', 'saveCommand');
  await evaluate(`(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error('Fixture quota'); };
    try { el('commandText').value = 'test'; click('saveCommand'); }
    finally { Storage.prototype.setItem = setItem; }
  })()`);
  assert.ok(await evaluate("el('commandError').checkVisibility() && !document.querySelector('.command-send')"));
  await press('Escape', 27);
  assert.equal(await evaluate('document.activeElement.id'), 'addCommand');

  await evaluate(`
    click('openSessions');
    window.shellx.connect = async request => window.__TAURI__.event.emit('session-event', {...request,type:'connected'});
    window.shellx.disconnect = async () => true;
    for (let n = 1; n <= 9; n++) {
      el('host').value = 'router-' + n;
      click('quickConnect');
    }
  `);
  await until(() => evaluate("document.querySelectorAll('.tab.connected').length === 9"), 'nine layout sessions');
  await evaluate(`
    window.panes = () => [...document.querySelectorAll('.terminal-pane.active')]
      .sort((a,b) => a.style.order - b.style.order)
      .map(p => p.querySelector('.pane-footer > button')?.title);
    window.layout = selector => {
      const option = document.querySelector(selector);
      if (option.closest('#splitMenu')) click('splitView');
      if (!option.checkVisibility()) throw Error('Layout unavailable: ' + selector);
      option.click();
      if (option.getAttribute(option.closest('#splitMenu') ? 'aria-checked' : 'aria-pressed') !== 'true'
          || el('splitMenu').checkVisibility()) throw Error('Invalid layout selection: ' + selector);
    };
    click('sendToAll');
  `);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.view-controls > [data-split-count]')]
    .map(b => b.dataset.stacked ? 'stacked' : Number(b.dataset.splitCount))`), [1, 2, 'stacked', 4]);
  for (const count of [2, 'stacked', 3, 4, 5, 6, 7, 8, 2]) {
    const selector = count === 'stacked' ? '[data-stacked]' : '[data-split-count="' + count + '"]';
    const before = await evaluate(`layout('${selector}'); panes()`);
    assert.equal(before.length, Number(count) || 2);
    if ([3, 5, 6, 7, 8].includes(count)) {
      assert.equal(await evaluate("el('splitView').querySelectorAll('i:not(.empty)').length"), count);
      await evaluate("click('splitView')");
      assert.equal(await evaluate('document.activeElement.dataset.splitCount'), String(count));
      await press('Escape', 27);
      assert.equal(await evaluate('document.activeElement.id'), 'splitView');
    }
    assert.equal(await evaluate("getComputedStyle(el('toast')).bottom"), '68px');
    const changed = await evaluate(`(() => {
      const index = Number(document.querySelector('.terminal-pane.current').style.order);
      const tabs = [...document.querySelectorAll('.tab')];
      const hidden = [...document.querySelectorAll('.terminal-pane')].findIndex(pane => !pane.classList.contains('active'));
      tabs[hidden].click();
      return { index, hidden, slots:panes(), stacked:el('terminals').classList.contains('stacked') };
    })()`);
    assert.equal(changed.stacked, count === 'stacked');
    before[changed.index] = '#' + (changed.hidden + 1) + ' SSH router-' + (changed.hidden + 1) + ':22';
    assert.deepEqual(changed.slots, before);
    assert.equal(new Set(changed.slots).size, before.length);
  }
  // Opening the target picker in the same frame as a tab switch must keep focus.
  assert.ok(await evaluate(`new Promise(resolve => {
    document.querySelector('.tab.active').click();
    click('sendToAllTargets');
    const target = el('sendTargetList').querySelector('input');
    target.focus();
    requestAnimationFrame(() => resolve(document.activeElement === target && !el('sendTargetPanel').hidden));
  })`), 'pending tab focus must not steal focus from the Send to All picker');
  await press('Escape', 27);
  const slots = await evaluate('panes()');
  await evaluate("document.querySelector('.current .pane-footer > button').click()");
  await press('ArrowDown', 40);
  await press('Escape', 27);
  assert.ok(await evaluate("document.activeElement.matches('.current .pane-footer > button') && !document.querySelector('.pane-options')"));
  await evaluate(`document.querySelector('.current .pane-footer > button').click();
    [...document.querySelectorAll('.pane-options button')].find(b => b.title === panes()[1]).click()`);
  assert.deepEqual(await evaluate('panes()'), slots.reverse());
  // A tab already on screen only changes focus. Its replacement belongs on the same side.
  await evaluate(`document.querySelectorAll('.tab')[Number(panes()[1].split(' ')[0].slice(1)) - 1].click()`);
  assert.deepEqual(await evaluate('panes()'), slots);
  await evaluate(`document.querySelector('.tab.active .tab-close').click()`);
  const afterClose = await evaluate('panes()');
  assert.equal(afterClose[0], slots[0]);
  assert.ok(afterClose[1] && !slots.includes(afterClose[1]));
  await evaluate("layout('[data-split-count=\"1\"]'); click('closeAllSessions'); localStorage.removeItem('shellx.recentHosts')");
  assert.equal(await evaluate("getComputedStyle(el('toast')).bottom"), '42px');
  await reload();
  console.log('Modal focus, inline validation, command save failure and all split layouts passed.');
}

async function testLibraryAndRouting(evaluate, reload) {
  await evaluate(`(() => {
    const profiles = [22, 23].map(port => ({id:'device-' + port, name:'Core', host:'router', port, folderId:'lab'}));
    profiles[0].tabColor = '#e05252';
    profiles.push({id:'broken', name:'Repair me', host:'bad host', port:22});
    localStorage.setItem('shellx.profiles', JSON.stringify(profiles));
    localStorage.setItem('shellx.profile-folders', JSON.stringify([{id:'lab', name:'Lab', parentId:null}]));
    localStorage.setItem('shellx.commands', JSON.stringify([{id:'cmd',name:'Version',command:'show version'}]));
  })()`);
  await reload();
  await evaluate(`(() => {
    window.el = id => document.getElementById(id);
    window.click = id => el(id).click();
    window.exportsSeen = [];
    window.importsSeen = [];
    window.opened = [];
    window.writes = [];
    const start = request => new Promise(resolve => opened.push({request,resolve}));
    Object.assign(window.shellx, {
      backupExport: async (data, password) => { exportsSeen.push({data,encrypted:!!password}); return true; },
      backupOpen: async () => ({token:'fixture', encrypted:false}),
      backupPreview: async () => {
        const data = structuredClone(exportsSeen[0].data);
        data.profiles[0].host = 'new-router';
        data.profiles[2].host = 'repaired';
        return data;
      },
      backupApply: async (...args) => importsSeen.push(args),
      backupFinish: async () => {},
      getProfilePassword: async () => 'fixture',
      deleteProfilePassword: async () => { throw Error('Vault unavailable'); },
      connect: start, connectLocal: start, disconnect: async () => true,
      write: async id => { writes.push(id); return id !== opened[0].request.sessionId; }
    });
    click('addProfile');
    el('profileName').value = 'Invalid';
    el('profileHost').value = 'bad host';
    click('saveProfile');
  })()`);
  assert.ok(await evaluate(`el('profileHostError').checkVisibility() && JSON.parse(localStorage.getItem('shellx.profiles')).length === 3`));
  await evaluate(`click('cancelProfile'); document.querySelector('[data-profile-id="broken"] .delete').click()`);
  await until(() => evaluate(`el('toast').textContent.includes('Vault unavailable')`), 'delete error');
  assert.ok(await evaluate(`!!document.querySelector('[data-profile-id="broken"]') && JSON.parse(localStorage.getItem('shellx.profiles')).length === 3`));
  for (const encrypted of [false,true]) {
    await evaluate(`click('openBackupExport')`);
    assert.ok(await evaluate(`el('backupWarning').textContent.includes('Repair me') && !el('backupApprove').checked`));
    if (encrypted) await evaluate(`click('backupEncrypted'); el('backupPassword').value = el('backupConfirm').value = 'fixture'`);
    await evaluate(`click('backupApprove'); click('backupSubmit')`);
    await until(() => evaluate(`el('backupSubmit').textContent === 'Done'`), 'recovery export');
    assert.ok(await evaluate(`exportsSeen.at(-1).data.profiles.length === 3 && exportsSeen.at(-1).encrypted === ${encrypted}`));
    await evaluate(`click('backupSubmit')`);
  }
  await evaluate(`click('openBackupImport')`);
  await until(() => evaluate(`el('backupSubmit').textContent === 'Import'`), 'import preview');
  await evaluate(`click('backupApprove'); click('backupUpdate'); click('backupSubmit')`);
  assert.ok(await evaluate(`!importsSeen.length && !el('backupApprove').checked && el('backupChanges').textContent.includes('new-router') && !!el('backupError').textContent`));
  await evaluate(`click('backupApprove'); click('backupSubmit')`);
  await until(() => evaluate(`el('backupSubmit').textContent === 'Done'`), 'approved restore');
  assert.ok(await evaluate(`importsSeen.length === 1 && JSON.parse(localStorage.getItem('shellx.profiles'))[2].host === 'repaired'`));
  await evaluate(`click('backupSubmit'); document.querySelector('#profileList .folder-item').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    [...document.querySelectorAll('.manager-context-menu button')].find(b => b.textContent.includes('Open all sessions')).click()`);
  await until(() => evaluate('opened.length === 2'), 'parallel folder launch while both promises are pending');
  await evaluate(`window.connected = index => {
    const request = opened[index].request;
    return window.__TAURI__.event.emit('session-event', {...request, type:'connected'});
  }; connected(1)`);
  await evaluate('connected(0)');
  await until(() => evaluate(`document.querySelectorAll('.tab.connected').length === 2`), 'parallel connections');
  assert.ok(await evaluate(`document.querySelector('.tab.colored-tab').style.getPropertyValue('--tab-color') === '#e05252'
    && el('connectionDuration').checkVisibility() && el('connectionDuration').textContent.startsWith('00:00:')`));
  await evaluate(`
    window.shellx.getProfilePassword = async () => null;
    document.querySelector('[data-profile-id="device-22"] .profile-action').click();
  `);
  assert.equal(await evaluate("el('profileTabColor').value"), '#e05252');
  await evaluate(`el('tabColors').querySelector('[title="Blue"]').click(); click('saveProfile')`);
  await until(() => evaluate(`!el('profileDialog').open && document.querySelector('.tab.colored-tab').style.getPropertyValue('--tab-color') === '#4285d4'
    && JSON.parse(localStorage.getItem('shellx.profiles'))[0].tabColor === '#4285d4'`), 'updated profile color on open tab');
  await evaluate(`
    window.colorTab = document.querySelector('.tab.colored-tab');
    window.openColor = tab => {
      tab.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}));
      [...document.querySelectorAll('.manager-context-menu:popover-open button')].find(b => b.textContent === 'Tab color…').click();
    };
    openColor(colorTab);
    el('sessionColors').querySelector('[title="Green"]').click();
    click('applyTabColor');
  `);
  await until(() => evaluate("colorTab.style.getPropertyValue('--tab-color') === '#28ae70'"), 'session color override');
  assert.ok(await evaluate("JSON.parse(localStorage.getItem('shellx.profiles'))[0].tabColor === '#4285d4'"));
  await evaluate("openColor(colorTab);el('sessionColors').querySelector('[title=Default]').click();el('tabColorDialog').requestClose()");
  await until(() => evaluate("!el('tabColorDialog').onclose"), 'cancel tab color');
  assert.equal(await evaluate("colorTab.style.getPropertyValue('--tab-color')"), '#28ae70');
  await evaluate(`openColor(colorTab);el('sessionTabColor').value='#135792';
    el('sessionTabColor').dispatchEvent(new Event('input'));click('saveProfileColor');click('applyTabColor')`);
  await until(() => evaluate(`colorTab.style.getPropertyValue('--tab-color') === '#135792'
    && JSON.parse(localStorage.getItem('shellx.profiles'))[0].tabColor === '#135792'`), 'custom color saved from tab');
  await evaluate("openColor(colorTab);el('sessionColors').querySelector('[title=Default]').click();click('applyTabColor')");
  await until(() => evaluate("!colorTab.classList.contains('colored-tab')"), 'default override for one tab');
  await evaluate(`click('sendToAll'); click('sendToAllTargets'); el('sendTargetList').lastElementChild.querySelector('input').click()`);
  assert.ok(await evaluate(`el('commandTargets').textContent.includes('new-router:22') && !el('commandTargets').textContent.includes('router:23')`));
  await evaluate(`document.querySelector('.command-send').click()`);
  await until(() => evaluate(`el('commandFailure').textContent.includes('new-router:22')`), 'failed recipient');
  assert.ok(await evaluate('writes.length === 1 && writes[0] === opened[0].request.sessionId'));
  assert.equal(await evaluate("el('recentList').querySelectorAll('button').length"), 0);
  await evaluate(`click('openLocal')`);
  await until(() => evaluate('opened.length === 3'), 'local session');
  await evaluate('connected(2)');
  await until(() => evaluate(`el('commandTargets').textContent.includes('PowerShell (local only)')`), 'local destination');
  await evaluate(`document.querySelector('.command-send').click()`);
  assert.ok(await evaluate(`writes.length === 2 && writes[1] === opened[2].request.sessionId && !document.querySelector('.send-target-tab')`));
  await until(() => evaluate("el('recentList').querySelector('button')?.textContent === 'show version'"), 'recent saved command');
  await evaluate(`
    window.replay = [];
    window.shellx.write = async (id, data) => { replay.push([id,data]); return true; };
    window.recentRow = el('recentList').querySelector('button');
    recentRow.dispatchEvent(new MouseEvent('click', {detail:1}));
  `);
  assert.ok(await evaluate("replay.length === 1 && replay[0][0] === opened[2].request.sessionId && replay[0][1] === 'show version'"));
  await evaluate("recentRow.dispatchEvent(new MouseEvent('click', {detail:2}))");
  await until(() => evaluate("replay.length === 2"), 'double-click submits once');
  assert.ok(await evaluate("replay[1][0] === replay[0][0] && replay[1][1] === '\\r'"));
  await evaluate(`
    window.replayClick = detail => recentRow.dispatchEvent(new MouseEvent('click', {detail}));
    document.querySelector('#tabList .tab').click();
    click('sendToAll'); click('sendToAll');
    replay.length = 0;
    replayClick(1);
  `);
  assert.deepEqual(await evaluate('replay'), await evaluate("opened.slice(0, 2).map(item => [item.request.sessionId, 'show version'])"));
  await evaluate('replayClick(2)');
  await until(() => evaluate('replay.length === 4'), 'recent command submitted to both devices');
  assert.deepEqual(await evaluate('replay.slice(2)'), await evaluate("opened.slice(0, 2).map(item => [item.request.sessionId, '\\r'])"));
  await evaluate(`
    click('sendToAllTargets');
    window.secondTarget = el('sendTargetList').children[1].querySelector('input');
    secondTarget.click();
    replay.length = 0;
    replayClick(1);
    secondTarget.click();
    replayClick(2);
  `);
  await until(() => evaluate("el('toast').textContent.includes('Targets or input changed')"), 'changed recipients block submission');
  assert.deepEqual(await evaluate('replay'), await evaluate("[[opened[0].request.sessionId, 'show version']]"));
  await evaluate("click('sendToAllTargets')");
  await evaluate(`recentRow.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}));
    document.querySelectorAll('.manager-context-menu button')[1].click()`);
  assert.ok(await evaluate("el('commandDialog').open && el('commandText').value === 'show version' && !el('commandName').value"));
  await evaluate("click('cancelCommand'); click('recentToggle')");
  assert.ok(await evaluate("el('recentList').hidden"));
  await evaluate("click('recentToggle'); click('openSettings'); click('settingsRecentTab'); click('recentEnabled')");
  assert.ok(await evaluate("el('recentCommands').hidden && !el('recentClear').disabled"));
  await evaluate(`click('recentEnabled'); click('recentClear'); el('recentConfirm').querySelector('[value="clear"]').click()`);
  await until(() => evaluate("el('recentClear').disabled && !el('recentList').querySelector('button')"), 'clear recent commands');
  await evaluate("el('settingsDialog').close()");
  await evaluate(`
    window.pasteFixture = text => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      document.querySelector('.terminal-pane.active .xterm-helper-textarea')
        .dispatchEvent(new ClipboardEvent('paste',{clipboardData, bubbles:true, cancelable:true}));
    };
    replay.length = 0;
    pasteFixture('show clock');
  `);
  await until(() => evaluate("!el('safePasteDialog').open && replay.length === 2 && replay.every(item => item[1] === 'show clock')"), 'single line broadcasts directly');
  await evaluate("replay.length = 0; pasteFixture('one\\ntwo')");
  assert.ok(await evaluate("el('safePasteDialog').open && el('pasteTargets').textContent.includes('router:23') && !replay.length"));
  await evaluate("el('safePasteDialog').requestClose()");
  await until(() => evaluate("!el('pastePreview').value"), 'cancel clears clipboard preview');
  await evaluate("pasteFixture('one\\r\\ntwo\\n');click('sendToAll');click('confirmPaste')");
  await until(() => evaluate("el('toast').textContent.includes('Paste canceled')"), 'changed targets cancel paste');
  assert.equal(await evaluate("replay.length"), 0);
  await evaluate("pasteFixture('show clock\\r\\n')");
  assert.ok(await evaluate("!el('safePasteDialog').open"));
  await until(() => evaluate("replay.length === 1 && replay[0][1] === 'show clock'"), 'paste without trailing return');
  await evaluate("pasteFixture('one\\ntwo');window.editPaste = value => {el('pastePreview').value = value;el('pastePreview').dispatchEvent(new Event('input'))}");
  assert.ok(await evaluate("document.activeElement === el('pastePreview') && el('pastePreview').value === 'one\\ntwo' && el('stripPasteRow').hidden"));
  await evaluate("editPaste('')");
  assert.ok(await evaluate("el('confirmPaste').disabled"));
  await evaluate("editPaste('edited\\nsecond\\nthird\\n')");
  assert.ok(await evaluate("el('pasteLines').textContent === '3 lines' && el('stripPasteEnding').checked && !el('stripPasteRow').hidden"));
  await evaluate("click('confirmPaste')");
  await until(() => evaluate("replay.length === 2 && replay[1][1] === 'edited\\rsecond\\rthird' && !el('pastePreview').value"), 'paste edited text only');
  await evaluate("pasteFixture('one\\ntwo\\r\\n');click('stripPasteEnding');click('confirmPaste')");
  await until(() => evaluate("replay.length === 3 && replay[2][1] === 'one\\rtwo\\r'"), 'opt into pasting trailing return');
  await evaluate("click('safePasteEnabled');pasteFixture('direct\\npaste\\n')");
  assert.ok(await evaluate("!el('safePasteDialog').open && replay[3][1] === 'direct\\rpaste\\r' && localStorage.getItem('shellx.safePaste') === 'false'"));
  await evaluate("click('safePasteEnabled')");
  await evaluate(`
    window.shellx.readClipboardText = async () => 'show clock\\n'.repeat(1000) + 'last command';
    document.querySelector('.terminal-pane.active').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
  `);
  await until(() => evaluate("el('safePasteDialog').open && el('pastePreview').value.endsWith('last command')"), 'right click shows the full paste');
  await evaluate("el('safePasteDialog').requestClose()");
  await until(() => evaluate("!el('pastePreview').value && replay.length === 4"), 'dismissed long paste sends nothing');
  await evaluate(`click('closeAllSessions'); opened.forEach(item => item.resolve())`);
  assert.ok(await evaluate("el('connectionDuration').hidden"));
  assert.ok(await evaluate(`el('sendToAll').getAttribute('aria-pressed') === 'false' && !document.querySelector('.tab')`));
  await evaluate(`(() => {
    window.fixturePassword = null;
    window.shellx.getSavedLoginPassword = async () => fixturePassword;
    window.shellx.saveSavedLoginPassword = async (_, pw) => { fixturePassword = pw; return true; };
    window.shellx.deleteSavedLoginPassword = async () => { fixturePassword = null; return true; };
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'shellx.selected-saved-login') throw Error('Fixture quota');
      original.call(this, key, value);
    };
    window.restoreStorage = () => { Storage.prototype.setItem = original; };
    click('openSettingsLogins'); click('addSavedLogin');
    el('savedLoginName').value = 'Test';
    el('savedLoginUsername').value = 'user';
    el('savedLoginPassword').value = 'test-secret';
    click('savedLoginDefault'); click('saveSavedLogin');
  })()`);
  await until(() => evaluate(`el('savedLoginError').textContent.includes('Fixture quota') && el('savedLoginError').checkVisibility()`), 'visible storage error');
  assert.ok(await evaluate(`fixturePassword === null && !el('savedLoginList').children.length && !localStorage.getItem('shellx.default-saved-login')`));
  await evaluate(`restoreStorage(); click('saveSavedLogin')`);
  await until(() => evaluate(`el('savedLoginList').children.length === 1 && fixturePassword === 'test-secret'`), 'retry login save');
  await evaluate(`el('savedLoginList').querySelector('.delete').click()`);
  await until(() => evaluate(`!el('savedLoginList').children.length && !fixturePassword && !el('savedLoginSelect').value`), 'login removal');
  await evaluate(`click('closeSavedLogins'); localStorage.removeItem('shellx.saved-logins'); localStorage.removeItem('shellx.selected-saved-login')`);
  await evaluate(`for (const key of ['profiles','profile-folders','commands','command-folders','recentHosts']) localStorage.removeItem('shellx.'+key)`);
  await reload();
  console.log('Host validation, recovery backups, approval, vault errors, parallel launch and command routing passed.');
}

async function testLoginIsolation(evaluate, send, sshPort, attempts) {
  const reload = async () => {
    await evaluate('window.beforeReload = true; setTimeout(() => location.reload(), 0); true');
    await until(async () => {
      try { return await evaluate('!window.beforeReload && !!document.querySelector("#openTerminalSettings")?.onclick'); }
      catch { return false; }
    }, 'login fixture reload');
  };
  assert.ok(await evaluate('document.querySelector("#usageConsent").matches(":modal")'));
  await evaluate('document.querySelector("#usageConsent").requestClose()');
  await until(() => evaluate('localStorage.getItem("shellx.usage.v1") === "off"'), 'dismissed consent');
  await reload();
  assert.equal(await evaluate('document.querySelector("#usageConsent").open'), false);
  await send('Page.enable');
  const mock = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.stats = [];
    const originalFetch = window.fetch;
    window.fetch = (url, options) => {
      if (!String(url).includes('posthog.com')) return originalFetch(url, options);
      stats.push(JSON.parse(options.body));
      return Promise.resolve(new Response());
    };
  ` });
  await evaluate('localStorage.removeItem("shellx.usage.v1")');
  await reload();
  assert.ok(await evaluate(`(() => {
    const dialog = document.querySelector('#usageConsent');
    const details = dialog.querySelector('details');
    if (details.open || dialog.innerText.includes('PostHog')) return false;
    details.querySelector('summary').click();
    return details.open && dialog.innerText.includes('PostHog') && dialog.innerText.includes('IP address')
      && dialog.matches(':modal') && localStorage.getItem('shellx.usage.v1') === null;
  })()`));
  assert.deepEqual(await evaluate('stats'), []);
  await evaluate('document.querySelector("#usageConsent button[value=allow]").click()');
  await until(() => evaluate('stats.length === 1'), 'opted-in start');
  const first = await evaluate('stats[0]');
  assert.equal(first.event, 'app_started');
  assert.match(first.distinct_id, /^[a-f0-9-]{36}$/);
  await reload();
  assert.equal(await evaluate('stats[0].distinct_id'), first.distinct_id);
  await evaluate(`
    document.querySelector('#openSettings').click();
    document.querySelector('#settingsPrivacyTab').click();
  `);
  const review = choice => evaluate(`(async () => {
    const button = document.querySelector('#reviewUsageConsent');
    const dialog = document.querySelector('#usageConsent');
    button.focus();
    button.click();
    if (!dialog.matches(':modal') || dialog.querySelector('details').open) return false;
    dialog.querySelector('summary').click();
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
    if ('${choice}' === 'dismiss') dialog.requestClose();
    else dialog.querySelector('button[value="${choice}"]').click();
    await closed;
    if (!document.querySelector('#settingsDialog').matches(':modal') || document.activeElement !== button) return false;
    return [document.querySelector('#usageEnabled').checked, localStorage.getItem('shellx.usage.v1'), stats.length];
  })()`);
  assert.deepEqual(await review('allow'), [true, first.distinct_id, 1]);
  assert.deepEqual(await review('dismiss'), [true, first.distinct_id, 1]);
  assert.deepEqual(await review('decline'), [false, 'off', 1]);
  assert.deepEqual(await review('dismiss'), [false, 'off', 1]);
  const [enabled, renewedId, eventCount] = await review('allow');
  assert.ok(enabled && renewedId !== first.distinct_id && eventCount === 1);
  await evaluate("document.querySelector('#reviewUsageConsent').click()");
  for (const type of ['rawKeyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  assert.ok(await evaluate(`document.querySelector('#settingsDialog').matches(':modal')
    && !document.querySelector('#usageConsent').open && document.activeElement.id === 'reviewUsageConsent'`));
  assert.equal(await evaluate('localStorage.getItem("shellx.usage.v1")'), renewedId);
  await evaluate(`
    document.querySelector('#usageEnabled').click();
    document.querySelector('#settingsDialog').close();
    document.querySelector('[data-split-count="2"]').click();
  `);
  assert.equal(await evaluate('stats.length'), 1);
  assert.equal(await evaluate('localStorage.getItem("shellx.usage.v1")'), 'off');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: mock.identifier });
  await reload();
  await testEditorsAndLayouts(evaluate, send, reload);
  await testLibraryAndRouting(evaluate, reload);
  await evaluate(`(() => {
    const id = crypto.randomUUID();
    localStorage.setItem('shellx.saved-logins', JSON.stringify([{id, name:'Fixture', username:'test'}]));
    localStorage.setItem('shellx.default-saved-login', id);
    localStorage.setItem('shellx.selected-saved-login', '');
    localStorage.setItem('shellx.profiles', JSON.stringify([{
      id:crypto.randomUUID(), host:'profile.invalid', name:'Fixture', protocol:'ssh',
      username:'profile-user', port:2222, authType:'password'
    }]));
  })()`);
  await reload();
  assert.equal(await evaluate('document.querySelector("#savedLoginSelect").value'), '', 'No saved login survives reload');
  await evaluate(`(() => {
    window.requests = [];
    window.testPassword = 'first';
    window.shellx.getProfilePassword = async () => window.testPassword;
    window.shellx.getSavedLoginPassword = async () => { throw Error('Unexpected login lookup'); };
    window.shellx.connect = async request => { requests.push(request); throw Error('Fixture failure'); };
    document.querySelector('.profile-connect').click();
  })()`);
  const failed = n => until(() => evaluate('requests.length === ' + n + ' && !!document.querySelector(".tab.active.error")'), 'failed fixture ' + n);
  await failed(1);
  assert.ok(await evaluate(`requests[0].password === 'first' && !document.querySelector('#password').value`));
  await evaluate(`window.testPassword = 'second'; document.querySelector('.tab.active .tab-reconnect').click()`);
  await failed(2);
  assert.ok(await evaluate("requests[1].password === 'second'"));
  await evaluate(`(() => {
    window.testPassword = 'third';
    document.querySelector('.tab.active').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
    [...document.querySelectorAll('.manager-context-menu button')].find(b => b.textContent === 'Duplicate session').click();
  })()`);
  await failed(3);
  assert.ok(await evaluate("requests[2].password === 'third' && requests[2].sessionId !== requests[1].sessionId"));
  await evaluate(`document.querySelector('#host').value = 'next.invalid'; document.querySelector('#quickConnect').click()`);
  await failed(4);
  assert.ok(await evaluate(`requests[3].host === 'next.invalid' && !requests[3].password && !requests[3].username &&
    requests[3].authType === 'interactive' && requests[3].port === 22`), 'quick connect is independent of the profile');

  await evaluate(`document.querySelector('#host').value = 'manual.invalid';
    document.querySelector('#authType').value = 'password';
    document.querySelector('#password').value = 'manual';
    document.querySelector('#quickConnect').click()`);
  await failed(5);
  await evaluate('document.querySelector(".tab.active .tab-reconnect").click()');
  await failed(6);
  assert.ok(await evaluate(`requests[4].password === 'manual' && requests[5].authType === 'password' &&
    !requests[5].password && !document.querySelector('#password').value`), 'manual password is single-use');

  await evaluate(`window.released = [];
    window.shellx.releaseKey = async id => released.push(id);
    window.shellx.selectPrivateKey = async () => ({id:'fixture-key', name:'fixture.pem'});
    document.querySelector('#openConnectionOptions').click();
    document.querySelector('#authType').value = 'key';
    document.querySelector('#authType').dispatchEvent(new Event('change'));
    document.querySelector('#chooseKey').click()`);
  await until(() => evaluate('document.querySelector("#passphrase").checkVisibility()'), 'key passphrase');
  await evaluate(`document.querySelector('#passphrase').value = 'manual-key';
    document.querySelector('#saveOptions').click();
    document.querySelector('#host').value = 'key.invalid';
    document.querySelector('#quickConnect').click()`);
  await failed(7);
  await evaluate('document.querySelector(".tab.active .tab-reconnect").click()');
  await failed(8);
  assert.ok(await evaluate(`requests[6].passphrase === 'manual-key' && !requests[7].passphrase &&
    requests[7].promptPassphrase && requests[7].keyId === 'fixture-key' && !document.querySelector('#passphrase').value`),
    'key retry prompts again without storing the passphrase');
  await evaluate(`document.querySelector('.tab.active').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}));
    [...document.querySelectorAll('.manager-context-menu button')].find(b => b.textContent === 'Duplicate session').click()`);
  await failed(9);
  await evaluate(`document.querySelector('.tab.active .tab-close').click()`);
  assert.deepEqual(await evaluate('released'), [], 'original tab still needs its key');
  await evaluate(`document.querySelector('#closeAllSessions').click()`);
  assert.deepEqual(await evaluate('released'), ['fixture-key'], 'last tab releases the selected key');

  // Force the event to arrive before the first connect promise settles.
  await evaluate(`(() => {
    window.pending = [];
    window.shellx.connect = request => new Promise((resolve, reject) => pending.push({request, reject}));
    window.tryQuick = () => {
      document.querySelector('#host').value = 'pending.invalid';
      document.querySelector('#quickConnect').click();
    };
    tryQuick();
  })()`);
  await until(() => evaluate('pending.length === 1'), 'pending login');
  await evaluate(`window.__TAURI__.event.emit('session-event', {
    sessionId: pending[0].request.sessionId, type:'error', message:'Authentication cancelled.'
  })`);
  await until(() => evaluate('!!document.querySelector(".tab.active.error")'), 'early cancellation event');
  await evaluate('tryQuick()');
  await until(() => evaluate('pending.length === 2'), 'next login after cancellation');
  await evaluate('pending[0].reject(Error("late completion"))');
  await evaluate('tryQuick()');
  assert.equal(await evaluate('pending.length'), 2, 'late completion cannot clear a different pending login');
  await evaluate('pending[1].reject(Error("fixture finished"))');
  await evaluate(`for (const key of ['profiles','saved-logins','default-saved-login','selected-saved-login']) localStorage.removeItem('shellx.'+key)`);
  await reload();

  // Use the real SSH transport. Cancelling either terminal prompt must not submit an answer.
  await evaluate(`(async () => {
    window.promptCount = 0;
    window.stopPrompts = await window.__TAURI__.event.listen('session-event', ({payload}) => {
      if (payload.type === 'auth-prompt') window.promptCount++;
    });
  })()`);
  for (const [index, username] of ['', 'fixture'].entries()) {
    await evaluate(`document.querySelector('#host').value = '127.0.0.1';
      document.querySelector('#port').value = ${sshPort};
      document.querySelector('#username').value = '${username}';
      document.querySelector('#quickConnect').click()`);
    await until(async () => {
      const state = await evaluate(`({
        count: window.promptCount,
        focused: document.activeElement.matches('.xterm-helper-textarea'),
        status: document.querySelector('.tab.active')?.dataset.status,
        trust: document.querySelector('#hostTrust').open
      })`);
      if (state.trust || state.status === 'error') throw Error('Unexpected SSH prompt state: ' + JSON.stringify(state));
      return state.count === index + 1 && state.focused;
    }, 'SSH ' + (username ? 'password' : 'username') + ' prompt');
    if (!index) {
      await evaluate(`document.querySelector('#openLocal').click()`);
      await until(() => evaluate(`!!document.querySelector('.tab.active.connected') && !!document.querySelector('.tab[data-status="authenticating"]')`), 'PowerShell beside pending SSH');
      await evaluate(`document.querySelector('.tab.active .tab-close').click()`);
      await until(() => evaluate(`document.activeElement.matches('.xterm-helper-textarea')`), 'return to SSH');
    }
    const before = attempts();
    await send('Input.insertText', {text:'partial'});
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {type, key:'c', code:'KeyC', windowsVirtualKeyCode:67, modifiers:2});
    }
    await until(() => evaluate('!!document.querySelector(".tab.active.error")'), 'SSH cancellation');
    assert.equal(attempts(), before, 'Ctrl+C must not send a partial answer');
    await evaluate('document.querySelector(".tab.active .tab-close").click()');
  }
  await evaluate('window.stopPrompts()');
  await reload();
  console.log('Login selection, profile isolation, password refresh and Ctrl+C cancellation passed.');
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
      const session = accept();
      session.on('sftp', allow => {
        // Reproduce servers that expand the channel window before confirming SFTP.
        client._protocol.channelWindowAdjust(session._chanInfo.outgoing.id, 65536);
        serveFiles(allow);
      }).on('pty', allow => allow?.()).on('shell', allow => {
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
    const view = await attachWebView(child, debugPort);
    ws = view.ws;
    const { evaluate, send } = view;
    await testLoginIsolation(evaluate, send, sshPort, () => authAttempts);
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
      return !settings.open && !actions.hidden && document.querySelector('#openSftp').disabled &&
        [...document.querySelectorAll('.side-rail .rail-button')].every(button => button.querySelector('.rail-icon'));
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
    const loginRequest = {sessionId:randomUUID(), host:'127.0.0.1', port:telnetPort, username:'fixture', password};
    await evaluate('window.shellx.connectTelnet(' + JSON.stringify(loginRequest) + ')');
    const loginSocket = await until(() => telnetClients.at(-1), 'Telnet login socket');
    let replies = '';
    loginSocket.on('data', data => { replies += data.toString(); });
    loginSocket.write('Username: ');
    await until(() => replies === 'fixture\r\n', 'Telnet username');
    loginSocket.write('\r\nPassword: ');
    await until(() => replies === 'fixture\r\n' + password + '\r\n', 'Telnet password');
    await evaluate('window.shellx.disconnect(' + JSON.stringify(loginRequest.sessionId) + ')');
    console.log('Telnet login answered the username and password prompts.');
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
      if (protocol === 'ssh') await testFiles(evaluate, send);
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
    await until(() => evaluate(`document.querySelector('.terminal-pane.active .xterm-cursor')?.parentNode.textContent.includes('>')`), 'visible local prompt');
    await evaluate("document.querySelector('.terminal-pane.active .xterm-helper-textarea').focus()");
    await send('Input.insertText', {text:'Get-Location'});
    await until(() => evaluate(`document.querySelector('.terminal-pane.active .xterm-rows').textContent.includes('Get-Location')`), 'visible typed command');
    await send('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\\r'});
    await send('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await until(() => evaluate(`document.querySelector('#recentList button')?.textContent === 'Get-Location'`), 'recent command without PowerShell prompt');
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
      const search = document.querySelector('#profileSearch');
      search.value = 'Child';
      search.dispatchEvent(new Event('input'));
      const row = document.querySelector('#profileList [data-profile-id]');
      const activeRow = document.querySelector('#sessionList .manager-session');
      const [parent, child] = document.querySelectorAll('#tabList .tab');
      parent.click();
      if (row.classList.contains('current')) return false;
      child.click();
      const stable = row.isConnected && row.classList.contains('current') && activeRow.isConnected &&
        search.value === 'Child' && document.querySelectorAll('#profileList .folder-item').length === 2;
      search.value = '';
      search.dispatchEvent(new Event('input'));
      return stable && document.querySelectorAll('#profileList [data-profile-id]').length === 2;
    })()`), 'filtered profiles and active sessions keep their rows on tab switch');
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
      await until(() => evaluate('document.querySelector("#profileDialog").open'), 'profile editor');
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
