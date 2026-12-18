// 网格计算模块：只负责“地图坐标 ↔ 格子”换算，与形状、棋子数据解耦。
// 首版只实现方形网格；六边形网格只需在这里增加一个同接口的实现，
// 形状数据（占格单元坐标）和渲染层不需要改动。
const Grid = App.Grid = {};

Grid.TYPES = {
  square: {
    label: '方形',
    valid: function (g) { return U.isNum(g.size) && g.size > 0; }
  }
  // hex: { label: '六边形', valid: function (g) { ... } }   // 预留扩展
};

Grid.create = function () {
  return { type: 'square', size: 64, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.35, visible: true, distance: 5, unit: 'ft' };
};

Grid.normalize = function (g) {
  const d = Grid.create();
  const out = Object.assign({}, d, g || {});
  out.type = 'square';
  out.size = U.clamp(U.num(out.size, d.size), 4, 4000);
  out.offsetX = U.num(out.offsetX, 0);
  out.offsetY = U.num(out.offsetY, 0);
  out.opacity = U.clamp(U.num(out.opacity, d.opacity), 0, 1);
  out.color = typeof out.color === 'string' ? out.color : d.color;
  out.visible = out.visible !== false;
  out.distance = Math.max(0, U.num(out.distance, d.distance));
  out.unit = typeof out.unit === 'string' ? out.unit : d.unit;
  return out;
};

Grid.cellAt = function (g, mx, my) {
  return { cx: Math.floor((mx - g.offsetX) / g.size), cy: Math.floor((my - g.offsetY) / g.size) };
};
Grid.cellOrigin = function (g, cx, cy) {
  return { x: g.offsetX + cx * g.size, y: g.offsetY + cy * g.size };
};
Grid.cellCenter = function (g, cx, cy) {
  return { x: g.offsetX + (cx + 0.5) * g.size, y: g.offsetY + (cy + 0.5) * g.size };
};
// 吸附目标：'vertex' = 最近的网格交点；'center' = 最近格子的中心；'off' = 不吸附；
// 'edge' = 外接正方形的左上角对齐最近的网格交点，也就是棋子边缘对齐网格线（只有棋子用）。
// 棋子以中心为基准，形状以左上角为基准，两者调用同一个函数。
Grid.SNAP_MODES = [
  { id: 'off', label: '不吸附' },
  { id: 'vertex', label: '网格交点' },
  { id: 'center', label: '格子中心' }
];
// 棋子多一个“格子边缘”：无论奇数格还是偶数格，边缘都落在网格线上
Grid.TOKEN_SNAP_MODES = Grid.SNAP_MODES.concat([{ id: 'edge', label: '格子边缘' }]);
Grid.DEFAULT_TOKEN_SNAP = 'center';
Grid.DEFAULT_SHAPE_SNAP = 'vertex';
// 规范化吸附设置。旧工程里是布尔值：开启 → 该类对象的默认目标，关闭 → 不吸附
Grid.normalizeSnap = function (v, fallback) {
  if (v === true) return fallback;
  if (v === false) return 'off';
  return v === 'vertex' || v === 'center' || v === 'edge' ? v : fallback;
};
// half：外接正方形边长的一半（像素）。'edge' 用它换算出左上角的位置；
// 棋子传入 尺寸（格）× 格子尺寸 ÷ 2，形状不传。
Grid.snapPoint = function (g, x, y, mode, half) {
  if (mode !== 'vertex' && mode !== 'center' && mode !== 'edge') return { x: x, y: y };
  const h = mode === 'edge' ? (half || 0) : 0;
  let ux = (x - h - g.offsetX) / g.size, uy = (y - h - g.offsetY) / g.size;
  ux = mode === 'center' ? Math.floor(ux) + 0.5 : Math.round(ux);
  uy = mode === 'center' ? Math.floor(uy) + 0.5 : Math.round(uy);
  return { x: g.offsetX + ux * g.size + h, y: g.offsetY + uy * g.size + h };
};
Grid.measure = function (g, x0, y0, x1, y1) {
  const cells = Math.hypot(x1 - x0, y1 - y0) / g.size;
  const a = Grid.cellAt(g, x0, y0), b = Grid.cellAt(g, x1, y1);
  const dx = Math.abs(b.cx - a.cx), dy = Math.abs(b.cy - a.cy);
  return {
    cells: cells, units: cells * g.distance, unit: g.unit,
    manhattan: dx + dy, chebyshev: Math.max(dx, dy)
  };
};
