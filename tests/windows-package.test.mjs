import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32' && process.arch === 'x64' ? test : test.skip;
const script = 'scripts/package-windows.cjs';
const zip = 'ShellX-1.0.0-windows-x64.zip';
const release = 'releases/v1.0.0';
const origin = 'src-tauri/target/release/';
const installer = origin + 'bundle/nsis/ShellX_1.0.0_x64-setup.exe';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellx packaging-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:5}));
  const file = name => path.join(root, name);
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(file(name)), {recursive:true});
    fs.writeFileSync(file(name), data);
  };
  const env = {...process.env, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'NUL'};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[key];
  const options = {cwd:root, encoding:'utf8', windowsHide:true, env};
  const git = (...args) => execFileSync('git', args, options).trim();
  const pack = (...args) => spawnSync(process.execPath, [script, ...args], options);
  for (const name of [script, 'scripts/windows-license-files.cjs', 'scripts/verify-update-signature.cjs', 'scripts/release-windows.ps1']) {
    write(name, fs.readFileSync(new URL('../' + name, import.meta.url)));
  }
  write('package.json', '{\n  "version": "1.0.0"\n}\n');
  write('.gitignore', 'releases/\nsrc-tauri/target/\nsrc-tauri/gen/\n');
  write('CHANGELOG.md', '## Unreleased\n\n## [1.0.0]\n\n### Fixed\n\n- Fixture\n');
  write('tests/fixture.test.mjs', '// fixture');
  write('src-tauri/Cargo.toml', 'version = "1.0.0"\n');
  write('src-tauri/Cargo.lock', 'name = "shellx-desktop"\nversion = "1.0.0"\n');
  write(origin + 'shellx-desktop.exe', Buffer.from([77, 90, 0, 10, 255]));
  for (const name of ['LICENSE.txt', 'SOURCE-CODE.txt', 'THIRD-PARTY-NOTICES.txt']) {
    write('src-tauri/gen/windows-licenses/' + name, name);
  }
  // Exercise the real verifier with an ephemeral test key and a harmless installer fixture.
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const bytes = Buffer.from('mock installer');
  const header = Buffer.from('Ed12345678');
  const encode = data => Buffer.from(data).toString('base64');
  const pubkey = encode('test\n' + encode(Buffer.concat([header, publicKey.export({format:'der',type:'spki'}).subarray(-32)])));
  const signature = sign(null, bytes, privateKey);
  const comment = 'version:1.0.0';
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
  write('src-tauri/tauri.conf.json', JSON.stringify({version:'1.0.0', plugins:{updater:{pubkey}}}, null, 2));
  write(installer, bytes);
  write(installer + '.sig', encode(['test', encode(Buffer.concat([header, signature])), 'trusted comment: ' + comment, encode(global)].join('\n')));
  git('init', '-q', '-b', 'main');
  git('config','user.name','ShellX fixture');
  git('config','user.email','fixture@example.invalid');
  git('add','.');
  git('commit','-qm','Fixture');
  return {file, write, git, pack, options};
}

windows('all package modes protect existing files and tagged versions', t => {
  const {file, write, git, pack} = fixture(t);
  write(release + '/ShellX.exe', 'keep');
  for (const args of [[], ['--sign'], ['--updater'], ['--stage-updater']]) {
    assert.match(pack(...args).stderr, /Release files already exist/);
  }
  assert.equal(fs.readFileSync(file(release + '/ShellX.exe'), 'utf8'), 'keep');
  git('tag','v1.0.0');
  assert.match(pack().stderr, /tagged version/);
  assert.match(pack('--preview','--updater').stderr, /Use --installer/);
});

windows('preview includes new modules and preserves earlier artifacts, ZIP verification compares bytes', t => {
  const {file, write, pack, git, options} = fixture(t);
  git('tag','v1.0.0');
  write(release + '/ShellX.exe', 'keep');
  write('src/new module.mjs', 'export const value = 42;');
  write('src-tauri/src/new.rs', '// fixture');
  write('tests/new.test.mjs', '// fixture');
  write('src/local.key','excluded');
  write('avatar.png','excluded');
  const result = pack('--preview','--installer');
  assert.equal(result.status, 0, result.stderr);
  const preview = release + '/preview/';
  const sources = execFileSync('tar.exe', ['-tzf', preview + 'ShellX-1.0.0-source.tar.gz'], options);
  for (const name of ['src/new module.mjs','src-tauri/src/new.rs','tests/new.test.mjs']) assert.ok(sources.includes(name));
  assert.doesNotMatch(sources, /avatar.png|local.key|releases\//);
  write(preview + 'ShellX.exe', 'other');
  assert.match(pack('--verify-zip', preview + zip).stderr, /ZIP content mismatch/);
  const repeat = pack('--preview');
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.equal(fs.readFileSync(file(preview + 'ShellX.exe'), 'utf8'), 'other');
  assert.equal(fs.readFileSync(file(release + '/ShellX.exe'), 'utf8'), 'keep');
});

windows('failed updater verification leaves the version folder untouched', t => {
  const {file, write, pack} = fixture(t);
  write(installer, 'modified');
  const result = pack('--updater');
  assert.match(result.stderr, /signature does not verify/);
  assert.deepEqual(fs.readdirSync(file('releases')), []);
});

windows('release plans distinguish features from maintenance and never select a major automatically', t => {
  const {file, write, options} = fixture(t);
  const plan = (notes, current = '0.9.12', version = '') => {
    const changelog = '## Unreleased\r\n\r\n' + notes + '\r\n\r\n## [0.9.12]\r\n### Added\r\n- Earlier feature\r\n';
    const metadata = JSON.stringify({version:current});
    write('CHANGELOG.md', changelog);
    write('package.json', metadata);
    const result = spawnSync('pwsh', ['-NoProfile','-NonInteractive','-Command', `
      $env:GH_TOKEN = 'fixture'
      function gh {
        $global:LASTEXITCODE = 0
        if ($args[0] -ne 'api') { throw 'Unexpected publication' }
        if ($args[1].EndsWith('/latest')) { 'v0.9.12' }
        elseif ($args[1].EndsWith('/releases')) { '[[]]' }
        else { '{"visibility":"public"}' }
      }
      function git {
        $global:LASTEXITCODE = 0
        if ($args[0] -ne 'remote') { throw 'Unexpected Git operation' }
        'https://github.com/kaLLabuNNga/ShellX.git'
      }
      & ./scripts/release-windows.ps1 -Plan ${version ? '-Version ' + version : ''}
    `], options);
    assert.equal(fs.readFileSync(file('CHANGELOG.md'), 'utf8'), changelog);
    assert.equal(fs.readFileSync(file('package.json'), 'utf8'), metadata);
    return result;
  };
  const features = '### Fixed\n- Fix reconnect\n\n### Added\n- SFTP file manager';
  const maintenance = '### Added\r\n\r\n### Changed\r\n- Adjust spacing\r\n### Fixed\r\n- Fix reconnect';
  for (const [notes, expected, current, version] of [
    [features, /Minor .*v0\.10\.0\)/],
    [maintenance, /Patch .*v0\.9\.13\)/],
    ['### Removed\n- Remove unused code', /Patch .*v0\.9\.13\)/],
    ['### Added\n\n### Fixed', /v0\.9\.12 is already published/],
    [maintenance, /Prepared .*v0\.10\.0\)/, '0.10.0'],
    [features, /Explicit .*v1\.0\.0\)/, '0.9.12', '1.0.0'],
  ]) {
    const result = plan(notes, current, version);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, expected);
  }
  const implicitMajor = plan(features, '1.0.0');
  assert.notEqual(implicitMajor.status, 0);
  assert.match(implicitMajor.stderr, /major release requires explicit approval/);
});

// No remote is configured in the fixture. The script runs with stubbed build and
// network commands. Only local Git operations and the package checks are real.
windows('release can resume before tagging and after promotion without replacing a preview', t => {
  const {file, write, git, options} = fixture(t);
  for (const name of ['package.json','src-tauri/tauri.conf.json','src-tauri/Cargo.toml','src-tauri/Cargo.lock']) {
    write(name, fs.readFileSync(file(name), 'utf8').replace('1.0.0', '0.9.9'));
  }
  write('CHANGELOG.md', '## Unreleased\n\n### Fixed\n\n- Fixture\n\n## [0.9.9]\n');
  git('add','.');
  git('commit','-qm','Before release');
  const original = git('rev-parse','HEAD');
  write(release + '/preview/keep.txt','preserve');
  const run = stop => spawnSync('pwsh', ['-NoProfile','-NonInteractive','-Command', `
    $env:GH_TOKEN = 'fixture'
    $env:TAURI_SIGNING_PRIVATE_KEY = 'fixture'
    function gh {
      $global:LASTEXITCODE = 0
      if ($args[0] -ne 'api') { throw 'Unexpected publication' }
      if ($args[1].EndsWith('/latest')) { 'v0.9.9' }
      elseif ($args[1].EndsWith('/releases')) { '[[]]' }
      else { '{"visibility":"public"}' }
    }
    function git {
      $global:LASTEXITCODE = 0
      if ($args -contains 'push') { throw 'fixture stopped at push' }
      if ($args[0] -eq 'remote') { return 'https://github.com/kaLLabuNNga/ShellX.git' }
      if ($args[0] -eq 'merge-base' -or $args -contains 'fetch' -or $args -contains 'ls-remote') { return }
      if ($args[0] -eq 'tag' -and '${stop}' -eq 'tag') { throw 'fixture stopped at tag' }
      if ($args[0] -notin 'status','branch','rev-parse','rev-list','add','diff','commit','tag','restore') { throw 'Unexpected Git command' }
      & git.exe @args
    }
    function pnpm {
      if ('${stop}' -notin 'tag','verify') { throw 'Unexpected rebuild' }
      $global:LASTEXITCODE = 0
    }
    function cargo { $global:LASTEXITCODE = 0 }
    function node {
      if ($args[0] -eq '--test') { $global:LASTEXITCODE = 0; return }
      if ($args -contains '--verify-zip' -and '${stop}' -eq 'verify') { throw 'fixture stopped at verification' }
      if ($args -contains '--finish-updater' -and '${stop}' -eq 'promote') { throw 'fixture stopped at promotion' }
      & node.exe @args
    }
    & ./scripts/release-windows.ps1 -Version 1.0.0
  `], options);
  assert.match(run('verify').stderr, /fixture stopped at verification/);
  assert.equal(git('status','--porcelain'), '');
  assert.equal(git('rev-parse','HEAD'), original);
  assert.deepEqual(fs.readdirSync(file('releases')).filter(name => name.startsWith('.package-')), []);
  const first = run('tag');
  assert.match(first.stderr, /fixture stopped at tag/);
  assert.notEqual(git('rev-parse','HEAD'), original);
  const pending = 'releases/.pending-v1.0.0-' + git('rev-parse','HEAD');
  assert.ok(fs.existsSync(file(pending + '/latest.json')));
  const updater = 'ShellX-1.0.0-windows-x64-updater.exe';
  const manifest = JSON.parse(fs.readFileSync(file(pending + '/latest.json'), 'utf8'));
  assert.equal(manifest.platforms['windows-x86_64'].url, 'https://github.com/kaLLabuNNga/ShellX/releases/download/v1.0.0/' + updater);
  assert.deepEqual(fs.readFileSync(file(pending + '/' + updater)), fs.readFileSync(file(installer)));
  assert.deepEqual(fs.readdirSync(file(release)), ['preview']);
  const second = run('promote');
  assert.match(second.stderr, /fixture stopped at promotion/);
  assert.equal(git('rev-list','-n','1','refs/tags/v1.0.0'),git('rev-parse','HEAD'));
  const third = run('push');
  assert.match(third.stderr, /fixture stopped at push/);
  assert.ok(!fs.existsSync(file(pending)));
  assert.equal(fs.readFileSync(file(release + '/preview/keep.txt'),'utf8'), 'preserve');
  assert.ok(fs.existsSync(file(release + '/latest.json')));
  const fourth = run('push');
  assert.match(fourth.stderr, /fixture stopped at push/);
  write(release + '/' + updater, 'modified');
  assert.match(run('push').stderr, /updater asset differs from the signed installer/);
});
