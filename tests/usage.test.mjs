import test from 'node:test';
import assert from 'node:assert/strict';
import { createUsage } from '../src/usage.mjs';

function fixture() {
  const data = new Map();
  const requests = [];
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  };
  const start = () => createUsage(storage, '1.2.3', (url, options) => {
    requests.push({ url, ...options, body: JSON.parse(options.body) });
  });
  return { start, requests, storage };
}

test('no events or ID before opt-in, after refusal, or with invalid storage', async () => {
  const { start, requests, storage } = fixture();
  const usage = start();
  assert.ok(usage.undecided());
  await usage.started();
  await usage.connected('ssh');
  await usage.layout(2, false);
  usage.choose(false);
  assert.equal(start().undecided(), false);
  await start().started();
  storage.getItem = () => 'host.example';
  await start().started();
  storage.getItem = () => { throw Error('unavailable'); };
  await start().started();
  assert.deepEqual(requests, []);
});

test('only allowlisted event fields reach PostHog', async () => {
  const { start, requests } = fixture();
  const usage = start();
  usage.choose(true);
  await usage.connected({ protocol: 'ssh', host: 'secret' });
  await usage.connected('secret');
  await usage.layout(9, false);
  await usage.connected('ssh');
  await usage.layout(2, true);
  assert.equal(requests.length, 2);
  const [connection, layout] = requests;
  assert.equal(connection.url, 'https://eu.i.posthog.com/i/v0/e/');
  assert.equal(connection.credentials, 'omit');
  assert.equal(connection.referrerPolicy, 'no-referrer');
  const base = { app_version: '1.2.3', $geoip_disable: true, $process_person_profile: false };
  assert.deepEqual(connection.body.properties, { ...base, protocol: 'ssh' });
  assert.deepEqual(layout.body.properties, { ...base, panes: 2, stacked: true });
});

test('ID survives restart, withdrawal aborts pending requests, renewed consent gets a new ID', async () => {
  const { start, requests } = fixture();
  const usage = start();
  usage.choose(true);
  await usage.started();
  usage.choose(true);
  assert.equal(requests[0].signal.aborted, false);
  await start().started();
  assert.equal(requests[0].body.distinct_id, requests[1].body.distinct_id);
  usage.choose(false);
  assert.ok(requests[0].signal.aborted);
  await start().connected('ssh');
  assert.equal(requests.length, 2);
  usage.choose(true);
  await usage.started();
  assert.notEqual(requests[2].body.distinct_id, requests[0].body.distinct_id);
});
