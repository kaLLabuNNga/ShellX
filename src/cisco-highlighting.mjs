// ShellX's Cisco-oriented rules are independently defined; device colors take precedence.
import { defaults } from './terminal-settings.mjs';

const RULES = [
  { pattern: /\b(?:administratively down|err-disabled|down|failed|failure|errors?|invalid|denied)\b/gi, color: 'error' },
  { pattern: /\b(?:warnings?|disabled|inactive|unknown)\b/gi, color: 'warning' },
  { pattern: /\b(?:up|ok|success(?:ful)?|connected|active)\b/gi, color: 'positive' },
  { pattern: /\b(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}\b|\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, color: 'mac' },
  { pattern: /\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, color: 'address', valid: (text) => {
    const [address, prefix] = text.split('/');
    return address.split('.').every((part) => Number(part) <= 255) && (prefix === undefined || Number(prefix) <= 32);
  } },
  { pattern: /\b(?:HundredGigabitEthernet|FortyGigabitEthernet|TwentyFiveGigE|TenGigabitEthernet|GigabitEthernet|FastEthernet|Ethernet|Port-channel|Loopback|Vlan|Te|Gi|Fa|Eth|Po|Lo)\d+(?:[/.:-]\d+)*\b/gi, color: 'port' },
  { pattern: /\b(?:interface|description|hostname|vlan|switchport|trunk|access|shutdown|ip|ipv6|address|route|routing|network|router|neighbor|ospf|bgp|eigrp|spanning-tree|channel-group|port-channel|encapsulation|duplex|speed|mtu|logging|username|password|secret|snmp-server|ntp|access-list|permit|deny)\b/gi, color: 'keyword' }
];

const customCache = new WeakMap();
function highlightRules(palette) {
  const custom = palette.customRules;
  if (!custom?.length) return RULES;
  if (!customCache.has(custom)) {
    const rules = custom.filter(rule => rule.text.trim()).map(rule => ({
      pattern: new RegExp(rule.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      foreground: rule.color
    }));
    customCache.set(custom, [...rules, ...RULES]);
  }
  return customCache.get(custom);
}

// Match terminal cells rather than modifying the data received from the device.
export function ciscoMatches(line, columns, palette = defaults, scratch) {
  let text = '';
  const cells = [];
  for (let column = 0; column < columns; column++) {
    const cell = line.getCell(column, scratch);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    const position = { column, width: cell.getWidth(), defaultColor: cell.isFgDefault() };
    for (let index = 0; index < chars.length; index++) cells.push(position);
    text += chars;
  }
  const matches = [], occupied = new Set();
  for (const rule of highlightRules(palette)) for (const match of text.matchAll(rule.pattern)) {
    if (rule.valid && !rule.valid(match[0])) continue;
    const span = cells.slice(match.index, match.index + match[0].length);
    if (!span.length || span.some((cell) => !cell.defaultColor || occupied.has(cell.column))) continue;
    for (const cell of span) occupied.add(cell.column);
    matches.push({ x: span[0].column, width: span[span.length - 1].column + span[span.length - 1].width - span[0].column, color: rule.foreground ?? palette[rule.color] });
  }
  return matches.sort((a, b) => a.x - b.x);
}

export function createCiscoHighlighter(terminal, initialEnabled, palette = defaults) {
  let enabled = initialEnabled;
  let visible = true;
  let timer = null;
  let decorated = [];
  function clear() {
    clearTimeout(timer);
    timer = null;
    for (const {marker} of decorated) marker.dispose();
    decorated = [];
  }
  const refresh = () => {
    timer = null;
    const buffer = terminal.buffer.active;
    if (!visible || !enabled || buffer.type !== 'normal') return clear();
    // Markers follow their lines when scrollback shifts. Reuse unchanged decorations.
    const previous = new Map();
    for (const entry of decorated) {
      if (!entry.marker.isDisposed) previous.set(entry.marker.line, entry);
    }
    decorated = [];
    const scratch = buffer.getNullCell();
    const cursorLine = buffer.baseY + buffer.cursorY;
    for (let y = buffer.viewportY; y < buffer.viewportY + terminal.rows; y++) {
      const line = buffer.getLine(y);
      if (!line) continue;
      const matches = ciscoMatches(line, terminal.cols, palette, scratch);
      if (!matches.length) continue;
      const old = previous.get(y);
      if (old && old.matches.length === matches.length && matches.every(({x, width, color}, i) =>
        old.matches[i].x === x && old.matches[i].width === width && old.matches[i].color === color)) {
        decorated.push(old);
        previous.delete(y);
        continue;
      }
      const marker = terminal.registerMarker(y - cursorLine);
      if (!marker) continue;
      decorated.push({marker, matches});
      for (const match of matches) terminal.registerDecoration({ marker, x: match.x, width: match.width, foregroundColor: match.color, layer: 'bottom' });
    }
    for (const {marker} of previous.values()) marker.dispose();
  };
  const schedule = () => { if (enabled && visible && timer === null) timer = setTimeout(refresh, 100); };
  const reset = () => { clear(); schedule(); };
  const subscriptions = [terminal.onWriteParsed(schedule), terminal.onScroll(schedule), terminal.onResize(reset), terminal.buffer.onBufferChange(reset)];
  schedule();
  return {
    setEnabled(value) { enabled = value; reset(); },
    setVisible(value) {
      if (visible === value) return;
      visible = value;
      reset();
    },
    dispose() { enabled = false; clear(); for (const subscription of subscriptions) subscription.dispose(); }
  };
}
