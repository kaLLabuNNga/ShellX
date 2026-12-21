// Public, write-only PostHog project token. No account credentials are needed.
const projectToken = 'phc_oL3x3LRLjX6b593VsuUgbUqhuVzQXgQthoZKinBeTCfQ';
const releasesUrl = 'https://api.github.com/repos/kaLLabuNNga/ShellX/releases';

export async function collectDownloads(request = fetch) {
  const versions = new Map();
  const seen = new Set();
  for (let page = 1; ; page++) {
    const response = await request(`${releasesUrl}?per_page=100&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ShellX-download-statistics' },
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    const releases = await response.json();
    for (const release of releases) {
      if (release.draft || release.prerelease) continue;
      for (const asset of release.assets) {
        const match = /^ShellX-(\d+\.\d+\.\d+)-windows-x64(-setup\.exe|\.zip)$/.exec(asset.name);
        if (!match || asset.state !== 'uploaded' || seen.has(asset.id)) continue;
        if (!Number.isSafeInteger(asset.download_count) || asset.download_count < 0) {
          throw new Error('Invalid download count');
        }
        seen.add(asset.id);
        const version = match[1];
        const row = versions.get(version) ?? { version, installer: 0, portable: 0 };
        row[match[2] === '.zip' ? 'portable' : 'installer'] += asset.download_count;
        versions.set(version, row);
      }
    }
    if (releases.length < 100) break;
  }
  if (!versions.size) throw new Error('No matching ShellX release packages found');
  const rows = [...versions.values()];
  const installer = rows.reduce((sum, row) => sum + row.installer, 0);
  const portable = rows.reduce((sum, row) => sum + row.portable, 0);
  return { installer, portable, total: installer + portable, versions: JSON.stringify(rows) };
}

export async function syncDownloads(request = fetch) {
  const counts = await collectDownloads(request);
  // Snapshots are cumulative. Dashboard queries take the latest sample, never a sum over time.
  const response = await request('https://eu.i.posthog.com/i/v0/e/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      api_key: projectToken,
      event: 'github_download_snapshot',
      distinct_id: 'shellx-github-releases',
      properties: { ...counts, $geoip_disable: true, $process_person_profile: false }
    })
  });
  if (!response.ok || (await response.json()).status !== 'Ok') {
    throw new Error(`PostHog did not accept the snapshot (HTTP ${response.status})`);
  }
  return counts;
}

if (import.meta.main) {
  const { total, installer, portable } = await syncDownloads();
  console.log(`ShellX downloads: ${total} (${installer} installers, ${portable} portable ZIPs)`);
}
