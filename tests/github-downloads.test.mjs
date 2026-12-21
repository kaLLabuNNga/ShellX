import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDownloads, syncDownloads } from '../scripts/github-downloads.mjs';

function asset(id, name, count) {
  return { id, name, state: 'uploaded', download_count: count };
}

const setup = asset(1, 'ShellX-1.0.0-windows-x64-setup.exe', 10);
const zip = asset(2, 'ShellX-1.0.0-windows-x64.zip', 4);

test('one cumulative sample across pages, ignoring unrelated files, drafts and duplicates', async () => {
  const first = [
    { assets: [setup, zip, asset(3, setup.name + '.sig', 15), asset(4, 'Nodebox-0.7.2-windows-x64.zip', 9),
      asset(8, 'ShellX-1.0.0-windows-x64-updater.exe', 100)] },
    { draft: true, assets: [{ ...zip, id: 5 }] },
    { prerelease: true, assets: [{ ...zip, id: 6 }] },
    ...Array(97).fill({ assets: [] })
  ];
  const second = [{ assets: [zip, asset(7, 'ShellX-0.8.0-windows-x64.zip', 2)] }];
  const posted = [];
  const counts = await syncDownloads(async (url, options) => {
    if (options.method === 'POST') {
      posted.push(JSON.parse(options.body));
      return Response.json({ status: 'Ok' });
    }
    return Response.json(url.endsWith('&page=1') ? first : second);
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].event, 'github_download_snapshot');
  assert.equal(posted[0].properties.total, 16);
  assert.deepEqual(JSON.parse(counts.versions), [
    { version: '1.0.0', installer: 10, portable: 4 },
    { version: '0.8.0', installer: 0, portable: 2 }
  ]);
});

test('missing assets, invalid counts and failed requests fail the job', async () => {
  await assert.rejects(collectDownloads(() => Response.json([])), /No matching/);
  await assert.rejects(collectDownloads(() => Response.json([{ assets: [{ ...zip, download_count: null }] }])), /Invalid/);
  await assert.rejects(collectDownloads(() => new Response(null, { status: 403 })), /GitHub/);
  await assert.rejects(syncDownloads((url, options) => options.method === 'POST'
    ? new Response(null, { status: 500 }) : Response.json([{ assets: [setup] }])), /PostHog/);
});
