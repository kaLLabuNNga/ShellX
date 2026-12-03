export function terminalText(terminal) {
  const buffer = terminal.buffer.active;
  const lines = [];
  let end = buffer.length;
  const cursor = buffer.baseY + buffer.cursorY;
  while (end > cursor + 1 && !buffer.getLine(end - 1).translateToString(true)) end--;
  for (let i = 0; i < end; i++) {
    const line = buffer.getLine(i);
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join('\r\n');
}
