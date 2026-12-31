// 形状系统：内置形状与自定义形状使用同一种“模板”数据结构。
// 模板 = { id, name, builtIn, generator, params, cells:[x0,y0,x1,y1,...], cols, rows, meta, ext }
// 场景中的形状对象只引用模板 ID，并保存位置、样式、旋转和实例参数。
const Shapes = App.Shapes = {};

Shapes.GENERATORS = {
  square: {
    label: '方形',
    params: [{ key: 'size', label: '边长（格）', min: 1, max: 40, def: 3 }],
    clamp: function (p) { return { size: U.int(p.size, 1, 40, 3) }; },
    build: function (p) {
      const cells = [];
      for (let y = 0; y < p.size; y++) for (let x = 0; x < p.size; x++) cells.push(x, y);
      return { cells: cells, cols: p.size, rows: p.size };
    }
  },
  circle: {
    label: '圆形',
    params: [{ key: 'radius', label: '半径（格）', min: 0, max: 20, def: 2 }],
    clamp: function (p) { return { radius: U.int(p.radius, 0, 20, 2) }; },
    build: function (p) {
      const r = p.radius, d = r * 2 + 1, lim = r * r + r * 0.8, cells = [];
      for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
        const dx = x - r, dy = y - r;
        if (dx * dx + dy * dy <= lim) cells.push(x, y);
      }
      return { cells: cells, cols: d, rows: d };
    }
  },
  rightTriangle: {
    label: '直角三角形',
    params: [
      { key: 'width', label: '底边（格）', min: 1, max: 40, def: 3 },
      { key: 'height', label: '高（格）', min: 1, max: 40, def: 3 }
    ],
    clamp: function (p) { return { width: U.int(p.width, 1, 40, 3), height: U.int(p.height, 1, 40, 3) }; },
    build: function (p) {
      // 直角在左下角：格心落在斜边下方（屏幕坐标 y 向下）的单元被占用；用整数比较避免浮点误差
      const cells = [];
      for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
        if (p.width * (2 * y + 1) >= p.height * (2 * x + 1)) cells.push(x, y);
      }
      return { cells: cells, cols: p.width, rows: p.height };
    }
  },
  // 旧版内置形状：形状库不再提供，生成器保留给旧工程里已放置的形状（仍可显示、编辑、旋转和导出）
  cornerCut: {
    label: '缺角方形',
    hidden: true,
    params: [
      { key: 'size', label: '边长（格）', min: 3, max: 40, def: 4 },
      { key: 'cut', label: '缺角（格）', min: 1, max: 20, def: 1 }
    ],
    clamp: function (p) {
      const size = U.int(p.size, 3, 40, 4);
      return { size: size, cut: U.int(p.cut, 1, Math.floor(size / 2), 1) };
    },
    build: function (p) {
      const n = p.size, c = p.cut, m = n - 1, cells = [];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (x + y < c || (m - x) + y < c || x + (m - y) < c || (m - x) + (m - y) < c) continue;
        cells.push(x, y);
      }
      return { cells: cells, cols: n, rows: n };
    }
  }
};

// 形状生成器登记入口：内置形状与以后新增的形状走同一条路径。
// 登记后左侧形状库、放置、渲染和导出都会自动识别，不需要改动棋子或地图逻辑。
Shapes.BUILTIN = [];
Shapes.registerGenerator = function (key, gen) {
  Shapes.GENERATORS[key] = gen;
  const params = gen.clamp({});
  const built = gen.build(params);
  const tpl = {
    id: 'tpl_builtin_' + key, name: gen.label, builtIn: true, generator: key, params: params,
    cells: built.cells, cols: built.cols, rows: built.rows, meta: { description: '内置形状' }, ext: {}
  };
  if (gen.hidden) tpl.hidden = true;   // 不在形状库中列出
  Shapes.BUILTIN.push(tpl);
  return tpl;
};
Object.keys(Shapes.GENERATORS).forEach(function (key) { Shapes.registerGenerator(key, Shapes.GENERATORS[key]); });

Shapes.getTemplate = function (project, id) {
  if (!id) return null;
  for (const t of Shapes.BUILTIN) if (t.id === id) return t;
  return project.shapeLibrary.find(function (t) { return t.id === id; }) || null;
};

Shapes.makeCustom = function (o) {
  return {
    id: U.uid('tpl'), name: o.name, builtIn: false, generator: 'custom', params: {},
    cells: o.cells.slice(), cols: o.cols, rows: o.rows,
    meta: { createdAt: new Date().toISOString(), origin: o.origin || null }, ext: {}
  };
};

Shapes.normalizeTemplate = function (t) {
  const out = U.clone(t);
  out.builtIn = false;
  out.generator = 'custom';
  out.params = {};
  out.cols = U.int(out.cols, 1, 40, 1);
  out.rows = U.int(out.rows, 1, 40, 1);
  out.cells = out.cells.filter(function (v, i) { return i % 2 === 0 ? (v >= 0 && v < out.cols) : (v >= 0 && v < out.rows); });
  out.meta = out.meta || {};
  out.ext = out.ext || {};
  return out;
};

// 矩形的占格单元（先按行、后按列）
Shapes.rectCells = function (cols, rows) {
  const cells = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) cells.push(x, y);
  return cells;
};
// 单元集合的外接框
Shapes.boundsOf = function (cells) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < cells.length; i += 2) {
    if (cells[i] < minX) minX = cells[i];
    if (cells[i] > maxX) maxX = cells[i];
    if (cells[i + 1] < minY) minY = cells[i + 1];
    if (cells[i + 1] > maxY) maxY = cells[i + 1];
  }
  if (!cells.length) return { minX: 0, minY: 0, cols: 1, rows: 1 };
  return { minX: minX, minY: minY, cols: maxX - minX + 1, rows: maxY - minY + 1 };
};
// 是否正好是 cols×rows 的完整矩形
Shapes.isRect = function (cells, cols, rows) {
  if (!Array.isArray(cells) || cells.length !== cols * rows * 2) return false;
  const seen = new Set();
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i], y = cells[i + 1];
    if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
    seen.add(x * 4096 + y);
  }
  return seen.size === cols * rows;
};

// 旋转量统一用 0～3 表示顺时针转了几个直角
Shapes.normRotation = function (v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? ((n % 4) + 4) % 4 : 0;
};
// 把占格单元顺时针旋转 quarter 个直角。每转一次宽高互换，(x, y) → (原行数 - 1 - y, x)。
Shapes.rotateCells = function (cells, cols, rows, quarter) {
  const n = Shapes.normRotation(quarter);
  let out = cells, c = cols, r = rows;
  for (let q = 0; q < n; q++) {
    const next = [];
    for (let i = 0; i < out.length; i += 2) next.push(r - 1 - out[i + 1], out[i]);
    out = next;
    const t = c; c = r; r = t;
  }
  return { cells: out, cols: c, rows: r };
};

// 由占格单元生成几何信息：单元集合、外轮廓线段、外接框；可先按 quarter 旋转
Shapes.geometry = function (cells, cols, rows, quarter) {
  if (quarter) {
    const r = Shapes.rotateCells(cells, cols, rows, quarter);
    cells = r.cells; cols = r.cols; rows = r.rows;
  }
  const set = new Set();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i], y = cells[i + 1];
    set.add(x * 4096 + y);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const edges = [];
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i], y = cells[i + 1];
    if (!set.has((x - 1) * 4096 + y)) edges.push(x, y, x, y + 1);
    if (!set.has((x + 1) * 4096 + y)) edges.push(x + 1, y, x + 1, y + 1);
    if (!set.has(x * 4096 + y - 1)) edges.push(x, y, x + 1, y);
    if (!set.has(x * 4096 + y + 1)) edges.push(x, y + 1, x + 1, y + 1);
  }
  if (!cells.length) { minX = minY = maxX = maxY = 0; }
  return { cells: cells, cols: cols, rows: rows, set: set, edges: edges, bounds: { minX: minX, minY: minY, maxX: maxX, maxY: maxY } };
};

const geoCache = new Map();
// 解析形状实例的占格单元（带缓存）。内置生成器可按实例参数重新生成；
// shape.rotation（0～3）叠加在模板之上，旋转后的几何单独缓存。
// 自带 cells 的对象（地形）不查模板，直接用实例的单元集合。
Shapes.resolve = function (project, shape) {
  const rot = Shapes.normRotation(shape.rotation), suffix = rot ? '#r' + rot : '';
  if (Array.isArray(shape.cells)) {
    if (!shape.id) return Shapes.geometry(shape.cells, shape.cols, shape.rows, rot);   // 临时预览对象不缓存
    const key = 'inst:' + shape.id + '@' + suffix;
    let g = geoCache.get(key);
    if (!g) {
      g = Shapes.geometry(shape.cells, shape.cols, shape.rows, rot);
      geoCache.set(key, g);
    }
    return g;
  }
  const tpl = Shapes.getTemplate(project, shape.templateId);
  if (!tpl) return null;
  const gen = tpl.generator && Shapes.GENERATORS[tpl.generator];
  if (gen) {
    const params = gen.clamp(Object.assign({}, tpl.params, shape.params || {}));
    const key = tpl.id + '@' + JSON.stringify(params) + suffix;
    let g = geoCache.get(key);
    if (!g) {
      const b = gen.build(params);
      g = Shapes.geometry(b.cells, b.cols, b.rows, rot);
      geoCache.set(key, g);
    }
    return g;
  }
  const key = tpl.id + '@cells' + suffix;
  let g = geoCache.get(key);
  if (!g) {
    g = Shapes.geometry(tpl.cells, tpl.cols, tpl.rows, rot);
    geoCache.set(key, g);
  }
  return g;
};
Shapes.invalidate = function (templateId) {
  Array.from(geoCache.keys()).forEach(function (k) {
    if (k.indexOf(templateId + '@') === 0 || k.indexOf('inst:' + templateId + '@') === 0) geoCache.delete(k);
  });
};
Shapes.invalidateAll = function () { geoCache.clear(); };
Shapes.has = function (geo, cx, cy) { return geo.set.has(cx * 4096 + cy); };

// ---------- 任意角度 ----------
// 形状的“总角度”= rotation × 90° + angle（0–359°，顺时针为正，整数度）。
// 数据里保留 rotation（0～3）表示直角部分，新增 angle 表示余角：angle 为 0 ⇔ 与网格轴对齐，
// angle 为 1～89 ⇔ 任意旋转。渲染、命中和外接框都在占格几何之上再绕外接框中心转一次 angle。
Shapes.normAngle = function (v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0;
};
// 总角度（0–359）
Shapes.totalAngle = function (s) {
  return (Shapes.normRotation(s && s.rotation) * 90 + Shapes.normAngle(s && s.angle)) % 360;
};
// 是否处于任意旋转（非轴对齐）状态：吸附不可用
Shapes.isFreeAngle = function (s) { return Shapes.normAngle(s && s.angle) !== 0; };

// 形状在地图上的几何框架：占格几何、原点、外接框中心、任意角度（余角，弧度）与总角度（弧度）。
// 文字和旋转把手固定在形状自己的占格方向上，按总角度（rotation × 90° + angle）转。
// 旋转中心 = 占格外接框的中心；ox / oy 是几何原点的地图坐标（地图像素 = 网格偏移 + x / y）。
Shapes.frame = function (project, scene, s) {
  const geo = Shapes.resolve(project, s);
  if (!geo) return null;
  const g = scene.grid.size, b = geo.bounds;
  const ox = scene.grid.offsetX + s.x, oy = scene.grid.offsetY + s.y;
  const cx = ox + (b.minX + b.maxX + 1) / 2 * g, cy = oy + (b.minY + b.maxY + 1) / 2 * g;
  const deg = Shapes.normAngle(s.angle), rad = deg * Math.PI / 180;
  const quarter = Shapes.normRotation(s.rotation), total = (quarter * 90 + deg) % 360;
  return { geo: geo, g: g, ox: ox, oy: oy, cx: cx, cy: cy, deg: deg, rad: rad, quarter: quarter,
    total: total, totalRad: total * Math.PI / 180,
    hw: (b.maxX - b.minX + 1) / 2 * g, hh: (b.maxY - b.minY + 1) / 2 * g };
};
// 把总角度设为 total（度），外接框中心不动。返回新的 { rotation, angle, x, y }，不修改传入的对象。
// 整 90° 的部分折回 rotation（占格跟着转），余角留在 angle；x / y 按新的外接框反向补偿。
Shapes.anglePatch = function (project, scene, s, total) {
  const f = Shapes.frame(project, scene, s);
  if (!f) return null;
  // 直角部分按总角度重新确定（0–3），再相对当前 rotation 算出要转几个直角
  const T = Shapes.normAngle(total), rot = Math.floor(T / 90) % 4, a = T % 90;
  const q = ((rot - Shapes.normRotation(s.rotation)) % 4 + 4) % 4;
  if (rot === Shapes.normRotation(s.rotation)) return { rotation: rot, angle: a, x: s.x, y: s.y };
  const geo2 = Shapes.resolve(project, Object.assign({}, s, { rotation: rot })), b2 = geo2.bounds;
  return { rotation: rot, angle: a,
    x: f.cx - scene.grid.offsetX - (b2.minX + b2.maxX + 1) / 2 * f.g,
    y: f.cy - scene.grid.offsetY - (b2.minY + b2.maxY + 1) / 2 * f.g };
};
// 地图坐标点 → 占格坐标（先把点绕外接框中心反向转回占格方向，再查格）
Shapes.cellAtPoint = function (f, mx, my) {
  let dx = mx - f.cx, dy = my - f.cy;
  if (f.rad) {
    const c = Math.cos(-f.rad), s = Math.sin(-f.rad), nx = dx * c - dy * s, ny = dx * s + dy * c;
    dx = nx; dy = ny;
  }
  return { cx: Math.floor((f.cx + dx - f.ox) / f.g), cy: Math.floor((f.cy + dy - f.oy) / f.g) };
};
// 旋转后的紧凑外接框（地图坐标）：把每个占格单元的四个角都转一遍再取最小 / 最大值。
// 轴对齐时与占格外接框完全一致；阶梯状边缘跟着倾斜，不会多算空白。
Shapes.rotatedBounds = function (f) {
  const b = f.geo.bounds;
  if (!f.rad) {
    return { minX: f.ox + b.minX * f.g, minY: f.oy + b.minY * f.g, maxX: f.ox + (b.maxX + 1) * f.g, maxY: f.oy + (b.maxY + 1) * f.g };
  }
  const c = Math.cos(f.rad), s = Math.sin(f.rad), cells = f.geo.cells;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < cells.length; i += 2) {
    const x0 = f.ox + cells[i] * f.g - f.cx, x1 = x0 + f.g, y0 = f.oy + cells[i + 1] * f.g - f.cy, y1 = y0 + f.g;
    for (let k = 0; k < 4; k++) {
      const x = k & 1 ? x1 : x0, y = k & 2 ? y1 : y0;
      const rx = x * c - y * s, ry = x * s + y * c;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
  }
  if (!cells.length) return { minX: f.cx, minY: f.cy, maxX: f.cx, maxY: f.cy };
  return { minX: f.cx + minX, minY: f.cy + minY, maxX: f.cx + maxX, maxY: f.cy + maxY };
};
// 形状内部最大的居中矩形（占格坐标，相对几何原点）：以外接框中心为中心，向外扩到不能再扩为止。
// 矩形的边一定落在格子边界上（贴着格子内部的边总能再向外扩到格子边界），所以只按整格步长枚举。
// 空心或异形自定义形状找不到时退回外接框。结果缓存在几何对象上。
Shapes.textRect = function (geo) {
  if (geo.textRect) return geo.textRect;
  const b = geo.bounds, W = b.maxX - b.minX + 1, H = b.maxY - b.minY + 1;
  const cx = (b.minX + b.maxX + 1) / 2, cy = (b.minY + b.maxY + 1) / 2;
  const inside = function (hw, hh) {
    const x0 = Math.floor(cx - hw + 1e-9), x1 = Math.ceil(cx + hw - 1e-9) - 1;
    const y0 = Math.floor(cy - hh + 1e-9), y1 = Math.ceil(cy + hh - 1e-9) - 1;
    if (x0 < b.minX || x1 > b.maxX || y0 < b.minY || y1 > b.maxY) return false;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!geo.set.has(x * 4096 + y)) return false;
    return true;
  };
  let best = null, bestArea = 0;
  for (let hw = W / 2; hw > 0.5 - 1e-9; hw -= 1) {
    for (let hh = H / 2; hh > 0.5 - 1e-9; hh -= 1) {
      if (hw * hh <= bestArea + 1e-9) break;
      if (inside(hw, hh)) { best = { x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 }; bestArea = hw * hh; break; }
    }
  }
  if (!best) best = { x: b.minX, y: b.minY, w: W, h: H };
  geo.textRect = best;
  return best;
};

// ---------- 线条 ----------
// 线条没有模板、没有面积、不占格：起点 (x, y)，终点 = (x + dx, y + dy)。存偏移量是为了让“整组移动”
// 只改 x / y 就能带着两个端点一起走。
// 线段长度（地图像素）与方向角（0–360°，从起点指向终点，顺时针为正）
Shapes.lineInfo = function (s, gridSize) {
  const len = Math.hypot(s.dx || 0, s.dy || 0);
  const deg = len > 0 ? ((Math.atan2(s.dy, s.dx) * 180 / Math.PI) + 360) % 360 : 0;
  return { length: len, cells: gridSize > 0 ? len / gridSize : 0, deg: deg, x1: s.x, y1: s.y, x2: s.x + (s.dx || 0), y2: s.y + (s.dy || 0) };
};
// 点到线段的距离（地图像素）
Shapes.lineDistance = function (s, mx, my) {
  const vx = s.dx || 0, vy = s.dy || 0, len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? U.clamp(((mx - s.x) * vx + (my - s.y) * vy) / len2, 0, 1) : 0;
  return Math.hypot(mx - (s.x + vx * t), my - (s.y + vy * t));
};

// 统计某个模板在工程中的使用情况
Shapes.usage = function (project, templateId) {
  const list = [];
  project.scenes.forEach(function (s) {
    const n = s.shapes.filter(function (sh) { return sh.templateId === templateId; }).length;
    if (n) list.push({ sceneId: s.id, sceneName: s.name, count: n });
  });
  return list;
};
