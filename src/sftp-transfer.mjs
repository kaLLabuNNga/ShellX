// Paths are composed from individual entries. Rust validates each leaf again
// before creating anything and restricts local access to session grants.
export function childPath(parent, name, local) {
  if (!name || name === '.' || name === '..' || /[\/\0]/.test(name) || (local && /[\\:]/.test(name))) {
    throw new Error('Invalid entry name.');
  }
  const sep = local ? '\\' : '/';
  return (parent.endsWith(sep) ? parent : parent + sep) + name;
}

export function droppedRows(data) {
  // The DataTransfer store is only readable synchronously during drop.
  return Array.from(data.items)
    .filter((item) => item.kind === 'file')
    .map((item) => {
      const entry = item.webkitGetAsEntry?.();
      if (entry) return fromEntry(entry);
      const file = item.getAsFile();
      if (!file) throw new Error('Could not open dropped item.');
      return { name: file.name, file, size: file.size };
    });
}

function fromEntry(entry) {
  if (!entry.isDirectory && !entry.isFile) throw new Error('Unsupported dropped item.');
  return { name: entry.name, dir: entry.isDirectory, entry };
}

async function checkpoint(state, job) {
  if (job.status === 'Paused')
    await new Promise((resolve) => {
      job.wake = resolve;
    });
  if (!state.alive || job.status === 'Cancelling') throw new Error('Cancelled');
}

async function children(state, job, item, local, remote) {
  if (!item.entry) {
    const result = await state.call({
      op: 'list',
      local: job.upload,
      path: job.upload ? local : remote,
      recursive: true,
    });
    return result.rows;
  }
  const reader = item.entry.createReader();
  const rows = [];
  // Chromium returns large directories in batches, followed by an empty batch.
  for (;;) {
    await checkpoint(state, job);
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return rows;
    rows.push(...batch.map(fromEntry));
  }
}

async function planTree(state, job) {
  const plan = [
    {
      name: job.name,
      dir: job.dir,
      local: job.local,
      remote: job.remote,
      entry: job.entry,
      file: job.file,
      size: job.size,
    },
  ];
  let total = 0;
  let unknown = false;
  for (const item of plan) {
    await checkpoint(state, job);
    if (!item.dir) {
      if (item.entry) {
        item.file = await new Promise((resolve, reject) => item.entry.file(resolve, reject));
        item.size = item.file.size;
      }
      if (item.size == null) unknown = true;
      else total += item.size;
      continue;
    }
    const local = item.entry ? '' : childPath(item.local, item.name, true);
    const remote = childPath(item.remote, item.name, false);
    for (const row of await children(state, job, item, local, remote)) {
      if (row.special) {
        job.skipped++;
        continue;
      }
      plan.push({ ...row, local, remote });
    }
  }
  job.size = unknown ? null : total;
  return plan;
}

// One visible job per selected item. All directories precede their children,
// including empty folders. Exclusive creation never merges into an existing tree.
export async function transferTree(state, job, refresh) {
  job.skipped = 0;
  const plan = await planTree(state, job);
  refresh();
  job.offset = 0;
  const { upload } = job;
  for (const item of plan) {
    await checkpoint(state, job);
    const { name, local, remote, file } = item;
    if (item.dir) {
      await state.call({ op: 'mkdir', local: !upload, path: upload ? remote : local, name });
      continue;
    }
    job.part = crypto.randomUUID();
    job.source = file;
    try {
      await state.call({ op: 'transfer', id: job.part, upload, local, remote, name, dropped: file?.size });
    } finally {
      job.part = null;
      job.source = null;
    }
    job.offset += item.size ?? 0;
    job.bytes = job.offset;
    refresh();
  }
}

export async function controlTransfer(state, job, action) {
  const id = job.part;
  const before = job.status;
  if (before === 'Cancelling') return;
  job.status = { pause: 'Paused', run: 'Active', cancel: 'Cancelling' }[action];
  if (action === 'run') {
    job.start = performance.now();
    job.base = job.bytes;
    job.speed = 0;
  }
  if (action !== 'pause') job.wake?.();
  if (!id) return;
  try {
    await state.call({ op: 'control', id, action });
  } catch (error) {
    // A file can finish as pause/cancel is clicked. The next checkpoint
    // will still apply the instruction to the rest of the folder.
    if (job.part !== id || error.message === 'Transfer ended.') return;
    job.status = before;
    job.wake?.();
    throw error;
  }
}

export async function sendChunk(sessionId, job, event) {
  if (!job?.source || job.part !== event.id) return;
  const { offset, length, token } = event;
  let data;
  try {
    data = await job.source.slice(offset, offset + length).arrayBuffer();
  } catch {
    // A short response aborts the temporary upload if the file disappears.
    data = new ArrayBuffer(0);
  }
  try {
    await window.shellx.sftpChunk(sessionId, token, data);
  } catch {
    // A late response after pause, cancellation or disconnect is discarded.
  }
}
