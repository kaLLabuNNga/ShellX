const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');
const { files: licenseFiles, output: licenseDirectory, previewSourceArchive } = require('./windows-license-files.cjs');

const root = path.resolve(__dirname, '..');
const releases = path.join(root, 'releases');
const tag = 'v' + version;
const versionFolder = path.join(releases, tag);
const zipEntries = ['ShellX.exe', ...licenseFiles];
const zipName = 'ShellX-' + version + '-windows-x64.zip';
const installerName = 'ShellX-' + version + '-windows-x64-setup.exe';

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
}

function verifyPortable(zip) {
  const entries = execFileSync('tar.exe', ['-tf', zip], { encoding: 'utf8' }).trim().split(/\r?\n/);
  if (entries.length !== zipEntries.length || !zipEntries.every(file => entries.includes(file))) {
    throw new Error('Unexpected portable ZIP contents.');
  }
  for (const file of zipEntries) {
    const expected = fs.readFileSync(path.join(path.dirname(zip), file));
    const actual = execFileSync('tar.exe', ['-xOf', zip, file], { maxBuffer: expected.length + 1024, windowsHide: true });
    if (!expected.length || !actual.equals(expected)) throw new Error('ZIP content mismatch for ' + file);
  }
}

function collectSources() {
  const tracked = git('ls-files', '-z', '--cached').split('\0').filter(Boolean);
  // Limit untracked additions to project sources and documentation. Do not sweep up local exports or keys.
  const extra = git('ls-files', '-z', '--others', '--exclude-standard', '--',
    'src/', 'src-tauri/src/', 'src-tauri/windows/', 'src-tauri/capabilities/', 'src-tauri/icons/',
    'scripts/', 'tests/', 'docs/').split('\0')
    .filter(file => /\.(?:[cm]?js|ts|css|html|rs|nsh|ico|bmp|svg|png|md|ps1)$/i.test(file)
      || /^scripts\/third-party\/.*\.txt$/.test(file) || /^src-tauri\/capabilities\/.*\.json$/.test(file));
  return [...tracked, ...extra].filter(file => fs.existsSync(path.join(root, file))).sort();
}

function writeSources(staging) {
  const archive = path.join(staging, previewSourceArchive);
  const files = collectSources();
  execFileSync('tar.exe', ['-czf', archive, '--null', '-T', '-'], {
    cwd: root, input: files.join('\0') + '\0', windowsHide: true,
  });
  const archived = execFileSync('tar.exe', ['-tzf', archive], { encoding: 'utf8' }).trimEnd().split(/\r?\n/).sort();
  if (archived.length !== files.length || files.some((file, i) => file !== archived[i])) {
    throw new Error('Preview source archive is incomplete.');
  }
}

function assertVacant(folder) {
  if (!fs.existsSync(folder)) return;
  const items = fs.readdirSync(folder, { withFileTypes: true });
  if (fs.lstatSync(folder).isSymbolicLink() || items.some(item => item.name !== 'preview' || !item.isDirectory())) {
    throw new Error('Release files already exist in ' + folder);
  }
}

// On Windows a directory rename cannot replace an existing destination.
// Preserve a preview-only folder when this version gets its first release.
function promote(staging, folder) {
  assertVacant(folder);
  const preview = path.join(folder, 'preview');
  const moved = fs.existsSync(preview);
  if (moved) fs.renameSync(preview, path.join(staging, 'preview'));
  try {
    if (fs.existsSync(folder)) fs.rmdirSync(folder);
    fs.renameSync(staging, folder);
  } catch (error) {
    if (moved) {
      fs.mkdirSync(folder, { recursive: true });
      fs.renameSync(path.join(staging, 'preview'), preview);
    }
    throw error;
  }
}

function main(args) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 package on Windows x64.');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid ShellX version.');
  if (args[0] === '--verify-zip') return verifyPortable(args[1]);
  if (args[0] === '--finish-updater') {
    const head = git('rev-parse', 'HEAD').trim();
    if (git('rev-list', '-n', '1', 'refs/tags/' + tag).trim() !== head) throw new Error('Release tag does not match HEAD.');
    const staging = path.join(releases, '.pending-' + tag + '-' + head);
    for (const file of [installerName, installerName + '.sig', 'latest.json', 'CHANGELOG.md']) {
      if (!fs.statSync(path.join(staging, file)).size) throw new Error('Missing release file ' + file);
    }
    verifyPortable(path.join(staging, zipName));
    return promote(staging, versionFolder);
  }
  const preview = args.includes('--preview');
  const signed = args.includes('--sign');
  const stageOnly = args.includes('--stage-updater');
  const updater = stageOnly || args.includes('--updater');
  const includeInstaller = updater || args.includes('--installer');
  if (args.some(arg => !['--preview', '--sign', '--stage-updater', '--updater', '--installer'].includes(arg))
      || (includeInstaller && (signed || (!updater && !preview))) || (preview && updater)) {
    throw new Error('Use --installer for previews or --updater for a Tauri-signed release.');
  }
  if (!preview) {
    if (git('tag', '--list', tag).trim()) throw new Error('Refusing to overwrite tagged version ' + tag + '. Use --preview.');
    assertVacant(versionFolder);
  }
  const thumbprint = (process.env.SHELLX_SIGNING_THUMBPRINT || '').trim();
  if (signed && !/^[0-9a-f]{40}$/i.test(thumbprint)) {
    throw new Error('Set SHELLX_SIGNING_THUMBPRINT to the certificate thumbprint in CurrentUser/My.');
  }
  fs.mkdirSync(releases, { recursive: true });
  const staging = fs.mkdtempSync(path.join(releases, '.package-'));
  let keep = false;
  try {
    const exe = path.join(staging, 'ShellX.exe');
    fs.copyFileSync(path.join(root, 'src-tauri/target/release/shellx-desktop.exe'), exe);
    if (signed) {
      const tool = process.env.SHELLX_SIGNTOOL || 'signtool.exe';
      execFileSync(tool, ['sign', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', exe], { stdio: 'inherit' });
      execFileSync(tool, ['verify', '/pa', '/tw', exe], { stdio: 'inherit' });
    }
    const zip = path.join(staging, zipName);
    for (const file of licenseFiles) fs.copyFileSync(path.join(licenseDirectory, file), path.join(staging, file));
    execFileSync('tar.exe', ['-a', '-cf', zip, '-C', staging, ...zipEntries], { windowsHide: true });
    verifyPortable(zip);
    if (preview) writeSources(staging);
    if (includeInstaller) {
      const source = path.join(root, 'src-tauri/target/release/bundle/nsis', `ShellX_${version}_x64-setup.exe`);
      const installer = path.join(staging, installerName);
      if (!fs.statSync(source).size) throw new Error('Empty installer.');
      fs.copyFileSync(source, installer);
      if (updater) {
        fs.copyFileSync(source + '.sig', installer + '.sig');
        execFileSync(process.execPath, [path.join(__dirname, 'verify-update-signature.cjs'), installer, version]);
      }
    }
    if (stageOnly) {
      keep = true;
      console.log(staging);
      return;
    }
    let folder = versionFolder;
    if (preview) {
      fs.mkdirSync(versionFolder, { recursive: true });
      folder = path.join(versionFolder, 'preview');
      if (fs.existsSync(folder)) folder = path.join(folder, path.basename(staging).replace('.package-', 'build-'));
    }
    const files = fs.readdirSync(staging);
    promote(staging, folder);
    for (const file of files) console.log(path.join(folder, file));
  } finally {
    if (!keep && fs.existsSync(staging) && !fs.existsSync(path.join(staging, 'preview'))) {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
}

if (require.main === module) main(process.argv.slice(2));
