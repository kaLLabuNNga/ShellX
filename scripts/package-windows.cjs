const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');
const { files: licenseFiles, output: licenseDirectory, previewSourceArchive } = require('./windows-license-files.cjs');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows x64 package on Windows x64.');
}

const root = path.resolve(__dirname, '..');
const versionFolder = path.join(root, 'releases', 'v' + version);
const zipEntries = ['ShellX.exe', ...licenseFiles];
if (process.argv[2] === '--verify-zip') {
  const entries = execFileSync('tar.exe', ['-tf', process.argv[3]], { encoding: 'utf8' }).trim().split(/\r?\n/);
  if (entries.length !== zipEntries.length || !zipEntries.every(file => entries.includes(file))) {
    throw new Error('Unexpected portable ZIP contents.');
  }
  return;
}
const preview = process.argv.includes('--preview');
const folder = preview ? path.join(versionFolder, 'preview') : versionFolder;
const signed = process.argv.includes('--sign');
const updater = process.argv.includes('--updater');
const includeInstaller = updater || process.argv.includes('--installer');
if (includeInstaller && (signed || (!updater && !preview))) {
  throw new Error('Use --installer for previews or --updater for a Tauri-signed release.');
}
const thumbprint = (process.env.SHELLX_SIGNING_THUMBPRINT || '').trim();
if (signed && !/^[0-9a-f]{40}$/i.test(thumbprint)) {
  throw new Error('Set SHELLX_SIGNING_THUMBPRINT to the certificate thumbprint in CurrentUser/My.');
}
fs.mkdirSync(path.dirname(folder), { recursive: true });
const staging = fs.mkdtempSync(path.join(path.dirname(folder), '.package-'));
try {
  const exe = path.join(staging, 'ShellX.exe');
  fs.copyFileSync(path.join(root, 'src-tauri/target/release/shellx-desktop.exe'), exe);
  if (signed) {
    const tool = process.env.SHELLX_SIGNTOOL || 'signtool.exe';
    execFileSync(tool, ['sign', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', exe], { stdio: 'inherit' });
    execFileSync(tool, ['verify', '/pa', '/tw', exe], { stdio: 'inherit' });
  }
  const name = 'ShellX-' + version + '-windows-x64.zip';
  const zip = path.join(staging, name);
  for (const file of licenseFiles) {
    fs.copyFileSync(path.join(licenseDirectory, file), path.join(staging, file));
  }
  execFileSync('tar.exe', ['-a', '-cf', zip, '-C', staging, ...zipEntries], { windowsHide: true });
  const files = [...zipEntries, name];
  if (preview) {
    const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8' });
    const packaging = execFileSync('git', [
      'ls-files', '-z', '--others', '--exclude-standard', '--',
      'docs/shellx-screenshot.png', 'scripts/windows-license-files.cjs', 'scripts/third-party/',
      'src-tauri/windows/',
    ], { cwd: root, encoding: 'utf8' });
    execFileSync('tar.exe', ['-czf', path.join(staging, previewSourceArchive), '--null', '-T', '-'], {
      cwd: root, input: tracked + packaging, windowsHide: true,
    });
    files.push(previewSourceArchive);
  }
  if (includeInstaller) {
    const installer = `ShellX_${version}_x64-setup.exe`;
    const installerSource = path.join(root, 'src-tauri/target/release/bundle/nsis', installer);
    const installerName = `ShellX-${version}-windows-x64-setup.exe`;
    fs.copyFileSync(installerSource, path.join(staging, installerName));
    files.push(installerName);
    if (updater) {
      fs.copyFileSync(`${installerSource}.sig`, path.join(staging, `${installerName}.sig`));
      files.push(`${installerName}.sig`);
    }
  }
  fs.mkdirSync(folder, { recursive: true });
  if (updater && files.some(file => fs.existsSync(path.join(folder, file)))) {
    throw new Error(`Release files already exist in ${folder}.`);
  }
  for (const file of files) {
    const destination = path.join(folder, file);
    fs.copyFileSync(path.join(staging, file), destination, updater ? fs.constants.COPYFILE_EXCL : 0);
    console.log(destination);
  }
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
