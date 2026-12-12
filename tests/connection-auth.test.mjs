import test from 'node:test';
import assert from 'node:assert/strict';
import { savedCredentials } from '../src/connection-auth.mjs';

function fixture(protocol = 'ssh', savedLoginId = null) {
  const connectionRequest = { host: 'switch.invalid', port: protocol === 'ssh' ? 22 : 23,
    username: savedLoginId ? '' : 'operator', authType: protocol === 'ssh' ? 'password' : 'interactive' };
  const session = { protocol, profileId: 'switch', savedLoginId, connectionRequest };
  const profile = { id: session.profileId, protocol, savedLoginId, ...connectionRequest };
  const data = { profiles: [profile], savedLogins: [{ id: 'login', username: 'admin' }] };
  const resolve = api => savedCredentials(session, () => data, api);
  return { session, data, profile, resolve };
}

test('profile passwords are read for each attempt, without caching or falling back on a vault error', async () => {
  const { session, resolve } = fixture();
  for (const password of ['old', 'new', null]) {
    const result = await resolve({ getProfilePassword: async id => {
      assert.equal(id, 'switch');
      return password;
    } });
    assert.deepEqual(result, password ? { password } : {});
    assert.ok(!Object.hasOwn(session.connectionRequest, 'password'));
  }
  await assert.rejects(resolve({ getProfilePassword: async () => { throw Error('unavailable'); } }), /Could not read/);
});

test('a change of target or login source prevents reuse of a profile password', async () => {
  for (const change of [{host:'other.invalid'}, {port:2222}, {protocol:'telnet'},
    {authType:'agent'}, {username:'other'}, {savedLoginId:'login'}]) {
    const { profile, resolve } = fixture();
    Object.assign(profile, change);
    await assert.rejects(resolve({}), /settings changed/);
  }
  const { data, resolve } = fixture();
  await assert.rejects(resolve({ getProfilePassword: async () => {
    data.profiles = [];
    return 'old';
  } }), /settings changed/);
});

test('saved SSH and Telnet logins refresh on retry and stop when removed', async () => {
  for (const protocol of ['ssh', 'telnet']) {
    const { data, resolve } = fixture(protocol, 'login');
    let password = 'first';
    const api = { getSavedLoginPassword: async id => id === 'login' ? password : null };
    assert.deepEqual(await resolve(api), { username:'admin', password });
    password = 'second';
    assert.deepEqual(await resolve(api), { username:'admin', password });
    password = null;
    await assert.rejects(resolve(api), /saved login/);
    data.savedLogins = [];
    await assert.rejects(resolve(api), /unavailable/);
  }
});

test('a login changed during a lookup and multiline Telnet credentials are rejected', async () => {
  const { data, resolve } = fixture('telnet', 'login');
  await assert.rejects(resolve({ getSavedLoginPassword: async () => 'a\rb' }), /line breaks/);
  await assert.rejects(resolve({ getSavedLoginPassword: async () => {
    data.savedLogins[0].username = 'different';
    return 'old';
  } }), /settings changed/);
});

test('manual SSH credentials and sessions without saved logins need no vault access', async () => {
  const { session, resolve } = fixture();
  session.profileId = undefined;
  assert.deepEqual(await resolve({}), {});
  assert.deepEqual(await fixture('telnet').resolve({}), {});
});
