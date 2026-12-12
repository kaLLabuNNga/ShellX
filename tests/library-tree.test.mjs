import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryTree, createRowSelection } from '../src/library-tree.mjs';

const folders = [
  {id:'root', name:'Devices', parentId:null},
  {id:'child', name:'Berlin', parentId:'root'},
  {id:'other', name:'Lab', parentId:'missing'}
];
const profiles = [
  {id:'deep', name:'Switch', host:'Core', folderId:'child'},
  {id:'top', name:'Gateway', host:'Router', folderId:'root'},
  {id:'orphan', name:'Console', host:'Lab', folderId:'lost'},
  {id:'last', name:'Edge', host:'Branch', folderId:'root'}
];
const order = rows => rows.map(({item,folder,depth}) => [(item || folder).id,depth]);

test('library traversal keeps item order and nested depth, including orphaned entries', () => {
  const tree = libraryTree(folders,profiles);
  assert.deepEqual(order(tree.rows()), [
    ['orphan',0],['root',0],['top',1],['last',1],['child',1],['deep',2],['other',0]
  ]);
  assert.deepEqual(tree.allItemsIn('root').map(p => p.id), ['top','last','deep']);
  assert.deepEqual(order(tree.rows('',new Set(['root']))), [['orphan',0],['root',0],['other',0]]);
  assert.deepEqual(order(libraryTree(folders).rows()), [['root',0],['child',1],['other',0]]);
});

test('search expands matching ancestors without changing collapsed folders and separates profile and command fields', () => {
  const collapsed = new Set(['root']);
  const tree = libraryTree(folders,profiles);
  assert.deepEqual(order(tree.rows('core', collapsed, p => p.host)), [['root',0],['child',1],['deep',2]]);
  assert.deepEqual(order(tree.rows('berlin', collapsed)), [['root',0],['child',1]]);
  assert.deepEqual(tree.rows('core', collapsed), []);
  assert.deepEqual([...collapsed], ['root']);
});

test('selection only touches previous and next rows and releases stale nodes on refresh', () => {
  const events = [];
  const rows = createRowSelection();
  for (let i=0;i<500;i++) rows.add(i, { classList:{
    add: name => events.push(['add',i,name]), remove: name => events.push(['remove',i,name])
  } });
  rows.select(1);
  rows.select(1);
  rows.select(499);
  rows.select(undefined);
  rows.clear();
  rows.select(1);
  assert.deepEqual(events,[['add',1,'current'],['remove',1,'current'],['add',499,'current'],['remove',499,'current']]);
});
