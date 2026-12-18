// 血条数字（当前/最大）、位置选项，以及低缩放时隐藏棋子文字的专项验收测试。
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();

  const fixture = await ev(() => {
    const A = __tmw, a = A.actions;
    const make = function (name, abbr, x, y, color, hp) {
      const t = a.addToken({ name: name, x: x, y: y, color: color });
      a.updateToken(t.id, 'base', { abbr: abbr }, '设置缩写');
      if (hp) a.updateToken(t.id, 'data', { hpCurrent: hp[0], hpMax: hp[1] }, '设置生命值');
      return t.id;
    };
    const ids = {
      full: make('战士甲', '战', 160, 200, '#3a8fb7', [60, 60]),
      hurt: make('法师', '法', 360, 200, '#8a70d0', [17, 44]),
      big: make('石巨人', '石', 560, 200, '#a25a5a', [1200, 2400]),
      missing: make('未知', '未', 760, 200, '#c99442', [null, 30]),
      downed: make('濒死', '濒', 260, 440, '#3fa66b', [-3, 12]),
      noHp: make('无血', '无', 460, 440, '#8a70d0', null),
      decimal: make('小数', '小', 660, 440, '#4a8c8c', [3.25, 10])
    };
    A.select(null); A.History.clear(); A.changed(); A.Render.fit();
    return { ids: ids, view: A.scene().view.barNumberPos, minScale: A.Render.TEXT_MIN_SCALE, barMinScale: A.Render.BAR_TEXT_MIN_SCALE, undo: A.History.undoStack.length };
  });
  await frames();
  const ids = fixture.ids;

  // 记录画布上的文字调用（位置是地图坐标，和渲染层同一坐标系）
  await ev(() => {
    window.__txtLog = { fill: [], stroke: [] };
    const proto = CanvasRenderingContext2D.prototype;
    const origFill = proto.fillText, origStroke = proto.strokeText;
    proto.fillText = function (text, x, y, maxWidth) {
      window.__txtLog.fill.push({ text: String(text), x: x, y: y, font: this.font });
      return origFill.apply(this, arguments);
    };
    proto.strokeText = function (text, x, y, maxWidth) {
      window.__txtLog.stroke.push({ text: String(text), x: x, y: y, font: this.font });
      return origStroke.apply(this, arguments);
    };
  });
  const drawAt = (scale, tx, ty) => ev(([scale, tx, ty]) => {
    const A = __tmw, R = A.Render;
    R.cam.scale = scale; R.cam.tx = tx || 0; R.cam.ty = ty || 0;
    window.__txtLog.fill.length = 0; window.__txtLog.stroke.length = 0;
    R.draw();
    return { fill: window.__txtLog.fill.map(e => Object.assign({}, e)), stroke: window.__txtLog.stroke.map(e => Object.assign({}, e)) };
  }, [scale, tx || 0, ty || 0]);
  const layoutOf = (id) => ev((id) => {
    const A = __tmw, t = A.findToken(id), s = A.Render.cam.scale, r = A.tokenRadius(A.scene(), t);
    const bind = A.project().visualBindings.find(b => b.type === 'bar');
    const l = A.Render.barLayout(A.scene(), t, bind, { r: r, s: s, px: 1 / s });
    return l && Object.assign({}, l, { baseY: t.base.y + r + 2 / s, r: r, s: s, max: t.data[bind.max] });
  }, id);
  const mapPixel = (mx, my) => ev(([mx, my]) => {
    const A = __tmw, R = A.Render, q = R.toScreen(mx, my), d = R.dpr;
    const p = R.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data;
    return [p[0], p[1], p[2]];
  }, [mx, my]);

  console.log('\n默认值、选项与序列化');
  check(fixture.view === 'above' && fixture.minScale === 0.3 && fixture.barMinScale === 0.5,
    '新场景默认血条数字在血条上方；名字文字阈值是 30%，血条数字阈值是 50%：' + fixture.view + ', ' + fixture.minScale + ', ' + fixture.barMinScale);
  const radios = await ev(() => Array.from(document.querySelectorAll('#left input[name="bar-number-pos"]')).map(i => ({ pos: i.dataset.barNumberPos, checked: i.checked, label: i.parentElement.innerText.trim() })));
  check(radios.length === 2 && radios[0].pos === 'above' && radios[0].label === '上方' && radios[0].checked && !radios[1].checked && radios[1].pos === 'below' && radios[1].label === '下方',
    '左侧“显示”区提供“血条数字：上方 / 下方”两个单选项，默认选中上方');
  const undoBefore = (await ev(() => __tmw.History.undoStack.length));
  await page.locator('#left input[data-bar-number-pos="below"]').check();
  await frames();
  const belowState = await ev(() => ({ pos: __tmw.scene().view.barNumberPos, undo: __tmw.History.undoStack.length, above: document.querySelector('#left input[data-bar-number-pos="above"]').checked, below: document.querySelector('#left input[data-bar-number-pos="below"]').checked, saved: JSON.parse(JSON.stringify(__tmw.state.project)).scenes[0].view.barNumberPos }));
  check(belowState.pos === 'below' && belowState.below && !belowState.above && belowState.undo === undoBefore && belowState.saved === 'below',
    '选择“下方”立即生效并写入工程视图设置，不进入撤销历史');
  const legacy = await ev(() => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.state.project));
    delete p.scenes[0].view.barNumberPos; A.Schema.normalize(p);
    const a = p.scenes[0].view.barNumberPos;
    p.scenes[0].view.barNumberPos = 'sideways'; A.Schema.normalize(p);
    return [a, p.scenes[0].view.barNumberPos, A.Schema.newScene('测试新场景').view.barNumberPos];
  });
  check(legacy.join() === 'above,above,above', '旧工程缺少该字段或值无效时归一化为上方，新建场景也默认上方');

  console.log('\n数字格式与上方 / 下方位置');
  const logBelow = await drawAt(1, 0, 0);
  const belowLayout = await layoutOf(ids.hurt);
  const belowFull = await layoutOf(ids.full);
  const belowEntry = logBelow.fill.find(e => e.text === '17/44');
  check(belowLayout && belowLayout.below && belowLayout.text === '17/44' && belowLayout.by === belowLayout.baseY,
    '下方模式：血条保持原位（by = 棋子下方 2px），数字是当前的 17 和最大值 44，不带字母前缀：' + belowLayout.text);
  check(belowEntry && Math.abs(belowEntry.x - (belowLayout.bx + belowLayout.bw / 2)) < 1e-6 && Math.abs(belowEntry.y - belowLayout.textY) < 1e-6
    && belowLayout.textY - belowLayout.fs / 2 >= belowLayout.by + belowLayout.bh,
    '下方模式下数字画在血条正下方：水平居中，字的上沿在血条下沿之下');
  const belowTexts = new Set(logBelow.fill.map(e => e.text));
  check(belowTexts.has('60/60') && belowTexts.has('1200/2400') && belowTexts.has('–/30') && belowTexts.has('-3/12') && belowTexts.has('3.3/10')
    && !logBelow.fill.some(e => /MHP|HP|Mp|max/i.test(e.text) && /\d/.test(e.text) && !e.text.includes('/')),
    '每个有有效最大生命值的棋子都标数字：完整、大数、当前值留空（–/30）、负数、小数（四舍五入到一位）都按实际值显示');
  const belowDown = await layoutOf(ids.downed);
  check(belowDown.text === '-3/12' && belowDown.trackY > belowDown.textY + belowDown.fs / 2,
    '下方模式遇到濒死棋子：死阈条再往下让一行，不会压在数字上');
  const belowDownPix = await mapPixel(belowDown.bx + belowDown.bw * 0.2, belowDown.trackY + Math.max(belowDown.bh * 0.6, 3 / belowDown.s) / 2);
  check(belowDownPix[0] > 110 && belowDownPix[2] > 130 && belowDownPix[1] < belowDownPix[2], '下方模式的死阈条仍然画在数字下面（紫色）：' + belowDownPix.join(','));
  const belowBarPix = await mapPixel(belowFull.bx + belowFull.bw * 0.5, belowFull.by + belowFull.bh / 2);
  check(belowBarPix[1] > 150 && belowBarPix[0] < 100, '下方模式下血条本体未被数字遮挡（满血绿色）：' + belowBarPix.join(','));
  check(!(await layoutOf(ids.noHp)), '没有有效最大生命值的棋子不画血条，也不画数字');

  await page.locator('#left input[data-bar-number-pos="above"]').check();
  await frames();
  const logAbove = await drawAt(1, 0, 0);
  const aboveLayout = await layoutOf(ids.hurt);
  const aboveFull = await layoutOf(ids.full);
  const aboveEntry = logAbove.fill.find(e => e.text === '17/44');
  check(aboveLayout && !aboveLayout.below && aboveLayout.by > aboveLayout.baseY && Math.abs(aboveLayout.by - aboveLayout.baseY - (aboveLayout.fs + aboveLayout.s ** -1)) < 1e-9,
    '上方模式：整条血条下移一个文字行高多 1 像素，给数字让位；数字在棋子和血条之间');
  check(aboveEntry && Math.abs(aboveEntry.x - (aboveLayout.bx + aboveLayout.bw / 2)) < 1e-6 && Math.abs(aboveEntry.y - aboveLayout.textY) < 1e-6
    && aboveLayout.textY + aboveLayout.fs / 2 <= aboveLayout.by,
    '上方模式下数字画在血条正上方：水平居中，字的下沿在血条上沿之上');
  const aboveBarPix = await mapPixel(aboveFull.bx + aboveFull.bw * 0.5, aboveFull.by + aboveFull.bh / 2);
  check(aboveBarPix[1] > 150 && aboveBarPix[0] < 100, '上方模式下血条本体未被数字遮挡（满血绿色）：' + aboveBarPix.join(','));
  check(aboveFull.by > belowFull.by && aboveLayout.textY < aboveLayout.by && belowLayout.textY > belowLayout.by + belowLayout.bh,
    '同一个棋子在两种位置间切换：上方模式的数字在条上、血条整体更靠下；下方模式的数字在条下、血条不动');
  const aboveDown = await layoutOf(ids.downed);
  check(aboveDown.trackY > aboveDown.by + aboveDown.bh && aboveDown.trackY > aboveDown.textY + aboveDown.fs / 2,
    '上方模式下死阈条仍在血条下方，数字不会挡住它');
  const longEntry = logAbove.fill.find(e => e.text === '1200/2400');
  const longSize = longEntry ? parseFloat(longEntry.font.match(/([\d.]+)px/)[1]) : Infinity;
  check(longEntry && longSize <= aboveLayout.fs && longSize >= 7, '长数字 1200/2400 也完整显示，字号不超过该棋子血条的基准字号：' + longSize + 'px');

  console.log('\n低缩放隐藏棋子文字（数字 50%、名字 30% 两档阈值）');
  const at50 = await drawAt(0.50, 0, 0);
  const texts50 = new Set(at50.fill.map(e => e.text));
  check((await layoutOf(ids.hurt)).showText && texts50.has('17/44') && texts50.has('战士甲') && texts50.has('战'),
    '缩放到正好 50% 时血条数字、上方名字标签和棋子内的名字缩写都显示');
  const at49 = await drawAt(0.4999, 0, 0);
  const texts49 = new Set(at49.fill.map(e => e.text));
  const layout49 = await layoutOf(ids.hurt), full49 = await layoutOf(ids.full);
  check(!layout49.showText && layout49.text === '' && layout49.by === layout49.baseY && !texts49.has('17/44') && !at49.stroke.some(e => e.text.includes('/'))
    && texts49.has('战士甲') && texts49.has('战'),
    '低于 50%（49.99%）时血条数字隐藏、血条回到原位，但名称标签和棋子内缩写仍正常显示');
  const pix49 = await mapPixel(full49.bx + full49.bw * 0.5, full49.by + full49.bh / 2);
  check(pix49[1] > 150 && pix49[0] < 100, '49.99% 时血条仍显示在原来的位置（满血绿色）：' + pix49.join(','));
  const at30 = await drawAt(0.30, 0, 0);
  const texts30 = new Set(at30.fill.map(e => e.text));
  const layout30 = await layoutOf(ids.hurt);
  check(!layout30.showText && !texts30.has('17/44') && texts30.has('战士甲') && texts30.has('战'),
    '缩放到正好 30% 时血条数字仍隐藏，上方名字标签和棋子内的名字缩写仍然显示');
  const at29 = await drawAt(0.2999, 0, 0);
  const hiddenLayout = await layoutOf(ids.hurt), hiddenFull = await layoutOf(ids.full);
  check(at29.fill.length === 0 && at29.stroke.length === 0 && !hiddenLayout.showText && hiddenLayout.text === '' && hiddenLayout.by === hiddenLayout.baseY,
    '低于 30%（29.99%）时不画任何棋子文字：血条数字、名称标签、名字缩写全部隐藏，血条回到原位');
  const hiddenBarPix = await mapPixel(hiddenFull.bx + hiddenFull.bw * 0.5, hiddenFull.by + hiddenFull.bh / 2);
  check(hiddenBarPix[1] > 150 && hiddenBarPix[0] < 100, '文字隐藏时血条本身仍正常显示（满血绿色）：' + hiddenBarPix.join(','));
  const back50 = await drawAt(0.50, 0, 0);
  check(new Set(back50.fill.map(e => e.text)).has('60/60') && new Set(back50.fill.map(e => e.text)).has('战士甲'),
    '缩放回到 50% 及以上时血条数字重新出现');

  console.log('\n整场截图中的文字与阈值');
  const capLow = await ev(async () => {
    const A = __tmw, R = A.Render;
    R.cam.scale = 0.2; R.cam.tx = 0; R.cam.ty = 0;
    window.__txtLog.fill.length = 0; window.__txtLog.stroke.length = 0;
    const plan = R.capturePlan();
    await R.renderCapture(plan);
    return { fill: window.__txtLog.fill.map(e => e.text), stroke: window.__txtLog.stroke.map(e => e.text), out: [plan.outW, plan.outH] };
  });
  check(capLow.fill.length === 0 && capLow.stroke.length === 0, '20% 的整场截图同样不画血条数字和棋子文字，只保留图形：' + capLow.out.join('×'));
  const capMid = await ev(async () => {
    const A = __tmw, R = A.Render;
    R.cam.scale = 0.5; R.cam.tx = 0; R.cam.ty = 0;
    window.__txtLog.fill.length = 0; window.__txtLog.stroke.length = 0;
    const plan = R.capturePlan();
    await R.renderCapture(plan);
    return { fill: window.__txtLog.fill.map(e => e.text), out: [plan.outW, plan.outH] };
  });
  const capMidTexts = new Set(capMid.fill);
  check(capMidTexts.has('17/44') && capMidTexts.has('战士甲') && capMidTexts.has('战'), '50% 的整场截图包含血条数字、名字标签和缩写：' + capMid.out.join('×'));
  const capNames = await ev(async () => {
    const A = __tmw, R = A.Render;
    R.cam.scale = 0.45; R.cam.tx = 0; R.cam.ty = 0;
    window.__txtLog.fill.length = 0; window.__txtLog.stroke.length = 0;
    const plan = R.capturePlan();
    await R.renderCapture(plan);
    return window.__txtLog.fill.map(e => e.text);
  });
  check(new Set(capNames).has('战士甲') && new Set(capNames).has('战') && !capNames.some(t => t.includes('/')),
    '45% 的整场截图已隐藏血条数字，但名称标签和缩写仍在');

  console.log('\n位置选择的保存');
  await page.locator('#left input[data-bar-number-pos="below"]').check();
  await frames();
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(400);
  const reloaded = await ev(() => ({ pos: __tmw.scene().view.barNumberPos, checked: document.querySelector('#left input[data-bar-number-pos="below"]').checked }));
  check(reloaded.pos === 'below' && reloaded.checked, '“下方”选项随工程保存，刷新页面后仍选中下方');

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
