import test from 'node:test';
import assert from 'node:assert/strict';
import { ciscoMatches, createCiscoHighlighter } from '../src/cisco-highlighting.mjs';

function makeLine(text, colored = new Set()) {
  return { getCell(column) { return { getWidth: () => 1, getChars: () => text[column] || '', isFgDefault: () => !colored.has(column) }; } };
}

test('highlights Cisco status and errors as complete words', () => {
  const text = 'Interface is up, line protocol is down; 2 errors; warning';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['Interface', 'up', 'down', 'errors', 'warning']);
  assert.equal(found[1].color, '#38f590');
  assert.equal(found[2].color, '#ff7979');
  assert.equal(found[4].color, '#ffdb55');
  assert.deepEqual(ciscoMatches(makeLine('startup downtime'), 16), []);
});

test('highlights Cisco configuration, interfaces, IPv4 and MAC addresses', () => {
  const text = 'interface GigabitEthernet1/0/1 ip address 192.168.10.1/24 0011.2233.aabb';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['interface', 'GigabitEthernet1/0/1', 'ip', 'address', '192.168.10.1/24', '0011.2233.aabb']);
  assert.equal(found[1].color, '#ff73fa');
  assert.equal(found[4].color, '#ffcd80');
  assert.equal(found[5].color, '#dca8ff');
});

test('rejects invalid IPv4 addresses and does not color parts of interface names twice', () => {
  const text = '999.168.1.1 Vlan20 err-disabled';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['Vlan20', 'err-disabled']);
});

test('distinguishes Cisco interface status columns using the selected palette', () => {
  const text = 'Gi1/0/4  notconnect  5  auto  auto  unknown';
  const matches = ciscoMatches(makeLine(text), text.length, { port: '#ee88ff', warning: '#ffee33' });
  assert.deepEqual(matches.map(m => [text.slice(m.x, m.x + m.width), m.color]), [
    ['Gi1/0/4', '#ee88ff'], ['unknown', '#ffee33']
  ]);
});

test('does not override a server-assigned foreground color', () => {
  const text = 'up down';
  const found = ciscoMatches(makeLine(text, new Set([0])), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['down']);
});

test('updates visible decorations and removes them when disabled', async () => {
  const disposed = [], decorations = [];
  const buffer = { type: 'normal', baseY: 0, cursorY: 0, viewportY: 0, getNullCell: () => ({}), getLine: () => makeLine('link up') };
  const subscription = () => ({ dispose() {} });
  const terminal = { cols: 7, rows: 1, buffer: { active: buffer, onBufferChange: subscription }, onWriteParsed: subscription, onScroll: subscription, onResize: subscription,
    registerMarker() { const marker = { dispose() { disposed.push(marker); } }; return marker; },
    registerDecoration(options) { decorations.push(options); } };
  const highlighter = createCiscoHighlighter(terminal, true);
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal(decorations.length, 1);
  assert.equal(decorations[0].x, 5);
  highlighter.setEnabled(false);
  assert.equal(disposed.length, 1);
  highlighter.dispose();
});

test('custom matches are literal, case insensitive and take precedence over built-in rules', () => {
  const text = 'UP[1] up. upx UP[1]';
  const palette = {positive:'#00ff00', customRules:[
    {text:'up[1]',color:'#004488'}, {text:'Up.',color:'#ff8800'}, {text:'UP',color:'#123456'}
  ]};
  const found = ciscoMatches(makeLine(text,new Set([15])),text.length,palette);
  assert.deepEqual(found.map(m=>[m.x,m.width,m.color]),[[0,5,'#004488'],[6,3,'#ff8800'],[10,2,'#123456']]);
});

test('hidden panes skip work, visible panes reuse markers and respect later device colors', async () => {
  const wait = () => new Promise(resolve => setTimeout(resolve,130));
  let write, colored = false, scans = 0, added = 0, removed = 0;
  const subscription = () => ({dispose() {}});
  const active = {
    type:'normal', baseY:0, viewportY:0, cursorY:0, getNullCell: () => ({}),
    getLine() { scans++; return makeLine('up', colored ? new Set([1]) : new Set()); }
  };
  const terminal = {
    cols:2, rows:1, buffer:{active,onBufferChange:subscription}, onScroll:subscription, onResize:subscription,
    onWriteParsed(fn) { write = fn; return subscription(); },
    registerMarker(line) { return {line, dispose() { removed++; }}; },
    registerDecoration() { added++; }
  };
  const highlighter = createCiscoHighlighter(terminal,true);
  highlighter.setVisible(false);
  write();
  await wait();
  assert.equal(scans,0);
  highlighter.setVisible(true);
  await wait();
  write();
  await wait();
  assert.deepEqual([scans,added,removed],[2,1,0]);
  colored = true;
  write();
  await wait();
  assert.deepEqual([scans,added,removed],[3,1,1]);
  write();
  highlighter.dispose();
  await wait();
  assert.equal(scans,3);
});
