// 多选框选、整组编辑和工程内剪贴板的交互验收测试。
// 运行方式与 acceptance.js 相同；另需把 Playwright 的 NODE_PATH 指向安装位置。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
const ASSETS = path.resolve(__dirname, 'assets');
let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const near = (a, b) => Math.abs(a - b) < 1e-7;
const sortedIds = arr => arr.map(x => x.id).sort();
const sameSet = (a, b) => a.length === b.length && a.slice().sort().every((v, i) => v === b.slice().sort()[i]);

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
    const r = document.getElementById('map-canvas').getBoundingClientRect();
    const s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const clickMap = async (mx, my, opts) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y, opts); };
  const dragMap = async (x0, y0, x1, y1, steps) => {
    steps = steps || 10;
    const a = await mapToPage(x0, y0), b = await mapToPage(x1, y1);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
    await page.mouse.up();
    await frames();
  };
  const setFilter = async (kind, want) => {
    const cb = page.locator('#tool-options input[data-marquee-kind="' + kind + '"]');
    if ((await cb.isChecked()) !== want) await cb.click();
  };
  const filterState = () => ev(() => Object.assign({}, __tmw.state.ui.marqueeFilter));
  const info = () => ev(() => {
    const A = __tmw, s = A.scene(), C = A.Clipboard;
    return {
      projectId: A.project().id, sceneId: s.id,
      tokens: s.tokens.map(t => ({ id: t.id, name: t.base.name, x: t.base.x, y: t.base.y, z: t.base.z, locked: t.base.locked,
        fillOpacity: t.base.fillOpacity, borderOpacity: t.base.borderOpacity, color: t.base.color, borderColor: t.base.borderColor,
        assetId: t.base.assetId, data: t.data, cardId: t.cardId, cardBoundAt: t.cardBoundAt,
        card: (function (c) { return c ? { id: c.id, name: c.name, text: c.text, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp } : null; })(A.Schema.cardOfToken(A.project(), t)), ext: t.ext })),
      shapes: s.shapes.map(x => ({ id: x.id, kind: x.kind, name: x.name, x: x.x, y: x.y, z: x.z, templateId: x.templateId,
        rotation: x.rotation, style: x.style, cells: x.cells, cols: x.cols, rows: x.rows, locked: x.locked, ext: x.ext })),
      selected: A.state.selected.map(r => r.type + ':' + r.id), selectedCount: A.state.selected.length,
      undo: A.History.undoStack.length, redo: A.History.redoStack.length, undoLabel: A.History.undoLabel(), redoLabel: A.History.redoLabel(),
      clip: { has: C.hasData(), count: C.data ? C.data.tokens.length + C.data.shapes.length : 0, projectId: C.data && C.data.projectId,
        pasteCount: C.pasteCount, cutPending: C.cutPending },
      cam: { scale: A.Render.cam.scale, tx: A.Render.cam.tx, ty: A.Render.cam.ty },
      toast: document.getElementById('toast-root').innerText
    };
  });
  const findToken = (s, id) => s.tokens.find(t => t.id === id);
  const findShape = (s, id) => s.shapes.find(x => x.id === id);
  const tokenIdFromRef = x => x.type === 'token' ? x.id : null;
  const shapeIdFromRef = x => x.type === 'shape' ? x.id : null;

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  const fixture = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addToken({ name: '甲', x: 160, y: 160, color: '#28a0b0' });
    a.addToken({ name: '乙', x: 288, y: 160, color: '#d05a50' });
    a.addToken({ name: '丙', x: 640, y: 160, color: '#8a70d0' });
    const s = A.scene(), t1 = s.tokens[0], t2 = s.tokens[1];
    a.bindCard(t1.id, '甲\nHP 20\nMP 5\nSP 3');
    a.updateToken(t1.id, 'data', { status: '轻伤', note: '' }, '设置状态');
    a.updateToken(t2.id, 'data', { status: '警戒', hpCurrent: 9, hpMax: 12 }, '设置状态');
    a.addShape('tpl_builtin_square', { size: 1 }, 128, 256, 0);
    const area = s.shapes[0];
    a.updateShape(area.id, { rotation: 1, style: { fillOpacity: 0.6, borderColor: '#123456' } }, '设置形状');
    a.addTerrain({ name: '水', x: 224, y: 256, cols: 1, rows: 1, texture: null, fill: '#2266aa' });
    const terrain = s.shapes[1];
    t1.ext.marker = { token: 1 };
    t2.ext.marker = { token: 2 };
    area.ext.marker = ['area'];
    terrain.ext.marker = { terrain: true };
    const ids = { t1: t1.id, t2: t2.id, t3: s.tokens[2].id, area: area.id, terrain: terrain.id, scene: s.id };
    A.History.clear();
    A.select(null, null, { source: 'canvas' });
    A.changed();
    return ids;
  });
  await page.click('#btn-fit');
  await frames();
  let st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2, '测试夹具：3 枚棋子和 1 个形状、1 块地形');
  check(st.undo === 0 && st.redo === 0 && st.selectedCount === 0, '夹具完成后清空历史和选区');
  const oldShapeFields = await ev(() => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.Schema.serialize(A.project())));
    p.scenes[0].shapes.forEach(x => { delete x.locked; x.visible = false; });
    const shapes = A.Schema.normalize(A.Schema.deserialize(p)).scenes[0].shapes;
    return { locks: shapes.map(x => x.locked), anyVisible: shapes.some(x => Object.prototype.hasOwnProperty.call(x, 'visible')) };
  });
  check(oldShapeFields.locks.length === 2 && oldShapeFields.locks.every(v => v === false), '旧工程的形状和地形没有 locked 字段时，归一化补为未锁定');
  check(oldShapeFields.anyVisible === false, '旧工程遗留的形状 / 地形对象级 visible 字段在归一化时移除，不再有隐藏对象');

  console.log('\n多选框选与类型筛选');
  const defaults = await filterState();
  const defaultBoxes = await ev(() => {
    const read = k => document.querySelector('#tool-options input[data-marquee-kind="' + k + '"]').checked;
    return [read('token'), read('area'), read('terrain')];
  });
  check(defaults.token && defaults.area && !defaults.terrain && defaultBoxes.join() === 'true,true,false',
    '默认框选选项：棋子、形状勾选，地形不勾选');
  // 工具说明已从工具选项条移到顶栏按钮的悬停气泡：悬停“选择”按钮即出现，移开即收起
  await page.locator('#tool-buttons .tool-btn[data-tool="select"]').hover();
  await page.locator('#tip-root .tip').waitFor({ state: 'visible' });
  const selectTip = await ev(() => {
    const tip = document.querySelector('#tip-root .tip'), btn = document.querySelector('#tool-buttons .tool-btn[data-tool="select"]');
    const r = tip.getBoundingClientRect(), b = btn.getBoundingClientRect();
    return { text: tip.innerText, title: (tip.querySelector('.tip-title') || {}).textContent || '', below: r.top >= b.bottom,
      hintInOptions: !!document.querySelector('#tool-options .hint'), optionsHeight: Math.round(document.getElementById('tool-options').getBoundingClientRect().height) };
  });
  check(selectTip.text.includes('按住 Ctrl') && selectTip.text.includes('任意位置') && selectTip.text.includes('Shift 追加') && selectTip.title === '选择',
    '选择工具的说明改为顶栏按钮的悬停气泡：标题是“选择”，正文写明按住 Ctrl 可从任意位置拖动必定框选，并可再加 Shift 追加');
  check(selectTip.below && !selectTip.hintInOptions && selectTip.optionsHeight <= 34,
    '气泡显示在按钮下方且不占布局：工具选项条不再有提示文字，选择工具的选项条保持单行（' + selectTip.optionsHeight + 'px）');
  const cam0 = st.cam;
  await dragMap(100, 100, 360, 360);
  st = await info();
  check(st.undo === 0 && st.redo === 0, '框选不修改数据、不新增历史');
  check(st.cam.tx === cam0.tx && st.cam.ty === cam0.ty && st.cam.scale === cam0.scale, '选择工具下空白左键拖动只框选，不再平移地图');
  check(sameSet(st.selected, ['token:' + fixture.t1, 'token:' + fixture.t2, 'shape:' + fixture.area]),
    '默认完整框住棋子和形状时只选中这两类，不选中地形');
  check((await page.locator('#multi-selection-summary').innerText()) === '已选 3 个对象：棋子 2、形状 1', '多选右侧显示混合选区摘要');
  check((await page.locator('#bottom-body tr.selected').count()) === 2 && await page.locator('#bottom-body tr.selected[data-id="' + fixture.t1 + '"]').count() === 1
    && await page.locator('#bottom-body tr.selected[data-id="' + fixture.t2 + '"]').count() === 1, '数据表同时高亮多选中的全部棋子，且不高亮未选棋子');

  await clickMap(160, 160, { button: 'right' });
  const menu = page.locator('.ctx-menu');
  await menu.waitFor();
  const menuText = (await menu.innerText()).replace(/\s+/g, ' ');
  check(menuText.includes('创建副本') && menuText.includes('复制') && menuText.includes('剪切') && menuText.includes('删除所选对象（3）'),
    '在多选中的对象上右键保留整组选区，并提供整组操作：' + menuText);
  await page.keyboard.press('Escape');
  st = await info();
  check((await page.locator('.ctx-menu').count()) === 0 && st.selectedCount === 3, '关闭右键菜单不会破坏框选结果');

  await setFilter('terrain', true);
  check((await info()).undo === 0, '勾选“地形”只是界面选项，不写历史');
  await dragMap(100, 100, 360, 360);
  st = await info();
  check(sameSet(st.selected, ['token:' + fixture.t1, 'token:' + fixture.t2, 'shape:' + fixture.area, 'shape:' + fixture.terrain])
    && (await page.locator('#multi-selection-summary').innerText()).includes('棋子 2、形状 1、地形 1'), '三类都勾选时，框选同时纳入地形');

  await setFilter('area', false);
  await setFilter('terrain', false);
  await dragMap(100, 100, 360, 360);
  check(sameSet((await info()).selected, ['token:' + fixture.t1, 'token:' + fixture.t2]), '只勾选棋子时只框选棋子');
  await clickMap(256, 288);
  st = await info();
  check(st.selected.join() === 'shape:' + fixture.terrain && (await page.locator('#right .section-title > span:first-child').first().innerText()) === '地形',
    '类型复选框只约束框选：取消勾选地形后仍可直接点击选中地形');
  await setFilter('token', false);
  await setFilter('area', true);
  await dragMap(100, 100, 360, 360);
  check((await info()).selected.join() === 'shape:' + fixture.area, '只勾选形状时只框选普通形状，不包含地形');
  await setFilter('token', true);
  await dragMap(100, 100, 360, 360);
  check(sameSet((await info()).selected, ['token:' + fixture.t1, 'token:' + fixture.t2, 'shape:' + fixture.area]), '勾选棋子与形状时恢复默认的两类框选');

  await clickMap(160, 160);
  await page.keyboard.down('Shift');
  await clickMap(288, 160);
  await page.keyboard.up('Shift');
  st = await info();
  check(sameSet(st.selected, ['token:' + fixture.t1, 'token:' + fixture.t2]), 'Shift 点击未选对象追加到选区');
  await page.keyboard.down('Shift');
  await clickMap(160, 160);
  await page.keyboard.up('Shift');
  check((await info()).selected.join() === 'token:' + fixture.t2, 'Shift 点击已选对象将其从选区移除');
  await clickMap(160, 160);
  await page.keyboard.down('Shift');
  await dragMap(100, 230, 210, 340);
  await page.keyboard.up('Shift');
  st = await info();
  check(sameSet(st.selected, ['token:' + fixture.t1, 'shape:' + fixture.area]), 'Shift 在空白处框选会把命中的对象追加到原选区');

  // Esc 取消框选：恢复开始前的选区，不移动地图
  const cBefore = await info();
  let a = await mapToPage(420, 480), b = await mapToPage(520, 580);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await frames();
  st = await info();
  check(sameSet(st.selected, cBefore.selected) && st.cam.tx === cBefore.cam.tx && st.cam.ty === cBefore.cam.ty && st.undo === cBefore.undo,
    '框选中按 Esc 取消，恢复原选区且不产生历史或位移');

  // 中键平移保持原功能
  const mid0 = await info();
  a = await mapToPage(420, 480); b = await mapToPage(470, 510);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await frames();
  st = await info();
  check(st.cam.tx !== mid0.cam.tx && st.cam.ty !== mid0.cam.ty && st.undo === mid0.undo, '中键拖动仍平移地图，且不进入历史');
  await page.click('#btn-fit');
  await frames();

  console.log('\n整组移动、吸附、取消与锁定');
  await dragMap(100, 100, 360, 360);
  const move0 = await info();
  await dragMap(160, 160, 224, 224);
  let mv = await info();
  check(findToken(mv, fixture.t1).x === 224 && findToken(mv, fixture.t1).y === 224
    && findToken(mv, fixture.t2).x === 352 && findToken(mv, fixture.t2).y === 224
    && findShape(mv, fixture.area).x === 192 && findShape(mv, fixture.area).y === 320, '整组拖动以抓取棋子的吸附位置为基准，所有对象应用同一 64 像素位移');
  check(findToken(mv, fixture.t2).x - findToken(mv, fixture.t1).x === 128
    && findShape(mv, fixture.area).x - findToken(mv, fixture.t1).x === -32
    && findShape(mv, fixture.area).y - findToken(mv, fixture.t1).y === 96
    && findShape(mv, fixture.area).rotation === 1 && mv.selectedCount === 3, '整组移动保持棋子和形状的相对位置、旋转和选区');
  check(mv.undo === move0.undo + 1 && mv.undoLabel === '移动所选对象', '拖动松手后整组只记一条历史');

  // 输入框内 Ctrl+Z 不触发应用撤销
  const inputHist = await info();
  const nameInput = page.locator('#bottom-body tr[data-id="' + fixture.t1 + '"] input[data-field="name"]');
  await nameInput.focus();
  await page.keyboard.press('Control+z');
  check((await info()).undo === inputHist.undo && (await info()).redo === inputHist.redo, '焦点在文本输入框时 Ctrl+Z 不触发应用撤销');
  await nameInput.blur();
  await dragMap(100, 100, 420, 420);   // 表格输入框获得焦点会把选区缩成该行，重新框住已移动的整组继续测撤销

  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(findToken(st, fixture.t1).x === 160 && findToken(st, fixture.t2).x === 288 && findShape(st, fixture.area).x === 128 && st.undo === move0.undo && st.redo === move0.redo + 1,
    'Ctrl+Z 一次撤销整组移动，所有对象回到原位');
  await page.keyboard.press('Control+y');
  st = await info();
  check(findToken(st, fixture.t1).x === 224 && findToken(st, fixture.t2).x === 352 && findShape(st, fixture.area).y === 320, 'Ctrl+Y 重做整组移动');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  st = await info();
  check(findToken(st, fixture.t1).x === 224 && findToken(st, fixture.t2).x === 352 && findShape(st, fixture.area).y === 320, 'Ctrl+Shift+Z 也能重做整组移动');
  await page.keyboard.press('Control+z');
  await frames();
  check(findToken(await info(), fixture.t1).x === 160, '再次撤销后恢复原位，准备取消拖动与锁定测试');

  // Esc 取消正在进行的整组拖动
  const can0 = await info();
  a = await mapToPage(160, 160); b = await mapToPage(210, 210);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await frames();
  st = await info();
  check(findToken(st, fixture.t1).x === 160 && findToken(st, fixture.t2).x === 288 && findShape(st, fixture.area).x === 128
    && st.undo === can0.undo && st.selectedCount === 3, '整组拖动中按 Esc 取消，所有对象原位恢复且不记历史');

  await ev(id => __tmw.actions.updateToken(id, 'base', { locked: true }, '锁定棋子'), fixture.t2);
  const lock0 = await info();
  await dragMap(160, 160, 224, 224);
  st = await info();
  check(findToken(st, fixture.t1).x === 160 && findToken(st, fixture.t1).y === 160 && findToken(st, fixture.t2).x === 288 && findShape(st, fixture.area).x === 128
    && st.undo === lock0.undo, '选区中有锁定棋子时整组不移动，其他成员也不单独移动');
  check(st.toast.includes('锁定') && st.selectedCount === 3, '锁定阻止移动时提示原因，选区保留');
  await ev(id => __tmw.actions.updateToken(id, 'base', { locked: false }, '解除锁定'), fixture.t2);
  check((await info()).tokens.find(t => t.id === fixture.t2).locked === false, '解除锁定后可继续编辑');

  console.log('\n形状与地形的锁定、属性栏布局');
  const titleLayout = () => ev(() => {
    const sec = document.querySelector('#right .section'), title = sec.querySelector('.section-title');
    const name = title.children[0], acts = title.children[1], r = name.getBoundingClientRect();
    const buttons = Array.from(acts.children).map(b => b.getBoundingClientRect());
    return { text: name.textContent, whiteSpace: getComputedStyle(name).whiteSpace, w: r.width, h: r.height, lineHeight: parseFloat(getComputedStyle(name).lineHeight),
      titleTop: r.top, firstButtonTop: buttons.length ? buttons[0].top : null, overflow: buttons.some(b => b.right > sec.getBoundingClientRect().right + 0.5) };
  });
  await clickMap(160, 288);
  st = await info();
  check(st.selected.join() === 'shape:' + fixture.area && findShape(st, fixture.area).locked === false, '形状默认未锁定，可正常选中');
  const shapeTitle = await titleLayout();
  check(shapeTitle.text === '形状' && shapeTitle.whiteSpace === 'nowrap' && shapeTitle.h <= shapeTitle.lineHeight + 0.5 && shapeTitle.w > shapeTitle.h
    && Math.abs(shapeTitle.titleTop - shapeTitle.firstButtonTop) <= 3 && !shapeTitle.overflow, '形状右侧标题保持单行并与首行操作按钮顶端对齐，按钮不溢出：' + JSON.stringify(shapeTitle));
  const shapeLockBox = page.locator('#right label.check:has(span:text-is("锁定")) input');
  check((await shapeLockBox.count()) === 1 && !(await shapeLockBox.isChecked()), '形状属性面板提供未勾选的“锁定”复选框');
  check((await page.locator('#right label.check:has(span:text-is("显示"))').count()) === 0
    && (await page.locator('#right label.check:has(span:text-is("显示边框"))').count()) === 1,
    '形状面板只有锁定和原有的“显示边框”，不再提供对象级“显示”复选框');
  const shapeLock0 = await info();
  await shapeLockBox.click();
  await frames();
  st = await info();
  check(findShape(st, fixture.area).locked === true && (await shapeLockBox.isChecked()) && st.undo === shapeLock0.undo + 1 && st.undoLabel === '锁定形状',
    '勾选锁定写入形状对象并记一条“锁定形状”历史，复选框同步勾选');
  const shapeLock1 = await info();
  await dragMap(160, 288, 224, 352);
  st = await info();
  check(findShape(st, fixture.area).x === 128 && findShape(st, fixture.area).y === 256 && st.undo === shapeLock1.undo && st.toast.includes('锁定'),
    '锁定的形状仍可选中，但拖动不会改变位置，也不新增移动历史');
  await page.waitForTimeout(1600);   // 同一对象 1.5 秒内的连续修改会合并；等过合并窗口再验证独立的“解除锁定”历史
  await clickMap(160, 288, { button: 'right' });
  await page.locator('.ctx-menu').waitFor();
  check((await page.locator('.ctx-menu .ctx-item:text-is("解除锁定")').count()) === 1, '锁定后的形状右键菜单提供“解除锁定”');
  const shapeMenuNoHide = !/隐藏形状|显示形状/.test(await page.locator('.ctx-menu').innerText());
  await page.locator('.ctx-menu .ctx-item:text-is("解除锁定")').click();
  await frames();
  st = await info();
  check(findShape(st, fixture.area).locked === false && !(await shapeLockBox.isChecked()) && st.undo === shapeLock1.undo + 1 && st.undoLabel === '解除锁定',
    '从右键菜单解除形状锁定并记一条可撤销历史');
  check(shapeMenuNoHide, '形状右键菜单不再提供隐藏或显示命令');

  await clickMap(256, 288);
  st = await info();
  check(st.selected.join() === 'shape:' + fixture.terrain && findShape(st, fixture.terrain).locked === false, '地形默认未锁定，可正常选中');
  const terrainTitle = await titleLayout();
  check(terrainTitle.text === '地形' && terrainTitle.whiteSpace === 'nowrap' && terrainTitle.h <= terrainTitle.lineHeight + 0.5 && terrainTitle.w > terrainTitle.h
    && Math.abs(terrainTitle.titleTop - terrainTitle.firstButtonTop) <= 3 && !terrainTitle.overflow, '地形右侧标题保持单行并与首行操作按钮顶端对齐，按钮不溢出：' + JSON.stringify(terrainTitle));
  const terrainLockBox = page.locator('#right label.check:has(span:text-is("锁定")) input');
  check((await terrainLockBox.count()) === 1 && !(await terrainLockBox.isChecked()), '地形属性面板提供未勾选的“锁定”复选框');
  check((await page.locator('#right label.check:has(span:text-is("显示"))').count()) === 0
    && (await page.locator('#right label.check:has(span:text-is("显示边框"))').count()) === 1,
    '地形面板也只有锁定和原有的“显示边框”，不再提供对象级“显示”复选框');
  await clickMap(256, 288, { button: 'right' });
  await page.locator('.ctx-menu').waitFor();
  const terrainMenuNoHide = !/隐藏地形|显示地形/.test(await page.locator('.ctx-menu').innerText());
  await page.keyboard.press('Escape');
  check(terrainMenuNoHide, '地形右键菜单不再提供隐藏或显示命令');
  const terrainLock0 = await info();
  await terrainLockBox.click();
  await frames();
  st = await info();
  check(findShape(st, fixture.terrain).locked === true && (await terrainLockBox.isChecked()) && st.undo === terrainLock0.undo + 1 && st.undoLabel === '锁定地形',
    '勾选锁定写入地形对象并记一条“锁定地形”历史');
  const terrainLock1 = await info();
  await dragMap(256, 288, 320, 352);
  st = await info();
  check(findShape(st, fixture.terrain).x === 224 && findShape(st, fixture.terrain).y === 256 && st.undo === terrainLock1.undo && st.toast.includes('锁定'),
    '锁定的地形仍可选中，但拖动不会改变位置，也不新增移动历史');
  await page.waitForTimeout(1600);
  await terrainLockBox.click();
  await frames();
  st = await info();
  check(findShape(st, fixture.terrain).locked === false && !(await terrainLockBox.isChecked()) && st.undo === terrainLock1.undo + 1 && st.undoLabel === '解除锁定',
    '再次点击复选框解除地形锁定并记一条历史');

  console.log('\n创建副本与剪贴板复制、粘贴');
  await ev(() => { __tmw.History.clear(); });
  await dragMap(100, 100, 360, 360);
  const dup0 = await info();
  await page.keyboard.press('Control+d');
  await frames();
  let dup = await info();
  const dupRefs = dup.selected, dupTokenIds = dupRefs.filter(r => r.startsWith('token:')).map(r => r.slice(6));
  const dupShapeIds = dupRefs.filter(r => r.startsWith('shape:')).map(r => r.slice(6));
  check(dup.tokens.length === 5 && dup.shapes.length === 3 && dupTokenIds.length === 2 && dupShapeIds.length === 1
    && dupTokenIds.every(id => !dup0.tokens.some(t => t.id === id)) && dupShapeIds.every(id => !dup0.shapes.some(x => x.id === id)),
    'Ctrl+D 立即为整组创建带新 ID 的副本，并只选中这批新对象');
  const dupTokenNames = dupTokenIds.map(id => findToken(dup, id).name);
  check(dupTokenIds.every(id => !!id) && dupTokenNames.includes('甲 副本1') && dupTokenNames.includes('乙 副本1')
    && findShape(dup, dupShapeIds[0]).name === '方形 副本1',
    '整组“创建副本”按原名称分别从“ 副本1”开始编号，不共用流水号');
  const origT1 = findToken(dup, fixture.t1), origT2 = findToken(dup, fixture.t2), origArea = findShape(dup, fixture.area);
  const dT1 = findToken(dup, dupTokenIds[0]), dT2 = findToken(dup, dupTokenIds[1]), dArea = findShape(dup, dupShapeIds[0]);
  check(dT1.x - origT1.x === 64 && dT1.y - origT1.y === 64 && dT2.x - origT2.x === 64 && dT2.y - origT2.y === 64
    && dArea.x - origArea.x === 64 && dArea.y - origArea.y === 64, '整组创建副本时统一向右下错开，保持成员相对位置');
  check(!!dT1.cardId && dT1.cardId === origT1.cardId && JSON.stringify(dT1.card) === JSON.stringify(origT1.card) && dT1.data.hpCurrent === origT1.data.hpCurrent
    && JSON.stringify(dT1.ext) === JSON.stringify(origT1.ext) && JSON.stringify(dArea.style) === JSON.stringify(origArea.style)
    && dArea.rotation === origArea.rotation, '创建副本共享同一张角色卡引用（同一 cardId，不重复存原文），棋子数据、扩展字段、样式和旋转仍独立保留');
  check(dup.undo === dup0.undo + 1 && dup.undoLabel === '创建副本' && !dup.clip.has, '整组创建副本只记一条历史，不复用剪贴板');
  await page.keyboard.press('Control+z');
  check((await info()).tokens.length === 3 && (await info()).shapes.length === 2, '撤销一次即移除整批创建副本');
  await page.keyboard.press('Control+y');
  check((await info()).tokens.length === 5 && (await info()).shapes.length === 3, '重做恢复整批创建副本');
  await page.keyboard.press('Control+z');
  await frames();
  check((await info()).tokens.length === 3 && (await info()).shapes.length === 2, '撤销副本恢复创建前状态');

  // 复制整个混合组（含地形）前启用地形框选
  await setFilter('terrain', true);
  await dragMap(100, 100, 360, 360);
  let cp0 = await info();
  // 自动保存只刷新 project.updatedAt，它不属于复制操作写入的内容，比较前去掉（与 distance / initiator 套件一致）
  const projectBeforeCopy = await ev(() => JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })));
  await page.keyboard.press('Control+c');
  let cp = await info();
  check(cp.tokens.length === cp0.tokens.length && cp.shapes.length === cp0.shapes.length && cp.undo === cp0.undo && cp.redo === cp0.redo
    && sameSet(cp.selected, cp0.selected), 'Ctrl+C 只保存剪贴板快照，不改对象、不新增历史、不改变选区');
  check(cp.clip.has && cp.clip.count === 4 && cp.clip.pasteCount === 0 && !cp.clip.cutPending, '剪贴板包含棋子、形状、地形各对象，标记为普通复制');
  check((await ev(() => JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })))) === projectBeforeCopy, '复制不把剪贴板或临时选区写进工程序列化数据');

  const snapText = await ev(() => JSON.stringify(__tmw.Clipboard.data));
  await page.keyboard.press('Control+v');
  await frames();
  let p1 = await info();
  const origIds = cp0.tokens.map(t => t.id).concat(cp0.shapes.map(x => x.id));
  const pastedIds1 = p1.selected.map(r => r.slice(r.indexOf(':') + 1));
  check(p1.tokens.length === 5 && p1.shapes.length === 4 && pastedIds1.length === 4 && pastedIds1.every(id => !origIds.includes(id)),
    'Ctrl+V 按快照创建一整批新 ID 对象，并只选中刚粘贴的四个对象');
  check(p1.undo === cp0.undo + 1 && p1.undoLabel === '粘贴所选对象' && p1.clip.pasteCount === 1, '一次粘贴只记一条历史，并推进重复粘贴计数');
  const p1Tokens = p1.selected.filter(r => r.startsWith('token:')).map(r => r.slice(6));
  const p1Shapes = p1.selected.filter(r => r.startsWith('shape:')).map(r => r.slice(6));
  const pT1 = findToken(p1, p1Tokens[0]), pT2 = findToken(p1, p1Tokens[1]), pArea = findShape(p1, p1Shapes[0]), pTer = findShape(p1, p1Shapes[1]);
  const dx1 = pT1.x - origT1.x, dy1 = pT1.y - origT1.y;
  const origTerrain = findShape(cp0, fixture.terrain);
  check(near(pT2.x - origT2.x, dx1) && near(pT2.y - origT2.y, dy1) && near(pArea.x - origArea.x, dx1) && near(pArea.y - origArea.y, dy1)
    && near(pTer.x - origTerrain.x, dx1) && near(pTer.y - origTerrain.y, dy1) && pT1.x !== origT1.x + 64,
    '粘贴将整组统一平移到当前视口附近，保持各成员及地形的相对布局，不逐对象吸附');
  check(pT1.name === '甲' && pT1.data.hpCurrent === 20 && pT1.data.status === '轻伤' && pT1.cardId === origT1.cardId && JSON.stringify(pT1.card) === JSON.stringify(origT1.card)
    && JSON.stringify(pT1.ext) === JSON.stringify(origT1.ext) && pT1.x !== origT1.x, '粘贴保留棋子名称、数值、状态和扩展字段，并共享来源棋子的角色卡引用，不追加“副本”');
  check(JSON.stringify(pArea.style) === JSON.stringify(origArea.style) && pArea.rotation === origArea.rotation
    && JSON.stringify(pTer.cells) === JSON.stringify(findShape(p1, fixture.terrain).cells) && pTer.style.texture === null && pTer.style.fill === '#2266aa',
    '粘贴保留形状样式、旋转、地形占格与纹理样式');
  check(pT1.z > Math.max(...origIds.map((id, i) => { const x = findToken(p1, id) || findShape(p1, id); return x ? x.z : 0; }))
    && pT2.z > pT1.z && pTer.z > pArea.z, '粘贴对象位于各自集合顶层，并保持批次内的相对层级顺序');
  const independent = await ev(([tk, sh]) => {
    const A = __tmw, s = A.scene(), c = s.tokens.find(t => t.id === tk), o = s.tokens[0], cs = s.shapes.find(x => x.id === sh);
    return { cardShared: !!c.cardId && c.cardId === o.cardId && A.Schema.cardOfToken(A.project(), c) === A.Schema.cardOfToken(A.project(), o),
      ext: c.ext !== o.ext, extMarker: c.ext.marker !== o.ext.marker, terrainCells: cs.cells !== s.shapes.find(x => x.kind === 'terrain').cells };
  }, [pT1.id, pTer.id]);
  check(independent.cardShared && independent.ext && independent.extMarker && independent.terrainCells,
    '粘贴后的角色卡共享同一 cardId 与同一张工程级卡库条目（不重复存原文）；嵌套扩展字段和地形占格是独立深拷贝');
  check((await ev(() => JSON.stringify(__tmw.Clipboard.data))) === snapText, '粘贴不修改剪贴板快照，后续重复粘贴仍使用同一来源');

  await ev(id => __tmw.actions.bindCard(id, '粘贴后改卡\nHP 9'), pT1.id);
  let chkCopy = await ev(([copyId, origId]) => { const A = __tmw, p = A.project(), c = A.findToken(copyId), o = A.findToken(origId);
    return { copy: A.Schema.cardOfToken(p, c).text, orig: A.Schema.cardOfToken(p, o).text, shared: c.cardId === o.cardId, cards: Object.keys(p.cards).length }; }, [pT1.id, fixture.t1]);
  check(chkCopy.copy === '粘贴后改卡\nHP 9' && chkCopy.orig === '甲\nHP 20\nMP 5\nSP 3' && !chkCopy.shared && chkCopy.cards === 2,
    '在粘贴副本上“更换角色卡”只给副本新建一张卡并改它的引用，原件仍用原卡、原文不变');
  await page.keyboard.press('Control+z');
  await frames();
  const afterUndoBind = await ev(([copyId, origId]) => { const A = __tmw, p = A.project(), c = A.findToken(copyId), o = A.findToken(origId);
    return { text: A.Schema.cardOfToken(p, c).text, shared: c.cardId === o.cardId, cards: Object.keys(p.cards).length }; }, [pT1.id, fixture.t1]);
  check(afterUndoBind.text === '甲\nHP 20\nMP 5\nSP 3' && afterUndoBind.shared && afterUndoBind.cards === 1, '撤销副本改卡恢复为共享原卡，新建的多余卡库条目也一并撤销');

  let beforeRepeat = await info();
  await page.keyboard.press('Control+v');
  await frames();
  let p2 = await info();
  const allIdsAfterTwo = p2.selected.map(r => r.slice(r.indexOf(':') + 1));
  check(p2.tokens.length === 7 && p2.shapes.length === 6 && allIdsAfterTwo.length === 4 && allIdsAfterTwo.every(id => !pastedIds1.includes(id) && !origIds.includes(id)),
    '重复 Ctrl+V 再生成一批独立对象，ID 不与原件或第一批重复');
  check(p2.undo === beforeRepeat.undo + 1 && p2.clip.pasteCount === 2, '每次重复粘贴各记一条历史');
  const p2TokenIds = p2.selected.filter(r => r.startsWith('token:')).map(r => r.slice(6));
  const independent2 = await ev(([a, b]) => { const s = __tmw.scene(), x = s.tokens.find(t => t.id === a), y = s.tokens.find(t => t.id === b); return { sameCard: !!x.cardId && x.cardId === y.cardId, ext: x.ext !== y.ext }; }, [p1Tokens[0], p2TokenIds[0]]);
  check(independent2.sameCard && independent2.ext, '重复粘贴得到的副本彼此共享同一张角色卡引用（不重复存原文），扩展对象仍各自独立');
  await page.keyboard.press('Control+z');
  check((await info()).tokens.length === 5 && (await info()).shapes.length === 4, '撤销一次只移除最后一批粘贴');
  await page.keyboard.press('Control+y');
  check((await info()).tokens.length === 7 && (await info()).shapes.length === 6, '重做恢复最后一批粘贴');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2 && st.undo === 0 && st.clip.has, '两次撤销移除两批粘贴，回到复制前数据，剪贴板仍可继续使用');
  await clickMap(420, 650, { button: 'right' });
  await page.locator('.ctx-menu').waitFor();
  const blankMenu = (await page.locator('.ctx-menu').innerText()).replace(/\s+/g, ' ');
  check(blankMenu.includes('粘贴') && blankMenu.includes('适应窗口'), '有剪贴板内容时，空白处右键菜单提供“粘贴”：' + blankMenu);
  await page.locator('.ctx-menu .ctx-item:text-is("粘贴")').click();
  await frames();
  st = await info();
  check(st.tokens.length === 5 && st.shapes.length === 4 && st.undo === 1 && st.undoLabel === '粘贴所选对象', '通过空白处右键菜单也能粘贴整批对象');
  await page.keyboard.press('Control+z');
  await frames();
  check((await info()).tokens.length === 3 && (await info()).shapes.length === 2, '撤销右键菜单粘贴恢复源场景');

  console.log('\n剪切与粘贴');
  await dragMap(100, 100, 360, 360);
  const cut0 = await info();
  await page.keyboard.press('Control+x');
  await frames();
  let cut = await info();
  const cutOldIds = [fixture.t1, fixture.t2, fixture.area, fixture.terrain];
  check(cut.tokens.length === 1 && cut.tokens[0].id === fixture.t3 && cut.shapes.length === 0 && cut.selectedCount === 0,
    'Ctrl+X 一次移除整组四类来源对象（含混合棋子、形状、地形）');
  check(cut.undo === cut0.undo + 1 && cut.undoLabel === '剪切所选对象' && cut.clip.has && cut.clip.count === 4 && cut.clip.cutPending,
    '剪切只记一条历史，剪贴板保存快照并标记等待首次粘贴');
  await page.keyboard.press('Control+v');
  await frames();
  let back = await info();
  check(back.tokens.length === 3 && back.shapes.length === 2 && back.selectedCount === 4 && back.undo === cut.undo + 1 && back.undoLabel === '粘贴所选对象',
    '剪切后的首次粘贴还原整组对象并只记一条历史');
  check(back.selected.every(r => !cutOldIds.includes(r.slice(r.indexOf(':') + 1))) && !back.clip.cutPending,
    '粘贴生成新 ID 的独立对象，首次粘贴后剪贴板转为普通复制状态');
  const restoredT1 = findToken(back, back.selected.filter(r => r.startsWith('token:')).map(r => r.slice(6))[0]);
  const restoredT2 = findToken(back, back.selected.filter(r => r.startsWith('token:')).map(r => r.slice(6))[1]);
  const restoredArea = findShape(back, back.selected.filter(r => r.startsWith('shape:')).map(r => r.slice(6))[0]);
  const restoredTer = findShape(back, back.selected.filter(r => r.startsWith('shape:')).map(r => r.slice(6))[1]);
  check(restoredT1.x === 160 && restoredT1.y === 160 && restoredT2.x === 288 && restoredT2.y === 160
    && restoredArea.x === 128 && restoredArea.y === 256 && restoredTer.x === 224 && restoredTer.y === 256
    && restoredT1.name === '甲' && restoredT1.data.hpCurrent === 20 && restoredT1.card.text === '甲\nHP 20\nMP 5\nSP 3',
    '剪切后的首次粘贴严格回到原地图坐标，并保留对象属性与角色卡');
  check(restoredArea.rotation === 1 && near(restoredArea.style.fillOpacity, 0.6) && restoredTer.style.fill === '#2266aa'
    && JSON.stringify(restoredTer.cells) === JSON.stringify([0, 0]), '剪切粘贴保留形状样式、旋转与地形数据');
  await page.keyboard.press('Control+z');
  st = await info();
  check(st.tokens.length === 1 && st.shapes.length === 0 && st.undoLabel === '剪切所选对象', '撤销粘贴先回到剪切后的状态');
  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2 && sortedIds(st.tokens).join() === [fixture.t1, fixture.t2, fixture.t3].sort().join()
    && sortedIds(st.shapes).join() === [fixture.area, fixture.terrain].sort().join(), '再撤销剪切，整批原始对象连同原 ID 一起恢复');
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+y');
  await frames();
  st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2 && !st.tokens.some(t => t.id === fixture.t1) && !st.shapes.some(x => x.id === fixture.area),
    '连续两次重做整批执行剪切和粘贴，得到粘贴时生成的新 ID 对象');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(st.tokens.some(t => t.id === fixture.t1) && st.shapes.some(x => x.id === fixture.area) && st.tokens.length === 3 && st.shapes.length === 2,
    '再次两次撤销回到原始对象，准备跨场景测试');

  await dragMap(100, 100, 360, 360);
  const del0 = await info();
  await page.keyboard.press('Delete');
  await frames();
  st = await info();
  check(st.tokens.length === 1 && st.tokens[0].id === fixture.t3 && st.shapes.length === 0 && st.selectedCount === 0
    && st.undo === del0.undo + 1 && st.undoLabel === '删除所选对象', 'Delete 一次删除多选中的全部棋子、形状和地形，只记一条历史');
  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2 && sortedIds(st.tokens).join() === [fixture.t1, fixture.t2, fixture.t3].sort().join()
    && sortedIds(st.shapes).join() === [fixture.area, fixture.terrain].sort().join(), '一次 Ctrl+Z 恢复整批批量删除的对象');

  console.log('\n跨场景粘贴与临时剪贴板生命周期');
  await dragMap(100, 100, 360, 360);
  await page.keyboard.press('Control+c');
  const cross0 = await info();
  const target = await ev(() => { __tmw.actions.addScene(); return { sceneId: __tmw.scene().id }; });
  st = await info();
  check(target.sceneId !== fixture.scene && st.sceneId === target.sceneId && st.tokens.length === 0 && st.shapes.length === 0
    && st.selectedCount === 0 && st.clip.has, '同一工程内新建并切换到空场景后选区清空，剪贴板仍保留');
  const beforeCrossPaste = await info();
  await page.keyboard.press('Control+v');
  await frames();
  st = await info();
  check(st.tokens.length === 2 && st.shapes.length === 2 && st.selectedCount === 4 && st.undo === beforeCrossPaste.undo + 1,
    '在新场景 Ctrl+V 成功粘贴整组混合对象');
  const crossT1 = findToken(st, st.selected.filter(r => r.startsWith('token:')).map(r => r.slice(6))[0]);
  const crossArea = findShape(st, st.selected.filter(r => r.startsWith('shape:')).map(r => r.slice(6))[0]);
  check(crossT1.name === '甲' && crossT1.card.text === '甲\nHP 20\nMP 5\nSP 3' && crossArea.rotation === 1
    && crossArea.templateId === 'tpl_builtin_square' && st.selected.every(r => !origIds.includes(r.slice(r.indexOf(':') + 1))), '跨场景粘贴保留完整数据，并共享工程级模板引用');
  check(crossT1.x - crossArea.x === 32 && crossArea.x !== 128, '跨场景粘贴保持组内相对布局，并放在目标场景当前视口附近');
  // 直接比较两个场景里的角色卡引用：跨场景粘贴共享同一张工程级卡库条目。
  const crossRef = await ev(([srcScene, srcToken, dstToken]) => {
    const A = __tmw, p = A.project(), a = p.scenes.find(s => s.id === srcScene).tokens.find(t => t.id === srcToken);
    const b = __tmw.scene().tokens.find(t => t.id === dstToken);
    const ca = A.Schema.cardOfToken(p, a), cb = A.Schema.cardOfToken(p, b);
    return { sameRef: !!a.cardId && a.cardId === b.cardId, sameObject: !!ca && ca === cb, cards: Object.keys(p.cards).length };
  }, [fixture.scene, fixture.t1, crossT1.id]);
  check(crossRef.sameRef && crossRef.sameObject && crossRef.cards === 1, '跨场景粘贴共享源场景同一张工程级角色卡（同一 cardId 与卡库条目），不重复存原文');
  await ev(id => __tmw.switchScene(id), fixture.scene);
  st = await info();
  check(st.selectedCount === 0 && st.clip.has, '切回源场景后选区清空，剪贴板在同一工程内仍有效');
  const beforeBackPaste = await info();
  await page.keyboard.press('Control+v');
  await frames();
  st = await info();
  check(st.tokens.length === 5 && st.shapes.length === 4 && st.undo === beforeBackPaste.undo + 1 && st.clip.pasteCount > 0, '切回源场景仍可继续粘贴快照');
  await page.keyboard.press('Control+z');
  await frames();
  st = await info();
  check(st.tokens.length === 3 && st.shapes.length === 2, '撤销跨回源的粘贴，恢复源场景');

  console.log('\n失效引用会整批拒绝粘贴');
  const depTpl = 'tpl_dep_test';
  const depShape = await ev(id => {
    const A = __tmw;
    A.actions.addTemplate({ id: id, name: '临时依赖形状', builtIn: false, generator: null, params: null, cells: [0, 0, 1, 0], cols: 2, rows: 1, meta: {}, ext: {} });
    const s = A.actions.addShape(id, null, 800, 600, 0);
    A.History.clear(); A.select('shape', s.id); A.changed();
    return s.id;
  }, depTpl);
  await page.keyboard.press('Control+c');
  await ev(id => { __tmw.actions.deleteTemplate(id); }, depTpl);   // 不等待内部确认框，下一步用真实按钮确认
  await page.locator('#modal-root .modal').waitFor();
  await page.locator('#modal-root .modal .modal-foot button:text-is("删除")').click();
  await page.waitForFunction(id => !__tmw.project().shapeLibrary.some(t => t.id === id), depTpl);
  await frames();
  const noTpl = await info();
  check(noTpl.shapes.every(x => x.id !== depShape) && noTpl.clip.has, '模板删除后关联形状被移除，但剪贴板仍保留复制时的快照');
  await page.keyboard.press('Control+v');
  await frames();
  st = await info();
  check(st.tokens.length === noTpl.tokens.length && st.shapes.length === noTpl.shapes.length && st.undo === noTpl.undo && st.toast.includes('模板已不存在'),
    '形状模板已删除时粘贴给出原因，不插入任何对象，也不留下半批数据或历史');
  await page.keyboard.press('Control+z');
  await frames();
  check((await info()).shapes.some(x => x.id === depShape), '撤销删除模板可恢复模板形状，剪贴板内容未损坏');

  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.values(__tmw.project().assets).some(a => a.kind === 'token'));
  const imageToken = await ev(() => {
    const A = __tmw, asset = Object.values(A.project().assets).find(a => a.kind === 'token');
    const t = A.actions.addToken({ name: '图片棋子', assetId: asset.id, x: 960, y: 160 });
    A.History.clear(); A.select('token', t.id); A.changed();
    return { id: t.id, assetId: asset.id };
  });
  await page.keyboard.press('Control+c');
  await ev(id => { __tmw.actions.deleteAsset(id); }, imageToken.assetId);
  await page.locator('#modal-root .modal').waitFor();
  await page.locator('#modal-root .modal .modal-foot button:text-is("删除")').click();
  await page.waitForFunction(id => !__tmw.project().assets[id], imageToken.assetId);
  await frames();
  const noAsset = await info();
  check(!noAsset.tokens.find(t => t.id === imageToken.id).assetId && noAsset.clip.has, '素材删除后原图片棋子移除引用，剪贴板仍持有原素材 ID');
  await page.keyboard.press('Control+v');
  await frames();
  st = await info();
  check(st.tokens.length === noAsset.tokens.length && st.shapes.length === noAsset.shapes.length && st.undo === noAsset.undo && st.toast.includes('图片素材已不存在'),
    '图片素材已删除时粘贴整批取消并明确提示，不改动场景和历史');

  console.log('\n快捷键登记与切换工程清理剪贴板');
  const keyInfo = await ev(() => ({
    text: __tmw.Keys.list().map(g => g.group + '：' + g.items.map(i => i.keys.join('/') + ' ' + i.label).join(' | ')).join('\n'),
    combos: __tmw.Keys.bindings.map(b => b.combos)
  }));
  const combos = keyInfo.combos.flat();
  check(['Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+D'].every(c => combos.includes(c)),
    '默认快捷键登记了撤销、两种重做、复制、剪切、粘贴和创建副本');
  check(keyInfo.text.includes('Ctrl+Z 撤销') && keyInfo.text.includes('Ctrl+Y/Ctrl+Shift+Z 重做') && keyInfo.text.includes('Ctrl+C 复制'), '快捷键说明面板会列出新增的编辑快捷键');
  const mouseHint = await ev(() => {
    const group = __tmw.Keys.list().find(g => g.group === '鼠标');
    return group ? { group: group.group, items: group.items, bindingIds: __tmw.Keys.bindings.map(b => b.id) } : null;
  });
  const mouseMid = mouseHint && mouseHint.items.find(i => i.id === 'mouse-middle-pan');
  const mouseForce = mouseHint && mouseHint.items.find(i => i.id === 'mouse-force-marquee');
  check(mouseHint && mouseHint.items.length === 2 && mouseMid && mouseMid.keys.join('/') === '鼠标中键'
    && mouseMid.label === '按住拖动平移地图视角' && !mouseHint.bindingIds.includes('mouse-middle-pan'),
    '快捷键说明数据在“鼠标”分组列出鼠标中键：按住拖动平移地图视角；它不是键盘事件，不占用 Keys.bindings');
  check(mouseForce && mouseForce.keys.join('/') === 'Ctrl+左键拖动'
    && mouseForce.label === '选择工具下从任意位置必定框选（macOS 用 ⌘）' && !mouseHint.bindingIds.includes('mouse-force-marquee'),
    '快捷键说明数据同时列出 Ctrl+左键拖动的必定框选手势，且不占用键盘快捷键登记');
  await page.click('#btn-keys');
  await page.locator('#modal-root .modal').waitFor();
  const helpText = (await page.locator('#modal-root .modal').innerText()).replace(/\s+/g, ' ');
  check(helpText.includes('Ctrl+Z') && helpText.includes('Ctrl+Y') && helpText.includes('Ctrl+C') && helpText.includes('Ctrl+V'), '顶栏“快捷键”弹窗实际显示这些组合键');
  const mouseHelpRows = await ev(() => {
    const groups = Array.from(document.querySelectorAll('#modal-root .modal .keys-group'));
    const out = [];
    for (const g of groups) {
      for (const tr of Array.from(g.querySelectorAll('.keys-table tr'))) {
        const keys = Array.from(tr.querySelectorAll('kbd')).map(k => k.textContent);
        if (keys.includes('鼠标中键') || keys.includes('Ctrl+左键拖动')) out.push({ group: g.querySelector('.keys-group-title').textContent, keys, label: tr.lastElementChild.textContent });
      }
    }
    return out;
  });
  const mouseHelpRow = mouseHelpRows.find(r => r.keys.includes('鼠标中键'));
  const forceHelpRow = mouseHelpRows.find(r => r.keys.includes('Ctrl+左键拖动'));
  check(mouseHelpRow && mouseHelpRow.group === '鼠标' && mouseHelpRow.keys.length === 1 && mouseHelpRow.label === '按住拖动平移地图视角',
    '快捷键弹窗实际显示“鼠标中键 → 按住拖动平移地图视角”，与 Esc / Ctrl+Z 等同样是两列的快捷键表格式');
  check(forceHelpRow && forceHelpRow.group === '鼠标' && forceHelpRow.label === '选择工具下从任意位置必定框选（macOS 用 ⌘）',
    '快捷键弹窗实际显示“Ctrl+左键拖动 → 从任意位置必定框选”');
  await page.keyboard.press('Escape');
  check((await page.locator('#modal-root .modal').count()) === 0, 'Esc 可关闭快捷键说明弹窗');
  check((await info()).clip.has, '打开快捷键弹窗不破坏剪贴板');

  const oldProj = (await info()).projectId;
  await page.locator('#left button:text-is("新建工程")').click();
  await page.waitForTimeout(300);
  st = await info();
  check(st.projectId !== oldProj && st.tokens.length === 0 && st.shapes.length === 0 && !st.clip.has, '切换到另一工程后剪贴板失效');
  const new0 = await info();
  await page.keyboard.press('Control+v');
  await frames();
  st = await info();
  check(st.tokens.length === new0.tokens.length && st.shapes.length === new0.shapes.length && st.undo === new0.undo, '新工程中 Ctrl+V 不会带入旧工程的剪贴板对象');

  console.log('\n截图只保留战场范围');
  const shotFix = await ev(() => {
    const A = __tmw, a = A.actions, ext = A.worldExtent(A.scene());
    const inside = a.addToken({ name: '场内', x: 200, y: 200, color: '#00ff00' });
    const outside = a.addToken({ name: '场外', x: ext.w + 40, y: 200, color: '#ff00ff' });
    const farShape = a.addShape('tpl_builtin_square', { size: 1 }, ext.w + 20, 300, 0);
    a.updateShape(farShape.id, { style: { fill: '#ffff00', border: false } }, '设置场外形状');
    const bottomTerrain = a.addTerrain({ name: '右下地形', x: ext.w - 64, y: ext.h - 64, cols: 1, rows: 1, texture: null, fill: '#00ffff' });
    A.select(null, null, { source: 'canvas' });
    A.Render.cam.scale = 0.8; A.Render.cam.tx = 0; A.Render.cam.ty = 0;
    A.Render.requestDraw(); A.UI.updateZoom();
    return { ext, inside: inside.id, outside: outside.id, farShape: farShape.id, bottomTerrain: bottomTerrain.id };
  });
  const planShot = await ev(() => {
    const A = __tmw, p = A.Render.capturePlan(A.scene());
    return { x: p.bounds.x, y: p.bounds.y, w: p.bounds.w, h: p.bounds.h, scale: p.scale, dpr: p.dpr,
      outW: p.outW, outH: p.outH, width: p.width, height: p.height };
  });
  const expectedShotW = Math.round(shotFix.ext.w * 0.8 * planShot.dpr), expectedShotH = Math.round(shotFix.ext.h * 0.8 * planShot.dpr);
  check(planShot.x === 0 && planShot.y === 0 && planShot.w === shotFix.ext.w && planShot.h === shotFix.ext.h,
    '截图边界严格等于战场 ' + shotFix.ext.w + '×' + shotFix.ext.h + '，不因场外棋子或形状扩大');
  check(planShot.scale === 0.8 && planShot.outW === expectedShotW && planShot.outH === expectedShotH
    && planShot.width === planShot.outW / planShot.dpr && planShot.height === planShot.outH / planShot.dpr,
    '截图输出尺寸只按战场尺寸 × 缩放 × 设备像素比四舍五入：' + planShot.outW + '×' + planShot.outH + '（不是含场外对象的更大画布）');
  const shotPixels = await ev(async (ext) => {
    const A = __tmw, plan = A.Render.capturePlan(A.scene()), r = await A.Render.renderCapture(plan);
    const ctx = r.canvas.getContext('2d');
    const at = (mx, my, dx, dy) => Array.from(ctx.getImageData(Math.round(mx * plan.scale * plan.dpr + (dx || 0)), Math.round(my * plan.scale * plan.dpr + (dy || 0)), 1, 1).data);
    return { width: r.canvas.width, height: r.canvas.height, inside: at(200, 200), bottom: at(ext.w - 32, ext.h - 32),
      nearRightEdge: at(ext.w - 6, 200) };
  }, shotFix.ext);
  check(shotPixels.width === planShot.outW && shotPixels.height === planShot.outH && shotPixels.inside[1] > 200 && shotPixels.inside[2] < 60,
    '截图实际画布与计划尺寸一致，并正常包含战场左上方的场内棋子');
  check(shotPixels.bottom[1] > 180 && shotPixels.bottom[2] > 180, '战场右下角的地形仍完整出现在截图中，说明画面覆盖整个战场');
  check(shotPixels.nearRightEdge[0] === 32 && shotPixels.nearRightEdge[1] === 36 && shotPixels.nearRightEdge[2] === 46,
    '紧靠右边界处的场外棋子和形状像素没有进入截图，边缘只有战场背景');
  const offStillInEditor = await ev(id => {
    const A = __tmw, t = A.findToken(id), hit = A.hitTest(t.base.x, t.base.y);
    return !!(hit && hit.type === 'token' && hit.id === id);
  }, shotFix.outside);
  check(!!offStillInEditor, '截图裁剪只作用于输出图片：主画布仍可看到、点击和移回战场外对象');

  console.log('\n多选批量锁定 / 解锁');
  const lockFix = await ev((insideId) => {
    const A = __tmw, a = A.actions;
    const t2 = a.addToken({ name: '锁定乙', x: 320, y: 200, color: '#e0a040' });
    const area = a.addShape('tpl_builtin_square', { size: 1 }, 256, 320, 0);
    A.History.clear();
    A.setSelection([{ type: 'token', id: insideId }, { type: 'token', id: t2.id }, { type: 'shape', id: area.id }], { source: 'canvas' });
    A.changed();
    return { t1: insideId, t2: t2.id, area: area.id };
  }, shotFix.inside);
  await frames();
  const rightLock = () => page.locator('#right .section-actions button:text-is("锁定")');
  const rightUnlock = () => page.locator('#right .section-actions button:text-is("解锁")');
  const openGroupMenu = async () => {
    const p = await mapToPage(200, 200);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.locator('.ctx-menu').waitFor();
  };
  const lockStates = (s) => [findToken(s, lockFix.t1).locked, findToken(s, lockFix.t2).locked, findShape(s, lockFix.area).locked];
  const allSelected = (s) => sameSet(s.selected, ['token:' + lockFix.t1, 'token:' + lockFix.t2, 'shape:' + lockFix.area]);
  const batchLock0 = await info();
  check((await rightLock().count()) === 1 && (await rightUnlock().count()) === 1
    && !(await rightLock().isDisabled()) && (await rightUnlock().isDisabled()),
    '多选右侧“选区”同时提供“锁定”“解锁”，全未锁定时仅“锁定”可用');
  await openGroupMenu();
  check((await page.locator('.ctx-menu .ctx-item:text-is("锁定")').count()) === 1
    && (await page.locator('.ctx-menu .ctx-item:text-is("解锁")').count()) === 1
    && !(await page.locator('.ctx-menu .ctx-item:text-is("锁定")').isDisabled())
    && (await page.locator('.ctx-menu .ctx-item:text-is("解锁")').isDisabled()),
    '多选右键菜单同样提供两条命令，并按当前状态禁用无可执行对象的命令');
  await page.keyboard.press('Escape');

  await rightLock().click();
  await frames();
  let lockStateInfo = await info();
  check(lockStates(lockStateInfo).every(Boolean) && lockStateInfo.undo === batchLock0.undo + 1 && lockStateInfo.undoLabel === '锁定所选对象'
    && allSelected(lockStateInfo) && lockStateInfo.toast.includes('已锁定 3 个对象'),
  '右侧“锁定”一次锁定混合选区全部三个对象，保留选区并只记一条历史');
  check((await rightLock().isDisabled()) && !(await rightUnlock().isDisabled()), '全部锁定后“锁定”禁用、“解锁”可用，面板状态原地同步');
  const serializedLocks = await ev((ids) => {
    const A = __tmw, p = A.Schema.deserialize(A.Schema.serialize(A.project())), s = p.scenes.find(x => x.id === A.scene().id);
    return {
      t1: s.tokens.find(t => t.id === ids.t1).base.locked, t2: s.tokens.find(t => t.id === ids.t2).base.locked,
      area: s.shapes.find(x => x.id === ids.area).locked
    };
  }, lockFix);
  check(serializedLocks.t1 && serializedLocks.t2 && serializedLocks.area, '批量锁定后的状态经工程序列化往返保留');

  const lockedPositions = await info();
  await dragMap(200, 200, 232, 232);
  lockStateInfo = await info();
  check(findToken(lockStateInfo, lockFix.t1).x === findToken(lockedPositions, lockFix.t1).x
    && findToken(lockStateInfo, lockFix.t2).x === findToken(lockedPositions, lockFix.t2).x
    && findShape(lockStateInfo, lockFix.area).x === findShape(lockedPositions, lockFix.area).x
    && lockStateInfo.undo === lockedPositions.undo && lockStateInfo.toast.includes('锁定'),
  '批量锁定后仍保留选区，但整组拖动被拦下且不新增历史');

  await page.keyboard.press('Control+z');
  await frames();
  let lockUndo = await info();
  check(lockStates(lockUndo).every(v => !v) && lockUndo.undo === batchLock0.undo && allSelected(lockUndo),
    '一次撤销恢复批量锁定前的全部状态并保留选区');
  await page.keyboard.press('Control+y');
  await frames();
  check(lockStates(await info()).every(Boolean), '一次重做再次锁定整批对象');
  await page.keyboard.press('Control+z');
  await frames();

  await ev((ids) => {
    const A = __tmw;
    A.actions.updateToken(ids.t2, 'base', { locked: true }, '锁定棋子');
    A.actions.updateShape(ids.area, { locked: true }, '锁定形状');
    A.History.clear();
    A.changed();
  }, lockFix);
  await frames();
  let mixedInfo = await info();
  check(lockStates(mixedInfo).join() === 'false,true,true' && (await rightLock().isEnabled()) && (await rightUnlock().isEnabled()),
    '混合锁定状态同时启用“锁定”和“解锁”');
  await openGroupMenu();
  await page.locator('.ctx-menu .ctx-item:text-is("锁定")').click();
  await frames();
  lockStateInfo = await info();
  check(lockStates(lockStateInfo).every(Boolean) && lockStateInfo.undo === 1 && lockStateInfo.undoLabel === '锁定所选对象',
    '混合选区从右键菜单执行“锁定”只补齐尚未锁定的对象');
  await page.keyboard.press('Control+z');
  await frames();
  check(lockStates(await info()).join() === 'false,true,true', '撤销混合选区锁定只还原本次改动的成员，原本已锁定的仍锁定');
  await openGroupMenu();
  await page.locator('.ctx-menu .ctx-item:text-is("解锁")').click();
  await frames();
  lockStateInfo = await info();
  check(lockStates(lockStateInfo).every(v => !v) && lockStateInfo.undo === 1 && lockStateInfo.undoLabel === '解锁所选对象' && allSelected(lockStateInfo),
    '混合选区执行“解锁”只解除原先锁定的对象，其余成员不受影响，并记一条历史');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await frames();
  check(lockStates(await info()).every(v => !v), '混合选区的批量解锁可撤销并完整重做');
  const noopLock0 = await info();
  await ev(() => __tmw.UI.setSelectionLocked(false));
  const noopLock1 = await info();
  check(noopLock1.undo === noopLock0.undo && lockStates(noopLock1).every(v => !v) && noopLock1.toast.includes('没有已锁定'),
    '没有可解锁对象时不写历史，只提示原因');

  console.log('\n棋子填充 / 边框透明度：数据与面板');
  const opacityDefaults = await ev(() => {
    const A = __tmw, fresh = A.Schema.newToken({}).base;
    const legacy = A.Schema.deserialize(A.Schema.serialize(A.project()));
    legacy.scenes.forEach(s => s.tokens.forEach(t => { delete t.base.fillOpacity; delete t.base.borderOpacity; }));
    A.Schema.normalize(legacy);
    const old = legacy.scenes[0].tokens.map(t => [t.base.fillOpacity, t.base.borderOpacity]);
    const bad = A.Schema.deserialize(A.Schema.serialize(A.project()));
    bad.scenes[0].tokens[0].base.fillOpacity = -2;
    bad.scenes[0].tokens[0].base.borderOpacity = 7;
    bad.scenes[0].tokens[1].base.fillOpacity = '0.4';
    bad.scenes[0].tokens[1].base.borderOpacity = null;
    A.Schema.normalize(bad);
    return {
      fresh: [fresh.fillOpacity, fresh.borderOpacity], old: old,
      clamped: [bad.scenes[0].tokens[0].base.fillOpacity, bad.scenes[0].tokens[0].base.borderOpacity],
      fallback: [bad.scenes[0].tokens[1].base.fillOpacity, bad.scenes[0].tokens[1].base.borderOpacity]
    };
  });
  check(opacityDefaults.fresh.join() === '1,1' && opacityDefaults.old.every(v => v.join() === '1,1'),
    '新棋子默认填充、边框均 100% 不透明；旧工程缺字段时归一化补 100%，不改变原外观');
  check(opacityDefaults.clamped.join() === '0,1' && opacityDefaults.fallback.join() === '1,1',
    '导入的越界透明度收敛到 0%～100%，非法值按 100% 处理');

  await ev((id) => {
    const A = __tmw;
    A.select('token', id, { source: 'canvas' });
    A.History.clear();
    A.changed();
  }, lockFix.t1);
  await frames();
  const opacityControls = await ev(() => {
    const read = (id) => {
      const el = document.getElementById(id), box = el && el.closest('label'), label = box && box.querySelector('.field-label');
      return el ? { value: el.value, min: el.min, max: el.max, step: el.step, type: el.type, label: label && label.textContent } : null;
    };
    return { fill: read('token-fill-opacity'), border: read('token-border-opacity') };
  });
  check(opacityControls.fill && opacityControls.border
    && opacityControls.fill.type === 'range' && opacityControls.border.type === 'range'
    && opacityControls.fill.min === '0' && opacityControls.fill.max === '1' && opacityControls.fill.step === '0.05'
    && opacityControls.border.min === '0' && opacityControls.border.max === '1' && opacityControls.border.step === '0.05'
    && opacityControls.fill.value === '1' && opacityControls.border.value === '1'
    && opacityControls.fill.label === '填充透明度 100%' && opacityControls.border.label === '边框透明度 100%',
  '单枚棋子面板提供独立的填充 / 边框透明度滑块，范围 0～100%（5% 一格），默认均 100%');

  const setRange = async (selector, value) => {
    await page.locator(selector).evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await frames();
  };
  let opacity0 = await info(), token0 = findToken(opacity0, lockFix.t1);
  await setRange('#token-fill-opacity', 0.5);
  let opacity1 = await info(), token1 = findToken(opacity1, lockFix.t1);
  check(near(token1.fillOpacity, 0.5) && token1.borderOpacity === 1 && token1.color === token0.color && token1.borderColor === token0.borderColor
    && opacity1.undo === opacity0.undo + 1 && opacity1.undoLabel === '修改棋子填充透明度',
  '调低填充透明度只改填充值，不改变边框、颜色，并记一条可撤销的修改');
  const fillLabel = await page.locator('#right label.field:has(#token-fill-opacity) .field-label').innerText();
  check(fillLabel === '填充透明度 50%', '拖动后标签实时显示 50%');
  await page.keyboard.press('Control+z');
  await frames();
  check(findToken(await info(), lockFix.t1).fillOpacity === 1, '撤销恢复填充 100% 不透明');
  await page.keyboard.press('Control+y');
  await frames();
  check(near(findToken(await info(), lockFix.t1).fillOpacity, 0.5), '重做恢复填充 50%');
  await page.waitForTimeout(1600);
  await setRange('#token-border-opacity', 0.25);
  let opacity2 = await info(), token2 = findToken(opacity2, lockFix.t1);
  check(near(token2.fillOpacity, 0.5) && near(token2.borderOpacity, 0.25) && opacity2.undo === opacity1.undo + 1
    && opacity2.undoLabel === '修改棋子边框透明度',
  '边框透明度独立于填充设置，两值分别保存并各自进入撤销历史');
  await page.keyboard.press('Control+z');
  await frames();
  let opacityUndo = await info();
  check(near(findToken(opacityUndo, lockFix.t1).fillOpacity, 0.5) && findToken(opacityUndo, lockFix.t1).borderOpacity === 1,
    '撤销边框透明度只恢复边框，保留已有填充透明度');
  await page.keyboard.press('Control+y');
  await frames();

  await ev((id) => {
    const A = __tmw;
    A.actions.updateToken(id, 'base', { color: '#123456', borderColor: '#abcdef' }, '修改棋子颜色');
    A.actions.setTokenFaction(id, 'fac_enemy');
  }, lockFix.t1);
  await frames();
  let styled = await info(), styledToken = findToken(styled, lockFix.t1);
  check(near(styledToken.fillOpacity, 0.5) && near(styledToken.borderOpacity, 0.25) && styledToken.borderColor === '#e74c3c',
    '改填充 / 边缘颜色或切换阵营只重设对应外观，不重置两个透明度');

  const imageOpacity = await ev(() => {
    const A = __tmw, a = A.actions;
    const c = document.createElement('canvas'); c.width = 2; c.height = 2;
    const g = c.getContext('2d'); g.fillStyle = '#0088ff'; g.fillRect(0, 0, 2, 2);
    const aid = 'as_opacity_' + Date.now();
    const asset = { id: aid, name: '透明度测试图', mime: 'image/png', w: 2, h: 2, dataUrl: c.toDataURL('image/png'), kind: 'token' };
    A.History.tx('导入测试素材').set(['assets', aid], asset).commit();
    const t = a.addToken({ name: '图片透明测试', x: 600, y: 400, assetId: aid, color: '#123456', borderColor: '#abcdef', shape: 'square' });
    a.updateToken(t.id, 'base', { fillOpacity: 0.4, borderOpacity: 0.6 }, '设置图片棋子透明度');
    A.History.clear();
    A.select('token', t.id, { source: 'canvas' });
    A.changed();
    return { id: t.id, assetId: aid };
  });
  await page.waitForFunction((aid) => {
    const e = __tmw.Render.image(__tmw.project().assets[aid]);
    return e.ready || e.error;
  }, imageOpacity.assetId);
  let imageInfo = await info(), imageStyleToken = findToken(imageInfo, imageOpacity.id);
  check(imageStyleToken.assetId === imageOpacity.assetId && near(imageStyleToken.fillOpacity, 0.4) && near(imageStyleToken.borderOpacity, 0.6),
    '图片棋子同样保存独立的填充 / 边框透明度');
  await ev(({ id, assetId }) => {
    const A = __tmw;
    A.actions.updateToken(id, 'base', { assetId: null }, '移除棋子图片');
    A.actions.updateToken(id, 'base', { assetId: assetId }, '恢复棋子图片');
  }, { id: imageOpacity.id, assetId: imageOpacity.assetId });
  await frames();
  imageInfo = await info(); imageStyleToken = findToken(imageInfo, imageOpacity.id);
  check(imageStyleToken.assetId === imageOpacity.assetId && near(imageStyleToken.fillOpacity, 0.4) && near(imageStyleToken.borderOpacity, 0.6),
    '移除或重新设置图片不重置图片棋子的透明度');
  const imageSnapshot = await ev((id) => {
    const A = __tmw;
    A.Clipboard.copySelection();
    const t = A.Clipboard.data && A.Clipboard.data.tokens.find(x => x.id === id);
    return t ? { fill: t.base.fillOpacity, border: t.base.borderOpacity, assetId: t.base.assetId } : null;
  }, imageOpacity.id);
  check(imageSnapshot && near(imageSnapshot.fill, 0.4) && near(imageSnapshot.border, 0.6) && imageSnapshot.assetId === imageOpacity.assetId,
    '复制快照深拷贝图片棋子的两个透明度');
  const pastedOpacity = await ev(() => {
    const A = __tmw;
    A.Clipboard.paste();
    const t = A.selectedItems()[0].item;
    return { id: t.id, fill: t.base.fillOpacity, border: t.base.borderOpacity, assetId: t.base.assetId, count: A.scene().tokens.length };
  });
  check(pastedOpacity.id !== imageOpacity.id && near(pastedOpacity.fill, 0.4) && near(pastedOpacity.border, 0.6) && pastedOpacity.assetId === imageOpacity.assetId,
    '粘贴出的图片棋子带独立的相同透明度值，不共享样式对象');
  const opacityRoundtrip = await ev((id) => {
    const A = __tmw, p = A.Schema.deserialize(A.Schema.serialize(A.project()));
    const t = p.scenes.find(s => s.id === A.scene().id).tokens.find(x => x.id === id);
    return t ? [t.base.fillOpacity, t.base.borderOpacity] : null;
  }, imageOpacity.id);
  check(opacityRoundtrip && near(opacityRoundtrip[0], 0.4) && near(opacityRoundtrip[1], 0.6), '两个透明度随工程序列化往返保留');

  console.log('\n副本编号：当前场景同名家族取最小空闲编号');
  const namingFix = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene();
    const t1 = a.addToken({ name: '甲', x: 160, y: 160 });
    const t2 = a.addToken({ name: '甲', x: 288, y: 160 });
    const sh = a.addShape('tpl_builtin_square', { size: 1 }, 128, 256, 0);
    a.updateShape(sh.id, { name: '甲' }, '设置名称');
    const tr = a.addTerrain({ name: '甲', x: 224, y: 256, cols: 1, rows: 1, texture: null, fill: '#2266aa' });
    const legacy = a.addToken({ name: '法师 副本', x: 480, y: 160 });
    const nested = a.addToken({ name: '旧甲 副本 副本', x: 480, y: 224 });
    const manual = a.addToken({ name: '弓手 副本2', x: 480, y: 288 });
    const prefix = a.addToken({ name: '副本队长', x: 480, y: 352 });
    const guards = [
      a.addToken({ name: '卫', x: 160, y: 352 }).id,
      a.addToken({ name: '卫', x: 288, y: 352 }).id
    ];
    A.History.clear(); A.select(null, null, { source: 'canvas' }); A.changed();
    return { sceneId: s.id, t1: t1.id, t2: t2.id, sh: sh.id, tr: tr.id, legacy: legacy.id, nested: nested.id,
      manual: manual.id, prefix: prefix.id, guards: guards };
  });
  const duplicateObject = (type, id) => ev(({ type, id }) => {
    const A = __tmw;
    if (type === 'token') A.actions.duplicateToken(id);
    else A.actions.duplicateShape(id);
    const item = A.selectedItems()[0].item;
    return { id: item.id, name: type === 'token' ? item.base.name : item.name };
  }, { type: type, id: id });

  const name1 = await duplicateObject('token', namingFix.t1);
  const name2 = await duplicateObject('token', namingFix.t2);
  const name3 = await duplicateObject('shape', namingFix.sh);
  const name4 = await duplicateObject('shape', namingFix.tr);
  check([name1.name, name2.name, name3.name, name4.name].join('|') === '甲 副本1|甲 副本2|甲 副本3|甲 副本4',
    '当前场景的棋子、形状、地形共用同名家族的编号，从 1 起依次占用；同名的两个原对象不互相占号');
  await ev(id => __tmw.actions.deleteToken(id), name2.id);
  const name2Again = await duplicateObject('token', namingFix.t1);
  check(name2Again.name === '甲 副本2', '删除编号 2 后再次创建副本，会补上最小空闲编号 2');
  const name5 = await duplicateObject('shape', name4.id);
  check(name5.name === '甲 副本5', '复制已经是“副本4”的对象不会叠加副本字样，而是得到该家族的下一个空闲编号');
  const batchNames = await ev(({ t1, sh }) => {
    const A = __tmw, s = A.scene(), tokensBefore = s.tokens.length, shapesBefore = s.shapes.length;
    A.setSelection([{ type: 'token', id: t1 }, { type: 'shape', id: sh }], { source: 'canvas' });
    A.actions.createCopies();
    return { tokens: s.tokens.slice(tokensBefore).map(t => t.base.name), shapes: s.shapes.slice(shapesBefore).map(x => x.name) };
  }, namingFix);
  check(batchNames.tokens.join('|') === '甲 副本6' && batchNames.shapes.join('|') === '甲 副本7',
    '多选同时创建副本会为跨类型的同名对象继续预留编号，不会生成同名副本');
  const guardNames = await ev(ids => {
    const A = __tmw, s = A.scene(), before = s.tokens.length;
    A.setSelection(ids.map(id => ({ type: 'token', id: id })), { source: 'canvas' });
    A.actions.createCopies();
    return s.tokens.slice(before).map(t => t.base.name);
  }, namingFix.guards);
  check(guardNames.join('|') === '卫 副本1|卫 副本2', '同批复制两个同名原对象时依次得到“副本1”“副本2”');

  const legacy1 = await duplicateObject('token', namingFix.legacy);
  const legacy2 = await duplicateObject('token', namingFix.legacy);
  const nestedCopy = await duplicateObject('token', namingFix.nested);
  const manual1 = await duplicateObject('token', namingFix.manual);
  const manual2 = await duplicateObject('token', namingFix.manual);
  const prefixCopy = await duplicateObject('token', namingFix.prefix);
  check(legacy1.name === '法师 副本1' && legacy2.name === '法师 副本2',
    '旧版名称“法师 副本”不迁移；以后复制从“法师 副本1”“法师 副本2”继续');
  check(nestedCopy.name === '旧甲 副本1', '已有多个旧版“副本”后缀的名称也能还原基础名，不再继续堆叠');
  check(manual1.name === '弓手 副本1' && manual2.name === '弓手 副本3',
    '人工起名“弓手 副本2”会被当作已占用编号；最小空闲为 1，补上两个编号后下一个是 3');
  check(prefixCopy.name === '副本队长 副本1', '“副本”出现在名称中间时不会误当作后缀，仍以完整原名编号');
  const keptNames = await ev(ids => {
    const A = __tmw;
    return { legacy: A.findToken(ids.legacy).base.name, nested: A.findToken(ids.nested).base.name,
      manual: A.findToken(ids.manual).base.name, prefix: A.findToken(ids.prefix).base.name };
  }, namingFix);
  check(keptNames.legacy === '法师 副本' && keptNames.nested === '旧甲 副本 副本'
    && keptNames.manual === '弓手 副本2' && keptNames.prefix === '副本队长',
    '编号只看当前已有名称作推导，不重命名任何已有对象，也不写隐藏编号字段');
  const otherSceneCopy = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const t = a.addToken({ name: '甲', x: 160, y: 160 });
    a.duplicateToken(t.id);
    return A.selectedItems()[0].item.base.name;
  });
  check(otherSceneCopy === '甲 副本1', '编号只在当前场景计算：另一个场景已有“甲 副本1…7”也不影响新场景从 1 开始');

  console.log('\n按住 Ctrl 从任意位置必定框选');
  const mqFix = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene();
    const terrain = a.addTerrain({ name: '框选地形', x: 128, y: 64, cols: 5, rows: 4, texture: null, fill: '#2266aa' });
    const ta = a.addToken({ name: '框选甲', x: 288, y: 160 });
    const tb = a.addToken({ name: '框选乙', x: 288, y: 224 });
    const tout = a.addToken({ name: '框选外', x: 448, y: 288 });
    const area = a.addShape('tpl_builtin_square', { size: 1 }, 256, 256, 0);
    A.state.ui.marqueeFilter = { token: true, area: true, terrain: false };
    if (A.Tools.currentId !== 'select') A.Tools.set('select'); else A.UI.renderToolOptions(true);
    A.History.clear(); A.select(null, null, { source: 'canvas' }); A.changed();
    return { terrain: terrain.id, ta: ta.id, tb: tb.id, tout: tout.id, area: area.id };
  });
  await frames();
  const mq0 = await info();
  const mqHits = ['token:' + mqFix.ta, 'token:' + mqFix.tb, 'shape:' + mqFix.area];
  const mqSelect = async (x0, y0, x1, y1, shift) => {
    const p0 = await mapToPage(x0, y0), p1 = await mapToPage(x1, y1);
    await page.keyboard.down('Control');
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(p0.x, p0.y);
    await page.mouse.down();
    await page.mouse.move(p1.x, p1.y, { steps: 8 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
    await frames();
  };

  const hover0 = await mapToPage(200, 100);
  await page.keyboard.down('Control');
  await page.mouse.move(hover0.x, hover0.y);
  const forceCursor = await page.locator('#map-canvas').evaluate(el => el.style.cursor);
  await page.keyboard.up('Control');
  check(forceCursor === 'crosshair', '选择工具下按住 Ctrl 悬停时显示十字光标，提示拖动会进入框选');

  // 从地形内部起手，拖到一半松开 Ctrl 仍继续框选；不移动地形或任何对象。
  // 终点比方形下沿（y=320）多出 16px：正好压在下沿上时，是否算“完整包住”取决于指针坐标的浮点舍入（容差只有 1e-6），窗口布局一变就会翻转。
  const midDrag = await mapToPage(400, 336), startDrag = await mapToPage(200, 100);
  await page.keyboard.down('Control');
  await page.mouse.move(startDrag.x, startDrag.y);
  await page.mouse.down();
  await page.mouse.move(startDrag.x + (midDrag.x - startDrag.x) * 0.45, startDrag.y + (midDrag.y - startDrag.y) * 0.45, { steps: 4 });
  await page.keyboard.up('Control');
  await page.mouse.move(midDrag.x, midDrag.y, { steps: 4 });
  await page.mouse.up();
  await frames();
  const mq1 = await info();
  check(sameSet(mq1.selected, mqHits) && !mq1.selected.includes('shape:' + mqFix.terrain)
    && mq1.undo === mq0.undo && findShape(mq1, mqFix.terrain).x === findShape(mq0, mqFix.terrain).x
    && findShape(mq1, mqFix.terrain).y === findShape(mq0, mqFix.terrain).y
    && mq1.tokens.every((t, i) => t.x === mq0.tokens[i].x && t.y === mq0.tokens[i].y)
    && mq1.cam.tx === mq0.cam.tx && mq1.cam.ty === mq0.cam.ty && mq1.cam.scale === mq0.cam.scale,
    '从地形上按住 Ctrl 拖动只框选：完整框内的棋子和形状被选中，未勾选的地形不入选，所有对象不动、镜头不动、不记历史；中途松开 Ctrl 仍继续框选');

  await clickMap(448, 288);
  await frames();
  check((await info()).selected.join() === 'token:' + mqFix.tout, '测试准备：先单选框外对象');
  await mqSelect(200, 100, 400, 336, false);
  check(sameSet((await info()).selected, mqHits), '不按 Shift 的 Ctrl 框选会替换原选区');
  await clickMap(448, 288);
  await frames();
  await mqSelect(200, 100, 400, 336, true);
  const mqShift = await info();
  check(sameSet(mqShift.selected, mqHits.concat(['token:' + mqFix.tout])) && mqShift.undo === mq0.undo,
    'Ctrl+Shift 拖动把框内的棋子和形状追加到原选区，保留框外的原选区');

  // 按住 Ctrl 但未拖动仍是普通点击：多选时点已选对象会收窄为它。
  await page.keyboard.down('Control');
  await clickMap(288, 224);
  await page.keyboard.up('Control');
  await frames();
  const mqClick = await info();
  check(mqClick.selected.join() === 'token:' + mqFix.tb && mqClick.undo === mq0.undo
    && findShape(mqClick, mqFix.terrain).x === findShape(mq0, mqFix.terrain).x,
    '按住 Ctrl 但不拖动仍是普通点击：不会清空或框选，也不会拖动对象');
  await clickMap(448, 288);
  await frames();
  const mqEsc0 = await info();
  const escStart = await mapToPage(200, 100), escEnd = await mapToPage(400, 336);
  await page.keyboard.down('Control');
  await page.mouse.move(escStart.x, escStart.y);
  await page.mouse.down();
  await page.mouse.move(escEnd.x, escEnd.y, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.keyboard.up('Control');
  await page.mouse.up();
  await frames();
  const mqEsc1 = await info();
  check(mqEsc1.selected.join() === mqEsc0.selected.join() && mqEsc1.undo === mqEsc0.undo
    && mqEsc1.cam.tx === mqEsc0.cam.tx && mqEsc1.cam.ty === mqEsc0.cam.ty
    && findShape(mqEsc1, mqFix.terrain).x === findShape(mqEsc0, mqFix.terrain).x,
    'Ctrl 框选过程中按 Esc 取消，恢复操作前选区，不移动对象或镜头、不记历史');

  // 普通起手后中途再按 Ctrl 不改变已开始的对象拖动。
  const normalStart = await mapToPage(288, 160), normalEnd = await mapToPage(352, 224);
  const beforeMidKey = await info();
  await page.mouse.move(normalStart.x, normalStart.y);
  await page.mouse.down();
  await page.mouse.move((normalStart.x + normalEnd.x) / 2, (normalStart.y + normalEnd.y) / 2, { steps: 3 });
  await page.keyboard.down('Control');
  await page.mouse.move(normalEnd.x, normalEnd.y, { steps: 4 });
  await page.keyboard.up('Control');
  await page.mouse.up();
  await frames();
  const afterMidKey = await info();
  check(findToken(afterMidKey, mqFix.ta).x !== findToken(beforeMidKey, mqFix.ta).x
    && afterMidKey.undo === beforeMidKey.undo + 1 && afterMidKey.undoLabel === '移动棋子',
    '正常按下对象后才按 Ctrl 不会把已开始的拖动切换成框选');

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
