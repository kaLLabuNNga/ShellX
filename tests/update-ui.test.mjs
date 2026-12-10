import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { setupUpdates } from '../src/update-ui.mjs';

function startUpdateUI(canInstall) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        hidden: true,
        addEventListener(event, listener) { this[event] = listener; },
        showModal() { this.open = true; }
      });
    }
    return elements.get(id);
  };
  let checks = 0;
  let installs = 0;
  let downloads = 0;
  const update = {
    currentVersion: '0.8.0',
    version: '0.8.1',
    downloadAndInstall() { installs += 1; }
  };
  setupUpdates({ get, showSettings() {}, api: {
    getVersion: async () => '0.8.0',
    canInstallUpdates: async () => canInstall,
    checkForUpdate: async () => { checks += 1; return update; },
    openDownloads: async () => { downloads += 1; }
  } });
  return { get, counts: () => ({ checks, installs, downloads }) };
}

test('startup checks for updates and only explicit confirmation starts installation', async () => {
  const { get, counts } = startUpdateUI(true);
  await setImmediate();
  assert.equal(get('openUpdateSettings').hidden, false);
  assert.equal(get('runningVersion').textContent, 'ShellX 0.8.0');
  assert.equal(get('updateVersion').textContent, 'ShellX 0.8.1 is available');
  assert.deepEqual(counts(), { checks: 1, installs: 0, downloads: 0 });
  await get('reviewUpdate').click();
  assert.equal(get('updateDialog').open, true);
  assert.equal(counts().installs, 0);
  get('updateDialog').open = false;
  await get('confirmUpdate').click();
  assert.equal(counts().installs, 0);
  await get('reviewUpdate').click();
  await get('confirmUpdate').click();
  await get('confirmUpdate').click();
  assert.equal(counts().installs, 1);
});

test('portable ShellX offers a manual download for the same feed', async () => {
  const { get, counts } = startUpdateUI(false);
  await setImmediate();
  assert.equal(get('reviewUpdate').textContent, 'Open downloads');
  await get('reviewUpdate').click();
  assert.equal(get('updateDialog').open, undefined);
  assert.deepEqual(counts(), { checks: 1, installs: 0, downloads: 1 });
});
