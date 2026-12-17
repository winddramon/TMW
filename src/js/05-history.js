// 编辑历史：所有修改都记录为统一的补丁描述（路径 + 变更前后的值）。
// 撤销、重做都只是按相反方向重放补丁；未来多人同步可以复用同一套描述。
const History = App.History = {
  undoStack: [], redoStack: [], limit: 300, MERGE_MS: 1500,
  ABSENT: { __absent: true }
};

History.canUndo = function () { return this.undoStack.length > 0; };
History.canRedo = function () { return this.redoStack.length > 0; };
History.clear = function () { this.undoStack.length = 0; this.redoStack.length = 0; };
History.undoLabel = function () { const e = this.undoStack[this.undoStack.length - 1]; return e ? e.label : ''; };
History.redoLabel = function () { const e = this.redoStack[this.redoStack.length - 1]; return e ? e.label : ''; };

// 路径由字符串段组成：普通段是对象键；"kind:id" 段按 ID 查找集合中的元素，
// 例如 ['scene:sc_1', 'token:tk_2', 'data', 'hpCurrent']。
History.resolve = function (root, path) {
  let cur = root;
  for (const seg of path) {
    if (cur === null || cur === undefined) return undefined;
    const i = seg.indexOf(':');
    if (i > 0) {
      const kind = seg.slice(0, i), id = seg.slice(i + 1);
      if (kind === 'scene') cur = cur.scenes.find(function (s) { return s.id === id; });
      else if (kind === 'token') cur = cur.tokens.find(function (t) { return t.id === id; });
      else if (kind === 'shape') cur = cur.shapes.find(function (s) { return s.id === id; });
      else if (kind === 'template') cur = cur.shapeLibrary.find(function (t) { return t.id === id; });
      else return undefined;
    } else cur = cur[seg];
  }
  return cur;
};

// 路径最后一段是 "kind:id" 时，定位它在数组中的位置（整体替换对象用）
const SLOT_KEYS = { scene: 'scenes', token: 'tokens', shape: 'shapes', template: 'shapeLibrary' };
History.isSlotPath = function (path) {
  const last = path[path.length - 1];
  if (!last) return false;
  const i = last.indexOf(':');
  return i > 0 && SLOT_KEYS[last.slice(0, i)] !== undefined;
};
History.slot = function (root, path) {
  const last = path[path.length - 1], i = last.indexOf(':');
  const owner = History.resolve(root, path.slice(0, -1));
  const arr = owner && owner[SLOT_KEYS[last.slice(0, i)]];
  if (!Array.isArray(arr)) return null;
  const index = arr.findIndex(function (x) { return x.id === last.slice(i + 1); });
  return index < 0 ? null : { arr: arr, index: index };
};
// 写入目标是否存在：普通键要求父对象存在（键本身可以尚未创建）；"kind:id" 要求元素存在
History.target = function (root, path) {
  if (History.isSlotPath(path)) { const s = History.slot(root, path); return s ? { slot: s } : null; }
  const parent = History.resolve(root, path.slice(0, -1));
  return parent && typeof parent === 'object' ? { parent: parent, key: path[path.length - 1] } : null;
};
History.read = function (root, path) {
  if (!History.target(root, path)) return undefined;
  if (History.isSlotPath(path)) { const s = History.slot(root, path); return s.arr[s.index]; }
  return History.resolve(root, path);
};
History.write = function (root, path, value) {
  if (History.isSlotPath(path)) {
    const s = History.slot(root, path);
    if (!s) return false;
    s.arr[s.index] = U.clone(value);
    return true;
  }
  const parent = History.resolve(root, path.slice(0, -1));
  if (!parent) return false;
  const key = path[path.length - 1];
  if (value && value.__absent) delete parent[key]; else parent[key] = U.clone(value);
  return true;
};

History.applyPatch = function (root, patch, forward) {
  if (patch.op === 'set') {
    History.write(root, patch.path, forward ? patch.after : patch.before);
    return;
  }
  const arr = History.resolve(root, patch.path);
  if (!Array.isArray(arr)) return;
  if (patch.op === 'insert') {
    if (forward) arr.splice(patch.index, 0, U.clone(patch.item)); else arr.splice(patch.index, 1);
  } else if (patch.op === 'remove') {
    if (forward) arr.splice(patch.index, 1); else arr.splice(patch.index, 0, U.clone(patch.item));
  }
};

History.record = function (entry) {
  const now = Date.now();
  this.redoStack.length = 0;   // 撤销后执行新操作，清空重做分支
  const top = this.undoStack[this.undoStack.length - 1];
  if (entry.mergeKey && top && top.mergeKey === entry.mergeKey && !top.sealed && now - top.ts < this.MERGE_MS) {
    // 连续编辑同一内容：合并为一次历史操作
    entry.patches.forEach(function (p) {
      const same = top.patches.find(function (q) { return q.op === p.op && q.path.join('|') === p.path.join('|'); });
      if (same) same.after = p.after; else top.patches.push(p);
    });
    top.ts = now;
    top.patches = top.patches.filter(function (p) { return !(p.op === 'set' && U.deepEqual(p.before, p.after)); });
    if (!top.patches.length) this.undoStack.pop();
    return;
  }
  this.undoStack.push({ label: entry.label, patches: entry.patches, mergeKey: entry.mergeKey || null, ts: now, sealed: false });
  if (this.undoStack.length > this.limit) this.undoStack.shift();
};

History.undo = function (project) {
  const e = this.undoStack.pop();
  if (!e) return null;
  for (let i = e.patches.length - 1; i >= 0; i--) this.applyPatch(project, e.patches[i], false);
  e.sealed = true;
  this.redoStack.push(e);
  return e;
};
History.redo = function (project) {
  const e = this.redoStack.pop();
  if (!e) return null;
  for (const p of e.patches) this.applyPatch(project, p, true);
  e.sealed = true;
  this.undoStack.push(e);
  return e;
};

// 事务：边修改数据边记录补丁。
//   set(path, value)              读取旧值、写入新值并记录
//   replace(path, before, value)  指定旧值（用于拖动等已经实时修改过的对象）
//   insert(path, index, item) / remove(path, index) / removeItem(path, id)
//   commit()                      写入历史；没有任何净变化时返回 false
History.tx = function (label, mergeKey) {
  const patches = [];
  const api = {
    set: function (path, value) {
      if (!History.target(App.project(), path)) return api;
      const before = History.read(App.project(), path);
      const after = value === undefined ? History.ABSENT : U.clone(value);
      History.write(App.project(), path, after);
      patches.push({ op: 'set', path: path, before: before === undefined ? History.ABSENT : U.clone(before), after: after });
      return api;
    },
    replace: function (path, before, value) {
      if (!History.target(App.project(), path)) return api;
      const after = value === undefined ? History.ABSENT : U.clone(value);
      History.write(App.project(), path, after);
      patches.push({ op: 'set', path: path, before: before === undefined ? History.ABSENT : U.clone(before), after: after });
      return api;
    },
    insert: function (path, index, item) {
      const arr = History.resolve(App.project(), path);
      if (!Array.isArray(arr)) return api;
      arr.splice(index, 0, U.clone(item));
      patches.push({ op: 'insert', path: path, index: index, item: U.clone(item) });
      return api;
    },
    remove: function (path, index) {
      const arr = History.resolve(App.project(), path);
      if (!Array.isArray(arr) || index < 0 || index >= arr.length) return api;
      patches.push({ op: 'remove', path: path, index: index, item: U.clone(arr[index]) });
      arr.splice(index, 1);
      return api;
    },
    removeItem: function (path, id) {
      const arr = History.resolve(App.project(), path);
      if (!Array.isArray(arr)) return api;
      return api.remove(path, arr.findIndex(function (x) { return x.id === id; }));
    },
    commit: function () {
      const real = patches.filter(function (p) { return !(p.op === 'set' && U.deepEqual(p.before, p.after)); });
      if (!real.length) return false;
      History.record({ label: label, mergeKey: mergeKey, patches: real });
      return true;
    }
  };
  return api;
};
