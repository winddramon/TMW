// 应用状态与启动：当前工程、选中对象、摄像机事件、自动保存。
App.state = {
  project: null, index: [], selection: null, selected: [],
  ui: {
    fogMode: 'reveal', fogBrush: 3, tableExpanded: true,
    tableHeight: 232, tableManaOpen: false, tableResistOpen: false,
    pendingShape: { templateId: 'tpl_builtin_square' }, shapeParams: {}, shapeRotation: {}, tokenImageTarget: null,
    pendingTerrain: { texture: 'brick', tint: '#ffffff' },
    linePreset: 'none', lineSnap: 'vertex',   // 线条工具的预设（两端箭头）与新线条的吸附设置；只是界面状态
    snapMemo: {},   // 形状转成任意旋转前的吸附值：转回整直角时恢复；只在本次页面会话内有效，不写入工程
    marqueeFilter: { token: true, area: true, terrain: false }, distanceMap: 'off',
    hitValue: null, hitRange: 1,   // 命中工具的临时参数：切换工具保留，刷新后恢复为空 / 1
    hitInitiator: '',   // 命中工具的发起者：当前场景棋子 id；空字符串表示“不指定”，仅本次页面会话有效
    hitFaction: Schema.ENEMY_FACTION_ID, hitFactionInvert: false,   // 命中工具的阵营目标过滤器：默认只打“敌人”；空字符串表示不过滤
    damageValue: null, damageType: Schema.DEFAULT_DAMAGE_TYPE, damageType2: '', damageRange: 1,   // 伤害判定的临时参数：切换工具保留，刷新后复位；类型默认“物理”
    damageAttackPreset: '1', damageAttackMultiplier: 1,   // 攻击倍率：抗性前；自定义时 preset 为 custom，数值只存在本次页面会话
    damageDefensePreset: '1', damageDefenseMultiplier: 1, // 防御倍率：抗性后、护盾 / 装甲前
    damageRounding: 'floor',   // 两侧倍率共用的小数取整方式：floor 向下 / ceil 向上
    damageInitiator: '',   // 伤害工具的发起者：当前场景棋子 id；空字符串表示“不指定”，仅本次页面会话有效
    damageIgnore: false, damageIgnoreValue: null,   // “忽视抗性”勾选与数值：同样只是本次页面会话的临时参数
    damageFaction: Schema.ENEMY_FACTION_ID, damageFactionInvert: false   // 伤害工具的阵营目标过滤器：默认只打“敌人”；空字符串表示不过滤
  }
};
App.pings = [];
// rev 是当前工程的修改计数（每次 markDirty 加一），savedRev 是已经落盘的修订号（-1 表示从未落盘）。
// rev > savedRev 说明还有没写进存储的修改，切换 / 新建 / 导入前要靠它决定是否需要确认。
App.save = { timer: null, state: 'idle', lastAt: 0, notified: false, rev: 0, savedRev: 0 };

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

// 线条点击容差：离线段不超过“线宽的一半”和“6 屏幕像素”中较大的一个
App.lineContains = function (s, mx, my) {
  const px = 1 / Render.cam.scale, tol = Math.max(U.num(s.style && s.style.width, 2) / 2, 6) * px;
  return Shapes.lineDistance(s, mx, my) <= tol;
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
      if (s.kind === 'line') {   // 线条和形状共用同一个图层与层级，按 z 一起判断
        if (App.lineContains(s, mx, my)) return { type: 'shape', id: s.id };
        continue;
      }
      const f = Shapes.frame(App.project(), scene, s);
      if (!f) continue;
      const c = Shapes.cellAtPoint(f, mx, my);   // 任意旋转：先把点击位置反向转回占格坐标再查格
      if (Shapes.has(f.geo, c.cx, c.cy)) return { type: 'shape', id: s.id };
    }
    return null;
  };
  return hitShapes(false) || hitShapes(true);
};

App.select = function (type, id, opts) {
  App.setSelection(type ? [{ type: type, id: id }] : [], opts);
};
// selected 是多选的唯一数据源；selection 保留为选中项中的最后一个，兼容单对象面板和已有扩展接口。
App.setSelection = function (items, opts) {
  const scene = App.scene(), out = [], seen = new Set();
  (items || []).forEach(function (it) {
    if (!it || !it.type || !it.id) return;
    const key = it.type + ':' + it.id;
    if (seen.has(key)) return;
    const exists = scene && (it.type === 'token'
      ? scene.tokens.some(function (t) { return t.id === it.id; })
      : it.type === 'shape' && scene.shapes.some(function (s) { return s.id === it.id; }));
    if (!exists) return;
    seen.add(key);
    out.push({ type: it.type, id: it.id });
  });
  const cur = App.state.selected || [];
  const same = cur.length === out.length && cur.every(function (it, i) { return it.type === out[i].type && it.id === out[i].id; });
  App.state.selected = out;
  App.state.selection = out.length ? out[out.length - 1] : null;
  if (opts && opts.source === 'table' && out.length && out[out.length - 1].type === 'token') {
    const t = App.findToken(out[out.length - 1].id);
    if (t) {
      const s = Render.toScreen(t.base.x, t.base.y);
      if (s.x < 0 || s.y < 0 || s.x > Render.width || s.y > Render.height) Render.centerOn(t.base.x, t.base.y);
    }
  }
  Render.requestDraw();
  UI.syncSelection(same ? { source: opts && opts.source, right: false } : opts);
};
App.isSelected = function (type, id) {
  return (App.state.selected || []).some(function (it) { return it.type === type && it.id === id; });
};
App.itemLocked = function (type, item) {
  return !!item && (type === 'token' ? !!item.base.locked : !!item.locked);
};
App.selectedItems = function () {
  return (App.state.selected || []).map(function (it) {
    return { type: it.type, id: it.id, item: it.type === 'token' ? App.findToken(it.id) : App.findShape(it.id) };
  }).filter(function (it) { return !!it.item; });
};
// 对象在画布上的轴对齐外接范围（地图坐标）；形状按旋转后的紧凑外接框计算，线条取两个端点。
App.objectBounds = function (ref) {
  const scene = App.scene();
  if (!scene || !ref) return null;
  if (ref.type === 'token') {
    const t = App.findToken(ref.id);
    if (!t) return null;
    const r = App.tokenRadius(scene, t);
    return { minX: t.base.x - r, minY: t.base.y - r, maxX: t.base.x + r, maxY: t.base.y + r };
  }
  const s = App.findShape(ref.id);
  if (!s) return null;
  if (s.kind === 'line') {
    const ex = s.x + (s.dx || 0), ey = s.y + (s.dy || 0);
    return { minX: Math.min(s.x, ex), minY: Math.min(s.y, ey), maxX: Math.max(s.x, ex), maxY: Math.max(s.y, ey) };
  }
  const f = Shapes.frame(App.project(), scene, s);
  return f ? Shapes.rotatedBounds(f) : null;
};
App.boundsOfItems = function (refs) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  (refs || []).forEach(function (ref) {
    const b = App.objectBounds(ref);
    if (!b) return;
    if (b.minX < minX) minX = b.minX; if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX; if (b.maxY > maxY) maxY = b.maxY;
  });
  return minX === Infinity ? null : { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
};
// 框选只纳入当前图层可见、类型选项已勾选，并完整落在框内的对象。
App.marqueeSelects = function (ref) {
  const scene = App.scene(), f = App.state.ui.marqueeFilter;
  if (ref.type === 'token') {
    const t = App.findToken(ref.id);
    return !!(f.token && scene.view.tokens && t && t.base.visible);
  }
  const s = App.findShape(ref.id);
  if (!s || !f) return false;
  if (s.kind === 'terrain') return !!(f.terrain && scene.view.terrain !== false);
  return !!(f.area && scene.view.shapes);
};
App.marqueeHits = function (rect) {
  const scene = App.scene(), out = [];
  if (!scene || !rect) return out;
  const eps = 1e-6;
  const visit = function (type, id) {
    const ref = { type: type, id: id };
    if (!App.marqueeSelects(ref)) return;
    const b = App.objectBounds(ref);
    if (b && b.minX >= rect.minX - eps && b.maxX <= rect.maxX + eps && b.minY >= rect.minY - eps && b.maxY <= rect.maxY + eps) out.push(ref);
  };
  scene.tokens.forEach(function (t) { visit('token', t.id); });
  scene.shapes.forEach(function (s) { visit('shape', s.id); });
  return out;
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
  Render.pruneImageCache(App.scene());   // 统一入口：当前场景不再引用的图片（含解码中的）在这里淘汰
  Render.requestDraw();
  UI.renderToolbar();
  if (flags.left !== false) UI.renderLeft();
  if (flags.right !== false) UI.renderRight();
  if (flags.table !== false) UI.renderTable();
  if (UI.refreshCardLibrary) UI.refreshCardLibrary();   // 角色卡库弹窗开着时原地同步（新建 / 绑定 / 编辑 / 撤销等）
  if (UI.refreshFactionSettings) UI.refreshFactionSettings();   // 阵营设置弹窗开着时原地同步（改名 / 新增 / 撤销等）
  UI.updateStatus();
};
// 数据已修改：刷新界面并安排自动保存
App.changed = function (flags) {
  App.markDirty();
  App.refresh(flags);
};

// ---------- 自动保存 ----------
App.isDirty = function () { return App.save.rev > App.save.savedRev; };
App.markDirty = function () {
  App.save.rev++;
  App.save.state = 'saving';
  UI.updateSaveStatus();
  clearTimeout(App.save.timer);
  App.save.timer = setTimeout(function () { App.flushSave(); }, 600);
};
// 把当前工程写进存储；返回 true 表示已落盘，false 表示保存失败。
// 保存开始时就记下工程对象和修订号：保存期间可能已经切到别的工程，
// 迟到的旧工程保存不再改动当前工程的保存状态。
App.flushSave = async function () {
  clearTimeout(App.save.timer);
  App.save.timer = null;
  const p = App.project();
  if (!p) return true;
  const rev = App.save.rev;
  App.pruneAssets();
  p.updatedAt = new Date().toISOString();
  try {
    await Store.saveProject(p);
    Thumbs.onProjectSaved(p.id);
    await App.updateIndex(p);
    if (App.project() === p) {
      App.save.savedRev = Math.max(App.save.savedRev, rev);
      App.save.state = 'saved';
      App.save.lastAt = Date.now();
      App.save.notified = false;
    }
    return true;
  } catch (err) {
    console.error('[save] 失败：', err);
    if (App.project() === p) {
      App.save.state = 'failed';
      if (!App.save.notified) {
        App.save.notified = true;
        UI.toast(Store.mode === 'stale' ? '保存失败：本地数据库已被新版本页面关闭。请先“导出工程”备份，再刷新页面。' : '保存失败：浏览器本地存储空间不足或不可用。请尽快使用“导出工程”备份。', 'error', 9000);
      }
    }
    return false;
  } finally {
    UI.updateSaveStatus();
  }
};
App.updateIndex = async function (p) {
  const entry = { id: p.id, name: p.name, updatedAt: p.updatedAt || new Date().toISOString(), sceneCount: p.scenes.length };
  // 多标签页：先读回存储里的索引，只替换本次保存的工程，别的标签页新建的工程不会被挤掉
  const stored = await Store.getMeta('index', null);
  const base = Array.isArray(stored) ? stored : App.state.index;
  const list = base.filter(function (e) { return e && e.id !== p.id; });
  list.push(entry);
  list.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  App.state.index = list;
  await Store.setMeta('index', list);
  // 只有保存的是当前工程时才更新“最近工程”：迟到的旧工程保存不覆盖
  if (App.project() === p) await Store.setMeta('lastProjectId', p.id);
};
// 清理不再被引用（且不在历史记录中）的地图图片和形状背景图；棋子图片作为素材库保留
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
      // 直接写过素材表的补丁（导入 / 移除背景图等）按路径记下素材 ID：撤销 / 重做还能恢复的素材不清理
      if (patch.op === 'set' && Array.isArray(patch.path) && patch.path[0] === 'assets' && typeof patch.path[1] === 'string') used.add(patch.path[1]);
      collectAssetIds(patch.item, used, 0);
      collectAssetIds(patch.before, used, 0);
      collectAssetIds(patch.after, used, 0);
    });
  });
  Object.keys(p.assets).forEach(function (id) {
    const kind = p.assets[id].kind;
    if ((kind === 'map' || kind === 'shape') && !used.has(id)) delete p.assets[id];
  });
};

// ---------- 打开 / 切换 ----------
App.loadProjectById = async function (id) {
  const data = await Store.loadProject(id);
  if (!data) return null;
  const project = Schema.migrate(data);
  // 先校验再解码：超限的迷雾字符串在解码前就被拒绝，不会先占一大块内存
  const errs = Schema.validate(project);
  if (errs.length) throw new Error(errs[0]);
  return Schema.normalize(Schema.deserialize(project));
};
// 所有打开入口（启动恢复、切换、新建、导入、删除后补位）的公共路径。
// opts.flushCurrent（默认 true）：安装前先把当前工程落盘；opts.saveLoaded（默认 true）：安装后把新工程写进存储。
// 返回 false 表示用户取消了这次切换（保存失败且有未落盘修改时弹确认框，取消则留在原工程）。
App.openProject = async function (project, opts) {
  opts = opts || {};
  if (App.state.project && opts.flushCurrent !== false) {
    const flushed = await App.flushSave();
    if (!flushed && App.isDirty() && opts.discardUnsaved !== true) {
      const ok = await UI.confirm('当前工程有未保存的修改：浏览器本地存储空间不足或不可用，保存失败。\n继续会丢失这些修改。建议先取消，使用“导出工程”备份。',
        { title: '未保存的修改', okLabel: '仍然继续', danger: true });
      if (!ok) return false;
    }
  }
  App.state.project = project;
  clearTimeout(App.save.timer);
  App.save.timer = null;
  App.save.rev = 0;
  App.save.savedRev = 0;
  History.clear();
  App.state.selected = [];
  App.state.selection = null;
  if (App.Clipboard) App.Clipboard.clear();
  App.pings.length = 0;
  Render.clearImages();
  Thumbs.reset(project.id);       // 其他工程的缩略图内存缓存
  Store.keepOnly(project.id);     // 淘汰其他工程的保存基线
  Store.adoptProject(project);    // 基线改持内存工程里的字符串引用
  Shapes.invalidateAll();   // 几何缓存按模板 / 实例 ID 记，工程边界必须清空，否则同 ID 的另一份几何会被沿用
  UI.fillOpacityMemo = {};
  App.state.ui.snapMemo = {};   // 吸附记忆按形状 ID 记，换工程后清空
  Render.invalidateFog();
  App.ensureValid();
  if (Tools.currentId !== 'select') Tools.set('select');
  if (opts.saveLoaded !== false) {
    try {
      await Store.saveProject(project);
      Thumbs.onProjectSaved(project.id);
      App.save.state = 'saved';
      App.save.lastAt = Date.now();
      App.save.notified = false;
    } catch (err) {
      console.error(err);
      App.save.state = 'failed';
      App.save.savedRev = -1;   // 这次保存没有落盘：新工程 / 导入的工程整个都算未保存
      UI.toast('工程保存失败：浏览器本地存储空间不足或不可用。可使用“导出工程”备份。', 'error', 9000);
    }
  } else {
    // 刚从存储读出的工程没有任何改动，状态就是“已保存”
    App.save.state = 'saved';
    App.save.lastAt = Date.now();
    App.save.notified = false;
  }
  try { await App.updateIndex(project); } catch (err) { console.warn(err); }
  UI.updateSaveStatus();
  App.refresh();
  Render.fit();
  return true;
};
App.switchScene = function (id) {
  const p = App.project();
  if (!p || !p.scenes.some(function (s) { return s.id === id; })) return;
  if (p.activeSceneId !== id) { p.activeSceneId = id; App.markDirty(); }
  App.state.selected = [];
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
  const s = App.scene();
  const valid = s ? (App.state.selected || []).filter(function (sel) {
    return sel.type === 'token' ? s.tokens.some(function (t) { return t.id === sel.id; }) : sel.type === 'shape' && s.shapes.some(function (x) { return x.id === sel.id; });
  }) : [];
  App.state.selected = valid;
  App.state.selection = valid.length ? valid[valid.length - 1] : null;
  // 当前回合角色被删除等情况：把战斗进度顺延到本轮还没进入过的下一位（只修状态，界面随调用方刷新）
  if (App.actions && App.actions.combatRepair) App.actions.combatRepair();
};

App.undo = function () {
  const e = History.undo(App.project());
  if (!e) return;
  if (e.label === '处理伤害') UI.lastDamageReport = null;   // 上次处理的明细已与当前数据不符
  Shapes.invalidateAll();
  Render.invalidateFog();
  App.ensureValid();
  App.changed();
  UI.toast('已撤销：' + e.label);
};
App.redo = function () {
  const e = History.redo(App.project());
  if (!e) return;
  if (e.label === '处理伤害') UI.lastDamageReport = null;
  Shapes.invalidateAll();
  Render.invalidateFog();
  App.ensureValid();
  App.changed();
  UI.toast('已重做：' + e.label);
};

// 历史标签里对对象的称呼：线条单独叫“线条”；形状和地形沿用原来的“形状”
function objectWord(type, item) { return type === 'token' ? '棋子' : (item && item.kind === 'line' ? '线条' : '形状'); }

App.commitMove = function (type, id, before) {
  const scene = App.scene();
  if (type === 'token') {
    const t = App.findToken(id);
    if (!t || (t.base.x === before.base.x && t.base.y === before.base.y)) return;
    History.tx('移动棋子').replace(['scene:' + scene.id, 'token:' + id], before, t).commit();
  } else {
    const s = App.findShape(id);
    if (!s || (s.x === before.x && s.y === before.y && (s.dx || 0) === (before.dx || 0) && (s.dy || 0) === (before.dy || 0))) return;
    History.tx('移动' + objectWord('shape', s)).replace(['scene:' + scene.id, 'shape:' + id], before, s).commit();
  }
  App.changed();
};
// 拖动期间直接修改坐标，松手时为整组记录一条历史；取消时由工具恢复全部原位。
App.commitSelectionMove = function (drag) {
  const scene = App.scene();
  if (!scene || !drag || !drag.items) return;
  const changed = drag.items.filter(function (saved) {
    const item = saved.type === 'token' ? App.findToken(saved.id) : App.findShape(saved.id);
    if (!item) return false;
    return saved.type === 'token'
      ? item.base.x !== saved.before.base.x || item.base.y !== saved.before.base.y
      : item.x !== saved.before.x || item.y !== saved.before.y;
  });
  if (!changed.length) return;
  const label = changed.length === 1 ? (changed[0].type === 'token' ? '移动棋子' : '移动' + objectWord('shape', App.findShape(changed[0].id))) : '移动所选对象';
  const tx = History.tx(label);
  changed.forEach(function (saved) {
    const item = saved.type === 'token' ? App.findToken(saved.id) : App.findShape(saved.id);
    if (saved.type === 'token') tx.replace(['scene:' + scene.id, 'token:' + saved.id], saved.before, item);
    else tx.replace(['scene:' + scene.id, 'shape:' + saved.id], saved.before, item);
  });
  tx.commit();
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
    if (hit && !App.isSelected(hit.type, hit.id)) App.select(hit.type, hit.id, { source: 'canvas' });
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
  window.addEventListener('resize', function () { UI.applyTableHeight(); Render.resize(); });
  if (window.ResizeObserver) new ResizeObserver(function () { Render.resize(); }).observe(document.getElementById('canvas-wrap'));

  await Store.init();
  // 升级被其他标签页阻塞或版本冲突：不降级、不新建工程，提示关闭其他标签页后刷新
  if (Store.mode === 'blocked') { UI.showStorageBlocked(Store.blockedReason); return; }
  Store.onStale = function () { UI.showStorageStale(); };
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
