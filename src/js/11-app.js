// 应用状态与启动：当前工程、选中对象、摄像机事件、自动保存。
App.state = {
  project: null, index: [], selection: null,
  ui: {
    fogMode: 'reveal', fogBrush: 3, tableExpanded: true,
    pendingShape: { templateId: 'tpl_builtin_square' }, shapeParams: {}, shapeRotation: {}, tokenImageTarget: null,
    pendingTerrain: { texture: 'brick', tint: '#ffffff' }
  }
};
App.pings = [];
App.save = { timer: null, state: 'idle', lastAt: 0, notified: false };

App.project = function () { return App.state.project; };
App.scene = function () {
  const p = App.state.project;
  if (!p) return null;
  return p.scenes.find(function (s) { return s.id === p.activeSceneId; }) || p.scenes[0] || null;
};
App.findToken = function (id) {
  const s = App.scene();
  return s ? s.tokens.find(function (t) { return t.id === id; }) || null : null;
};
App.findShape = function (id) {
  const s = App.scene();
  return s ? s.shapes.find(function (x) { return x.id === id; }) || null : null;
};
// 地图范围 = 宽 × 高 格，每格取网格的格子尺寸；与是否有图片无关（图片只是铺在上面的背景）
App.worldExtent = function (scene) {
  const z = scene.size || Schema.defaultSize();
  return { x: 0, y: 0, w: z.cols * scene.grid.size, h: z.rows * scene.grid.size };
};
App.tokenRadius = function (scene, t) { return Math.max(1, t.base.sizeCells * scene.grid.size / 2); };
// 点是否落在棋子外形内：圆形、方形、切角方形（切角大小与渲染一致）
App.tokenContains = function (scene, t, mx, my) {
  const r = App.tokenRadius(scene, t), dx = Math.abs(mx - t.base.x), dy = Math.abs(my - t.base.y);
  if (t.base.shape === 'square') return dx <= r && dy <= r;
  if (t.base.shape === 'cut') return dx <= r && dy <= r && dx + dy <= r * 1.7;
  return dx * dx + dy * dy <= r * r;
};
// 进入死阈：生命值降到 0 或以下（需要有效的最大生命值）
App.isDowned = function (t) {
  return U.isNum(t.data.hpCurrent) && t.data.hpCurrent <= 0 && U.isNum(t.data.hpMax) && t.data.hpMax > 0;
};
// 死阈：生命值降到负多少时真正死亡。留空时取最大生命值的一半；填了数字就用填的
App.deathThreshold = function (t) {
  if (U.isNum(t.data.deathThreshold)) return t.data.deathThreshold;
  const max = t.data.hpMax;
  return U.isNum(max) && max > 0 ? max / 2 : null;
};
App.isDead = function (t) {
  const th = App.deathThreshold(t);
  return th !== null && U.isNum(t.data.hpCurrent) && t.data.hpCurrent <= -th;
};

// 命中测试：先棋子（上层优先），再形状
App.hitTest = function (mx, my) {
  const scene = App.scene();
  if (!scene) return null;
  if (scene.view.tokens) {
    const tokens = scene.tokens.slice().sort(function (a, b) { return b.base.z - a.base.z; });
    for (const t of tokens) {
      if (!t.base.visible) continue;
      if (App.tokenContains(scene, t, mx, my)) return { type: 'token', id: t.id };
    }
  }
  // 先判形状，再判地形：地形始终在形状之下
  const hitShapes = function (terrain) {
    if (terrain ? scene.view.terrain === false : !scene.view.shapes) return null;
    const shapes = scene.shapes.filter(function (s) { return (s.kind === 'terrain') === terrain; }).sort(function (a, b) { return b.z - a.z; });
    for (const s of shapes) {
      if (!s.visible) continue;
      const geo = Shapes.resolve(App.project(), s);
      if (!geo) continue;
      const g = scene.grid;
      const cx = Math.floor((mx - g.offsetX - s.x) / g.size), cy = Math.floor((my - g.offsetY - s.y) / g.size);
      if (Shapes.has(geo, cx, cy)) return { type: 'shape', id: s.id };
    }
    return null;
  };
  return hitShapes(false) || hitShapes(true);
};

App.select = function (type, id, opts) {
  const cur = App.state.selection;
  const same = (!type && !cur) || (cur && type && cur.type === type && cur.id === id);
  App.state.selection = type ? { type: type, id: id } : null;
  if (opts && opts.source === 'table' && type === 'token') {
    const t = App.findToken(id);
    if (t) {
      const s = Render.toScreen(t.base.x, t.base.y);
      if (s.x < 0 || s.y < 0 || s.x > Render.width || s.y > Render.height) Render.centerOn(t.base.x, t.base.y);
    }
  }
  Render.requestDraw();
  UI.syncSelection(same ? { source: opts && opts.source, right: false } : opts);
};

// 形状工具：当前模板与放置位置
App.pendingShape = function () {
  const ui = App.state.ui, tpl = Shapes.getTemplate(App.project(), ui.pendingShape.templateId);
  if (!tpl) return null;
  const params = tpl.builtIn ? (ui.shapeParams[tpl.id] || tpl.params) : null;
  // 内置形状在形状库里旋转只影响之后的放置；自定义形状的旋转直接改模板，实例从 0 起算
  const rotation = tpl.builtIn ? (ui.shapeRotation[tpl.id] || 0) : 0;
  return { tpl: tpl, params: params, rotation: rotation };
};
App.shapeGhostAt = function (mx, my) {
  const ps = App.pendingShape();
  if (!ps) return null;
  const scene = App.scene(), g = scene.grid;
  const geo = Shapes.resolve(App.project(), { templateId: ps.tpl.id, params: ps.params, rotation: ps.rotation });
  if (!geo) return null;
  const cx = Math.floor((mx - g.offsetX) / g.size) - Math.floor(geo.cols / 2);
  const cy = Math.floor((my - g.offsetY) / g.size) - Math.floor(geo.rows / 2);
  return { templateId: ps.tpl.id, params: ps.params ? U.clone(ps.params) : null, rotation: ps.rotation, x: g.offsetX + cx * g.size, y: g.offsetY + cy * g.size };
};
App.placeTemplate = function (templateId) {
  const tpl = Shapes.getTemplate(App.project(), templateId);
  if (!tpl) return;
  App.state.ui.pendingShape = { templateId: templateId };
  if (Tools.currentId !== 'shape') Tools.set('shape');
  else { UI.renderToolOptions(true); UI.updateStatus(); }
  Render.requestDraw();
};
// 地形工具：当前选中的纹理（texture 为空表示纯色块）
App.pendingTerrain = function () {
  const pt = App.state.ui.pendingTerrain;
  return { texture: pt.texture || null, tint: pt.tint || '#ffffff', def: Textures.get(pt.texture) };
};

App.refresh = function (flags) {
  flags = flags || {};
  Render.requestDraw();
  UI.renderToolbar();
  if (flags.left !== false) UI.renderLeft();
  if (flags.right !== false) UI.renderRight();
  if (flags.table !== false) UI.renderTable();
  UI.updateStatus();
};
// 数据已修改：刷新界面并安排自动保存
App.changed = function (flags) {
  App.markDirty();
  App.refresh(flags);
};

// ---------- 自动保存 ----------
App.markDirty = function () {
  App.save.state = 'saving';
  UI.updateSaveStatus();
  clearTimeout(App.save.timer);
  App.save.timer = setTimeout(function () { App.flushSave(); }, 600);
};
App.flushSave = async function () {
  clearTimeout(App.save.timer);
  App.save.timer = null;
  const p = App.project();
  if (!p) return;
  App.pruneAssets();
  p.updatedAt = new Date().toISOString();
  try {
    await Store.saveProject(p);
    await App.updateIndex(p);
    App.save.state = 'saved';
    App.save.lastAt = Date.now();
    App.save.notified = false;
  } catch (err) {
    console.error('[save] 失败：', err);
    App.save.state = 'failed';
    if (!App.save.notified) {
      App.save.notified = true;
      UI.toast('保存失败：浏览器本地存储空间不足或不可用。请尽快使用“导出工程”备份。', 'error', 9000);
    }
  }
  UI.updateSaveStatus();
};
App.updateIndex = async function (p) {
  const entry = { id: p.id, name: p.name, updatedAt: p.updatedAt || new Date().toISOString(), sceneCount: p.scenes.length };
  const list = App.state.index.filter(function (e) { return e.id !== p.id; });
  list.push(entry);
  list.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  App.state.index = list;
  await Store.setMeta('index', list);
  await Store.setMeta('lastProjectId', p.id);
};
// 清理不再被引用（且不在历史记录中）的地图图片；棋子图片作为素材库保留
function collectAssetIds(v, out, depth) {
  if (!v || typeof v !== 'object' || depth > 14) return;
  if (Array.isArray(v)) { v.forEach(function (x) { collectAssetIds(x, out, depth + 1); }); return; }
  Object.keys(v).forEach(function (k) {
    if (k === 'assetId' && typeof v[k] === 'string') out.add(v[k]);
    else collectAssetIds(v[k], out, depth + 1);
  });
}
App.pruneAssets = function () {
  const p = App.project();
  if (!p) return;
  const used = new Set();
  collectAssetIds(p.scenes, used, 0);
  History.undoStack.concat(History.redoStack).forEach(function (e) {
    e.patches.forEach(function (patch) {
      collectAssetIds(patch.item, used, 0);
      collectAssetIds(patch.before, used, 0);
      collectAssetIds(patch.after, used, 0);
    });
  });
  Object.keys(p.assets).forEach(function (id) {
    if (p.assets[id].kind === 'map' && !used.has(id)) delete p.assets[id];
  });
};

// ---------- 打开 / 切换 ----------
App.loadProjectById = async function (id) {
  const data = await Store.loadProject(id);
  if (!data) return null;
  const project = Schema.deserialize(data);
  const errs = Schema.validate(project);
  if (errs.length) throw new Error(errs[0]);
  return Schema.normalize(project);
};
App.openProject = async function (project, opts) {
  opts = opts || {};
  if (App.state.project && !opts.skipSave) { try { await App.flushSave(); } catch (err) { console.warn(err); } }
  App.state.project = project;
  History.clear();
  App.state.selection = null;
  App.pings.length = 0;
  Render.clearImages();
  Render.invalidateFog();
  App.ensureValid();
  if (Tools.currentId !== 'select') Tools.set('select');
  if (!opts.skipSave) {
    try {
      await Store.saveProject(project);
      App.save.state = 'saved';
      App.save.lastAt = Date.now();
      App.save.notified = false;
    } catch (err) {
      console.error(err);
      App.save.state = 'failed';
      UI.toast('工程保存失败：浏览器本地存储空间不足或不可用。可使用“导出工程”备份。', 'error', 9000);
    }
  } else {
    App.save.state = 'saved';
    App.save.lastAt = Date.now();
  }
  try { await App.updateIndex(project); } catch (err) { console.warn(err); }
  UI.updateSaveStatus();
  App.refresh();
  Render.fit();
};
App.switchScene = function (id) {
  const p = App.project();
  if (!p || !p.scenes.some(function (s) { return s.id === id; })) return;
  if (p.activeSceneId !== id) { p.activeSceneId = id; App.markDirty(); }
  App.state.selection = null;
  App.pings.length = 0;
  Render.invalidateFog();
  App.refresh();
  Render.fit();
};
// 撤销、删除等操作之后，修正当前场景和选中对象
App.ensureValid = function () {
  const p = App.project();
  if (!p) return;
  if (!p.scenes.length) {
    const s = Schema.newScene('场景 1');
    p.scenes.push(s);
    p.activeSceneId = s.id;
  }
  if (!p.scenes.some(function (s) { return s.id === p.activeSceneId; })) p.activeSceneId = p.scenes[p.scenes.length - 1].id;
  const sel = App.state.selection;
  if (sel) {
    const s = App.scene();
    const exists = sel.type === 'token' ? s.tokens.some(function (t) { return t.id === sel.id; }) : s.shapes.some(function (x) { return x.id === sel.id; });
    if (!exists) App.state.selection = null;
  }
};

App.undo = function () {
  const e = History.undo(App.project());
  if (!e) return;
  Shapes.invalidateAll();
  Render.invalidateFog();
  App.ensureValid();
  App.changed();
  UI.toast('已撤销：' + e.label);
};
App.redo = function () {
  const e = History.redo(App.project());
  if (!e) return;
  Shapes.invalidateAll();
  Render.invalidateFog();
  App.ensureValid();
  App.changed();
  UI.toast('已重做：' + e.label);
};

App.commitMove = function (type, id, before) {
  const scene = App.scene();
  if (type === 'token') {
    const t = App.findToken(id);
    if (!t || (t.base.x === before.base.x && t.base.y === before.base.y)) return;
    History.tx('移动棋子').replace(['scene:' + scene.id, 'token:' + id], before, t).commit();
  } else {
    const s = App.findShape(id);
    if (!s || (s.x === before.x && s.y === before.y)) return;
    History.tx('移动形状').replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
  }
  App.changed();
};

// 读取本地图片为素材；失败时抛错，不修改工程
App.readImageFile = function (file, kind) {
  return new Promise(function (resolve, reject) {
    if (!file) return reject(new Error('没有选择文件'));
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('仅支持 PNG、JPG、WebP 图片'));
    if (file.size > 80 * 1024 * 1024) return reject(new Error('图片文件过大（超过 80 MB）'));
    const reader = new FileReader();
    reader.onerror = function () { reject(new Error('读取文件失败')); };
    reader.onload = function () {
      const img = new Image();
      img.onload = function () {
        if (!img.naturalWidth || !img.naturalHeight) return reject(new Error('图片尺寸无效'));
        resolve({ id: U.uid('as'), name: file.name.replace(/\.[^.]+$/, '') || '图片', mime: file.type, w: img.naturalWidth, h: img.naturalHeight, dataUrl: reader.result, kind: kind });
      };
      img.onerror = function () { reject(new Error('无法解码该图片')); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
};

App.addPing = function (mx, my) {
  const scene = App.scene();
  if (!scene) return;
  App.pings.push({ x: mx, y: my, t0: performance.now(), r: scene.grid.size * 0.9 });
  Render.startAnim();
};

// ---------- 画布事件 ----------
function pointerPos(ev, canvas) {
  const r = canvas.getBoundingClientRect();
  const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
  const m = Render.toMap(sx, sy);
  return { sx: sx, sy: sy, mx: m.x, my: m.y, ev: ev };
}
function bindCanvas(canvas) {
  let midPan = null;
  canvas.addEventListener('pointerdown', function (ev) {
    UI.hideMenu();
    const p = pointerPos(ev, canvas);
    if (ev.button === 1) {   // 鼠标中键临时平移
      midPan = { sx: p.sx, sy: p.sy, tx: Render.cam.tx, ty: Render.cam.ty };
      canvas.setPointerCapture(ev.pointerId);
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    const tool = Tools.current();
    if (!tool) return;
    canvas.setPointerCapture(ev.pointerId);
    if (tool.down) tool.down(p, ev);
    Render.requestDraw();
    UI.updateStatus(p);
  });
  canvas.addEventListener('pointermove', function (ev) {
    const p = pointerPos(ev, canvas);
    if (midPan) {
      Render.cam.tx = midPan.tx + (p.sx - midPan.sx);
      Render.cam.ty = midPan.ty + (p.sy - midPan.sy);
      Render.requestDraw();
      return;
    }
    const tool = Tools.current();
    if (tool && tool.move) tool.move(p, ev);
    UI.updateStatus(p);
  });
  const finish = function (ev, cancelled) {
    const p = pointerPos(ev, canvas);
    if (midPan) { midPan = null; return; }
    if (!cancelled && ev.button !== 0) return;
    const tool = Tools.current();
    if (!tool) return;
    if (cancelled) { if (tool.cancel) tool.cancel(p, ev); }
    else if (tool.up) tool.up(p, ev);
    Render.requestDraw();
    UI.updateStatus(p);
  };
  canvas.addEventListener('pointerup', function (ev) { finish(ev, false); });
  canvas.addEventListener('pointercancel', function (ev) { finish(ev, true); });
  canvas.addEventListener('pointerleave', function (ev) {
    const tool = Tools.current();
    if (tool && tool.leave) tool.leave(pointerPos(ev, canvas), ev);
  });
  canvas.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    const p = pointerPos(ev, canvas);
    const dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
    Render.zoomAt(p.sx, p.sy, Math.exp(-dy * 0.0015));
    UI.updateStatus(p);
  }, { passive: false });
  canvas.addEventListener('contextmenu', function (ev) {
    ev.preventDefault();
    const p = pointerPos(ev, canvas);
    const hit = App.hitTest(p.mx, p.my);
    if (hit) App.select(hit.type, hit.id, { source: 'canvas' });
    const items = UI.buildMenu(hit);
    if (items.length) UI.showMenu(ev.clientX, ev.clientY, items);
  });
}

// ---------- 启动 ----------
App.init = async function () {
  UI.init();
  Keys.init();
  const canvas = document.getElementById('map-canvas');
  Render.init(canvas);
  bindCanvas(canvas);
  window.addEventListener('resize', function () { Render.resize(); });
  if (window.ResizeObserver) new ResizeObserver(function () { Render.resize(); }).observe(document.getElementById('canvas-wrap'));

  await Store.init();
  if (Store.mode !== 'idb') UI.toast('当前浏览器无法使用 IndexedDB，已降级为本地存储（容量有限）。请及时导出工程备份。', 'warn', 9000);
  App.state.index = await Store.getMeta('index', []);
  if (!Array.isArray(App.state.index)) App.state.index = [];
  const lastId = await Store.getMeta('lastProjectId', null);

  let project = null;
  const tryLoad = async function (id) {
    try { return await App.loadProjectById(id); }
    catch (err) {
      console.error('[restore] 失败：', err);
      UI.toast('工程“' + id + '”无法恢复：' + err.message + '。已打开其他工程，原数据未删除。', 'error', 10000);
      return null;
    }
  };
  if (lastId) project = await tryLoad(lastId);
  if (!project && App.state.index.length) {
    for (const e of App.state.index) { project = await tryLoad(e.id); if (project) break; }
  }
  if (!project) project = Schema.newProject('未命名工程');
  await App.openProject(project);

  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') App.flushSave(); });
  window.addEventListener('pagehide', function () { App.flushSave(); });
};
