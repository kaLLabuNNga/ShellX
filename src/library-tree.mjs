// Index the two libraries once per list refresh. Keep file order within each folder.
export function libraryTree(folders, items = []) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const children = new Map();
  const members = new Map();
  function add(index, parent, item) {
    const key = byId.has(parent) ? parent : null;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(item);
  }
  for (const folder of folders) add(children, folder.parentId, folder);
  for (const item of items) add(members, item.folderId, item);

  function rows(query = '', collapsedIds = new Set(), text = item => item.name, root = null) {
    const matches = new Set();
    const ancestors = new Set();
    function include(id) {
      while (byId.has(id) && !ancestors.has(id)) {
        ancestors.add(id);
        id = byId.get(id).parentId;
      }
    }
    if (query) {
      for (const folder of folders) if (folder.name.toLocaleLowerCase().includes(query)) include(folder.id);
      for (const item of items) {
        if (!text(item).toLocaleLowerCase().includes(query)) continue;
        matches.add(item);
        include(item.folderId);
      }
    }

    const result = [];
    const seen = new Set([root]);
    function visit(parent, depth) {
      for (const item of members.get(parent) ?? []) {
        if (!query || matches.has(item)) result.push({ item, depth });
      }
      for (const folder of children.get(parent) ?? []) {
        if (seen.has(folder.id) || (query && !ancestors.has(folder.id))) continue;
        seen.add(folder.id);
        const collapsed = !query && collapsedIds.has(folder.id);
        result.push({ folder, depth, collapsed });
        if (!collapsed) visit(folder.id, depth + 1);
      }
    }
    visit(root, 0);
    return result;
  }

  return {
    rows,
    allItemsIn: id => rows('', undefined, undefined, id).filter(entry => entry.item).map(entry => entry.item)
  };
}

export function fillFolderSelect(select, folders, selectedId) {
  const options = document.createDocumentFragment();
  options.append(new Option('No folder', ''));
  for (const {folder, depth} of libraryTree(folders).rows()) {
    options.append(new Option('— '.repeat(depth) + folder.name, folder.id));
  }
  select.replaceChildren(options);
  select.value = selectedId || '';
  if (select.selectedIndex === -1) select.value = '';
}

export function createRowSelection() {
  let current = null;
  const rows = new Map();
  return {
    clear() {
      current = null;
      rows.clear();
    },
    add(id, row) { rows.set(id, row); },
    select(id) {
      const next = rows.get(id) ?? null;
      if (current === next) return;
      current?.classList.remove('current');
      next?.classList.add('current');
      current = next;
    }
  };
}
