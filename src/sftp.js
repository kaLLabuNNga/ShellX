import { childPath, droppedRows, transferTree, controlTransfer, sendChunk } from './sftp-transfer.mjs';
import './sftp.css';
import { attachManagerMenu } from './manager-menu.js';
import {
  FolderOpen,
  Folder,
  FolderPlus,
  FileArchive,
  FileText,
  FileCog,
  Server,
  Monitor,
  ArrowRight,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  ArrowRightLeft,
  RefreshCw,
  PanelLeft,
  PanelsTopLeft,
  Columns2,
  Search,
  Pencil,
  Ellipsis,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  X,
  Pause,
  Play,
  CheckCheck,
  CircleCheck,
  Clock,
  Terminal,
  Maximize2,
} from 'lucide-static';

function el(tag, classes, ...children) {
  const node = document.createElement(tag);
  node.className = classes;
  node.append(...children.filter((item) => item != null));
  return node;
}
const box = (classes, ...items) => el('div', classes, ...items);
const line = (classes, ...items) => box('line ' + classes, ...items);
const span = (text, classes = '') => el('span', classes, text);
const label = (text, classes = 'grow') => {
  const node = span(text, 'clip ' + classes);
  node.title = text;
  return node;
};
function icon(svg, classes = '') {
  const node = span('', 'glyph ' + classes);
  // Only bundled Lucide SVGs. Paths, names and server errors use text nodes.
  node.innerHTML = svg;
  return node;
}
function button(title, svg, text, action, classes = 'square', disabled = false) {
  const node = el('button', 'line ' + classes, svg && icon(svg), text && span(text));
  node.type = 'button';
  node.title = title;
  node.setAttribute('aria-label', title);
  node.disabled = disabled;
  node.onclick = action;
  return node;
}
function bytes(n) {
  if (n == null) return '—';
  let i = 0;
  while (n >= 1024 && i < 4) {
    i++;
    n /= 1024;
  }
  return Number(n.toFixed(i && n < 10 ? 1 : 0)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i];
}
const date = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function details(row) {
  if (row.dir) return [Folder, 'folder', 'Folder'];
  if (row.special) return [FileText, 'muted', 'Link or special file'];
  const ext = row.name.split('.').pop().toLowerCase();
  if (['gz', 'tgz', 'tar', 'xz', 'zip', 'bz2', '7z'].includes(ext)) return [FileArchive, 'archive', 'Archive'];
  if (['json', 'ini', 'cfg', 'conf', 'yaml', 'yml', 'xml'].includes(ext)) return [FileCog, 'code', 'Configuration'];
  return [FileText, 'muted', row.name.includes('.') ? ext.toUpperCase() + ' file' : 'File'];
}
function permissions(mode) {
  if (mode == null) return '—';
  return [...'rwxrwxrwx'].map((char, i) => (mode & (256 >> i) ? char : '-')).join('');
}

function ask(title, initial = '', deleting = false) {
  const dialog = el('dialog', 'dialog-card file-dialog');
  const input = el('input', '');
  input.value = initial;
  input.required = true;
  input.setAttribute('aria-label', title);
  const cancel = button('Cancel', null, 'Cancel', () => dialog.close());
  const ok = button(title, null, deleting ? 'Delete' : 'Save');
  ok.type = 'submit';
  ok.value = 'yes';
  const form = el(
    'form',
    '',
    el('h2', '', title),
    deleting ? el('p', '', initial) : input,
    box('dialog-actions', cancel, ok)
  );
  form.method = 'dialog';
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  if (!deleting) input.select();
  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes' ? input.value : null);
    };
  });
}

function pane(local) {
  return { local, path: '', rows: [], selected: new Set(), sort: 'name', direction: 1, filter: '', seq: 0, scroll: 0 };
}

export function setupSftp({ activeSession, showToast, scheduleActiveTerminalFit, updateManagerPanel }) {
  const rail = document.getElementById('openSftp');
  const modes = document.getElementById('sftpModes');
  const host = document.getElementById('sftp');
  const main = host.parentElement;
  rail.prepend(icon(FolderOpen, 'rail-icon'));
  const states = new WeakMap();
  let current;
  let mode = 'sidebar';
  let opened = false;
  const visible = () => Boolean(current);
  const hide = () => {
    const wasOpen = visible();
    opened = false;
    sync();
    return wasOpen;
  };
  rail.onclick = () => {
    opened = !opened;
    sync();
  };
  for (const [id, title, svg] of [
    ['sidebar', 'Sidebar', PanelLeft],
    ['split', 'Split', PanelsTopLeft],
    ['files', 'Files', Columns2],
  ]) {
    const node = button(title, svg, title, () => changeMode(id), 'mode');
    node.dataset.mode = id;
    modes.append(node);
  }
  function changeMode(id) {
    mode = id;
    render();
  }
  function sync() {
    const session = activeSession();
    const available = session?.protocol === 'ssh' && session.status === 'connected';
    rail.disabled = !available;
    rail.title = available ? 'SFTP file manager' : 'Connect an SSH session to use SFTP';
    if (!available || !opened) {
      if (!current) return;
      current = undefined;
    } else {
      if (current?.session === session) return;
      current = states.get(session);
      if (!current) {
        current = {
          session,
          remote: pane(false),
          local: pane(true),
          jobs: [],
          alive: true,
          address: (session.username ? session.username + '@' : '') + session.host,
          call: (request) => window.shellx.sftp(session.id, request),
        };
        states.set(session, current);
        load(current, current.remote);
        load(current, current.local);
      }
    }
    rail.classList.toggle('active', visible());
    rail.setAttribute('aria-pressed', String(visible()));
    updateManagerPanel();
    render();
  }
  function disconnect(session) {
    const state = states.get(session);
    if (!state) return;
    state.alive = false;
    state.running?.wake?.();
    states.delete(session);
    if (state === current) hide();
  }
  function render() {
    main.dataset.sftp = visible() ? mode : '';
    host.classList.toggle('hidden', !visible());
    modes.classList.toggle('hidden', !visible());
    finishDrag();
    host.replaceChildren();
    scheduleActiveTerminalFit();
    if (!current) return;
    for (const node of modes.children) {
      node.classList.toggle('on', node.dataset.mode === mode);
      node.setAttribute('aria-pressed', String(node.dataset.mode === mode));
    }
    const state = current;
    const remote = box('fx pane remote' + (mode === 'sidebar' ? ' slim' : ''));
    const local = box('fx pane local');
    state.remote.node = remote;
    state.local.node = local;
    state.footer = box('queue');
    if (mode === 'sidebar') host.append(remote, state.footer);
    else host.append(box('sides', remote, local), state.footer);
    if (mode === 'split') {
      const resize = line(
        'termbar',
        icon(Terminal, 'accent'),
        el('b', '', 'Terminal'),
        label(state.address, 'muted grow'),
        span('', 'handle'),
        button('Expand terminal', Maximize2, null, hide)
      );
      resize.onpointerdown = (e) => {
        if (e.target.closest('button')) return;
        resize.setPointerCapture(e.pointerId);
        resize.onpointermove = (move) => {
          main.style.setProperty('--split-height', move.clientY - host.getBoundingClientRect().top + 15 + 'px');
        };
        resize.onlostpointercapture = () => {
          resize.onpointermove = null;
          scheduleActiveTerminalFit();
        };
      };
      host.append(resize);
    }
    renderQueue(state);
    drawPane(state, state.remote);
    if (mode !== 'sidebar') drawPane(state, state.local);
  }

  async function load(state, p, path = p.path) {
    const seq = ++p.seq;
    p.loading = true;
    p.error = '';
    drawPane(state, p);
    try {
      const result = await state.call({ op: 'list', local: p.local, path });
      if (seq !== p.seq) return;
      if (result.path !== p.path) {
        p.selected.clear();
        p.scroll = 0;
        p.filter = '';
      }
      Object.assign(p, result);
      p.selected = new Set(p.rows.filter((r) => p.selected.has(r.name)).map((r) => r.name));
    } catch (error) {
      if (seq !== p.seq) return;
      p.error = error.message;
    } finally {
      if (seq === p.seq) {
        p.loading = false;
        drawPane(state, p);
        if (p.local && current === state && mode === 'sidebar') drawPane(state, state.remote);
        else (p.local ? state.remote : state.local).updateAction?.();
      }
    }
  }

  async function choose(state) {
    try {
      const path = await state.call({ op: 'choose' });
      if (path && state.alive) await load(state, state.local, path);
    } catch (error) {
      showToast(error.message);
    }
  }
  async function edit(state, p, op, row) {
    const path = p.path;
    const title = { mkdir: 'New folder', rename: 'Rename', delete: 'Delete permanently?' }[op];
    const value = await ask(title, row?.name, op === 'delete');
    if (!value || !state.alive || path !== p.path) return;
    try {
      await state.call({ op, local: p.local, path, name: row?.name ?? value, target: value });
      await load(state, p);
    } catch (error) {
      showToast(error.message);
    }
  }

  // An internal drag is bound to the active session and the original selection.
  // Never accept local paths or server names from drag payload text.
  let drag;
  let highlighted;
  function clearHighlight() {
    highlighted?.classList.remove('file-drop');
    highlighted = null;
  }
  function finishDrag() {
    drag = null;
    clearHighlight();
  }
  host.addEventListener('dragend', finishDrag);
  function dropTarget(node, state, p) {
    const target = (e) => {
      if (state !== current || !p.path || p.loading || p.error) return null;
      if (drag ? drag.state !== state || drag.local === p.local : p.local || !e.dataTransfer.types.includes('Files'))
        return null;
      const folder = e.target.closest('.row[data-folder]');
      return folder || node;
    };
    node.ondragover = (e) => {
      const area = target(e);
      if (!area) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      if (highlighted !== area) {
        clearHighlight();
        highlighted = area;
        area.classList.add('file-drop');
      }
    };
    node.ondragleave = (e) => {
      if (!node.contains(e.relatedTarget)) clearHighlight();
    };
    node.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        const area = target(e);
        if (!area) return;
        const dest = area === node ? p.path : childPath(p.path, area.dataset.folder, p.local);
        const rows = drag ? drag.rows : droppedRows(e.dataTransfer);
        enqueue(state, !p.local, rows, dest);
      } catch (error) {
        showToast(error.message);
      } finally {
        finishDrag();
      }
    };
  }
  // Prevent a missed Explorer drop from navigating away from the terminal.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
      if (type === 'drop') finishDrag();
    });
  }

  function drawPane(state, p) {
    if (state !== current || !p.node?.isConnected) return;
    const { local, path, node } = p;
    const slim = mode === 'sidebar';
    const available = !!path && !p.loading;
    const chosen = () => p.rows.filter((r) => p.selected.has(r.name));
    const other = local ? state.remote : state.local;
    const valid = () =>
      available && other.path && !other.loading && p.selected.size && chosen().every((r) => !r.special);
    const transfer = () => enqueue(state, local, chosen());
    const action = local ? 'Upload' : 'Download';
    const send = button(
      action,
      slim ? Download : local ? ArrowLeft : ArrowRight,
      action,
      transfer,
      'action' + (local ? '' : ' hot')
    );
    p.updateAction = () => {
      send.disabled = !valid();
    };
    const upload = button('Upload files', Upload, 'Upload', () => pick(state), 'action', !available);
    const more = button('More actions', Ellipsis);
    const add = button('New folder', FolderPlus, null, () => edit(state, p, 'mkdir'), 'square', !available);
    const site = line(
      'site',
      icon(local ? Monitor : Server, local ? 'code' : 'accent'),
      label(local ? 'Local' : state.session.profileName || state.session.host, 'siteName'),
      !local ? span('SFTP', 'chip') : null,
      label(local ? 'This PC' : slim ? state.session.host : state.address, 'grow addr' + (slim ? ' right' : '')),
      slim ? button('Open split view', ChevronDown, null, () => changeMode('split')) : send
    );
    const sep = local ? '\\' : '/';
    const root = local ? p.root || '' : '/';
    const go = (dest) => load(state, p, dest);
    const up = () => (path === root && local ? choose(state) : go(path.slice(0, path.lastIndexOf(sep)) || root));
    const crumbs = line('crumbs');
    const parts = line('segments grow');
    const trail = path.split(sep).filter(Boolean);
    if (!local) trail.unshift('/');
    trail.forEach((part, i) => {
      const dest = local
        ? trail.slice(0, i + 1).join(sep) + (i === 0 ? sep : '')
        : '/' + trail.slice(1, i + 1).join('/');
      if (i) parts.append(icon(ChevronRight));
      parts.append(
        button(dest, null, part, () => (local && !dest.startsWith(root) ? choose(state) : go(dest)), 'segment')
      );
    });
    function field(search) {
      const input = el('input', 'grow');
      input.placeholder = search ? 'Filter files' : 'Enter remote path';
      input.value = search ? p.filter : path;
      input.setAttribute('aria-label', input.placeholder);
      input.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          p.filter = '';
          drawPane(state, p);
        }
        if (e.key === 'Enter' && !search) go(input.value);
      };
      if (search)
        input.oninput = () => {
          p.filter = input.value;
          p.selected.clear();
          p.scroll = 0;
          rows();
        };
      crumbs.replaceChildren(
        input,
        button('Close', X, null, () => {
          p.filter = '';
          drawPane(state, p);
        })
      );
      input.select();
    }
    crumbs.append(
      parts,
      button(local ? 'Choose local folder' : 'Edit path', Pencil, null, () => (local ? choose(state) : field(false)))
    );
    const nav = line(
      'path',
      button('Up', ArrowUp, null, up, 'square', !available || path === '/'),
      crumbs,
      button('Refresh', RefreshCw, null, () => go(path), 'square', p.loading),
      button('Filter files', Search, null, () => field(true))
    );
    if (!slim) nav.append(span('', 'pipe'), add, more);
    const cols = box('cols');
    const items = box('items');
    dropTarget(items, state, p);
    const meta = line('meta');
    const fields = [['name', 'Name'], ...(slim ? [] : local ? [['type', 'Type']] : []), ['size', 'Size']];
    if (!slim) fields.push(['time', 'Modified']);
    if (!slim && !local) fields.push(['mode', 'Permissions']);
    const menu = () => {
      const [row] = chosen();
      const single = available && p.selected.size === 1;
      return [
        [action, transfer, !!valid()],
        ['New folder', () => edit(state, p, 'mkdir'), available],
        ...(local
          ? [['Choose folder…', () => choose(state)]]
          : [
              ['Upload folder…', () => pickFolder(state), available],
              ['Rename…', () => edit(state, p, 'rename', row), single],
              ['Delete…', () => edit(state, p, 'delete', row), single],
            ]),
      ];
    };
    attachManagerMenu(items, menu, more);
    const buttons = new Map();
    function selection() {
      const selected = chosen();
      p.updateAction();
      for (const [name, btn] of buttons) {
        btn.classList.toggle('chosen', p.selected.has(name));
        btn.setAttribute('aria-pressed', String(p.selected.has(name)));
      }
      const total = selected.reduce((n, r) => n + (r.dir ? 0 : r.size || 0), 0);
      meta.replaceChildren(
        span(buttons.size + (buttons.size === 1 ? ' item' : ' items'), 'grow'),
        span(
          selected.length
            ? selected.length + ' selected' + (selected.some((r) => r.dir) ? '' : ' · ' + bytes(total))
            : p.free != null
              ? bytes(p.free) + ' free'
              : ''
        )
      );
    }
    function rows() {
      cols.replaceChildren();
      for (const [key, title] of fields) {
        const sort = button(
          'Sort by ' + title,
          null,
          title,
          () => {
            p.direction = p.sort === key ? -p.direction : 1;
            p.sort = key;
            rows();
          },
          'column ' + (key === 'mode' ? 'permissions' : key)
        );
        if (p.sort === key) sort.append(icon(p.direction === 1 ? ArrowUp : ArrowDown));
        cols.append(sort);
      }
      const filtered = p.rows.filter((r) => r.name.toLowerCase().includes(p.filter.toLowerCase()));
      const value = (r) => (p.sort === 'type' ? details(r)[2] : (r[p.sort] ?? 0));
      filtered.sort((a, b) => Number(b.dir) - Number(a.dir) || p.direction * collator.compare(value(a), value(b)));
      buttons.clear();
      const fragment = document.createDocumentFragment();
      if (p.error || p.loading || !filtered.length)
        fragment.append(
          box('notice', p.loading ? 'Loading…' : p.error || (p.filter ? 'No matching files' : 'Empty folder'))
        );
      if (!p.loading)
        for (const r of filtered) {
          const [svg, kind, type] = details(r);
          const row = el(
            'button',
            'row',
            line(
              'name',
              icon(svg, kind),
              label(r.name),
              !slim && !r.special ? icon(local ? ArrowLeft : ArrowRight, 'state accent') : null
            )
          );
          row.title = r.name;
          if (local) row.append(label(type, 'type smallname'));
          row.append(span(r.dir ? '—' : bytes(r.size), 'size muted num'));
          if (!slim) row.append(span(r.time == null ? '—' : date.format(r.time * 1000), 'time muted num'));
          if (!slim && !local) row.append(span(permissions(r.mode), 'permissions muted num'));
          const select = (multi) => {
            if (!multi) p.selected.clear();
            if (p.selected.has(r.name)) p.selected.delete(r.name);
            else p.selected.add(r.name);
            selection();
          };
          if (r.dir) row.dataset.folder = r.name;
          row.draggable = !r.special;
          row.ondragstart = (e) => {
            if (!p.selected.has(r.name)) select(false);
            const rows = chosen();
            if (rows.some((item) => item.special)) {
              e.preventDefault();
              return;
            }
            drag = { state, local, rows: rows.map((item) => ({ ...item, [local ? 'local' : 'remote']: path })) };
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData('application/x-shellx-sftp', 'selection');
          };
          row.onclick = (e) => select(e.ctrlKey || e.metaKey);
          row.oncontextmenu = () => {
            if (!p.selected.has(r.name)) select(false);
          };
          const open = () => {
            if (r.dir) go(path.replace(/[\\/]$/, '') + sep + r.name);
            else if (!r.special) enqueue(state, local, [r]);
          };
          row.ondblclick = open;
          row.onkeydown = (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              open();
            }
          };
          buttons.set(r.name, row);
          fragment.append(row);
        }
      items.replaceChildren(fragment);
      items.scrollTop = p.scroll;
      selection();
    }
    node.replaceChildren(site, nav);
    if (slim) node.append(line('tools', send, upload, span('', 'grow'), add, more));
    node.append(cols, items, meta);
    if (slim) {
      const folder = button(
        'Choose download folder',
        Folder,
        state.local.path || 'Choose folder…',
        () => choose(state),
        'sidePath'
      );
      dropTarget(folder, state, state.local);
      folder.append(icon(Ellipsis));
      node.append(
        box(
          'destination',
          line(
            '',
            span('Download to', 'grow'),
            button('Open split view', PanelLeft, 'Open split view', () => changeMode('split'), 'textlink')
          ),
          folder
        )
      );
    }
    rows();
    items.onscroll = () => {
      p.scroll = items.scrollTop;
    };
    parts.scrollLeft = parts.scrollWidth;
    if (p.filter) field(true);
  }

  async function pickFolder(state) {
    const dest = state.remote.path;
    try {
      const path = await state.call({ op: 'choose' });
      if (!path || !state.alive) return;
      const separator = path.lastIndexOf('\\');
      const name = path.slice(separator + 1);
      if (!name || separator < 0) return showToast('Choose a folder inside a drive.');
      enqueue(state, true, [{ name, dir: true, local: path.slice(0, separator + 1) }], dest);
    } catch (error) {
      showToast(error.message);
    }
  }
  async function pick(state) {
    const dest = state.remote.path;
    try {
      const files = await state.call({ op: 'pick' });
      if (state.alive) enqueue(state, true, files, dest);
    } catch (error) {
      showToast(error.message);
    }
  }
  function enqueue(state, upload, rows, dest) {
    if (!state.alive || !state.remote.path || !rows.length || state.remote.loading || (!upload && state.local.loading))
      return;
    if (!upload && !state.local.path) return showToast('Choose a download folder first.');
    for (const row of rows) {
      state.jobs.push({
        id: crypto.randomUUID(),
        upload,
        name: row.name,
        size: row.dir ? null : row.size,
        dir: row.dir,
        entry: row.entry,
        file: row.file,
        bytes: 0,
        local: upload ? row.local || state.local.path : dest || state.local.path,
        remote: upload ? dest || state.remote.path : row.remote || state.remote.path,
        status: 'Queued',
      });
    }
    renderQueue(state);
    pump(state);
  }
  async function pump(state) {
    if (state.running) return;
    const job = state.jobs.find((j) => j.status === 'Queued');
    if (!job || !state.alive) return;
    state.running = job;
    job.status = 'Active';
    job.start = performance.now();
    job.base = 0;
    renderQueue(state);
    try {
      await transferTree(state, job, () => {
        if (state === current) state.updateProgress?.();
      });
      job.status = 'Completed';
      if (job.skipped) job.note = job.skipped + ' links or special files skipped';
    } catch (error) {
      job.status = error.message === 'Cancelled' ? 'Cancelled' : 'Failed';
      job.error = error.message;
    } finally {
      job.file = job.entry = job.wake = null;
      state.running = null;
      renderQueue(state);
      const dest = job.upload ? state.remote : state.local;
      if (state.alive && !dest.loading && dest.path === (job.upload ? job.remote : job.local)) await load(state, dest);
      pump(state);
    }
  }
  function progress(session, event) {
    const state = states.get(session);
    const job = state?.running;
    if (job?.part !== event.id) return;
    job.bytes = job.offset + event.bytes;
    if (!job.dir) job.size = event.size;
    job.speed = ((job.bytes - job.base) * 1000) / Math.max(1, performance.now() - job.start);
    if (state === current) state.updateProgress?.();
  }
  async function control(state, job, action) {
    if (job !== state.running) {
      state.jobs = state.jobs.filter((item) => item !== job);
    } else {
      try {
        await controlTransfer(state, job, action);
      } catch (error) {
        if (state.running === job) showToast(error.message);
      }
    }
    renderQueue(state);
  }

  function renderQueue(state) {
    if (current !== state || !state.footer) return;
    const { jobs, footer, running } = state;
    const queued = jobs.filter((j) => j.status === 'Queued').length;
    const failed = jobs.filter((j) => j.status === 'Failed').length;
    const count = failed ? failed + ' failed' : queued ? queued + ' queued' : jobs.length + ' total';
    const title = () =>
      line(
        '',
        icon(ArrowRightLeft, 'accent'),
        el('b', '', 'Transfers'),
        running ? span(running.status === 'Paused' ? 'Paused' : '1 active', 'chip') : null,
        span(count, 'muted small')
      );
    const direction = (j) => icon(j.upload ? ArrowLeft : ArrowRight, 'accent');
    const rate = (j) => (j.speed && j.status === 'Active' ? bytes(j.speed) + '/s' : '—');
    const left = (j) =>
      j.speed && j.size && j.status === 'Active' ? Math.ceil((j.size - j.bytes) / j.speed) + 's' : '—';
    const percent = (j) => (j.size ? Math.min(99, Math.floor((j.bytes / j.size) * 100)) + '%' : '…');
    // Keep controls and keyboard focus intact while byte counts change.
    const readings = [];
    function reading(j, format, classes) {
      const node = span(format(j), classes);
      readings.push(() => {
        node.textContent = format(j);
      });
      return node;
    }
    state.updateProgress = () => {
      for (const update of readings) update();
    };
    function bar(j) {
      const fill = box('');
      fill.style.width = j.size ? percent(j) : '0';
      readings.push(() => {
        fill.style.width = j.size ? percent(j) : '0';
      });
      return box('progress', fill);
    }
    function controls(j) {
      const pause = j.status === 'Paused';
      const toggle = pause ? 'Resume' : 'Pause';
      const busy = j === running;
      return line(
        'qacts',
        busy ? button(toggle, pause ? Play : Pause, null, () => control(state, j, pause ? 'run' : 'pause')) : null,
        button(busy || j.status === 'Queued' ? 'Cancel' : 'Remove', X, null, () => control(state, j, 'cancel'))
      );
    }
    const job = running || jobs.at(-1);
    const status = (j) => label(j.error || j.note || j.status, j.status === 'Failed' ? 'failure' : 'muted');
    const summary = (j) => bytes(j.bytes) + ' of ' + bytes(j.size);
    const timing = (j) => (j.speed && j.status === 'Active' ? rate(j) + ' · ' + left(j) + ' left' : '');
    const all = () => changeMode('files');
    if (mode === 'sidebar') {
      const active =
        running &&
        box(
          'transfer',
          line(
            '',
            icon(job.upload ? Upload : Download, 'accent'),
            span(job.status === 'Active' ? (job.upload ? 'Uploading' : 'Downloading') : job.status, 'grow small'),
            reading(job, percent, 'accent small'),
            controls(job)
          ),
          label(job.name),
          bar(job),
          line('small muted', reading(job, summary, 'grow'), reading(job, timing, ''))
        );
      footer.replaceChildren(
        ...(active ? [active] : []),
        line('sideFooter', title(), span('', 'grow'), button('Show all', null, 'Show all', all, 'textlink'))
      );
    } else if (mode === 'split') {
      footer.replaceChildren(
        line(
          'miniQueue',
          title(),
          span('', 'sep'),
          job ? direction(job) : null,
          label(job?.name || ''),
          running ? bar(job) : null,
          running ? reading(job, percent, 'accent') : null,
          running ? reading(job, summary, 'muted detail') : job ? status(job) : null,
          running ? reading(job, timing, 'muted detail') : null,
          running ? controls(job) : null,
          button('Queue', ChevronUp, 'Queue', all, 'textlink')
        )
      );
    } else {
      const scroll = footer.lastElementChild?.scrollTop || 0;
      const clear = button(
        'Clear completed',
        CheckCheck,
        'Clear completed',
        () => {
          state.jobs = jobs.filter((j) => j.status !== 'Completed');
          renderQueue(state);
        },
        'textlink',
        !jobs.some((j) => j.status === 'Completed')
      );
      const header = line(
        'queueheader',
        title(),
        span('', 'grow'),
        clear,
        button('Collapse queue', ChevronDown, null, () => changeMode('split'))
      );
      const table = box('queueTable');
      if (jobs.length)
        table.append(
          box(
            'qline qcols',
            span('File'),
            span('Destination'),
            span('Size', 'right'),
            span('Status'),
            span('Speed', 'right'),
            span('Left', 'right')
          )
        );
      for (const j of jobs) {
        const to = j.upload ? state.session.host + ':' + j.remote : j.local;
        const info =
          j === running && j.status === 'Active'
            ? line('', bar(j), reading(j, percent, 'accent'))
            : line(
                '',
                j.status === 'Completed'
                  ? icon(CircleCheck, 'accent')
                  : j.status === 'Queued'
                    ? icon(Clock, 'muted')
                    : null,
                status(j)
              );
        table.append(
          box(
            'qline',
            line('', direction(j), j.dir ? icon(Folder, 'folder') : null, label(j.name)),
            label(to, 'muted'),
            j === running ? reading(j, (item) => bytes(item.size), 'num muted') : span(bytes(j.size), 'num muted'),
            info,
            j === running ? reading(j, rate, 'num muted') : span('—', 'num muted'),
            j === running ? reading(j, left, 'num muted') : span('—', 'num muted'),
            controls(j)
          )
        );
      }
      footer.replaceChildren(header, table);
      table.scrollTop = scroll;
    }
  }
  function readChunk(session, event) {
    return sendChunk(session.id, states.get(session)?.running, event);
  }
  return { sync, visible, hide, disconnect, progress, readChunk, fullScreen: () => visible() && mode === 'files' };
}
