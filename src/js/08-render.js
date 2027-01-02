// 画布渲染：按固定图层顺序绘制。
// 所有对象都使用地图坐标，经同一个摄像机变换到屏幕，因此平移和缩放后始终对齐。
const FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

const Render = App.Render = {
  canvas: null, ctx: null, dpr: 1, width: 0, height: 0,
  cam: { scale: 1, tx: 0, ty: 0 },
  MIN_SCALE: 0.05, MAX_SCALE: 16,
  TEXT_MIN_SCALE: 0.50,   // 低于 50% 时不再画棋子上缘的名称标签；棋子内的缩写不受阈值影响，始终绘制
  BAR_TEXT_MIN_SCALE: 0.75,   // 低于 75% 时不再画血条数字（名称标签与缩写仍按各自规则）
  BAR_INSET_RATIO: 0.16,   // 血条左右、底部距格子外沿的屏幕内缩 = 棋子屏幕半径 R × 0.16
  BAR_DIGIT_GAP: 1.5,   // 血条数字的字母基线到血条上沿的屏幕像素
  ABBR_NAME_GAP: 1.2,   // 上缘名字下沿到缩写可用区域上沿的屏幕像素
  ABBR_BOTTOM_CLEARANCE: 1.25,   // 缩写下沿到数字 / 血条上沿预留的屏幕像素
  ABBR_FALLBACK_RATIO: 0.7,   // 极低缩放下空档不足时，缩写退化到按 R 的比例居中
  _pending: false, _anim: false,
  images: new Map(),
  fogCanvas: document.createElement('canvas'), fogKey: '', fogCells: null
};
// 命中标记是持久显示层（进入截图），与只在交互时出现的命中范围预览不同。
Render.HIT_MARK_STYLES = {
  hit: { text: 'HIT!', fill: '#5ee58a', ink: '#052e16' },
  miss: { text: 'MISS', fill: '#ff8a80', ink: '#450a0a' }
};
Render.HIT_MARK_FONT_MIN = 8.5;   // 标记字号随棋子屏幕半径缩放，但保持可读
Render.HIT_MARK_FONT_MAX = 22;
// 伤害标记同样是持久覆盖层：正整数显示为 -N，零伤害显示为 ZERO（不是免疫）。
// 扣血用琥珀色，ZERO 用中性蓝灰，均与 HIT! / MISS 的绿 / 红区分；两枚标记同时存在时上下错开。
Render.DAMAGE_MARK_STYLES = {
  damage: { fill: '#ffb84d', ink: '#3b1d00' },
  zero: { fill: '#bfd4ea', ink: '#10243a' }
};
Render.DAMAGE_MARK_ZERO_TEXT = 'ZERO';
// 徽标文本：首条净值（-N 或 ZERO）；后面还有队列时追加条数提示（如 -10 &2）。
Render.damageMarkText = function (mark, queueCount) {
  const base = mark === 0 ? Render.DAMAGE_MARK_ZERO_TEXT : '-' + mark;
  return queueCount > 0 ? base + ' &' + queueCount : base;
};
Render.DAMAGE_MARK_FONT_MIN = 6;   // 文本变长（如 -10 &2）时按棋子宽度缩小字号的下限

// 护盾 / 装甲标记：画布上只用“独立图标 + 当前余额数字”，不画比例条，避免暗示存在最大值。
// 两枚标记各自有底色和专属图标；只在余额大于 0 时绘制，属于棋子覆盖层的持久内容，会进入截图。
Render.POOL_STYLES = {
  shield: { label: '护盾', fill: '#4de2d0', ink: '#053b37' },
  armor: { label: '装甲', fill: '#a8c0ff', ink: '#14224d' }
};
Render.POOL_FONT_MIN = 6.5;
Render.POOL_FONT_MAX = 11.5;
Render.POOL_FONT_RATIO = 0.27;
// 计算护盾 / 装甲标记在两枚同时存在时的尺寸和相对位置（屏幕像素，原点为棋子中心）。
// 数字很长时先缩小字号以尽量容纳，最低到 POOL_FONT_MIN；不把余额格式化出小数。
Render.poolBadgeLayout = function (ctx, t, R) {
  const active = Schema.POOL_TYPES.filter(function (p) { return Schema.poolActive(t, p.id); });
  if (!active.length) return null;
  let fs = U.clamp(R * Render.POOL_FONT_RATIO, Render.POOL_FONT_MIN, Render.POOL_FONT_MAX);
  const maxW = Math.max(12, R * 1.84);
  let items = [], width = 0, height = 0, gap = 0, padX = 0, padY = 0;
  for (let pass = 0; pass < 24; pass++) {
    padX = Math.max(1.8, fs * 0.28);
    padY = Math.max(1.05, fs * 0.14);
    const icon = fs * 0.94;
    const inner = Math.max(1.25, fs * 0.20);
    gap = Math.max(2.1, fs * 0.36);
    ctx.save();
    ctx.font = '800 ' + fs + 'px ' + FONT;
    let cursor = 0;
    items = active.map(function (p) {
      const text = String(t.data[p.field]);
      const tw = ctx.measureText(text).width;
      const w = padX + icon + inner + tw + padX;
      const item = { id: p.id, text: text, width: w, fs: fs, padX: padX, padY: padY, iconSize: icon, inner: inner,
        iconDx: cursor + padX + icon / 2, textDx: cursor + padX + icon + inner, left: cursor };
      cursor += w + gap;
      return item;
    });
    ctx.restore();
    width = cursor - gap;
    height = fs + padY * 2;
    if (width <= maxW || fs <= Render.POOL_FONT_MIN) break;
    fs = Math.max(Render.POOL_FONT_MIN, fs * 0.92);
  }
  items.forEach(function (item) { item.iconDx -= width / 2; item.textDx -= width / 2; item.left -= width / 2; });
  return { fsScreen: fs, width: width, height: height, gap: gap, padX: padX, padY: padY, items: items,
    centerY: 0, topY: 0, bottomY: 0 };
};

Render.init = function (canvas) {
  this.canvas = canvas;
  this.ctx = canvas.getContext('2d');
  this.resize();
};

Render.resize = function () {
  const wrap = this.canvas.parentElement;
  const w = Math.max(50, wrap.clientWidth), hgt = Math.max(50, wrap.clientHeight);
  const dpr = window.devicePixelRatio || 1;
  if (w === this.width && hgt === this.height && dpr === this.dpr) return;
  this.width = w; this.height = hgt; this.dpr = dpr;
  this.canvas.width = Math.round(w * dpr);
  this.canvas.height = Math.round(hgt * dpr);
  this.requestDraw();
};

Render.requestDraw = function () {
  if (this._pending) return;
  this._pending = true;
  requestAnimationFrame(function () { Render._pending = false; Render.draw(); });
};

Render.toMap = function (sx, sy) {
  return { x: (sx - this.cam.tx) / this.cam.scale, y: (sy - this.cam.ty) / this.cam.scale };
};
Render.toScreen = function (mx, my) {
  return { x: mx * this.cam.scale + this.cam.tx, y: my * this.cam.scale + this.cam.ty };
};
Render.viewCenter = function () { return this.toMap(this.width / 2, this.height / 2); };

Render.zoomAt = function (sx, sy, factor) {
  const c = this.cam;
  const ns = U.clamp(c.scale * factor, this.MIN_SCALE, this.MAX_SCALE);
  const mx = (sx - c.tx) / c.scale, my = (sy - c.ty) / c.scale;
  c.scale = ns; c.tx = sx - mx * ns; c.ty = sy - my * ns;
  this.requestDraw();
  UI.updateZoom();
};
Render.fit = function () {
  const scene = App.scene();
  if (!scene) return;
  const ext = App.worldExtent(scene), pad = 32;
  const s = U.clamp(Math.min((this.width - pad * 2) / ext.w, (this.height - pad * 2) / ext.h), this.MIN_SCALE, 4);
  this.cam.scale = s;
  this.cam.tx = (this.width - ext.w * s) / 2 - ext.x * s;
  this.cam.ty = (this.height - ext.h * s) / 2 - ext.y * s;
  this.requestDraw();
  UI.updateZoom();
};
Render.resetZoom = function () {
  const c = this.cam, cx = this.width / 2, cy = this.height / 2;
  const mx = (cx - c.tx) / c.scale, my = (cy - c.ty) / c.scale;
  c.scale = 1; c.tx = cx - mx; c.ty = cy - my;
  this.requestDraw();
  UI.updateZoom();
};
Render.centerOn = function (mx, my) {
  this.cam.tx = this.width / 2 - mx * this.cam.scale;
  this.cam.ty = this.height / 2 - my * this.cam.scale;
  this.requestDraw();
};

// 图片缓存：大图在缩小显示时使用预缩小的副本，保证拖动和缩放流畅
Render.image = function (asset) {
  let e = this.images.get(asset.id);
  if (!e) {
    e = { img: new Image(), ready: false, error: false, small: null, waiters: [] };
    // 迟到回调防护：条目已被淘汰或被替换时只忽略，不重新设置状态
    e.img.onload = function () { if (Render.images.get(asset.id) !== e) return; e.ready = true; Render.requestDraw(); };
    e.img.onerror = function () { if (Render.images.get(asset.id) !== e) return; e.error = true; Render.requestDraw(); };
    e.img.src = asset.dataUrl;
    this.images.set(asset.id, e);
  }
  return e;
};
// 淘汰一个条目：置空回调、释放预缩放副本与解码结果，并让等待它解码的截图流程立刻继续
Render._dropEntry = function (e) {
  if (!e) return;
  e.img.onload = null; e.img.onerror = null;
  if (e.small) { e.small.width = 0; e.small.height = 0; e.small = null; }
  e.img.removeAttribute('src');
  const w = e.waiters || [];
  e.waiters = [];
  w.forEach(function (fn) { try { fn(); } catch (err) { /* 忽略 */ } });
};
Render.clearImages = function () {
  this.images.forEach(function (e) { Render._dropEntry(e); });
  this.images.clear();
};
// 当前场景引用的素材 ID：地图、全部棋子、全部有背景图形状；不看棋子显隐和图层开关
Render.sceneAssetIds = function (scene) {
  const ids = new Set(), p = App.project();
  if (!p || !scene) return ids;
  const add = function (id) { if (id && p.assets[id]) ids.add(id); };
  if (scene.map) add(scene.map.assetId);
  scene.tokens.forEach(function (t) { add(t.base.assetId); });
  scene.shapes.forEach(function (s) { if (s.kind === 'area' && s.style && s.style.assetId) add(s.style.assetId); });
  return ids;
};
// 按当前场景引用集合淘汰：不再被当前场景引用的条目（包括还在解码中的）从 Map 删除
Render.pruneImageCache = function (scene) {
  const keep = this.sceneAssetIds(scene || App.scene());
  this.images.forEach(function (e, id) {
    if (!keep.has(id)) { Render._dropEntry(e); Render.images.delete(id); }
  });
};
Render.invalidateFog = function () { this.fogKey = ''; };

Render.startAnim = function () {
  if (this._anim) return;
  this._anim = true;
  const loop = function () {
    Render.draw();
    if (App.pings.length) requestAnimationFrame(loop); else Render._anim = false;
  };
  requestAnimationFrame(loop);
};

Render.draw = function (opts) {
  const ctx = this.ctx, c = this.cam, scene = App.scene();
  ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  ctx.clearRect(0, 0, this.width, this.height);
  if (!scene) return;
  const ext = App.worldExtent(scene);
  ctx.save();
  ctx.translate(c.tx, c.ty);
  ctx.scale(c.scale, c.scale);
  // 截图只保留战场范围：在统一变换后裁剪，战场外对象不会因画布取整而漏进边缘像素。
  if (opts && opts.clipExtent) {
    ctx.beginPath();
    ctx.rect(ext.x, ext.y, ext.w, ext.h);
    ctx.clip();
  }
  // 同一帧里棋子本体（缩写）与覆盖层（名字、血条）共用一份内移布局。
  Render._insideFrame = { scene: scene, scale: c.scale, byId: new Map() };

  // 图层 1：地图底层
  ctx.fillStyle = scene.background;
  ctx.fillRect(ext.x, ext.y, ext.w, ext.h);
  if (scene.map) drawMap(scene.map, ext);

  // 图层 2：地形（墙体、地面等纹理对象），始终在形状和棋子之下
  drawShapeLayer(scene, true);
  // 图层 3：形状与区域标记
  drawShapeLayer(scene, false);

  // 图层 4：距离图（玩家可见的显示层）。压在地形和形状之上，但画在所有棋子之下：
  // 其他棋子及其名称标签、血条可以盖住色块和数字；它不受 clean / clipExtent 影响，会随截图一起输出。
  drawDistanceMap(scene);

  // 图层 5：棋子本体
  if (scene.view.tokens) {
    const list = scene.tokens.slice().sort(function (a, b) { return a.base.z - b.base.z; });
    list.forEach(function (t) { if (t.base.visible) drawTokenBody(scene, t); });
  }

  // 图层 6：网格线（压在棋子本体之上，但在标签和血条之下）
  if (scene.grid.visible) drawGrid(scene, ext);

  // 图层 7：棋子标签和血条（先画全部本体再画这些，避免被其他棋子遮住；画在网格线之上）
  if (scene.view.tokens) {
    const list = scene.tokens.slice().sort(function (a, b) { return a.base.z - b.base.z; });
    list.forEach(function (t) { if (t.base.visible) drawTokenOverlay(scene, t); });
  }

  // 图层 8：战争迷雾（盖住标签、血条，也盖住距离图）
  if (scene.fog.enabled && scene.view.fog) drawFog(scene);

  // 图层 9、10 是临时辅助：测量线、选中框、工具预览、位置指示。截图时用 clean 跳过。
  if (!(opts && opts.clean)) {
    // 图层 9：测量辅助
    drawToolOverlay('aux', scene);

    // 图层 10：临时交互（选中状态、工具预览、位置指示）
    drawSelection(scene);
    drawToolOverlay('interaction', scene);
    drawPings();
  }

  ctx.restore();
};

// ---------- 整场截图：离屏重绘 ----------
// 不调用系统截图：把同一套场景渲染逻辑画到一张离屏 canvas 上。范围严格等于战场尺寸，
// 输出尺寸 = 战场尺寸 × 当前缩放比例(Render.cam.scale) × devicePixelRatio，按设备像素四舍五入。左右面板、数据表等 DOM 界面天然不会入镜。
Render.SHOT_MAX_DIM = 16384;                // 单边像素上限
Render.SHOT_MAX_PIXELS = 64 * 1000 * 1000;  // 总像素上限，避免超大画布耗尽内存

// 战场范围（地图坐标）：只由场景宽高和网格尺寸决定，不因对象移到战场外而扩大。
Render.contentBounds = function (scene) {
  const ext = App.worldExtent(scene);
  return { x: ext.x, y: ext.y, w: ext.w, h: ext.h };
};

// 生成截图计划（纯计算，不分配大画布）：按按下按钮时的缩放比例确定边界和输出像素尺寸
Render.capturePlan = function (scene) {
  scene = scene || App.scene();
  if (!scene) throw new Error('没有可截图的场景');
  const scale = Render.cam.scale, dpr = Render.dpr || 1;
  if (!(scale > 0)) throw new Error('当前缩放比例无效');
  const bounds = Render.contentBounds(scene);
  const outW = Math.max(1, Math.round(bounds.w * scale * dpr)), outH = Math.max(1, Math.round(bounds.h * scale * dpr));
  const width = outW / dpr, height = outH / dpr;   // 离屏画布的逻辑尺寸必须与设备像素数严格对应
  if (outW > Render.SHOT_MAX_DIM || outH > Render.SHOT_MAX_DIM || outW * outH > Render.SHOT_MAX_PIXELS) {
    throw new Error('当前缩放比例下截图尺寸为 ' + outW + '×' + outH + ' 像素，超过单张上限（单边 ' + Render.SHOT_MAX_DIM + ' 像素或总计 ' + (Render.SHOT_MAX_PIXELS / 10000) + ' 万像素）。请先缩小地图或改用“适应窗口”后再试');
  }
  return { sceneId: scene.id, scale: scale, dpr: dpr, bounds: bounds, width: width, height: height, outW: outW, outH: outH };
};

// 等截图会用到的图片解码完成，避免离屏重绘时图片棋子退回纯色
Render.ensureImagesReady = function (scene) {
  const p = App.project(), assets = [], seen = new Set();
  const addAsset = function (id) { if (!id || seen.has(id) || !p.assets[id]) return; seen.add(id); assets.push(p.assets[id]); };
  if (scene.map) addAsset(scene.map.assetId);
  if (scene.view.tokens) scene.tokens.forEach(function (t) { if (t.base.visible) addAsset(t.base.assetId); });
  if (scene.view.shapes) scene.shapes.forEach(function (s) { if (s.kind === 'area' && s.style && s.style.assetId) addAsset(s.style.assetId); });
  return Promise.all(assets.map(function (asset) {
    const e = Render.image(asset);
    if (e.ready || e.error) return Promise.resolve();
    return new Promise(function (resolve) {
      let done = false;
      const finish = function () {
        if (done) return; done = true;
        clearTimeout(timer);
        const i = e.waiters.indexOf(finish);
        if (i >= 0) e.waiters.splice(i, 1);
        resolve();
      };
      const timer = setTimeout(finish, 8000);
      e.waiters.push(finish);   // 条目被淘汰时由 Render._dropEntry 立刻放行，不等 8 秒超时
      e.img.addEventListener('load', finish, { once: true });
      e.img.addEventListener('error', finish, { once: true });
    });
  })).then(function () {});
};

// 离屏渲染并生成 PNG。临时切换渲染器状态，结束后（包括失败时）完整还原，主画布不受影响。
Render.renderCapture = async function (plan) {
  plan = plan || Render.capturePlan();
  const p = App.project();
  const findScene = function () { return p && p.scenes.find(function (s) { return s.id === plan.sceneId; }); };
  const scene = findScene();
  if (!scene) throw new Error('场景已不存在');
  await Render.ensureImagesReady(scene);
  if (!findScene()) throw new Error('场景已不存在');
  if (App.scene() !== scene) throw new Error('场景已切换，请重新点击截图');
  const canvas = document.createElement('canvas');
  canvas.width = plan.outW; canvas.height = plan.outH;
  const ctx = canvas.getContext('2d');
  const saved = { ctx: Render.ctx, width: Render.width, height: Render.height, cam: Render.cam, patterns: Textures.patterns };
  try {
    Render.ctx = ctx; Render.width = plan.width; Render.height = plan.height;
    Render.cam = { scale: plan.scale, tx: -plan.bounds.x * plan.scale, ty: -plan.bounds.y * plan.scale };
    Textures.patterns = new Map();   // CanvasPattern 与创建它的上下文绑定：截图用独立缓存
    Render.draw({ clean: true, clipExtent: true });
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#0d0f14';        // 地图范围外沿用画布区域的深色底，避免 PNG 透明
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  } finally {
    Render.ctx = saved.ctx; Render.width = saved.width; Render.height = saved.height; Render.cam = saved.cam;
    Textures.patterns = saved.patterns;
  }
  const blob = await new Promise(function (resolve, reject) {
    canvas.toBlob(function (b) { if (b) resolve(b); else reject(new Error('生成 PNG 图片失败')); }, 'image/png');
  });
  return { canvas: canvas, blob: blob, plan: plan };
};

function drawToolOverlay(layer, scene) {
  const tool = Tools.current();
  if (tool && tool.overlay && (tool.layer || 'interaction') === layer) tool.overlay(scene);
}

function drawShapeLayer(scene, terrain) {
  if (terrain ? scene.view.terrain === false : !scene.view.shapes) return;
  scene.shapes.filter(function (s) { return (s.kind === 'terrain') === terrain; }).sort(function (a, b) { return a.z - b.z; }).forEach(function (s) {
    drawShape(scene, s, false);
  });
}

function smallImage(e, asset) {
  if (!e.small) {
    const k = Math.min(0.5, 2048 / Math.max(asset.w, asset.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(asset.w * k));
    c.height = Math.max(1, Math.round(asset.h * k));
    c.getContext('2d').drawImage(e.img, 0, 0, c.width, c.height);
    e.small = c;
  }
  return e.small;
}

// 图片只显示在地图范围内：超出范围的部分不绘制
function drawMap(map, ext) {
  const asset = App.project().assets[map.assetId];
  if (!asset) return;
  const e = Render.image(asset);
  if (!e.ready) return;
  const c = Render.cam, ctx = Render.ctx;
  const vx0 = Math.max(map.x, ext.x, (0 - c.tx) / c.scale), vy0 = Math.max(map.y, ext.y, (0 - c.ty) / c.scale);
  const vx1 = Math.min(map.x + map.w, ext.x + ext.w, (Render.width - c.tx) / c.scale), vy1 = Math.min(map.y + map.h, ext.y + ext.h, (Render.height - c.ty) / c.scale);
  if (vx1 <= vx0 || vy1 <= vy0) return;
  let src = e.img, k = 1;
  if (c.scale < 0.5 && Math.max(asset.w, asset.h) > 2048) { src = smallImage(e, asset); k = src.width / asset.w; }
  if (vx0 <= map.x && vy0 <= map.y && vx1 >= map.x + map.w && vy1 >= map.y + map.h) {
    ctx.drawImage(src, map.x, map.y, map.w, map.h);
  } else {
    ctx.drawImage(src, (vx0 - map.x) * k, (vy0 - map.y) * k, (vx1 - vx0) * k, (vy1 - vy0) * k, vx0, vy0, vx1 - vx0, vy1 - vy0);
  }
}

// 地形按占格单元铺一条路径（每格向外多出 e，避免格与格之间出现细缝）
function cellPath(ctx, cells, g, ox, oy, e) {
  ctx.beginPath();
  for (let i = 0; i < cells.length; i += 2) ctx.rect(ox + cells[i] * g - e, oy + cells[i + 1] * g - e, g + 2 * e, g + 2 * e);
}

// 同一块地形的外露边，合并成一条条长矩形 [x, y, w, h]（格单位）；dir 为 'n' / 's' / 'w' / 'e'
function exposedRuns(geo, dir) {
  const set = geo.set, runs = [], horizontal = dir === 'n' || dir === 's';
  const dx = dir === 'w' ? -1 : dir === 'e' ? 1 : 0, dy = dir === 'n' ? -1 : dir === 's' ? 1 : 0;
  const outer = horizontal ? geo.rows : geo.cols, inner = horizontal ? geo.cols : geo.rows;
  for (let a = 0; a < outer; a++) {
    let start = -1;
    for (let b = 0; b <= inner; b++) {
      const x = horizontal ? b : a, y = horizontal ? a : b;
      const edge = b < inner && set.has(x * 4096 + y) && !set.has((x + dx) * 4096 + y + dy);
      if (edge) { if (start < 0) start = b; }
      else if (start >= 0) {
        if (horizontal) runs.push([start, a, b - start, 1]); else runs.push([a, start, 1, b - start]);
        start = -1;
      }
    }
  }
  return runs;
}

// 立体和覆盖地形的公共部分：纯色细条用 1×1 小图拉伸（最近邻采样，保持像素边缘），颜色跟随地形色调
function terrainStrip(ctx, c, tint, x, y, w, h, alpha) {
  if (w <= 0 || h <= 0) return;
  if (tint) c = [Math.round(c[0] * tint[0] / 255), Math.round(c[1] * tint[1] / 255), Math.round(c[2] * tint[2] / 255)];
  ctx.globalAlpha = alpha;
  ctx.drawImage(Textures.colorTile(c), x, y, w, h);
}

// 立体地形：南侧外露的一排画"顶盖 + 正面"，其余画顶面；外露的北、西、东边各加一道描边，南沿向下加两行投影
function drawReliefTerrain(ctx, def, st, geo, g, ox, oy, a, e) {
  const cells = geo.cells, set = geo.set, front = [], top = [];
  for (let i = 0; i < cells.length; i += 2) (set.has(cells[i] * 4096 + cells[i + 1] + 1) ? top : front).push(cells[i], cells[i + 1]);
  const u = g / Textures.SIZE, solid = U.rgba(st.fill, a);
  const tint = st.tint && st.tint.toLowerCase() !== '#ffffff' ? texRgb(st.tint) : null;
  ctx.imageSmoothingEnabled = false;   // 最近邻采样，放大后仍是清晰的像素块
  ctx.globalAlpha = a;
  if (top.length) {
    cellPath(ctx, top, g, ox, oy, e);
    ctx.fillStyle = Textures.pattern(ctx, def.id, st.tint, g, 0, ox, oy, geo.cols, geo.rows, 'top') || solid;
    ctx.fill();
  }
  if (front.length) {
    cellPath(ctx, front, g, ox, oy, e);
    ctx.fillStyle = Textures.pattern(ctx, def.id, st.tint, g, 0, ox, oy, geo.cols, geo.rows, 'front') || solid;
    ctx.fill();
  }
  const rim = Textures.rim(def.id);
  exposedRuns(geo, 'n').forEach(function (r) { terrainStrip(ctx, rim.n, tint, ox + r[0] * g, oy + r[1] * g, r[2] * g, u, a); });
  exposedRuns(geo, 'w').forEach(function (r) { terrainStrip(ctx, rim.side, tint, ox + r[0] * g, oy + r[1] * g, u, r[3] * g, a); });
  exposedRuns(geo, 'e').forEach(function (r) { terrainStrip(ctx, rim.side, tint, ox + (r[0] + 1) * g - u, oy + r[1] * g, u, r[3] * g, a); });
  exposedRuns(geo, 's').forEach(function (r) {
    terrainStrip(ctx, [0, 0, 0], null, ox + r[0] * g, oy + (r[1] + 1) * g, r[2] * g, u, a * 0.34);
    terrainStrip(ctx, [0, 0, 0], null, ox + r[0] * g, oy + (r[1] + 1) * g + u, r[2] * g, u, a * 0.17);
  });
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
}

// 覆盖地形：内部平铺，外露边按 trim 逐层镶边。每层在垂直方向上内缩同样的深度，四角自然对齐。
// trim 的写法：{ n: [[宽度, 颜色], ...], s: [...], w: [...], e: [...] }，从最外一层往里写。
function drawOverlayTerrain(ctx, def, st, geo, g, ox, oy, a, e) {
  const S = Textures.SIZE, u = g / S, trim = def.trim || {};
  const tint = st.tint && st.tint.toLowerCase() !== '#ffffff' ? texRgb(st.tint) : null;
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = a;
  cellPath(ctx, geo.cells, g, ox, oy, e);
  ctx.fillStyle = Textures.pattern(ctx, def.id, st.tint, g, 0, ox, oy, geo.cols, geo.rows, '') || U.rgba(st.fill, a);
  ctx.fill();
  ['n', 's', 'w', 'e'].forEach(function (dir) {
    let depth = 0;
    (trim[dir] || []).forEach(function (layer) {
      const size = layer[0], c = texRgb(layer[1]);
      exposedRuns(geo, dir).forEach(function (r) {
        const x0 = r[0] * S, y0 = r[1] * S, w = r[2] * S, h = r[3] * S;
        if (dir === 'n') terrainStrip(ctx, c, tint, ox + (x0 + depth) * u, oy + (y0 + depth) * u, (w - 2 * depth) * u, size * u, a);
        else if (dir === 's') terrainStrip(ctx, c, tint, ox + (x0 + depth) * u, oy + (y0 + S) * u - (depth + size) * u, (w - 2 * depth) * u, size * u, a);
        else if (dir === 'w') terrainStrip(ctx, c, tint, ox + (x0 + depth) * u, oy + (y0 + depth) * u, size * u, (h - 2 * depth) * u, a);
        else terrainStrip(ctx, c, tint, ox + (x0 + S) * u - (depth + size) * u, oy + (y0 + depth) * u, size * u, (h - 2 * depth) * u, a);
      });
      depth += size;
    });
  });
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
}

// ---------- 线条 ----------
// 箭头大小跟随线宽：长度 = 4 × 线宽 + 4 px（不小于 9 px），根部半宽是长度的 40%。
// 箭头顶点正好落在端点上，线身截到箭头根部；线太短时箭头按比例缩短，保证线身始终留出一段。
Render.arrowSize = function (w, px) {
  const len = Math.max(9 * px, w * 4 + 4 * px);
  return { len: len, half: len * 0.4 };
};
function strokeLine(ctx, s, st, px, ghost) {
  const w = Math.max(1, U.num(st.width, 2)) * px;
  const x1 = s.x, y1 = s.y, x2 = s.x + (s.dx || 0), y2 = s.y + (s.dy || 0);
  const len = Math.hypot(x2 - x1, y2 - y1);
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.7;
  ctx.fillStyle = st.color;
  ctx.strokeStyle = st.color;
  ctx.lineWidth = w;
  ctx.lineCap = 'butt';
  if (len < 1e-6) {   // 两端点重合：只画一个圆点，不画箭头
    ctx.beginPath(); ctx.arc(x1, y1, Math.max(w / 2, 0.75 * px), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len, nx = -uy, ny = ux;
  const n = (st.arrowStart ? 1 : 0) + (st.arrowEnd ? 1 : 0);
  const as = Render.arrowSize(w, px), each = n ? Math.min(as.len, len * (n === 2 ? 0.4 : 0.8)) : 0;
  const aS = st.arrowStart ? each : 0, aE = st.arrowEnd ? each : 0;
  ctx.beginPath();
  ctx.moveTo(x1 + ux * aS, y1 + uy * aS);
  ctx.lineTo(x2 - ux * aE, y2 - uy * aE);
  ctx.stroke();
  const head = function (tx, ty, dir) {   // dir = -1 起点 / +1 终点：顶点落在端点上
    const bx = tx - dir * ux * each, by = ty - dir * uy * each, half = as.half * (each / as.len);
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx + nx * half, by + ny * half);
    ctx.lineTo(bx - nx * half, by - ny * half);
    ctx.closePath();
    ctx.fill();
  };
  if (aS) head(x1, y1, -1);
  if (aE) head(x2, y2, 1);
  ctx.restore();
}
// 线条工具拖动中的预览（临时交互，不进截图）
Render.drawLineGhost = function (scene, l, preset) {
  strokeLine(this.ctx, l, Object.assign(Schema.defaultLineStyle(), preset || {}), 1 / this.cam.scale, true);
};

// ---------- 形状文字 ----------
// 字号单位是 100% 缩放下的像素（地图像素，随缩放等比变化）。
Render.SHAPE_TEXT_PAD = 0.08;          // 文本框四周内边距（按文本框自身宽高的 8%）
Render.SHAPE_TEXT_MIN_FS = 8;          // 放不下时缩小的下限
Render.SHAPE_TEXT_LINE_HEIGHT = 1.25;  // 行高 = 字号 × 1.25
// 多行文字适配（做法与棋子缩写一致）：字号是上限，放不下就等比缩小到刚好放下，不小于 8 px；
// 仍放不下时丢弃超出高度的行，并把最后一行截断加“…”（U+2026）。
Render.fitShapeText = function (ctx, raw, boxW, boxH, fsMax) {
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const REF = 100, lh = Render.SHAPE_TEXT_LINE_HEIGHT;
  ctx.save();
  ctx.font = '700 ' + REF + 'px ' + FONT;
  const maxW = lines.reduce(function (m, l) { return Math.max(m, ctx.measureText(l).width); }, 0);
  ctx.restore();
  const fitW = maxW > 0 ? boxW / maxW * REF : Infinity, fitH = boxH / (lines.length * lh);
  const fs = Math.min(fsMax, fitW, fitH);
  if (fs >= Render.SHAPE_TEXT_MIN_FS) return { lines: lines, fs: fs };
  const min = Render.SHAPE_TEXT_MIN_FS, maxLines = Math.max(1, Math.floor(boxH / (min * lh)));
  const kept = lines.slice(0, maxLines), last = kept.length - 1;
  ctx.save();
  ctx.font = '700 ' + min + 'px ' + FONT;
  let text = kept[last] + (maxLines < lines.length ? '…' : '');
  if (ctx.measureText(text).width > boxW + 0.25) {
    const chars = Array.from(kept[last]);
    text = '';
    for (let n = chars.length - 1; n >= 0; n--) {
      const cand = chars.slice(0, n).join('') + '…';
      if (ctx.measureText(cand).width <= boxW + 0.25) { text = cand; break; }
    }
  }
  ctx.restore();
  kept[last] = text;
  return { lines: kept, fs: min };
};
// 在占格几何的坐标系里画文字：水平垂直居中，字体固定（系统字体栈、加粗）。
// 文字固定在形状自己的占格方向上：调用方已经套好任意角度（余角）的旋转，这里再按 rotation 转过的直角数
// 一起转，所以屏幕上的文字角度 = 总角度（rotation × 90° + angle），连续无跳变；整 90° 时与网格对齐，
// 但会跟着形状侧躺或倒置。直角数为奇数时文本框的可用宽高互换，保证转 90° 后文字仍落在文本框里。
function drawShapeText(ctx, geo, g, ox, oy, st, text, quarter) {
  const raw = String(text.value || '');
  if (!raw.trim()) return;   // 空文本或只有空白时不画
  const r = Shapes.textRect(geo), pad = Render.SHAPE_TEXT_PAD;
  const bw = r.w * g * (1 - 2 * pad), bh = r.h * g * (1 - 2 * pad);
  const odd = quarter % 2 === 1, w = odd ? bh : bw, hgt = odd ? bw : bh;
  if (w <= 0 || hgt <= 0) return;
  const fit = Render.fitShapeText(ctx, raw, w, hgt, U.isNum(text.size) && text.size > 0 ? text.size : Infinity);
  if (!fit.lines.some(function (l) { return !!l; })) return;
  const cx = ox + (r.x + r.w / 2) * g, cy = oy + (r.y + r.h / 2) * g;
  const lh = fit.fs * Render.SHAPE_TEXT_LINE_HEIGHT, y0 = -(fit.lines.length - 1) * lh / 2;
  ctx.save();
  ctx.translate(cx, cy);
  if (quarter) ctx.rotate(quarter * Math.PI / 2);
  ctx.font = '700 ' + fit.fs + 'px ' + FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = text.color && text.color !== 'auto' ? text.color : U.contrast(st.fill);
  fit.lines.forEach(function (l, i) { if (l) ctx.fillText(l, 0, y0 + i * lh); });
  ctx.restore();
}

function drawShape(scene, s, ghost) {
  if (s.kind === 'line') {
    strokeLine(Render.ctx, s, s.style || Schema.defaultLineStyle(), 1 / Render.cam.scale, ghost);
    return;
  }
  const geo = Shapes.resolve(App.project(), s);
  if (!geo) return;
  const ctx = Render.ctx, g = scene.grid.size, ox = scene.grid.offsetX + s.x, oy = scene.grid.offsetY + s.y;
  const px = 1 / Render.cam.scale, st = s.style;
  const a = ghost ? st.fillOpacity * 0.6 : st.fillOpacity;
  const def = st.texture ? Textures.get(st.texture) : null, mode = def ? def.mode : 'flat';
  const rad = Shapes.normAngle(s.angle) * Math.PI / 180;
  // 背景图：取代填充颜色，裁剪在占格轮廓内。放置前的预览没有图片；素材已不存在时退回纯色填充。
  const imgAsset = !ghost && st.assetId ? App.project().assets[st.assetId] : null;
  const imgEntry = imgAsset ? Render.image(imgAsset) : null;
  ctx.save();
  if (rad) {   // 任意旋转：整个占格图形（填充 + 边框）绕占格外接框中心一起转，阶梯状边缘跟着倾斜
    const b = geo.bounds, cx = ox + (b.minX + b.maxX + 1) / 2 * g, cy = oy + (b.minY + b.maxY + 1) / 2 * g;
    ctx.translate(cx, cy);
    ctx.rotate(rad);
    ctx.translate(-cx, -cy);
  }
  if (a > 0) {
    const e = 0.5 * px;
    if (imgEntry && imgEntry.ready) drawShapeImage(ctx, imgEntry, imgAsset, geo, g, ox, oy, a, e, st.imageFit, Shapes.normRotation(s.rotation));
    else if (imgEntry && !imgEntry.error) { /* 图片还在解码：这一帧先不画，等解码完成后重绘 */ }
    else if (def && mode === 'block') drawReliefTerrain(ctx, def, st, geo, g, ox, oy, a, e);
    else if (def && mode === 'overlay') drawOverlayTerrain(ctx, def, st, geo, g, ox, oy, a, e);
    else {
      cellPath(ctx, geo.cells, g, ox, oy, e);
      const pat = def ? Textures.pattern(ctx, st.texture, st.tint, g, Shapes.normRotation(s.rotation), ox, oy, geo.cols, geo.rows) : null;
      if (pat) {
        ctx.globalAlpha = a;
        ctx.imageSmoothingEnabled = false;   // 最近邻采样，放大后仍是清晰的像素块
        ctx.fillStyle = pat;
        ctx.fill();
        ctx.imageSmoothingEnabled = true;
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = U.rgba(st.fill, a);
        ctx.fill();
      }
    }
  }
  if (st.border || (ghost && mode !== 'object' && mode !== 'overlay')) {
    const E = geo.edges;
    ctx.beginPath();
    for (let i = 0; i < E.length; i += 4) {
      ctx.moveTo(ox + E[i] * g, oy + E[i + 1] * g);
      ctx.lineTo(ox + E[i + 2] * g, oy + E[i + 3] * g);
    }
    ctx.lineCap = 'square';
    ctx.lineWidth = Math.max(1, st.borderWidth || 2) * px;
    ctx.strokeStyle = ghost ? '#ffffff' : st.borderColor;
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  // 文字除了这里的余角，还会在 drawShapeText 里按 rotation 转过的直角数一起转（合计 = 总角度）
  if (!ghost && s.text) drawShapeText(ctx, geo, g, ox, oy, st, s.text, Shapes.normRotation(s.rotation));
  ctx.restore();
}

// 形状背景图：按占格裁剪后画进外接框。fit = 'contain' 等比居中（放不满处留空）、'stretch' 拉伸铺满、
// 'cover' 等比放大到铺满（超出部分被轮廓裁掉）。透明度沿用填充透明度；超大图用预缩小的副本绘制。
// 图片固定在形状自己的占格方向上：先按形状自己方向上的宽高适配，再随 rotation 转过的直角数一起转
// （与形状文字同一套规则），任意角度由外层的 rotate 负责。
function drawShapeImage(ctx, entry, asset, geo, g, ox, oy, a, pad, fit, quarter) {
  const b = geo.bounds, x = ox + b.minX * g, y = oy + b.minY * g;
  const bw = (b.maxX - b.minX + 1) * g, bh = (b.maxY - b.minY + 1) * g;
  const w = quarter % 2 ? bh : bw, h = quarter % 2 ? bw : bh;   // 形状自己方向上的宽高
  let src = entry.img, sw = asset.w, sh = asset.h;
  if (Math.max(asset.w, asset.h) > 2048) { src = smallImage(entry, asset); sw = src.width; sh = src.height; }
  let dw = w, dh = h;
  if (fit !== 'stretch') {
    const k = fit === 'cover' ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
    dw = sw * k; dh = sh * k;
  }
  ctx.save();
  cellPath(ctx, geo.cells, g, ox, oy, pad);
  ctx.clip();
  ctx.globalAlpha = a;
  if (quarter) {
    ctx.translate(x + bw / 2, y + bh / 2);
    ctx.rotate(quarter * Math.PI / 2);
    ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  } else ctx.drawImage(src, x + (bw - dw) / 2, y + (bh - dh) / 2, dw, dh);
  ctx.restore();
}

// 放置形状前的预览
Render.drawGhost = function (scene, ghost) {
  drawShape(scene, { templateId: ghost.templateId, params: ghost.params, rotation: ghost.rotation, x: ghost.x, y: ghost.y, style: Schema.defaultStyle() }, true);
};
// 地形工具拖拽时的预览（没有 id，不进几何缓存）
Render.drawTerrainGhost = function (scene, r, pt) {
  drawShape(scene, { kind: 'terrain', cells: Shapes.rectCells(r.cols, r.rows), cols: r.cols, rows: r.rows, rotation: 0, x: r.x, y: r.y,
    style: Object.assign(Schema.defaultTerrainStyle(), { fill: '#ffffff', fillOpacity: 0.7, texture: pt.texture, tint: pt.tint, border: !pt.def || pt.def.border !== false }) }, true);
};

// 棋子外形轮廓：圆形、方形、切角方形（四个角各切掉 30% 半径）
function tokenPath(ctx, x, y, r, shape) {
  ctx.beginPath();
  if (shape === 'square') { ctx.rect(x - r, y - r, r * 2, r * 2); return; }
  if (shape === 'cut') {
    const c = r * 0.3;
    ctx.moveTo(x - r + c, y - r); ctx.lineTo(x + r - c, y - r); ctx.lineTo(x + r, y - r + c); ctx.lineTo(x + r, y + r - c);
    ctx.lineTo(x + r - c, y + r); ctx.lineTo(x - r + c, y + r); ctx.lineTo(x - r, y + r - c); ctx.lineTo(x - r, y - r + c);
    ctx.closePath();
    return;
  }
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

// 名字 / 血条内移布局。R 是棋子的屏幕半径（1×1、100% 时 32 px），px = 1/缩放（每屏幕像素多少地图单位）。
// 名字在轮廓上缘，缩写在名字与底部组件之间的空档，血条与数字在格子下缘内侧。

// 棋子轮廓在距中心 |ay| 个屏幕像素处的半宽：圆形取弦宽，切角方形去掉斜角，方形恒为 R。
function tokenShapeHalf(shape, R, ay) {
  ay = Math.abs(ay);
  if (shape === 'square') return R;
  if (shape === 'cut') return ay <= R * 0.7 ? R : R * 1.7 - ay;
  return Math.sqrt(Math.max(0, R * R - ay * ay));
}
// 单行名字适配：先整体等比缩小到不小于 fsMin；仍放不下才从末尾省略。
function fitTokenLine(ctx, raw, maxW, fsMax, fsMin, weight) {
  ctx.font = weight + ' ' + fsMax + 'px ' + FONT;
  const fullW = ctx.measureText(raw).width;
  if (fullW <= maxW) return { text: raw, fs: fsMax };
  const fsCand = fsMax * maxW / fullW;
  if (fsCand >= fsMin) return { text: raw, fs: fsCand };
  ctx.font = weight + ' ' + fsMin + 'px ' + FONT;
  const chars = Array.from(raw);
  for (let n = chars.length - 1; n >= 1; n--) {
    const s = chars.slice(0, n).join('') + '…';
    if (ctx.measureText(s).width <= maxW + 0.25) return { text: s, fs: fsMin };
  }
  return { text: '', fs: fsMin };
}
Render.insideLayout = function (scene, t, r, s, px) {
  const R = r * s, shape = t.base.shape, ctx = Render.ctx, EPS = 1e-9;
  const pad = Math.max(2, Math.min(8, R * 0.12));   // 名字 / 格内元素距外沿的屏幕像素
  ctx.save();
  // ---- 名字：上缘内侧，按所在高度的轮廓宽度缩字，必要时省略；低于 TEXT_MIN_SCALE 不画 ----
  let name = null;
  if (scene.view.labels && t.display.label && t.base.name && s + EPS >= Render.TEXT_MIN_SCALE) {
    const raw = String(t.base.name);
    const fsMax = U.clamp(R * 0.40, 8.5, 15);
    const fsMin = 8;
    let fs = fsMax, fit = null;
    for (let i = 0; i < 6; i++) {
      const cy = -R + pad + fs / 2;
      const half = tokenShapeHalf(shape, R, cy);
      const inset = Math.max(0.5, R * 0.02);
      const maxW = Math.max(0, 2 * half - 2 * inset);
      fit = fitTokenLine(ctx, raw, maxW, fsMax, fsMin, '600');
      if (!fit.text) break;
      if (Math.abs(fit.fs - fs) < 0.05) { fs = fit.fs; break; }
      fs = fit.fs;
    }
    if (fit && fit.text) name = { text: fit.text, fs: fit.fs, cy: -R + pad + fit.fs / 2 };
  }
  // ---- 血条：格子下缘内侧，与格子等宽会首尾相接，所以左右和底部都按 R 的比例内缩 ----
  let bar = null;
  const bind = (App.project().visualBindings || []).find(function (b) { return !!b && b.type === 'bar'; });
  if (bind && scene.view.bars && t.display[bind.target] !== false) {
    const max = t.data[bind.max];
    if (U.isNum(max) && max > 0) {
      const cur = t.data[bind.source];
      const inset = R * Render.BAR_INSET_RATIO;       // 左右、底部留出的屏幕像素；相邻两条之间因此有 2×inset 的空隙
      const bh = U.clamp(R * 0.18, 4, 9.5);           // 条高
      const fsBar = U.clamp(R * 0.29, 7, 10.5);       // 数字字号（屏幕像素）
      const showText = s + EPS >= Render.BAR_TEXT_MIN_SCALE;
      const text = showText ? (U.isNum(cur) ? U.fmt(cur) : '–') + '/' + U.fmt(max) : '';
      const downed = App.isDowned(t);
      const thh = Math.max(bh * 0.6, 3);               // 与 drawDeathTrack 一致的死阈条高度
      const normalBottomY = R - inset;                 // 未濒死时血条底边相对棋子中心的位置
      // 进入死阈时把血条向上让出死阈条的位置，死阈条仍在血条下面，血条不会横向弹跳
      const barBottomY = downed ? normalBottomY - thh - 1.5 : normalBottomY;
      const bwScreen = 2 * R - 2 * inset;              // 比格子窄：圆形、方形、切角同宽
      const bw = bwScreen * px;
      const bx = t.base.x - bw / 2;
      const barTopY = barBottomY - bh;
      const by = t.base.y + barTopY * px;   // barLayout.by 沿用原接口：血条矩形的上沿（地图坐标）
      // 数字用字母基线绘制：基线在条上沿上方 BAR_DIGIT_GAP px，墨迹下沿几乎贴住条
      const baselineY = barTopY - Render.BAR_DIGIT_GAP;
      let digitTopY = null;
      if (showText && text) {
        ctx.font = '700 ' + fsBar + 'px ' + FONT;
        const metrics = ctx.measureText(text);
        const ascent = metrics.actualBoundingBoxAscent > 0 ? metrics.actualBoundingBoxAscent : fsBar * 0.75;
        digitTopY = baselineY - ascent;
      }
      bar = {
        bx: bx, by: by, bw: bw, bh: bh * px, bwScreen: bwScreen, bhScreen: bh, inset: inset,
        bottomY: barBottomY, topY: barTopY, textY: showText ? t.base.y + baselineY * px : 0, textYpx: baselineY, digitTopY: digitTopY,
        fs: fsBar * px, fsScreen: fsBar, text: text, showText: showText,
        trackY: t.base.y + (barBottomY + 1.5) * px, textBaseline: 'alphabetic', digitGap: Render.BAR_DIGIT_GAP
      };
    }
  }
  // ---- 护盾 / 装甲：固定的“图标＋余额”行，不占伤害 / 命中徽标的中央位置 ----
  // 有血条时放在血条数字（低缩放隐藏数字时为血条上沿）之上；没有血条时放在下缘内侧。
  // 缩写只使用它上方的剩余空档，因此显示这两个新标记时不会被盖住。
  const pools = Render.poolBadgeLayout(ctx, t, R);
  if (pools) {
    const anchor = bar ? (bar.showText && bar.digitTopY !== null ? bar.digitTopY : bar.topY) : (R - Math.min(pad, R * 0.5));
    pools.bottomY = anchor - (bar ? 1.7 : 0);
    pools.centerY = pools.bottomY - pools.height / 2;
    pools.topY = pools.centerY - pools.height / 2;
  }
  // ---- 缩写：不受缩放阈值影响，始终绘制。可缩进空档就缩，极低缩放下空档不够时按 R 比例居中兜底 ----
  let abbr = null;
  const abbrRaw = t.base.abbr || '';
  if (abbrRaw) {
    const origFs = R * (abbrRaw.length > 2 ? 0.62 : abbrRaw.length > 1 ? 0.82 : 1.05);
    const safePad = Math.min(pad, R * 0.5);
    const topBand = name ? (-R + pad + name.fs + Render.ABBR_NAME_GAP) : (-R + safePad);
    const bottomBand = pools ? pools.topY : bar ? (bar.showText ? bar.digitTopY : bar.topY) : (R - safePad);
    const room = bottomBand - topBand - Render.ABBR_BOTTOM_CLEARANCE;
    if (room > 0.5) abbr = { fs: Math.min(origFs, room), cy: (topBand + bottomBand) / 2, origFs: origFs, fallback: false };
    else abbr = { fs: Math.min(origFs, Math.max(0.5, R * Render.ABBR_FALLBACK_RATIO)), cy: 0, origFs: origFs, fallback: true };
  }
  ctx.restore();
  return { name: name, bar: bar, abbr: abbr, pools: pools, pad: pad, R: R, shape: shape };
};

// 每帧缓存一次内移布局：棋子本体（缩写）和覆盖层（名字、血条）共用，避免重复量文字。
function tokenInsideLayout(scene, t, r) {
  const frame = Render._insideFrame;
  if (frame && frame.scene === scene && frame.scale === Render.cam.scale && frame.byId.has(t.id)) return frame.byId.get(t.id);
  const val = Render.insideLayout(scene, t, r, Render.cam.scale, 1 / Render.cam.scale);
  if (frame && frame.scene === scene) frame.byId.set(t.id, val);
  return val;
}

function drawTokenBody(scene, t) {
  const ctx = Render.ctx, b = t.base, r = App.tokenRadius(scene, t), px = 1 / Render.cam.scale;
  const fillOpacity = U.clamp(U.num(b.fillOpacity, 1), 0, 1);
  const borderOpacity = U.clamp(U.num(b.borderOpacity, 1), 0, 1);
  ctx.save();
  let drew = false;
  if (b.assetId) {
    const asset = App.project().assets[b.assetId];
    if (asset) {
      const e = Render.image(asset);
      if (e.ready) {
        const side = Math.min(asset.w, asset.h);
        ctx.save();
        tokenPath(ctx, b.x, b.y, r, b.shape); ctx.clip();
        ctx.globalAlpha = fillOpacity;
        ctx.drawImage(e.img, (asset.w - side) / 2, (asset.h - side) / 2, side, side, b.x - r, b.y - r, r * 2, r * 2);
        ctx.restore();
        drew = true;
      }
    }
  }
  if (!drew) {
    tokenPath(ctx, b.x, b.y, r, b.shape);
    ctx.save();
    ctx.globalAlpha = fillOpacity;
    ctx.fillStyle = b.color; ctx.fill();
    ctx.restore();
    // 纯色棋子的名字缩写始终绘制（不受显示比例、名称标签开关影响）；图片棋子不画缩写。
    const abbr = b.abbr || '';
    if (abbr) {
      const inside = tokenInsideLayout(scene, t, r);
      if (inside && inside.abbr) {
        const fs = inside.abbr.fs * px;
        ctx.font = '600 ' + fs + 'px ' + FONT;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = U.contrast(b.color);
        ctx.fillText(abbr, b.x, b.y + inside.abbr.cy * px);
      }
    }
  }
  // 只描设置的边缘颜色；不再先描一圈更宽的半透明黑边，避免边缘色内外各露出一层黑边。
  ctx.save();
  ctx.globalAlpha = borderOpacity;
  tokenPath(ctx, b.x, b.y, r, b.shape);
  ctx.lineWidth = Math.max(1.5 * px, r * 0.07);
  ctx.strokeStyle = b.borderColor || (drew ? '#ffffff' : U.shade(b.color, -0.35)); ctx.stroke();
  ctx.restore();
  if (App.isDead(t)) {
    // 生命值突破死阈（死亡）：压暗并打叉，但不删除棋子。濒死（进入死阈但未死亡）不打叉，由血条下方的死阈条表示
    tokenPath(ctx, b.x, b.y, r, b.shape);
    ctx.fillStyle = 'rgba(13,15,20,0.55)'; ctx.fill();
    const k = r * 0.42;
    ctx.beginPath();
    ctx.moveTo(b.x - k, b.y - k); ctx.lineTo(b.x + k, b.y + k);
    ctx.moveTo(b.x + k, b.y - k); ctx.lineTo(b.x - k, b.y + k);
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2 * px, r * 0.1);
    ctx.strokeStyle = '#ff6b6b'; ctx.stroke();
  }
  ctx.restore();
}

function barColor(bind, ratio) {
  const stops = (Array.isArray(bind.colorStops) ? bind.colorStops : []).slice().sort(function (a, b) { return b.min - a.min; });
  for (const s of stops) if (ratio >= s.min) return s.color;
  return stops.length ? stops[stops.length - 1].color : '#3fb950';
}

// 视觉绑定渲染器：按绑定类型分发。首版内置“数值条（生命值 → 血条）”；
// 以后要增加文字、颜色、边框、状态图标等绑定时，用 Render.registerBinding 登记即可，不需要改绘制循环。
Render.bindings = {};
Render.registerBinding = function (type, fn) { Render.bindings[type] = fn; };
// 血条布局（地图单位）：血条在格子下缘内侧，与格子相比左右、底部各内缩 R×BAR_INSET_RATIO；
// 数字在条正上方并贴住条（字母基线），低于 BAR_TEXT_MIN_SCALE 时不显示；无有效最大生命值时不画。
Render.barLayout = function (scene, t, bind, g) {
  const inside = Render.insideLayout(scene, t, g.r, g.s, g.px);
  return inside ? inside.bar : null;
};
Render.registerBinding('bar', function (ctx, scene, t, bind, g) {
  if (!scene.view.bars) return;
  const layout = Render.barLayout(scene, t, bind, g);
  if (!layout) return;
  const max = t.data[bind.max], cur = t.data[bind.source];
  const ratio = U.clamp(U.isNum(cur) ? cur / max : 0, 0, 1);
  const bx = layout.bx, by = layout.by, bw = layout.bw, bh = layout.bh;
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = barColor(bind, ratio);
  ctx.fillRect(bx, by, bw * ratio, bh);
  ctx.lineWidth = g.px;
  ctx.strokeStyle = App.isDowned(t) ? '#ff6b6b' : 'rgba(255,255,255,0.8)';
  ctx.strokeRect(bx, by, bw, bh);
  drawDeathTrack(ctx, t, g, bx, layout.trackY, bw, bh);
  if (!layout.showText) return;
  // 血条数字：白色小字加淡深色描边，不带字母前缀（例如 17/44）。比血条宽时先缩小字号，最小 7 像素。
  let fsScreen = layout.fsScreen;
  ctx.save();
  ctx.font = '700 ' + (fsScreen * g.px) + 'px ' + FONT;
  const width = ctx.measureText(layout.text).width;
  if (width > bw) {
    fsScreen = Math.max(7, fsScreen * bw / width);
    ctx.font = '700 ' + (fsScreen * g.px) + 'px ' + FONT;
  }
  ctx.textAlign = 'center'; ctx.textBaseline = layout.textBaseline || 'alphabetic'; ctx.lineJoin = 'round';
  ctx.lineWidth = 2.2 * g.px; ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(layout.text, bx + bw / 2, layout.textY);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(layout.text, bx + bw / 2, layout.textY);
  ctx.restore();
});

// 死阈条：生命值降到 0 以下时出现在血条下方，和血条同一比例。
// 长度 = 死阈，紫色从左往右填，填满即死亡；末端画一个小骷髅标出死亡线。
function drawDeathTrack(ctx, t, g, x, y, bw, bh) {
  if (!App.isDowned(t)) return;
  const th = App.deathThreshold(t), max = t.data.hpMax;
  if (th === null || !U.isNum(max) || max <= 0) return;
  const tw = bw * Math.max(th, 0) / max, thh = Math.max(bh * 0.6, 3 * g.px);
  const dead = App.isDead(t);
  const ratio = th > 0 ? U.clamp(-t.data.hpCurrent / th, 0, 1) : 1;
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.fillRect(x, y, tw, thh);
  ctx.fillStyle = '#9b59b6';
  ctx.fillRect(x, y, tw * ratio, thh);
  ctx.lineWidth = g.px;
  ctx.strokeStyle = dead ? '#ff6b6b' : 'rgba(255,255,255,0.8)';
  ctx.strokeRect(x, y, tw, thh);
  // 骷髅：头骨圆、颌骨方块、两个眼窝；未死亡时半透明
  const k = Math.max(thh * 1.6, 7 * g.px), cx = x + tw + k * 0.75, cy = y + thh / 2 + k * 0.15;
  ctx.globalAlpha = dead ? 1 : 0.6;
  ctx.fillStyle = '#e8e6df';
  ctx.beginPath(); ctx.arc(cx, cy - k * 0.12, k * 0.42, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(cx - k * 0.22, cy + k * 0.12, k * 0.44, k * 0.3);
  ctx.fillStyle = '#111418';
  ctx.fillRect(cx - k * 0.22, cy - k * 0.2, k * 0.14, k * 0.14);
  ctx.fillRect(cx + k * 0.08, cy - k * 0.2, k * 0.14, k * 0.14);
  ctx.globalAlpha = 1;
}

// 圆角路径：供护盾 / 装甲的独立小徽标复用。
function poolBadgePath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// 护盾 / 装甲的专属矢量图标：护盾是尖底盾牌，装甲是带双肩的胸甲剪影。
// 不依赖表情字体或外部资源，离线单文件与整场截图使用同一套绘制。
function drawPoolIcon(ctx, poolId, cx, cy, z, ink) {
  ctx.save();
  ctx.fillStyle = ink;
  ctx.beginPath();
  if (poolId === 'armor') {
    ctx.moveTo(cx - z * 0.56, cy - z * 0.34);
    ctx.quadraticCurveTo(cx - z * 0.36, cy - z * 0.55, cx - z * 0.18, cy - z * 0.31);
    ctx.lineTo(cx + z * 0.18, cy - z * 0.31);
    ctx.quadraticCurveTo(cx + z * 0.36, cy - z * 0.55, cx + z * 0.56, cy - z * 0.34);
    ctx.lineTo(cx + z * 0.45, cy + z * 0.46);
    ctx.quadraticCurveTo(cx, cy + z * 0.64, cx - z * 0.45, cy + z * 0.46);
  } else {
    ctx.moveTo(cx - z * 0.48, cy - z * 0.50);
    ctx.lineTo(cx + z * 0.48, cy - z * 0.50);
    ctx.lineTo(cx + z * 0.48, cy + z * 0.02);
    ctx.bezierCurveTo(cx + z * 0.45, cy + z * 0.30, cx + z * 0.22, cy + z * 0.52, cx, cy + z * 0.61);
    ctx.bezierCurveTo(cx - z * 0.22, cy + z * 0.52, cx - z * 0.45, cy + z * 0.30, cx - z * 0.48, cy + z * 0.02);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// 两个池各自画成一枚“图标＋数字”的徽标；只画余额为正的池，绝不按某个上限画填充比例。
function drawPoolBadges(ctx, t, g, layout) {
  const px = g.px, b = t.base, cy = b.y + layout.centerY * px;
  layout.items.forEach(function (item) {
    const def = Render.POOL_STYLES[item.id];
    if (!def) return;
    const left = b.x + item.left * px, top = cy - layout.height / 2 * px;
    const w = item.width * px, hh = layout.height * px, fs = item.fs * px;
    ctx.save();
    poolBadgePath(ctx, left, top, w, hh, Math.min(hh * 0.32, fs * 0.34));
    ctx.fillStyle = def.fill;
    ctx.fill();
    ctx.lineWidth = Math.max(1.35 * px, fs * 0.11);
    ctx.strokeStyle = 'rgba(0,0,0,0.84)';
    ctx.stroke();
    drawPoolIcon(ctx, item.id, b.x + item.iconDx * px, cy, item.iconSize * px, def.ink);
    ctx.font = '800 ' + fs + 'px ' + FONT;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = def.ink;
    ctx.fillText(item.text, b.x + item.textDx * px, cy + fs * 0.035);
    ctx.restore();
  });
}

function drawTokenOverlay(scene, t) {
  const ctx = Render.ctx, b = t.base, r = App.tokenRadius(scene, t), s = Render.cam.scale, px = 1 / s;
  ctx.save();
  const inside = tokenInsideLayout(scene, t, r);
  const nm = inside && inside.name;
  if (nm) {
    ctx.font = '600 ' + (nm.fs * px) + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.2, nm.fs * 0.20) * px;
    ctx.strokeStyle = 'rgba(0,0,0,0.88)';
    const nx = b.x, ny = b.y + nm.cy * px;
    ctx.strokeText(nm.text, nx, ny);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(nm.text, nx, ny);
  }
  // 视觉组件：按工程里的视觉绑定列表分发绘制
  App.project().visualBindings.forEach(function (bind) {
    if (!bind || typeof bind !== 'object') return;
    const fn = Render.bindings[bind.type];
    if (fn && t.display[bind.target] !== false) fn(ctx, scene, t, bind, { r: r, s: s, px: px });
  });
  const g = { r: r, s: s, px: px };
  if (inside && inside.pools) drawPoolBadges(ctx, t, g, inside.pools);
  const hasHit = t.data.hitMark === 'hit' || t.data.hitMark === 'miss';
  const hasDamage = Number.isSafeInteger(t.data.damageMark) && t.data.damageMark >= 0;
  if (hasHit && hasDamage) {
    // 两种标记同时存在时上下排布，各自完整可见，不叠在一起。
    const fsScreen = markFontScreen(g), fs = fsScreen * px;
    const padY = Math.max(2.1 * px, fs * 0.20), gap = Math.max(2.5 * px, fs * 0.20);
    const offset = (fs + padY * 2 + gap) / 2;
    drawHitMark(ctx, t, g, b.y - offset);
    drawDamageMark(ctx, t, g, b.y + offset);
  } else if (hasHit) drawHitMark(ctx, t, g);
  else if (hasDamage) drawDamageMark(ctx, t, g);
  ctx.restore();
}

// 标记字号随棋子屏幕半径缩放，但保持可读；HIT! / MISS / -N / ZERO 共用同一尺寸规则。
function markFontScreen(g) {
  return U.clamp(g.r * g.s * 0.36, Render.HIT_MARK_FONT_MIN, Render.HIT_MARK_FONT_MAX);
}
// 在指定中心点叠一个高对比度圆角徽标：深色文字加暗色描边。
// 画在棋子覆盖层，因而受棋子显隐 / 图层 / 迷雾规则约束；Render.draw({clean:true}) 仍会保留它。
function drawMarkBadge(ctx, text, def, cx, cy, g, fsScreen) {
  const px = g.px, fs = fsScreen * px;   // 地图坐标单位；乘相机缩放后即屏幕字号
  ctx.save();
  ctx.font = '800 ' + fs + 'px ' + FONT;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const tw = ctx.measureText(text).width;
  const padX = Math.max(2.6 * px, fs * 0.30), padY = Math.max(2.1 * px, fs * 0.20);
  const bw = tw + padX * 2, bh = fs + padY * 2, x = cx - bw / 2, y = cy - bh / 2;
  const rad = Math.min(bh * 0.30, bw * 0.22, 6 * px);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + bw - rad, y); ctx.quadraticCurveTo(x + bw, y, x + bw, y + rad);
  ctx.lineTo(x + bw, y + bh - rad); ctx.quadraticCurveTo(x + bw, y + bh, x + bw - rad, y + bh);
  ctx.lineTo(x + rad, y + bh); ctx.quadraticCurveTo(x, y + bh, x, y + bh - rad);
  ctx.lineTo(x, y + rad); ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  ctx.fillStyle = def.fill; ctx.fill();
  ctx.lineWidth = Math.max(1.5 * px, fs * 0.13); ctx.strokeStyle = 'rgba(0,0,0,0.86)'; ctx.stroke();
  ctx.fillStyle = def.ink;
  ctx.fillText(text, cx, cy + fs * 0.035);
  ctx.restore();
}
// HIT! 为亮绿底，MISS 为亮红底；两者仍优先画在棋子中央。传入 centerY 时画在指定高度（与伤害标记共存）。
function drawHitMark(ctx, t, g, centerY) {
  const def = Render.HIT_MARK_STYLES[t.data.hitMark];
  if (!def) return;
  drawMarkBadge(ctx, def.text, def, t.base.x, centerY === undefined ? t.base.y : centerY, g, markFontScreen(g));
}
// 伤害标记：首条正数显示为 -N、零伤害显示 ZERO，后面带队列条数（&n）。首条数据是已应用过抗性的非负整数，
// 渲染层不再计算伤害；队列只显示条数，具体内容在“处理明细”里看。
// 文本变长时按棋子宽度缩小字号（与护盾 / 装甲徽标同一套可用宽度），避免溢出格子。
function drawDamageMark(ctx, t, g, centerY) {
  const mark = t.data.damageMark;
  if (!Number.isSafeInteger(mark) || mark < 0) return;
  const def = mark === 0 ? Render.DAMAGE_MARK_STYLES.zero : Render.DAMAGE_MARK_STYLES.damage;
  const text = Render.damageMarkText(mark, Schema.damageQueueOf(t).length);
  const maxW = Math.max(12, g.r * g.s * 1.84);
  let fs = markFontScreen(g);
  for (let pass = 0; pass < 24; pass++) {
    ctx.save();
    ctx.font = '800 ' + fs + 'px ' + FONT;
    const width = ctx.measureText(text).width + 2 * Math.max(2.6, fs * 0.30);
    ctx.restore();
    if (width <= maxW || fs <= Render.DAMAGE_MARK_FONT_MIN) break;
    fs = Math.max(Render.DAMAGE_MARK_FONT_MIN, fs * 0.92);
  }
  drawMarkBadge(ctx, text, def, t.base.x, centerY === undefined ? t.base.y : centerY, g, fs);
}

function drawFog(scene) {
  const f = scene.fog;
  if (!f.cols || !f.rows) return;
  const key = scene.id + ':' + f.cols + 'x' + f.rows;
  if (Render.fogKey !== key || Render.fogCells !== f.cells) {
    const cv = Render.fogCanvas;
    if (cv.width !== f.cols || cv.height !== f.rows) { cv.width = f.cols; cv.height = f.rows; }
    const c = cv.getContext('2d');
    const img = c.createImageData(f.cols, f.rows), d = img.data;
    for (let i = 0; i < f.cells.length; i++) {
      if (f.cells[i]) { const o = i * 4; d[o] = 8; d[o + 1] = 10; d[o + 2] = 14; d[o + 3] = 238; }
    }
    c.putImageData(img, 0, 0);
    Render.fogKey = key; Render.fogCells = f.cells;
  }
  const ctx = Render.ctx;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(Render.fogCanvas, 0, 0, f.cols * f.cellSize, f.rows * f.cellSize);
  ctx.imageSmoothingEnabled = true;
}

function drawGrid(scene, ext) {
  const g = scene.grid, c = Render.cam, ctx = Render.ctx, px = 1 / c.scale;
  if (g.size * c.scale < 4) return;   // 缩得太小时不绘制，避免糊成一片
  const x0 = Math.max(ext.x, (0 - c.tx) / c.scale), x1 = Math.min(ext.x + ext.w, (Render.width - c.tx) / c.scale);
  const y0 = Math.max(ext.y, (0 - c.ty) / c.scale), y1 = Math.min(ext.y + ext.h, (Render.height - c.ty) / c.scale);
  if (x1 <= x0 || y1 <= y0) return;
  ctx.beginPath();
  let i0 = Math.ceil((x0 - g.offsetX) / g.size - 1e-9), i1 = Math.floor((x1 - g.offsetX) / g.size + 1e-9);
  for (let i = i0; i <= i1; i++) { const x = g.offsetX + i * g.size; ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
  i0 = Math.ceil((y0 - g.offsetY) / g.size - 1e-9); i1 = Math.floor((y1 - g.offsetY) / g.size + 1e-9);
  for (let i = i0; i <= i1; i++) { const y = g.offsetY + i * g.size; ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  ctx.globalAlpha = g.opacity;
  ctx.strokeStyle = g.color;
  ctx.lineWidth = px;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---------- 距离图叠加层（直角距离 = 曼哈顿距离，棋盘距离 = 切比雪夫距离） ----------
Render.DISTANCE_MAX = 10;
Render.DISTANCE_MODES = {
  manhattan: { label: '直角距离', rgb: '255,121,112', line: '#ffe3de' },
  chebyshev: { label: '棋盘距离', rgb: '83,193,255', line: '#d8f0ff' }
};
Render.DISTANCE_CASING = '#0b0d12';   // 等值线的深色衬底：浅色地图上也能看清
// 不透明度表：下标就是距离，0 格（棋子自身）不铺色；两端都是第 1 环 0.80、第 10 环 0.10。
// 直角距离（红）：由近到远单调变淡，每一环都比上一环浅。
Render.DISTANCE_ALPHA = [0, 0.80, 0.72, 0.64, 0.57, 0.49, 0.41, 0.33, 0.26, 0.18, 0.10];
// 棋盘距离（蓝）：明暗交替，奇偶两列各自逐环变淡；相邻两环始终至少差 0.10，比单调渐淡更容易数环。
Render.DISTANCE_ALPHA_ALT = [0, 0.80, 0.46, 0.66, 0.35, 0.53, 0.24, 0.39, 0.15, 0.25, 0.10];
Render.distanceAlpha = function (mode, d) {
  return (mode === 'chebyshev' ? Render.DISTANCE_ALPHA_ALT : Render.DISTANCE_ALPHA)[d] || 0;
};
// 距离数字：第 1 环紧贴棋子、不言自明，不标；从第 2 环标到第 10 环。
Render.DISTANCE_NUMBER_FIRST = 2;
// 格子在屏幕上的边长小于这个像素值时不画数字：缩得太小时数字会糊成一片（色块和等值线照常显示）。
Render.DISTANCE_NUMBER_MIN_CELL = 18;

// 棋子外接正方形碰到的格子集合（连续矩形）。奇偶尺寸和未吸附位置都按实际覆盖计算。
Render.tokenFootprint = function (scene, token) {
  const g = scene.grid, r = App.tokenRadius(scene, token), eps = 1e-9;
  const left = token.base.x - r, top = token.base.y - r, right = token.base.x + r, bottom = token.base.y + r;
  return {
    minX: Math.floor((left - g.offsetX) / g.size + eps),
    maxX: Math.ceil((right - g.offsetX) / g.size - eps) - 1,
    minY: Math.floor((top - g.offsetY) / g.size + eps),
    maxY: Math.ceil((bottom - g.offsetY) / g.size - eps) - 1
  };
};
// 到棋子覆盖格集合的最短格距。覆盖格本身为 0，向外按所选棋盘度量扩展。
Render.distanceAt = function (fp, cx, cy, mode) {
  const dx = cx < fp.minX ? fp.minX - cx : cx > fp.maxX ? cx - fp.maxX : 0;
  const dy = cy < fp.minY ? fp.minY - cy : cy > fp.maxY ? cy - fp.maxY : 0;
  return mode === 'chebyshev' ? Math.max(dx, dy) : dx + dy;
};
// 只有距离图开启并恰好单选一枚可见棋子时生效；选其他对象、框选多枚或未选时返回 null。
Render.distanceMapSpec = function (scene) {
  const mode = App.state.ui.distanceMap || 'off', cfg = Render.DISTANCE_MODES[mode];
  const sel = App.state.selected || [];
  if (!scene || !cfg || sel.length !== 1 || sel[0].type !== 'token') return null;
  const t = scene.tokens.find(function (x) { return x.id === sel[0].id; });
  if (!t || !t.base.visible) return null;
  return { mode: mode, label: cfg.label, rgb: cfg.rgb, line: cfg.line, tokenId: t.id, tokenName: t.base.name,
    footprint: Render.tokenFootprint(scene, t), center: { x: t.base.x, y: t.base.y } };
};
// 战场内 1～10 格的所有格子。0 格属于棋子本身，不画；超出 10 格也不画。
Render.distanceCells = function (scene, spec) {
  const g = scene.grid, ext = App.worldExtent(scene), size = g.size;
  const cx0 = Math.floor((ext.x - g.offsetX) / size), cx1 = Math.ceil((ext.x + ext.w - g.offsetX) / size) - 1;
  const cy0 = Math.floor((ext.y - g.offsetY) / size), cy1 = Math.ceil((ext.y + ext.h - g.offsetY) / size) - 1;
  const out = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const d = Render.distanceAt(spec.footprint, cx, cy, spec.mode);
      if (d < 1 || d > Render.DISTANCE_MAX) continue;
      const x = g.offsetX + cx * size, y = g.offsetY + cy * size;
      if (Math.min(x + size, ext.x + ext.w) <= Math.max(x, ext.x) || Math.min(y + size, ext.y + ext.h) <= Math.max(y, ext.y)) continue;
      out.push({ cx: cx, cy: cy, d: d, x: x, y: y });
    }
  }
  return out;
};
// 需要标数字的位置（地图坐标）；数字没有底框，直接写在格子上。
// 直角距离：2～10 环的每一格都标，数字在格子中心。
// 棋盘距离：只标与棋子中心同一行、同一列的格子，形成十字；数字落在该环的中线上，
//           多格棋子按几何中心取轴线，所以偶数格棋子也是对称的十字。
// 位置落在战场外、或这一环已被战场边界裁掉的，不标。
Render.distanceNumberPoints = function (scene, spec, cells) {
  cells = cells || Render.distanceCells(scene, spec);
  const g = scene.grid, ext = App.worldExtent(scene), fp = spec.footprint, first = Render.DISTANCE_NUMBER_FIRST, out = [];
  const inField = function (x, y) { return x >= ext.x && x < ext.x + ext.w && y >= ext.y && y < ext.y + ext.h; };
  const add = function (x, y, d) { if (d >= first && inField(x, y)) out.push({ d: d, x: x, y: y }); };
  if (spec.mode !== 'chebyshev') {
    cells.forEach(function (c) { add(g.offsetX + (c.cx + 0.5) * g.size, g.offsetY + (c.cy + 0.5) * g.size, c.d); });
    return out;
  }
  const at = new Map(cells.map(function (c) { return [c.cx + ':' + c.cy, c]; }));
  // 中心线穿过的格：用来查这一环是否还在战场内。偶数格棋子的中心正好落在格线上，取左上那一格。
  const clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  const col = clamp(Math.ceil((spec.center.x - g.offsetX) / g.size) - 1, fp.minX, fp.maxX);
  const row = clamp(Math.ceil((spec.center.y - g.offsetY) / g.size) - 1, fp.minY, fp.maxY);
  for (let d = first; d <= Render.DISTANCE_MAX; d++) {
    const e = at.get((fp.maxX + d) + ':' + row), w = at.get((fp.minX - d) + ':' + row);
    const s = at.get(col + ':' + (fp.maxY + d)), n = at.get(col + ':' + (fp.minY - d));
    if (e && e.d === d) add(g.offsetX + (fp.maxX + d + 0.5) * g.size, spec.center.y, d);
    if (w && w.d === d) add(g.offsetX + (fp.minX - d + 0.5) * g.size, spec.center.y, d);
    if (s && s.d === d) add(spec.center.x, g.offsetY + (fp.maxY + d + 0.5) * g.size, d);
    if (n && n.d === d) add(spec.center.x, g.offsetY + (fp.minY - d + 0.5) * g.size, d);
  }
  return out;
};
// 等值线：level k 是第 k 环与第 k+1 环之间的边界（level 0 是棋子覆盖格的外沿，level 10 是整个范围的最外沿）。
// 每条边只收一次：相邻两格都在范围内时，由靠左 / 靠上的那一格负责，样式只取决于 level，与由谁绘制无关。
Render.distanceEdges = function (scene, spec, cells) {
  cells = cells || Render.distanceCells(scene, spec);
  const g = scene.grid, filled = new Set(cells.map(function (c) { return c.cx + ':' + c.cy; })), levels = {};
  cells.forEach(function (c) {
    [[1, 0], [0, 1], [-1, 0], [0, -1]].forEach(function (dir) {
      const nx = c.cx + dir[0], ny = c.cy + dir[1], nd = Render.distanceAt(spec.footprint, nx, ny, spec.mode);
      if (nd === c.d) return;
      if ((dir[0] < 0 || dir[1] < 0) && filled.has(nx + ':' + ny)) return;
      const level = Math.min(c.d, nd);
      const edge = dir[0] !== 0
        ? [dir[0] > 0 ? c.x + g.size : c.x, c.y, dir[0] > 0 ? c.x + g.size : c.x, c.y + g.size]
        : [c.x, dir[1] > 0 ? c.y + g.size : c.y, c.x + g.size, dir[1] > 0 ? c.y + g.size : c.y];
      (levels[level] = levels[level] || []).push(edge);
    });
  });
  return levels;
};
// 画填充色阶、等值边界和距离数字。此层不受 clean / clipExtent 影响：截图必须包含它。
// 它由 Render.draw 在“形状之后、棋子之前”调用，所以其他棋子会盖住色块和数字。
function drawDistanceMap(scene) {
  const spec = Render.distanceMapSpec(scene);
  if (!spec) return;
  const cells = Render.distanceCells(scene, spec), ctx = Render.ctx, g = scene.grid, ext = App.worldExtent(scene), px = 1 / Render.cam.scale;
  const rgb = spec.rgb, bands = {};
  cells.forEach(function (c) { (bands[c.d] = bands[c.d] || []).push(c); });
  ctx.save();
  ctx.beginPath();
  ctx.rect(ext.x, ext.y, ext.w, ext.h);
  ctx.clip();
  // 同一环合成一条路径一次填充：相邻半透明色块之间不会留下发丝状的接缝。
  Object.keys(bands).forEach(function (k) {
    ctx.beginPath();
    bands[k].forEach(function (c) { ctx.rect(c.x, c.y, g.size, g.size); });
    ctx.fillStyle = 'rgba(' + rgb + ',' + Render.distanceAlpha(spec.mode, Number(k)) + ')';
    ctx.fill();
  });
  // 每条等值线整圈同一种粗细和深浅；先垫一层深色衬底，再画一根接近白色的细芯。
  // 线芯取比任何色块都浅的颜色，深色衬底则保证浅色地图上也看得见。
  // 等值线永远贴着格子边界，所以用不透明的“带半宽端头的矩形”逐条填充，而不是描边或半透明路径：
  // 逐条 fillRect 的抗锯齿覆盖是精确的，横线和竖线粗细完全一致（实测同一浏览器里描边和路径填充的横竖抗锯齿并不对称：
  // 1.2 像素宽的横线只覆盖 1.0 像素，竖线覆盖 1.2 像素）；不透明色块在拐角处互相覆盖也不会叠出更深的色斑，
  // 端头延长半宽则让拐角不留缺口。
  const levels = Render.distanceEdges(scene, spec, cells), inner = [], outer = levels[Render.DISTANCE_MAX] || [];
  Object.keys(levels).forEach(function (k) { if (Number(k) !== Render.DISTANCE_MAX) inner.push.apply(inner, levels[k]); });
  const fillEdges = function (edges, width, style) {
    if (!edges.length) return;
    const hw = width * px / 2;
    ctx.fillStyle = style;
    edges.forEach(function (e) {
      if (e[0] === e[2]) ctx.fillRect(e[0] - hw, e[1] - hw, 2 * hw, e[3] - e[1] + 2 * hw);
      else ctx.fillRect(e[0] - hw, e[1] - hw, e[2] - e[0] + 2 * hw, 2 * hw);
    });
  };
  fillEdges(inner, 2.6, Render.DISTANCE_CASING);
  fillEdges(inner, 1.2, spec.line);
  fillEdges(outer, 3.8, Render.DISTANCE_CASING);
  fillEdges(outer, 2.2, spec.line);
  // 距离数字：半透明白字加一圈很淡的深色描边，没有底框；格子在屏幕上太小时不画。
  const cellPx = g.size * Render.cam.scale;
  if (cellPx >= Render.DISTANCE_NUMBER_MIN_CELL) {
    ctx.font = '600 ' + (Math.max(9, Math.min(20, cellPx * 0.42)) * px) + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4 * px; ctx.strokeStyle = 'rgba(10,12,16,0.38)';
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    Render.distanceNumberPoints(scene, spec, cells).forEach(function (p) {
      const text = String(p.d);
      ctx.strokeText(text, p.x, p.y);
      ctx.fillText(text, p.x, p.y);
    });
  }
  ctx.restore();
}

// 旋转把手：单选未锁定的形状时显示在虚线框外（屏幕像素尺寸，不随缩放变化）
Render.HANDLE_R = 6;        // 把手圆点半径
Render.HANDLE_STEM = 18;    // 虚线框边沿到把手圆心的距离
Render.HANDLE_HIT_R = 11;   // 把手可点击半径
// 把手的地图坐标：位于形状自己的“上方”（按总角度 rotation × 90° + angle），随形状一起转。
// 整 90° 折进占格旋转后，把手会出现在虚线框的右（90°）/ 下（180°）/ 左（270°）侧，而不是回到屏幕上方。
// 返回把手圆心 { x, y } 和它在虚线框边沿上的起点 { ex, ey }；转过奇数个直角时取外接框的半宽，否则取半高。
Render.rotateHandleAt = function (f) {
  const px = 1 / Render.cam.scale, half = f.quarter % 2 === 1 ? f.hw : f.hh;
  const edge = half + 5 * px, d = edge + Render.HANDLE_STEM * px;
  const sin = Math.sin(f.totalRad), cos = Math.cos(f.totalRad);
  return { x: f.cx + d * sin, y: f.cy - d * cos, ex: f.cx + edge * sin, ey: f.cy - edge * cos };
};
// 线条选中：先描一道加宽的底色（锁定时灰色虚线），再把线条本身重画在上面；单选未锁定时显示两个端点手柄。
Render.LINE_HANDLE_R = 5.5;
Render.LINE_HANDLE_HIT_R = 10;
function drawLineSelection(scene, s, single) {
  const ctx = Render.ctx, px = 1 / Render.cam.scale, st = s.style || Schema.defaultLineStyle();
  const w = Math.max(1, U.num(st.width, 2)) * px, x1 = s.x, y1 = s.y, x2 = s.x + (s.dx || 0), y2 = s.y + (s.dy || 0);
  ctx.save();
  ctx.lineCap = 'round';
  if (s.locked) { ctx.setLineDash([6 * px, 4 * px]); ctx.strokeStyle = '#c3cbd8'; } else ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = w + 5 * px;
  ctx.beginPath();
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) ctx.arc(x1, y1, (w + 5 * px) / 2, 0, Math.PI * 2);
  else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.stroke();
  ctx.restore();
  strokeLine(ctx, s, st, px, false);
  if (single && !s.locked) {
    [[x1, y1], [x2, y2]].forEach(function (q) {
      ctx.beginPath(); ctx.arc(q[0], q[1], Render.LINE_HANDLE_R * px, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#ffd166'; ctx.stroke();
    });
  }
}

function drawSelection(scene) {
  const refs = App.state.selected || [];
  if (!refs.length) return;
  const ctx = Render.ctx, px = 1 / Render.cam.scale;
  // 把手只在选择工具下可拖动：其他工具里不画，避免出现“看得见却拖不动”的把手
  const showHandles = Tools.currentId === 'select';
  refs.forEach(function (ref) {
    ctx.save();
    if (ref.type === 'token') {
      const t = App.findToken(ref.id);
      if (!t) { ctx.restore(); return; }
      const r = App.tokenRadius(scene, t);
      tokenPath(ctx, t.base.x, t.base.y, r + 3 * px, t.base.shape);
      ctx.lineWidth = 2.5 * px;
      if (t.base.locked || !t.base.visible) { ctx.setLineDash([6 * px, 4 * px]); ctx.strokeStyle = '#c3cbd8'; }
      else ctx.strokeStyle = '#ffd166';
      ctx.stroke();
    } else {
      const s = App.findShape(ref.id);
      if (!s) { ctx.restore(); return; }
      if (s.kind === 'line') { drawLineSelection(scene, s, refs.length === 1 && showHandles); ctx.restore(); return; }
      const f = Shapes.frame(App.project(), scene, s);
      if (!f) { ctx.restore(); return; }
      const geo = f.geo, g = f.g, ox = f.ox, oy = f.oy, E = geo.edges;
      ctx.save();
      if (f.rad) {   // 选中框跟着形状一起转
        ctx.translate(f.cx, f.cy); ctx.rotate(f.rad); ctx.translate(-f.cx, -f.cy);
      }
      ctx.beginPath();
      for (let i = 0; i < E.length; i += 4) {
        ctx.moveTo(ox + E[i] * g, oy + E[i + 1] * g);
        ctx.lineTo(ox + E[i + 2] * g, oy + E[i + 3] * g);
      }
      ctx.lineCap = 'square'; ctx.lineWidth = 3 * px;
      if (s.locked) ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = s.locked ? '#c3cbd8' : '#ffd166';
      ctx.stroke();
      const b = geo.bounds;
      ctx.setLineDash([5 * px, 4 * px]); ctx.lineWidth = px;
      ctx.strokeStyle = s.locked ? 'rgba(195,203,216,0.85)' : 'rgba(255,209,102,0.85)';
      ctx.strokeRect(ox + b.minX * g - 5 * px, oy + b.minY * g - 5 * px, (b.maxX - b.minX + 1) * g + 10 * px, (b.maxY - b.minY + 1) * g + 10 * px);
      ctx.restore();
      // 旋转把手：只在单选、未锁定的形状上显示；锁定时只有灰色虚线。
      // 把手按总角度定位（形状自己的上方），所以在角度旋转之外直接用地图坐标画。
      if (showHandles && refs.length === 1 && !s.locked && s.kind === 'area') {
        const hd = Render.rotateHandleAt(f);
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#ffd166';
        ctx.beginPath(); ctx.moveTo(hd.ex, hd.ey); ctx.lineTo(hd.x, hd.y); ctx.stroke();
        ctx.beginPath(); ctx.arc(hd.x, hd.y, Render.HANDLE_R * px, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd166'; ctx.fill();
        ctx.strokeStyle = '#111418'; ctx.stroke();
      }
    }
    ctx.restore();
  });
}

function drawPings() {
  if (!App.pings.length) return;
  const ctx = Render.ctx, px = 1 / Render.cam.scale, now = performance.now();
  ctx.save();
  for (let i = App.pings.length - 1; i >= 0; i--) {
    const p = App.pings[i], t = (now - p.t0) / 2200;
    if (t >= 1) { App.pings.splice(i, 1); continue; }
    const a = (1 - t).toFixed(3), r0 = p.r * (0.3 + t);
    ctx.beginPath(); ctx.arc(p.x, p.y, r0, 0, Math.PI * 2);
    ctx.lineWidth = 4 * px; ctx.strokeStyle = 'rgba(255,209,102,' + a + ')'; ctx.stroke();
    ctx.beginPath(); ctx.arc(p.x, p.y, r0 * 0.55, 0, Math.PI * 2);
    ctx.lineWidth = 2 * px; ctx.strokeStyle = 'rgba(255,255,255,' + a + ')'; ctx.stroke();
  }
  ctx.restore();
}

// 测量标签等辅助文字：屏幕尺寸恒定，不随缩放变化
Render.drawLabel = function (text, x, y, borderColor) {
  const ctx = this.ctx, px = 1 / this.cam.scale;
  ctx.save();
  ctx.font = '600 ' + (13 * px) + 'px ' + FONT;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 16 * px, hgt = 24 * px, rad = 5 * px;
  const x0 = x - w / 2, y0 = y - hgt / 2;
  ctx.beginPath();
  ctx.moveTo(x0 + rad, y0);
  ctx.lineTo(x0 + w - rad, y0); ctx.arc(x0 + w - rad, y0 + rad, rad, -Math.PI / 2, 0);
  ctx.lineTo(x0 + w, y0 + hgt - rad); ctx.arc(x0 + w - rad, y0 + hgt - rad, rad, 0, Math.PI / 2);
  ctx.lineTo(x0 + rad, y0 + hgt); ctx.arc(x0 + rad, y0 + hgt - rad, rad, Math.PI / 2, Math.PI);
  ctx.lineTo(x0, y0 + rad); ctx.arc(x0 + rad, y0 + rad, rad, Math.PI, Math.PI * 1.5);
  ctx.closePath();
  ctx.fillStyle = 'rgba(17,20,26,0.92)'; ctx.fill();
  ctx.lineWidth = px; ctx.strokeStyle = borderColor || '#ffd166'; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x, y);
  ctx.restore();
};
