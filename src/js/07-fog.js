// 战争迷雾：每个场景一份位图（1 = 被遮盖），以“迷雾格”为单位。
// 迷雾格尺寸独立于网格，修改网格设置不会破坏已有迷雾。
const Fog = App.Fog = {};

Fog.create = function () {
  return { enabled: false, cellSize: 64, cols: 0, rows: 0, cells: new Uint8Array(0) };
};

Fog.normalize = function (f) {
  const out = Object.assign(Fog.create(), f || {});
  if (!(out.cells instanceof Uint8Array)) out.cells = new Uint8Array(0);
  out.cellSize = U.clamp(U.num(out.cellSize, 64), 4, 4000);
  out.cols = Math.max(0, U.int(out.cols, 0, 100000, 0));
  out.rows = Math.max(0, U.int(out.rows, 0, 100000, 0));
  out.enabled = !!out.enabled;
  if (out.cells.length !== out.cols * out.rows) {
    const n = new Uint8Array(out.cols * out.rows);
    n.set(out.cells.subarray(0, Math.min(n.length, out.cells.length)));
    out.cells = n;
  }
  return out;
};

Fog.dims = function (scene) {
  const ext = App.worldExtent(scene), cs = scene.fog.cellSize;
  return { cols: Math.max(1, Math.ceil(ext.w / cs)), rows: Math.max(1, Math.ceil(ext.h / cs)) };
};

// 改变尺寸并保留重叠区域
Fog.resized = function (fog, cols, rows) {
  const out = new Uint8Array(cols * rows);
  const w = Math.min(cols, fog.cols), hgt = Math.min(rows, fog.rows);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) out[y * cols + x] = fog.cells[y * fog.cols + x];
  return out;
};

Fog.ensure = function (scene) {
  const f = scene.fog, d = Fog.dims(scene);
  if (f.cols === d.cols && f.rows === d.rows) return false;
  f.cells = Fog.resized(f, d.cols, d.rows);
  f.cols = d.cols; f.rows = d.rows;
  return true;
};

Fog.coveredRatio = function (fog) {
  if (!fog.cells.length) return 0;
  let n = 0;
  for (let i = 0; i < fog.cells.length; i++) if (fog.cells[i]) n++;
  return n / fog.cells.length;
};

// 用直径为 diameter 格的圆形笔刷涂刷，返回被修改的格数
Fog.paint = function (scene, mx, my, diameter, covered) {
  const f = scene.fog, cs = f.cellSize;
  if (!f.cols || !f.rows) return 0;
  const rad = Math.round((diameter - 1) / 2), lim = (rad + 0.5) * (rad + 0.5);
  const cx0 = Math.floor(mx / cs), cy0 = Math.floor(my / cs);
  const v = covered ? 1 : 0;
  let changed = 0;
  for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
    if (dx * dx + dy * dy > lim) continue;
    const x = cx0 + dx, y = cy0 + dy;
    if (x < 0 || y < 0 || x >= f.cols || y >= f.rows) continue;
    const i = y * f.cols + x;
    if (f.cells[i] !== v) { f.cells[i] = v; changed++; }
  }
  return changed;
};

// 沿两点之间的线段连续涂刷，快速拖动时不会漏格
Fog.paintSegment = function (scene, x0, y0, x1, y1, diameter, covered) {
  const d = Math.hypot(x1 - x0, y1 - y0), step = Math.max(1, scene.fog.cellSize / 2);
  const n = Math.max(1, Math.ceil(d / step));
  let changed = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    changed += Fog.paint(scene, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, diameter, covered);
  }
  return changed;
};
