import test from 'node:test';
import assert from 'node:assert/strict';
import { canBroadcastTo, recipients, targetLabel, queueInput } from '../src/session-routing.mjs';

const a = { id: 'a', number: 7, profileName: 'Core', protocol: 'ssh', host: 'router', port: 22, status: 'connected' };
const b = { ...a, id: 'b', number: 8, port: 23 };
const local = { ...a, id: 'pc', number: 9, protocol: 'local' };

test('identical names have stable session numbers and endpoints, independent of order', () => {
  assert.deepEqual([b, a].map(targetLabel), ['#8 Core · SSH router:23', '#7 Core · SSH router:22']);
  assert.notEqual(targetLabel(a), targetLabel({ ...a, number: 9 }));
  assert.match(targetLabel(local), /PowerShell \(local only\)/);
});

test('unselected remote source can broadcast, local input stays local, authentication is isolated', () => {
  const prompt = { ...b, authPrompt: {} };
  const closed = { ...b, status: 'closed' };
  const selected = [a, local, prompt, closed].filter(canBroadcastTo);
  assert.deepEqual(recipients(b, selected, true), [a]);
  assert.deepEqual(recipients(b, selected, false), [b]);
  assert.deepEqual(recipients(local, selected, true), [local]);
  for (const source of [null, prompt, closed]) assert.deepEqual(recipients(source, selected, true), []);
  assert.deepEqual(recipients(b, [], true), []);
});

test('queue failures include both false and rejected writes, without replay', async () => {
  const calls = [];
  const failed = await queueInput([a, b, local], 'fixture', (id, data) => {
    calls.push([id, data]);
    if (id === 'pc') throw Error('closed');
    return Promise.resolve(id === 'a');
  });
  assert.deepEqual(failed, [b, local]);
  assert.deepEqual(calls, [['a', 'fixture'], ['b', 'fixture'], ['pc', 'fixture']]);
});
