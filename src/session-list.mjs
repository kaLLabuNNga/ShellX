// Keep the row and its listeners alive for the lifetime of the tab.
export function createSessionRow(session, { selectSession, openProfileForm, removeSession }) {
  const row = document.createElement('div');
  row.className = 'manager-session';
  const select = document.createElement('button');
  select.className = 'manager-session-select';
  select.type = 'button';
  const state = document.createElement('span');
  const details = document.createElement('span');
  details.className = 'session-details';
  const name = document.createElement('span');
  name.className = 'session-name';
  name.textContent = session.host;
  const subline = document.createElement('span');
  subline.className = 'session-subline';
  details.append(name, subline);
  select.append(state, details);
  select.addEventListener('click', () => selectSession(session.id));
  const save = document.createElement('button');
  save.className = 'manager-session-save';
  save.type = 'button';
  save.textContent = '＋';
  save.title = 'Save session as profile';
  save.setAttribute('aria-label', `Save ${name.textContent} as profile`);
  save.addEventListener('click', () => { void openProfileForm(null, session); });
  const close = document.createElement('button');
  close.className = 'manager-session-close';
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', `Close ${name.textContent}`);
  close.addEventListener('click', () => removeSession(session.id));
  row.append(select, save, close);
  return {
    row,
    update(active) {
      row.classList.toggle('active', active);
      const status = 'session-state ' + session.status;
      if (state.className !== status) state.className = status;
      const description = session.status === 'connected'
        ? `${session.protocol.toUpperCase()} · ${session.port || 'Shell'}${session.username ? ` · ${session.username}` : ''}`
        : session.statusText;
      if (subline.textContent !== description) subline.textContent = description;
      save.disabled = session.status !== 'connected' || ['serial','local'].includes(session.protocol);
    }
  };
}
