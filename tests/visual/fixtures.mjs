// 视觉回归 / 渲染快照用的可复用场景夹具（ESM），由 tests/visual/render-scenarios.mjs 读取。
// 这些数据只用于生成测试画面，不参与正式构建和默认断言套件。

export const CELL = 64;
export const COLS = 11, ROWS = 6;

// 主场景：两排紧邻的 1×1 棋子 + 2×2、3×3 大棋子。
// 覆盖圆形 / 方形 / 切角、满血 / 黄 / 红 / 濒死、4 字名、多格棋子的缩写与血条位置。
// cx / cy 是“格子中心”的连续坐标（0.5 = 第 0 格中心）；渲染时整体右移一格留出左边距。
export const MAIN_TOKENS = [
  { name: '战士甲', abbr: '战', cx: 0.5, cy: 1.5, color: '#3a82c4', shape: 'circle', hp: [60, 60] },
  { name: '法师', abbr: '法', cx: 1.5, cy: 1.5, color: '#8266d4', shape: 'circle', hp: [17, 44] },
  { name: '哥布林', abbr: '哥', cx: 2.5, cy: 1.5, color: '#3f9d62', shape: 'circle', hp: [3, 12] },
  { name: '圣骑士', abbr: '圣', cx: 3.5, cy: 1.5, color: '#c07a32', shape: 'square', hp: [28, 40] },
  { name: '牧师', abbr: '牧', cx: 4.5, cy: 1.5, color: '#2c9c99', shape: 'cut', hp: [7, 30] },
  { name: '游侠', abbr: '游', cx: 6.5, cy: 1.5, color: '#bf5b8a', shape: 'circle', hp: [22, 33] },
  { name: '吟游诗人', abbr: '吟', cx: 7.5, cy: 1.5, color: '#c45a4c', shape: 'circle', hp: [5, 20] },
  { name: '盾卫', abbr: '盾', cx: 0.5, cy: 2.5, color: '#447c9e', shape: 'circle', hp: [-4, 18] },
  { name: '刺客', abbr: '刺', cx: 1.5, cy: 2.5, color: '#64548f', shape: 'circle', hp: [1, 12] },
  { name: '德鲁伊', abbr: '德', cx: 3.5, cy: 2.5, color: '#3f8f8f', shape: 'circle', hp: [20, 20] },
  { name: '盗贼', abbr: '盗', cx: 4.5, cy: 2.5, color: '#566b82', shape: 'circle', hp: [2, 12] },
  { name: '石巨人', abbr: '石', cx: 1, cy: 4, color: '#a05a5a', shape: 'circle', size: 2, hp: [120, 200] },
  { name: '食人魔', abbr: '食', cx: 4, cy: 4, color: '#8a6f4d', shape: 'square', size: 2, hp: [48, 80] },
  { name: '山岭巨人', abbr: '山', cx: 7.5, cy: 3.5, color: '#5b7c8a', shape: 'circle', size: 3, hp: [420, 600] }
];

// 边界场景：长名字、图片棋子、没有血条 / 缺当前值 / 大数字 / 死亡 / 濒死。
export const STATE_TOKENS = [
  { name: '无血', abbr: '无', col: 1, row: 1, color: '#8170b8', shape: 'circle', hp: [null, null] },
  { name: '缺当前值', abbr: '缺', col: 3, row: 1, color: '#3a82b0', shape: 'circle', hp: [null, 30] },
  { name: '大数守卫', abbr: '大', col: 5, row: 1, color: '#9c6060', shape: 'circle', hp: [1200, 2400] },
  { name: '巴洛克的矮人守卫队长', abbr: '巴', col: 7, row: 1, color: '#3f9362', shape: 'circle', hp: [44, 60] },
  { name: '骷髅兵', abbr: '骷', col: 1, row: 2, color: '#6b7882', shape: 'circle', hp: [-9, 16] },
  { name: '濒死骑士', abbr: '濒', col: 3, row: 2, color: '#3a7db8', shape: 'circle', hp: [-4, 20] },
  { name: '斥候', abbr: '斥', col: 5, row: 2, color: '#b65b4a', shape: 'circle', hp: [20, 24], image: true },
  { name: '巴洛克的矮人守卫队长', abbr: '巴', col: 1, row: 3, color: '#9c6060', shape: 'circle', hp: [120, 200], size: 2 },
  { name: '圣殿骑士', abbr: '圣', col: 3, row: 3, color: '#b65b4a', shape: 'circle', hp: [33, 45], size: 2, image: true },
  { name: '巴洛克的矮人守卫队长', abbr: '巴', col: 8, row: 2, color: '#5b7c8a', shape: 'circle', hp: [420, 600], size: 3 }
];
