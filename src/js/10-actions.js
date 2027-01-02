// 命令层：所有会修改工程数据的操作都从这里经过，并统一写入编辑历史。
const Actions = App.actions = {};

function maxZ(list, getZ) {
  let m = 0;
  list.forEach(function (x) { const z = getZ(x); if (z > m) m = z; });
  return m;
}

// 地图对象“创建副本”的编号名称：同一场景的棋子、形状、地形按基础名称共用编号，
// 选最小的空闲正整数。只按名称末尾的副本标记归族，不写隐藏字段，也不改已有名称。
function copyNameBase(name) {
  let base = String(name == null ? '' : name).trimEnd();
  for (;;) {
    const m = base.match(/^(.*) 副本(?:\d+)?$/);
    if (!m) return base;
    base = m[1].trimEnd();
  }
}
function sceneCopyNames(scene) {
  const used = new Set();
  scene.tokens.forEach(function (t) { used.add(String(t.base.name == null ? '' : t.base.name)); });
  scene.shapes.forEach(function (s) { used.add(String(s.name == null ? '' : s.name)); });
  return used;
}
function nextCopyName(sourceName, used) {
  const base = copyNameBase(sourceName);
  let n = 1;
  while (used.has(base + ' 副本' + n)) n++;
  const name = base + ' 副本' + n;
  used.add(name);
  return name;
}

// ---------- 工程 ----------
Actions.renameProject = function (name) {
  const p = App.project();
  name = String(name || '').trim();
  if (!p || !name || p.name === name) { UI.renderLeft(); return; }
  p.name = name;
  App.changed();
};
Actions.newProject = async function () {
  const p = Schema.newProject('未命名工程 ' + (App.state.index.length + 1));
  const opened = await App.openProject(p);
  if (!opened) return;
  UI.toast('已新建工程', 'ok');
};
let switchSeq = 0;   // 连续快速切换时只让最后一次请求真正打开工程
Actions.switchProject = async function (id) {
  const cur = App.project();
  if (cur && cur.id === id) return;
  const seq = ++switchSeq;
  let proj = null;
  try { proj = await App.loadProjectById(id); } catch (err) { UI.toast('无法打开该工程：' + err.message, 'error'); UI.renderLeft(); return; }
  if (!proj) { UI.toast('该工程的数据不存在或已损坏', 'error'); UI.renderLeft(); return; }
  if (seq !== switchSeq) return;   // 之后又有新的切换请求：这一次不再打开
  // 目标工程刚从存储读出，不需要再写回去；但当前工程要先落盘（保存失败且有未落盘修改时会确认）
  const opened = await App.openProject(proj, { saveLoaded: false });
  if (!opened) UI.renderLeft();   // 用户取消：把左侧“当前工程”下拉框恢复为当前工程
};
Actions.deleteProject = async function () {
  const p = App.project();
  if (!p) return;
  const ok = await UI.confirm('确定删除工程“' + p.name + '”吗？\n删除后无法恢复，建议先使用“导出工程”备份。', { title: '删除工程', okLabel: '删除工程', danger: true });
  if (!ok) return;
  try { await Store.deleteProject(p.id); } catch (err) { UI.toast('删除失败：' + err.message, 'error'); return; }
  clearTimeout(App.save.timer);   // 已删除的工程不再自动保存（否则待触发的定时器会把它重新写回存储）
  App.save.timer = null;
  // 多标签页：先读回存储里的索引再删掉这一条，别的标签页新建的工程不会被一起写掉
  const storedIndex = await Store.getMeta('index', null);
  const baseIndex = Array.isArray(storedIndex) ? storedIndex : App.state.index;
  App.state.index = baseIndex.filter(function (e) { return e && e.id !== p.id; });
  try { await Store.setMeta('index', App.state.index); } catch (err) { console.warn(err); }
  let next = null;
  if (App.state.index.length) {
    try { next = await App.loadProjectById(App.state.index[0].id); } catch (err) { next = null; }
  }
  App.state.project = null;   // 避免把已删除的工程再次写回存储
  await App.openProject(next || Schema.newProject('未命名工程'));
  UI.toast('工程已删除', 'ok');
};
Actions.exportProject = function () {
  const p = App.project();
  if (!p) return;
  const data = { format: Schema.FORMAT, version: Schema.VERSION, exportedAt: new Date().toISOString(), project: Schema.serialize(p) };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = U.safeFileName(p.name) + '-' + U.fileStamp() + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  UI.toast('已导出工程文件', 'ok');
};
// 导入始终作为“新工程”加入列表，任何情况下都不会覆盖或清空当前工程。
Actions.importProject = async function (file) {
  let project = null, report = null;
  // 读文件 → 解析 → 格式 / 版本检查 → 迁移 → 校验 → 解码 → 归一化 → 重复工程 ID 改名：整段统一兜底，
  // 任何一步抛出异常都给出“导入失败”提示，当前工程不受影响。
  try {
    let text;
    try { text = await file.text(); } catch (err) { UI.toast('导入失败：无法读取文件。当前工程未受影响。', 'error'); return; }
    let data;
    try { data = JSON.parse(text); } catch (err) { UI.toast('导入失败：文件不是有效的 JSON 格式。当前工程未受影响。', 'error'); return; }
    if (!data || data.format !== Schema.FORMAT) { UI.toast('导入失败：这不是本应用导出的工程文件。当前工程未受影响。', 'error'); return; }
    if (!U.isNum(data.version) || data.version < 1) { UI.toast('导入失败：文件缺少有效的数据版本号。当前工程未受影响。', 'error'); return; }
    if (data.version > Schema.VERSION) { UI.toast('导入失败：文件的数据版本为 ' + data.version + '，高于当前应用支持的版本 ' + Schema.VERSION + '。当前工程未受影响。', 'error'); return; }
    project = data.project;
    try { project = Schema.migrate(project); } catch (err) { UI.toast('导入失败：' + err.message + '。当前工程未受影响。', 'error'); return; }
    const errs = Schema.validate(project);
    if (errs.length) {
      UI.modal({
        title: '导入失败：工程数据异常',
        content: h('div', null,
          h('div', {class:'confirm-text'}, '文件中的数据不符合工程格式，未导入。当前工程未受影响。'),
          h('ul', {class:'error-list'}, errs.slice(0, 8).map(function (m) { return h('li', null, m); })),
          errs.length > 8 ? h('div', {class:'muted small-text'}, '……另有 ' + (errs.length - 8) + ' 处问题') : null),
        actions: [{ label: '知道了', kind: 'primary' }]
      });
      return;
    }
    // 校验通过后再还原迷雾位图；文件中的迷雾数据损坏时明确提示，不影响当前工程
    try { project = Schema.deserialize(project); }
    catch (err) { UI.toast('导入失败：文件中的迷雾数据已损坏。当前工程未受影响。', 'error'); return; }
    report = { renamedIds: 0, droppedBindings: 0, droppedShapeImages: 0 };
    Schema.normalize(project, report);
    if (App.state.index.some(function (e) { return e.id === project.id; })) {
      project.id = U.uid('proj');
      project.name = project.name + '（导入）';
    }
  } catch (err) {
    console.error('[import] 失败：', err);
    UI.toast('导入失败：' + (err && err.message ? err.message : '文件内容异常') + '。当前工程未受影响。', 'error');
    return;
  }
  const opened = await App.openProject(project);
  if (!opened) { UI.toast('已取消导入', 'info'); return; }
  let msg = '已导入工程“' + project.name + '”';
  if (report.renamedIds) msg += '（已自动修正 ' + report.renamedIds + ' 个重复 ID）';
  if (report.droppedBindings) msg += '（已忽略 ' + report.droppedBindings + ' 条无效视觉绑定）';
  if (report.droppedShapeImages) msg += '（已忽略 ' + report.droppedShapeImages + ' 个失效的形状背景图引用）';
  UI.toast(msg, 'ok');
};

// ---------- 场景 ----------
Actions.addScene = function () {
  const p = App.project();
  const names = new Set(p.scenes.map(function (s) { return s.name; }));
  let n = 1;
  while (names.has('场景 ' + n)) n++;
  const scene = Schema.newScene('场景 ' + n);
  History.tx('新建场景').insert(['scenes'], p.scenes.length, scene).commit();
  App.switchScene(scene.id);
};
Actions.renameScene = function (id, name) {
  const s = App.project().scenes.find(function (x) { return x.id === id; });
  name = String(name || '').trim();
  if (!s || !name || s.name === name) { UI.renderRight(); return; }
  History.tx('重命名场景').set(['scene:' + id, 'name'], name).commit();
  App.changed();
};
Actions.duplicateScene = function (id) {
  const p = App.project(), i = p.scenes.findIndex(function (x) { return x.id === id; });
  if (i < 0) return;
  const copy = U.clone(p.scenes[i]);
  copy.id = U.uid('sc');
  copy.name = p.scenes[i].name + ' 副本';
  // 副本中的棋子与形状使用新的独立 ID
  copy.tokens.forEach(function (t) { t.id = U.uid('tk'); stripPendingDamage(t); });
  copy.shapes.forEach(function (s) { s.id = U.uid('sh'); });
  copy.combat = Schema.newCombat();   // 副本是一场新的战斗：轮次、回合进度和行动标记不带过去
  History.tx('复制场景').insert(['scenes'], i + 1, copy).commit();
  App.switchScene(copy.id);
};
Actions.deleteScene = async function (id) {
  const p = App.project(), i = p.scenes.findIndex(function (x) { return x.id === id; });
  if (i < 0) return;
  if (p.scenes.length <= 1) { UI.toast('至少需要保留一个场景', 'warn'); return; }
  const ok = await UI.confirm('确定删除场景“' + p.scenes[i].name + '”吗？\n其中的棋子、形状和迷雾会一并删除，删除后可用“撤销”恢复。', { title: '删除场景', okLabel: '删除场景', danger: true });
  if (!ok) return;
  History.tx('删除场景').remove(['scenes'], i).commit();
  App.ensureValid();
  Render.invalidateFog();
  App.changed();
  Render.fit();
};
Actions.setSceneProp = function (key, value, label, flags) {
  const scene = App.scene();
  if (!scene || U.deepEqual(scene[key], value)) return;
  History.tx(label || '修改场景', 'scene:' + scene.id + ':' + key).set(['scene:' + scene.id, key], value).commit();
  App.changed(flags);
};
// 图层显示开关属于视图设置，不进入编辑历史
Actions.setView = function (key, value) {
  const scene = App.scene();
  if (!scene) return;
  scene.view[key] = !!value;
  App.changed();
};
// ---------- 地图 ----------
function resizeFogTx(tx, scene) {
  const f = scene.fog, d = Fog.dims(scene);
  if (d.cols === f.cols && d.rows === f.rows) return false;
  const cells = Fog.resized(f, d.cols, d.rows);
  tx.set(['scene:' + scene.id, 'fog', 'cols'], d.cols);
  tx.set(['scene:' + scene.id, 'fog', 'rows'], d.rows);
  tx.set(['scene:' + scene.id, 'fog', 'cells'], cells);
  return true;
}
// 地图尺寸跟随图片时，按图片像素尺寸折算成格数
function fitMapSizeTx(tx, scene, w, h, gridSize) {
  const fit = Schema.sizeForImage(w, h, gridSize);
  if (fit.cols !== scene.size.cols) tx.set(['scene:' + scene.id, 'size', 'cols'], fit.cols);
  if (fit.rows !== scene.size.rows) tx.set(['scene:' + scene.id, 'size', 'rows'], fit.rows);
}
Actions.setMap = async function (file) {
  const scene0 = App.scene();
  if (!scene0) return;
  let asset;
  try { asset = await App.readImageFile(file, 'map'); }
  catch (err) { UI.toast('地图导入失败：' + err.message + '。场景未做任何修改。', 'error'); return; }
  const scene = App.project().scenes.find(function (s) { return s.id === scene0.id; });
  if (!scene) return;
  // 替换地图时保留已有对象和网格设置
  const tx = History.tx(scene.map ? '替换地图' : '导入地图');
  tx.set(['assets', asset.id], asset);
  tx.set(['scene:' + scene.id, 'map'], { assetId: asset.id, x: 0, y: 0, w: asset.w, h: asset.h });
  if (scene.size.auto) fitMapSizeTx(tx, scene, asset.w, asset.h, scene.grid.size);   // 手动指定过尺寸时不改
  resizeFogTx(tx, scene);
  tx.commit();
  Render.invalidateFog();
  App.changed();
  Render.fit();
};
Actions.removeMap = function () {
  const scene = App.scene();
  if (!scene || !scene.map) return;
  const tx = History.tx('移除地图');
  tx.set(['scene:' + scene.id, 'map'], undefined);
  resizeFogTx(tx, scene);
  tx.commit();
  Render.invalidateFog();
  App.changed();
  Render.fit();
};
// 手动指定地图尺寸（单位：格）。指定后不再跟随图片大小变化
Actions.setMapSize = function (cols, rows) {
  const scene = App.scene();
  if (!scene) return;
  const c = U.int(cols, Schema.MAP_MIN, Schema.MAP_MAX, scene.size.cols);
  const r = U.int(rows, Schema.MAP_MIN, Schema.MAP_MAX, scene.size.rows);
  if (!scene.size.auto && c === scene.size.cols && r === scene.size.rows) return;
  const tx = History.tx('修改地图尺寸', 'mapsize:' + scene.id);
  tx.set(['scene:' + scene.id, 'size', 'cols'], c);
  tx.set(['scene:' + scene.id, 'size', 'rows'], r);
  tx.set(['scene:' + scene.id, 'size', 'auto'], false);
  if (resizeFogTx(tx, scene)) Render.invalidateFog();
  tx.commit();
  App.changed();
};
// 恢复为跟随图片大小
Actions.fitMapSize = function () {
  const scene = App.scene();
  if (!scene || !scene.map) return;
  const tx = History.tx('地图尺寸跟随图片', 'mapsize:' + scene.id);
  fitMapSizeTx(tx, scene, scene.map.w, scene.map.h, scene.grid.size);
  tx.set(['scene:' + scene.id, 'size', 'auto'], true);
  if (resizeFogTx(tx, scene)) Render.invalidateFog();
  tx.commit();
  App.changed();
};

// ---------- 网格 ----------
Actions.updateGrid = function (patch, flags) {
  const scene = App.scene();
  if (!scene) return;
  const next = Grid.normalize(Object.assign({}, scene.grid, patch));
  const tx = History.tx('修改网格设置', 'grid:' + scene.id);
  // 开启吸附的对象跟随新网格重新对齐
  const moves = [];
  scene.tokens.forEach(function (t) {
    if (t.base.snap === 'off') return;
    const q = Grid.snapPoint(next, t.base.x, t.base.y, t.base.snap, t.base.sizeCells * next.size / 2);
    if (q.x !== t.base.x || q.y !== t.base.y) moves.push({ path: ['scene:' + scene.id, 'token:' + t.id, 'base'], q: q });
  });
  scene.shapes.forEach(function (s) {
    if (s.kind === 'line') {
      // 线条：两个端点各自按新网格重新对齐
      if (s.snap === 'off') return;
      const a = Grid.snapPoint(next, s.x, s.y, s.snap), b = Grid.snapPoint(next, s.x + (s.dx || 0), s.y + (s.dy || 0), s.snap);
      const q = { x: a.x, y: a.y, dx: b.x - a.x, dy: b.y - a.y };
      if (q.x !== s.x || q.y !== s.y || q.dx !== (s.dx || 0) || q.dy !== (s.dy || 0)) moves.push({ path: ['scene:' + scene.id, 'shape:' + s.id], q: q });
      return;
    }
    if (s.kind === 'area' && Shapes.isFreeAngle(s)) {
      // 任意旋转的形状：保持外接框中心不动（只改偏移时留在原地，改尺寸时中心不动），不参与左上角重新对齐
      const f = Shapes.frame(App.project(), scene, s);
      if (!f) return;
      const q = { x: f.cx - next.offsetX - (f.cx - f.ox) / f.g * next.size, y: f.cy - next.offsetY - (f.cy - f.oy) / f.g * next.size };
      if (q.x !== s.x || q.y !== s.y) moves.push({ path: ['scene:' + scene.id, 'shape:' + s.id], q: q });
      return;
    }
    if (s.snap === 'off') return;
    const q = Grid.snapPoint(next, s.x, s.y, s.snap);
    if (q.x !== s.x || q.y !== s.y) moves.push({ path: ['scene:' + scene.id, 'shape:' + s.id], q: q });
  });
  Object.keys(patch).forEach(function (k) { if (next[k] !== scene.grid[k]) tx.set(['scene:' + scene.id, 'grid', k], next[k]); });
  moves.forEach(function (m) {
    tx.set(m.path.concat(['x']), m.q.x);
    tx.set(m.path.concat(['y']), m.q.y);
    if (m.q.dx !== undefined) {
      tx.set(m.path.concat(['dx']), m.q.dx);
      tx.set(m.path.concat(['dy']), m.q.dy);
    }
  });
  // 地图范围跟着格子尺寸变化；跟随图片时按新格子尺寸重新折算格数，迷雾随之调整
  if (scene.size.auto && scene.map) fitMapSizeTx(tx, scene, scene.map.w, scene.map.h, next.size);
  if (resizeFogTx(tx, scene)) Render.invalidateFog();
  tx.commit();
  App.changed(flags);
};

function shapeWord(s) { return s && s.kind === 'terrain' ? '地形' : s && s.kind === 'line' ? '线条' : '形状'; }

// 吸附与任意旋转的联动：转成任意旋转的那一刻吸附改成“不吸附”，并记住原值（只在本次页面会话内有效，
// 不写入工程）；转回整直角时恢复。角度、位置与吸附必须在同一个历史事务里一起写入。
function syncSnapWithAngle(id, before, s) {
  const memo = App.state.ui.snapMemo;
  const wasFree = Shapes.isFreeAngle(before), isFree = Shapes.isFreeAngle(s);
  if (wasFree === isFree) { if (isFree) s.snap = 'off'; return; }
  if (isFree) {
    if (before.snap !== 'off') memo[id] = before.snap;
    s.snap = 'off';
  } else {
    if (memo[id]) s.snap = memo[id];
    delete memo[id];
  }
}

// ---------- 形状对象 ----------
Actions.addShape = function (templateId, params, x, y, rotation) {
  const scene = App.scene();
  const tpl = scene && Shapes.getTemplate(App.project(), templateId);
  if (!tpl) return null;
  const shape = Schema.newShape(tpl, x, y, params, rotation);
  shape.z = maxZ(scene.shapes, function (s) { return s.z; }) + 1;
  History.tx('放置形状').insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, shape).commit();
  App.select('shape', shape.id);
  App.changed();
  return shape;
};
// 顺时针旋转 90°：绕外接框中心旋转，再按吸附设置重新对齐左上角（方形、圆形的位置不变）
// 已经任意旋转的形状只加 90°：外接框中心不动，不重新对齐。
Actions.rotateShape = function (id) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || s.kind === 'line') return;   // 线条的“旋转 90°”留到二期
  if (s.kind === 'area' && Shapes.isFreeAngle(s)) {
    const before = U.clone(s), patch = Shapes.anglePatch(App.project(), scene, s, Shapes.totalAngle(s) + 90);
    if (!patch) return;
    s.rotation = patch.rotation; s.angle = patch.angle; s.x = patch.x; s.y = patch.y;
    History.tx('旋转形状').replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
    App.changed();
    UI.renderToolOptions(true);
    return;
  }
  const geo = Shapes.resolve(App.project(), s);
  if (!geo) return;
  const g = scene.grid.size;
  const q = Grid.snapPoint(scene.grid, s.x + (geo.cols - geo.rows) / 2 * g, s.y + (geo.rows - geo.cols) / 2 * g, s.snap);
  const tx = History.tx('旋转' + shapeWord(s));
  tx.set(['scene:' + scene.id, 'shape:' + id, 'rotation'], Shapes.normRotation(s.rotation + 1));
  tx.set(['scene:' + scene.id, 'shape:' + id, 'x'], q.x);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'y'], q.y);
  tx.commit();
  App.changed();
  UI.renderToolOptions(true);
};
// 旋转把手松手：角度、位置和吸附在同一事务里写入（撤销 / 重做一起恢复）；Esc 取消时由工具恢复原状。
Actions.commitShapeRotate = function (id, before) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || !before || s.kind !== 'area') return false;
  syncSnapWithAngle(id, before, s);
  const ok = History.tx('旋转形状').replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
  if (ok) App.changed();
  return ok;
};
// 把形状的总角度设为 total（0–360 的整数度；360 等同 0）：外接框中心不动，吸附按联动规则处理。
Actions.setShapeAngle = function (id, total) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || s.kind !== 'area' || !Number.isInteger(total) || total < 0 || total > 360) return false;
  const patch = Shapes.anglePatch(App.project(), scene, s, total);
  if (!patch) return false;
  const before = U.clone(s);
  s.rotation = patch.rotation; s.angle = patch.angle; s.x = patch.x; s.y = patch.y;
  syncSnapWithAngle(id, before, s);
  const ok = History.tx('旋转形状', 'shape:' + id).replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
  if (ok) App.changed();
  return ok;
};
// 取消任意旋转：回到离当前总角度最近的整 90°
Actions.clearShapeAngle = function (id) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || s.kind !== 'area' || !Shapes.isFreeAngle(s)) return false;
  return Actions.setShapeAngle(id, Math.round(Shapes.totalAngle(s) / 90) * 90 % 360);
};
Actions.updateShape = function (id, patch, label, flags) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s) return;
  const tx = History.tx(label || '修改形状', 'shape:' + id);
  Object.keys(patch).forEach(function (k) {
    if (k === 'style') {
      Object.keys(patch.style).forEach(function (sk) {
        if (s.style[sk] !== patch.style[sk]) tx.set(['scene:' + scene.id, 'shape:' + id, 'style', sk], patch.style[sk]);
      });
    } else if (!U.deepEqual(s[k], patch[k])) tx.set(['scene:' + scene.id, 'shape:' + id, k], patch[k]);
  });
  tx.commit();
  App.changed(flags);
};

// ---------- 形状背景图 ----------
// 图片存进工程素材表（kind: 'shape'），形状样式只存引用：创建副本、复制粘贴、复制场景共用同一张图。
// 移除或更换时，如果工程里没有别的形状还在用旧图，就在同一条历史里把旧素材一并删掉（撤销时一起恢复）。
function shapeImageUsedBy(p, assetId, exceptId) {
  return p.scenes.some(function (sc) {
    return sc.shapes.some(function (x) { return x.id !== exceptId && x.style && x.style.assetId === assetId; });
  });
}
function findAreaShape(shapeId) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === shapeId; });
  return s && s.kind === 'area' ? { scene: scene, shape: s } : null;
}
// 导入或更换背景图（可撤销）。读取失败或形状已不存在时不修改工程。
Actions.setShapeImage = async function (shapeId, file) {
  const found = findAreaShape(shapeId);
  if (!found) { UI.toast('目标形状已不存在', 'warn'); return { ok: false, reason: 'not-found' }; }
  let asset;
  try { asset = await App.readImageFile(file, 'shape'); }
  catch (err) { UI.toast('图片导入失败：' + err.message, 'error'); return { ok: false, reason: 'import-failed' }; }
  // 读文件是异步的：回来时形状可能已被删除，或工程已经切换
  const p = App.project(), scene = p && p.scenes.find(function (s) { return s.id === found.scene.id; });
  const s = scene && scene.shapes.find(function (x) { return x.id === shapeId; });
  if (!s || s.kind !== 'area') { UI.toast('目标形状已不存在', 'warn'); return { ok: false, reason: 'not-found' }; }
  const before = s.style.assetId || null;
  const tx = History.tx(before ? '更换形状背景图' : '导入形状背景图');
  tx.set(['assets', asset.id], asset);
  tx.set(['scene:' + scene.id, 'shape:' + s.id, 'style', 'assetId'], asset.id);
  if (before && !shapeImageUsedBy(p, before, s.id)) tx.set(['assets', before], undefined);
  tx.commit();
  App.changed();
  UI.toast((before ? '已更换' : '已设置') + '“' + s.name + '”的背景图（可撤销）', 'ok');
  return { ok: true, assetId: asset.id, name: s.name };
};
// 移除背景图（可撤销）：恢复为纯色填充；没有别的形状在用时一并删除素材。
Actions.removeShapeImage = function (shapeId) {
  const found = findAreaShape(shapeId);
  if (!found) return { ok: false, reason: 'not-found' };
  const p = App.project(), s = found.shape, before = s.style.assetId || null;
  if (!before) return { ok: false, reason: 'no-image' };
  const shared = shapeImageUsedBy(p, before, s.id);
  const tx = History.tx('移除形状背景图');
  tx.set(['scene:' + found.scene.id, 'shape:' + s.id, 'style', 'assetId'], null);
  if (!shared) tx.set(['assets', before], undefined);
  tx.commit();
  App.changed();
  UI.toast('已移除“' + s.name + '”的背景图（可撤销）');
  return { ok: true, name: s.name, removedAsset: !shared };
};
// 铺满方式：contain（等比居中）/ stretch（拉伸铺满）/ cover（等比裁剪铺满）。没有背景图时不改任何东西。
Actions.setShapeImageFit = function (shapeId, fit) {
  if (!Schema.isShapeImageFit(fit)) return { ok: false, reason: 'invalid-fit' };
  const found = findAreaShape(shapeId);
  if (!found) return { ok: false, reason: 'not-found' };
  if (!found.shape.style.assetId) return { ok: false, reason: 'no-image' };
  Actions.updateShape(shapeId, { style: { imageFit: fit } }, '修改背景图铺满方式', { left: false });
  return { ok: true, fit: fit };
};
Actions.duplicateShape = function (id) {
  const scene = App.scene(), i = scene.shapes.findIndex(function (x) { return x.id === id; });
  if (i < 0) return;
  const copy = U.clone(scene.shapes[i]), g = scene.grid;
  const usedNames = sceneCopyNames(scene);
  copy.id = U.uid('sh');
  copy.name = nextCopyName(copy.name, usedNames);
  if (copy.snap !== 'off') { copy.x += g.size; copy.y += g.size; } else { copy.x += g.size / 4; copy.y += g.size / 4; }
  copy.z = maxZ(scene.shapes, function (s) { return s.z; }) + 1;
  History.tx('创建副本').insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, copy).commit();
  App.select('shape', copy.id);
  App.changed();
};
Actions.deleteShape = function (id) {
  const scene = App.scene();
  const s = scene.shapes.find(function (x) { return x.id === id; });
  if (!s) return;
  History.tx('删除' + shapeWord(s)).removeItem(['scene:' + scene.id, 'shapes'], id).commit();
  App.ensureValid();
  App.changed();
  UI.toast('已删除' + shapeWord(s) + '（可撤销）');
};

// ---------- 线条对象 ----------
// 线条和形状、地形存放在同一个集合里（用 kind 区分），共用选中、移动、复制、层级和撤销。
Actions.addLine = function (o) {
  const scene = App.scene();
  if (!scene) return null;
  const line = Schema.newLine(o);
  line.z = maxZ(scene.shapes, function (s) { return s.z; }) + 1;
  History.tx('绘制线条').insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, line).commit();
  App.select('shape', line.id);
  App.changed();
  return line;
};
// 拖端点手柄松手：每次拖动记一条历史；Esc 取消时由工具恢复原位。
Actions.commitLineEdit = function (id, before, label) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || !before || s.kind !== 'line' || U.deepEqual(before, s)) return false;
  const ok = History.tx(label || '移动线条').replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
  if (ok) App.changed();
  return ok;
};

// ---------- 地形对象 ----------
// 地形和形状存放在同一个集合里（用 kind 区分），共用选中、移动、复制、层级和撤销；
// 区别是地形自带占格单元、不引用模板，并且始终画在形状和棋子之下。
Actions.addTerrain = function (o) {
  const scene = App.scene();
  if (!scene) return null;
  let cells = o.cells ? o.cells.slice() : Shapes.rectCells(U.int(o.cols, 1, 100, 1), U.int(o.rows, 1, 100, 1));
  const b = Shapes.boundsOf(cells), g = scene.grid.size;   // 自带单元时按外接框归一化
  cells = cells.map(function (v, i) { return i % 2 === 0 ? v - b.minX : v - b.minY; });
  const shape = Schema.newTerrain({
    name: o.name || (Textures.get(o.texture) || {}).name || '地形',
    x: U.num(o.x, 0) + b.minX * g, y: U.num(o.y, 0) + b.minY * g,
    cells: cells, cols: b.cols, rows: b.rows,
    texture: o.texture || null, tint: o.tint, fill: o.fill, fillOpacity: o.fillOpacity,
    border: o.border === undefined ? (Textures.get(o.texture) || { border: true }).border !== false : o.border   // 物件和覆盖默认不描边框
  });
  shape.z = maxZ(scene.shapes, function (s) { return s.z; }) + 1;
  History.tx('放置地形').insert(['scene:' + scene.id, 'shapes'], scene.shapes.length, shape).commit();
  App.select('shape', shape.id);
  App.changed();
  return shape;
};
// 修改地形的占格单元（扩展入口：以后逐格绘制、合并、挖洞等运算的结果都从这里写入）。
// 单元按外接框重新归一化，并平移位置，让保留下来的格子留在原地。
Actions.setTerrainCells = function (id, cells) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || s.kind !== 'terrain' || !Array.isArray(cells) || !cells.length || cells.length % 2 !== 0) return;
  const b = Shapes.boundsOf(cells), g = scene.grid.size;
  const norm = cells.map(function (v, i) { return i % 2 === 0 ? v - b.minX : v - b.minY; });
  const tx = History.tx('修改地形', 'terrain:' + id);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'cells'], norm);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'cols'], b.cols);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'rows'], b.rows);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'x'], s.x + b.minX * g);
  tx.set(['scene:' + scene.id, 'shape:' + id, 'y'], s.y + b.minY * g);
  if (tx.commit()) Shapes.invalidate(id);
  App.changed();
};
// 改尺寸：只对完整的矩形地形开放，从左上角起重新铺满
Actions.resizeTerrain = function (id, cols, rows) {
  const scene = App.scene();
  const s = scene && scene.shapes.find(function (x) { return x.id === id; });
  if (!s || s.kind !== 'terrain' || !Shapes.isRect(s.cells, s.cols, s.rows)) return;
  const c = U.int(cols, 1, 100, s.cols), r = U.int(rows, 1, 100, s.rows);
  if (c === s.cols && r === s.rows) return;
  Actions.setTerrainCells(id, Shapes.rectCells(c, r));
};

// 调整层级：'front' 置顶 / 'back' 置底 / 'up' 上移一层 / 'down' 下移一层
Actions.reorder = function (type, id, dir) {
  const scene = App.scene();
  const list = type === 'token' ? scene.tokens : scene.shapes;
  const getZ = type === 'token' ? function (x) { return x.base.z; } : function (x) { return x.z; };
  const pathOf = function (x) {
    return type === 'token' ? ['scene:' + scene.id, 'token:' + x.id, 'base', 'z'] : ['scene:' + scene.id, 'shape:' + x.id, 'z'];
  };
  const item = list.find(function (x) { return x.id === id; });
  if (!item) return;
  const sorted = list.slice().sort(function (a, b) { return getZ(a) - getZ(b); });
  const idx = sorted.findIndex(function (x) { return x.id === id; });
  const tx = History.tx('调整层级');
  if (dir === 'front') {
    if (idx === sorted.length - 1) return;
    tx.set(pathOf(item), getZ(sorted[sorted.length - 1]) + 1);
  } else if (dir === 'back') {
    if (idx === 0) return;
    tx.set(pathOf(item), getZ(sorted[0]) - 1);
  } else {
    const j = dir === 'up' ? idx + 1 : idx - 1;
    if (j < 0 || j >= sorted.length) return;
    const other = sorted[j], z = getZ(item);
    tx.set(pathOf(item), getZ(other));
    tx.set(pathOf(other), z);
  }
  tx.commit();
  App.changed();
};

// ---------- 自定义形状模板 ----------
Actions.addTemplate = function (tpl) {
  const p = App.project();
  History.tx('新建自定义形状').insert(['shapeLibrary'], p.shapeLibrary.length, tpl).commit();
  App.changed();
  return tpl;
};
Actions.updateTemplate = function (id, patch) {
  const p = App.project(), t = p.shapeLibrary.find(function (x) { return x.id === id; });
  if (!t) return;
  const tx = History.tx('修改自定义形状');
  Object.keys(patch).forEach(function (k) { if (!U.deepEqual(t[k], patch[k])) tx.set(['template:' + id, k], patch[k]); });
  if (tx.commit()) Shapes.invalidate(id);
  App.changed();
};
// 旋转自定义形状模板本身：模板的占格单元直接转 90°，所有使用它的形状一起跟着转
Actions.rotateTemplate = function (id) {
  const p = App.project(), t = p.shapeLibrary.find(function (x) { return x.id === id; });
  if (!t) return;
  const r = Shapes.rotateCells(t.cells, t.cols, t.rows, 1);
  const tx = History.tx('旋转自定义形状');
  tx.set(['template:' + id, 'cells'], r.cells);
  tx.set(['template:' + id, 'cols'], r.cols);
  tx.set(['template:' + id, 'rows'], r.rows);
  if (tx.commit()) Shapes.invalidate(id);
  App.changed();
  UI.renderToolOptions(true);
};
Actions.duplicateTemplate = function (id) {
  const p = App.project(), i = p.shapeLibrary.findIndex(function (x) { return x.id === id; });
  if (i < 0) return null;
  const copy = U.clone(p.shapeLibrary[i]);
  copy.id = U.uid('tpl');
  copy.name = copy.name + ' 副本';
  copy.meta = Object.assign({}, copy.meta, { origin: id, createdAt: new Date().toISOString() });
  History.tx('复制自定义形状').insert(['shapeLibrary'], i + 1, copy).commit();
  App.changed();
  return copy;
};
Actions.deleteTemplate = async function (id) {
  const p = App.project(), i = p.shapeLibrary.findIndex(function (x) { return x.id === id; });
  if (i < 0) return;
  const tpl = p.shapeLibrary[i], usage = Shapes.usage(p, id);
  let msg = '确定删除自定义形状“' + tpl.name + '”吗？删除后可用“撤销”恢复。';
  if (usage.length) {
    const total = usage.reduce(function (n, u) { return n + u.count; }, 0);
    msg = '自定义形状“' + tpl.name + '”正在被 ' + usage.length + ' 个场景中的 ' + total + ' 个形状使用：\n' +
      usage.map(function (u) { return '· ' + u.sceneName + '：' + u.count + ' 个'; }).join('\n') +
      '\n\n删除后这些形状也会被移除，可用“撤销”恢复。';
  }
  const ok = await UI.confirm(msg, { title: '删除自定义形状', okLabel: '删除', danger: true });
  if (!ok) return;
  const tx = History.tx('删除自定义形状');
  tx.remove(['shapeLibrary'], i);
  p.scenes.forEach(function (s) {
    for (let k = s.shapes.length - 1; k >= 0; k--) if (s.shapes[k].templateId === id) tx.remove(['scene:' + s.id, 'shapes'], k);
  });
  tx.commit();
  Shapes.invalidate(id);
  App.ensureValid();
  App.changed();
};

// ---------- 棋子 ----------
function findFreeSpot(scene, x, y) {
  const g = scene.grid.size;
  let cx = x, cy = y;
  for (let i = 0; i < 60; i++) {
    const hit = scene.tokens.some(function (t) { return Math.abs(t.base.x - cx) < g * 0.5 && Math.abs(t.base.y - cy) < g * 0.5; });
    if (!hit) break;
    cx += g;
    if ((i + 1) % 8 === 0) { cx = x; cy += g; }
  }
  return { x: cx, y: cy };
}
Actions.addToken = function (opts) {
  const scene = App.scene();
  if (!scene) return null;
  // 新棋子的阵营：显式指定且存在就用它，否则用默认阵营“无”。阵营决定默认外形和边缘颜色，显式传入的外观优先。
  const o = Object.assign({}, opts || {});
  const faction = Schema.factionOf(App.project(), o.faction) || Schema.factionOf(App.project(), Schema.DEFAULT_FACTION_ID);
  if (faction) {
    o.faction = faction.id;
    if (o.shape === undefined || o.shape === null) o.shape = faction.shape;
    if (o.borderColor === undefined || o.borderColor === null) o.borderColor = faction.borderColor;
  }
  const t = Schema.newToken(o);
  t.base.z = maxZ(scene.tokens, function (x) { return x.base.z; }) + 1;
  History.tx('添加棋子').insert(['scene:' + scene.id, 'tokens'], scene.tokens.length, t).commit();
  App.select('token', t.id);
  App.changed();
  return t;
};
Actions.addPlainToken = function () {
  const scene = App.scene();
  if (!scene) return null;
  const n = scene.tokens.length + 1, c = Render.viewCenter();
  const q = Grid.snapPoint(scene.grid, c.x, c.y, Grid.DEFAULT_TOKEN_SNAP);
  const pos = findFreeSpot(scene, q.x, q.y);
  return Actions.addToken({ name: '棋子 ' + n, color: Schema.TOKEN_COLORS[(n - 1) % Schema.TOKEN_COLORS.length], x: pos.x, y: pos.y });
};
Actions.addImageToken = function (assetId) {
  const scene = App.scene(), asset = App.project().assets[assetId];
  if (!scene || !asset) return null;
  const c = Render.viewCenter(), q = Grid.snapPoint(scene.grid, c.x, c.y, Grid.DEFAULT_TOKEN_SNAP);
  const pos = findFreeSpot(scene, q.x, q.y);
  return Actions.addToken({ name: asset.name, assetId: assetId, x: pos.x, y: pos.y });
};
Actions.importTokenAsset = async function (file) {
  let asset;
  try { asset = await App.readImageFile(file, 'token'); }
  catch (err) { UI.toast('图片导入失败：' + err.message, 'error'); return null; }
  History.tx('导入棋子图片').set(['assets', asset.id], asset).commit();
  App.changed();
  Thumbs.request(App.project().id, asset.id);   // 尽快生成缩略图；不阻塞导入
  UI.toast('已导入棋子图片“' + asset.name + '”，在“素材库”里即可创建棋子', 'ok');
  return asset;
};
Actions.setTokenImage = async function (tokenId, file) {
  const scene0 = App.scene();
  if (!scene0 || !tokenId) return;
  let asset;
  try { asset = await App.readImageFile(file, 'token'); }
  catch (err) { UI.toast('图片导入失败：' + err.message, 'error'); return; }
  const scene = App.project().scenes.find(function (s) { return s.id === scene0.id; });
  const t = scene && scene.tokens.find(function (x) { return x.id === tokenId; });
  if (!t) { UI.toast('目标棋子已不存在', 'warn'); return; }
  const tx = History.tx('更换棋子图片');
  tx.set(['assets', asset.id], asset);
  tx.set(['scene:' + scene.id, 'token:' + t.id, 'base', 'assetId'], asset.id);
  tx.commit();
  App.changed();
  Thumbs.request(App.project().id, asset.id);
};
// 统计某个素材在全部场景里的使用情况：[{ sceneId, sceneName, count }]
Actions.assetUsage = function (assetId) {
  const p = App.project();
  if (!p) return [];
  const list = [];
  p.scenes.forEach(function (s) {
    const n = s.tokens.filter(function (t) { return t.base.assetId === assetId; }).length;
    if (n) list.push({ sceneId: s.id, sceneName: s.name, count: n });
  });
  return list;
};
// 删除棋子图片素材（可撤销）。仍在使用该素材的棋子会移除图片并恢复为纯色棋子，棋子本身保留。
// 地图图片不在这里删除：由“移除地图”和 App.pruneAssets 的自动清理管理。
Actions.deleteAsset = async function (assetId) {
  const p = App.project(), asset = p && p.assets[assetId];
  if (!asset || asset.kind !== 'token') return false;
  const usage = Actions.assetUsage(assetId);
  const total = usage.reduce(function (n, u) { return n + u.count; }, 0);
  let msg = '确定删除素材“' + asset.name + '”吗？\n删除后无法再用它“创建棋子”，可用“撤销”恢复。';
  if (total) {
    msg = '素材“' + asset.name + '”正在被 ' + usage.length + ' 个场景中的 ' + total + ' 枚棋子使用：\n' +
      usage.map(function (u) { return '· ' + u.sceneName + '：' + u.count + ' 枚'; }).join('\n') +
      '\n\n删除后这些棋子会移除图片并恢复为纯色棋子（保留名称、填充颜色和边缘颜色），可用“撤销”恢复。';
  }
  const ok = await UI.confirm(msg, { title: '删除素材', okLabel: '删除', danger: true });
  if (!ok) return false;
  if (App.project() !== p || !p.assets[assetId]) return false;   // 弹窗期间工程或素材已经变化
  const tx = History.tx('删除素材');
  p.scenes.forEach(function (s) {
    s.tokens.forEach(function (t) {
      if (t.base.assetId === assetId) tx.set(['scene:' + s.id, 'token:' + t.id, 'base', 'assetId'], null);
    });
  });
  tx.set(['assets', assetId], undefined);
  tx.commit();
  App.changed();
  UI.toast('已删除素材“' + asset.name + '”' + (total ? '，' + total + ' 枚棋子已移除图片' : '') + '（可撤销）');
  return true;
};
// 当前工程里没有任何场景对象（棋子、地图或形状背景）引用的棋子图片素材。
// 只返回 kind === 'token' 的条目；地图图和形状背景图仍由 App.pruneAssets 在保存时自动清理。
Actions.unusedTokenAssets = function () {
  const p = App.project();
  if (!p || !p.assets) return [];
  const used = new Set();
  (p.scenes || []).forEach(function (s) {
    if (s.map && s.map.assetId) used.add(s.map.assetId);
    (s.tokens || []).forEach(function (t) {
      if (t.base && t.base.assetId) used.add(t.base.assetId);
    });
    (s.shapes || []).forEach(function (sh) {
      if (sh.style && sh.style.assetId) used.add(sh.style.assetId);
    });
  });
  return Object.keys(p.assets).map(function (id) { return p.assets[id]; }).filter(function (a) {
    return a && a.kind === 'token' && !used.has(a.id);
  });
};
// 一次清理全部未使用的棋子图片素材（可撤销）：只记一条“清理未使用素材”历史。
// 只删除未被任何场景对象引用的素材，所以不会改动任何棋子、地图或形状；确认框会列出名称和约占用体积。
Actions.cleanupUnusedAssets = async function () {
  const p = App.project();
  const unused = Actions.unusedTokenAssets();
  if (!p || !unused.length) {
    UI.toast('没有未使用的图片素材');
    return 0;
  }
  const assetSizeText = function (list) {
    const chars = list.reduce(function (n, a) { return n + String(a.dataUrl || '').length; }, 0);
    return chars >= 1024 * 1024 ? (chars / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(chars / 1024)) + ' KB';
  };
  let msg = '发现 ' + unused.length + ' 个未被任何棋子使用的图片素材（约 ' + assetSizeText(unused) + '）：\n' +
    unused.slice(0, 12).map(function (a) { return '· ' + a.name + '（' + a.w + '×' + a.h + '）'; }).join('\n');
  if (unused.length > 12) msg += '\n…其余 ' + (unused.length - 12) + ' 个';
  msg += '\n\n清理后会从工程中移除这些素材，可用“撤销”恢复。';
  const ok = await UI.confirm(msg, { title: '清理未使用素材', okLabel: '清理', danger: true });
  if (!ok) return 0;
  if (App.project() !== p) return 0;   // 弹窗期间工程已经切换
  const list = Actions.unusedTokenAssets();
  if (!list.length) {
    UI.toast('没有未使用的图片素材');
    return 0;
  }
  const tx = History.tx('清理未使用素材');
  list.forEach(function (a) { tx.set(['assets', a.id], undefined); });
  if (!tx.commit()) return 0;
  const sizeText = assetSizeText(list);
  App.changed();
  if (UI.refreshAssetLibrary) UI.refreshAssetLibrary();
  UI.toast('已清理 ' + list.length + ' 个未使用素材（约 ' + sizeText + '，可撤销）');
  return list.length;
};
// 重命名棋子图片素材（只改素材库里的名称，已创建棋子的名称保持不变；可撤销）
Actions.renameAsset = function (assetId, name) {
  const p = App.project(), asset = p && p.assets[assetId];
  name = String(name || '').trim();
  if (!asset || asset.kind !== 'token' || !name || asset.name === name) return false;
  History.tx('重命名素材').set(['assets', assetId, 'name'], name).commit();
  App.changed();
  return true;
};
Actions.duplicateToken = function (id) {
  const scene = App.scene(), i = scene.tokens.findIndex(function (x) { return x.id === id; });
  if (i < 0) return;
  const copy = U.clone(scene.tokens[i]);   // 深拷贝：复制品是独立记录
  const usedNames = sceneCopyNames(scene);
  stripPendingDamage(copy);   // 副本不带待结算的首条与队列
  copy.id = U.uid('tk');
  copy.base.name = nextCopyName(copy.base.name, usedNames);
  const g = scene.grid;
  if (copy.base.snap !== 'off') {
    const q = Grid.snapPoint(g, copy.base.x + g.size, copy.base.y + g.size, copy.base.snap, copy.base.sizeCells * g.size / 2);
    copy.base.x = q.x; copy.base.y = q.y;
  } else { copy.base.x += g.size / 2; copy.base.y += g.size / 2; }
  copy.base.z = maxZ(scene.tokens, function (x) { return x.base.z; }) + 1;
  History.tx('创建副本').insert(['scene:' + scene.id, 'tokens'], scene.tokens.length, copy).commit();
  App.select('token', copy.id);
  App.changed();
};
Actions.deleteToken = function (id) {
  const scene = App.scene();
  if (!scene.tokens.some(function (t) { return t.id === id; })) return;
  History.tx('删除棋子').removeItem(['scene:' + scene.id, 'tokens'], id).commit();
  App.ensureValid();
  App.changed();
  UI.toast('已删除棋子（可撤销）');
};
// group: 'base' | 'data' | 'display'
Actions.updateToken = function (id, group, patch, label, flags) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  if (!t) return;
  const tx = History.tx(label || '修改棋子', 'token:' + id + ':' + group);
  Object.keys(patch).forEach(function (k) {
    if (!U.deepEqual(t[group][k], patch[k])) tx.set(['scene:' + scene.id, 'token:' + id, group, k], patch[k]);
  });
  // 改尺寸或改用“格子边缘”后，棋子立即重新对齐网格线（其他模式不受尺寸影响）
  if (group === 'base' && t.base.snap === 'edge' && (patch.sizeCells !== undefined || patch.snap !== undefined)) {
    const q = Grid.snapPoint(scene.grid, t.base.x, t.base.y, 'edge', t.base.sizeCells * scene.grid.size / 2);
    if (q.x !== t.base.x) tx.set(['scene:' + scene.id, 'token:' + id, 'base', 'x'], q.x);
    if (q.y !== t.base.y) tx.set(['scene:' + scene.id, 'token:' + id, 'base', 'y'], q.y);
  }
  tx.commit();
  App.changed(flags);
};
// 护盾 / 装甲余额：只有提交为 0 才清除全部附带抗性；从 0 重新加到正数得到空白池；
// 两个正数之间修改余额则保留抗性。余额、清除的抗性和获取状态一起进入同一条历史。
Actions.setPoolBalance = function (id, poolId, value, flags) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  const pool = Schema.POOL_TYPE_MAP[poolId];
  if (!t || !pool) return { ok: false, reason: 'not-found', changed: false };
  if (value === null || value === undefined || value === '') value = 0;
  if (!U.isNum(value)) return { ok: false, reason: 'invalid-balance', changed: false };
  const next = Math.round(value);
  if (!Number.isSafeInteger(next) || next < 0) return { ok: false, reason: 'invalid-balance', changed: false };

  const before = t.data[pool.field];
  const wasActive = Number.isSafeInteger(before) && before > 0;
  const oldRes = Schema.normalizePoolResistances(t.data[pool.resField]);
  const zeros = Schema.defaultPoolResistances();
  const hadResistance = !U.deepEqual(oldRes, zeros);
  const willBeActive = next > 0;
  const shouldClear = !willBeActive || !wasActive;   // 归零必清；从 0 重新获得也从空白开始
  const prefix = ['scene:' + scene.id, 'token:' + id, 'data'];
  const tx = History.tx('修改' + pool.label + '值', 'field:' + id + ':' + pool.field);
  if (before !== next) tx.set(prefix.concat([pool.field]), next);
  if (shouldClear && hadResistance) tx.set(prefix.concat([pool.resField]), zeros);
  const changed = tx.commit();
  if (changed) App.changed(flags);
  const depleted = wasActive && !willBeActive;
  return {
    ok: true, changed: changed, value: next, previous: before,
    acquired: !wasActive && willBeActive,
    depleted: depleted,
    clearedResistances: shouldClear && hadResistance,
    label: pool.label
  };
};

// 修改一个有效池对某一种伤害类型的附带抗性。允许正、零、负整数；空白按 0，十进制数四舍五入。
// 池余额必须大于 0；已经耗尽的池不再保留可编辑的旧抗性，重新获得后需要重新填写。
Actions.setPoolResistance = function (id, poolId, typeId, value, flags) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  const pool = Schema.POOL_TYPE_MAP[poolId];
  const type = Schema.RESISTANCE_TYPE_MAP[typeId];
  if (!t || !pool || !type) return { ok: false, reason: 'not-found', changed: false };
  if (!Schema.poolActive(t, pool.id)) return { ok: false, reason: 'inactive', changed: false };
  if (value === null || value === undefined || value === '') value = 0;
  if (!U.isNum(value)) return { ok: false, reason: 'invalid-resistance', changed: false };
  const next = Math.round(value);
  if (!Number.isSafeInteger(next)) return { ok: false, reason: 'invalid-resistance', changed: false };
  const before = Schema.normalizePoolResistances(t.data[pool.resField])[type.id];
  if (before === next) return { ok: true, changed: false, value: next };
  const path = ['scene:' + scene.id, 'token:' + id, 'data', pool.resField, type.id];
  const changed = History.tx('修改' + pool.label + type.label + '抗性', 'pool-res:' + id + ':' + pool.id + ':' + type.id).set(path, next).commit();
  if (changed) App.changed(flags);
  return { ok: true, changed: changed, value: next, previous: before };
};

// 数据表与右侧面板共用：同一个字段只对应一份棋子数据
Actions.setTokenField = function (id, fieldId, value, flags) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  const f = Schema.FIELD_MAP[fieldId];
  if (!t || !f) return;
  if (f.poolId) return Actions.setPoolBalance(id, f.poolId, value, flags);
  if (f.type === 'number') {
    if (!U.isNum(value)) value = f.defaultValue !== undefined ? f.defaultValue : null;
    else if (f.integer) value = Math.round(value);
  }
  if (U.deepEqual(Schema.getField(t, fieldId), value)) return;
  History.tx('修改' + f.label, 'field:' + id + ':' + fieldId).set(Schema.fieldPath(scene.id, id, fieldId), value).commit();
  App.changed(flags);
};

// ---------- 阵营 ----------
// 修改棋子阵营：阵营、外形、边缘颜色写进同一条历史，一次撤销全部还原；填充颜色不动。
// 外形和边缘颜色取该阵营的预设（内置阵营各不相同，新增阵营与“无”相同）。
Actions.setTokenFaction = function (id, factionId, flags) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  const faction = Schema.factionOf(App.project(), factionId);
  if (!t) return { ok: false, reason: 'not-found', changed: false };
  if (!faction) return { ok: false, reason: 'invalid-faction', changed: false };
  const prefix = ['scene:' + scene.id, 'token:' + id];
  const tx = History.tx('修改棋子阵营', 'faction:' + id);
  if (t.data.faction !== faction.id) tx.set(prefix.concat(['data', 'faction']), faction.id);
  if (t.base.shape !== faction.shape) tx.set(prefix.concat(['base', 'shape']), faction.shape);
  if (t.base.borderColor !== faction.borderColor) tx.set(prefix.concat(['base', 'borderColor']), faction.borderColor);
  const changed = tx.commit();
  if (changed) App.changed(flags);
  if (changed) Actions.combatRepair();   // 突袭轮里当前回合角色被改到别的阵营时，顺延到本轮还没进入过的同阵营棋子
  return { ok: true, changed: changed, faction: faction };
};
// 新增阵营：外观固定与“无”相同（方形、灰边）；名称不能为空、不能太长、不能重名。
Actions.addFaction = function (name) {
  const p = App.project();
  if (!p || !p.factions) return { ok: false, reason: 'no-project', changed: false };
  const check = Schema.checkFactionName(p, name, null);
  if (!check.ok) return { ok: false, reason: check.reason, changed: false };
  let id = U.uid('fac');
  while (p.factions[id]) id = U.uid('fac');
  const faction = { id: id, name: check.name, shape: Schema.NEW_FACTION_APPEARANCE.shape, borderColor: Schema.NEW_FACTION_APPEARANCE.borderColor, builtin: false };
  const changed = History.tx('新增阵营').set(['factions', id], faction).commit();
  if (changed) App.changed();
  return { ok: true, changed: changed, faction: faction };
};
// 改阵营名称：只改阵营表里的名称。棋子只存阵营 id，所以不影响任何棋子的外观。
Actions.renameFaction = function (id, name) {
  const p = App.project(), faction = Schema.factionOf(p, id);
  if (!faction) return { ok: false, reason: 'not-found', changed: false };
  const check = Schema.checkFactionName(p, name, id);
  if (!check.ok) return { ok: false, reason: check.reason, changed: false };
  if (faction.name === check.name) return { ok: true, changed: false, faction: faction };
  const changed = History.tx('重命名阵营', 'faction-name:' + id).set(['factions', id, 'name'], check.name).commit();
  if (changed) App.changed();
  return { ok: true, changed: changed, faction: Schema.factionOf(p, id) };
};

// ---------- 角色卡 ----------
// 把角色卡里识别到的数据写到棋子上：名字 / 缩写，最大生命值 / 当前生命值，最大法力值 / 当前法力值，
// 最大精神值 / 当前精神值；生命 / 法力 / 精神某一项没有识别到时保持原值，回避没有识别到时清空。
// 九项抗性总是按角色卡重设：全抗已计入各类型，某项没写（或整张卡没有识别到抗性）就置 0。
// 护盾 / 装甲：卡上写了池的数值就按卡文写入余额和附带抗性（“装甲耗尽后…”之前的差额是装甲池的附带抗性），
// 卡上没写这个池时保持棋子原样；载具卡的装甲值缺省按 0 写入。
// 载具卡（卡文有“分类：…载具…”）：法力 / 精神清空，死阈为 0（生命值降到 0 即击毁），尺寸取最大边长。
// 角色卡应用后死阈回到默认。手动改过的回避也会被绑定 / 更换 / 重设 / 共享卡识别值变化覆盖。
// 只记录补丁，由调用方统一提交，这样绑定和“按角色卡重设”可以各自成为一条完整的历史。
function applyCardData(tx, scene, t, info) {
  const prefix = ['scene:' + scene.id, 'token:' + t.id];
  const vehicle = !!info.vehicle;
  if (info.name) {
    if (info.name !== t.base.name) tx.set(prefix.concat(['base', 'name']), info.name);
    const abbr = Array.from(info.name)[0] || '';   // 按字符切分，名字以表情或生僻字开头时不会截半
    if (abbr && abbr !== t.base.abbr) tx.set(prefix.concat(['base', 'abbr']), abbr);
  }
  [['maxHp', 'hpMax', 'hpCurrent'], ['maxMp', 'mpMax', 'mpCurrent'], ['maxSp', 'spMax', 'spCurrent']].forEach(function (p) {
    const max = info[p[0]];
    if (U.isNum(max)) {
      tx.set(prefix.concat(['data', p[1]]), max);
      tx.set(prefix.concat(['data', p[2]]), max);
    } else if (vehicle && p[0] !== 'maxHp') {
      tx.set(prefix.concat(['data', p[1]]), null);   // 载具没有法力 / 精神：清空（角色卡只是没识别到时保持原值）
      tx.set(prefix.concat(['data', p[2]]), null);
    }
  });
  const evasion = U.isNum(info.evasion) ? info.evasion : null;
  if (t.data.evasion !== evasion) tx.set(prefix.concat(['data', 'evasion']), evasion);
  Schema.RESISTANCE_TYPES.forEach(function (r) {
    const value = info.resistances && U.isNum(info.resistances[r.id]) ? Math.round(info.resistances[r.id]) : 0;
    if (t.data[r.field] !== value) tx.set(prefix.concat(['data', r.field]), value);
  });
  Schema.POOL_TYPES.forEach(function (pool) {
    const isArmor = pool.id === 'armor';
    const recognized = U.isNum(isArmor ? info.armor : info.shield);
    if (!recognized && !(vehicle && isArmor)) return;   // 卡上没写这个池：余额与附带抗性都保持原样
    const balance = recognized ? Math.round(isArmor ? info.armor : info.shield) : 0;
    if (!Number.isSafeInteger(balance) || balance < 0) return;
    const res = balance > 0 ? Schema.normalizePoolResistances(isArmor ? info.armorResistances : info.shieldResistances) : Schema.defaultPoolResistances();
    if (t.data[pool.field] !== balance) tx.set(prefix.concat(['data', pool.field]), balance);
    if (!U.deepEqual(Schema.normalizePoolResistances(t.data[pool.resField]), res)) tx.set(prefix.concat(['data', pool.resField]), res);
  });
  const threshold = vehicle ? 0 : null;   // 载具没有死阈：生命值降到 0 即击毁；角色卡回到默认
  if (t.data.deathThreshold !== threshold) tx.set(prefix.concat(['data', 'deathThreshold']), threshold);
  if (U.isNum(info.size)) {
    const size = U.clamp(Math.round(info.size), Schema.TOKEN_SIZE_MIN, 20);
    if (t.base.sizeCells !== size) {
      tx.set(prefix.concat(['base', 'sizeCells']), size);
      // “格子边缘”吸附下改了尺寸要重新对齐网格线（与右侧面板改尺寸同一套规则）
      if (t.base.snap === 'edge') {
        const q = Grid.snapPoint(scene.grid, t.base.x, t.base.y, 'edge', size * scene.grid.size / 2);
        if (q.x !== t.base.x) tx.set(prefix.concat(['base', 'x']), q.x);
        if (q.y !== t.base.y) tx.set(prefix.concat(['base', 'y']), q.y);
      }
    }
  }
}
// 绑定（或更换）角色卡：角色卡原文只存在工程级卡库 project.cards 里。
// 卡文完全相同的已有卡直接复用（复制 / 多次绑定不会重复存原文）；不同则新建一张。
// 棋子只写 cardId 与自己的绑定时间 cardBoundAt，并按卡片里的名字、最大生命值 / 法力值 / 精神值重置对应数据。
// 这些改动记在同一条历史里，一次撤销全部还原；没有识别到数值时只改名字、缩写和绑定，原有数值保持不变。
Actions.bindCard = function (id, text) {
  const scene = App.scene(), p = App.project();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  text = String(text || '');
  if (!t || !p || !text.trim()) return null;
  const info = Schema.cardInfo(text);
  if (!p.cards || typeof p.cards !== 'object') p.cards = {};
  let cardId = null;
  Object.keys(p.cards).some(function (k) {
    const c = p.cards[k];
    if (c && c.text === text) { cardId = k; return true; }
    return false;
  });
  const now = new Date().toISOString();
  const tx = History.tx(t.cardId ? '更换角色卡' : '绑定角色卡');
  if (!cardId) {
    cardId = U.uid('card');
    while (p.cards[cardId]) cardId = U.uid('card');
    tx.set(['cards', cardId], Object.assign({ id: cardId, name: info.name, text: text, maxHp: info.maxHp, maxMp: info.maxMp, maxSp: info.maxSp, evasion: info.evasion,
      resistances: U.clone(info.resistances), createdAt: now, updatedAt: now }, Schema.cardPoolMeta(info)));
  }
  const base = ['scene:' + scene.id, 'token:' + id];
  if (t.cardId !== cardId) tx.set(base.concat(['cardId']), cardId);
  tx.set(base.concat(['cardBoundAt']), now);
  applyCardData(tx, scene, t, info);
  tx.commit();
  App.changed();
  return info;
};
// 解除绑定：只去掉该棋子的 cardId / 绑定时间，角色卡仍留在工程级卡库中（其他引用者不受影响，可重新绑定）。
// 名字和生命 / 法力 / 精神值保持不变。
Actions.unbindCard = function (id) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  if (!t || !t.cardId) return;
  const tx = History.tx('解除角色卡绑定');
  tx.set(['scene:' + scene.id, 'token:' + id, 'cardId'], null);
  tx.set(['scene:' + scene.id, 'token:' + id, 'cardBoundAt'], null);
  tx.commit();
  App.changed();
};
// 重新解析卡库里的原文，并刷新卡库条目上缓存的识别结果（不改原文、创建 / 更新时间和棋子的绑定时间）。
function refreshCardMeta(tx, card, info) {
  const base = ['cards', card.id];
  const meta = Schema.cardPoolMeta(info);
  tx.set(base.concat(['name']), info.name);
  tx.set(base.concat(['maxHp']), info.maxHp);
  tx.set(base.concat(['maxMp']), info.maxMp);
  tx.set(base.concat(['maxSp']), info.maxSp);
  tx.set(base.concat(['evasion']), info.evasion);
  tx.set(base.concat(['resistances']), U.clone(info.resistances));
  tx.set(base.concat(['vehicle']), meta.vehicle);
  tx.set(base.concat(['size']), meta.size);
  tx.set(base.concat(['shield']), meta.shield);
  tx.set(base.concat(['armor']), meta.armor);
  tx.set(base.concat(['shieldResistances']), meta.shieldResistances);
  tx.set(base.concat(['armorResistances']), meta.armorResistances);
}
// 按角色卡重设单枚棋子：重新读取它绑定的角色卡，把名字 / 缩写、最大及当前的生命 / 法力 / 精神值和死阈
// 恢复成卡片数据。只影响这一枚棋子；所有更改记为一条历史。
Actions.resetTokenByCard = function (id) {
  const scene = App.scene();
  const t = scene && scene.tokens.find(function (x) { return x.id === id; });
  if (!t) return null;
  const card = Schema.cardOfToken(App.project(), t);
  if (!card || typeof card.text !== 'string' || !card.text) return { ok: false, reason: 'no-card', name: t.base.name, changed: false };
  const info = Schema.cardInfo(card.text);
  const tx = History.tx('按角色卡重设');
  refreshCardMeta(tx, card, info);
  applyCardData(tx, scene, t, info);
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, name: t.base.name, changed: changed, info: info };
};
// 按角色卡全部重设：对当前场景里所有已绑定角色卡的棋子做一遍上面的重设（未绑定的跳过）。
// 所有棋子的改动合并在同一条历史里，一次撤销 / 重做。
Actions.resetAllTokensByCard = function () {
  const scene = App.scene();
  if (!scene) return null;
  const p = App.project();
  const total = scene.tokens.length;
  const targets = scene.tokens.filter(function (t) { const c = Schema.cardOfToken(p, t); return !!(c && typeof c.text === 'string' && c.text); });
  if (!targets.length) return { ok: false, reason: 'no-card', total: total, bound: 0, skipped: total, changed: false };
  const tx = History.tx('按角色卡全部重设');
  const seen = new Set();
  targets.forEach(function (t) {
    const card = Schema.cardOfToken(p, t);
    const info = Schema.cardInfo(card.text);
    if (!seen.has(card.id)) { seen.add(card.id); refreshCardMeta(tx, card, info); }
    applyCardData(tx, scene, t, info);
  });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, total: total, bound: targets.length, skipped: total - targets.length, changed: changed };
};
// 编辑共享角色卡：更新卡库里的原文 / 识别结果，并把新卡文同步到所有引用它的棋子
// （名字、缩写、识别到的当前 / 最大值和死阈，规则与“按角色卡重设”相同）。全部改动合并在一条历史里。
Actions.updateCard = function (cardId, text) {
  const p = App.project(), card = p && p.cards && p.cards[cardId];
  text = text === null || text === undefined ? '' : String(text);
  if (!card) return { ok: false, reason: 'missing', changed: false, users: 0 };
  if (!text.trim()) return { ok: false, reason: 'empty', changed: false, users: Schema.cardUseCount(p, cardId) };
  const info = Schema.cardInfo(text), now = new Date().toISOString();
  const users = Schema.cardUseCount(p, cardId);
  const tx = History.tx('编辑角色卡');
  const base = ['cards', cardId];
  const sameText = card.text === text;
  const sameMeta = Schema.sameCardMeta(card, info);
  if (!sameText) tx.set(base.concat(['text']), text);
  if (!sameMeta) {
    const meta = Schema.cardPoolMeta(info);
    tx.set(base.concat(['name']), info.name);
    tx.set(base.concat(['maxHp']), info.maxHp);
    tx.set(base.concat(['maxMp']), info.maxMp);
    tx.set(base.concat(['maxSp']), info.maxSp);
    tx.set(base.concat(['evasion']), info.evasion);
    tx.set(base.concat(['resistances']), U.clone(info.resistances));
    tx.set(base.concat(['vehicle']), meta.vehicle);
    tx.set(base.concat(['size']), meta.size);
    tx.set(base.concat(['shield']), meta.shield);
    tx.set(base.concat(['armor']), meta.armor);
    tx.set(base.concat(['shieldResistances']), meta.shieldResistances);
    tx.set(base.concat(['armorResistances']), meta.armorResistances);
  }
  if (!sameText || !sameMeta) tx.set(base.concat(['updatedAt']), now);
  // 只有卡名或识别到的生命 / 法力 / 精神 / 回避 / 抗性发生变化时才重设引用它的棋子；
  // 只改描述文字不会重置各棋子的当前状态和死阈。
  if (!sameMeta) {
    p.scenes.forEach(function (s) {
      s.tokens.forEach(function (t) {
        if (t.cardId === cardId) applyCardData(tx, s, t, info);
      });
    });
  }
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, changed: changed, cardId: cardId, name: info.name, users: users, synced: (!sameMeta ? users : 0), info: info };
};

// ---------- 命中判定 ----------
// 工具的方形范围只负责给出一块地图坐标矩形；这里只改被判定棋子的 hitMark（'hit' / 'miss' / null）。
// 不清除范围外的旧标记；回避值不是有效数字的棋子不参与比较，原标记保持不变。
// 可选的第 3 个参数是阵营目标过滤器 { factionId, invert }：只判定该阵营（invert 为真时避开它），被过滤的棋子原标记不动。
function factionFiltered(targets, filter) {
  const factionId = filter && typeof filter.factionId === 'string' ? filter.factionId : '';
  if (!factionId) return { ok: true, targets: targets, filtered: 0 };
  const p = App.project();
  if (!Schema.factionOf(p, factionId)) return { ok: false, targets: [], filtered: 0 };
  const kept = targets.filter(function (t) { return (Schema.tokenFactionId(p, t) === factionId) !== !!filter.invert; });
  return { ok: true, targets: kept, filtered: targets.length - kept.length };
}
Actions.judgeHit = function (hitValue, square, filter) {
  const scene = App.scene();
  const fail = function (reason) {
    return { ok: false, reason: reason, total: 0, judged: 0, hit: 0, miss: 0, missing: [], filtered: 0, changed: false };
  };
  if (!scene || !square) return fail('no-scene');
  if (!Number.isInteger(hitValue)) return fail('invalid-hit');
  const picked = factionFiltered(Tools.hitTargets(scene, square), filter);
  if (!picked.ok) return fail('invalid-faction');
  const targets = picked.targets;
  const tx = History.tx('命中判定');
  let hit = 0, miss = 0;
  const missing = [];
  targets.forEach(function (t) {
    if (!U.isNum(t.data.evasion)) { missing.push(t.base.name || '未命名棋子'); return; }
    const mark = hitValue >= t.data.evasion ? 'hit' : 'miss';
    if (mark === 'hit') hit++; else miss++;
    if (t.data.hitMark !== mark) tx.set(['scene:' + scene.id, 'token:' + t.id, 'data', 'hitMark'], mark);
  });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, total: targets.length, judged: hit + miss, hit: hit, miss: miss, missing: missing, filtered: picked.filtered, changed: changed };
};
// 手动清除：只清当前场景全部棋子的命中 / 未命中标记，其他字段不动；整批一条可撤销历史。
Actions.clearHitMarks = function () {
  const scene = App.scene();
  if (!scene) return { ok: false, reason: 'no-scene', cleared: 0, changed: false };
  const marked = scene.tokens.filter(function (t) { return t.data.hitMark === 'hit' || t.data.hitMark === 'miss'; });
  if (!marked.length) return { ok: true, cleared: 0, changed: false };
  const tx = History.tx('清除命中标记');
  marked.forEach(function (t) { tx.set(['scene:' + scene.id, 'token:' + t.id, 'data', 'hitMark'], null); });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, cleared: marked.length, changed: changed };
};

// ---------- 伤害判定 ----------
// 一次伤害分两种存放方式，两者都与 hitMark 完全独立：
//   首条（token.data.damageMark）：点击判定时按当时抗性算好净值并冻结，处理时不再应用抗性。
//   队列（token.data.damageQueue）：已有首条的棋子再次被判时，只把“原始伤害值 + 类型 + 本次忽视抗性”追加到队尾，
//     抗性留到“处理伤害”时逐条重算——前一条结算后池余额与附带抗性可能已经变化。
// 两者共用 Schema.netDamage 这一条公式，只是读取抗性的时机不同。
// 可选的第 4 个参数“忽视抗性”只在这条公式后把每种类型的正抗性减去该非负整数（下限 0，负抗性原样保留）。
// 可选的第 5 个参数是阵营目标过滤器 { factionId, invert }，规则与命中判定相同。
// 可选的第 6 个参数是伤害倍率 { attack, defense, rounding }：攻击倍率在抗性前、防御倍率在抗性后，均只乘伤害值。

// 判定参数校验：返回错误原因或 null。整次点击要么全部写入，要么什么都不写。
function damageParamError(damageValue, damageTypes, ignoreResistance) {
  if (!Number.isSafeInteger(damageValue) || damageValue < 0) return 'invalid-damage';
  const types = damageTypesOf(damageTypes);
  if (types.length < 1 || types.length > 2 || types.some(function (id) { return !Schema.RESISTANCE_TYPE_MAP[id]; })) return 'invalid-type';
  if (new Set(types).size !== types.length) return 'duplicate-type';
  // 忽视抗性可省略（按 0）；只接受非负安全整数，负数 / 小数 / 非数字一律拒绝，不写任何标记。
  const ignore = damageIgnoreOf(ignoreResistance);
  if (!Number.isSafeInteger(ignore) || ignore < 0) return 'invalid-ignore';
  return null;
}
function damageTypesOf(damageTypes) {
  return Array.isArray(damageTypes) ? damageTypes.filter(function (v) { return v !== null && v !== undefined && v !== ''; }) : [];
}
function damageIgnoreOf(ignoreResistance) {
  return ignoreResistance === undefined || ignoreResistance === null ? 0 : ignoreResistance;
}
function damageScaleError(scale) {
  if (scale === undefined || scale === null) return null;
  if (!scale || typeof scale !== 'object' || Array.isArray(scale)) return 'invalid-scale';
  if (Schema.damageMultiplierHundredths(scale.attack === undefined ? 1 : scale.attack) === null) return 'invalid-attack';
  if (Schema.damageMultiplierHundredths(scale.defense === undefined ? 1 : scale.defense) === null) return 'invalid-defense';
  const rounding = scale.rounding === undefined ? 'floor' : scale.rounding;
  if (rounding !== 'floor' && rounding !== 'ceil') return 'invalid-rounding';
  return null;
}
// 是否已有首条（净值为 0 的 ZERO 首条也算）。
function hasDamageHead(t) {
  return Number.isSafeInteger(t.data.damageMark) && t.data.damageMark >= 0;
}
// 把一次伤害的净值依次交给护盾、装甲、生命值；池在本次结算中从正数扣到 0 时清除全部附带抗性。
// 写入立即生效（History.tx.set 直接改工程数据），所以后一条队列项读到的是前一条结算后的余额与抗性。
// 当前生命值为空时按 0 起扣，允许扣成负数；净值为 0 时不碰任何一层。
function applyDamageAmount(tx, t, prefix, amount) {
  const out = { shield: 0, armor: 0, hp: 0, depleted: [] };
  if (!(amount > 0)) return out;
  let remain = amount;
  Schema.POOL_TYPES.forEach(function (pool) {
    if (remain <= 0) return;
    const raw = t.data[pool.field];
    const before = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
    if (before <= 0) return;
    const take = Math.min(before, remain);
    const after = before - take;
    tx.set(prefix.concat([pool.field]), after);
    out[pool.id] += take;
    remain -= take;
    if (after === 0) {
      tx.set(prefix.concat([pool.resField]), Schema.defaultPoolResistances());
      out.depleted.push(pool.id);
    }
  });
  if (remain > 0) {
    const before = U.isNum(t.data.hpCurrent) ? t.data.hpCurrent : 0;
    tx.set(prefix.concat(['hpCurrent']), before - remain);
    out.hp = remain;
  }
  return out;
}

Actions.judgeDamage = function (damageValue, damageTypes, square, ignoreResistance, filter, scaleArg) {
  const scene = App.scene();
  const fail = function (reason, extra) {
    return Object.assign({ ok: false, reason: reason, total: 0, marked: 0, head: 0, queued: 0, damaged: 0, zero: 0, totalDamage: 0, queuedDamage: 0,
      queueFull: 0, types: [], ignoreResistance: 0, attackMultiplier: 1, defenseMultiplier: 1, rounding: 'floor', filtered: 0, changed: false }, extra || {});
  };
  if (!scene || !square) return fail('no-scene');
  const paramError = damageParamError(damageValue, damageTypes, ignoreResistance);
  if (paramError) return fail(paramError);
  const scaleError = damageScaleError(scaleArg);
  if (scaleError) return fail(scaleError);
  const scale = Schema.normalizeDamageScale(scaleArg);
  if (!scale) return fail('invalid-scale');
  const types = damageTypesOf(damageTypes), ignore = damageIgnoreOf(ignoreResistance);
  const picked = factionFiltered(Tools.areaTargets(scene, square), filter);
  if (!picked.ok) return fail('invalid-faction');
  const targets = picked.targets;
  // 队列已满的棋子：整次点击拒绝，不写任何标记、不写历史（与“参数非法就整次拒绝”一致）。
  const full = targets.filter(function (t) { return hasDamageHead(t) && Schema.damageQueueOf(t).length >= Schema.DAMAGE_QUEUE_MAX; });
  if (full.length) return fail('queue-full', { total: targets.length, queueFull: full.length, types: types.slice(), ignoreResistance: ignore,
    attackMultiplier: scale.attackHundredths / 100, defenseMultiplier: scale.defenseHundredths / 100, rounding: scale.rounding, filtered: picked.filtered });
  // 倍率折算与现有抗性 / 首条冻结组合成结果，先全部算完再开事务：
  // 任一目标溢出或倍率非法时整次点击不写任何标记、队列或历史。
  const attackValue = targets.length ? Schema.scaleDamageAmount(damageValue, scale.attackHundredths, scale.rounding) : damageValue;
  if (attackValue === null) return fail('damage-overflow', { total: targets.length, types: types.slice(), ignoreResistance: ignore,
    attackMultiplier: scale.attackHundredths / 100, defenseMultiplier: scale.defenseHundredths / 100, rounding: scale.rounding, filtered: picked.filtered });
  const plans = [];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (!hasDamageHead(t)) {
      const applied = Schema.damageWithScale(t, damageValue, types, ignore, scale);
      if (!applied) return fail('damage-overflow', { total: targets.length, types: types.slice(), ignoreResistance: ignore,
        attackMultiplier: scale.attackHundredths / 100, defenseMultiplier: scale.defenseHundredths / 100, rounding: scale.rounding, filtered: picked.filtered });
      plans.push({ t: t, kind: 'head', net: applied.net });
    } else {
      // 队列项稍后按当时抗性重算；提交时至少确认当前抗性下的防御倍率结果可表示，避免必然溢出的入队。
      const afterResistance = Math.max(0, attackValue - Schema.damageResistance(t, types, ignore));
      if (Schema.scaleDamageAmount(afterResistance, scale.defenseHundredths, scale.rounding) === null) {
        return fail('damage-overflow', { total: targets.length, types: types.slice(), ignoreResistance: ignore,
          attackMultiplier: scale.attackHundredths / 100, defenseMultiplier: scale.defenseHundredths / 100, rounding: scale.rounding, filtered: picked.filtered });
      }
      const rawEntry = { value: damageValue, types: types.slice(), ignore: ignore };
      if (scale.attackHundredths !== 100) rawEntry.attackMultiplier = scale.attackHundredths / 100;
      if (scale.defenseHundredths !== 100) rawEntry.defenseMultiplier = scale.defenseHundredths / 100;
      if (scale.rounding !== 'floor') rawEntry.rounding = scale.rounding;
      plans.push({ t: t, kind: 'queue', entry: Schema.normalizeDamageQueueEntry(rawEntry) });
    }
  }
  const tx = History.tx('伤害判定');
  let head = 0, queued = 0, damaged = 0, zero = 0, totalDamage = 0, queuedDamage = 0;
  plans.forEach(function (plan) {
    const t = plan.t;
    const prefix = ['scene:' + scene.id, 'token:' + t.id, 'data'];
    if (plan.kind === 'head') {
      // 无首条：按当前有效抗性、攻击 / 防御倍率算出净值并冻结（结果未变不写历史）。
      const net = plan.net;
      if (net > 0) { damaged++; totalDamage += net; } else zero++;
      if (t.data.damageMark !== net) tx.set(prefix.concat(['damageMark']), net);
      head++;
    } else {
      // 已有首条：追加原始值、类型、忽视抗性与非默认倍率 / 取整快照；抗性和防御倍率都留到处理时结算。
      tx.set(prefix.concat(['damageQueue']), Schema.damageQueueOf(t).concat([plan.entry]));
      queued++; queuedDamage += damageValue;
    }
  });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, total: targets.length, marked: targets.length, head: head, queued: queued, damaged: damaged, zero: zero, totalDamage: totalDamage,
    queuedDamage: queuedDamage, queueFull: 0, types: types.slice(), ignoreResistance: ignore,
    attackMultiplier: scale.attackHundredths / 100, defenseMultiplier: scale.defenseHundredths / 100, rounding: scale.rounding,
    filtered: picked.filtered, changed: changed };
};
// 处理当前场景全部待处理伤害。每枚棋子先扣首条（冻结净值，不再应用抗性），再按队列顺序逐条结算：
// 每一条都用“此刻”的有效抗性与提交时记录的倍率、取整方式重算净值（上一条已经写入余额与附带抗性），再依次扣护盾、装甲、生命值。
// 棋子中途死亡后剩余条目照常结算（HP 可以继续变负）；净值为 0 的条目只记录、不碰任何一层。
// 整批（余额、抗性清除、HP、首条与队列）是一条可撤销历史；details 逐条记录结算过程，供“处理明细”显示。
Actions.processDamage = function () {
  const scene = App.scene();
  const base = { ok: false, reason: 'no-scene', processed: 0, totalDamage: 0, hpDamage: 0, shieldAbsorbed: 0, armorAbsorbed: 0, depletedPools: [], queued: 0, details: [], changed: false };
  if (!scene) return base;
  const marked = scene.tokens.filter(function (t) {
    return hasDamageHead(t) || Schema.damageQueueOf(t).length > 0;
  });
  if (!marked.length) return Object.assign({}, base, { ok: true });
  const tx = History.tx('处理伤害');
  let totalDamage = 0, hpDamage = 0, queued = 0;
  const absorbed = { shield: 0, armor: 0 }, depletedPools = [], details = [];
  marked.forEach(function (t) {
    const prefix = ['scene:' + scene.id, 'token:' + t.id, 'data'];
    const rows = [];
    const settle = function (row, amount) {
      const r = applyDamageAmount(tx, t, prefix, amount);
      absorbed.shield += r.shield; absorbed.armor += r.armor; hpDamage += r.hp;
      r.depleted.forEach(function (id) {
        depletedPools.push({ id: t.id, name: t.base.name, pool: id, label: Schema.POOL_TYPE_MAP[id].label });
      });
      row.shield = r.shield; row.armor = r.armor; row.hp = r.hp; row.depleted = r.depleted;
      rows.push(row);
    };
    if (hasDamageHead(t)) {
      const amount = t.data.damageMark;
      if (amount > 0) totalDamage += amount;
      settle({ kind: 'head', index: 0, types: [], value: null, ignore: 0, resist: null, net: amount }, amount);
      tx.set(prefix.concat(['damageMark']), null);
    }
    const queue = Schema.damageQueueOf(t);
    queue.forEach(function (entry, i) {
      const types = Array.isArray(entry && entry.types) ? entry.types.filter(function (id) { return !!Schema.RESISTANCE_TYPE_MAP[id]; }) : [];
      const value = entry ? entry.value : null, ignore = entry ? entry.ignore : null;
      // 非法项只会来自手改数据：跳过，不结算、不计数。
      if (!Number.isSafeInteger(value) || value < 0 || !types.length || types.length > 2) return;
      const ignoreValue = Number.isSafeInteger(ignore) && ignore >= 0 ? ignore : 0;
      const scale = Schema.damageQueueEntryScale(entry);
      const applied = scale ? Schema.damageWithScale(t, value, types, ignoreValue, scale) : null;
      // 归一化后不会出现非法倍率；如果旧手改数据或中间极端数值无法表示，则像损坏条目一样跳过。
      if (!applied) return;
      const resist = applied.resist;
      const net = applied.net;
      if (net > 0) totalDamage += net;
      queued++;
      const row = { kind: 'queue', index: i + 1, types: types.slice(), value: value, ignore: ignoreValue, resist: resist, net: net };
      if (entry.attackMultiplier !== undefined) row.attackMultiplier = entry.attackMultiplier;
      if (entry.defenseMultiplier !== undefined) row.defenseMultiplier = entry.defenseMultiplier;
      if (entry.rounding !== undefined) row.rounding = entry.rounding;
      settle(row, net);
    });
    if (queue.length) tx.set(prefix.concat(['damageQueue']), []);
    details.push({ id: t.id, name: t.base.name, rows: rows });
  });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, processed: marked.length, totalDamage: totalDamage, hpDamage: hpDamage,
    shieldAbsorbed: absorbed.shield, armorAbsorbed: absorbed.armor, depletedPools: depletedPools, queued: queued, details: details, changed: changed };
};
// 手动清除：只清当前场景全部棋子的首条与队列（含隐藏 / 死亡棋子上残留的），不扣生命值。
// 与命中标记的清除互不影响；整批一条可撤销历史。
Actions.clearDamageMarks = function () {
  const scene = App.scene();
  if (!scene) return { ok: false, reason: 'no-scene', cleared: 0, clearedQueue: 0, changed: false };
  const marked = scene.tokens.filter(function (t) {
    return hasDamageHead(t) || Schema.damageQueueOf(t).length > 0;
  });
  if (!marked.length) return { ok: true, cleared: 0, clearedQueue: 0, changed: false };
  const tx = History.tx('清除伤害标记');
  let clearedQueue = 0;
  marked.forEach(function (t) {
    const prefix = ['scene:' + scene.id, 'token:' + t.id, 'data'];
    tx.set(prefix.concat(['damageMark']), null);
    const queue = Schema.damageQueueOf(t);
    if (queue.length) { tx.set(prefix.concat(['damageQueue']), []); clearedQueue += queue.length; }
  });
  const changed = tx.commit();
  if (changed) App.changed();
  return { ok: true, cleared: marked.length, clearedQueue: clearedQueue, changed: changed };
};
// 待结算的伤害（首条与队列）属于“这枚棋子此刻的现场状态”：创建副本、复制粘贴、复制场景都不带过去；
// 剪切后的第一次粘贴视为移动同一枚棋子，保留。
function stripPendingDamage(token) {
  if (token && token.data) { token.data.damageMark = null; token.data.damageQueue = []; }
  return token;
}
Actions.stripPendingDamage = stripPendingDamage;

// ---------- 棋子数据表顺序 ----------
// 表格顺序由 token.data.initiativeOrder 决定；该字段是内部状态，只由下面两个操作维护，不再显示为列。
Actions.sortedTokens = function (scene) {
  return scene.tokens.map(function (t, i) { return { t: t, i: i }; }).sort(function (a, b) {
    const oa = a.t.data.initiativeOrder, ob = b.t.data.initiativeOrder;
    const ha = U.isNum(oa), hb = U.isNum(ob);
    if (ha && hb && oa !== ob) return oa - ob;
    if (ha !== hb) return ha ? -1 : 1;
    return a.i - b.i;
  }).map(function (x) { return x.t; });
};
Actions.sortByInitiative = function () {
  const scene = App.scene();
  if (!scene) return;
  const order = scene.tokens.map(function (t, i) { return { t: t, i: i }; }).sort(function (a, b) {
    const va = a.t.data.initiative, vb = b.t.data.initiative;
    const na = U.isNum(va), nb = U.isNum(vb);
    if (na && nb && va !== vb) return vb - va;   // 先攻值高者在前
    if (na !== nb) return na ? -1 : 1;           // 未填先攻值的排在后面
    return a.i - b.i;
  });
  const tx = History.tx('按先攻值排序');
  order.forEach(function (o, idx) {
    if (o.t.data.initiativeOrder !== idx + 1) tx.set(['scene:' + scene.id, 'token:' + o.t.id, 'data', 'initiativeOrder'], idx + 1);
  });
  const changed = tx.commit();
  App.changed();
  if (!changed) UI.toast('当前已经是按先攻值排序的顺序');
};
// 手动调整先攻顺序：只改表格顺序，不移动地图上的棋子
Actions.moveOrder = function (id, dir) {
  const scene = App.scene();
  if (!scene) return;
  const rows = Actions.sortedTokens(scene);
  const i = rows.findIndex(function (t) { return t.id === id; }), j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  const seq = rows.slice(), tmp = seq[i];
  seq[i] = seq[j]; seq[j] = tmp;
  const tx = History.tx('调整先攻顺序');
  seq.forEach(function (t, k) {
    if (t.data.initiativeOrder !== k + 1) tx.set(['scene:' + scene.id, 'token:' + t.id, 'data', 'initiativeOrder'], k + 1);
  });
  tx.commit();
  App.changed();
};
// 一键清空当前场景所有棋子的先攻值（用于重新安排先攻）。只清 initiative；内部先攻顺序仍保留，
// 之后可以用“按先攻值排序”重新排，或继续用 ↑ ↓ 手动调整。整批修改记为同一条可撤销历史。
Actions.clearInitiatives = function () {
  const scene = App.scene();
  if (!scene) return false;
  const tx = History.tx('清空先攻值');
  let n = 0;
  scene.tokens.forEach(function (t) {
    if (U.isNum(t.data.initiative)) {
      tx.set(['scene:' + scene.id, 'token:' + t.id, 'data', 'initiative'], null);
      n++;
    }
  });
  const changed = tx.commit();
  App.changed();
  if (!changed) { UI.toast('当前场景的棋子本来就没有先攻值'); return false; }
  UI.toast('已清空 ' + n + ' 枚棋子的先攻值（可撤销）', 'ok');
  return true;
};

// ---------- 回合 / 轮次追踪 ----------
// 战斗进度在 scene.combat（见 Schema.newCombat）：随场景保存、导出、导入，但不进入撤销历史，也不改任何棋子数据。
// 顺序以数据表当前行顺序（Actions.sortedTokens）为准；明确死亡（App.isDead）的棋子自动跳过；
// 突袭轮只有该阵营的棋子参战。选区与当前回合角色互不影响：这里从不调用 App.select。
function combatOf(scene) {
  if (!scene.combat) scene.combat = Schema.newCombat();
  return scene.combat;
}
function combatMarks(c) { return c.rounds[c.rounds.length - 1]; }   // 当前轮的标记
function combatFactionOf(c) { return c.surpriseIndex >= 0 ? c.surprise[c.surpriseIndex] : null; }
// 本轮的完整顺序（含死亡棋子）；突袭轮只取该阵营
Actions.combatOrder = function (scene, factionId) {
  const p = App.project();
  return Actions.sortedTokens(scene).filter(function (t) { return !factionId || Schema.tokenFactionId(p, t) === factionId; });
};
// 本轮参战棋子：顺序里排除明确死亡的棋子
Actions.combatParticipants = function (scene, factionId) {
  return Actions.combatOrder(scene, factionId).filter(function (t) { return !App.isDead(t); });
};
// 从 tokenId 之后（tokenId 为空时从最前面）起找第一枚参战棋子；skipped 是途中被跳过的死亡棋子
function combatNextAfter(order, tokenId) {
  const skipped = [];
  for (let i = (tokenId ? order.findIndex(function (t) { return t.id === tokenId; }) : -1) + 1; i < order.length; i++) {
    if (!App.isDead(order[i])) return { next: order[i], skipped: skipped };
    skipped.push(order[i]);
  }
  return { next: null, skipped: skipped };
}
function combatEnter(c, token, step) {
  c.tokenId = token.id; c.step = step;
  const entered = combatMarks(c).entered;
  if (entered.indexOf(token.id) < 0) entered.push(token.id);
}
// 把持久状态对齐到视图：视图可能已经把“消失的当前回合角色”顺延成别的棋子或轮结束
function combatSync(c, v) {
  c.step = v.step; c.tokenId = v.tokenId; c.round = v.round; c.surpriseIndex = v.surpriseIndex;
  if (v.tokenId && combatMarks(c).entered.indexOf(v.tokenId) < 0) combatMarks(c).entered.push(v.tokenId);
}
function combatCommit() {
  App.markDirty();   // 进度随场景自动保存
  UI.renderTable();  // 控制条、行标记，以及当前回合行的滚动
}
function combatToastSkipped(skipped) {
  if (!skipped.length) return;
  UI.toast('已自动跳过 ' + skipped.length + ' 枚死亡棋子：' + skipped.map(function (t) { return t.base.name; }).join('、'));
}
// 当前进度的不改动视图：active / step / round / surpriseIndex / surprise / acted / entered / factionId /
// token（当前回合角色）/ tokenId / reentered（本轮已行动过却又进入）/ shifted（当前回合角色已不在本轮，已顺延）
Actions.combatView = function (scene) {
  const c = combatOf(scene), marks = combatMarks(c);
  const v = { active: c.active, step: c.step, round: c.round, surpriseIndex: c.surpriseIndex, surprise: c.surprise.slice(),
    acted: marks.acted.slice(), entered: marks.entered.slice(), factionId: null, token: null, tokenId: c.tokenId, reentered: false, shifted: false };
  if (!v.active) return v;
  v.factionId = combatFactionOf(c);
  if (Schema.COMBAT_TURN_STEPS.indexOf(v.step) >= 0) {
    const order = Actions.combatOrder(scene, v.factionId);
    let t = v.tokenId ? order.find(function (x) { return x.id === v.tokenId; }) : null;
    if (!t) {
      // 当前回合角色已不在本轮顺序里（被删除、改了阵营等）：顺延到本轮还没进入过的第一枚参战棋子，没有则视为轮结束
      const entered = new Set(v.entered);
      t = order.find(function (x) { return !App.isDead(x) && !entered.has(x.id); }) || null;
      v.shifted = true;
      v.step = t ? 'turn-start' : 'round-end';
    }
    v.token = t; v.tokenId = t ? t.id : null;
    v.reentered = !!t && v.acted.indexOf(t.id) >= 0;
  } else v.tokenId = null;
  return v;
};
// 轮次显示名：常规轮是“第N轮”，突袭轮是“突袭轮·阵营名”
Actions.combatRoundLabel = function (v) {
  if (!v.active) return '未开始';
  if (v.surpriseIndex >= 0) {
    const f = Schema.factionOf(App.project(), v.factionId);
    return '突袭轮·' + (f ? f.name : '未知阵营');
  }
  return '第' + v.round + '轮';
};
// 本轮还没有行动过的参战棋子（死亡棋子不参战，不计入）
Actions.combatPending = function (scene, v) {
  v = v || Actions.combatView(scene);
  if (!v.active) return [];
  const acted = new Set(v.acted);
  return Actions.combatParticipants(scene, v.factionId).filter(function (t) { return !acted.has(t.id); });
};
// “下一阶段”：回合开始 → 回合过程 → 回合结束 →（完成回合，记本轮已行动）下一枚棋子的回合开始；
// 轮开始提示 → 本轮第一位；轮结束提示 → 清空本轮标记并进入下一轮的轮开始提示。
Actions.combatAdvance = function () {
  const scene = App.scene();
  if (!scene) return null;
  const c = combatOf(scene), v = Actions.combatView(scene);
  if (!v.active) return null;
  combatSync(c, v);
  const marks = combatMarks(c);
  if (v.step === 'round-start' || v.step === 'turn-end') {
    const done = v.step === 'turn-end' ? v.tokenId : null;
    if (done && marks.acted.indexOf(done) < 0) marks.acted.push(done);
    const r = combatNextAfter(Actions.combatOrder(scene, v.factionId), done);
    if (r.next) combatEnter(c, r.next, 'turn-start'); else { c.step = 'round-end'; c.tokenId = null; }
    combatToastSkipped(r.skipped);
  } else if (v.step === 'turn-start') c.step = 'turn-process';
  else if (v.step === 'turn-process') c.step = 'turn-end';
  else if (v.step === 'round-end') {
    c.rounds.push({ acted: [], entered: [] });   // 新一轮：标记清零，上一轮的标记留在栈里供“上一位”跨轮回退
    if (c.rounds.length > Schema.COMBAT_ROUNDS_MAX) c.rounds.shift();
    if (v.surpriseIndex >= 0) {
      if (v.surpriseIndex + 1 < c.surprise.length) c.surpriseIndex = v.surpriseIndex + 1;
      else { c.surpriseIndex = -1; c.round = 1; }
    } else c.round = Math.min(Schema.COMBAT_ROUND_MAX, v.round + 1);
    c.step = 'round-start'; c.tokenId = null;
  }
  combatCommit();
  return Actions.combatView(scene);
};
// “跳过回合”：不完成当前回合，直接进入下一枚棋子的回合开始阶段；不记“本轮已行动”。
Actions.combatSkip = function () {
  const scene = App.scene();
  if (!scene) return null;
  const c = combatOf(scene), v = Actions.combatView(scene);
  if (!v.active || Schema.COMBAT_TURN_STEPS.indexOf(v.step) < 0) return null;
  combatSync(c, v);
  const r = combatNextAfter(Actions.combatOrder(scene, v.factionId), v.tokenId);
  if (r.next) combatEnter(c, r.next, 'turn-start'); else { c.step = 'round-end'; c.tokenId = null; }
  combatToastSkipped(r.skipped);
  combatCommit();
  return Actions.combatView(scene);
};
function combatRoundDesc(c) {
  return c.surpriseIndex >= 0 ? { surprise: true, index: c.surpriseIndex, round: c.round } : { surprise: false, index: -1, round: c.round };
}
function combatPrevRound(c, desc) {
  if (desc.surprise) return desc.index > 0 ? { surprise: true, index: desc.index - 1, round: desc.round } : null;
  if (desc.round > 1) return { surprise: false, index: -1, round: desc.round - 1 };
  return c.surprise.length ? { surprise: true, index: c.surprise.length - 1, round: desc.round } : null;
}
// “上一位”：本轮里当前角色之前最近的参战棋子；本轮没有就跨回上一轮的最后一位。返回 { token, desc, cross } 或 null
Actions.combatPrevious = function (scene) {
  const c = combatOf(scene), v = Actions.combatView(scene);
  if (!v.active) return null;
  let desc = combatRoundDesc(c), order = Actions.combatOrder(scene, desc.surprise ? c.surprise[desc.index] : null);
  // 回合阶段从当前角色往前找；轮结束提示回到本轮最后一位；轮开始提示没有“本轮的前一位”，直接跨回上一轮
  let pos = v.tokenId ? order.findIndex(function (t) { return t.id === v.tokenId; }) : (v.step === 'round-start' ? 0 : order.length);
  for (let cross = false; ; cross = true) {
    for (let i = pos - 1; i >= 0; i--) if (!App.isDead(order[i])) return { token: order[i], desc: desc, cross: cross };
    desc = combatPrevRound(c, desc);
    if (!desc) return null;
    order = Actions.combatOrder(scene, desc.surprise ? c.surprise[desc.index] : null);
    pos = order.length;
  }
};
// “上一位”：回到上一枚棋子的回合开始阶段；跨轮时弹回上一轮的标记快照。不写撤销历史。
Actions.combatBack = function () {
  const scene = App.scene();
  if (!scene) return null;
  const c = combatOf(scene), v = Actions.combatView(scene);
  const prev = v.active ? Actions.combatPrevious(scene) : null;
  if (!prev) return null;
  combatSync(c, v);
  if (prev.cross && c.rounds.length > 1) c.rounds.pop();
  c.surpriseIndex = prev.desc.surprise ? prev.desc.index : -1;
  c.round = prev.desc.round;
  combatEnter(c, prev.token, 'turn-start');
  combatCommit();
  return Actions.combatView(scene);
};
// “进回合”：把回合指针直接移到指定棋子并进入它的回合开始阶段。
// 只移动指针：不记“本轮已行动”、不改轮次、不动任何标记（等价于连点“跳过 / 上一位”直达），也不写撤销历史。
// 未开战、停在轮首尾提示、棋子已死亡、或突袭轮里点了其他阵营的棋子时拒绝。
Actions.combatEnterToken = function (tokenId) {
  const scene = App.scene();
  if (!scene) return { ok: false, reason: 'no-scene' };
  const c = combatOf(scene), v = Actions.combatView(scene);
  if (!v.active) return { ok: false, reason: 'not-active' };
  if (Schema.COMBAT_TURN_STEPS.indexOf(v.step) < 0) return { ok: false, reason: 'round-prompt', step: v.step };
  const t = scene.tokens.find(function (x) { return x.id === tokenId; });
  if (!t) return { ok: false, reason: 'not-found' };
  if (App.isDead(t)) return { ok: false, reason: 'dead', token: t };
  if (v.factionId && Schema.tokenFactionId(App.project(), t) !== v.factionId) return { ok: false, reason: 'surprise-faction', token: t, factionId: v.factionId };
  if (v.tokenId === t.id) return { ok: false, reason: 'already', token: t };
  combatSync(c, v);
  combatEnter(c, t, 'turn-start');
  combatCommit();
  const view = Actions.combatView(scene);
  return { ok: true, token: t, view: view, reentered: view.reentered };
};
// 当前回合角色已不在本轮顺序里（被删除、改了阵营等）时，把持久状态对齐到视图：顺延后的棋子或轮结束。
// 只修状态、不改界面；调用方随后都会刷新界面（App.ensureValid 在删除 / 撤销 / 打开工程之后调用）。
Actions.combatRepair = function () {
  const scene = App.scene();
  if (!scene) return false;
  const c = combatOf(scene), v = Actions.combatView(scene);
  if (!v.shifted) return false;
  combatSync(c, v);
  App.markDirty();
  return true;
};
// 开始战斗：先进行已添加的突袭轮（按添加先后），再进入第1轮；没有可行动的棋子时拒绝开始。
Actions.combatStart = function () {
  const scene = App.scene();
  if (!scene) return { ok: false, reason: 'no-scene' };
  const c = combatOf(scene);
  if (c.active) return { ok: false, reason: 'active' };
  if (!Actions.combatParticipants(scene, null).length) return { ok: false, reason: 'no-tokens' };
  c.active = true; c.step = 'round-start'; c.tokenId = null; c.rounds = [{ acted: [], entered: [] }];
  if (c.surprise.length) { c.surpriseIndex = 0; c.round = 0; } else { c.surpriseIndex = -1; c.round = 1; }
  combatCommit();
  return { ok: true };
};
// 结束战斗：轮次、回合进度、行动标记和突袭轮全部回到未开始。
Actions.combatEnd = function () {
  const scene = App.scene();
  if (!scene || !scene.combat || !scene.combat.active) return false;
  scene.combat = Schema.newCombat();
  combatCommit();
  return true;
};
// 突袭轮只能在开战前增减：每个阵营最多一次，按添加先后进行；该阵营在当前场景要有可行动的棋子。
Actions.combatAddSurprise = function (factionId) {
  const scene = App.scene(), p = App.project();
  if (!scene || !p) return { ok: false, reason: 'no-scene' };
  const c = combatOf(scene), faction = Schema.factionOf(p, factionId);
  if (c.active) return { ok: false, reason: 'active' };
  if (!faction) return { ok: false, reason: 'invalid-faction' };
  if (c.surprise.indexOf(faction.id) >= 0) return { ok: false, reason: 'duplicate', faction: faction };
  if (!Actions.combatParticipants(scene, faction.id).length) return { ok: false, reason: 'no-tokens', faction: faction };
  c.surprise.push(faction.id);
  combatCommit();
  return { ok: true, faction: faction };
};
Actions.combatRemoveSurprise = function (factionId) {
  const scene = App.scene();
  if (!scene) return false;
  const c = combatOf(scene), i = c.surprise.indexOf(factionId);
  if (c.active || i < 0) return false;
  c.surprise.splice(i, 1);
  combatCommit();
  return true;
};

// ---------- 战争迷雾 ----------
Actions.ensureFog = function () {
  const scene = App.scene();
  if (scene && Fog.ensure(scene)) Render.invalidateFog();
};
Actions.setFogEnabled = function (v) {
  const scene = App.scene();
  if (!scene) return;
  scene.fog.enabled = !!v;
  Render.invalidateFog();
  App.changed();
};
Actions.fogAll = function (covered) {
  const scene = App.scene();
  if (!scene) return;
  const f = scene.fog, tx = History.tx(covered ? '迷雾全部遮盖' : '迷雾全部揭示');
  resizeFogTx(tx, scene);
  const next = new Uint8Array(f.cols * f.rows);
  if (covered) next.fill(1);
  const changed = tx.set(['scene:' + scene.id, 'fog', 'cells'], next).commit();
  f.enabled = true;
  Render.invalidateFog();
  App.changed();
  UI.toast(changed ? (covered ? '已全部遮盖' : '已全部揭示') : (covered ? '地图已经是全部遮盖状态' : '地图已经是全部揭示状态'));
};
Actions.fogStrokeStart = function () {
  const scene = App.scene();
  Actions.ensureFog();
  return { before: U.clone(scene.fog.cells), changed: 0, lx: null, ly: null };
};
Actions.fogStrokePaint = function (stroke, mx, my) {
  const scene = App.scene(), covered = App.state.ui.fogMode === 'cover', d = App.state.ui.fogBrush;
  if (stroke.lx === null) stroke.changed += Fog.paint(scene, mx, my, d, covered);
  else stroke.changed += Fog.paintSegment(scene, stroke.lx, stroke.ly, mx, my, d, covered);
  stroke.lx = mx; stroke.ly = my;
  Render.invalidateFog();
  Render.requestDraw();
};
Actions.fogStrokeEnd = function (stroke) {
  if (!stroke || !stroke.changed) return;
  const scene = App.scene();
  History.tx(App.state.ui.fogMode === 'cover' ? '迷雾笔刷遮盖' : '迷雾笔刷揭示')
    .replace(['scene:' + scene.id, 'fog', 'cells'], stroke.before, scene.fog.cells).commit();
  App.changed();
};
Actions.fogStrokeCancel = function (stroke) {
  if (!stroke) return;
  const scene = App.scene();
  scene.fog.cells = stroke.before;
  Render.invalidateFog();
  Render.requestDraw();
};
