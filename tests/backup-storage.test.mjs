import test from 'node:test';
import assert from 'node:assert/strict';
import { persistEdit } from '../src/backup-storage.mjs';

function fixture() {
  const values = new Map([['shellx.profiles', '[{"id":"router"}]'], ['shellx.default-saved-login', 'user']]);
  const secrets = new Map([['router', 'before'], ['user', 'original']]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      if (key === 'shellx.selected-saved-login') throw Error('Quota exceeded');
      values.set(key, value);
    },
    removeItem: key => values.delete(key)
  };
  const api = {};
  for (const type of ['Profile','SavedLogin']) {
    api['get' + type + 'Password'] = async id => secrets.get(id) ?? null;
    api['save' + type + 'Password'] = async (id, value) => { secrets.set(id, value); return true; };
    api['delete' + type + 'Password'] = async id => secrets.delete(id);
  }
  return { values, storage, api, secrets };
}

test('quota failure rolls back edits, new passwords, deletions and login defaults', async () => {
  for (const [group, id, password] of [['profile','router','new'], ['profile','copy','new'], ['login','user',null]]) {
    const { values, storage, api, secrets } = fixture();
    const before = structuredClone({values, secrets});
    const data = { profiles: [], savedLogins: [], defaultLoginId: null, selectedLoginId: '' };
    await assert.rejects(persistEdit(storage, data, api, { group, id, password }), /Quota/);
    assert.deepEqual({values, secrets}, before);
  }
});

test('failed vault writes keep metadata unchanged, retry succeeds without storing secrets in metadata', async () => {
  const { values, storage, api, secrets } = fixture();
  const before = new Map(values);
  const secret = { group: 'profile', id: 'router', password: null };
  await assert.rejects(persistEdit(storage, {profiles: []}, { ...api, deleteProfilePassword: async () => false }, secret), /Windows/);
  assert.deepEqual(values, before);
  await persistEdit(storage, {profiles: []}, api, secret);
  assert.equal(values.get('shellx.profiles'), '[]');
  assert.equal(secrets.has('router'), false);
  assert.equal(values.get('shellx.default-saved-login'), 'user');
});

test('failed rollback is reported explicitly', async () => {
  const { storage, api } = fixture();
  api.saveSavedLoginPassword = async () => { throw Error('unavailable'); };
  await assert.rejects(persistEdit(storage, {selectedLoginId:''}, api,
    {group:'login', id:'user', password:null}), /previous password could not be restored/);
});
