const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  utils: {
    sftp: { STATUS_CODE, OPEN_MODE },
  },
} = require('ssh2');
const { until } = require('./webview.cjs');

const sample = Buffer.alloc(512 * 1024, 0xab);
const files = new Map([['/backup.zip', sample]]);
const dirs = new Set(['/', '/target']);
function serveFiles(accept) {
  const s = accept();
  const ok = (id) => s.status(id, STATUS_CODE.OK);
  const attrs = (data) => ({ mode: 0o100644, size: data.length, atime: 1700000000, mtime: 1700000000 });
  const dirAttrs = { mode: 0o40755, size: 0 };
  const stat = (id, name) => {
    if (dirs.has(name)) return s.attrs(id, dirAttrs);
    if (files.has(name)) return s.attrs(id, attrs(files.get(name)));
    s.status(id, STATUS_CODE.NO_SUCH_FILE);
  };
  let listed = false;
  s.on('REALPATH', (id, name) =>
    s.name(id, [{ filename: name === '.' ? '/' : name, longname: name, attrs: dirAttrs }])
  );
  s.on('MKDIR', (id, name) => {
    if (dirs.has(name) || files.has(name) || !dirs.has(path.posix.dirname(name)))
      return s.status(id, STATUS_CODE.FAILURE);
    dirs.add(name);
    ok(id);
  });
  s.on('OPENDIR', (id, name) => {
    listed = false;
    if (!dirs.has(name)) return s.status(id, STATUS_CODE.NO_SUCH_FILE);
    s.handle(id, Buffer.from(name));
  });
  s.on('READDIR', (id, h) => {
    if (listed) return s.status(id, STATUS_CODE.EOF);
    listed = true;
    const entries = [];
    const append = (name, meta) => {
      if (name === '/' || path.posix.dirname(name) !== h.toString()) return;
      entries.push({ filename: path.posix.basename(name), longname: name, attrs: meta });
    };
    for (const dir of dirs) append(dir, dirAttrs);
    for (const [name, data] of files) append(name, attrs(data));
    append('/target/project/link', { mode: 0o120777, size: 4 });
    if (entries.length) s.name(id, entries);
    else s.status(id, STATUS_CODE.EOF);
  });
  s.on('STAT', stat).on('LSTAT', stat);
  s.on('FSTAT', (id, h) => stat(id, h.toString()));
  s.on('OPEN', (id, name, flags) => {
    if (flags & OPEN_MODE.CREAT) files.set(name, Buffer.alloc(0));
    s.handle(id, Buffer.from(name));
  });
  s.on('READ', (id, h, offset, n) => {
    const data = files.get(h.toString()).subarray(offset, offset + n);
    setTimeout(() => (data.length ? s.data(id, data) : s.status(id, STATUS_CODE.EOF)), 15);
  });
  s.on('WRITE', (id, h, offset, data) => {
    const name = h.toString();
    const out = Buffer.alloc(Math.max(files.get(name).length, offset + data.length));
    files.get(name).copy(out);
    data.copy(out, offset);
    files.set(name, out);
    ok(id);
  });
  s.on('RENAME', (id, from, to) => {
    files.set(to, files.get(from));
    files.delete(from);
    ok(id);
  });
  s.on('REMOVE', (id, name) => {
    files.delete(name);
    ok(id);
  });
  s.on('CLOSE', ok);
}

async function testFiles(evaluate, send) {
  const downloads = await evaluate("window.shellx.sftp(window.smokeId,{op:'list',local:true,path:''}).then(r=>r.path)");
  const root = await fs.mkdtemp(path.join(downloads, 'shellx-test-'));
  const click = (selector) => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click();true');
  const wait = (selector) =>
    until(() => evaluate('!!document.querySelector(' + JSON.stringify(selector) + ')'), selector);
  try {
    await fs.writeFile(path.join(root, 'upload.bin'), sample);
    await evaluate(`window.realFiles=window.shellx.sftp;
      window.shellx.sftp=(id,r)=>window.realFiles(id,r.op==='list'&&r.local&&!r.path ? {...r,path:${JSON.stringify(root)}} : r);true`);
    await click('#openSftp');
    await wait('#sftp .remote .row');
    await wait('#sftp .sidePath[title]');
    await click('#sftp .remote .row[title="backup.zip"]');
    await wait('#sftp .hot:enabled');
    await click('#sftp .hot');
    await click('#sftp [aria-label="Pause"]');
    await wait('#sftp [aria-label="Resume"]');
    await click('#sftpModes [data-mode="split"]');
    await wait('#sftp .local .row');
    assert.ok(
      await evaluate("document.querySelector('#terminals').clientHeight >= 95"),
      'Split keeps a usable terminal'
    );
    await click('#sftp .local .row[title="upload.bin"]');
    await click('#sftp .local .action');
    await click('#sftpModes [data-mode="files"]');
    await wait('#sftp .queueTable .qline:nth-child(3)');
    await click('#sftp [aria-label="Resume"]');
    await until(
      () => evaluate("document.querySelectorAll('#sftp .queueTable [title=Completed]').length===2"),
      'SFTP queue'
    );
    assert.deepEqual(await fs.readFile(path.join(root, 'backup.zip')), sample);
    assert.deepEqual(files.get('/upload.bin'), sample);
    files.set('/cancel.zip', sample);
    await click('#sftp .remote [aria-label="Refresh"]');
    await wait('#sftp .remote .row[title="cancel.zip"]');
    await click('#sftp .remote .row[title="cancel.zip"]');
    await click('#sftp .hot');
    await click('#sftp [aria-label="Cancel"]');
    await wait('#sftp .queueTable [title=Cancelled]');
    assert.deepEqual((await fs.readdir(root)).sort(), ['backup.zip', 'upload.bin']);
    await assert.rejects(
      evaluate(
        `window.shellx.sftp(window.smokeId,{op:'transfer',id:'existing',remote:'/',local:${JSON.stringify(root)},name:'backup.zip',upload:false})`
      ),
      /already exists/
    );
    await click('#sftp [aria-label="Clear completed"]');
    await testFolderDrops({ evaluate, send, click, wait, root });
    await click('#openSftp');
  } finally {
    await evaluate('window.shellx.sftp=window.realFiles;true');
    await fs.rm(root, { recursive: true, force: true });
  }
}

module.exports = { serveFiles, testFiles };
async function testFolderDrops({ evaluate, send, click, wait, root }) {
  await fs.mkdir(path.join(root, 'project', 'nested', 'empty'), { recursive: true });
  await fs.writeFile(path.join(root, 'project', 'nested', 'data.bin'), sample);
  await fs.mkdir(path.join(root, 'restore'));
  await click('#sftp .local [aria-label="Refresh"]');
  await wait('#sftp .local .row[title="project"]');
  const drag = async (from, to) => {
    const expr = `(() => {
      const row=document.querySelector('#sftp '+${JSON.stringify(from)});
      const target=document.querySelector('#sftp '+${JSON.stringify(to)});
      const dataTransfer = new DataTransfer();
      const emit=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      emit(row,'dragstart');
      emit(target,'dragover');
      const highlighted=target.classList.contains('file-drop');
      emit(target,'drop');
      emit(row,'dragend');
      return highlighted;
    })()`;
    assert.equal(await evaluate(expr), true);
  };
  const queueDone = async (count) => {
    await until(
      () =>
        evaluate(
          `document.querySelectorAll('#sftp .qline:not(.qcols)').length>=${count} && !document.querySelector('#sftp .qacts [aria-label="Pause"], #sftp .qline [title="Queued"]')`
        ),
      'folder transfer'
    );
    const errors = await evaluate(
      "Array.from(document.querySelectorAll('#sftp .queueTable .failure'), e=>e.textContent)"
    );
    assert.deepEqual(errors, []);
  };
  await drag('.local .row[title="project"]', '.remote .row[title="target"]');
  // A cancelled item from the earlier test is still visible.
  await queueDone(2);
  assert.deepEqual(files.get('/target/project/nested/data.bin'), sample);
  assert.ok(dirs.has('/target/project/nested/empty'));
  await evaluate(
    `document.querySelector('#sftp .remote .row[title="target"]').dispatchEvent(new MouseEvent('dblclick'));true`
  );
  await wait('#sftp .remote .row[title="project"]');
  await drag('.remote .row[title="project"]', '.local .row[title="restore"]');
  await queueDone(3);
  assert.deepEqual(await fs.readFile(path.join(root, 'restore', 'project', 'nested', 'data.bin')), sample);
  assert.ok((await fs.stat(path.join(root, 'restore', 'project', 'nested', 'empty'))).isDirectory());
  assert.deepEqual(await fs.readdir(path.join(root, 'restore', 'project')), ['nested']);
  const folder = path.join(root, 'from-explorer');
  await fs.mkdir(path.join(folder, 'empty'), { recursive: true });
  await fs.writeFile(path.join(folder, 'example.bin'), sample);
  const position = await evaluate(
    `(()=>{const r=document.querySelector('#sftp .remote .items').getBoundingClientRect();return {x:r.x+40,y:r.bottom-10}})()`
  );
  const data = { items: [], files: [folder, path.join(root, 'upload.bin')], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'])
    await send('Input.dispatchDragEvent', { type, ...position, data });
  await queueDone(5);
  assert.deepEqual(files.get('/target/from-explorer/example.bin'), sample);
  assert.deepEqual(files.get('/target/upload.bin'), sample);
  assert.ok(dirs.has('/target/from-explorer/empty'));
  console.log('SFTP file, folder, symlink, queue, pane and Explorer drop checks passed.');
}
