import test from 'node:test';
import assert from 'node:assert/strict';
import { canBroadcastTo, recipients, targetLabel, queueInput, formatDuration } from '../src/session-routing.mjs';
import { pasteReview } from '../src/safe-paste.mjs';

test('duration counts whole seconds and does not wrap at midnight', () => {
  assert.equal(formatDuration(999), '00:00:00');
  assert.equal(formatDuration(3661999), '01:01:01');
  assert.equal(formatDuration(360000000), '100:00:00');
});

test('safe paste prompts only for multiple lines after stripping trailing returns', () => {
  assert.equal(pasteReview('show clock').warn, false);
  for (const ending of ['\n', '\r', '\r\n']) {
    assert.deepEqual(pasteReview('show clock  ' + ending.repeat(2)),
      { body: 'show clock  ', lines: 1, trailing: true, warn: false });
    assert.equal(pasteReview(ending.repeat(2)).lines, 0);
    assert.equal(pasteReview(ending + 'command').warn, true);
    const body = ['a', '', 'b'].join(ending);
    assert.deepEqual(pasteReview(body), { body, lines: 3, trailing: false, warn: true });
    assert.equal(pasteReview(body + ending.repeat(3)).body, body);
  }
});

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
