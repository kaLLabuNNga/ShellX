import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionChanges, invalidHosts, mergeBackup, normalizeLocalBackup, validateBackup, validHost } from '../src/backup-data.mjs';

function empty() {
  return { version: 1, profiles: [], profileFolders: [], commands: [], commandFolders: [], savedLogins: [], defaultLoginId: null };
}

test('host validation matches the native byte limit and recovery keeps every profile', () => {
  assert.ok(validHost('a'.repeat(253)));
  for (const host of ['', 'a'.repeat(254), 'é'.repeat(127), 'bad host', 'a\tb', 'a\x00b']) assert.equal(validHost(host), false);
  const data = fixture();
  data.profiles[0].host = 'bad host';
  assert.throws(() => normalizeLocalBackup(data), /Core/);
  const recovery = { recoverHosts:true };
  const rescued = normalizeLocalBackup(data, recovery);
  assert.deepEqual(invalidHosts(rescued), ['Core']);
  assert.deepEqual(mergeBackup(empty(), rescued, false, recovery).data, rescued);
  const repaired = mergeBackup(rescued, fixture(), true, recovery);
  assert.deepEqual(invalidHosts(repaired.data), []);
  rescued.profiles[0].port = -1;
  assert.throws(() => validateBackup(rescued, recovery), /port/);
});

test('review compares the effective import and catches changed or reused login assignments', () => {
  const current = fixture();
  const incoming = fixture();
  Object.assign(incoming.profiles[0], {protocol:'telnet', host:'other', port:23, savedLoginId:null});
  assert.deepEqual(connectionChanges(current, mergeBackup(current, incoming).data), []);
  const changes = connectionChanges(current, mergeBackup(current, incoming, true).data);
  assert.equal(changes.length, 1);
  assert.match(changes[0], /SSH router:22.*Operators.*TELNET other:23.*interactive/);
  incoming.profiles.push({...incoming.profiles[1], id:'added'});
  assert.match(connectionChanges(current, mergeBackup(current, incoming).data)[0], /local login/);
  incoming.savedLogins[0].username = 'replacement';
  assert.ok(connectionChanges(current, mergeBackup(current, incoming, true).data).some(line => line.includes('replacement')));
});

test('profile colors survive exports and merges, invalid CSS is rejected', () => {
  const data = fixture();
  data.profiles[0].tabColor = '#aBc123';
  const restored = mergeBackup(empty(), normalizeLocalBackup(data)).data;
  assert.equal(restored.profiles[0].tabColor, '#aBc123');
  assert.equal(restored.profiles[1].tabColor, undefined);
  for (const color of ['red', '#12345678', 'url(test)', null]) {
    data.profiles[0].tabColor = color;
    assert.throws(() => validateBackup(data), /tab color/);
  }
});

function fixture() {
  const snapshot = empty();
  snapshot.profileFolders = [{id:'outer', name:'Europe', parentId:null}, {id:'inner', name:'Berlin', parentId:'outer'}];
  snapshot.commandFolders = [{id:'commands', name:'Diagnostics', parentId:null}];
  snapshot.commands = [{id:'cmd-2', name:'Inspect', command:'show ip route\r\nshow interfaces', folderId:'commands'}];
  snapshot.savedLogins = [{id:'login-1', name:'Operators', username:'network-admin'}];
  snapshot.defaultLoginId = 'login-1';
  const base = {name:'Core', host:'router', port:22, protocol:'ssh', authType:'interactive', username:'',
    logMode:'always', logFolder:'C:\\logs', folderId:'inner', savedLoginId:'login-1'};
  snapshot.profiles = [{...base,id:'device-b'}, {...base,host:'core-alt',id:'device-a'}];
  return snapshot;
}

test('round trip preserves linked accounts, nested folders, repeated names and device order', () => {
  const source = fixture();
  const backup = JSON.parse(JSON.stringify(source));
  const result = mergeBackup(empty(), backup);
  assert.deepEqual(result.data, source);
  assert.deepEqual(result.profileIds, ['device-b','device-a']);
  assert.deepEqual(result.loginIds, ['login-1']);
  const second = mergeBackup(result.data, backup);
  assert.deepEqual(second, {data:source, profileIds:[], loginIds:[]});
});

test('updates are opt-in, keep the target-only records and respect the ordering of incoming records', () => {
  const source = fixture();
  const destination = fixture();
  destination.profiles.reverse();
  destination.profiles[0].name = 'Local alias';
  destination.savedLogins.push({id:'destination', name:'Work', username:'user'});
  destination.defaultLoginId = 'destination';
  const additional = {...source.profiles[0], id:'device-new'};
  source.profiles.splice(1,0,additional);
  const skipped = mergeBackup(destination, source);
  assert.deepEqual(skipped.profileIds, ['device-new']);
  assert.deepEqual(skipped.loginIds, []);
  assert.equal(skipped.data.profiles[0].name,'Local alias');
  assert.equal(skipped.data.defaultLoginId,'destination');
  const updated = mergeBackup(destination, source, true);
  assert.deepEqual(updated.data.profiles, source.profiles);
  assert.deepEqual(updated.loginIds,['login-1']);
  assert.equal(updated.data.defaultLoginId,'login-1');
  assert.equal(updated.data.savedLogins.length,2);
  assert.equal(destination.profiles[0].name,'Local alias');
});

test('export projects existing local records to known fields and normalizes legacy links', () => {
  const data = empty();
  data.defaultLoginId = '';
  data.commands.push({id:'legacy', name:'Check', command:'show clock', password:'DO_NOT_EXPORT'});
  data.profiles.push({id:'old',name:'Router',host:'host',port:22,folderId:'deleted',savedLoginId:'removed',privateKey:'DO_NOT_EXPORT'});
  const cleaned = normalizeLocalBackup(data);
  assert.equal(cleaned.commands[0].folderId, null);
  const profile = cleaned.profiles[0];
  assert.deepEqual([profile.savedLoginId,profile.folderId,profile.logMode,profile.protocol], [null,null,'inherit','ssh']);
  assert.equal(JSON.stringify(cleaned).includes('DO_NOT_EXPORT'), false);
  assert.equal(data.commands[0].password,'DO_NOT_EXPORT');
});

test('invalid input fails before mutating the destination, including broken and cyclic references', () => {
  const destination = fixture();
  for (const change of [
    d=>{d.version=9;}, d=>{d.profiles[0].password='unexpected';}, d=>{delete d.commands;},
    d=>{d.profileFolders[0].parentId='inner';}, d=>{d.profileFolders[0].parentId='missing';},
    d=>{d.profiles[0].folderId='commands';}, d=>{d.profiles[0].savedLoginId='missing';},
    d=>{d.commands[0].folderId='inner';}, d=>{d.defaultLoginId='missing';},
    d=>{d.profiles[0].id='device-a';}, d=>{d.profiles[0].port=65536;},
    d=>{d.profiles[0].authType='unsupported';}, d=>{d.savedLogins[0].username='';}
  ]) {
    const incoming = fixture();
    change(incoming);
    assert.throws(()=>validateBackup(incoming), /Invalid ShellX backup/);
    assert.throws(()=>mergeBackup(destination,incoming,true));
    assert.deepEqual(destination,fixture());
  }
});
