const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows x64 package on Windows x64.');
}

const root = path.resolve(__dirname, '..');
const folder = path.join(root, 'releases', 'v' + version);
const signed = process.argv.includes('--sign');
const thumbprint = (process.env.NODEBOX_SIGNING_THUMBPRINT || '').trim();
if (signed && !/^[0-9a-f]{40}$/i.test(thumbprint)) {
  throw new Error('Set NODEBOX_SIGNING_THUMBPRINT to the certificate thumbprint in CurrentUser/My.');
}
fs.mkdirSync(path.dirname(folder), { recursive: true });
const staging = fs.mkdtempSync(path.join(path.dirname(folder), '.package-'));
try {
  const exe = path.join(staging, 'Nodebox.exe');
  fs.copyFileSync(path.join(root, 'src-tauri/target/release/nodebox-desktop.exe'), exe);
  if (signed) {
    const tool = process.env.NODEBOX_SIGNTOOL || 'signtool.exe';
    execFileSync(tool, ['sign', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', exe], { stdio: 'inherit' });
    execFileSync(tool, ['verify', '/pa', '/tw', exe], { stdio: 'inherit' });
  }
  const name = 'Nodebox-' + version + '-windows-x64.zip';
  const zip = path.join(staging, name);
  execFileSync('tar.exe', ['-a', '-cf', zip, '-C', staging, 'Nodebox.exe'], { windowsHide: true });
  fs.mkdirSync(folder, { recursive: true });
  for (const file of ['Nodebox.exe', name]) {
    const destination = path.join(folder, file);
    fs.copyFileSync(path.join(staging, file), destination);
    console.log(destination);
  }
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
