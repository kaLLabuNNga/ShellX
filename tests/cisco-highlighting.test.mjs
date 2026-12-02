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
  assert.equal(found[1].color, '#6edba5');
  assert.equal(found[2].color, '#f18585');
  assert.equal(found[4].color, '#e8c568');
  assert.deepEqual(ciscoMatches(makeLine('startup downtime'), 16), []);
});

test('highlights Cisco configuration, interfaces, IPv4 and MAC addresses', () => {
  const text = 'interface GigabitEthernet1/0/1 ip address 192.168.10.1/24 0011.2233.aabb';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['interface', 'GigabitEthernet1/0/1', 'ip', 'address', '192.168.10.1/24', '0011.2233.aabb']);
  assert.equal(found[1].color, '#79c9e8');
  assert.equal(found[4].color, '#e7bf75');
  assert.equal(found[5].color, '#d8a6ef');
});

test('rejects invalid IPv4 addresses and does not color parts of interface names twice', () => {
  const text = '999.168.1.1 Vlan20 err-disabled';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['Vlan20', 'err-disabled']);
});

test('does not override a server-assigned foreground color', () => {
  const text = 'up down';
  const found = ciscoMatches(makeLine(text, new Set([0])), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['down']);
});

test('updates visible decorations and removes them when disabled', async () => {
  const disposed = [], decorations = [];
  const buffer = { type: 'normal', baseY: 0, cursorY: 0, viewportY: 0, getLine: () => makeLine('link up') };
  const subscription = () => ({ dispose() {} });
  const terminal = { cols: 7, rows: 1, buffer: { active: buffer }, onWriteParsed: subscription, onScroll: subscription, onResize: subscription,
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
