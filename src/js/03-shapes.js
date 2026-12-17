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

// 统计某个模板在工程中的使用情况
Shapes.usage = function (project, templateId) {
  const list = [];
  project.scenes.forEach(function (s) {
    const n = s.shapes.filter(function (sh) { return sh.templateId === templateId; }).length;
    if (n) list.push({ sceneId: s.id, sceneName: s.name, count: n });
  });
  return list;
};
