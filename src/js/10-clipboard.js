// 多选后的整组命令与工程内剪贴板。剪贴板只保存本页内存中的独立快照，不写入工程和撤销历史。
const Clipboard = App.Clipboard = {
  data: null, pasteCount: 0, cutPending: false,
  clear: function () {
    this.data = null; this.pasteCount = 0; this.cutPending = false;
  },
  hasData: function () {
    return !!(this.data && App.project() && this.data.projectId === App.project().id);
  }
};

function selectedRefs() {
  return (App.state.selected || []).slice();
}
function itemByRef(ref) {
  return ref.type === 'token' ? App.findToken(ref.id) : App.findShape(ref.id);
}
function objectCountLabel(n) { return n + ' 个对象'; }
function topZ(list, getZ) {
  return list.reduce(function (m, x) { return Math.max(m, getZ(x)); }, 0);
}
function removeRefsTx(refs, label) {
  const scene = App.scene(), tx = History.tx(label);
  // 同一数组从后往前移除，记录的下标才能在撤销时逐条正确插回。
  const removeType = function (type, list, typePath) {
    const picked = refs.filter(function (r) { return r.type === type && list.some(function (x) { return x.id === r.id; }); });
    picked.sort(function (a, b) {
      return list.findIndex(function (x) { return x.id === b.id; }) - list.findIndex(function (x) { return x.id === a.id; });
    });
    picked.forEach(function (r) {
      const i = list.findIndex(function (x) { return x.id === r.id; });
      if (i >= 0) tx.remove(['scene:' + scene.id, typePath], i);
    });
  };
  removeType('shape', scene.shapes, 'shapes');
  removeType('token', scene.tokens, 'tokens');
  return tx.commit();
}

Actions.deleteSelection = function (refs) {
  refs = refs || selectedRefs();
  if (!refs.length) return false;
  if (refs.length === 1) {
    if (refs[0].type === 'token') { Actions.deleteToken(refs[0].id); return true; }
    Actions.deleteShape(refs[0].id);
    return true;
  }
  if (!removeRefsTx(refs, '删除所选对象')) return false;
  App.ensureValid();
  App.changed();
  UI.toast('已删除 ' + objectCountLabel(refs.length) + '（可撤销）');
  return true;
};

// 多选批量锁定 / 解锁：只改当前选区中状态不同的对象，整批一条历史，无实际变化不写历史。
Actions.setSelectionLocked = function (locked, refs) {
  const scene = App.scene();
  if (!scene) return { changed: 0 };
  locked = !!locked;
  refs = (refs || selectedRefs()).slice();
  const tx = History.tx(locked ? '锁定所选对象' : '解锁所选对象');
  let changed = 0;
  refs.forEach(function (ref) {
    if (!ref) return;
    if (ref.type === 'token') {
      const t = App.findToken(ref.id);
      if (!t || !!t.base.locked === locked) return;
      tx.set(['scene:' + scene.id, 'token:' + ref.id, 'base', 'locked'], locked);
      changed++;
    } else if (ref.type === 'shape') {
      const s = App.findShape(ref.id);
      if (!s || !!s.locked === locked) return;
      tx.set(['scene:' + scene.id, 'shape:' + ref.id, 'locked'], locked);
      changed++;
    }
  });
  if (!changed || !tx.commit()) return { changed: 0 };
  App.changed();
  return { changed: changed };
};

// “创建副本”：立即在当前场景生成独立对象；与剪贴板的“复制”分开。
Actions.createCopies = function (refs) {
  refs = (refs || selectedRefs()).slice();
  if (!refs.length) return;
  if (refs.length === 1) {
    if (refs[0].type === 'token') Actions.duplicateToken(refs[0].id);
    else Actions.duplicateShape(refs[0].id);
    return;
  }
  const scene = App.scene(), items = refs.map(function (ref) { return { ref: ref, item: itemByRef(ref) }; }).filter(function (x) { return !!x.item; });
  if (!items.length) return;
  const primary = App.state.selection;
  const anchor = items.find(function (x) { return primary && x.ref.type === primary.type && x.ref.id === primary.id; }) || items[0], g = scene.grid;
  let dx = g.size / 2, dy = g.size / 2;
  if (anchor.ref.type === 'token') {
    const b = anchor.item.base;
    if (b.snap === 'off') { dx = g.size / 2; dy = g.size / 2; }
    else {
      const q = Grid.snapPoint(g, b.x + g.size, b.y + g.size, b.snap, b.sizeCells * g.size / 2);
      dx = q.x - b.x; dy = q.y - b.y;
    }
  } else if (anchor.item.snap === 'off') { dx = g.size / 4; dy = g.size / 4; }
  else {
    const q = Grid.snapPoint(g, anchor.item.x + g.size, anchor.item.y + g.size, anchor.item.snap);
    dx = q.x - anchor.item.x; dy = q.y - anchor.item.y;
  }
  const newRefs = [];
  const tokens = items.filter(function (x) { return x.ref.type === 'token'; }).sort(function (a, b) { return a.item.base.z - b.item.base.z; });
  const shapes = items.filter(function (x) { return x.ref.type === 'shape'; }).sort(function (a, b) { return a.item.z - b.item.z; });
  const tokenCopies = [], shapeCopies = [];
  const usedNames = sceneCopyNames(scene);
  let z = topZ(scene.tokens, function (t) { return t.base.z; });
  tokens.forEach(function (x) {
    const c = Actions.stripPendingDamage(U.clone(x.item));   // 副本不带待结算的首条与队列
    c.id = U.uid('tk'); c.base.name = nextCopyName(c.base.name, usedNames);
    c.base.x += dx; c.base.y += dy; c.base.z = ++z;
    tokenCopies.push(c); newRefs.push({ type: 'token', id: c.id });
  });
  z = topZ(scene.shapes, function (s) { return s.z; });
  shapes.forEach(function (x) {
    const c = U.clone(x.item);
    c.id = U.uid('sh'); c.name = nextCopyName(c.name, usedNames);
    c.x += dx; c.y += dy; c.z = ++z;
    shapeCopies.push(c); newRefs.push({ type: 'shape', id: c.id });
  });
  const tx = History.tx('创建副本');
  tokenCopies.forEach(function (c) { tx.insert(['scene:' + scene.id, 'tokens'], scene.tokens.length, c); });
  shapeCopies.forEach(function (c) { tx.insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, c); });
  tx.commit();
  App.setSelection(newRefs, { source: 'canvas' });
  App.changed();
  UI.toast('已创建 ' + objectCountLabel(newRefs.length));
};

Clipboard.snapshot = function (refs) {
  const scene = App.scene(), p = App.project();
  if (!scene || !p || !refs.length) return null;
  const tokenRefs = refs.filter(function (r) { return r.type === 'token' && App.findToken(r.id); });
  const shapeRefs = refs.filter(function (r) { return r.type === 'shape' && App.findShape(r.id); });
  const tokens = tokenRefs.map(function (r) { return U.clone(App.findToken(r.id)); }).sort(function (a, b) { return a.base.z - b.base.z; });
  const shapes = shapeRefs.map(function (r) { return U.clone(App.findShape(r.id)); }).sort(function (a, b) { return a.z - b.z; });
  if (!tokens.length && !shapes.length) return null;
  // 角色卡共享工程级卡库：剪贴板 token 只保存 cardId 引用；同时快照一份被引用的卡条目，
  // 仅用于粘贴时卡库里的原卡已被撤销 / 不存在时的回退恢复，正常粘贴仍共享工程里现有的同一张卡。
  const cards = {};
  tokens.forEach(function (t) {
    if (typeof t.cardId !== 'string' || !t.cardId || cards[t.cardId]) return;
    const c = p.cards && p.cards[t.cardId];
    if (c) cards[t.cardId] = U.clone(c);
  });
  return {
    projectId: p.id, sourceSceneId: scene.id, sourceGridSize: scene.grid.size,
    tokens: tokens, shapes: shapes, cards: cards, bounds: App.boundsOfItems(tokenRefs.concat(shapeRefs))
  };
};

Clipboard.copySelection = function () {
  const refs = selectedRefs(), snap = Clipboard.snapshot(refs);
  if (!snap) return false;
  Clipboard.data = snap; Clipboard.pasteCount = 0; Clipboard.cutPending = false;
  UI.toast('已复制 ' + objectCountLabel(refs.length));
  return true;
};

Clipboard.cutSelection = function () {
  const refs = selectedRefs(), snap = Clipboard.snapshot(refs);
  if (!snap) return false;
  if (!removeRefsTx(refs, '剪切所选对象')) return false;
  Clipboard.data = snap; Clipboard.pasteCount = 0; Clipboard.cutPending = true;
  App.ensureValid();
  App.changed();
  UI.toast('已剪切 ' + objectCountLabel(refs.length) + '（可撤销）');
  return true;
};

Clipboard.validate = function (snap) {
  const p = App.project();
  if (!snap || !p || snap.projectId !== p.id) return '剪贴板属于其他工程，不能粘贴';
  for (const s of snap.shapes) {
    if (s.kind === 'terrain' || s.kind === 'line') continue;   // 地形和线条都没有模板
    if (!Shapes.getTemplate(p, s.templateId)) return '形状“' + s.name + '”的模板已不存在，无法粘贴';
    if (s.style && s.style.assetId && !p.assets[s.style.assetId]) return '形状“' + s.name + '”的背景图素材已不存在，无法粘贴';
  }
  for (const t of snap.tokens) {
    if (t.base.assetId && !p.assets[t.base.assetId]) return '棋子“' + t.base.name + '”的图片素材已不存在，无法粘贴';
    if (t.cardId && !(p.cards && p.cards[t.cardId]) && !(snap.cards && snap.cards[t.cardId])) return '棋子“' + t.base.name + '”绑定的角色卡已不存在，无法粘贴';
  }
  return '';
};

Clipboard.paste = function () {
  const snap = Clipboard.data, scene = App.scene(), p = App.project();
  if (!snap) { UI.toast('剪贴板里没有可粘贴的对象', 'warn'); return false; }
  const problem = Clipboard.validate(snap);
  if (problem) { UI.toast(problem, 'warn'); return false; }
  const b = snap.bounds, sourceCX = (b.minX + b.maxX) / 2, sourceCY = (b.minY + b.maxY) / 2;
  let dx = 0, dy = 0;
  if (Clipboard.cutPending) {
    // 剪切后的第一次粘贴回到原地图坐标，不改变组内布局。
  } else {
    const v = Render.viewCenter(), step = scene.grid.size / 4, serial = Clipboard.pasteCount + 1;
    dx = v.x + step * serial - sourceCX;
    dy = v.y + step * serial - sourceCY;
  }
  const newRefs = [], tokenCopies = [], shapeCopies = [];
  let z = topZ(scene.tokens, function (t) { return t.base.z; });
  snap.tokens.forEach(function (src) {
    const c = U.clone(src);
    // 复制粘贴不带待结算的首条与队列；剪切后的第一次粘贴是移动同一枚棋子，保留。
    if (!Clipboard.cutPending) Actions.stripPendingDamage(c);
    c.id = U.uid('tk'); c.base.x += dx; c.base.y += dy; c.base.z = ++z;
    tokenCopies.push(c); newRefs.push({ type: 'token', id: c.id });
  });
  z = topZ(scene.shapes, function (s) { return s.z; });
  snap.shapes.forEach(function (src) {
    const c = U.clone(src);
    c.id = U.uid('sh'); c.x += dx; c.y += dy; c.z = ++z;
    shapeCopies.push(c); newRefs.push({ type: 'shape', id: c.id });
  });
  const tx = History.tx('粘贴所选对象');
  // 复制之后原角色卡若已被撤销移除，用快照里的卡条目恢复；同一张卡在一次粘贴里只恢复一次
  const restoredCards = {};
  tokenCopies.forEach(function (c) {
    if (typeof c.cardId !== 'string' || !c.cardId || (p.cards && p.cards[c.cardId]) || restoredCards[c.cardId]) return;
    const card = snap.cards && snap.cards[c.cardId];
    if (card) restoredCards[c.cardId] = U.clone(card);
  });
  Object.keys(restoredCards).forEach(function (cardId) { tx.set(['cards', cardId], restoredCards[cardId]); });
  tokenCopies.forEach(function (c) { tx.insert(['scene:' + scene.id, 'tokens'], scene.tokens.length, c); });
  shapeCopies.forEach(function (c) { tx.insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, c); });
  if (!tx.commit()) return false;
  Clipboard.pasteCount++;
  Clipboard.cutPending = false;
  App.setSelection(newRefs, { source: 'clipboard' });
  // 纯剪切首次粘贴回原位时，若目标已在视口外，只移动镜头，不改变坐标。
  const nb = App.boundsOfItems(newRefs);
  if (nb) {
    const a = Render.toScreen(nb.minX, nb.minY), b2 = Render.toScreen(nb.maxX, nb.maxY);
    if (a.x < 0 || a.y < 0 || b2.x > Render.width || b2.y > Render.height) Render.centerOn((nb.minX + nb.maxX) / 2, (nb.minY + nb.maxY) / 2);
  }
  App.changed();
  UI.toast('已粘贴 ' + objectCountLabel(newRefs.length) + '（可撤销）');
  return true;
};
