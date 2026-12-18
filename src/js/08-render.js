// 画布渲染：按固定图层顺序绘制。
// 所有对象都使用地图坐标，经同一个摄像机变换到屏幕，因此平移和缩放后始终对齐。
const FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

const Render = App.Render = {
  canvas: null, ctx: null, dpr: 1, width: 0, height: 0,
  cam: { scale: 1, tx: 0, ty: 0 },
  MIN_SCALE: 0.05, MAX_SCALE: 16,
  _pending: false, _anim: false,
  images: new Map(),
  fogCanvas: document.createElement('canvas'), fogKey: '', fogCells: null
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
    e = { img: new Image(), ready: false, error: false, small: null };
    e.img.onload = function () { e.ready = true; Render.requestDraw(); };
    e.img.onerror = function () { e.error = true; Render.requestDraw(); };
    e.img.src = asset.dataUrl;
    this.images.set(asset.id, e);
  }
  return e;
};
Render.clearImages = function () { this.images.clear(); };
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

  // 图层 1：地图底层
  ctx.fillStyle = scene.background;
  ctx.fillRect(ext.x, ext.y, ext.w, ext.h);
  if (scene.map) drawMap(scene.map, ext);

  // 图层 2：地形（墙体、地面等纹理对象），始终在形状和棋子之下
  drawShapeLayer(scene, true);
  // 图层 3：形状与区域标记
  drawShapeLayer(scene, false);

  // 图层 4：棋子本体
  if (scene.view.tokens) {
    const list = scene.tokens.slice().sort(function (a, b) { return a.base.z - b.base.z; });
    list.forEach(function (t) { if (t.base.visible) drawTokenBody(scene, t); });
  }

  // 图层 5：网格线（压在棋子本体之上，但在标签和血条之下）
  if (scene.grid.visible) drawGrid(scene, ext);

  // 图层 6：棋子标签和血条（先画全部本体再画这些，避免被其他棋子遮住；画在网格线之上）
  if (scene.view.tokens) {
    const list = scene.tokens.slice().sort(function (a, b) { return a.base.z - b.base.z; });
    list.forEach(function (t) { if (t.base.visible) drawTokenOverlay(scene, t); });
  }

  // 图层 7：战争迷雾（仍然盖住标签和血条）
  if (scene.fog.enabled && scene.view.fog) drawFog(scene);

  // 距离图是玩家可见的显示层：画在迷雾之后、临时辅助之前，并随截图一起输出。
  drawDistanceMap(scene);

  // 图层 9、10 是临时辅助：测量线、选中框、工具预览、位置指示。截图时用 clean 跳过。
  if (!(opts && opts.clean)) {
    // 图层 8：测量辅助
    drawToolOverlay('aux', scene);

    // 图层 9：临时交互（选中状态、工具预览、位置指示）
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
  return Promise.all(assets.map(function (asset) {
    const e = Render.image(asset);
    if (e.ready || e.error) return Promise.resolve();
    return new Promise(function (resolve) {
      let done = false;
      const finish = function () { if (done) return; done = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, 8000);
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

function drawShape(scene, s, ghost) {
  const geo = Shapes.resolve(App.project(), s);
  if (!geo) return;
  const ctx = Render.ctx, g = scene.grid.size, ox = scene.grid.offsetX + s.x, oy = scene.grid.offsetY + s.y;
  const px = 1 / Render.cam.scale, st = s.style;
  const a = ghost ? st.fillOpacity * 0.6 : st.fillOpacity;
  const def = st.texture ? Textures.get(st.texture) : null, mode = def ? def.mode : 'flat';
  if (a > 0) {
    const e = 0.5 * px;
    if (def && mode === 'block') drawReliefTerrain(ctx, def, st, geo, g, ox, oy, a, e);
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

function drawTokenBody(scene, t) {
  const ctx = Render.ctx, b = t.base, r = App.tokenRadius(scene, t), px = 1 / Render.cam.scale;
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
        ctx.drawImage(e.img, (asset.w - side) / 2, (asset.h - side) / 2, side, side, b.x - r, b.y - r, r * 2, r * 2);
        ctx.restore();
        drew = true;
      }
    }
  }
  if (!drew) {
    tokenPath(ctx, b.x, b.y, r, b.shape);
    ctx.fillStyle = b.color; ctx.fill();
    const abbr = b.abbr || '';
    const fs = r * (abbr.length > 2 ? 0.62 : abbr.length > 1 ? 0.82 : 1.05);
    ctx.font = '600 ' + fs + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = U.contrast(b.color);
    ctx.fillText(abbr, b.x, b.y + fs * 0.06);
  }
  tokenPath(ctx, b.x, b.y, r, b.shape);
  ctx.lineWidth = Math.max(1.5 * px, r * 0.07) + 2 * px;
  ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.stroke();
  ctx.lineWidth = Math.max(1.5 * px, r * 0.07);
  ctx.strokeStyle = b.borderColor || (drew ? '#ffffff' : U.shade(b.color, -0.35)); ctx.stroke();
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
  const stops = (bind.colorStops || []).slice().sort(function (a, b) { return b.min - a.min; });
  for (const s of stops) if (ratio >= s.min) return s.color;
  return stops.length ? stops[stops.length - 1].color : '#3fb950';
}

// 视觉绑定渲染器：按绑定类型分发。首版内置“数值条（生命值 → 血条）”；
// 以后要增加文字、颜色、边框、状态图标等绑定时，用 Render.registerBinding 登记即可，不需要改绘制循环。
Render.bindings = {};
Render.registerBinding = function (type, fn) { Render.bindings[type] = fn; };
Render.registerBinding('bar', function (ctx, scene, t, bind, g) {
  if (!scene.view.bars) return;
  const max = t.data[bind.max];
  if (!U.isNum(max) || max <= 0) return;     // 没有有效最大生命值时不显示
  const cur = t.data[bind.source];
  const ratio = U.clamp(U.isNum(cur) ? cur / max : 0, 0, 1);
  const bw = g.r * 2, bh = U.clamp(g.r * g.s * 0.2, 4, 10) * g.px;
  const bx = t.base.x - g.r, by = t.base.y + g.r + 2 * g.px;
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = barColor(bind, ratio);
  ctx.fillRect(bx, by, bw * ratio, bh);
  ctx.lineWidth = g.px;
  ctx.strokeStyle = App.isDowned(t) ? '#ff6b6b' : 'rgba(255,255,255,0.8)';
  ctx.strokeRect(bx, by, bw, bh);
  drawDeathTrack(ctx, t, g, bx, by + bh + 2 * g.px, bw, bh);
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

function drawTokenOverlay(scene, t) {
  const ctx = Render.ctx, b = t.base, r = App.tokenRadius(scene, t), s = Render.cam.scale, px = 1 / s;
  ctx.save();
  if (scene.view.labels && t.display.label && b.name) {
    const fs = U.clamp(r * s * 0.5, 11, 16) * px;
    ctx.font = '600 ' + fs + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const text = b.name.length > 14 ? b.name.slice(0, 13) + '…' : b.name;
    const ty = b.y - r - 3 * px;
    ctx.lineJoin = 'round'; ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, b.x, ty);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, b.x, ty);
  }
  // 视觉组件：按工程里的视觉绑定列表分发绘制
  App.project().visualBindings.forEach(function (bind) {
    const fn = Render.bindings[bind.type];
    if (fn && t.display[bind.target] !== false) fn(ctx, scene, t, bind, { r: r, s: s, px: px });
  });
  ctx.restore();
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
Render.DISTANCE_LABELS = [1, 2, 3, 4, 5, 10];   // 1～5 逐格标，6～9 省略，最外圈 10 再标一次
Render.DISTANCE_MODES = {
  manhattan: { label: '直角距离', rgb: '255,121,112' },
  chebyshev: { label: '棋盘距离', rgb: '83,193,255' }
};
// 距离越远越透明；下标就是距离，0 格（棋子自身）不铺色。
Render.DISTANCE_ALPHA = [0, 0.32, 0.28, 0.24, 0.20, 0.16, 0.13, 0.105, 0.085, 0.07, 0.055];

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
  return { mode: mode, label: cfg.label, rgb: cfg.rgb, tokenId: t.id, tokenName: t.base.name, footprint: Render.tokenFootprint(scene, t) };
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
// 标签沿四个方向分散摆放，避免相邻数字挤在一起；1～5 逐格、6～9 省略、10 只标最外圈。
Render.distanceLabelPoints = function (scene, spec, cells) {
  cells = cells || Render.distanceCells(scene, spec);
  const g = scene.grid, ext = App.worldExtent(scene), px = 1 / Render.cam.scale, fp = spec.footprint;
  const at = new Map(cells.map(function (c) { return [c.cx + ':' + c.cy, c]; }));
  const midX = Math.floor((fp.minX + fp.maxX) / 2), midY = Math.floor((fp.minY + fp.maxY) / 2);
  const prefer = { 1: 'E', 2: 'W', 3: 'S', 4: 'N', 5: 'E', 10: 'W' };
  const placed = [];
  const pick = function (cx, cy, d, checkGap) {
    const c = at.get(cx + ':' + cy);
    if (!c || c.d !== d) return null;
    const x = g.offsetX + (cx + 0.5) * g.size, y = g.offsetY + (cy + 0.5) * g.size;
    if (x < ext.x + 20 * px || x > ext.x + ext.w - 20 * px || y < ext.y + 14 * px || y > ext.y + ext.h - 14 * px) return null;
    if (checkGap && placed.some(function (p) { return Math.hypot(p.x - x, p.y - y) * Render.cam.scale < 32; })) return null;
    return { d: d, x: x, y: y };
  };
  Render.DISTANCE_LABELS.forEach(function (d) {
    const order = [prefer[d], 'E', 'W', 'S', 'N'];
    const candidates = [];
    order.forEach(function (dir) {
      if (dir === 'E') candidates.push([fp.maxX + d, midY]);
      else if (dir === 'W') candidates.push([fp.minX - d, midY]);
      else if (dir === 'S') candidates.push([midX, fp.maxY + d]);
      else if (dir === 'N') candidates.push([midX, fp.minY - d]);
    });
    let found = null, fallback = null;
    for (const c of candidates) {
      if (!fallback) fallback = pick(c[0], c[1], d, false);
      found = pick(c[0], c[1], d, true);
      if (found) break;
    }
    if (found || fallback) placed.push(found || fallback);
  });
  return placed;
};
// 画填充色阶、等值边界和距离数字。此层不受 clean /clipExtent 影响：截图必须包含它。
function drawDistanceMap(scene) {
  const spec = Render.distanceMapSpec(scene);
  if (!spec) return;
  const cells = Render.distanceCells(scene, spec), ctx = Render.ctx, g = scene.grid, ext = App.worldExtent(scene), px = 1 / Render.cam.scale;
  const rgb = spec.rgb, fill = new Map(cells.map(function (c) { return [c.cx + ':' + c.cy, c]; }));
  ctx.save();
  ctx.beginPath();
  ctx.rect(ext.x, ext.y, ext.w, ext.h);
  ctx.clip();
  cells.forEach(function (c) {
    ctx.fillStyle = 'rgba(' + rgb + ',' + Render.DISTANCE_ALPHA[c.d] + ')';
    ctx.fillRect(c.x, c.y, g.size, g.size);
  });
  // 只在格距发生变化的边界画等值线；相邻同距格不画，避免把格子切成方格网。
  cells.forEach(function (c) {
    const sides = [
      { dx: 1, dy: 0, x0: c.x + g.size, y0: c.y, x1: c.x + g.size, y1: c.y + g.size },
      { dx: 0, dy: 1, x0: c.x, y0: c.y + g.size, x1: c.x + g.size, y1: c.y + g.size },
      { dx: -1, dy: 0, x0: c.x, y0: c.y, x1: c.x, y1: c.y + g.size },
      { dx: 0, dy: -1, x0: c.x, y0: c.y, x1: c.x + g.size, y1: c.y }
    ];
    sides.forEach(function (side) {
      const nx = c.cx + side.dx, ny = c.cy + side.dy;
      const nd = Render.distanceAt(spec.footprint, nx, ny, spec.mode);
      if (nd === c.d) return;
      const neighbourFilled = fill.has(nx + ':' + ny);
      if (neighbourFilled && (side.dx < 0 || side.dy < 0)) return;     // 另一侧会画这条公共边
      ctx.beginPath();
      ctx.moveTo(side.x0, side.y0); ctx.lineTo(side.x1, side.y1);
      ctx.lineWidth = (c.d === Render.DISTANCE_MAX ? 1.6 : 1) * px;
      ctx.strokeStyle = 'rgba(' + rgb + ',' + (c.d === Render.DISTANCE_MAX ? 0.92 : c.d <= 5 ? 0.56 : 0.32) + ')';
      ctx.stroke();
    });
  });
  Render.distanceLabelPoints(scene, spec, cells).forEach(function (p) {
    Render.drawLabel(String(p.d), p.x, p.y, 'rgba(' + rgb + ',0.95)');
  });
  ctx.restore();
}

function drawSelection(scene) {
  const refs = App.state.selected || [];
  if (!refs.length) return;
  const ctx = Render.ctx, px = 1 / Render.cam.scale;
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
      const geo = s && Shapes.resolve(App.project(), s);
      if (!geo) { ctx.restore(); return; }
      const g = scene.grid.size, ox = scene.grid.offsetX + s.x, oy = scene.grid.offsetY + s.y, E = geo.edges;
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
