const key = 'shellx.recent-commands';
const sensitive = [
  /password|passwd|passphrase|passwort|secret|token|api[-_ ]?key|private[-_ ]?key|credential|authorization|community\b/i,
  /(?:^|\s)(?:--user|--auth|--key|--header|\/p:.*)(?:\s|=|$)|:\/\/[^/\s]+@/i,
  /\b(?:mysql|mariadb|sqlcmd|redis-cli|curl|docker login|pscp|plink)\b.*\s-[pua]/i,
  /\b(?:sshpass|read-host|net user|cmdkey|snmp-server user|wpa-psk|pre-shared-key)\b/i,
  /^(?:login|enable\s+\S+)\b/i,
];
const loginPrompt = /password|passphrase|passwort|secret|login|username|verification code|one.time|(?:^|\W)(?:pin|otp|mfa|token|code)\b/i;

function safeCommand(value) {
  if (typeof value !== 'string' || value.length > 2000 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)) return '';
  const command = value.trim();
  return sensitive.some(pattern => pattern.test(command)) || /^[\d*•]+$/.test(command) ? '' : command;
}

export function createHistory(storage, onError) {
  let saved;
  try { saved = JSON.parse(storage.getItem(key)); } catch { onError(); }
  const limit = Number.isInteger(saved?.limit) && saved.limit >= 1 && saved.limit <= 1000 ? saved.limit : 100;
  const entries = Array.isArray(saved?.entries) ? saved.entries.map(safeCommand).filter(Boolean) : [];
  let state = {
    enabled: saved?.enabled !== false, limit, entries: [...new Set(entries)].slice(0, limit),
    collapsed: saved?.collapsed === true, height: Number.isInteger(saved?.height) ? saved.height : 160,
  };
  function update(changes) {
    const next = { ...state, ...changes };
    next.entries = next.entries.slice(0, next.limit);
    try { storage.setItem(key, JSON.stringify(next)); }
    catch { onError(); return false; }
    state = next;
    return true;
  }
  return {
    get state() { return state; },
    update,
    record(value) {
      const command = safeCommand(value);
      if (!state.enabled || !command || command === state.entries[0]) return false;
      return update({ entries: [command, ...state.entries.filter(entry => entry !== command)] });
    },
  };
}

// Read the displayed line, including soft wraps. Never build a password buffer from keystrokes.
function lineAt(buffer, row, end) {
  let line = buffer.getLine(row);
  if (!line) return '';
  let text = line.translateToString(end === undefined, 0, end);
  while (line.isWrapped && row > 0 && text.length <= 4096) {
    line = buffer.getLine(--row);
    text = line.translateToString(false) + text;
  }
  return text;
}

export function trackEcho(terminal, record) {
  let prompt;
  let pending;
  let length;
  let generation = 0;
  function reset() { prompt = pending = undefined; generation++; }
  function discard() {
    // Clearing or disabling history does not clear a partly typed terminal line.
    if (prompt !== undefined) prompt = null;
    pending = undefined;
    generation++;
  }

  function accept(line) {
    const { prefix, expires, queued, size } = pending;
    pending = undefined;
    if (Date.now() > expires || !line.startsWith(prefix)) return;
    const command = line.slice(prefix.length);
    if (size !== null && command.length !== size) return;
    const current = generation;
    queued.then(ok => { if (ok && current === generation) record(command); });
  }

  terminal.onLineFeed(() => {
    const buffer = terminal.buffer.active;
    if (!pending || buffer.type !== 'normal') return;
    accept(lineAt(buffer, buffer.baseY + buffer.cursorY - 1));
  });

  function input(data, queued) {
    const buffer = terminal.buffer.active;
    if (buffer.type !== 'normal' || /[\x03\x04\x15\x1a]/.test(data)) return reset();
    // Multi-line pastes and terminal replies are not individual shell commands.
    const text = data.replace(/^\x1b\[200~|\x1b\[201~$/g, '');
    if (terminalReply(text)) return;
    if (!queued || /[\r\n]./s.test(text)) {
      reset();
      if (!/[\r\n]$/.test(text)) prompt = null;
      return;
    }
    if (prompt === undefined) {
      if (text === '\r' || text === '\n') return;
      const prefix = lineAt(buffer, buffer.baseY + buffer.cursorY, buffer.cursorX);
      prompt = loginPrompt.test(prefix) || prefix.length > 2048 ? null : prefix;
      length = 0;
    }
    if (prompt === null) {
      if (/[\r\n]$/.test(text)) prompt = undefined;
      return;
    }
    const added = text.replace(/[\r\n]$/, '');
    if (/[\x00-\x1f\x7f]/.test(added)) length = null;
    else if (length !== null) length += added.length;
    if (/[\r\n]$/.test(text)) {
      pending = { prefix: prompt, expires: Date.now() + 5000, queued, size: length };
      prompt = undefined;
      // ConPTY may reposition the cursor instead of sending a line feed.
      if (length !== null) {
        const line = lineAt(buffer, buffer.baseY + buffer.cursorY, buffer.cursorX);
        if (line.length === pending.prefix.length + length) accept(line);
      }
    }
  }
  return { input, reset, discard, get editing() { return prompt !== undefined; } };
}

// Focus, cursor position and device reports are sent by xterm itself.
export function terminalReply(data) {
  return /^\x1b\[(?:[IO]|[\d;?>]*[Rcn])$/.test(data);
}
