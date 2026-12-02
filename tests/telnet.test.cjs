const test = require('node:test');
const assert = require('node:assert/strict');
const { TelnetProtocol } = require('../electron/telnet.cjs');
const { TelnetLogin } = require('../electron/telnet-login.cjs');

test('negotiates fragmented options and reports terminal size', () => {
  const sent = [], received = [];
  const telnet = new TelnetProtocol((data) => sent.push([...data]), (data) => received.push(data), 255, 24);
  telnet.feed(Buffer.from([72, 105, 255]));
  telnet.feed(Buffer.from([253, 31, 255, 251]));
  telnet.feed(Buffer.from([1, 13, 0]));
  assert.deepEqual(sent, [[255, 251, 31], [255, 250, 31, 0, 255, 255, 0, 24, 255, 240], [255, 253, 1]]);
  assert.equal(received.join(''), 'Hi\r');
});

test('handles fragmented UTF-8 and terminal type negotiation', () => {
  const sent = [], received = [];
  const telnet = new TelnetProtocol((data) => sent.push(data), (data) => received.push(data));
  telnet.feed(Buffer.from([255, 253, 24, 255, 250, 24]));
  telnet.feed(Buffer.from([1, 255, 240, 0xc3]));
  telnet.feed(Buffer.from([0xa4]));
  assert.equal(received.join(''), 'ä');
  assert.deepEqual([...sent[0]], [255, 251, 24]);
  assert.equal(sent[1].subarray(4, -2).toString(), 'xterm-256color');
  assert.deepEqual([...telnet.encode('show version\r')], [...Buffer.from('show version\r\n')]);
});

test('refuses unsupported options without exposing negotiation as text', () => {
  const sent = [], received = [];
  const telnet = new TelnetProtocol((data) => sent.push([...data]), (data) => received.push(data));
  telnet.feed(Buffer.from([255, 253, 42, 255, 251, 43, 79, 75]));
  assert.deepEqual(sent, [[255, 252, 42], [255, 254, 43]]);
  assert.equal(received.join(''), 'OK');
});

test('saved login answers fragmented prompts once and does not retry a rejected password', () => {
  const sent = [];
  const login = new TelnetLogin('admin', 'secret', (data) => sent.push(data));
  login.feed('Welcome\r\nUser');
  login.feed('name: ');
  login.feed('\r\nPass');
  login.feed('word: ');
  login.feed('\r\nPassword: ');
  assert.deepEqual(sent, ['admin\r', 'secret\r']);
});

test('password-only prompt works and manual cancellation suppresses automatic login', () => {
  const sent = [];
  const login = new TelnetLogin('admin', 'secret', (data) => sent.push(data));
  login.feed('Password:');
  assert.deepEqual(sent, ['secret\r']);
  const cancelled = new TelnetLogin('admin', 'secret', (data) => sent.push(data));
  cancelled.cancel();
  cancelled.feed('Username:');
  assert.equal(sent.length, 1);
});
