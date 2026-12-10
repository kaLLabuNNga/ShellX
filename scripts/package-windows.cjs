const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows x64 package on Windows x64.');
}

const root = path.resolve(__dirname, '..');
const versionFolder = path.join(root, 'releases', 'v' + version);
const folder = process.argv.includes('--preview') ? path.join(versionFolder, 'preview') : versionFolder;
const signed = process.argv.includes('--sign');
const includeInstaller = process.argv.includes('--installer');
if (includeInstaller && (!process.argv.includes('--preview') || signed)) {
  throw new Error('Installer packaging currently supports unsigned previews only.');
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
  execFileSync('tar.exe', ['-a', '-cf', zip, '-C', staging, 'ShellX.exe'], { windowsHide: true });
  const files = ['ShellX.exe', name];
  if (includeInstaller) {
    const installer = `ShellX_${version}_x64-setup.exe`;
    const installerSource = path.join(root, 'src-tauri/target/release/bundle/nsis', installer);
    const installerName = `ShellX-${version}-windows-x64-setup.exe`;
    fs.copyFileSync(installerSource, path.join(staging, installerName));
    files.push(installerName);
  }
  fs.mkdirSync(folder, { recursive: true });
  for (const file of files) {
    const destination = path.join(folder, file);
    fs.copyFileSync(path.join(staging, file), destination);
    console.log(destination);
  }
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
