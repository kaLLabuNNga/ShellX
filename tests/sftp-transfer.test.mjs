import assert from 'node:assert/strict';
import test from 'node:test';
import { childPath, controlTransfer, transferTree } from '../src/sftp-transfer.mjs';

const folder = () => ({
  upload: true,
  name: 'project',
  local: 'C:\\Downloads',
  remote: '/',
  dir: true,
  status: 'Active',
  bytes: 0,
});

test('folder control applies between files and stops before the next write', async () => {
  const job = folder();
  const writes = [];
  const state = {
    alive: true,
    async call(request) {
      if (request.op === 'list')
        return {
          rows: [
            { name: 'a', size: 3 },
            { name: 'b', size: 5 },
            { name: 'c', size: 7 },
          ],
        };
      writes.push([request.op, request.name]);
    },
  };
  const transfer = transferTree(state, job, () => {
    if (job.bytes === 3 || job.bytes === 8) void controlTransfer(state, job, 'pause');
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(job.size, 15);
  assert.equal(job.status, 'Paused');
  assert.deepEqual(writes, [
    ['mkdir', 'project'],
    ['transfer', 'a'],
  ]);
  await controlTransfer(state, job, 'run');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(job.status, 'Paused');
  assert.equal(job.bytes, 8);
  await controlTransfer(state, job, 'cancel');
  await assert.rejects(transfer, /Cancelled/);
  assert.deepEqual(writes.at(-1), ['transfer', 'b']);
});

test('Explorer directory reads continue across batches and include empty directories', async () => {
  const job = folder();
  const empty = { name: 'empty', isDirectory: true, createReader: () => ({ readEntries: (done) => done([]) }) };
  const batches = [[empty], [{ isFile: true, name: 'data', file: (done) => done({ size: 42 }) }], []];
  job.entry = { createReader: () => ({ readEntries: (done) => done(batches.shift()) }) };
  const calls = [];
  await transferTree({ alive: true, call: async (r) => calls.push(r) }, job, () => {});
  assert.equal(job.bytes, 42);
  assert.deepEqual(
    calls.map((c) => [c.op, c.path ?? c.remote, c.name, c.dropped]),
    [
      ['mkdir', '/', 'project', undefined],
      ['mkdir', '/project', 'empty', undefined],
      ['transfer', '/project', 'data', 42],
    ]
  );
});

test('a destination conflict stops the tree without merging or overwriting', async () => {
  const writes = [];
  const state = {
    alive: true,
    async call(r) {
      if (r.op === 'list') return { rows: [{ name: 'child', size: 1 }] };
      writes.push(r.op);
      if (r.op === 'mkdir') throw new Error('Already exists');
    },
  };
  await assert.rejects(
    transferTree(state, folder(), () => {}),
    /Already exists/
  );
  assert.deepEqual(writes, ['mkdir']);
  for (const name of ['.', '..', 'a/b', '..\\file', 'C:other', 'a\0b']) {
    assert.throws(() => childPath('C:\\Downloads', name, true));
  }
});
