import test from 'node:test';
import assert from 'node:assert/strict';
import { ciscoMatches, createCiscoHighlighter } from '../src/cisco-highlighting.mjs';

function makeLine(text, colored = new Set()) {
  return { getCell(column) { return { getWidth: () => 1, getChars: () => text[column] || '', isFgDefault: () => !colored.has(column) }; } };
}

test('highlights Cisco status and errors as complete words', () => {
  const text = 'Interface is up, line protocol is down; 2 errors; warning';
  const found = ciscoMatches(makeLine(text), text.length);
  assert.deepEqual(found.map(({ x, width }) => text.slice(x, x + width)), ['up', 'down', 'errors', 'warning']);
  assert.equal(found[0].color, '#6edba5');
  assert.equal(found[1].color, '#f18585');
  assert.equal(found[3].color, '#e8c568');
  assert.deepEqual(ciscoMatches(makeLine('startup downtime'), 16), []);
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
