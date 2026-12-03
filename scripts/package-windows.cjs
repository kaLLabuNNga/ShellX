const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows x64 package on Windows x64.');
}

const root = path.resolve(__dirname, '..');
const folder = path.join(root, 'releases', 'v' + version);
fs.mkdirSync(folder, { recursive: true });
const destination = path.join(folder, 'Nodebox.exe');
fs.copyFileSync(path.join(root, 'src-tauri/target/release/nodebox-desktop.exe'), destination);
const zip = path.join(folder, 'Nodebox-' + version + '-windows-x64.zip');
execFileSync('tar.exe', ['-a', '-cf', zip, '-C', folder, 'Nodebox.exe'], { windowsHide: true });
console.log(destination);
console.log(zip);
