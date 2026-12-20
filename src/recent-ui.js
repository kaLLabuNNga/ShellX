import { attachManagerMenu } from './manager-menu.js';
import { createHistory } from './recent-commands.mjs';

export function setupRecentCommands({ get, insert, save, showToast, discardHistoryInput }) {
  const history = createHistory(localStorage, () => showToast('Could not access recent commands on this PC.'));
  const panel = get('recentCommands');
  const list = get('recentList');
  const toggle = get('recentToggle');
  const resize = get('recentResize');
  const enabled = get('recentEnabled');
  const limit = get('recentLimit');
  const clear = get('recentClear');
  const confirm = get('recentConfirm');
  let submit;

  function askClear() {
    confirm.returnValue = '';
    confirm.showModal();
  }

  function render() {
    const state = history.state;
    enabled.checked = state.enabled;
    limit.value = state.limit;
    clear.disabled = !state.entries.length;
    panel.hidden = !state.enabled;
    toggle.setAttribute('aria-expanded', String(!state.collapsed));
    list.hidden = resize.hidden = state.collapsed;
    submit = null;
    list.replaceChildren();
    if (!state.enabled || state.collapsed) return;
    if (!state.entries.length) {
      const empty = document.createElement('div');
      empty.className = 'manager-empty';
      empty.textContent = 'No recent commands yet.';
      list.append(empty);
    }
    for (const command of state.entries) {
      const row = document.createElement('button');
      row.type = 'button';
      row.title = command + '\nClick to insert. Double-click to run. Uses the same targets as typed input.';
      const label = document.createElement('span');
      label.textContent = command;
      row.append(label);
      row.addEventListener('click', event => {
        if (event.detail === 2) {
          if (submit?.row === row) submit.run?.();
          submit = null;
        } else if (event.detail <= 1) {
          submit = { row, run: insert(command) };
        }
      });
      attachManagerMenu(row, [
        ['Copy', () => window.shellx.writeClipboardText(command).catch(error => showToast(error.message))],
        ['Save in Command Manager…', () => save(command)],
        ['Remove from history', () => {
          history.update({ entries: history.state.entries.filter(item => item !== command) });
          render();
        }],
        ['Clear history…', askClear],
      ]);
      list.append(row);
    }
    list.scrollTop = 0;
  }

  confirm.addEventListener('close', () => {
    if (confirm.returnValue !== 'clear') return;
    discardHistoryInput();
    history.update({ entries: [] });
    render();
  });
  clear.addEventListener('click', askClear);
  enabled.addEventListener('change', () => {
    discardHistoryInput();
    history.update({ enabled: enabled.checked });
    render();
  });
  limit.addEventListener('change', () => {
    if (limit.validity.valid) history.update({ limit: limit.valueAsNumber });
    render();
  });
  toggle.addEventListener('click', () => {
    history.update({ collapsed: !history.state.collapsed });
    render();
  });

  function setHeight(height, persist = false) {
    const max = Math.max(64, Math.floor(panel.parentElement.clientHeight / 2));
    const value = Math.max(64, Math.min(max, Math.round(height)));
    resize.setAttribute('aria-valuemin', '64');
    resize.setAttribute('aria-valuemax', max);
    resize.setAttribute('aria-valuenow', value);
    list.style.setProperty('--recent-height', value + 'px');
    if (persist) history.update({ height: value });
  }
  new ResizeObserver(() => setHeight(history.state.height)).observe(panel.parentElement);
  resize.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    setHeight(Number(resize.getAttribute('aria-valuenow')) + (event.key === 'ArrowUp' ? 32 : -32), true);
  });
  resize.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const start = list.offsetHeight + event.clientY;
    resize.setPointerCapture(event.pointerId);
    const move = e => setHeight(start - e.clientY);
    resize.addEventListener('pointermove', move);
    resize.addEventListener('lostpointercapture', () => {
      resize.removeEventListener('pointermove', move);
      setHeight(Number(resize.getAttribute('aria-valuenow')), true);
    }, { once: true });
  });
  render();
  return {
    get enabled() { return history.state.enabled; },
    record(command) { if (history.record(command)) render(); },
  };
}
