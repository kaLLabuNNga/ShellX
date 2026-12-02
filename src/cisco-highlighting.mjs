const WORDS = /\b(administratively down|down|failed|failure|errors?|invalid|up|warnings?|err-disabled)\b/gi;
const COLORS = { up: '#6edba5', warning: '#e8c568', error: '#f18585' };

// Match terminal cells rather than modifying the data received from the device.
export function ciscoMatches(line, columns) {
  let text = '';
  const cells = [];
  for (let column = 0; column < columns; column++) {
    const cell = line.getCell(column);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    for (let index = 0; index < chars.length; index++) cells.push({ column, width: cell.getWidth(), defaultColor: cell.isFgDefault() });
    text += chars;
  }
  const matches = [];
  for (const match of text.matchAll(WORDS)) {
    const span = cells.slice(match.index, match.index + match[0].length);
    if (!span.length || span.some((cell) => !cell.defaultColor)) continue;
    const word = match[0].toLowerCase();
    const color = word === 'up' ? COLORS.up : word.startsWith('warning') ? COLORS.warning : COLORS.error;
    matches.push({ x: span[0].column, width: span[span.length - 1].column + span[span.length - 1].width - span[0].column, color });
  }
  return matches;
}

export function createCiscoHighlighter(terminal, initialEnabled) {
  let enabled = initialEnabled;
  let timer = null;
  let markers = [];
  const clear = () => { for (const marker of markers) marker.dispose(); markers = []; };
  const refresh = () => {
    timer = null;
    clear();
    if (!enabled || terminal.buffer.active.type !== 'normal') return;
    const buffer = terminal.buffer.active;
    const cursorLine = buffer.baseY + buffer.cursorY;
    for (let y = buffer.viewportY; y < buffer.viewportY + terminal.rows; y++) {
      const line = buffer.getLine(y);
      if (!line) continue;
      const matches = ciscoMatches(line, terminal.cols);
      if (!matches.length) continue;
      const marker = terminal.registerMarker(y - cursorLine);
      if (!marker) continue;
      markers.push(marker);
      for (const match of matches) terminal.registerDecoration({ marker, x: match.x, width: match.width, foregroundColor: match.color, layer: 'bottom' });
    }
  };
  const schedule = () => { if (enabled && timer === null) timer = setTimeout(refresh, 100); };
  const subscriptions = [terminal.onWriteParsed(schedule), terminal.onScroll(schedule), terminal.onResize(schedule)];
  if (enabled) schedule();
  return {
    setEnabled(value) { enabled = value; if (timer !== null) clearTimeout(timer); timer = null; clear(); if (enabled) schedule(); },
    dispose() { if (timer !== null) clearTimeout(timer); clear(); for (const subscription of subscriptions) subscription.dispose(); }
  };
}
