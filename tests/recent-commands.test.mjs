import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, trackEcho } from '../src/recent-commands.mjs';

function fixture(initial = null) {
  let data = initial;
  const storage = { getItem: () => data, setItem: (_, value) => { data = value; } };
  return () => createHistory(storage, () => assert.fail('storage error'));
}

test('recent commands survive reload, deduplicate, trim and respect settings', () => {
  const load = fixture();
  const history = load();
  assert.equal(history.state.limit, 100);
  for (let i = 0; i < 105; i++) history.record('show ' + i);
  assert.equal(load().state.entries.length, 100);
  history.record(' show 80 ');
  assert.deepEqual(load().state.entries.slice(0, 2), ['show 80', 'show 104']);
  history.update({ limit: 2, collapsed: true, height: 96, enabled: false });
  history.record('ignored');
  assert.deepEqual(load().state, { entries: ['show 80', 'show 104'], limit: 2, enabled: false, height: 96, collapsed: true });
  history.update({ entries: [] });
  assert.deepEqual(load().state.entries, []);
});

test('reject unsafe commands on capture and on load', () => {
  const blocked = ['enable secret 5 example', 'username user password example', 'snmp-server community test RO',
    'curl https://user:pass@example.org', 'curl --token value', 'set API_KEY=test', 'echo a\nshutdown',
    'show\rversion', 'a\x1b[D', '123456', '********', '', null, {}, 'x'.repeat(2001)];
  const history = fixture(JSON.stringify({ entries: [...blocked, 'show clock', 'show clock'], limit: -1 }))();
  for (const command of blocked) assert.equal(history.record(command), false);
  assert.deepEqual(history.state.entries, ['show clock']);
  assert.equal(history.state.limit, 100);
});

test('storage failures do not silently change the displayed history', () => {
  let errors = 0;
  const history = createHistory({ getItem: () => '{', setItem() { throw Error('full'); } }, () => errors++);
  history.record('show clock');
  assert.equal(errors, 2);
  assert.deepEqual(history.state.entries, []);
});

function terminalFixture(record) {
  let feed;
  const rows = [''];
  const buffer = {
    type: 'normal', cursorX: 0, cursorY: 0, baseY: 0,
    getLine: i => ({ translateToString: (_, start, end) => rows[i].slice(start, end) }),
  };
  const echo = trackEcho({ buffer: { active: buffer }, onLineFeed: fn => { feed = fn; } }, record);
  return {
    show(line) { rows[buffer.cursorY] = line; buffer.cursorX = line.length; },
    input(text, ok = true) { echo.input(text, Promise.resolve(ok)); },
    inputWhileDisabled(text) { echo.input(text, null); },
    discard: echo.discard,
    get editing() { return echo.editing; },
    enter(ok = true) { echo.input('\r', Promise.resolve(ok)); },
    next() { buffer.cursorY++; rows.push(''); buffer.cursorX = 0; feed(); },
    reset: echo.reset,
  };
}

test('clearing or pausing history never records the tail of a partially typed line', async () => {
  const commands = [];
  const tty = terminalFixture(command => commands.push(command));
  for (const start of [tty.input, tty.inputWhileDisabled]) {
    tty.show('sw#');
    start('enable secret ');
    tty.show('sw#enable secret ');
    tty.discard();
    assert.equal(tty.editing, true);
    tty.input('example');
    tty.show('sw#enable secret example');
    tty.enter();
    tty.next();
    assert.equal(tty.editing, false);
  }
  tty.show('sw#');
  tty.input('show clock');
  tty.show('sw#show clock');
  tty.enter();
  await Promise.resolve();
  assert.deepEqual(commands, ['show clock']);
});

test('use visible commands from independent terminals including delayed echo and edits', async () => {
  const commands = [];
  const first = terminalFixture(command => commands.push(command));
  const other = terminalFixture(command => commands.push(command));
  first.input('\x1b[5;1R');
  first.input('\x1b[I');
  first.show('sw#');
  first.input('show clock');
  other.show('PS C:\\> ');
  other.input('Get-Date');
  other.show('PS C:\\> Get-Date');
  other.enter();
  first.enter();
  first.show('sw#show clock');
  first.next();
  first.show('sw#');
  first.input('\x1b[A');
  first.show('sw#show version');
  first.enter();
  first.next();
  await Promise.resolve();
  assert.deepEqual(commands, ['Get-Date', 'show clock', 'show version']);
});

test('ignore login, hidden input, cancelled lines and failed submissions', async () => {
  const commands = [];
  const tty = terminalFixture(command => commands.push(command));
  for (const [prefix, input, echo, ok] of [
    ['Password: ', 'example', 'example', true],
    ['Username: ', 'user', 'user', true],
    ['# ', 'hidden', '', true],
    ['# ', 'show clock', 'show clock', false],
    ['# ', 'line1\rline2', 'line1', true],
    ['# ', 'cancel\x03', 'cancel', true],
  ]) {
    tty.show(prefix);
    tty.input(input);
    tty.show(prefix + echo);
    tty.enter(ok);
    tty.next();
    await Promise.resolve();
  }
  assert.deepEqual(commands, []);
});
