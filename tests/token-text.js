// 棋子内移文字专项验收：100% 几何（名字 / 格子窄血条 / 贴条数字）、
// 名字 50% / 数字 75% / 缩写始终显示、整场截图和显示开关。
const { chromium } = require('playwright');
const path = require('path');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-6 : eps);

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
    return {
      ids: ids, viewKeys: Object.keys(A.scene().view),
      minScale: A.Render.TEXT_MIN_SCALE, barMinScale: A.Render.BAR_TEXT_MIN_SCALE,
      insetRatio: A.Render.BAR_INSET_RATIO, digitGap: A.Render.BAR_DIGIT_GAP,
      undo: A.History.undoStack.length
    };
  });
  await frames();
  const ids = fixture.ids;
  const abbrs = ['战', '法', '石', '未', '濒', '无', '小'];
  const names = ['战士甲', '法师', '石巨人', '未知', '濒死', '无血', '小数'];

  // 记录画布上的文字调用（位置是地图坐标，和渲染层同一坐标系）
  await ev(() => {
    window.__txtLog = { fill: [], stroke: [] };
    const proto = CanvasRenderingContext2D.prototype;
    const origFill = proto.fillText, origStroke = proto.strokeText;
    proto.fillText = function (text, x, y, maxWidth) {
      window.__txtLog.fill.push({ text: String(text), x: x, y: y, font: this.font, baseline: this.textBaseline, align: this.textAlign, alpha: this.globalAlpha });
      return origFill.apply(this, arguments);
    };
    proto.strokeText = function (text, x, y, maxWidth) {
      window.__txtLog.stroke.push({ text: String(text), x: x, y: y, font: this.font, baseline: this.textBaseline, align: this.textAlign, alpha: this.globalAlpha });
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
    return l && Object.assign({}, l, { r: r, s: s, max: t.data[bind.max] });
  }, id);
  const insideOf = (id, scale) => ev(([id, scale]) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), s = scale || R.cam.scale, r = A.tokenRadius(A.scene(), t);
    const i = R.insideLayout(A.scene(), t, r, s, 1 / s);
    return JSON.parse(JSON.stringify(i));
  }, [id, scale || 0]);
  const mapPixel = (mx, my) => ev(([mx, my]) => {
    const A = __tmw, R = A.Render, q = R.toScreen(mx, my), d = R.dpr;
    const p = R.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data;
    return [p[0], p[1], p[2]];
  }, [mx, my]);
  const textsOf = (log) => new Set(log.fill.map(e => e.text));
  const fontPx = (entry) => parseFloat((entry.font.match(/([\d.]+)px/) || [0, NaN])[1]);

  console.log('\n常量、默认值与已移除的「上方 / 下方」选项');
  check(fixture.minScale === 0.5 && fixture.barMinScale === 0.75,
    '名字显示线 50%、血条数字显示线 75%：' + fixture.minScale + ', ' + fixture.barMinScale);
  check(fixture.insetRatio === 0.16 && fixture.digitGap === 1.5,
    '血条左右 / 底部内缩为 R×0.16，数字字母基线距条上沿 1.5 px：' + fixture.insetRatio + ', ' + fixture.digitGap);
  check(fixture.viewKeys.indexOf('barNumberPos') < 0, '新场景的视图设置不再包含 barNumberPos：' + fixture.viewKeys.join(','));
  const removed = await ev(() => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.state.project));
    p.scenes[0].view.barNumberPos = 'below'; A.Schema.normalize(p);
    const legacyKept = 'barNumberPos' in p.scenes[0].view;
    p.scenes[0].view.barNumberPos = 'above'; A.Schema.normalize(p);
    const aboveKept = 'barNumberPos' in p.scenes[0].view;
    const ns = A.Schema.newScene('测试新场景');
    return {
      legacyKept: legacyKept, aboveKept: aboveKept, newSceneHas: 'barNumberPos' in ns.view,
      fnType: typeof A.actions.setBarNumberPos,
      radios: document.querySelectorAll('#left input[name="bar-number-pos"], #left input[data-bar-number-pos]').length,
      leftText: document.getElementById('left').innerText
    };
  });
  check(!removed.legacyKept && !removed.aboveKept && !removed.newSceneHas && removed.fnType === 'undefined',
    '旧工程的 barNumberPos 归一化时删除；Actions.setBarNumberPos 已移除');
  check(removed.radios === 0 && !removed.leftText.includes('血条数字：'), '左侧“显示”区不再提供已无意义的“血条数字：上方 / 下方”单选');

  console.log('\n数字格式与贴条位置（100%）');
  const log100 = await drawAt(1, 0, 0);
  const fill100 = textsOf(log100);
  const hurtL = await layoutOf(ids.hurt);
  const fullL = await layoutOf(ids.full);
  const downL = await layoutOf(ids.downed);
  const entryHurt = log100.fill.find(e => e.text === '17/44');
  check(hurtL && hurtL.showText && hurtL.text === '17/44', '数字仍为当前 / 最大值、不带字母前缀：' + (hurtL && hurtL.text));
  check(entryHurt && near(entryHurt.x, hurtL.bx + hurtL.bw / 2) && near(entryHurt.y, hurtL.textY) && entryHurt.baseline === 'alphabetic' && entryHurt.align === 'center',
    '数字水平居中于条、以字母基线画在条的正上方：' + (entryHurt && entryHurt.baseline));
  check(hurtL.textBaseline === 'alphabetic' && near(hurtL.textYpx, hurtL.topY - fixture.digitGap) && near(hurtL.textY, hurtL.by - fixture.digitGap / hurtL.s),
    '数字基线在条上沿上方 1.5 px（textYpx = topY − gap）');
  const gapInfo = await ev(({ id, font }) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), s = R.cam.scale, r = A.tokenRadius(A.scene(), t);
    const bind = A.project().visualBindings.find(b => b.type === 'bar');
    const l = R.barLayout(A.scene(), t, bind, { r: r, s: s, px: 1 / s });
    const ctx = R.ctx; ctx.save(); ctx.font = font; ctx.textBaseline = 'alphabetic';
    const descent = ctx.measureText(l.text).actualBoundingBoxDescent; ctx.restore();
    return { gap: (l.by - (l.textY + descent)) * s, descent: descent * s };
  }, { id: ids.hurt, font: entryHurt.font });
  check(gapInfo.gap >= 0 && gapInfo.gap <= 0.8, '100% 时数字墨迹下沿到条上沿的实际空隙约 0.5 px（0–0.8）：' + gapInfo.gap.toFixed(3) + ' px');
  check(['60/60', '1200/2400', '–/30', '-3/12', '3.3/10', '17/44'].every(t => fill100.has(t))
    && !log100.fill.some(e => /MHP|HP|Mp|max/i.test(e.text) && /\d/.test(e.text) && !e.text.includes('/')),
    '完整、大数、当前值留空（–/30）、负数、小数（3.3/10）都按实际值显示，没有 HP / MHP 前缀');
  check(!(await layoutOf(ids.noHp)), '没有有效最大生命值的棋子不画血条，也不画数字');
  const barPix = await mapPixel(fullL.bx + fullL.bw * 0.5, fullL.by + fullL.bh / 2);
  check(barPix[1] > 150 && barPix[0] < 100, '满血棋子的血条本体为绿色、未被数字遮挡：' + barPix.join(','));
  const longEntry = log100.fill.find(e => e.text === '1200/2400');
  check(longEntry && fontPx(longEntry) <= hurtL.fsScreen && fontPx(longEntry) >= 7, '大数 1200/2400 完整显示，字号不超过基准且不小于 7 px：' + (longEntry && fontPx(longEntry)) + 'px');
  check(downL.text === '-3/12' && downL.showText && downL.trackY > downL.by + downL.bh && near((downL.trackY - (downL.by + downL.bh)) * downL.s, 1.5, 1e-6),
    '濒死棋子数字仍为 -3/12，紫色死阈条画在血条正下方（间距 1.5 px）');
  const downThh = Math.max(downL.bh * 0.6, 3 / downL.s);
  const downPix = await mapPixel(downL.bx + downL.bw * 0.2, downL.trackY + downThh / 2);
  check(downPix[0] > 110 && downPix[2] > 130 && downPix[1] < downPix[2], '死阈条按比例填到一半（紫色），条宽与血条相同：' + downPix.join(','));
  const downInside = await insideOf(ids.downed);
  check(downInside.bar.bottomY < downInside.bar.topY + downInside.bar.bhScreen + 1e-9 && downInside.bar.bottomY < 32 * (1 - fixture.insetRatio) - 1,
    '濒死时血条整体向上让位，死阈条仍位于棋子格内下部');

  console.log('\n血条比格子窄、距格子底部和左右都有内缩（三种外形同宽）');
  check(near(hurtL.bwScreen, 53.76) && near(hurtL.bwScreen, 64 * (1 - fixture.insetRatio)) && near(hurtL.inset, 5.12),
    '100% 的 1×1 条宽 53.76 px < 格子 64 px，内缩 5.12 px');
  const geom = await ev((id) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), s = 1, r = A.tokenRadius(A.scene(), t);
    const l = R.barLayout(A.scene(), t, A.project().visualBindings.find(b => b.type === 'bar'), { r: r, s: s, px: 1 / s });
    return {
      left: (l.bx - (t.base.x - r)) * s, right: ((t.base.x + r) - (l.bx + l.bw)) * s,
      bottom: ((t.base.y + r) - (l.by + l.bh)) * s, topFromCenter: l.topY, bottomFromCenter: l.bottomY,
      bw: l.bwScreen, bh: l.bhScreen
    };
  }, ids.hurt);
  check(near(geom.left, 5.12, 1e-6) && near(geom.right, 5.12, 1e-6) && near(geom.bottom, 5.12, 1e-6)
    && geom.left > 0 && geom.right > 0 && geom.bottom > 0,
    '条距格子左 / 右 / 底部均为 5.12 px（>' + 0 + '）：' + [geom.left, geom.right, geom.bottom].map(v => v.toFixed(2)).join(' / '));
  check(geom.topFromCenter > 0 && geom.bottomFromCenter < 32 && near(geom.topFromCenter, geom.bottomFromCenter - geom.bh),
    '条整体位于棋子下半部内侧：topY ' + geom.topFromCenter.toFixed(2) + ' → bottomY ' + geom.bottomFromCenter.toFixed(2));
  check(2 * geom.left > 8, '相邻两格的条之间因此留下 ' + (2 * geom.left).toFixed(2) + ' px 的空隙，不会在格线处首尾相接');
  const shapeWidths = await ev((id) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), r = A.tokenRadius(A.scene(), t), orig = t.base.shape, out = {};
    for (const sh of ['circle', 'square', 'cut']) { t.base.shape = sh; const i = R.insideLayout(A.scene(), t, r, 1, 1); out[sh] = i.bar ? i.bar.bwScreen : null; }
    t.base.shape = orig;
    return out;
  }, ids.hurt);
  check(shapeWidths.circle === shapeWidths.square && shapeWidths.square === shapeWidths.cut && near(shapeWidths.circle, 53.76),
    '圆形 / 方形 / 切角在 100% 的条宽完全相同：' + JSON.stringify(shapeWidths));
  const bigWidths = await ev((id) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), orig = t.base.sizeCells, out = {};
    for (const sz of [1, 2, 3]) { t.base.sizeCells = sz; const r = A.tokenRadius(A.scene(), t); const i = R.insideLayout(A.scene(), t, r, 1, 1); out[sz] = i.bar ? i.bar.bwScreen : null; }
    t.base.sizeCells = orig;
    return out;
  }, ids.hurt);
  check(near(bigWidths[1], 53.76) && near(bigWidths[2], 107.52) && near(bigWidths[3], 161.28),
    '1 / 2 / 3 格棋子的条宽随尺寸增加，始终为格子宽 × 0.84：' + JSON.stringify(bigWidths));

  console.log('\n名字在棋子内上缘、缩写在中间空档（100%）');
  const inFull = await insideOf(ids.full);
  check(inFull.name && inFull.name.text === '战士甲' && inFull.name.cy < 0 && inFull.name.cy - inFull.name.fs / 2 > -32 && inFull.name.cy + inFull.name.fs / 2 < 0,
    '名字「战士甲」12.8 px 位于棋子上半部内侧（不是棋子外的标签）：cy=' + inFull.name.cy.toFixed(2));
  const nameEntry = log100.fill.find(e => e.text === '战士甲');
  check(nameEntry && nameEntry.baseline === 'middle' && near(nameEntry.x, 160) && near(nameEntry.y, 200 + inFull.name.cy),
    '名字以棋子中心水平居中绘制在布局算出的内侧位置');
  const nameStroke = log100.stroke.find(e => e.text === '战士甲');
  check(nameStroke && nameStroke.baseline === 'middle', '内侧名字有深色描边（仍走 strokeText + fillText）');
  check(inFull.bar.topY > 0 && inFull.bar.bottomY < 32, '血条位于棋子下半部：topY ' + inFull.bar.topY.toFixed(2) + '，bottomY ' + inFull.bar.bottomY.toFixed(2));
  check(inFull.abbr && inFull.abbr.fs > 0 && !inFull.abbr.fallback && inFull.abbr.fs < inFull.abbr.origFs && near(inFull.abbr.fs, 25.53, 0.02),
    '100% 的 1×1 缩写自适应空档：' + inFull.abbr.fs.toFixed(2) + ' px（原 ' + inFull.abbr.origFs.toFixed(2) + '）');
  const abbrEntry = log100.fill.find(e => e.text === '战');
  check(abbrEntry && abbrEntry.baseline === 'middle' && near(abbrEntry.y, 200 + inFull.abbr.cy) && near(fontPx(abbrEntry), inFull.abbr.fs, 0.05),
    '缩写实际画在名字与数字 / 血条之间的空档里，位置与字号来自布局');
  check(inFull.abbr.cy - inFull.abbr.fs / 2 >= -32 + inFull.pad && inFull.abbr.cy + inFull.abbr.fs / 2 <= inFull.bar.digitTopY + 1e-6,
    '缩写上下沿不越过顶部内边距和数字墨迹上沿');
  check(abbrs.every(t => fill100.has(t)) && names.every(t => fill100.has(t)), '7 枚纯色棋子的缩写与名字都在画布上绘制');

  console.log('\n名字 50%、数字 75% 两档阈值；缩写任何比例都显示');
  const scales = [0.05, 0.1, 0.2, 0.2999, 0.3, 0.4, 0.4999, 0.5, 0.6, 0.7499, 0.75, 1, 1.25, 1.5, 2];
  const logs = {};
  for (const s of scales) logs[s] = await drawAt(s, 0, 0);
  const missingAt = {};
  for (const s of scales) {
    const set = textsOf(logs[s]);
    const miss = abbrs.filter(t => !set.has(t));
    if (miss.length) missingAt[s] = miss;
  }
  check(Object.keys(missingAt).length === 0, '从 5% 到 200% 的所有 15 个比例，7 个缩写全部在画布文字调用中：' + (Object.keys(missingAt).length ? JSON.stringify(missingAt) : '无缺失'));
  const tinyAbbr = logs[0.05].fill.filter(e => abbrs.indexOf(e.text) >= 0);
  check(tinyAbbr.length === 7 && tinyAbbr.every(e => fontPx(e) > 0 && isFinite(fontPx(e))), '5% 时缩写仍有正的有限字号（极小缩放的兜底：按 R 比例居中）');
  const in05 = await insideOf(ids.full, 0.05), in02 = await insideOf(ids.full, 0.2);
  check(in05.abbr && in05.abbr.fallback && in05.abbr.fs > 0, '5% 的 1×1 使用兜底布局：' + in05.abbr.fs.toFixed(2) + ' px');
  check(in02.abbr && !in02.abbr.fallback && in02.abbr.fs > 0 && in02.abbr.fs <= in02.abbr.origFs, '20% 的 1×1 仍按剩余空档缩入：' + in02.abbr.fs.toFixed(2) + ' px');
  const set4999 = textsOf(logs[0.4999]);
  check(names.every(t => !set4999.has(t)) && logs[0.4999].stroke.length === 0 && abbrs.every(t => set4999.has(t)),
    '49.99%：名字全部隐藏、没有名字 / 数字描边，但 7 个缩写仍全部显示');
  const set50 = textsOf(logs[0.5]);
  check(set50.has('战士甲') && set50.has('法师') && logs[0.5].stroke.some(e => e.text === '战士甲') && abbrs.every(t => set50.has(t)),
    '50%：名字重新出现（战士甲、法师等有描边），缩写仍全部显示');
  check(![...set50].some(t => t.includes('/')) && logs[0.5].stroke.every(e => !e.text.includes('/')), '50%：血条数字仍隐藏（名字与缩写已显示）');
  const set60 = textsOf(logs[0.6]);
  check(set60.has('战士甲') && abbrs.every(t => set60.has(t)) && ![...set60].some(t => t.includes('/')), '60%：有名字和缩写，仍没有数字');
  const set7499 = textsOf(logs[0.7499]);
  const lay7499bar = await insideOf(ids.hurt, 0.7499);
  check(!lay7499bar.bar.showText && ![...set7499].some(t => t.includes('/')) && set7499.has('战士甲'), '74.99%：名字与缩写已显示，数字仍未出现');
  const set75 = textsOf(logs[0.75]);
  check(logs[0.75].fill.some(e => e.text === '17/44') && logs[0.75].fill.some(e => e.text === '60/60') && abbrs.every(t => set75.has(t)) && names.every(t => set75.has(t)),
    '75%：血条数字重新出现（17/44、60/60…），名字与缩写仍全部显示');
  const lay7499 = await insideOf(ids.hurt, 0.7499), lay75 = await insideOf(ids.hurt, 0.75);
  check(lay7499.bar.showText === false && lay75.bar.showText === true && lay7499.abbr.fs > lay75.abbr.fs && lay75.abbr.fs > 0,
    '75% 数字出现后，缩写为它让位而缩小：' + lay7499.abbr.fs.toFixed(2) + ' → ' + lay75.abbr.fs.toFixed(2) + ' px');
  await drawAt(0.2, 0, 0);
  const inLowBar = await insideOf(ids.full, 0.2);
  const lowPix = await mapPixel(inLowBar.bar.bx + inLowBar.bar.bw * 0.5, inLowBar.bar.by + inLowBar.bar.bh * 0.5);
  check(lowPix[1] > 130 && lowPix[0] < 110, '20% 时文字只剩缩写，血条本身仍正常显示（绿色）：' + lowPix.join(','));

  console.log('\n整场截图中的文字与阈值');
  const captureAt = (scale) => ev(async (scale) => {
    const A = __tmw, R = A.Render;
    R.cam.scale = scale; R.cam.tx = 0; R.cam.ty = 0;
    window.__txtLog.fill.length = 0; window.__txtLog.stroke.length = 0;
    const plan = R.capturePlan();
    await R.renderCapture(plan);
    return { fill: window.__txtLog.fill.map(e => e.text), stroke: window.__txtLog.stroke.map(e => e.text), out: [plan.outW, plan.outH] };
  }, scale);
  const capLow = await captureAt(0.2);
  check(capLow.fill.length === 7 && abbrs.every(t => capLow.fill.indexOf(t) >= 0) && capLow.stroke.length === 0,
    '20% 的整场截图：只画 7 个缩写，不画名字和数字（' + capLow.out.join('×') + '）');
  const cap45 = await captureAt(0.45);
  check(cap45.fill.length === 7 && abbrs.every(t => cap45.fill.indexOf(t) >= 0) && cap45.stroke.length === 0,
    '45% 的整场截图：同样只有缩写，名字与数字都隐藏');
  const cap50 = await captureAt(0.5);
  check(cap50.fill.indexOf('战士甲') >= 0 && abbrs.every(t => cap50.fill.indexOf(t) >= 0) && !cap50.fill.some(t => t.includes('/')) && cap50.stroke.indexOf('战士甲') >= 0,
    '50% 的整场截图包含名字与全部缩写，没有数字');
  const cap60 = await captureAt(0.6);
  check(cap60.fill.indexOf('战士甲') >= 0 && abbrs.every(t => cap60.fill.indexOf(t) >= 0) && !cap60.fill.some(t => t.includes('/')),
    '60% 的整场截图包含名字与全部缩写，仍没有数字');
  const cap75 = await captureAt(0.75);
  check(cap75.fill.indexOf('17/44') >= 0 && cap75.fill.indexOf('战士甲') >= 0 && abbrs.every(t => cap75.fill.indexOf(t) >= 0),
    '75% 的整场截图包含数字、名字与缩写：' + cap75.out.join('×'));

  console.log('\n名称标签 / 生命值显示开关');
  await ev(() => __tmw.actions.setView('labels', false));
  let toggleLog = await drawAt(1, 0, 0);
  let toggleSet = textsOf(toggleLog);
  check(!toggleSet.has('战士甲') && abbrs.every(t => toggleSet.has(t)) && toggleSet.has('17/44'),
    '关闭“名称标签”后顶部名字不画，但缩写依旧绘制、数字正常');
  await ev(() => __tmw.actions.setView('labels', true));
  await ev(() => __tmw.actions.setView('bars', false));
  toggleLog = await drawAt(1, 0, 0);
  toggleSet = textsOf(toggleLog);
  const noBarInside = await insideOf(ids.full);
  check(toggleSet.has('战士甲') && abbrs.every(t => toggleSet.has(t)) && !toggleSet.has('17/44') && !noBarInside.bar,
    '关闭“生命值条”后血条与数字一起不画，名字和缩写仍在');
  await ev(() => __tmw.actions.setView('bars', true));
  await frames();

  console.log('\n保存与刷新');
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(400);
  const reloaded = await ev(() => {
    const A = __tmw;
    return {
      keys: Object.keys(A.scene().view), tokens: A.scene().tokens.length,
      minScale: A.Render.TEXT_MIN_SCALE, barMinScale: A.Render.BAR_TEXT_MIN_SCALE,
      labels: A.scene().view.labels, bars: A.scene().view.bars
    };
  });
  check(reloaded.keys.indexOf('barNumberPos') < 0 && reloaded.tokens === 7 && reloaded.minScale === 0.5 && reloaded.barMinScale === 0.75 && reloaded.labels === true && reloaded.bars === true,
    '刷新后工程与 7 枚棋子恢复，视图设置不含 barNumberPos，两档阈值仍为 50% / 75%');

  console.log('\n棋子填充 / 边框透明度渲染');
  const opacityFx = await ev(() => {
    const A = __tmw, a = A.actions;
    const pure = a.addToken({ name: '透明纯色', x: 150, y: 336, color: '#ff0000', borderColor: '#00ff00', shape: 'square' });
    a.updateToken(pure.id, 'base', { abbr: '', fillOpacity: 0.5, borderOpacity: 0 }, '设置填充透明度');
    const edge = a.addToken({ name: '透明边框', x: 350, y: 336, color: '#ff0000', borderColor: '#00ff00', shape: 'square' });
    a.updateToken(edge.id, 'base', { abbr: '', fillOpacity: 0, borderOpacity: 0.5 }, '设置边框透明度');
    const text = a.addToken({ name: '透明文字', x: 550, y: 336, color: '#ff0000', borderColor: '#00ff00', shape: 'square' });
    a.updateToken(text.id, 'base', { abbr: '透', fillOpacity: 0, borderOpacity: 0 }, '设置透明文字');
    const c = document.createElement('canvas'); c.width = 2; c.height = 2;
    const g = c.getContext('2d'); g.fillStyle = '#0088ff'; g.fillRect(0, 0, 2, 2);
    const aid = 'as_render_opacity';
    const asset = { id: aid, name: '透明度渲染图', mime: 'image/png', w: 2, h: 2, dataUrl: c.toDataURL('image/png'), kind: 'token' };
    A.History.tx('导入透明度测试图').set(['assets', aid], asset).commit();
    const img = a.addToken({ name: '透明图片', x: 750, y: 336, assetId: aid, color: '#123456', borderColor: '#00ff00', shape: 'square' });
    a.updateToken(img.id, 'base', { fillOpacity: 0.5, borderOpacity: 0 }, '设置图片透明度');
    A.History.clear();
    A.select(null);
    A.changed();
    return { pure: pure.id, edge: edge.id, text: text.id, img: img.id, assetId: aid };
  });
  await page.waitForFunction((aid) => {
    const e = __tmw.Render.image(__tmw.project().assets[aid]);
    return e.ready || e.error;
  }, opacityFx.assetId);
  // 刷新会清空页面内的测试钩子；重新记录文字绘制时的 globalAlpha，确认文字不受填充透明度影响。
  await ev(() => {
    window.__txtLog = { fill: [], stroke: [] };
    const proto = CanvasRenderingContext2D.prototype;
    const origFill = proto.fillText, origStroke = proto.strokeText;
    proto.fillText = function (text, x, y, maxWidth) {
      window.__txtLog.fill.push({ text: String(text), alpha: this.globalAlpha });
      return origFill.apply(this, arguments);
    };
    proto.strokeText = function (text, x, y, maxWidth) {
      window.__txtLog.stroke.push({ text: String(text), alpha: this.globalAlpha });
      return origStroke.apply(this, arguments);
    };
  });
  const hexRgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const mixRgb = (fg, bg, alpha) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));
  const bgRgb = hexRgb(await ev(() => __tmw.scene().background));
  const opacityLog = await drawAt(1, 0, 0);
  const purePx = await mapPixel(150, 336);
  const expectedFill = mixRgb([255, 0, 0], bgRgb, 0.5);
  check(purePx.every((v, i) => Math.abs(v - expectedFill[i]) <= 2),
    '纯色棋子 50% 填充与下方背景按半透明混合：' + purePx.join(',') + '（应约为 ' + expectedFill.map(v => Math.round(v)).join(',') + '）');
  const edgeCenter = await mapPixel(350, 336);
  const edgePx = await mapPixel(382, 336);
  const expectedBorder = mixRgb([0, 255, 0], bgRgb, 0.5);
  check(edgeCenter.every((v, i) => v === bgRgb[i]), '填充透明度 0% 时棋子内部透出完整背景');
  check(edgePx.every((v, i) => Math.abs(v - expectedBorder[i]) <= 4),
    '边框透明度 50% 只让轮廓描边与背景半透明混合：' + edgePx.join(',') + '（应约为 ' + expectedBorder.map(v => Math.round(v)).join(',') + '）');
  const imgPx = await mapPixel(750, 336);
  const expectedImage = mixRgb([0, 136, 255], bgRgb, 0.5);
  check(imgPx.every((v, i) => Math.abs(v - expectedImage[i]) <= 2),
    '图片棋子的填充透明度同样控制图片本体：' + imgPx.join(',') + '（应约为 ' + expectedImage.map(v => Math.round(v)).join(',') + '）');
  const ink = opacityLog.fill.filter(e => e.text === '透');
  const nameLabel = opacityLog.fill.find(e => e.text === '透明纯色');
  check(ink.length === 1 && ink[0].alpha === 1 && nameLabel && nameLabel.alpha === 1,
    '填充 0% 时纯色棋子的缩写仍以不透明文字绘制，上缘名称标签也不受影响');
  const capturePx = await ev(async ([mx, my]) => {
    const A = __tmw, R = A.Render, plan = R.capturePlan(), out = await R.renderCapture(plan);
    const c = out.canvas.getContext('2d');
    const p = c.getImageData(Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr),
      Math.round((my - plan.bounds.y) * plan.scale * plan.dpr), 1, 1).data;
    return [p[0], p[1], p[2]];
  }, [150, 336]);
  check(capturePx.every((v, i) => Math.abs(v - purePx[i]) <= 1),
    '整场截图沿用同一填充透明度，半透明填充像素与编辑画布一致：' + capturePx.join(','));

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
