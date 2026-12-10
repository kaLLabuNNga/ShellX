const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { dependencies, version } = require('../package.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'src-tauri/gen/windows-licenses');
const files = ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'SOURCE-CODE.txt'];
const sourceUrl = `https://github.com/kaLLabuNNga/ShellX/archive/refs/tags/v${version}.tar.gz`;
const previewSourceArchive = `ShellX-${version}-source.tar.gz`;
const noticeName = /^(licen[cs]es?|copying|notice|copyright|unlicense)([._-]|$)/i;

function readNotices(directory, extra = []) {
  const entries = fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && noticeName.test(entry.name))
    .map(entry => path.join(directory, entry.name));
  const licenseDirectory = path.join(directory, 'LICENSES');
  if (fs.existsSync(licenseDirectory) && fs.statSync(licenseDirectory).isDirectory()) {
    for (const entry of fs.readdirSync(licenseDirectory, { withFileTypes: true })) {
      if (entry.isFile()) entries.push(path.join(licenseDirectory, entry.name));
    }
  }
  return [...entries, ...extra].sort().map(file => fs.readFileSync(file, 'utf8').trim());
}

function rustPackages() {
  const cargo = execFileSync('cargo', [
    'metadata', '--locked', '--format-version', '1',
    '--filter-platform', 'x86_64-pc-windows-msvc',
    '--manifest-path', 'src-tauri/Cargo.toml',
  ], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const { packages, resolve } = JSON.parse(cargo);
  const nodes = new Map(resolve.nodes.map(node => [node.id, node]));
  const visited = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    visited.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some(kind => kind.kind === null)) visit(dep.pkg);
    }
  }
  visit(resolve.root);
  return packages.filter(pkg => pkg.id !== resolve.root && visited.has(pkg.id)).map(pkg => {
    const directory = path.dirname(pkg.manifest_path);
    const supplement = path.join(__dirname, 'third-party', `${pkg.name}-${pkg.version}.txt`);
    const extra = fs.existsSync(supplement) ? [supplement] : [];
    if (pkg.license_file) extra.push(path.resolve(directory, pkg.license_file));
    if (pkg.name === 'webview2-com-sys') {
      // This crate also ships Microsoft's statically linked WebView2 loader.
      if (pkg.version !== '0.39.1') {
        throw new Error('Review the bundled Microsoft WebView2 SDK notices for this webview2-com-sys version.');
      }
      extra.push(path.join(__dirname, 'third-party', 'microsoft-webview2-1.0.3800.47.txt'));
    }
    const source = pkg.source?.startsWith('registry+')
      ? `https://crates.io/api/v1/crates/${pkg.name}/${pkg.version}/download`
      : pkg.repository;
    return { ...pkg, source, notices: readNotices(directory, extra) };
  });
}

function jsPackages() {
  const packages = new Map();
  function visit(name, requireFrom) {
    const manifest = requireFrom.resolve.paths(name)
      .map(directory => path.join(directory, name, 'package.json'))
      .find(file => fs.existsSync(file));
    if (!manifest) throw new Error(`Cannot find package metadata for ${name}.`);
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const id = `${pkg.name}@${pkg.version}`;
    if (packages.has(id)) return;
    const directory = path.dirname(manifest);
    packages.set(id, {
      ...pkg,
      source: `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`,
      notices: readNotices(directory, name === '@tauri-apps/plugin-updater'
        ? ['LICENSE-APACHE-2.0', 'LICENSE-MIT'].map(file => path.join(root, 'node_modules/@tauri-apps/api', file))
        : []),
    });
    for (const dependency of Object.keys(pkg.dependencies ?? {})) {
      visit(dependency, createRequire(fs.realpathSync(manifest)));
    }
  }
  for (const name of Object.keys(dependencies)) visit(name, require);
  return [...packages.values()];
}

function generate() {
  const packages = [...rustPackages(), ...jsPackages()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const texts = new Map();
  const inventory = packages.map(pkg => {
    if (!pkg.notices.length || !pkg.source) {
      throw new Error(`Missing license material or source URL for ${pkg.name} ${pkg.version}.`);
    }
    const references = new Set(pkg.notices.map(text => {
      const normalized = text.replace(/\r\n/g, '\n');
      if (!texts.has(normalized)) texts.set(normalized, texts.size + 1);
      return texts.get(normalized);
    }));
    return [
      `${pkg.name} ${pkg.version} (${pkg.license ?? 'see license text'})`,
      `  Source: ${pkg.source}`,
      `  License and notice texts: ${[...references].join(', ')}`,
    ].join('\n');
  });
  const notices = [
    `ShellX ${version} — third-party notices for Windows x64`,
    'The inventory covers the JavaScript production packages and the Windows Rust runtime dependency graph.',
    ...inventory,
    ...[...texts].map(([text, number]) => `----- License or notice ${number} -----\n${text}`),
  ].join('\n\n');

  fs.mkdirSync(output, { recursive: true });
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(output, files[0]));
  fs.writeFileSync(path.join(output, files[1]), `${notices}\n`);
  fs.writeFileSync(path.join(output, files[2]), [
    `ShellX ${version} corresponding source code (GPL-3.0-only)`,
    sourceUrl,
    '',
    'Exact dependency versions and their source locations are listed in THIRD-PARTY-NOTICES.txt.',
    `For an unpublished preview, use the matching ${previewSourceArchive} provided alongside the Windows downloads.`,
    '',
  ].join('\n'));
}

if (require.main === module) generate();
module.exports = { files, output, sourceUrl, previewSourceArchive, generate };
