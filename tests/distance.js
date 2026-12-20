// 测距距离指标与“距离图”叠加层的专项验收测试。
const { chromium } = require('playwright');
const path = require('path');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};

let browser = null;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const mapToPage = (mx, my) => ev(([mx, my]) => {
    const r = document.getElementById('map-canvas').getBoundingClientRect(), s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const clickMap = async (mx, my) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y); };
  const dragMap = async (x0, y0, x1, y1, steps) => {
    steps = steps || 8;
    const a = await mapToPage(x0, y0), b = await mapToPage(x1, y1);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
    await page.mouse.up(); await frames();
  };
  // “测量 / 指示”收在顶栏“指示”子菜单里：先点入口展开，再点菜单项。
  const tool = async id => {
    if (id === 'measure' || id === 'ping') {
      await page.click('#tool-buttons .tool-menu-btn[data-menu="indicate"]');
      await page.click('#tool-menu-root .tool-submenu .tool-subitem[data-tool="' + id + '"]');
    } else {
      await page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
    }
  };
  const mode = value => page.locator('#tool-options input[data-distance-map="' + value + '"]');
  const state = () => ev(() => ({
    selected: __tmw.state.selected.map(r => r.type + ':' + r.id), mode: __tmw.state.ui.distanceMap,
    undo: __tmw.History.undoStack.length,
    spec: (() => { const s = __tmw.Render.distanceMapSpec(__tmw.scene()); return s ? { mode: s.mode, label: s.label, tokenId: s.tokenId, footprint: s.footprint } : null; })()
  }));
  const cellPixel = (cx, cy) => ev(([cx, cy]) => {
    const A = __tmw, g = A.scene().grid, mx = g.offsetX + (cx + 0.5) * g.size, my = g.offsetY + (cy + 0.5) * g.size;
    const s = A.Render.toScreen(mx, my), d = A.Render.dpr;
    return Array.from(A.Render.ctx.getImageData(Math.round(s.x * d), Math.round(s.y * d), 1, 1).data);
  }, [cx, cy]);
  // 上一张截图里某个格子内 (fx, fy) 位置（0～1）的像素
  const shotCell = (cx, cy, fx, fy) => ev(([cx, cy, fx, fy]) => {
    const A = __tmw, g = A.scene().grid, r = A.UI.lastShot, plan = r.plan;
    const mx = g.offsetX + (cx + fx) * g.size, my = g.offsetY + (cy + fy) * g.size;
    return Array.from(r.canvas.getContext('2d').getImageData(Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr), Math.round((my - plan.bounds.y) * plan.scale * plan.dpr), 1, 1).data);
  }, [cx, cy, fx, fy]);
  // 色块取样点：格子左上角附近，避开格子中央的数字和格子边界上的等值线
  const shotBand = (cx, cy) => shotCell(cx, cy, 0.1, 0.1);
  // 格子中央区域里某个通道“接近白色”的像素个数：有数字时大于 0，没有数字时为 0
  // 默认看绿色通道（直角距离的红色块绿色很低）；棋盘距离的蓝色块绿色偏高，改看红色通道
  const shotInk = (cx, cy, frac, ch) => ev(([cx, cy, frac, ch]) => {
    const A = __tmw, g = A.scene().grid, r = A.UI.lastShot, plan = r.plan, ctx = r.canvas.getContext('2d');
    const mx = g.offsetX + (cx + 0.5) * g.size, my = g.offsetY + (cy + 0.5) * g.size;
    const px = Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr), py = Math.round((my - plan.bounds.y) * plan.scale * plan.dpr);
    const half = Math.max(2, Math.floor(g.size * plan.scale * plan.dpr * frac / 2));
    const data = ctx.getImageData(px - half, py - half, half * 2 + 1, half * 2 + 1).data;
    let n = 0;
    for (let i = ch; i < data.length; i += 4) if (data[i] >= 120) n++;
    return n;
  }, [cx, cy, frac, ch === undefined ? 1 : ch]);
  const takeShot = async () => {
    await ev(() => { __tmw.UI.lastShot = null; });
    await page.locator('#btn-screenshot').click();
    await page.waitForFunction(() => !__tmw.UI._shooting && !!__tmw.UI.lastShot, null, { timeout: 20000 });
    await frames();
  };

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  const fixture = await ev(() => {
    const A = __tmw, a = A.actions;
    const aTok = a.addToken({ name: '甲', x: 800, y: 608, color: '#28a0b0' });
    const bTok = a.addToken({ name: '乙', x: 352, y: 224, color: '#d05a50' });
    const bigTok = a.addToken({ name: '大棋子', x: 96, y: 96, color: '#8a70d0' });
    a.updateToken(bigTok.id, 'base', { x: 64, y: 64, sizeCells: 2, snap: 'vertex' }, '设置多格棋子');
    const shape = a.addShape('tpl_builtin_square', { size: 1 }, 1152, 128, 0);
    A.History.clear(); A.select(null, null, { source: 'canvas' }); A.changed(); A.Render.fit();
    return { a: aTok.id, b: bTok.id, big: bigTok.id, shape: shape.id };
  });
  await frames();
  const baseState = await state();
  check(baseState.selected.length === 0 && baseState.mode === 'off' && baseState.undo === 0, '测试夹具完成，距离图默认关闭且不写历史');

  console.log('\n测距：直线、直角与棋盘距离');
  const measures = await ev(() => {
    const A = __tmw, g = A.scene().grid;
    return {
      far: A.Grid.measure(g, 64, 64, 256, 256),
      same: A.Grid.measure(g, 65, 65, 100, 100),
      crossing: A.Grid.measure(g, 63, 63, 65, 65),
      text: A.Tools.measureText({ x0: 64, y0: 64, x1: 256, y1: 256 }, g),
      grid: { size: g.size, distance: g.distance, unit: g.unit }
    };
  });
  check(Math.abs(measures.far.cells - 192 * Math.SQRT2 / 64) < 1e-9 && Math.abs(measures.far.units - measures.far.cells * 5) < 1e-9
    && measures.far.manhattan === 6 && measures.far.chebyshev === 3, '从格子 (1,1) 到 (4,4)：直线约 4.24 格，直角距离 6 格，棋盘距离 3 格');
  check(measures.same.manhattan === 0 && measures.same.chebyshev === 0 && measures.same.cells > 0,
    '起点和终点在同一格时，直角与棋盘距离都为 0，直线距离仍保留格内小数');
  check(measures.crossing.manhattan === 2 && measures.crossing.chebyshev === 1, '起点和终点只跨过一条格子边界时，按所在格子坐标为直角 2、棋盘 1');
  check(measures.text === '直线 4.2 格 · 21.2 ft · 直角 6 格 · 棋盘 3 格', '测距标签同时显示直线格数、换算单位和两种棋盘格距：' + measures.text);

  const beforeMeasure = await state();
  await tool('measure');
  await dragMap(96, 96, 288, 288, 8);
  const liveMeasure = await ev(() => ({ text: __tmw.Tools.measureText(__tmw.Tools.state.m, __tmw.scene().grid), m: __tmw.Tools.state.m && { x0: __tmw.Tools.state.m.x0, x1: __tmw.Tools.state.m.x1 } }));
  check(liveMeasure.m && liveMeasure.m.x1 > liveMeasure.m.x0 && liveMeasure.text.includes('直线 ') && liveMeasure.text.includes('直角 6 格') && liveMeasure.text.includes('棋盘 3 格'),
    '实际拖动测距线时使用包含三种距离的新标签：' + liveMeasure.text);
  check((await state()).undo === beforeMeasure.undo, '测距仍只是临时辅助，不修改工程、不进入历史');
  await tool('measure');
  check((await ev(() => __tmw.Tools.currentId)) === 'select', '再次点击测量工具返回选择工具');

  console.log('\n距离图的开关、命名与单选跟随');
  await clickMap(800, 608);
  let st = await state();
  check(st.selected.join() === 'token:' + fixture.a && st.spec === null, '默认关闭时选中棋子不显示距离图');
  const optInfo = await ev(() => Array.from(document.querySelectorAll('#tool-options input[data-distance-map]')).map(x => ({ value: x.dataset.distanceMap, label: x.parentElement.innerText.trim(), checked: x.checked, type: x.type, name: x.name })));
  check(optInfo.length === 3 && optInfo[0].label === '关闭' && optInfo[1].label === '直角距离' && optInfo[2].label === '棋盘距离'
    && optInfo.every(x => x.type === 'radio' && x.name === 'distance-map-mode') && optInfo[0].checked, '选择工具选项条提供关闭、直角距离、棋盘距离三个单选，默认关闭');
  const beforeMap = await state();
  const serializedBefore = await ev(() => {
    const p = JSON.parse(JSON.stringify(__tmw.Schema.serialize(__tmw.project())));
    delete p.updatedAt;   // 自动保存只刷新这个时间戳，不属于界面模式修改的数据
    return JSON.stringify(p);
  });
  await mode('manhattan').check();
  await frames();
  st = await state();
  check(st.mode === 'manhattan' && st.spec && st.spec.mode === 'manhattan' && st.spec.label === '直角距离' && st.spec.tokenId === fixture.a,
    '开启直角距离后立即以当前单选棋子为中心显示，内部名称为 manhattan、显示名为“直角距离”');
  check(JSON.stringify(st.spec.footprint) === JSON.stringify({ minX: 12, maxX: 12, minY: 9, maxY: 9 }), '1 格棋子按所在格确定覆盖范围：本次为第 (12,9) 格');
  const serializedAfter = await ev(() => {
    const p = JSON.parse(JSON.stringify(__tmw.Schema.serialize(__tmw.project())));
    delete p.updatedAt;
    return JSON.stringify(p);
  });
  check(st.undo === beforeMap.undo && serializedAfter === serializedBefore && !serializedAfter.includes('distanceMap'),
    '距离图开关是临时界面状态，不进入历史，也不写入工程序列化数据');

  const geometry = await ev(([aId, bId, bigId]) => {
    const A = __tmw, s = A.scene();
    const fa = A.Render.distanceMapSpec(s).footprint;
    const fb = A.Render.tokenFootprint(s, A.findToken(bId)), fc = A.Render.tokenFootprint(s, A.findToken(bigId));
    return {
      a0: A.Render.distanceAt(fa, 12, 9, 'manhattan'), a1: A.Render.distanceAt(fa, 13, 9, 'manhattan'),
      aDx3Dy3: [A.Render.distanceAt(fa, 15, 12, 'manhattan'), A.Render.distanceAt(fa, 15, 12, 'chebyshev')],
      a10: [A.Render.distanceAt(fa, 20, 11, 'manhattan'), A.Render.distanceAt(fa, 20, 11, 'chebyshev')],
      a11: [A.Render.distanceAt(fa, 21, 11, 'manhattan'), A.Render.distanceAt(fa, 21, 11, 'chebyshev')],
      fa: fa, fb: fb, fc: fc,
      fc1: A.Render.distanceAt(fc, 2, 1, 'manhattan'), fc2: [A.Render.distanceAt(fc, 2, 2, 'manhattan'), A.Render.distanceAt(fc, 2, 2, 'chebyshev')]
    };
  }, [fixture.a, fixture.b, fixture.big]);
  check(geometry.a0 === 0 && geometry.a1 === 1 && geometry.aDx3Dy3[0] === 6 && geometry.aDx3Dy3[1] === 3,
    '棋子自身覆盖格为 0；向东 1 格为 1；偏离 3 列 3 行时直角距离 6、棋盘距离 3');
  check(geometry.fc.minX === 0 && geometry.fc.maxX === 1 && geometry.fc.minY === 0 && geometry.fc.maxY === 1
    && geometry.fc1 === 1 && geometry.fc2[0] === 2 && geometry.fc2[1] === 1,
    '覆盖 2×2 格的棋子所占四格都算 0，紧邻斜角的格子直角距离 2、棋盘距离 1');
  check(geometry.a10[0] === 10 && geometry.a10[1] === 8 && geometry.a11[0] === 11 && geometry.a11[1] === 9,
    '距离精确按两种度量计算：偏移 (8,2) 为直角 10、棋盘 8，偏移 (9,2) 为直角 11、棋盘 9');

  const fieldInfo = await ev(() => {
    const A = __tmw, s = A.scene(), g = s.grid, spec = A.Render.distanceMapSpec(s), cells = A.Render.distanceCells(s, spec);
    const map = new Set(cells.map(c => c.cx + ':' + c.cy));
    const nums = A.Render.distanceNumberPoints(s, spec, cells);
    const numKeys = nums.map(p => Math.floor((p.x - g.offsetX) / g.size) + ':' + Math.floor((p.y - g.offsetY) / g.size)).sort();
    const wantKeys = cells.filter(c => c.d >= 2).map(c => c.cx + ':' + c.cy).sort();
    const edges = A.Render.distanceEdges(s, spec, cells), levels = Object.keys(edges).map(Number).sort((a, b) => a - b);
    const dup = levels.some(k => { const seen = new Set(); return edges[k].some(e => { const key = e.join(','); if (seen.has(key)) return true; seen.add(key); return false; }); });
    const tx = g.offsetX + 12.5 * g.size, ty = g.offsetY + 9.5 * g.size, lv9 = edges[9] || [];
    return {
      count: cells.length, min: Math.min(...cells.map(c => c.d)), max: Math.max(...cells.map(c => c.d)),
      has: [map.has('12:8'), map.has('20:11'), map.has('21:12')],
      alphas: A.Render.DISTANCE_ALPHA.slice(1, 11), boundsOk: cells.every(c => c.x < 1600 && c.x + 64 > 0 && c.y < 1216 && c.y + 64 > 0),
      nums: {
        count: nums.length, min: Math.min(...nums.map(p => p.d)), max: Math.max(...nums.map(p => p.d)),
        centered: nums.every(p => Math.abs(((p.x - g.offsetX) / g.size) % 1 - 0.5) < 1e-9 && Math.abs(((p.y - g.offsetY) / g.size) % 1 - 0.5) < 1e-9),
        sameCells: numKeys.join() === wantKeys.join()
      },
      numberRule: { first: A.Render.DISTANCE_NUMBER_FIRST, minCell: A.Render.DISTANCE_NUMBER_MIN_CELL },
      levels: levels, counts: levels.map(k => edges[k].length), dup: dup,
      sides9: { W: lv9.filter(e => e[0] === e[2] && e[0] < tx).length, E: lv9.filter(e => e[0] === e[2] && e[0] > tx).length,
        N: lv9.filter(e => e[1] === e[3] && e[1] < ty).length, S: lv9.filter(e => e[1] === e[3] && e[1] > ty).length }
    };
  });
  check(fieldInfo.count === 218 && fieldInfo.min === 1 && fieldInfo.max === 10 && fieldInfo.has.join() === 'true,true,false' && fieldInfo.boundsOk,
    '直角距离只覆盖战场内 1～10 格（不含 0 格、上下边界裁掉 2 格后共 218 格），不画 11 格');
  check(fieldInfo.alphas[0] === 0.8 && fieldInfo.alphas[9] === 0.1
    && fieldInfo.alphas.every((a, i) => i === 0 || (a < fieldInfo.alphas[i - 1] && fieldInfo.alphas[i - 1] - a >= 0.07)),
    '直角距离由近到远单调变淡：第 1 环 0.80，逐环递减到第 10 环 0.10：' + fieldInfo.alphas.join(', '));
  check(fieldInfo.nums.count === 214 && fieldInfo.nums.min === 2 && fieldInfo.nums.max === 10 && fieldInfo.nums.centered && fieldInfo.nums.sameCells,
    '直角距离在 2～10 环的每一格中心都标数字（第 1 环和棋子自身不标），共 ' + fieldInfo.nums.count + ' 个');
  check(fieldInfo.numberRule.first === 2 && fieldInfo.numberRule.minCell === 18, '数字从第 2 环开始标；格子在屏幕上小于 18 像素时不画数字');
  check(fieldInfo.levels.join() === '0,1,2,3,4,5,6,7,8,9,10' && fieldInfo.counts.slice(0, 10).join() === '4,12,20,28,36,44,52,60,68,76' && fieldInfo.counts[10] > 0 && !fieldInfo.dup,
    '等值线按所属环数分层：单格棋子的第 k 环外沿正好 8k+4 条边（k=1～9，棋子自身外沿 4 条），每条边只画一次，最外沿单独一层');
  check(fieldInfo.sides9.W > 0 && fieldInfo.sides9.E > 0 && fieldInfo.sides9.N > 0 && fieldInfo.sides9.S > 0,
    '倒数第二环（9｜10）的边界在东、南、西、北四侧都完整存在，并归入同一层：' + JSON.stringify(fieldInfo.sides9));

  await clickMap(352, 224);
  st = await state();
  check(st.selected.join() === 'token:' + fixture.b && st.spec && st.spec.tokenId === fixture.b && st.spec.mode === 'manhattan',
    '开启后点击另一枚单选棋子，距离图立即改为以新棋子为中心，距离类型保持不变');
  check(st.spec.footprint.minX === 5 && st.spec.footprint.minY === 3, '跟随新棋子时重新计算其所占格子');
  await page.keyboard.down('Shift'); await clickMap(800, 608); await page.keyboard.up('Shift');
  st = await state();
  check(st.selected.length === 2 && st.spec === null && st.mode === 'manhattan', '多选时暂不显示距离图，但保留已选的距离类型');
  await clickMap(1184, 160);
  st = await state();
  check(st.selected.join() === 'shape:' + fixture.shape && st.spec === null, '单选形状时不显示距离图');
  await clickMap(64, 64);
  st = await state();
  check(st.selected.join() === 'token:' + fixture.big && st.spec && st.spec.tokenId === fixture.big
    && st.spec.footprint.minX === 0 && st.spec.footprint.maxX === 1 && st.spec.footprint.minY === 0 && st.spec.footprint.maxY === 1,
    '改选多格棋子后以它覆盖的全部格子为 0 重新显示距离图');
  await clickMap(800, 608);
  st = await state();
  check(st.spec && st.spec.tokenId === fixture.a, '重新点选原棋子后自动恢复以它为中心的距离图');

  console.log('\n绘制效果、数字与截图');
  await ev(() => { const c = __tmw.Render.cam; c.scale = 1; c.tx = 0; c.ty = 0; __tmw.Render.requestDraw(); });
  await frames();
  await takeShot();   // 1:1 输出整块战场：截图像素与地图坐标一一对应，量线宽和色差不受缩放影响
  const ringPixels = [];
  for (let d = 1; d <= 10; d++) ringPixels.push(await shotBand(12 - d, 9));
  check(ringPixels.every((p, i) => i === 0 || (p[0] < ringPixels[i - 1][0] && ringPixels[i - 1][0] - p[0] >= 15)) && ringPixels[0][0] - ringPixels[9][0] >= 120,
    '直角距离由近到远逐环变淡（每环至少暗 15 级，没有来回跳），第 1 环与第 10 环相差 120 级以上：' + ringPixels.map(p => p[0]).join(', '));
  const outsidePix = await shotBand(1, 9);
  check(outsidePix.join() === '32,36,46,255' && ringPixels[9][0] > outsidePix[0] + 15, '10 环之外保持战场背景，最外圈 10 环本身仍明显亮于背景');
  // 等值线压在格子边界上：取边界两侧相邻的两个像素求平均，左右 / 上下的色块顺序不同也不会造成偏差。
  const shotLine = (mx, my, vertical) => ev(([mx, my, vertical]) => {
    const A = __tmw, r = A.UI.lastShot, plan = r.plan, ctx = r.canvas.getContext('2d');
    const px = Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr), py = Math.round((my - plan.bounds.y) * plan.scale * plan.dpr);
    const read = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    const a = vertical ? read(px - 1, py) : read(px, py - 1), b = read(px, py);
    return a.map((v, i) => (v + b[i]) / 2);
  }, [mx, my, vertical]);
  const lineW = await shotLine(192, 608, true), lineE = await shotLine(1408, 608, true), lineN = await shotLine(736, 64, false), lineS = await shotLine(736, 1152, false);
  const lineSpread = Math.max(...[0, 1, 2].map(i => Math.max(lineW[i], lineE[i], lineN[i], lineS[i]) - Math.min(lineW[i], lineE[i], lineN[i], lineS[i])));
  check(lineSpread <= 4,
    '倒数第二环（9｜10）的边界线在东、南、西、北四侧颜色一致，不再一侧亮一侧暗：' + [lineW, lineE, lineN, lineS].map(p => p.slice(0, 3).map(Math.round).join(',')).join(' | '));
  const lineR = [];
  let allLines = true;
  const colorDist = (a, b) => [0, 1, 2].reduce((sum, k) => sum + Math.abs(a[k] - b[k]), 0);
  for (let d = 1; d <= 9; d++) {
    const p = await shotLine((12 - d) * 64, 608, true);
    lineR.push(Math.round(colorDist(p, ringPixels[d - 1])) + '/' + Math.round(colorDist(p, ringPixels[d])));
    if (!(colorDist(p, ringPixels[d - 1]) >= 30 && colorDist(p, ringPixels[d]) >= 30)) allLines = false;
  }
  check(allLines, '相邻每一环之间都有清晰的等值线，与两侧色块的色差都在 30 级以上（近处色块很实，线芯仍分得出来）：' + lineR.join(', '));
  const outerW = await shotLine(128, 608, true);
  check(outerW[0] >= 200 && outerW[0] > lineW[0] + 30,
    '整个范围的最外沿（10 环之外）单独加粗加亮，范围边界清晰（线上还压着一层 35% 的网格线）：' + Math.round(outerW[0]));
  const manPix = { d1: ringPixels[0], d5: ringPixels[4], d10: ringPixels[9], d11: outsidePix, diag: await shotBand(15, 12) };
  check(manPix.diag[0] === ringPixels[5][0] && manPix.diag[0] > manPix.diag[2], '斜向 (3,3) 的格子按直角距离 6 格着色，与第 6 环同色');
  const ink1 = await shotInk(11, 9, 0.5), ink2 = await shotInk(10, 9, 0.5), ink10 = await shotInk(2, 9, 0.5);
  check(ink1 === 0 && ink2 > 0 && ink10 > 0, '第 2～10 环的格子中央有数字笔画，第 1 环没有数字：' + [ink1, ink2, ink10].join(', '));
  // 其他棋子站在标了数字的格子上：棋子本体盖住数字（距离图在所有棋子之下）
  // 临时清空这枚棋子的缩写：否则棋子正中的白色缩写会和“白色数字”混淆
  await ev((id) => { const t = __tmw.findToken(id); t.base.x = 672; t.base.y = 608; t.base.abbr = ''; __tmw.Render.requestDraw(); }, fixture.b);
  await frames();
  await takeShot();
  const covered = await shotCell(10, 9, 0.5, 0.5), coveredInk = await shotInk(10, 9, 0.5);
  check(covered[0] > 180 && covered[0] < 230 && covered[1] < 120 && coveredInk === 0,
    '其他棋子站在标了数字的格子上时，棋子本体盖住数字（距离图在所有棋子之下）：' + covered.slice(0, 3).join(',') + '，白色像素 ' + coveredInk);
  await ev((id) => { const t = __tmw.findToken(id); t.base.x = 352; t.base.y = 224; t.base.abbr = '乙'; __tmw.Render.requestDraw(); }, fixture.b);
  await frames();
  // 缩得太小不画数字
  await ev(() => { const c = __tmw.Render.cam; c.scale = 0.2; __tmw.Render.requestDraw(); });
  await takeShot();
  const tiny = { ink: await shotInk(10, 9, 0.5), size: await ev(() => [__tmw.UI.lastShot.canvas.width, __tmw.UI.lastShot.canvas.height]) };
  check(tiny.ink === 0 && tiny.size.join('x') === '320x243', '缩到格子在屏幕上只有约 13 像素时不画数字（色块和等值线照常），截图仍输出整块战场：' + tiny.size.join('x'));
  await ev(() => { const c = __tmw.Render.cam; c.scale = 0.3; __tmw.Render.requestDraw(); });
  await takeShot();
  const smallInk = await shotInk(10, 9, 0.5);
  check(smallInk > 0, '格子在屏幕上约 19 像素（刚过 18 像素阈值）时数字恢复显示');
  await ev(() => { const c = __tmw.Render.cam; c.scale = 1; __tmw.Render.requestDraw(); });
  await frames();
  await ev(() => { __tmw.scene().background = '#d9d2c2'; __tmw.Render.requestDraw(); });
  await frames();
  await takeShot();
  const lightPixels = [];
  for (let d = 1; d <= 10; d++) lightPixels.push(await shotBand(12 - d, 9));
  const lightDiffs = lightPixels.slice(1).map((p, i) => [0, 1, 2].reduce((sum, k) => sum + Math.abs(p[k] - lightPixels[i][k]), 0));
  const lightDrop = [0, 1, 2].reduce((sum, k) => sum + Math.abs(lightPixels[0][k] - lightPixels[9][k]), 0);
  check(lightDiffs.every(v => v >= 6) && lightDrop >= 60,
    '浅色地图底色下同样由近到远逐环变淡（相邻环 RGB 合计 ≥ 6 级，第 1 环与第 10 环 ≥ 60 级）：' + lightDiffs.map(Math.round).join(', ') + '；首尾差 ' + Math.round(lightDrop));
  await ev(() => { __tmw.scene().background = '#20242e'; __tmw.Render.requestDraw(); });
  await frames();
  await mode('chebyshev').check(); await frames();
  st = await state();
  await takeShot();
  const chebPix = { diag: await shotBand(15, 12) };
  const chebRing = [];
  for (let d = 1; d <= 10; d++) chebRing.push((await shotBand(12 - d, 9))[2]);
  check(chebRing.every((v, i) => i === 0 || Math.abs(v - chebRing[i - 1]) >= 20)
    && [1, 3, 5, 7].every(i => chebRing[i + 2] < chebRing[i]) && [0, 2, 4, 6].every(i => chebRing[i + 2] < chebRing[i])
    && chebRing.every((v, i) => i === 0 || (i % 2 === 1 ? v < chebRing[i - 1] : v > chebRing[i - 1])),
    '棋盘距离的色块确实明暗交替（相邻两环至少差 20 级），奇偶两列各自逐环变淡：' + chebRing.join(', '));
  const chebInfo = await ev((bigId) => {
    const A = __tmw, s = A.scene(), spec = A.Render.distanceMapSpec(s), cells = A.Render.distanceCells(s, spec);
    const nums = A.Render.distanceNumberPoints(s, spec, cells), cx = spec.center.x, cy = spec.center.y;
    const arm = function (list, test) { return list.filter(test).map(p => p.d).sort((a, b) => a - b); };
    const big = A.findToken(bigId);
    const bigNums = A.Render.distanceNumberPoints(s, { mode: 'chebyshev', footprint: A.Render.tokenFootprint(s, big), center: { x: big.base.x, y: big.base.y } });
    const map = new Set(cells.map(c => c.cx + ':' + c.cy));
    return {
      count: cells.length, has: [map.has('22:18'), map.has('23:18')],
      alphas: A.Render.DISTANCE_ALPHA_ALT.slice(1, 11),
      total: nums.length, min: Math.min(...nums.map(p => p.d)), onAxes: nums.every(p => p.x === cx || p.y === cy),
      east: arm(nums, p => p.y === cy && p.x > cx), west: arm(nums, p => p.y === cy && p.x < cx),
      south: arm(nums, p => p.x === cx && p.y > cy), north: arm(nums, p => p.x === cx && p.y < cy),
      big: {
        total: bigNums.length, onAxes: bigNums.every(p => p.x === big.base.x || p.y === big.base.y),
        east: arm(bigNums, p => p.y === big.base.y && p.x > big.base.x), south: arm(bigNums, p => p.x === big.base.x && p.y > big.base.y),
        west: arm(bigNums, p => p.y === big.base.y && p.x < big.base.x), north: arm(bigNums, p => p.x === big.base.x && p.y < big.base.y)
      }
    };
  }, fixture.big);
  check(st.spec.mode === 'chebyshev' && st.spec.label === '棋盘距离' && st.undo === beforeMap.undo, '切换到棋盘距离只改变显示类型，不写历史');
  check(chebPix.diag[2] > chebPix.diag[0] + 20 && chebPix.diag[2] > manPix.diag[2] + 20, '棋盘距离使用冷色，且斜向 (3,3) 按棋盘距离 3 格着色，与直角距离的 6 格明显不同');
  check(chebInfo.count === 398 && chebInfo.has.join() === 'true,false',
    '棋盘距离覆盖战场内 1～10 格（方形范围不含 0 格并被边界裁掉后共 398 格），角部 (10,9) 仍算 10 格而 (11,9) 不入图');
  check(chebInfo.alphas[0] === 0.8 && chebInfo.alphas[9] === 0.1
    && chebInfo.alphas.every((a, i) => i === 0 || Math.abs(a - chebInfo.alphas[i - 1]) >= 0.10)
    && chebInfo.alphas.every((a, i) => i === 0 || (i % 2 === 0 ? a < chebInfo.alphas[i - 2] : a < chebInfo.alphas[i - 1]))
    && chebInfo.alphas.every((a, i) => i === 0 || i % 2 === 1 || a > chebInfo.alphas[i - 1]),
    '棋盘距离使用明暗交替且整体渐淡：第 1 环 0.80 → 第 10 环 0.10，相邻环至少相差 0.10，奇偶两列各自逐环变淡：' + chebInfo.alphas.join(', '));
  check(chebInfo.onAxes && chebInfo.min === 2 && chebInfo.total === 34 && chebInfo.east.join() === '2,3,4,5,6,7,8,9,10' && chebInfo.west.join() === '2,3,4,5,6,7,8,9,10'
    && chebInfo.south.join() === '2,3,4,5,6,7,8,9' && chebInfo.north.join() === '2,3,4,5,6,7,8,9',
    '棋盘距离只在与棋子中心同一行、同一列的格子上标 2～10，形成十字；第 1 环不标，被战场边界裁掉的不标：' + JSON.stringify([chebInfo.east, chebInfo.west, chebInfo.south, chebInfo.north]));
  check(chebInfo.big.onAxes && chebInfo.big.total === 18 && chebInfo.big.east.join() === '2,3,4,5,6,7,8,9,10' && chebInfo.big.south.join() === '2,3,4,5,6,7,8,9,10'
    && chebInfo.big.west.length === 0 && chebInfo.big.north.length === 0,
    '多格棋子（2×2）也只画中心一行一列：十字穿过棋子几何中心，不是双线十字；超出战场的方向不标');
  const chebInk = { east: await shotInk(14, 9, 0.5, 0), south: await shotInk(12, 11, 0.5, 0), off: await shotInk(15, 10, 0.5, 0) };
  check(chebInk.east > 0 && chebInk.south > 0 && chebInk.off === 0, '十字上（同一行、同一列）的格子有数字，其余格子没有：' + JSON.stringify(chebInk));

  await mode('manhattan').check();
  await ev(() => { const c = __tmw.Render.cam; c.scale = 0.5; c.tx = 0; c.ty = 0; __tmw.Render.requestDraw(); }); await frames();
  await mode('off').check(); await frames();
  await takeShot();
  const shotOff = { size: await ev(() => [__tmw.UI.lastShot.canvas.width, __tmw.UI.lastShot.canvas.height]), d1: await shotBand(12, 10), d10: await shotBand(20, 11) };
  check(shotOff.size.join('x') === '800x608' && shotOff.d1.join() === '32,36,46,255', '关闭距离图时截图仍是纯战场背景，尺寸为战场缩放后的 800×608');
  await mode('manhattan').check(); await frames();
  await takeShot();
  const shotMan = { d1: await shotBand(12, 10), d5: await shotBand(15, 11), d10: await shotBand(20, 11), d11: await shotBand(21, 12), ink: await shotInk(15, 11, 0.5) };
  check(shotMan.d1[0] > shotOff.d1[0] + 30 && shotMan.d1[0] > shotMan.d5[0] + 15 && shotMan.d5[0] > shotMan.d10[0] + 8 && shotMan.d10[0] > shotOff.d10[0] + 5 && shotMan.ink > 0,
    '截图包含已开启的直角距离图（色块由近到远变淡）和格子上的数字');
  check(shotMan.d11.join() === shotOff.d1.join(), '距离图之外的格子不进入截图，截图范围没有因叠加层扩大');
  await mode('chebyshev').check(); await frames();
  await takeShot();
  const shotCheb = await shotBand(15, 12);
  check(shotCheb[2] > shotCheb[0] + 20 && shotCheb[2] > manPix.diag[2], '切换到棋盘距离后再次截图，图片同步切换为冷色的棋盘距离图');
  await mode('off').check(); await frames();
  const offPix = await cellPixel(12, 10);
  check((await state()).spec === null && (await state()).undo === beforeMap.undo && offPix.join() === '32,36,46,255',
    '关闭距离图后叠加层消失，开关、切换和截图全程不新增历史');

  check(errors.length === 0, '全程无控制台错误' + (errors.length ? '：' + errors.join(' | ') : ''));
  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
  browser = null;
})().catch(async e => {
  console.error('\n测试失败：' + e.message);
  console.error(e.stack);
  if (browser) {
    try { await Promise.race([browser.close(), new Promise(r => setTimeout(r, 3000))]); } catch (err) {}
  }
  process.exit(1);
});
