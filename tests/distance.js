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
  const tool = id => page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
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
  const screenshotCellPixel = (cx, cy) => ev(([cx, cy]) => {
    const A = __tmw, g = A.scene().grid, r = A.UI.lastShot, plan = r.plan;
    const mx = g.offsetX + (cx + 0.5) * g.size, my = g.offsetY + (cy + 0.5) * g.size;
    const data = r.canvas.getContext('2d').getImageData(Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr), Math.round((my - plan.bounds.y) * plan.scale * plan.dpr), 1, 1).data;
    return Array.from(data);
  }, [cx, cy]);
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
    const A = __tmw, s = A.scene(), spec = A.Render.distanceMapSpec(s), cells = A.Render.distanceCells(s, spec);
    const map = new Set(cells.map(c => c.cx + ':' + c.cy));
    const labels = A.Render.distanceLabelPoints(s, spec, cells).map(p => p.d);
    return {
      count: cells.length, min: Math.min(...cells.map(c => c.d)), max: Math.max(...cells.map(c => c.d)),
      has: [map.has('12:8'), map.has('20:11'), map.has('21:12')], labels: labels,
      alphas: A.Render.DISTANCE_ALPHA.slice(1, 11), boundsOk: cells.every(c => c.x < 1600 && c.x + 64 > 0 && c.y < 1216 && c.y + 64 > 0)
    };
  });
  check(fieldInfo.count === 218 && fieldInfo.min === 1 && fieldInfo.max === 10 && fieldInfo.has.join() === 'true,true,false' && fieldInfo.boundsOk,
    '直角距离只覆盖战场内 1～10 格（不含 0 格、上下边界裁掉 2 格后共 218 格），不画 11 格');
  check(fieldInfo.labels.join() === '1,2,3,4,5,10', '距离图标注 1、2、3、4、5 和最外圈 10，6～9 不标');
  check(fieldInfo.alphas.every((a, i) => a > 0 && (i === 0 || a < fieldInfo.alphas[i - 1])), '距离越远填充透明度越低，10 个分区可区分：' + fieldInfo.alphas.join(', '));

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

  console.log('\n绘制效果、类型切换与截图');
  await ev(() => { __tmw.Render.fit(); }); await frames();
  const manPix = { d1: await cellPixel(12, 10), d5: await cellPixel(15, 11), d10: await cellPixel(20, 11), d11: await cellPixel(21, 12), diag: await cellPixel(15, 12) };
  check(manPix.d1[0] > manPix.d5[0] + 15 && manPix.d5[0] > manPix.d10[0] + 8 && manPix.d10[0] > manPix.d11[0] + 5
    && manPix.d11.join() === '32,36,46,255' && manPix.diag[0] > manPix.diag[2],
    '主画布上直角距离的暖色透明度由近到远逐档减弱，范围外保持背景，斜向 (3,3) 按 6 格着色');
  await mode('chebyshev').check(); await frames();
  st = await state();
  const chebPix = { diag: await cellPixel(15, 12), d1: await cellPixel(12, 10) };
  const chebInfo = await ev(() => {
    const A = __tmw, s = A.scene(), spec = A.Render.distanceMapSpec(s), cells = A.Render.distanceCells(s, spec);
    const labels = A.Render.distanceLabelPoints(s, spec, cells).map(p => p.d);
    const map = new Set(cells.map(c => c.cx + ':' + c.cy));
    return { count: cells.length, labels: labels, has: [map.has('22:18'), map.has('23:18')] };
  });
  check(st.spec.mode === 'chebyshev' && st.spec.label === '棋盘距离' && st.undo === beforeMap.undo, '切换到棋盘距离只改变显示类型，不写历史');
  check(chebPix.diag[2] > chebPix.diag[0] + 20 && chebPix.diag[2] > manPix.diag[2] + 20, '棋盘距离使用冷色，且斜向 (3,3) 按棋盘距离 3 格着色，与直角距离的 6 格明显不同');
  check(chebInfo.count === 398 && chebInfo.labels.join() === '1,2,3,4,5,10' && chebInfo.has.join() === 'true,false',
    '棋盘距离覆盖战场内 1～10 格（方形范围不含 0 格并被边界裁掉后共 398 格），角部 (10,9) 仍算 10 格而 (11,9) 不入图，标签规则相同');

  await mode('manhattan').check();
  await ev(() => { const c = __tmw.Render.cam; c.scale = 0.5; c.tx = 0; c.ty = 0; __tmw.Render.requestDraw(); }); await frames();
  await mode('off').check(); await frames();
  await takeShot();
  const shotOff = { size: await ev(() => [__tmw.UI.lastShot.canvas.width, __tmw.UI.lastShot.canvas.height]), d1: await screenshotCellPixel(12, 10), d10: await screenshotCellPixel(20, 11) };
  check(shotOff.size.join('x') === '800x608' && shotOff.d1.join() === '32,36,46,255', '关闭距离图时截图仍是纯战场背景，尺寸为战场缩放后的 800×608');
  await mode('manhattan').check(); await frames();
  await takeShot();
  const shotMan = { d1: await screenshotCellPixel(12, 10), d5: await screenshotCellPixel(15, 11), d10: await screenshotCellPixel(20, 11), d11: await screenshotCellPixel(21, 12) };
  check(shotMan.d1[0] > shotOff.d1[0] + 30 && shotMan.d1[0] > shotMan.d5[0] + 15 && shotMan.d5[0] > shotMan.d10[0] + 8 && shotMan.d10[0] > shotOff.d10[0] + 5,
    '截图包含已开启的直角距离图，分区透明度和颜色与主画布一致');
  check(shotMan.d11.join() === shotOff.d1.join(), '距离图之外的格子不进入截图，截图范围没有因叠加层扩大');
  await mode('chebyshev').check(); await frames();
  await takeShot();
  const shotCheb = await screenshotCellPixel(15, 12);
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
