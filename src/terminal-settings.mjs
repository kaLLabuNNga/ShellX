const sections = {
  'Typography': {
    fontFamily: ['Font family', ['Consolas', 'Cascadia Mono', 'Lucida Console', 'Courier New', 'monospace']],
    fontSize: ['Font size (px)', [15, 10, 11, 12, 13, 14, 16, 17, 18, 20, 22, 24, 28, 32]],
    lineHeight: ['Line spacing', [1.05, 1, 1.15, 1.25, 1.35, 1.5]]
  },
  'Terminal colors': {
    foreground: ['Text', '#f1f3ed'], background: ['Background', '#191d19'],
    selectionBackground: ['Selection', '#405877'], cursor: ['Cursor', '#e3e7df']
  },
  'Syntax highlighting': {
    port: ['Interface', '#ff73fa'], positive: ['Up / connected', '#38f590'],
    warning: ['Warning / unknown', '#ffdb55'], error: ['Down / error', '#ff7979'],
    address: ['IP address', '#ffcd80'], mac: ['MAC address', '#dca8ff'], keyword: ['Keyword', '#95caff']
  },
  'Cursor and history': {
    cursorStyle: ['Cursor shape', ['block', 'bar', 'underline']], cursorBlink: ['Blink cursor', true],
    scrollback: ['History (lines)', [10000, 2000, 5000, 25000, 50000]]
  },
  'Keyboard shortcuts': {
    findKey: ['Find in terminal', ['Ctrl+F','Ctrl+Shift+F','F3']],
    restartKey: ['Restart failed session', ['R','Shift+R','F8']],
    copyKey: ['Copy selection', ['Ctrl+Shift+C','Ctrl+Insert']],
    pasteKey: ['Paste clipboard', ['Ctrl+Shift+V','Shift+Insert']]
  },
  'Clipboard': {
    autoCopy: ['Copy selection on mouse release', true],
    rightPaste: ['Paste on right-click', true]
  }
};

const fields = Object.assign({}, ...Object.values(sections));
export const defaults = Object.fromEntries(Object.entries(fields).map(([key,[,spec]]) => [key, Array.isArray(spec) ? spec[0] : spec]));
const storageKey = 'nodebox.terminal-settings';

export function loadSettings(storage) {
  let saved;
  try { saved = JSON.parse(storage.getItem(storageKey)); } catch {}
  const result = { ...defaults };
  for (const [key,[,spec]] of Object.entries(fields)) {
    const value = saved?.[key];
    if (key.endsWith("Key") ? typeof value === "string" && value.length > 0 && value.length <= 80 : Array.isArray(spec) ? spec.includes(value) : typeof spec === 'boolean' ? typeof value === 'boolean' : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) result[key] = value;
  }
  result.customRules = Array.isArray(saved?.customRules) ? saved.customRules.filter(r => typeof r?.text === 'string' && r.text.trim() && validColor(r.color)) : [];
  return result;
}

export function terminalOptions(p) {
  return {
    fontFamily: fontStack(p.fontFamily), fontSize: p.fontSize, lineHeight: p.lineHeight,
    minimumContrastRatio: 4.5, cursorStyle: p.cursorStyle, cursorBlink: p.cursorBlink, scrollback: p.scrollback,
    theme: { background: p.background, foreground: p.foreground, cursor: p.cursor, cursorAccent: p.background,
      selectionBackground: p.selectionBackground, overviewRulerBorder: p.background,
      scrollbarSliderBackground: '#50617499', scrollbarSliderHoverBackground: '#71869bdd', scrollbarSliderActiveBackground: '#93abc4' }
  };
}

function fontStack(font) {
  return font === 'monospace' ? font : '"' + font + '", Consolas, monospace';
}

const validColor = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
const lightColors = {
  foreground:'#202832', background:'#fafcfe', selectionBackground:'#c4daf4', cursor:'#243d5c',
  port:'#92208a', positive:'#08703b', warning:'#875200', error:'#ac2331', address:'#8a5300', mac:'#763097', keyword:'#135f97'
};
const themeKey = 'nodebox.theme';
function bindingFor(e) {
  if (['Control','Alt','Shift','Meta','AltGraph','Dead','Unidentified','Process'].includes(e.key) || e.isComposing) return '';
  const key = e.key === '+' ? 'Plus' : e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+');
}
export function shortcutMatches(event, binding) {
  return bindingFor(event).toLowerCase() === binding.toLowerCase();
}

export function setupTerminalSettings(current, apply) {
  const byId = id => document.getElementById(id);
  const terminal = byId('terminalSettings'), syntax = byId('syntaxSettings');
  const theme = byId('nodeboxTheme');
  const inputs = new Map();
  const preview = terminal.querySelector('pre');
  let draft;
  const persist = () => localStorage.setItem(storageKey, JSON.stringify(current));
  const paletteFor = name => name === 'light' ? lightColors : defaults;
  theme.value = localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  theme.onchange = () => {
    const old = document.documentElement.dataset.theme;
    const palette = Object.fromEntries(Object.keys(lightColors).map(key => [key,current[key]]));
    localStorage.setItem('nodebox.palette.' + old, JSON.stringify(palette));
    let saved;
    try { saved = JSON.parse(localStorage.getItem('nodebox.palette.' + theme.value)); } catch {}
    for (const key of Object.keys(lightColors)) current[key] = validColor(saved?.[key]) ? saved[key] : paletteFor(theme.value)[key];
    document.documentElement.dataset.theme = theme.value;
    localStorage.setItem(themeKey,theme.value);
    persist();
    apply();
  };
  function render() {
    for (const [key,input] of inputs) {
      if (input.type === 'checkbox') input.checked = draft[key];
      else if (input.tagName === 'BUTTON') input.textContent = draft[key];
      else input.value = draft[key];
    }
    Object.assign(preview.style,{fontFamily:fontStack(draft.fontFamily),fontSize:draft.fontSize+'px',lineHeight:draft.lineHeight,color:draft.foreground,background:draft.background});
    for (const span of preview.querySelectorAll('[data-color]')) span.style.color = draft[span.dataset.color];
  }
  function shortcutButton(key) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button shortcut-binding';
    let armed = false;
    button.onclick = () => { armed = true; button.textContent = 'Press a key…'; };
    button.onblur = () => { armed = false; button.textContent = draft[key]; };
    button.onkeydown = e => {
      if (!armed) return;
      e.preventDefault();
      e.stopPropagation();
      const value = bindingFor(e);
      if (!value || e.repeat) return;
      if (Object.keys(sections['Keyboard shortcuts']).some(other => other !== key && draft[other] === value)) {
        button.textContent = 'Already assigned · try again';
        return;
      }
      draft[key] = value;
      armed = false;
      button.textContent = value;
    };
    return button;
  }
  for (const [title, fields] of Object.entries(sections)) {
    const dialog = title === 'Syntax highlighting' ? syntax : terminal;
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = dialog === syntax ? 'Built-in colors' : title;
    group.append(legend);
    for (const [key,[label,spec]] of Object.entries(fields)) {
      const row = document.createElement('label');
      const input = key.endsWith('Key') ? shortcutButton(key) : document.createElement(Array.isArray(spec) ? 'select' : 'input');
      if (input.tagName === 'SELECT') {
        const choices = typeof spec[0] === 'number' ? [...spec].sort((a,b) => a-b) : spec;
        for (const value of choices) input.add(new Option(String(value),value));
      } else if (input.tagName === 'INPUT') input.type = typeof spec === 'boolean' ? 'checkbox' : 'color';
      input.name = key;
      input.setAttribute('aria-label',label);
      input.oninput = () => {
        draft[key] = input.type === 'checkbox' ? input.checked : typeof defaults[key] === 'number' ? Number(input.value) : input.value;
        render();
      };
      inputs.set(key,input);
      row.append(label,input);
      group.append(row);
    }
    dialog.querySelector('.terminal-fields').append(group);
  }
  function addRow(rule) {
    const row = document.createElement('div');
    row.className = 'match-row';
    const term = document.createElement('input'), color = document.createElement('input'), remove = document.createElement('button');
    term.placeholder = 'Word or phrase'; term.setAttribute('aria-label','Match text'); term.value = rule.text; term.required = true;
    term.oninput = () => term.setCustomValidity(term.value.trim() ? '' : 'Enter a word or phrase.');
    color.type = 'color'; color.value = rule.color; color.setAttribute('aria-label','Match color');
    remove.type = 'button'; remove.textContent = 'Remove'; remove.className = 'secondary-button'; remove.onclick = () => row.remove();
    row.append(term,color,remove); byId('customMatches').append(row);
    return term;
  }
  function open(dialog) {
    draft = { ...current };
    render();
    if (dialog === syntax) {
      byId('ciscoHighlighting').checked = localStorage.getItem('nodebox.cisco-highlighting') !== 'false';
      byId('customMatches').replaceChildren();
      for (const rule of current.customRules) addRow(rule);
    }
    dialog.showModal();
  }
  byId('openTerminalSettings').onclick = () => open(terminal);
  byId('openSyntaxSettings').onclick = () => open(syntax);
  byId('addMatch').onclick = () => addRow({text:'',color:current.port}).focus();
  terminal.querySelector('[data-reset]').onclick = () => {
    for (const key of Object.keys(defaults)) if (!(key in sections['Syntax highlighting'])) draft[key] = paletteFor(theme.value)[key] ?? defaults[key];
    render();
  };
  for (const dialog of [terminal,syntax]) {
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      if (dialog === syntax) {
        draft.customRules = [...byId('customMatches').children].map(row => ({text:row.children[0].value.trim(),color:row.children[1].value}));
        localStorage.setItem('nodebox.cisco-highlighting', String(byId('ciscoHighlighting').checked));
      }
      Object.assign(current,draft); persist(); apply(); dialog.close();
    };
  }
}
