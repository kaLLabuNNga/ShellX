import assert from 'node:assert/strict';
import test from 'node:test';
import xterm from '@xterm/xterm';
import { terminalText } from '../src/terminal-text.mjs';

test('exports retained history with logical lines, Unicode and no ANSI formatting', async () => {
  const terminal = new xterm.Terminal({ cols: 5, rows: 3, allowProposedApi: true });
  try {
    await new Promise(done => terminal.write('AB   C\r\n\x1b[32mGrün\x1b[0m\r\n\r\nX', done));
    terminal.scrollToTop();
    assert.equal(terminalText(terminal), 'AB   C\r\nGrün\r\n\r\nX');
  } finally { terminal.dispose(); }
});
