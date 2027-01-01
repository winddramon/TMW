// 形状增强一期的交互验收测试：形状任意旋转、纯线条、形状文字。
// 运行方式与 acceptance.js / selection.js 相同（Playwright 驱动 Chromium，读取构建好的 dist/）。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
const TMP = path.resolve(__dirname, 'tmp');
fs.mkdirSync(TMP, { recursive: true });
let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const near = (a, b, eps) => Math.abs(a - b) < (eps === undefined ? 0.01 : eps);
const isYellow = c => c[0] > 230 && c[1] > 170 && c[2] < 150;          // 选中色 #ffd166
const isDark = c => c[0] < 90 && c[1] < 90 && c[2] < 90;              // 自动文字色 #111418
const isRed = c => c[0] > 180 && c[1] < 110 && c[2] < 110;             // 线条 / 边框默认红 #e74c3c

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
  const mapToPage = (mx, my) => ev(([mx, my]) => {
    const r = document.getElementById('map-canvas').getBoundingClientRect();
    const s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const dragMap = async (x0, y0, x1, y1, opts) => {
    opts = opts || {};
    const steps = opts.steps || 10;
    const a = await mapToPage(x0, y0), b = await mapToPage(x1, y1);
    if (opts.key) await page.keyboard.down(opts.key);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
    if (opts.mid) await opts.mid();
    await page.mouse.up();
    if (opts.key) await page.keyboard.up(opts.key);
    await frames();
  };
  const clickMap = async (mx, my, opts) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y, opts); await frames(); };
  // 画布像素取样（地图坐标 → 设备像素）
  const px = (mx, my) => ev(([mx, my]) => {
    const R = __tmw.Render, s = R.toScreen(mx, my);
    const d = R.ctx.getImageData(Math.round(s.x * R.dpr), Math.round(s.y * R.dpr), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, [mx, my]);
  // 统计一个地图矩形内的像素数：mode = 'dark' | 'red' | 'white'
  const countPx = (x0, y0, x1, y1, mode) => ev(([x0, y0, x1, y1, mode]) => {
    const R = __tmw.Render, a = R.toScreen(x0, y0), b = R.toScreen(x1, y1);
    const w = Math.max(1, Math.round((b.x - a.x) * R.dpr)), hgt = Math.max(1, Math.round((b.y - a.y) * R.dpr));
    const d = R.ctx.getImageData(Math.round(a.x * R.dpr), Math.round(a.y * R.dpr), w, hgt).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const dark = d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90, red = d[i] > 180 && d[i + 1] < 110 && d[i + 2] < 110, white = d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245;
      if ((mode === 'dark' && dark) || (mode === 'red' && red) || (mode === 'white' && white)) n++;
    }
    return n;
  }, [x0, y0, x1, y1, mode]);
  const shape = id => ev(id => {
    const A = __tmw, s = A.scene(), sh = A.findShape(id);
    if (!sh) return null;
    const f = sh.kind === 'area' ? A.Shapes.frame(A.project(), s, sh) : null;
    return { id: sh.id, kind: sh.kind, name: sh.name, x: sh.x, y: sh.y, dx: sh.dx, dy: sh.dy, z: sh.z, rotation: sh.rotation, angle: sh.angle,
      total: A.Shapes.totalAngle(sh), free: A.Shapes.isFreeAngle(sh), snap: sh.snap, locked: sh.locked, style: sh.style, text: sh.text,
      cx: f ? f.cx : null, cy: f ? f.cy : null };
  }, id);
  const token = id => ev(id => { const t = __tmw.findToken(id); return t ? { x: t.base.x, y: t.base.y, locked: t.base.locked } : null; }, id);
  const hist = () => ev(() => ({ undo: __tmw.History.undoStack.map(e => e.label), redo: __tmw.History.redoStack.length }));
  const selected = () => ev(() => __tmw.state.selected.map(r => r.type + ':' + r.id));
  const toasts = () => ev(() => Array.from(document.querySelectorAll('#toast-root .toast')).map(t => t.innerText));
  const hit = (mx, my) => ev(([mx, my]) => { const h = __tmw.hitTest(mx, my); return h ? h.type + ':' + h.id : null; }, [mx, my]);
  const select = ids => ev(ids => { __tmw.setSelection(ids.map(x => ({ type: x[0], id: x[1] })), { source: 'canvas' }); }, ids);
  const clearHist = () => ev(() => { __tmw.History.clear(); __tmw.changed(); });
  const view = () => ev(() => { const A = __tmw; A.Render.resetZoom(); A.Render.centerOn(800, 608); });
  // 旋转把手的位置（地图坐标）与它相对中心的角度（自正上方顺时针）
  const handleOf = id => ev(id => {
    const A = __tmw, s = A.scene(), sh = A.findShape(id);
    const f = A.Shapes.frame(A.project(), s, sh), h = A.Render.rotateHandleAt(f);
    return { x: h.x, y: h.y, cx: f.cx, cy: f.cy, r: Math.hypot(h.x - f.cx, h.y - f.cy), a0: Math.atan2(h.x - f.cx, -(h.y - f.cy)) * 180 / Math.PI };
  }, id);
  // 把把手拖到绝对角度 targetDeg（自正上方顺时针）
  const dragHandle = async (id, targetDeg, opts) => {
    const h = await handleOf(id), t = targetDeg * Math.PI / 180;
    await dragMap(h.x, h.y, h.cx + h.r * Math.sin(t), h.cy - h.r * Math.cos(t), opts);
  };
  // 数字框在提交（Enter 或失焦）时才生效
  const commit = async (sel, value) => { await page.fill(sel, String(value)); await page.locator(sel).press('Enter'); await frames(); };
  const setAngle = deg => commit('#shape-angle', deg);

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  const fixture = await ev(() => {
    const A = __tmw, a = A.actions, s = A.scene();
    a.updateGrid({ visible: false });   // 像素取样不受网格线干扰
    a.addShape('tpl_builtin_square', { size: 2 }, 640, 512, 0);
    const sq = s.shapes[0];
    a.updateShape(sq.id, { style: { fill: '#ffffff', fillOpacity: 1, borderColor: '#e74c3c', borderWidth: 2 } }, '设置样式');
    a.addShape('tpl_builtin_circle', { radius: 1 }, 832, 512, 0);
    const ci = s.shapes[1];
    a.addTerrain({ name: '墙', x: 448, y: 448, cols: 1, rows: 1, texture: null, fill: '#8b9199' });
    const te = s.shapes[2];
    a.addToken({ name: '甲', x: 608, y: 608, color: '#28a0b0' });   // 放在格子中心
    const tk = s.tokens[0];
    A.History.clear();
    A.select(null, null, { source: 'canvas' });
    A.changed();
    A.Render.resetZoom(); A.Render.centerOn(800, 608);
    return { sq: sq.id, ci: ci.id, te: te.id, tk: tk.id, scene: s.id };
  });
  await frames();
  const F = fixture;

  // ===============================================================
  console.log('\n顶栏与默认状态');
  const tools = await ev(() => Array.from(document.querySelectorAll('#tool-buttons .tool-btn')).map(b => b.innerText.trim()).join('|'));
  check(tools === '选择|移动|形状|地形|线条|迷雾|指示|命中|伤害', '顶栏工具依次为选择、移动、形状、地形、线条、迷雾、指示、命中、伤害');
  let sq = await shape(F.sq);
  check(sq.kind === 'area' && sq.rotation === 0 && sq.angle === 0 && sq.total === 0 && sq.snap === 'vertex' && sq.text && sq.text.value === '' && sq.text.size === 0 && sq.text.color === 'auto',
    '新形状默认轴对齐（rotation 0、angle 0）、吸附“网格交点”、文字为空 / 自动字号 / 自动颜色');

  // ===============================================================
  console.log('\n形状任意旋转：把手、吸附联动与历史');
  await select([['shape', F.sq]]);
  await frames();
  let h = await handleOf(F.sq);
  check(near(h.x, 704) && near(h.y, 489) && near(h.a0, 0), '单选形状时旋转把手位于虚线框上方中点（704, 489）');
  check(isYellow(await px(h.x, h.y)), '把手画成黄色圆点（选中框上方）');
  await dragHandle(F.sq, 30);
  sq = await shape(F.sq);
  let hs = await hist();
  check(sq.total === 30 && sq.rotation === 0 && sq.angle === 30 && sq.free, '拖动把手到 30°：总角度 30°，直角部分仍在 rotation 0、余角 30 存在 angle');
  check(near(sq.x, 640) && near(sq.y, 512) && near(sq.cx, 704) && near(sq.cy, 576), '旋转时外接框中心不动（x / y 不变）');
  check(sq.snap === 'off' && (await ev(id => __tmw.state.ui.snapMemo[id], F.sq)) === 'vertex', '松手那一刻吸附自动改成“不吸附”，并记住原值“网格交点”（仅本次会话）');
  check(hs.undo.join('|') === '旋转形状' && hs.redo === 0, '拖动把手松手只记一条“旋转形状”历史');
  h = await handleOf(F.sq);
  check(near(h.a0, 30) && isYellow(await px(h.x, h.y)), '把手跟着形状一起转到 30° 方向');
  const snapUi = await ev(() => {
    const sel = document.getElementById('shape-snap');
    return { value: sel.value, disabled: [sel.options[1].disabled, sel.options[2].disabled], hint: sel.closest('.section').innerText };
  });
  check(snapUi.value === 'off' && snapUi.disabled[0] && snapUi.disabled[1] && snapUi.hint.includes('任意旋转') && snapUi.hint.includes('吸附不可用'),
    '非轴对齐时吸附下拉框停在“不吸附”，“网格交点 / 格子中心”灰显禁用，旁边小字说明原因');

  await page.keyboard.press('Control+z');
  await frames();
  sq = await shape(F.sq);
  check(sq.total === 0 && sq.angle === 0 && sq.snap === 'vertex' && near(sq.x, 640) && near(sq.y, 512), '撤销：角度与吸附一起恢复（0°、网格交点）');
  await page.keyboard.press('Control+y');
  await frames();
  sq = await shape(F.sq);
  check(sq.total === 30 && sq.snap === 'off', '重做：角度与吸附一起回到 30°、不吸附');

  // 点击判定与框选
  check((await hit(724.7, 653.3)) === 'shape:' + F.sq, '点击判定：原外接框之外、旋转后图形之内的点能点中形状（反向转回占格坐标再查格）');
  check((await hit(640, 512)) === null, '点击判定：原外接框左上角（旋转后已在图形之外）点不中');
  await clickMap(724.7, 653.3);
  check((await selected()).join() === 'shape:' + F.sq, '真实点击旋转后的图形可以选中形状');
  const b = await ev(id => __tmw.objectBounds({ type: 'shape', id }), F.sq);
  const half = 64 * (Math.cos(Math.PI / 6) + Math.sin(Math.PI / 6));
  check(near(b.minX, 704 - half) && near(b.maxX, 704 + half) && near(b.minY, 576 - half) && near(b.maxY, 576 + half),
    '旋转后的紧凑外接框按转过的占格角点计算：±' + half.toFixed(2) + ' 像素');
  await select([]);
  await dragMap(600, 470, 810, 685);
  check((await selected()).join() === 'shape:' + F.sq, '框选：矩形完整包住旋转后的紧凑外接框时选中');
  await dragMap(600, 470, 780, 680);
  check((await selected()).length === 0, '框选：矩形只包住原外接框、没包住旋转后的外接框时不选中');

  // Shift 步进与整直角磁吸
  await select([['shape', F.sq]]);
  await dragHandle(F.sq, 80, { key: 'Shift' });
  sq = await shape(F.sq);
  check(sq.total === 75, '按住 Shift 拖到 80°：按 15° 步进停在 75°');
  await dragHandle(F.sq, 2);
  sq = await shape(F.sq);
  check(sq.total === 0 && sq.rotation === 0 && sq.angle === 0 && sq.snap === 'vertex' && !(await ev(id => id in __tmw.state.ui.snapMemo, F.sq)),
    '拖到 2°（离整直角不足 3°）自动停在 0°，并自动恢复之前的吸附“网格交点”');
  await dragHandle(F.sq, 47);
  sq = await shape(F.sq);
  check(sq.total === 47 && sq.snap === 'off', '拖到 47°：1° 精度，不磁吸，吸附再次自动变成“不吸附”');
  await dragHandle(F.sq, 88);
  sq = await shape(F.sq);
  check(sq.total === 90 && sq.rotation === 1 && sq.angle === 0 && sq.snap === 'vertex', '拖到 88°：自动停在 90°（直角部分折回 rotation 1），吸附恢复');
  h = await handleOf(F.sq);
  check(near(h.a0, 90) && near(h.x, 704 + 87) && near(h.y, 576) && isYellow(await px(h.x, h.y)),
    '整 90° 后把手转到虚线框右侧（按总角度定位，不回到屏幕上方）');

  // 面板：角度框、取消任意旋转、旋转按钮
  await setAngle(45);
  sq = await shape(F.sq);
  check(sq.total === 45 && sq.rotation === 0 && sq.angle === 45 && sq.snap === 'off' && near(sq.cx, 704) && near(sq.cy, 576),
    '面板角度框填 45：总角度 45°（直角部分按总角度重新确定为 rotation 0、余角 45），中心不动，吸附自动变成“不吸附”');
  check(await ev(() => !document.getElementById('btn-clear-angle').disabled), '“取消任意旋转”按钮在任意旋转时可用');
  await page.click('#btn-clear-angle');
  await frames();
  sq = await shape(F.sq);
  check(sq.total === 90 && sq.rotation === 1 && sq.angle === 0 && sq.snap === 'vertex' && near(sq.cx, 704) && near(sq.cy, 576),
    '“取消任意旋转”：回到最近的整 90°（90°），中心不动，吸附恢复');
  check(await ev(() => document.getElementById('btn-clear-angle').disabled), '轴对齐时“取消任意旋转”按钮禁用');
  await setAngle(360);
  sq = await shape(F.sq);
  check(sq.total === 0 && sq.rotation === 0 && sq.angle === 0 && near(sq.cx, 704) && near(sq.cy, 576), '角度框填 360 等同 0°：直角部分回到 rotation 0，中心不动');
  await setAngle(45.5);
  sq = await shape(F.sq);
  check(sq.total === 0 && (await ev(() => document.getElementById('shape-angle').value)) === '0', '角度框填非整数被拒绝，形状不变、输入框回到当前角度');
  await setAngle(30);
  const before = await shape(F.sq);
  await page.locator('#right .section-actions button').filter({ hasText: /^旋转$/ }).click();
  await frames();
  sq = await shape(F.sq);
  check(sq.total === 120 && sq.rotation === 1 && sq.angle === 30 && near(sq.cx, before.cx) && near(sq.cy, before.cy) && near(sq.x, before.x) && near(sq.y, before.y) && sq.snap === 'off',
    '已任意旋转的形状按“旋转”：只加 90°（120°），中心不动，不重新对齐，吸附仍为“不吸附”');
  h = await handleOf(F.sq);
  check(near(h.a0, 120) && isYellow(await px(h.x, h.y)), '总角度 120° 时把手在 120° 方向（虚线框右上侧），与文字一样跟随总角度');
  await setAngle(90);
  await page.locator('#right .section-actions button').filter({ hasText: /^旋转$/ }).click();
  await frames();
  sq = await shape(F.sq);
  check(sq.total === 180 && sq.rotation === 2 && sq.angle === 0 && near(sq.x, 640) && near(sq.y, 512) && sq.snap === 'vertex',
    '未任意旋转的形状按“旋转”：转占格（180°）、中心不动、按吸附重新对齐左上角，行为与原来一致');

  // 锁定、多选、Esc、Ctrl
  await setAngle(45);
  await ev(id => { __tmw.actions.updateShape(id, { locked: true }, '锁定形状'); __tmw.select('shape', id, { source: 'canvas' }); }, F.sq);
  await frames();
  h = await handleOf(F.sq);
  check(!isYellow(await px(h.x, h.y)), '锁定时只显示灰色虚线，不显示把手');
  await clearHist();
  await dragMap(h.x, h.y, h.x + 40, h.y + 40);
  sq = await shape(F.sq);
  hs = await hist();
  check(sq.total === 45 && hs.undo.length === 0, '锁定只阻止把手拖动：拖把手没有反应，也不写历史');
  await select([['shape', F.sq]]);
  await setAngle(30);
  sq = await shape(F.sq);
  check(sq.total === 30, '锁定时面板的角度框仍然可用（30°）');
  await ev(id => __tmw.actions.updateShape(id, { locked: false }, '解除锁定'), F.sq);
  await select([['shape', F.sq], ['token', F.tk]]);
  await frames();
  h = await handleOf(F.sq);
  check(!isYellow(await px(h.x, h.y)), '多选时不显示旋转把手');
  await select([['shape', F.sq]]);
  await clearHist();
  h = await handleOf(F.sq);
  const t60 = (h.a0 + 60) * Math.PI / 180;
  await dragMap(h.x, h.y, h.cx + h.r * Math.sin(t60), h.cy - h.r * Math.cos(t60), {
    mid: async () => {
      await page.keyboard.press('Control+z');
      await frames();
      const mid = await shape(F.sq);
      check(mid.total === 90, '拖动把手中途按 Ctrl+Z 不会插进来撤销（把手拖动算进行中的操作）');
      await page.keyboard.press('Escape');
      await frames();
    }
  });
  sq = await shape(F.sq);
  hs = await hist();
  check(sq.total === 30 && hs.undo.length === 0 && hs.redo === 0, 'Esc 取消把手拖动：恢复原角度，不写历史');
  h = await handleOf(F.sq);
  await dragMap(h.x, h.y, h.x + 60, h.y + 20, { key: 'Control' });
  sq = await shape(F.sq);
  hs = await hist();
  check(sq.total === 30 && hs.undo.length === 0 && near(sq.x, 640) && near(sq.y, 512), '按住 Ctrl 在把手上拖动仍是“必定框选”：不旋转、不移动、不写历史');
  // 按在把手上但没有拖动：按普通点击处理（与必定框选一致）
  await select([['shape', F.sq]]);
  h = await handleOf(F.sq);
  await clickMap(h.x, h.y);
  check((await selected()).length === 0, '按在把手上但没有拖动：按普通点击处理（把手下面是空白时取消选择）');
  await select([['shape', F.sq]]);
  h = await handleOf(F.sq);
  await ev(([id, x, y]) => __tmw.actions.updateToken(id, 'base', { x: x, y: y }, '移到把手下'), [F.tk, h.x, h.y]);
  await clickMap(h.x, h.y);
  const underHandle = await selected();
  await ev(id => __tmw.actions.updateToken(id, 'base', { x: 608, y: 608 }, '移回原位'), F.tk);
  await select([['shape', F.sq]]);
  check(underHandle.join() === 'token:' + F.tk, '把手压在相邻对象上时，点把手等于点下面的对象');

  // ===============================================================
  console.log('\n整组移动与任意旋转');
  await select([['shape', F.sq], ['token', F.tk]]);
  await clearHist();
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  await dragMap(608, 608, 672, 608);
  let tk = await token(F.tk);
  sq = await shape(F.sq);
  hs = await hist();
  let ts = await toasts();
  check(tk.x === 608 && tk.y === 608 && near(sq.x, 640) && near(sq.y, 512) && hs.undo.length === 0, '多选里有任意旋转的形状时整组不接受移动：不移动、不写历史、选区不变');
  check(ts.length === 1 && ts[0].includes('选择组中包含有无法吸附的对象，整组不能移动'), '整组拒绝只提示一次：「选择组中包含有无法吸附的对象，整组不能移动」');
  check(await ev(() => document.getElementById('multi-selection-summary').innerText.includes('已选 2 个对象')), '多选面板仍显示选区');
  const multiHint = await ev(() => document.querySelector('#right .section .muted.small-text').innerText);
  check(multiHint.includes('锁定的对象') && multiHint.includes('任意旋转的形状'), '多选面板的小字说明补上“或任意旋转的形状”');
  await ev(id => __tmw.actions.updateToken(id, 'base', { locked: true }, '锁定棋子'), F.tk);
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  await dragMap(608, 608, 672, 608);
  ts = await toasts();
  check(ts.length === 1 && ts[0].includes('锁定的对象') && (await token(F.tk)).x === 608, '选区里同时有锁定对象和任意旋转形状：提示以锁定那条为准');
  await ev(id => __tmw.actions.updateToken(id, 'base', { locked: false }, '解除锁定'), F.tk);
  await select([['shape', F.sq]]);
  await clearHist();
  await dragMap(704, 576, 768, 576);
  sq = await shape(F.sq);
  hs = await hist();
  check(near(sq.x, 704) && near(sq.y, 512) && near(sq.cx, 768) && near(sq.cy, 576) && hs.undo.join('|') === '移动形状', '单独选中任意旋转的形状仍可自由拖动（不吸附，整格位移）');
  // 用户自己选“不吸附”的轴对齐对象照旧参与整组移动：把形状转回整直角，再手动把吸附改成“不吸附”
  await select([['shape', F.sq]]);
  await setAngle(0);
  await ev(id => __tmw.actions.updateShape(id, { snap: 'off' }, '手动不吸附'), F.sq);
  await select([['shape', F.sq], ['token', F.tk]]);
  await clearHist();
  await dragMap(608, 608, 672, 608);
  tk = await token(F.tk);
  sq = await shape(F.sq);
  hs = await hist();
  check(tk.x === 672 && near(sq.x, 768), '轴对齐且“不吸附”的形状照旧参与整组移动（整组按抓住的对象吸附一次）');
  await ev(() => __tmw.undo());
  await frames();

  // ===============================================================
  console.log('\n修改网格、副本、复制粘贴与复制场景');
  await select([['shape', F.sq]]);
  await setAngle(45);
  sq = await shape(F.sq);
  const cx0 = sq.cx, cy0 = sq.cy;
  await ev(() => __tmw.actions.updateGrid({ size: 128 }));
  sq = await shape(F.sq);
  let ci = await shape(F.ci);
  check(near(sq.cx, cx0) && near(sq.cy, cy0) && near(sq.x, cx0 - 128) && near(sq.y, cy0 - 128), '网格尺寸变化：任意旋转的形状保持中心不动，不参与左上角重新对齐');
  check(near(ci.x, 896) && near(ci.y, 512), '网格尺寸变化：轴对齐且开启吸附的形状照旧按左上角重新对齐');
  await ev(() => __tmw.actions.updateGrid({ offsetX: 10 }));
  sq = await shape(F.sq);
  check(near(sq.cx, cx0) && near(sq.cy, cy0), '网格偏移变化：任意旋转的形状留在原地');
  await ev(() => __tmw.actions.updateGrid({ size: 64, offsetX: 0 }));
  sq = await shape(F.sq);
  check(near(sq.cx, cx0) && near(sq.cy, cy0) && near(sq.x, cx0 - 64) && near(sq.y, cy0 - 64), '网格改回原样：任意旋转的形状中心仍不动');

  await ev(id => { const A = __tmw; A.actions.updateShape(id, { text: { value: '角', size: 12, color: '#00ff00' } }, '设置文字'); }, F.sq);
  const dup = await ev(id => { const A = __tmw, s = A.scene(); A.actions.duplicateShape(id); const c = s.shapes[s.shapes.length - 1]; return c.id; }, F.sq);
  let cp = await shape(dup);
  sq = await shape(F.sq);
  check(cp.angle === sq.angle && cp.rotation === sq.rotation && cp.snap === 'off' && cp.text.value === '角' && cp.text.size === 12 && cp.text.color === '#00ff00' && cp.name === '方形 副本1',
    '创建副本：新字段全部带上，已旋转形状的副本保持“不吸附”');
  await ev(id => __tmw.actions.deleteShape(id), dup);
  const pasted = await ev(id => {
    const A = __tmw, s = A.scene();
    A.select('shape', id, { source: 'canvas' });
    A.Clipboard.copySelection(); A.Clipboard.paste();
    return s.shapes[s.shapes.length - 1].id;
  }, F.sq);
  cp = await shape(pasted);
  check(cp.angle === sq.angle && cp.rotation === sq.rotation && cp.snap === 'off' && cp.text.value === '角' && cp.id !== sq.id, '复制粘贴：新字段全部带上，生成新 ID 的独立对象');
  await ev(id => __tmw.actions.deleteShape(id), pasted);
  const dupScene = await ev(id => {
    const A = __tmw;
    A.actions.duplicateScene(id);
    const copy = A.scene(), found = copy.shapes.find(x => x.angle === 45 && x.text && x.text.value === '角');
    const res = found ? { angle: found.angle, snap: found.snap, size: found.text.size } : null;
    A.switchScene(id);
    return res;
  }, F.scene);
  check(dupScene && dupScene.angle === 45 && dupScene.snap === 'off' && dupScene.size === 12, '复制场景：新字段全部带上');

  // 地形不参与
  await select([['shape', F.te]]);
  await frames();
  const terrainUi = await ev(() => ({ angle: !!document.getElementById('shape-angle'), text: !!document.getElementById('shape-text'), clear: !!document.getElementById('btn-clear-angle') }));
  check(!terrainUi.angle && !terrainUi.text && !terrainUi.clear, '地形不参与任意旋转，也不参与文字：面板没有角度框、取消任意旋转和文字区');
  await select([['shape', F.ci]]);
  await frames();
  h = await handleOf(F.ci);
  check(isYellow(await px(h.x, h.y)), '轴对齐的形状单选时同样显示把手（圆形）');

  // ===============================================================
  console.log('\n数据校验、归一化与导入导出');
  const v = await ev(() => {
    const A = __tmw, S = A.Schema, Sh = A.Shapes;
    const mk = mut => { const p = S.newProject('校验'), sh = S.newShape(Sh.getTemplate(p, 'tpl_builtin_square'), 0, 0); p.scenes[0].shapes.push(sh); if (mut) mut(sh); return S.validate(p).length; };
    const mkLine = mut => { const p = S.newProject('校验'), ln = S.newLine({ x: 0, y: 0, dx: 10, dy: 0 }); if (mut) mut(ln); p.scenes[0].shapes.push(ln); return S.validate(p).length; };
    return {
      ok: mk(), angleFrac: mk(sh => { sh.angle = 45.5; }), angleBig: mk(sh => { sh.angle = 360; }), angleNeg: mk(sh => { sh.angle = -1; }), angleOk: mk(sh => { sh.angle = 359; }),
      textLong: mk(sh => { sh.text = { value: '字'.repeat(201), size: 0, color: 'auto' }; }), textOk: mk(sh => { sh.text = { value: '字'.repeat(200), size: 12, color: '#ff0000' }; }),
      textSize: mk(sh => { sh.text = { value: 'x', size: 13, color: 'auto' }; }), textColor: mk(sh => { sh.text = { value: 'x', size: 0, color: 'red' }; }),
      lineOk: mkLine(), lineNoDx: mkLine(ln => { delete ln.dx; }), lineArrow: mkLine(ln => { ln.style.arrowEnd = 'yes'; }), lineTemplate: mkLine(ln => { ln.templateId = null; })
    };
  });
  check(v.ok === 0 && v.angleOk === 0 && v.textOk === 0 && v.lineOk === 0 && v.lineTemplate === 0, '合法的新字段（角度 0–359、200 字以内的文字、线条坐标与箭头）通过校验；线条不要求模板');
  check(v.angleFrac > 0 && v.angleBig > 0 && v.angleNeg > 0, '校验拒绝非法角度（小数、360、负数）');
  check(v.textLong > 0 && v.textSize > 0 && v.textColor > 0, '校验拒绝超长文字（201 字）、非法字号与非法文字颜色');
  check(v.lineNoDx > 0 && v.lineArrow > 0, '校验拒绝非法线条坐标与非法箭头样式');
  const n = await ev(() => {
    const A = __tmw, S = A.Schema, Sh = A.Shapes;
    const p = S.newProject('归一化'), s = p.scenes[0];
    const tri = S.newShape(Sh.getTemplate(p, 'tpl_builtin_rightTriangle'), 0, 0, { width: 5, height: 1 }); tri.angle = 90; s.shapes.push(tri);
    const free = S.newShape(Sh.getTemplate(p, 'tpl_builtin_square'), 128, 128); free.angle = 30; free.snap = 'center'; s.shapes.push(free);
    const old = S.newShape(Sh.getTemplate(p, 'tpl_builtin_square'), 256, 256); delete old.text; delete old.angle; s.shapes.push(old);
    const te = S.newTerrain({ x: 320, y: 320, cols: 1, rows: 1, cells: [0, 0], name: '墙' }); te.angle = 30; te.text = { value: 'x' }; s.shapes.push(te);
    const ln = S.newLine({ x: 0, y: 0, dx: 5, dy: 5 }); ln.style.width = 99; ln.style.arrowEnd = 1; ln.style.color = 'red'; s.shapes.push(ln);
    S.normalize(p);
    return { tri: { rotation: tri.rotation, angle: tri.angle, x: tri.x, y: tri.y }, free: { angle: free.angle, snap: free.snap },
      old: { angle: old.angle, text: old.text }, te: { angle: 'angle' in te, text: 'text' in te }, ln: { width: ln.style.width, arrowEnd: ln.style.arrowEnd, color: ln.style.color, kind: ln.kind } };
  });
  check(n.tri.rotation === 1 && n.tri.angle === 0 && near(n.tri.x, 64) && near(n.tri.y, -64), '归一化：整 90° 的任意角度折回 rotation，并调整 x / y 保持外接框中心不动');
  check(n.free.angle === 30 && n.free.snap === 'off', '归一化：任意旋转的形状吸附强制为“不吸附”');
  check(n.old.angle === 0 && n.old.text.value === '' && n.old.text.size === 0 && n.old.text.color === 'auto', '旧工程没有 angle / text 字段时按默认值补齐，数据版本仍为 2');
  check(!n.te.angle && !n.te.text, '归一化：地形的 angle / text 字段被移除');
  check(n.ln.kind === 'line' && n.ln.width === 12 && n.ln.arrowEnd === true && n.ln.color === '#e74c3c', '归一化：线条粗细收敛到 1–12、箭头转成布尔值、非法颜色回到默认红');

  const exported = await ev(() => { const A = __tmw; return { format: A.Schema.FORMAT, version: A.Schema.VERSION, exportedAt: new Date().toISOString(), project: A.Schema.serialize(A.project()) }; });
  check(exported.version === 2 && exported.project.version === 2, '导出文件的数据版本仍为 2，不需要迁移');
  const good = JSON.parse(JSON.stringify(exported));
  good.project.name = '形状增强导入';
  const gs = good.project.scenes[0].shapes.find(x => x.id === F.sq);
  gs.text = { value: '导入文字', size: 16, color: '#00ff00' };
  good.project.scenes[0].shapes.push({ id: 'sh_import_line', kind: 'line', templateId: null, name: '导入线条', x: 448, y: 512, dx: 64, dy: 0,
    style: { color: '#123456', width: 3, arrowStart: true, arrowEnd: true }, locked: false, snap: 'vertex', z: 99, rotation: 0, params: null, ext: {} });
  await page.setInputFiles('#file-project', { name: 'shape-enhance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(good)) });
  await page.waitForFunction(() => __tmw.project().name.indexOf('形状增强导入') === 0, null, { timeout: 8000 });
  await frames();
  const imported = await ev(ids => {
    const A = __tmw, s = A.scene(), sh = A.findShape(ids.sq), ln = s.shapes.find(x => x.id === 'sh_import_line');
    return { text: sh && sh.text, angle: sh && sh.angle, snap: sh && sh.snap, line: ln && { dx: ln.dx, dy: ln.dy, style: ln.style, snap: ln.snap } };
  }, F);
  check(imported.text.value === '导入文字' && imported.text.size === 16 && imported.text.color === '#00ff00' && imported.angle === 45 && imported.snap === 'off', '导入：形状的角度、吸附与文字按文件内容还原');
  check(imported.line && imported.line.dx === 64 && imported.line.dy === 0 && imported.line.style.width === 3 && imported.line.style.arrowStart && imported.line.style.arrowEnd, '导入：线条对象（没有模板）通过校验并还原');
  const bad = JSON.parse(JSON.stringify(exported));
  bad.project.scenes[0].shapes.find(x => x.id === F.sq).angle = 400;
  await page.setInputFiles('#file-project', { name: 'bad-angle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await page.locator('#modal-root .modal').waitFor({ state: 'visible' });
  const badModal = await ev(() => ({ text: document.querySelector('#modal-root .modal').innerText, name: __tmw.project().name }));
  check(badModal.text.includes('旋转角度不正确') && badModal.name.indexOf('形状增强导入') === 0, '导入非法角度的文件被拒绝并说明原因，当前工程不变');
  await page.keyboard.press('Escape');
  await ev(() => { const A = __tmw; A.select(null, null, { source: 'canvas' }); A.actions.deleteShape('sh_import_line'); A.History.clear(); });
  await view();
  await frames();

  // ===============================================================
  console.log('\n纯线条：创建、编辑、样式与选中');
  await page.click('#tool-buttons .tool-btn[data-tool="line"]');
  const lineOpt = await ev(() => ({ tool: __tmw.Tools.currentId, text: document.getElementById('tool-options').innerText, snap: document.getElementById('line-snap').value }));
  check(lineOpt.tool === 'line' && lineOpt.text.includes('当前预设：直线') && lineOpt.snap === 'vertex', '顶栏“线条”工具：选项条显示当前预设与吸附设置（默认“网格交点”）');
  await page.click('#left .shape-menu-btn[data-group="line"]');
  const lib = await ev(() => ({ title: document.querySelector('.shape-submenu-title').innerText, items: Array.from(document.querySelectorAll('.shape-submenu [data-line-preset]')).map(b => b.innerText.trim()) }));
  check(lib.title === '线条' && lib.items.join('|') === '直线|单向箭头|双向箭头', '形状库新增“线条”分组，含直线 / 单向箭头 / 双向箭头三个预设');
  await page.click('.shape-submenu [data-line-preset="end"]');
  const picked = await ev(() => ({ tool: __tmw.Tools.currentId, preset: __tmw.state.ui.linePreset, menu: document.querySelectorAll('.shape-submenu').length }));
  check(picked.tool === 'line' && picked.preset === 'end' && picked.menu === 0, '点“单向箭头”：进入线条工具并预设终点箭头，菜单收起');
  const n0 = await ev(() => __tmw.scene().shapes.filter(x => x.kind === 'line').length);
  await dragMap(448, 704, 577, 769);
  const l1 = await ev(() => { const A = __tmw, s = A.scene(), ls = s.shapes.filter(x => x.kind === 'line'); const l = ls[ls.length - 1]; return { id: l.id, x: l.x, y: l.y, dx: l.dx, dy: l.dy, style: l.style, snap: l.snap, kind: l.kind, templateId: l.templateId }; });
  check(l1.kind === 'line' && l1.templateId === null && near(l1.x, 448) && near(l1.y, 704) && near(l1.dx, 128) && near(l1.dy, 64),
    '按住拖动画线：起点 = 按下处、终点 = 松开处，两端按“网格交点”吸附；不占格、不引用模板');
  check(l1.style.color === '#e74c3c' && l1.style.width === 2 && l1.style.arrowStart === false && l1.style.arrowEnd === true && l1.snap === 'vertex', '新线条默认红色、2 像素；两端箭头按预设（单向箭头）');
  const afterDraw = await ev(() => ({ tool: __tmw.Tools.currentId, sel: __tmw.state.selected.length, label: __tmw.History.undoLabel(), panel: !!document.getElementById('line-length') }));
  check(afterDraw.tool === 'line' && afterDraw.sel === 1 && afterDraw.label === '绘制线条' && afterDraw.panel, '松手创建并选中，记一条“绘制线条”历史，工具保持激活可连续画');
  const ro = await ev(() => ({ len: document.getElementById('line-length').value, ang: document.getElementById('line-angle').value, ro: document.getElementById('line-length').readOnly && document.getElementById('line-angle').readOnly, text: !!document.getElementById('shape-text'), angle: !!document.getElementById('shape-angle') }));
  check(ro.len === '2.24' && ro.ang === '26.6' && ro.ro, '面板显示只读的长度（格）与角度（°）：2.24 格、26.6°');
  check(!ro.text && !ro.angle, '线条面板没有文字区和角度框');
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  await clickMap(600, 800);
  const noDrag = await ev(() => ({ n: __tmw.scene().shapes.filter(x => x.kind === 'line').length, toast: document.getElementById('toast-root').innerText }));
  check(noDrag.n === n0 + 1 && noDrag.toast.includes('没有拖动'), '没有拖动（不足 3 屏幕像素）不创建线条，只提示');
  await dragMap(600, 800, 700, 800, { mid: async () => { await page.keyboard.press('Escape'); await frames(); } });
  check((await ev(() => __tmw.scene().shapes.filter(x => x.kind === 'line').length)) === n0 + 1, '画线中途按 Esc 取消，不创建线条');
  await page.keyboard.press('Escape');
  check((await ev(() => __tmw.Tools.currentId)) === 'select', '再按 Esc 回到选择工具');

  // 样式
  await select([['shape', l1.id]]);
  await clearHist();
  await commit('#line-width', 4);
  await ev(() => { const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }; set(document.getElementById('line-arrow-start'), 'arrow'); set(document.getElementById('line-arrow-end'), 'none'); });
  await frames();
  let ln = await shape(l1.id);
  hs = await hist();
  check(ln.style.width === 4 && ln.style.arrowStart === true && ln.style.arrowEnd === false, '样式：线条粗细（1–12）与起点 / 终点箭头都可修改');
  check(hs.undo.join('|') === '修改线条粗细', '连续快速修改样式按现有合并规则合并成一条历史');
  await ev(() => __tmw.undo());
  await frames();
  ln = await shape(l1.id);
  check(ln.style.width === 2 && ln.style.arrowStart === false && ln.style.arrowEnd === true, '撤销一次：粗细与两端箭头一起恢复');
  await ev(() => __tmw.redo());
  await frames();
  await page.waitForTimeout(1700);   // 超过合并间隔：改颜色单独记一条
  await ev(() => { const el = document.querySelector('#right input[type="color"]'); el.value = '#0000ff'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await frames();
  ln = await shape(l1.id);
  check(ln.style.color === '#0000ff' && (await hist()).undo.length === 2, '线条颜色可修改；间隔超过 1.5 秒的修改单独记一条历史');
  await ev(() => __tmw.undo());
  await frames();
  ln = await shape(l1.id);
  check(ln.style.color === '#e74c3c' && ln.style.width === 4 && ln.style.arrowEnd === false, '撤销：只恢复颜色，粗细与箭头不变');

  // 端点手柄与线身
  await ev(id => __tmw.actions.updateShape(id, { style: { width: 2, arrowStart: false, arrowEnd: true, color: '#e74c3c' } }, '复位样式'), l1.id);
  await select([]);
  await frames();
  check(isRed(await px(512, 736)), '线条画在画布上（红色、2 像素）');
  await select([['shape', l1.id]]);
  const ends = await ev(id => { const s = __tmw.findShape(id); return { x: s.x, y: s.y, ex: s.x + s.dx, ey: s.y + s.dy }; }, l1.id);
  await dragMap(ends.ex, ends.ey, 640, 768);
  ln = await shape(l1.id);
  hs = await hist();
  check(near(ln.x, 448) && near(ln.y, 704) && near(ln.dx, 192) && near(ln.dy, 64) && hs.undo[hs.undo.length - 1] === '移动线条端点', '拖终点手柄：只移动该端点（按线条的吸附设置对齐），记一条“移动线条端点”历史');
  await dragMap(448, 704, 448, 640, { mid: async () => { await page.keyboard.press('Escape'); await frames(); } });
  ln = await shape(l1.id);
  check(near(ln.x, 448) && near(ln.y, 704) && near(ln.dx, 192) && near(ln.dy, 64), '拖起点手柄中途按 Esc：两个端点都回到原位');
  await dragMap(544, 736, 608, 736);
  ln = await shape(l1.id);
  hs = await hist();
  check(near(ln.x, 512) && near(ln.y, 704) && near(ln.dx, 192) && near(ln.dy, 64) && hs.undo[hs.undo.length - 1] === '移动线条', '拖线身整体移动：以起点为基准对齐，两个端点一起移动');
  await ev(id => __tmw.actions.updateShape(id, { locked: true }, '锁定线条'), l1.id);
  await clearHist();
  await dragMap(608, 736, 608, 800);
  await dragMap(704, 768, 704, 800);
  ln = await shape(l1.id);
  hs = await hist();
  check(near(ln.x, 512) && near(ln.y, 704) && near(ln.dx, 192) && near(ln.dy, 64) && hs.undo.length === 0, '锁定后线身和端点都不能拖');

  // 点击容差与框选
  await ev(id => __tmw.actions.updateShape(id, { locked: false }, '解除锁定'), l1.id);
  check((await hit(608 - 0.3162 * 5, 736 + 0.9487 * 5)) === 'shape:' + l1.id, '点击容差：离线段 5 屏幕像素（不超过 6）能点中');
  check((await hit(608 - 0.3162 * 8, 736 + 0.9487 * 8)) === null, '点击容差：离线段 8 屏幕像素点不中');
  await clearHist();
  await ev(id => __tmw.actions.updateShape(id, { style: { width: 12 } }, '加粗'), l1.id);
  check((await hit(608 - 0.3162 * 6.5, 736 + 0.9487 * 6.5)) === null, '线宽 12 时容差是“线宽的一半”（6 像素），6.5 像素点不中');
  await ev(() => __tmw.undo());
  await select([]);
  await dragMap(480, 680, 736, 800);
  check((await selected()).join() === 'shape:' + l1.id, '框选：矩形完整包住两个端点时选中线条（归入“形状”类型）');
  await dragMap(480, 680, 690, 800);
  check((await selected()).length === 0, '框选：矩形没有包住终点时不选中');

  // 端点手柄、箭头与截图
  await select([['shape', l1.id]]);
  await frames();
  check((await px(704, 768))[0] > 245 && (await px(704, 768))[1] > 245, '单选未锁定的线条时显示端点手柄（白色圆点）');
  await ev(() => { __tmw.Render.draw({ clean: true }); });
  const clean = await px(704 - 0.9487 * 2, 768 - 0.3162 * 2), cleanMid = await px(608, 736);
  check(isRed(clean) && isRed(cleanMid), '整场截图（clean）包含线条本身，不包含端点手柄和选中框');
  await ev(() => __tmw.Render.requestDraw());
  await select([]);
  await ev(() => __tmw.actions.setView('shapes', false));
  await frames();
  const hidden = await px(608, 736);
  check(hidden[0] < 60 && hidden[1] < 60 && (await hit(608, 736)) === null, '“形状”图层开关同样控制线条：关闭后不显示也不可点中');
  await ev(() => __tmw.actions.setView('shapes', true));
  await select([]);
  await frames();
  check(isRed(await px(704 - 0.9487 * 2, 768 - 0.3162 * 2)), '箭头顶点正好落在端点上（端点内侧 2 像素已是线条颜色）');
  check(!(await px(704 + 0.9487 * 5, 768 + 0.3162 * 5)).some(v => v > 100), '箭头不超出端点（端点外侧 5 像素没有线条）');
  const root = await ev(() => __tmw.Render.arrowSize(2, 1));
  check(root.len === 12 && near(root.half, 4.8) && (await px(704 - 0.9487 * 11, 768 - 0.3162 * 11))[0] > 150, '线身截到箭头根部（根部在端点内侧 12 像素处，线身与箭头同色相连），箭头大小跟随线宽');
  await ev(() => { __tmw.actions.addLine({ x: 448, y: 832, dx: 0, dy: 0, snap: 'vertex', arrowStart: true, arrowEnd: true }); __tmw.select(null, null, { source: 'canvas' }); });
  await frames();
  check(isRed(await px(448, 832)) && !(await px(448 + 10, 832)).some(v => v > 100) && !(await px(448, 832 - 10)).some(v => v > 100), '两端点重合时只画一个圆点，不画箭头');

  // 复制粘贴、副本、网格与整组移动
  const lineFields = await ev(id => {
    const A = __tmw, s = A.scene(), src = A.findShape(id);
    A.select('shape', id, { source: 'canvas' });
    A.Clipboard.copySelection();
    const problem = A.Clipboard.validate(A.Clipboard.data);
    A.Clipboard.paste();
    const pastedId = s.shapes[s.shapes.length - 1].id, pasted = A.findShape(pastedId);
    const r1 = { problem, dx: pasted.dx, dy: pasted.dy, style: pasted.style, snap: pasted.snap, kind: pasted.kind };
    A.actions.deleteShape(pastedId);
    A.actions.duplicateShape(id);
    const dup = s.shapes[s.shapes.length - 1];
    const r2 = { dx: dup.dx, dy: dup.dy, style: dup.style, name: dup.name };
    A.actions.deleteShape(dup.id);
    A.select(null, null, { source: 'canvas' });
    return { r1, r2, src: { dx: src.dx, dy: src.dy } };
  }, l1.id);
  check(lineFields.r1.problem === '' && lineFields.r1.kind === 'line' && lineFields.r1.dx === lineFields.src.dx && lineFields.r1.dy === lineFields.src.dy && lineFields.r1.style.width === 2 && lineFields.r1.style.arrowEnd === true,
    '复制粘贴：没有模板的线条通过剪贴板校验，新字段全部带上');
  check(lineFields.r2.dx === lineFields.src.dx && lineFields.r2.dy === lineFields.src.dy && lineFields.r2.style.arrowEnd === true && lineFields.r2.name === '线条 副本1', '创建副本：线条两端与样式全部带上，名称按副本编号');
  await ev(() => __tmw.actions.updateGrid({ size: 128 }));
  ln = await shape(l1.id);
  const expect = await ev(() => { const g = __tmw.scene().grid; return { a: __tmw.Grid.snapPoint(g, 512, 704, 'vertex'), b: __tmw.Grid.snapPoint(g, 704, 768, 'vertex') }; });
  check(near(ln.x, expect.a.x) && near(ln.y, expect.a.y) && near(ln.x + ln.dx, expect.b.x) && near(ln.y + ln.dy, expect.b.y), '修改网格：线条的两个端点各自按新网格重新对齐');
  await ev(() => __tmw.actions.updateGrid({ size: 64 }));
  const g0 = await ev(ids => { const A = __tmw, t = A.findToken(ids.tk), l = A.findShape(ids.l1); return { tx: t.base.x, ty: t.base.y, lx: l.x, ly: l.y, dx: l.dx, dy: l.dy }; }, { tk: F.tk, l1: l1.id });
  await select([['shape', l1.id], ['token', F.tk]]);
  await clearHist();
  await dragMap(g0.tx, g0.ty, g0.tx + 64, g0.ty);
  ln = await shape(l1.id);
  tk = await token(F.tk);
  hs = await hist();
  check(near(tk.x, g0.tx + 64) && near(ln.x, g0.lx + 64) && near(ln.y, g0.ly) && near(ln.dx, g0.dx) && near(ln.dy, g0.dy) && hs.undo.join('|') === '移动所选对象',
    '线条与棋子整组移动：两个端点一起移动，整组只记一条历史');
  await ev(() => __tmw.undo());
  await select([]);

  // ===============================================================
  console.log('\n形状文字：输入、排版、字号与颜色');
  const C = await ev(() => {
    const A = __tmw, a = A.actions, s = A.scene();
    a.addShape('tpl_builtin_square', { size: 2 }, 832, 704, 0);
    const c = s.shapes[s.shapes.length - 1];
    a.updateShape(c.id, { style: { fill: '#ffffff', fillOpacity: 1, borderColor: '#e74c3c', borderWidth: 2 } }, '设置样式');
    A.History.clear();
    A.select('shape', c.id, { source: 'canvas' });
    return c.id;
  });
  await frames();
  const textUi = await ev(() => {
    const ta = document.getElementById('shape-text'), sel = document.getElementById('shape-text-size');
    return { tag: ta.tagName, max: ta.getAttribute('maxlength'), sizes: Array.from(sel.options).map(o => o.value).join(','), auto: document.getElementById('btn-text-color-auto').classList.contains('active'), empty: ta.value === '' };
  });
  check(textUi.tag === 'TEXTAREA' && textUi.max === '200' && textUi.sizes === 'auto,10,12,14,16,20,24,32,48' && textUi.auto && textUi.empty,
    '右侧面板新增“文字”区：多行文本框（最多 200 字）、字号下拉（自动 / 10 / 12 / 14 / 16 / 20 / 24 / 32 / 48）、颜色默认“自动”');
  check((await countPx(844, 716, 948, 820, 'dark')) === 0, '空文本时不画文字');
  await page.click('#shape-text');
  await ev(() => { document.getElementById('shape-text').dataset.probe = 'keep'; });
  await page.keyboard.type('你好');
  await frames();
  const typed = await ev(() => { const el = document.getElementById('shape-text'); return { probe: el.dataset.probe, focused: document.activeElement === el, value: el.value }; });
  check(typed.probe === 'keep' && typed.focused && typed.value === '你好', '输入时面板不重建（焦点与光标位置保留），画布实时刷新');
  const darkAuto = await countPx(844, 716, 948, 820, 'dark');
  check(darkAuto > 200, '文字画在形状内（自动字号尽量放大，自动颜色按白色填充取深色）');
  hs = await hist();
  check(hs.undo.join('|') === '修改形状文字', '连续输入合并成一条“修改形状文字”历史');
  await page.keyboard.press('Enter');
  await page.keyboard.type('世界');
  await frames();
  let c = await shape(C);
  const upper = await countPx(844, 716, 948, 764, 'dark'), lower = await countPx(844, 772, 948, 820, 'dark');
  check(c.text.value === '你好\n世界' && upper > 50 && lower > 50, 'Enter 换行：两行文字上下居中排在形状内');
  await ev(() => document.getElementById('shape-text').blur());   // 离开输入框，让 Ctrl+Z 走应用自己的撤销
  await page.keyboard.press('Control+z');
  await frames();
  c = await shape(C);
  check(c.text.value === '', '撤销一次即清空整段连续输入');
  await page.fill('#shape-text', '   ');
  await frames();
  check((await countPx(844, 716, 948, 820, 'dark')) === 0, '只有空白的文本不画');
  await page.fill('#shape-text', '你好');
  await frames();
  await ev(() => { const el = document.getElementById('shape-text'); el.value = '字'.repeat(250); el.dispatchEvent(new Event('input', { bubbles: true })); });
  c = await shape(C);
  check(c.text.value.length === 200, '文字最多 200 字，超出的部分被截掉');

  // 字号与颜色
  await page.fill('#shape-text', '你好');
  await frames();
  await ev(() => { const sel = document.getElementById('shape-text-size'); sel.value = '10'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await frames();
  const dark10 = await countPx(844, 716, 948, 820, 'dark');
  c = await shape(C);
  check(c.text.size === 10 && dark10 > 0 && dark10 < darkAuto / 3, '固定字号 10：字明显小于自动字号，仍清晰可见');
  await ev(() => { const sel = document.getElementById('shape-text-size'); sel.value = 'auto'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await ev(() => { const el = document.getElementById('shape-text-color'); el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await frames();
  c = await shape(C);
  const redCount = await countPx(844, 716, 948, 820, 'red');
  check(c.text.color === '#ff0000' && redCount > 200, '文字颜色可手动指定（红色）');
  await page.click('#btn-text-color-auto');
  await frames();
  c = await shape(C);
  check(c.text.color === 'auto' && (await countPx(844, 716, 948, 820, 'dark')) === darkAuto, '点“自动”回到按填充色取黑或白');
  await ev(id => __tmw.actions.updateShape(id, { style: { fill: '#20242e' } }, '改填充'), C);
  await frames();
  check((await countPx(844, 716, 948, 820, 'white')) > 200, '深色填充时自动颜色取白色');
  await ev(id => __tmw.actions.updateShape(id, { style: { fill: '#ffffff' } }, '改回填充'), C);
  await frames();

  // 排版规则
  const fit = await ev(() => {
    const R = __tmw.Render, ctx = R.ctx, out = {};
    out.fixed = R.fitShapeText(ctx, '文字', 1000, 1000, 48).fs;
    out.scaled = R.fitShapeText(ctx, '文字', 100, 50, 48).fs;      // 宽度 100 → 字号 50；高度 50 / 1.25 = 40 → 取 40
    out.min = R.fitShapeText(ctx, '文字', 10, 1000, 48).fs;
    const cut = R.fitShapeText(ctx, 'ABCDEFGHIJ', 30, 10, 48);
    out.cut = { fs: cut.fs, text: cut.lines[0], n: cut.lines.length };
    const drop = R.fitShapeText(ctx, 'A\nB\nC\nD', 1000, 22, 48);
    out.drop = { fs: drop.fs, lines: drop.lines };
    out.auto = R.fitShapeText(ctx, 'A\nB', 1000, 1000, Infinity).fs;
    return out;
  });
  check(fit.fixed === 48 && near(fit.scaled, 40) && fit.min === 8 && near(fit.auto, 400), '字号是上限：放不下就等比缩小到刚好放下，不小于 8 px；自动字号按文本框尽量放大');
  check(fit.cut.fs === 8 && fit.cut.text.endsWith('…') && fit.cut.text.length < 11, '缩到 8 px 仍放不下时最后一行截断加“…”');
  check(fit.drop.lines.length === 2 && fit.drop.lines[1].endsWith('…'), '高度也放不下时丢弃多余的行，最后一行加“…”');
  const rects = await ev(() => {
    const A = __tmw, Sh = A.Shapes, p = A.project();
    const circle1 = Sh.resolve(p, { templateId: 'tpl_builtin_circle', params: { radius: 1 }, rotation: 0 });
    const circle2 = Sh.resolve(p, { templateId: 'tpl_builtin_circle', params: { radius: 2 }, rotation: 0 });
    const square = Sh.resolve(p, { templateId: 'tpl_builtin_square', params: { size: 2 }, rotation: 0 });
    const ringCells = [], plusCells = [];
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
      if (!(x >= 1 && x <= 3 && y >= 1 && y <= 3)) ringCells.push(x, y);   // 5×5 空心环
      if (x === 2 || y === 2) plusCells.push(x, y);                         // 5×5 十字
    }
    const ring = Sh.geometry(ringCells, 5, 5, 0), plus = Sh.geometry(plusCells, 5, 5, 0);
    const L = Sh.geometry([0, 0, 1, 0, 2, 0, 0, 1, 0, 2], 3, 3, 0);
    return { circle1: Sh.textRect(circle1), circle2: Sh.textRect(circle2), square: Sh.textRect(square), ring: Sh.textRect(ring), plus: Sh.textRect(plus), L: Sh.textRect(L) };
  });
  check(rects.square.x === 0 && rects.square.y === 0 && rects.square.w === 2 && rects.square.h === 2, '方形：文本框取整个占格外接框（再留 8% 内边距）');
  check(rects.circle2.w === 5 && rects.circle2.h === 3 && rects.circle2.x === 0 && rects.circle2.y === 1, '圆形（半径 2）：文本框取形状内部最大的居中矩形（横向 5×3 格）');
  check(rects.circle1.w === 3 && rects.circle1.h === 1 && rects.circle1.x === 0 && rects.circle1.y === 1, '圆形（半径 1）：最大的居中矩形是横向的 3×1 格');
  check(rects.plus.w === 5 && rects.plus.h === 1, '十字形：最大的居中矩形是横向的 5×1 格');
  check(rects.ring.w === 5 && rects.ring.h === 5 && rects.ring.x === 0 && rects.ring.y === 0 && rects.L.w === 3 && rects.L.h === 3, '空心环与 L 形找不到居中矩形时退回外接框');

  // 文字与任意旋转
  await page.fill('#shape-text', '|');
  await frames();
  check(isDark(await px(896, 753)) && !(await px(866, 768)).some(v => v < 90), '轴对齐时文字按占格方向正向排版（竖线“|”是竖直的）');
  await setAngle(45);
  await frames();
  check(isDark(await px(896 + 15 * Math.SQRT1_2, 768 - 15 * Math.SQRT1_2)) && !(await px(896 + 30 * Math.SQRT1_2, 768 + 30 * Math.SQRT1_2)).some(v => v < 90),
    '任意旋转时文字跟着转（45° 时“|”沿右上—左下方向倾斜）');
  await setAngle(90);
  await frames();
  c = await shape(C);
  check(c.rotation === 1 && c.angle === 0 && isDark(await px(896 - 15, 768)) && !(await px(896, 768 - 30)).some(v => v < 90),
    '整 90° 时文字跟着形状转（“|”变成横向，与网格对齐；文字固定在形状自己的占格方向上，不自动回正）');
  const bounds = await ev(id => __tmw.objectBounds({ type: 'shape', id }), C);
  check(near(bounds.minX, 832) && near(bounds.maxX, 960) && near(bounds.minY, 704) && near(bounds.maxY, 832), '文字不改变形状的外接框');
  check((await hit(896, 768 - 30)) === 'shape:' + C, '文字不参与点击判定（点在文字所在的文本框内仍是点中形状）');
  await setAngle(120);
  await frames();
  c = await shape(C);
  check(c.rotation === 1 && c.angle === 30 && c.total === 120
    && isDark(await px(896 + 15 * Math.sin(2 * Math.PI / 3), 768 - 15 * Math.cos(2 * Math.PI / 3)))
    && !(await px(896 + 15 * Math.SQRT1_2, 768 - 15 * Math.SQRT1_2)).some(v => v < 90),
    '总角度 120°（rotation 1 + 余角 30°）时文字按 120° 排版，不再被扣掉 90°');
  // 奇数个直角时文本框的可用宽高互换：圆形（半径 1，文本框 3×1 格）转 90° 后文字仍落在文本框里，不溢出
  await ev(id => { const A = __tmw; A.actions.updateShape(id, { style: { fill: '#ffffff', fillOpacity: 1 }, text: { value: '冰墙', size: 0, color: 'auto' } }, '设置'); A.actions.setShapeAngle(id, 90); }, F.ci);
  await frames();
  const inBox = await countPx(962, 580, 1022, 636, 'dark');
  const around = (await countPx(962, 514, 1022, 574, 'dark')) + (await countPx(962, 642, 1022, 702, 'dark'))
    + (await countPx(900, 578, 958, 638, 'dark')) + (await countPx(1026, 578, 1086, 638, 'dark'));
  check(inBox > 50 && around === 0, '圆形转 90° 后：文字按互换后的宽高排版，全部落在文本框（3×1 格）内，不溢出到形状边缘');
  await setAngle(90);
  await frames();
  await page.fill('#shape-text', '居中文字');
  await frames();
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  const reloaded = await ev(id => { const A = __tmw, sh = A.findShape(id); return sh ? { text: sh.text, angle: sh.angle, rotation: sh.rotation } : null; }, C);
  check(reloaded && reloaded.text.value === '居中文字' && reloaded.angle === 0 && reloaded.rotation === 1, '文字、角度随工程保存，刷新后仍在');

  // ===============================================================
  console.log('\n形状背景图：导入、铺满方式、裁剪、透明度、旋转、撤销与持久化');
  const imBlue = c => c[2] > 180 && c[0] < 110 && c[1] < 110;                                        // 图片的蓝边 #0000ff
  const imBg = c => Math.abs(c[0] - 32) < 6 && Math.abs(c[1] - 36) < 6 && Math.abs(c[2] - 46) < 6;   // 场景底色 #20242e
  const imGreen = c => c[1] > 180 && c[0] < 110 && c[2] < 110;                                       // 形状填充 #00ff00
  const imYellow = c => c[0] > 230 && c[1] > 200 && c[2] < 80;                                       // 纯黄图片 #ffe000
  // 在页面里画一张测试图并取回 PNG 字节：bands = 蓝 | 红 | 蓝 三条竖带（40×20），否则是纯色
  const imMakePng = (w, h, paint) => ev(([w, h, paint]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    if (paint === 'bands') { x.fillStyle = '#0000ff'; x.fillRect(0, 0, w, h); x.fillStyle = '#ff0000'; x.fillRect(w / 4, 0, w / 2, h); }
    else { x.fillStyle = paint; x.fillRect(0, 0, w, h); }
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, paint]);
  // 走真实入口：点面板里的“导入图片 / 更换图片”，在弹出的文件选择框里选图
  const imImport = async (name, b64) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btn-shape-image')]);
    await fc.setFiles({ name: name, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  };
  const imReady = (id) => page.waitForFunction(id => {
    const A = __tmw, s = A.findShape(id), a = s && s.style.assetId && A.project().assets[s.style.assetId];
    return !!(a && A.Render.image(a).ready);
  }, id, { timeout: 5000 });
  // 新场景：3×3 方形（640,512）与半径 1 的圆形（896,512），纯绿不透明填充、无边框，隐藏网格
  const imG = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene(), g = s.grid;
    a.updateGrid({ visible: false });
    a.addShape('tpl_builtin_square', { size: 3 }, g.offsetX + 640, g.offsetY + 512, 0);
    const sq = s.shapes[0];
    a.updateShape(sq.id, { style: { fill: '#00ff00', fillOpacity: 1, border: false } }, '设置样式');
    a.addShape('tpl_builtin_circle', { radius: 1 }, g.offsetX + 896, g.offsetY + 512, 0);
    const ci = s.shapes[1];
    a.updateShape(ci.id, { style: { fill: '#00ff00', fillOpacity: 1, border: false } }, '设置样式');
    A.History.clear();
    A.select('shape', sq.id, { source: 'canvas' });
    A.changed();
    A.Render.resetZoom(); A.Render.centerOn(g.offsetX + 800, g.offsetY + 608);
    return { sq: sq.id, ci: ci.id, sceneId: s.id };
  });
  await frames();
  const imBands = await imMakePng(40, 20, 'bands'), imYellowPng = await imMakePng(20, 20, '#ffe000');
  let imS = await shape(imG.sq);
  const imPanel0 = await ev(() => ({
    importBtn: document.getElementById('btn-shape-image') ? document.getElementById('btn-shape-image').textContent : null,
    fit: !!document.getElementById('shape-image-fit'), remove: !!document.getElementById('btn-shape-image-remove'),
    fillDisabled: document.querySelector('#right input[type="color"]').disabled,
    note: document.querySelector('#right .shape-image').innerText
  }));
  check(imS.style.assetId === null && imS.style.imageFit === 'contain' && imPanel0.importBtn === '导入图片' && !imPanel0.fit && !imPanel0.remove && !imPanel0.fillDisabled && imPanel0.note.includes('未设置'),
    '新形状没有背景图：样式里 assetId 为空、铺满方式默认“等比居中”；面板只有“导入图片”，填充颜色照常可用');

  await imImport('bg.png', imBands);
  await imReady(imG.sq);
  await frames();
  imS = await shape(imG.sq);
  const imAssetA = await ev(id => { const A = __tmw, a = A.project().assets[A.findShape(id).style.assetId]; return a ? { kind: a.kind, w: a.w, h: a.h, name: a.name } : null; }, imG.sq);
  const imPanel1 = await ev(() => ({
    importBtn: document.getElementById('btn-shape-image').textContent, fit: document.getElementById('shape-image-fit').value,
    fitOptions: Array.from(document.getElementById('shape-image-fit').options).map(o => o.textContent).join('|'),
    remove: !!document.getElementById('btn-shape-image-remove'), fillDisabled: document.querySelector('#right input[type="color"]').disabled,
    thumb: (function () { const i = document.querySelector('#right .shape-image img.asset-thumb'); return !!i && i.complete && i.naturalWidth === 40 && i.naturalHeight === 20; })(),
    note: document.querySelector('#right .shape-image').innerText, label: __tmw.History.undoLabel()
  }));
  check(!!imS.style.assetId && !!imAssetA && imAssetA.kind === 'shape' && imAssetA.w === 40 && imAssetA.h === 20 && imAssetA.name === 'bg' && imPanel1.label === '导入形状背景图',
    '点“导入图片”选一张 PNG：图片存进工程素材表（kind 为 shape，40×20），形状样式只存引用，历史记为“导入形状背景图”');
  check(imPanel1.importBtn === '更换图片' && imPanel1.remove && imPanel1.fit === 'contain' && imPanel1.fitOptions === '等比居中|拉伸铺满|等比裁剪铺满' && imPanel1.fillDisabled && imPanel1.thumb && imPanel1.note.includes('40×20'),
    '面板出现缩略图、“更换图片 / 移除图片”和“铺满方式”下拉（默认等比居中），填充颜色置灰');

  // 图片 2:1，形状 3×3 格（192×192）。取样点：上沿 (736,530)、左中 (650,608)、正中 (736,608)、右中 (822,608)
  let imQ1 = await px(736, 530), imQ2 = await px(650, 608), imQ3 = await px(736, 608), imQ4 = await px(822, 608);
  check(imBg(imQ1) && imBlue(imQ2) && isRed(imQ3) && imBlue(imQ4),
    '等比居中：图片不变形、不裁剪，放不满的上下两条露出场景底色；左右两侧是图片的蓝边，中间是红色');
  await page.selectOption('#shape-image-fit', 'stretch'); await frames();
  imS = await shape(imG.sq);
  const imH1 = await hist();
  const imQ5 = await px(650, 530);
  imQ2 = await px(650, 608); imQ3 = await px(736, 608); imQ4 = await px(822, 608);
  check(imS.style.imageFit === 'stretch' && imBlue(imQ5) && imBlue(imQ2) && isRed(imQ3) && imBlue(imQ4) && imH1.undo[imH1.undo.length - 1] === '修改背景图铺满方式',
    '拉伸铺满：图片拉满整个外接框（上沿也是图片），左右两侧仍是蓝边、中间红色；记一条“修改背景图铺满方式”');
  await page.selectOption('#shape-image-fit', 'cover'); await frames();
  imQ1 = await px(736, 530); imQ2 = await px(650, 608); imQ3 = await px(736, 608); imQ4 = await px(822, 608);
  check(isRed(imQ1) && isRed(imQ2) && isRed(imQ3) && isRed(imQ4),
    '等比裁剪铺满：图片放大到盖满外接框，左右两条蓝边被裁掉，整个形状都是红色');

  // 圆形：按占格裁剪，缺角的那一格没有图片
  await select([['shape', imG.ci]]); await frames();
  await imImport('bg.png', imBands); await imReady(imG.ci); await frames();
  await page.selectOption('#shape-image-fit', 'stretch'); await frames();
  const imC1 = await px(928, 544), imC2 = await px(992, 608);
  check(imBg(imC1) && isRed(imC2), '圆形（半径 1）：图片裁剪在占格轮廓内，缺角的那一格露出底色，中心是图片');

  // 填充透明度与“无色”作用于图片
  await select([['shape', imG.sq]]); await frames();
  await page.selectOption('#shape-image-fit', 'stretch'); await frames();
  await ev(id => __tmw.actions.updateShape(id, { style: { fillOpacity: 0.5 } }, '测试'), imG.sq); await frames();
  const imHalf = await px(736, 608);
  check(imHalf[0] > 120 && imHalf[0] < 165 && imHalf[1] < 40 && imHalf[2] < 45, '填充透明度 50%：图片半透明，与场景底色混合');
  await page.click('#right [data-none="fill"]'); await frames();
  const imNone = await px(736, 608);
  await page.click('#right [data-none="fill"]'); await frames();
  const imBack = await px(736, 608);
  check(imBg(imNone) && imBack[0] > 120 && imBack[0] < 165 && (await shape(imG.sq)).style.fillOpacity === 0.5, '“无色”把图片也隐藏（只剩底色），再点一次恢复到上次的透明度');
  await ev(id => __tmw.actions.updateShape(id, { style: { fillOpacity: 1 } }, '测试'), imG.sq); await frames();

  // 旋转：图片固定在形状自己的占格方向上，跟着转
  await setAngle(90); await frames();
  imS = await shape(imG.sq);
  const imR1 = await px(650, 608), imR2 = await px(736, 530);
  check(imS.total === 90 && imS.rotation === 1 && isRed(imR1) && imBlue(imR2), '转 90°：图片跟着形状转（原来在左右两侧的蓝边转到了上下）');
  await setAngle(0); await frames();

  // 更换：旧图没有别的形状在用就一并删除
  const imOld = (await shape(imG.sq)).style.assetId;
  await imImport('yellow.png', imYellowPng); await imReady(imG.sq); await frames();
  imS = await shape(imG.sq);
  const imNew = imS.style.assetId;
  const imReplaced = await ev(([id, old]) => { const A = __tmw, p = A.project(); return { hasOld: !!p.assets[old], hasNew: !!p.assets[id], label: A.History.undoLabel() }; }, [imNew, imOld]);
  check(imNew !== imOld && !imReplaced.hasOld && imReplaced.hasNew && imReplaced.label === '更换形状背景图' && imYellow(await px(736, 608)),
    '“更换图片”：样式改指向新图，旧图没有别的形状在用就一并删除；记一条“更换形状背景图”');

  // 创建副本共用同一张图；移除时只有最后一个使用者才会删掉素材
  await ev(id => __tmw.actions.duplicateShape(id), imG.sq); await frames();
  const imCopy = await ev(() => __tmw.state.selection.id);
  const imShared = await ev(([a, b]) => __tmw.findShape(a).style.assetId === __tmw.findShape(b).style.assetId, [imG.sq, imCopy]);
  await select([['shape', imG.sq]]); await frames();
  await page.click('#btn-shape-image-remove'); await frames();
  const imAfter1 = await ev(([a, id]) => { const A = __tmw; return { orig: A.findShape(a).style.assetId, has: !!A.project().assets[id], label: A.History.undoLabel() }; }, [imG.sq, imNew]);
  check(imShared && imAfter1.orig === null && imAfter1.has && imAfter1.label === '移除形状背景图' && imYellow(await px(800, 672)),
    '创建副本与原形状共用同一张图：给原形状“移除图片”后素材仍在，副本照常显示图片');
  await select([['shape', imCopy]]); await frames();
  await page.click('#btn-shape-image-remove'); await frames();
  const imAfter2 = await ev(id => { const A = __tmw; return { has: !!A.project().assets[id], n: Object.keys(A.project().assets).length }; }, imNew);
  check(!imAfter2.has && imAfter2.n === 1 && imGreen(await px(800, 672)), '最后一个使用者移除图片：素材一并删除，形状恢复为纯色填充');
  await page.click('#btn-undo'); await page.click('#btn-undo'); await frames();
  const imUndone = await ev(([a, b, id]) => { const A = __tmw; return { orig: A.findShape(a).style.assetId, copy: A.findShape(b).style.assetId, has: !!A.project().assets[id] }; }, [imG.sq, imCopy, imNew]);
  check(imUndone.orig === imNew && imUndone.copy === imNew && imUndone.has, '撤销两次“移除形状背景图”：两枚形状的图片引用和素材一起恢复');
  await page.click('#btn-redo'); await frames();
  const imRedone = await ev(([a, b, id]) => { const A = __tmw; return { orig: A.findShape(a).style.assetId, copy: A.findShape(b).style.assetId, has: !!A.project().assets[id] }; }, [imG.sq, imCopy, imNew]);
  check(imRedone.orig === null && imRedone.copy === imNew && imRedone.has, '重做一次：只有后一次移除被重放，原形状的图片和素材仍在');
  await page.click('#btn-undo'); await frames();   // 把原形状的图片也恢复回来，再删掉副本（素材仍被原形状引用）
  await ev(id => __tmw.actions.deleteShape(id), imCopy); await frames();

  // 持久化
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await ev(() => { __tmw.Render.resetZoom(); __tmw.Render.centerOn(800, 608); });
  await imReady(imG.sq); await frames();
  const imReloaded = await ev(([id, assetId]) => { const A = __tmw, s = A.findShape(id), a = s && A.project().assets[assetId]; return s && a ? { assetId: s.style.assetId, fit: s.style.imageFit, kind: a.kind, ok: a.dataUrl.indexOf('data:image/png') === 0 } : null; }, [imG.sq, imNew]);
  check(!!imReloaded && imReloaded.assetId === imNew && imReloaded.fit === 'stretch' && imReloaded.kind === 'shape' && imReloaded.ok && imYellow(await px(736, 608)),
    '背景图随工程保存：刷新后引用、铺满方式和图片数据都在，画布照常显示');

  // 整场截图
  const imCap = await ev(async () => {
    const r = await __tmw.Render.renderCapture(), c = r.canvas, x = c.getContext('2d');
    const at = (mx, my) => { const d = x.getImageData(Math.round((mx - r.plan.bounds.x) * r.plan.scale * r.plan.dpr), Math.round((my - r.plan.bounds.y) * r.plan.scale * r.plan.dpr), 1, 1).data; return [d[0], d[1], d[2]]; };
    return { center: at(736, 608) };
  });
  check(imYellow(imCap.center), '整场截图包含形状背景图');

  // 剪贴板：快照里的形状引用的素材已不存在时拒绝粘贴
  await select([['shape', imG.sq]]); await frames();
  const imPasted = await ev(id => { const A = __tmw; A.Clipboard.copySelection(); A.actions.removeShapeImage(id); return A.Clipboard.paste(); }, imG.sq);
  check(imPasted === false && (await toasts()).some(t => t.includes('背景图素材已不存在')), '复制带背景图的形状后又移除了唯一的素材：粘贴被拒绝并说明原因');
  await page.click('#btn-undo'); await frames();

  // 素材清理
  const imPruned = await ev(id => {
    const A = __tmw, p = A.project();
    p.assets.as_dummy = { id: 'as_dummy', name: 'x', mime: 'image/png', w: 1, h: 1, dataUrl: 'data:image/png;base64,AA==', kind: 'shape' };
    A.pruneAssets();
    return { dummy: !!p.assets.as_dummy, used: !!p.assets[id] };
  }, imNew);
  check(!imPruned.dummy && imPruned.used, '保存时清理没人引用的形状背景图，仍被引用的保留');

  // 校验与归一化
  const imVal = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project();
    const withStyle = (style) => { const q = A.util.clone(p); q.scenes[0].shapes.find(x => x.kind === 'area').style = style; return S.validate(q); };
    const q = A.util.clone(p);
    const area = q.scenes[0].shapes.find(x => x.kind === 'area'), terrain = q.scenes[0].shapes.find(x => x.kind === 'terrain');
    area.style.assetId = 'as_missing';
    terrain.style.assetId = 'as_missing'; terrain.style.imageFit = 'cover';
    const errs = S.validate(q), rep = { renamedIds: 0, droppedBindings: 0, droppedShapeImages: 0 };
    S.normalize(q, rep);
    return { badFit: withStyle({ imageFit: 'fill' }), badId: withStyle({ assetId: 7 }), badStyle: withStyle('x'), missingErrs: errs.length,
      dropped: rep.droppedShapeImages, after: area.style.assetId, fit: area.style.imageFit, terrainAsset: terrain.style.assetId, terrainFit: terrain.style.imageFit };
  });
  check(imVal.badFit.length === 1 && imVal.badFit[0].includes('铺满方式') && imVal.badId.length === 1 && imVal.badId[0].includes('背景图引用') && imVal.badStyle.length === 1,
    '校验：铺满方式非法、背景图引用不是字符串、样式不是对象都会报“工程数据异常”');
  check(imVal.missingErrs === 0 && imVal.dropped === 1 && imVal.after === null && imVal.fit === 'contain' && imVal.terrainAsset === undefined && imVal.terrainFit === undefined,
    '归一化：背景图引用指向不存在的素材时丢弃引用（回到纯色）并计数，不拒绝整个工程；地形样式里的背景图字段被移除');

  // 地形没有背景图入口
  await ev(id => __tmw.switchScene(id), F.scene); await frames();
  await select([['shape', F.te]]); await frames();
  const imTerrain = await ev(() => ({ btn: !!document.getElementById('btn-shape-image'), word: document.querySelector('#right .section-title span').textContent }));
  check(!imTerrain.btn && imTerrain.word === '地形', '地形面板没有“背景图”入口（本期只做形状）');

  // 导出与导入
  await ev(id => __tmw.switchScene(id), imG.sceneId); await frames();
  const [imDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#left button:text-is("导出工程")').click()]);
  const imExportPath = path.join(TMP, 'shape-image-export.json');
  await imDownload.saveAs(imExportPath);
  const imExported = JSON.parse(fs.readFileSync(imExportPath, 'utf8'));
  const imExAsset = imExported.project.assets[imNew], imExShape = imExported.project.scenes.find(s => s.id === imG.sceneId).shapes.find(x => x.id === imG.sq);
  check(imExported.format === 'tabletop-map-workbench' && !!imExAsset && imExAsset.kind === 'shape' && imExShape.style.assetId === imNew && imExShape.style.imageFit === 'stretch',
    '导出文件包含形状背景图素材和引用');
  await page.setInputFiles('#file-project', imExportPath);
  await page.waitForFunction(() => __tmw.state.project.name.indexOf('（导入）') > 0, null, { timeout: 8000 });
  const imImported = await ev(id => { const A = __tmw, s = A.findShape(id), a = s && A.project().assets[s.style.assetId]; return s && a ? { assetId: s.style.assetId, kind: a.kind } : null; }, imG.sq);
  check(!!imImported && imImported.assetId === imNew && imImported.kind === 'shape', '导入后形状的背景图引用和素材原样恢复');

  check(errors.length === 0, '全程无控制台错误');
  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
})().catch(async err => {
  console.error(err);
  if (browser) await browser.close();
  process.exit(1);
});
