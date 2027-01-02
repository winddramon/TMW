// 首版验收测试：按需求清单第七节的 15 步流程操作真实界面并断言。
// 运行：NODE_PATH=/usr/local/lib/node_modules node tests/acceptance.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
const ASSETS = path.resolve(__dirname, 'assets');
const TMP = path.resolve(__dirname, 'tmp');
const SHOTS = path.resolve(TMP, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const step = (n, msg) => console.log('\n步骤 ' + n + '：' + msg);
// 比较两个对象，返回第一处不同的路径和值（断言失败时用于定位）
const firstDiff = (a, b, p) => {
  p = p || '';
  if (a === b) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return p + '：' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b);
  const keys = Array.from(new Set(Object.keys(a).concat(Object.keys(b))));
  for (const k of keys) { const d = firstDiff(a[k], b[k], p + '.' + k); if (d) return d; }
  return null;
};

let browser = null;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => {
    const s = __tmw.scene();
    return {
      projId: __tmw.state.project.id, projName: __tmw.state.project.name,
      sceneId: s.id, sceneName: s.name, map: s.map, grid: s.grid,
      size: s.size,
      tokens: s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, x: t.base.x, y: t.base.y, assetId: t.base.assetId, data: t.data, locked: t.base.locked, z: t.base.z,
        shape: t.base.shape, color: t.base.color, edge: t.base.borderColor, sizeCells: t.base.sizeCells })),
      shapes: s.shapes.map(x => ({ id: x.id, templateId: x.templateId, name: x.name, x: x.x, y: x.y, fill: x.style.fill, rotation: x.rotation,
        kind: x.kind, texture: x.style.texture, cols: x.cols, rows: x.rows, cells: x.cells ? x.cells.length / 2 : null })),
      fog: { enabled: s.fog.enabled, cols: s.fog.cols, rows: s.fog.rows, covered: __tmw.Fog.coveredRatio(s.fog) },
      selection: __tmw.state.selection,
      undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, undoLabel: __tmw.History.undoLabel(),
      library: __tmw.state.project.shapeLibrary.map(t => ({ id: t.id, name: t.name, cols: t.cols, rows: t.rows, cells: t.cells })),
      scenes: __tmw.state.project.scenes.map(x => ({ id: x.id, name: x.name, tokens: x.tokens.length, shapes: x.shapes.length })),
      assets: Object.keys(__tmw.state.project.assets).length
    };
  });
  const field = (scope, label) => page.locator(scope + ' label.field:has(span.field-label:text-is("' + label + '"))').locator('input, textarea, select');
  const btn = (scope, text) => page.locator(scope + ' button:text-is("' + text + '")');
  const setNum = async (label, v) => { const f = field('#right', label); await f.fill(String(v)); await f.press('Enter'); };
  const mapToPage = (mx, my) => ev(([mx, my]) => {
    const r = document.getElementById('map-canvas').getBoundingClientRect();
    const s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const clickMap = async (mx, my, opts) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y, opts); };
  const dragMap = async (x0, y0, x1, y1, steps) => {
    steps = steps || 8;
    const a = await mapToPage(x0, y0), b = await mapToPage(x1, y1);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
    await page.mouse.up();
  };
  const fogCell = (cx, cy) => ev(([cx, cy]) => { const fg = __tmw.scene().fog; return fg.cells[cy * fg.cols + cx]; }, [cx, cy]);
  // “测量 / 指示”收在顶栏“指示”子菜单里：先点入口展开，再点菜单项；其它工具仍是顶栏独立按钮。
  const tool = async (id) => {
    if (id === 'measure' || id === 'ping') {
      await page.click('#tool-buttons .tool-menu-btn[data-menu="indicate"]');
      await page.click('#tool-menu-root .tool-submenu .tool-subitem[data-tool="' + id + '"]');
    } else {
      await page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
    }
  };
  const curTool = () => ev(() => __tmw.Tools.currentId);
  // 形状库：一级按钮在左侧面板，点击后弹出二级菜单；tplItem 定位二级菜单里的某个形状
  const shapeMenuBtn = (group) => page.locator('#left .shape-menu-btn[data-group="' + group + '"]');
  const openShapeMenu = async (group) => {
    if ((await shapeMenuBtn(group).getAttribute('aria-expanded')) !== 'true') await shapeMenuBtn(group).click();
  };
  const tplItem = (name) => page.locator('.shape-submenu .tpl-item:has(span.name:text-is("' + name + '"))');
  // 图层显示开关（左侧“显示”区）
  const viewToggle = async (label, on) => {
    const cb = page.locator('#left label.check:has(span:text-is("' + label + '")) input');
    if ((await cb.isChecked()) !== on) await cb.click();
  };
  const row = (id) => page.locator('#bottom-body tr[data-id="' + id + '"]');
  const rowOrder = () => ev(() => Array.from(document.querySelectorAll('#bottom-body tr[data-id]')).map(tr => tr.getAttribute('data-id')));
  // 素材库弹窗：侧栏只保留快捷按钮和入口，素材行（缩略图、创建棋子、改名、删除）都在 #asset-library 里
  const assetLib = () => page.locator('#modal-root .asset-library-modal');
  const openAssetLib = async () => {
    if (!(await assetLib().count())) { await page.locator('#btn-open-assets').click(); await assetLib().waitFor({ state: 'visible' }); }
  };
  const closeAssetLib = async () => {
    if (await assetLib().count()) {
      await assetLib().locator('.modal-foot button:text-is("关闭")').click();
      await page.waitForFunction(() => !document.querySelector('#modal-root .asset-library-modal'));
    }
  };
  const assetRow = (id) => page.locator('#asset-library .asset-row[data-asset-id="' + id + '"]');
  // 角色卡改为工程级卡库引用：按棋子取它引用的卡库条目（不存在返回 null）
  const cardOf = (id) => ev(id => { const A = __tmw, c = A.Schema.cardOfToken(A.project(), A.findToken(id)); return c ? Object.assign({}, c) : null; }, id);
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });
  // 等待两帧，让画布完成重绘后再读取像素
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  // 读取画布像素：地图坐标 + 屏幕像素偏移
  const pixel = (mx, my, dx, dy) => ev(([mx, my, dx, dy]) => {
    const s = __tmw.Render.toScreen(mx, my), d = __tmw.Render.dpr;
    const d2 = __tmw.Render.ctx.getImageData(Math.round((s.x + (dx || 0)) * d), Math.round((s.y + (dy || 0)) * d), 1, 1).data;
    return [d2[0], d2[1], d2[2]];
  }, [mx, my, dx || 0, dy || 0]);
  // 统计棋子内格点中有多少像素正好是纯填色：文字 / 血条内移后仍能确认外形的填充区域
  const countFillColor = (id, rgb) => ev(([id, rgb]) => {
    const A = __tmw, R = A.Render, t = A.findToken(id), d = R.dpr;
    let n = 0;
    for (let dx = -28; dx <= 28; dx += 2) for (let dy = -28; dy <= 28; dy += 2) {
      const q = R.toScreen(t.base.x + dx, t.base.y + dy);
      const p = R.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data;
      if (p[0] === rgb[0] && p[1] === rgb[1] && p[2] === rgb[2]) n++;
    }
    return n;
  }, [id, rgb]);

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await ev(() => localStorage.clear());

  // ---------------------------------------------------------------
  step(1, '新建工程并导入一张地图');
  await btn('#left', '新建工程').click();
  await page.waitForTimeout(200);
  let st = await state();
  check(st.projName === '未命名工程 2', '新建了一个工程：' + st.projName);
  await field('#left', '工程名称').fill('验收测试工程');
  await field('#left', '工程名称').press('Enter');
  st = await state();
  check(st.projName === '验收测试工程', '工程已重命名');
  await page.setInputFiles('#file-map', path.join(ASSETS, 'map.png'));
  await page.waitForFunction(() => !!__tmw.scene().map, null, { timeout: 5000 });
  st = await state();
  check(st.map.w === 1280 && st.map.h === 960 && st.assets === 1, '地图已导入：' + st.map.w + '×' + st.map.h);
  check(st.fog.cols === 20 && st.fog.rows === 15, '迷雾尺寸随地图生成：' + st.fog.cols + '×' + st.fog.rows);
  await shot('01-map.png');

  // ---------------------------------------------------------------
  step(2, '调整网格尺寸和偏移，使网格与地图对齐');
  await setNum('格子尺寸（像素）', 80);
  await setNum('横向偏移', 10);
  await setNum('纵向偏移', -6);
  st = await state();
  check(st.grid.size === 80 && st.grid.offsetX === 10 && st.grid.offsetY === -6, '网格设置已修改：80 / 10 / -6');
  await setNum('格子尺寸（像素）', 64);
  await setNum('横向偏移', 0);
  await setNum('纵向偏移', 0);
  st = await state();
  check(st.grid.size === 64 && st.grid.offsetX === 0 && st.grid.offsetY === 0, '网格恢复为 64 / 0 / 0，与地图对齐');
  check(st.undoLabel === '修改网格设置' || st.undo >= 1, '网格修改进入了编辑历史（共 ' + st.undo + ' 条）');
  await setNum('每格距离', 5);
  await field('#right', '单位').fill('尺');
  st = await state();
  check(st.grid.distance === 5 && st.grid.unit === '尺', '每格距离与单位已设置：5 尺');

  // ---------------------------------------------------------------
  step(3, '打开形状库二级菜单，分别放置方形、圆形和直角三角形，并修改其颜色和位置');
  check((await page.locator('#left .tpl-item').count()) === 0 && (await page.locator('.shape-submenu').count()) === 0, '形状库默认只显示一级菜单，不占用侧栏空间');
  check((await shapeMenuBtn('builtin').textContent()).includes('内置形状') && (await shapeMenuBtn('custom').textContent()).includes('自定义形状'), '一级菜单包含“内置形状”和“自定义形状”');
  await shapeMenuBtn('builtin').click();
  check((await shapeMenuBtn('builtin').getAttribute('aria-expanded')) === 'true' && (await page.locator('.shape-submenu .tpl-item').count()) === 3, '点击“内置形状”后弹出二级菜单，列出 3 个形状');
  check((await page.locator('.shape-submenu .tpl-item span.name').allTextContents()).join(',') === '方形,圆形,直角三角形', '二级菜单提供方形、圆形、直角三角形，不再有缺角方形');
  const subBox = await page.locator('.shape-submenu').boundingBox(), leftBox = await page.locator('#left').boundingBox();
  check(subBox.x >= leftBox.x + leftBox.width && subBox.y >= 0 && subBox.x + subBox.width <= 1440 && subBox.y + subBox.height <= 900, '二级菜单弹在一级菜单右侧，完整位于窗口内');
  await page.locator('#left .section-title:has(span:text-is("场景"))').click();
  check((await page.locator('.shape-submenu').count()) === 0 && (await shapeMenuBtn('builtin').getAttribute('aria-expanded')) === 'false', '点击菜单之外的位置后二级菜单收起');
  const placeBuiltin = async (name, mx, my) => {
    await openShapeMenu('builtin');
    await tplItem(name).locator('button:text-is("放置")').click();
    await clickMap(mx, my);
  };
  await placeBuiltin('方形', 200, 200);
  check((await page.locator('.shape-submenu').count()) === 0, '点击“放置”后二级菜单自动收起，不遮挡地图');
  await placeBuiltin('圆形', 500, 200);
  await placeBuiltin('直角三角形', 800, 200);
  st = await state();
  check(st.shapes.length === 3, '放置了 3 个形状');
  check(st.shapes.map(s => s.templateId).join(',') === 'tpl_builtin_square,tpl_builtin_circle,tpl_builtin_rightTriangle', '模板依次为方形、圆形、直角三角形');
  check(st.shapes[0].x === 128 && st.shapes[0].y === 128, '方形按网格吸附到 (128,128)');
  check(st.shapes[1].x === 320 && st.shapes[1].y === 64, '圆形按网格吸附到 (320,64)');
  check(st.shapes[2].x === 704 && st.shapes[2].y === 128, '直角三角形按网格吸附到 (704,128)');
  check(await curTool() === 'shape', '放置后停留在形状工具');
  await tool('shape');
  check(await curTool() === 'select', '再次点击工具按钮退出形状工具');
  await clickMap(224, 224);
  st = await state();
  const sq = st.shapes[0];
  check(st.selection && st.selection.type === 'shape' && st.selection.id === sq.id, '点击选中了方形');
  await field('#right', '填充颜色').fill('#22cc66');
  st = await state();
  check(st.shapes[0].fill === '#22cc66', '填充颜色已修改');
  const before = st.undo;
  await dragMap(224, 224, 96, 352);
  st = await state();
  check(st.shapes[0].x === 0 && st.shapes[0].y === 256, '拖动后形状移动到 (0,256)');
  check(st.undo === before + 1, '一次拖动只记为 1 条历史');
  check(await ev(() => document.getElementById('btn-undo').disabled) === false, '撤销按钮可用');

  // ---------------------------------------------------------------
  step(4, '新建一个自定义形状，通过添加和删除单元格完成编辑');
  await btn('#left', '新建自定义形状').click();
  await page.locator('.shape-editor input[type="text"]').fill('L 形');
  const cv = page.locator('.shape-editor .editor-grid canvas');
  const box = await cv.boundingBox();
  const cs = box.width / 6;
  const cell = (cx, cy) => ({ x: box.x + (cx + 0.5) * cs, y: box.y + (cy + 0.5) * cs });
  // 连续绘制：从 (0,0) 拖到 (0,2)
  let p0 = cell(0, 0), p2 = cell(0, 2);
  await page.mouse.move(p0.x, p0.y); await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(p0.x, p0.y + (p2.y - p0.y) * i / 6);
  await page.mouse.up();
  await page.mouse.click(cell(1, 2).x, cell(1, 2).y);
  await page.mouse.click(cell(2, 2).x, cell(2, 2).y);
  await page.mouse.click(cell(1, 0).x, cell(1, 0).y);     // 多画一格，随后擦除
  await btn('.shape-editor', '擦除').click();
  await page.mouse.click(cell(1, 0).x, cell(1, 0).y);
  await shot('04-shape-editor.png');
  check((await page.locator('.shape-editor .editor-side .muted').textContent()) === '已占用 5 格', '绘制 5 格、擦除 1 格后预览显示 5 格');
  await btn('.modal', '保存到形状库').click();
  st = await state();
  check(st.library.length === 1 && st.library[0].name === 'L 形' && st.library[0].cells.length === 10, '自定义形状已保存到形状库（5 个单元格）');
  check(await curTool() === 'shape', '保存后自动进入放置模式');
  await clickMap(200, 700);
  st = await state();
  check(st.shapes.length === 4 && st.shapes[3].templateId === st.library[0].id, '自定义形状已放置到当前场景');

  // ---------------------------------------------------------------
  step(5, '保存该形状，并在另一个场景中再次使用');
  await btn('#left', '新建').click();
  st = await state();
  check(st.scenes.length === 2 && st.sceneName === '场景 2' && st.shapes.length === 0, '新建并切换到场景 2');
  await openShapeMenu('custom');
  await tplItem('L 形').locator('button:text-is("放置")').click();
  await clickMap(300, 300);
  st = await state();
  check(st.shapes.length === 1 && st.shapes[0].templateId === st.library[0].id, '自定义形状在场景 2 中再次使用');
  check(st.scenes[0].shapes === 4 && st.scenes[1].shapes === 1, '两个场景各自独立保存形状');
  await tool('shape');
  await page.locator('#left .list-item:has(span.name:text-is("场景 1")) span.name').click();
  st = await state();
  check(st.sceneName === '场景 1' && st.shapes.length === 4, '切换回场景 1');

  // ---------------------------------------------------------------
  step(6, '添加至少三个棋子，设置名称、先攻值、当前生命值和最大生命值');
  for (let i = 0; i < 3; i++) await btn('#left', '纯色指示物').click();
  st = await state();
  check(st.tokens.length === 3, '添加了 3 枚纯色棋子');
  check((await page.locator('#bottom-body tbody tr').count()) === 3, '数据表同步出现 3 行');
  const tableHeads = await page.locator('#bottom-body thead th').allTextContents();
  check(tableHeads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作', '数据表默认折叠 MP / MMP / SP / MSP 四列，其余列（HP / MHP 缩写、护盾 / 装甲余额、回避）与排序、操作列照常显示：' + tableHeads.join('、'));
  check((await page.locator('#bottom-body thead th[data-field="mpCurrent"], #bottom-body thead th[data-field="mpMax"], #bottom-body thead th[data-field="spCurrent"], #bottom-body thead th[data-field="spMax"]').count()) === 0,
    '默认折叠时数据表不渲染 MP、MMP、SP、MSP 四列（需要时手动展开）');
  check((await ev(() => __tmw.Schema.FIELDS.some(f => f.id === 'initiativeOrder'))) === false, '“先攻顺序”不再登记为可编辑字段');
  const names = ['兽人 A', '哥布林', '法师'];
  const init = [15, 12, 18], hp = [[7, 10], [6, 6], [12, 12]];
  for (let i = 0; i < 3; i++) {
    const r = row(st.tokens[i].id);
    await r.locator('input').nth(0).fill(names[i]); await r.locator('input').nth(0).press('Enter');
    await r.locator('input').nth(1).fill(String(init[i])); await r.locator('input').nth(1).press('Enter');
    await r.locator('input').nth(2).fill(String(hp[i][0])); await r.locator('input').nth(2).press('Enter');
    await r.locator('input').nth(3).fill(String(hp[i][1])); await r.locator('input').nth(3).press('Enter');
  }
  st = await state();
  check(st.tokens.map(t => t.name).join(',') === names.join(','), '棋子名称已设置：' + st.tokens.map(t => t.name).join('、'));
  check(st.tokens.map(t => t.data.initiative).join(',') === '15,12,18', '先攻值已设置');
  check(st.tokens.map(t => t.data.hpCurrent + '/' + t.data.hpMax).join(',') === '7/10,6/6,12/12', '生命值已设置');
  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.values(__tmw.state.project.assets).some(a => a.kind === 'token'), null, { timeout: 5000 });
  await openAssetLib();
  await page.locator('#asset-library .asset-row').first().locator('button:text-is("创建棋子")').click();
  st = await state();
  check(st.tokens.length === 4 && !!st.tokens[3].assetId, '导入棋子图片并创建了带图片的棋子');
  await closeAssetLib();
  await shot('06-tokens.png');

  // ---------------------------------------------------------------
  step(7, '在棋子数据表中按先攻排序，并手动调整顺序');
  const posBefore = st.tokens.map(t => t.id + ':' + t.x + ',' + t.y).join('|');
  const creationOrder = st.tokens.map(t => t.id);
  await btn('#bottom-head', '按先攻值排序').click();
  let order = await rowOrder();
  check(order.join(',') === [creationOrder[2], creationOrder[0], creationOrder[1], creationOrder[3]].join(','), '按先攻值从高到低排序：法师 18、兽人 15、哥布林 12、未填');
  st = await state();
  check(st.tokens.map(t => t.id + ':' + t.x + ',' + t.y).join('|') === posBefore, '表格排序没有移动地图上的棋子');
  await row(creationOrder[2]).locator('button:text-is("↓")').click();
  order = await rowOrder();
  check(order.join(',') === [creationOrder[0], creationOrder[2], creationOrder[1], creationOrder[3]].join(','), '手动下移法师一位');
  st = await state();
  check(st.tokens.find(t => t.id === creationOrder[0]).data.initiativeOrder === 1 && st.tokens.find(t => t.id === creationOrder[2]).data.initiativeOrder === 2, '先攻顺序仍写回内部数据，排序和上下移照常生效');
  check(st.tokens.map(t => t.id + ':' + t.x + ',' + t.y).join('|') === posBefore, '手动调整顺序后棋子位置不变');

  // ---------------------------------------------------------------
  step(8, '地图选中棋子，表格行同步高亮；反向选择也应生效');
  const gob = st.tokens[1];
  await clickMap(gob.x, gob.y);
  st = await state();
  check(st.selection && st.selection.type === 'token' && st.selection.id === gob.id, '在地图上选中哥布林');
  check((await row(gob.id).getAttribute('class')).includes('selected'), '对应表格行高亮');
  check(!(await row(creationOrder[0]).getAttribute('class')).includes('selected'), '其他行未高亮');
  await row(creationOrder[0]).locator('td.idx').click();
  st = await state();
  check(st.selection && st.selection.id === creationOrder[0], '点击表格行后地图选中对应棋子（兽人 A）');
  check((await page.locator('#right .section-title > span:first-child').first().textContent()) === '棋子', '右侧面板切换为棋子属性');
  check(!(await page.locator('#right').innerText()).includes('先攻顺序') && (await page.locator('#right').innerText()).includes('先攻值'), '右侧面板也不再显示“先攻顺序”输入项');

  // ---------------------------------------------------------------
  step(9, '修改当前生命值，确认地图上的血条立即变化');
  const orc = st.tokens[0];
  // 血条位置交给渲染层算（默认数字在血条上方，血条会下移一行让位）
  const orcBar = await ev((id) => {
    const A = __tmw, t = A.findToken(id), s = A.Render.cam.scale, r = A.tokenRadius(A.scene(), t);
    return A.Render.barLayout(A.scene(), t, A.project().visualBindings.find(b => b.type === 'bar'), { r: r, s: s, px: 1 / s });
  }, orc.id);
  const barPoint = (frac) => [orcBar.bx + orcBar.bw * frac, orcBar.by + orcBar.bh / 2, 0, 0];
  await frames();
  // 采样点避开棋子选中轮廓（r+3 外圈会经过内部血条的两端附近）：0.2 在 30% 填充内且离轮廓足够远
  let px = await pixel(...barPoint(0.20));
  check(px[1] > 150 && px[0] < 100, '70% 生命值时血条为绿色：' + px.join(','));
  await row(orc.id).locator('input').nth(2).fill('3');
  st = await state();
  check(st.tokens[0].data.hpCurrent === 3, '当前生命值已改为 3');
  await frames();
  px = await pixel(...barPoint(0.20));
  check(px[0] > 200 && px[1] > 150 && px[2] < 100, '30% 生命值时血条变为黄色：' + px.join(','));
  await frames();
  px = await pixel(...barPoint(0.8));
  check(px[0] < 70 && px[1] < 70, '血条未填充部分为深色：' + px.join(','));
  await row(orc.id).locator('input').nth(2).fill('30');
  await frames();
  px = await pixel(...barPoint(0.8));
  check(px[1] > 150 && px[0] < 100, '生命值超过上限时血条封顶（原始数值保留）：' + px.join(','));
  check((await state()).tokens[0].data.hpCurrent === 30, '原始数值按输入保存为 30');
  await row(orc.id).locator('input').nth(2).fill('0');
  await row(orc.id).locator('input').nth(2).press('Enter');
  st = await state();
  check(st.tokens.length === 4 && st.tokens[0].data.hpCurrent === 0, '生命值为 0 时棋子保留，不自动删除');
  await frames();
  px = await pixel(orc.x + 24, orc.y);   // 取棋子内、靠近侧边的纯色区：避开内移后的名字、缩写、血条与叉号
  check(px[0] > 200, '生命值为 0（进入死阈，尚未死亡）时棋子不压暗、不打叉：' + px.join(','));
  await row(orc.id).locator('input').nth(2).fill('-5');
  await row(orc.id).locator('input').nth(2).press('Enter');
  await frames();
  px = await pixel(orc.x + 24, orc.y);
  check(px[0] < 140 && px[1] < 60, '生命值 -5（突破死阈，最大生命值 10 的一半）时棋子被压暗并打叉：' + px.join(','));
  await row(orc.id).locator('input').nth(2).fill('3');
  await row(orc.id).locator('input').nth(2).press('Enter');
  await shot('09-hp-bars.png');

  // ---------------------------------------------------------------
  step(10, '移动、复制和删除棋子及形状');
  const mage = st.tokens[2];
  let undo0 = (await state()).undo;
  await dragMap(mage.x, mage.y, mage.x + 128, mage.y + 64);
  st = await state();
  check(st.tokens[2].x === mage.x + 128 && st.tokens[2].y === mage.y + 64, '法师被拖动到新的格子上');
  check(st.undo === undo0 + 1, '一次拖动记为 1 条历史');
  await btn('#right', '创建副本').click();
  st = await state();
  check(st.tokens.length === 5, '创建副本后共 5 枚');
  const copy = st.tokens[4];
  check(copy.id !== mage.id && copy.name === '法师 副本1' && copy.data.initiative === 18, '复制品是独立记录');
  await field('#right', '名称').fill('法师 副本改');
  st = await state();
  check(st.tokens[2].name === '法师' && st.tokens[4].name === '法师 副本改', '修改复制品不影响原棋子');
  await clickMap(copy.x, copy.y, { button: 'right' });
  await page.locator('.ctx-menu .ctx-item:text-is("删除棋子")').click();
  st = await state();
  check(st.tokens.length === 4 && !st.tokens.some(t => t.id === copy.id), '通过右键菜单删除了棋子');
  check((await page.locator('#bottom-body tbody tr').count()) === 4, '数据表同步删除对应记录');
  await clickMap(96, 352);
  st = await state();
  check(st.selection && st.selection.type === 'shape' && st.selection.id === st.shapes[0].id, '选中方形');
  await btn('#right', '创建副本').click();
  st = await state();
  check(st.shapes.length === 5 && st.shapes[4].name === '方形 副本1', '创建形状副本');
  await clickMap(st.shapes[4].x + 96, st.shapes[4].y + 96, { button: 'right' });
  await page.locator('.ctx-menu .ctx-item:text-is("删除形状")').click();
  st = await state();
  check(st.shapes.length === 4, '通过右键菜单删除了形状');

  // ---------------------------------------------------------------
  step(11, '使用迷雾遮盖地图，再揭示部分区域');
  await tool('fog');
  check(await curTool() === 'fog', '进入迷雾工具');
  await btn('#tool-options', '全部遮盖').click();
  st = await state();
  check(st.fog.enabled && st.fog.covered === 1, '一键全部遮盖：遮盖率 100%');
  await frames();
  px = await pixel(640, 480);
  check(px[0] < 60 && px[1] < 60 && px[2] < 70, '画面被迷雾遮盖：' + px.join(','));
  await shot('11-fog-all.png');
  undo0 = st.undo;
  await dragMap(160, 160, 416, 160, 12);   // 沿第 2 行格心拖动
  st = await state();
  const rev = [await fogCell(3, 2), await fogCell(5, 1), await fogCell(9, 2)];
  check(rev[0] === 0 && rev[1] === 0 && rev[2] === 1, '笔刷揭示了一条区域');
  check(st.undo === undo0 + 1 && st.undoLabel === '迷雾笔刷揭示', '一次连续笔刷绘制记为 1 条历史');
  await frames();
  px = await pixel(224, 160);
  check(px[0] > 80, '揭示区域可以看见地图：' + px.join(','));
  await btn('#tool-options', '笔刷遮盖').click();
  undo0 = st.undo;
  await dragMap(224, 160, 352, 160, 12);
  st = await state();
  const cov = [await fogCell(4, 2), await fogCell(7, 2)];   // 笔刷半径 1 格，覆盖 x=2..6；x=7 仍为揭示
  check(cov[0] === 1 && cov[1] === 0, '笔刷重新遮盖了中间一段');
  check(st.undo === undo0 + 1 && st.undoLabel === '迷雾笔刷遮盖', '遮盖笔刷也记为 1 条历史');
  await shot('11-fog-brush.png');
  await tool('fog');
  check(await curTool() === 'select', '退出迷雾工具');

  // ---------------------------------------------------------------
  step(12, '测量一段地图距离');
  // 1.2.1：“测量”和“指示”合并到顶栏“指示”子菜单
  const indicateBtn = page.locator('#tool-buttons .tool-menu-btn[data-menu="indicate"]');
  const topToolInfo = await ev(() => ({
    labels: Array.from(document.querySelectorAll('#tool-buttons .tool-btn')).map(b => b.innerText.trim()),
    menuCount: document.querySelectorAll('#tool-buttons .tool-menu-btn').length,
    menu: (() => { const b = document.querySelector('#tool-buttons .tool-menu-btn'); return b && { id: b.dataset.menu, haspopup: b.getAttribute('aria-haspopup'), expanded: b.getAttribute('aria-expanded') }; })(),
    direct: ['measure', 'ping'].map(id => document.querySelectorAll('#tool-buttons .tool-btn[data-tool="' + id + '"]').length),
    submenus: document.querySelectorAll('.tool-submenu').length
  }));
  check(topToolInfo.labels.join('|') === '选择|移动|形状|地形|线条|迷雾|指示|命中|伤害' && topToolInfo.menuCount === 1 && topToolInfo.menu.id === 'indicate' && topToolInfo.menu.haspopup === 'menu' && topToolInfo.menu.expanded === 'false',
    '顶栏工具为选择、移动、形状、地形、线条、迷雾、指示、命中、伤害；“指示”是一个带下拉菜单的入口：' + topToolInfo.labels.join('、'));
  check(topToolInfo.direct.join(',') === '0,0' && topToolInfo.submenus === 0, '“测量”和“指示”不再各自占用顶栏按钮，子菜单默认收起');
  await indicateBtn.click();
  const indicateOpen = await ev(() => {
    const m = document.querySelector('#tool-menu-root .tool-submenu'), b = document.querySelector('#tool-buttons .tool-menu-btn');
    const r = m && m.getBoundingClientRect(), br = b.getBoundingClientRect();
    return { box: !!m, role: m && m.getAttribute('role'), label: m && m.getAttribute('aria-label'),
      items: m ? Array.from(m.querySelectorAll('.tool-subitem')).map(x => ({ id: x.dataset.tool, text: x.innerText.trim(), role: x.getAttribute('role'), active: x.classList.contains('active') })) : [],
      expanded: b.getAttribute('aria-expanded'), below: !!r && r.top >= br.bottom - 0.5,
      inView: !!r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
  });
  check(indicateOpen.box && indicateOpen.role === 'menu' && indicateOpen.items.map(x => x.id).join('|') === 'measure|ping' && indicateOpen.items.map(x => x.text).join('|') === '测量|指示' && indicateOpen.items.every(x => x.role === 'menuitem' && !x.active),
    '点击“指示”展开子菜单，其中依次提供“测量”和“指示”两个工具项');
  check(indicateOpen.expanded === 'true' && indicateOpen.below && indicateOpen.inView, '子菜单默认展开在“指示”入口正下方并完整落在窗口内');
  await page.keyboard.press('Escape');
  const indicateEsc = await ev(() => ({ count: document.querySelectorAll('.tool-submenu').length, expanded: document.querySelector('#tool-buttons .tool-menu-btn').getAttribute('aria-expanded'), tool: __tmw.Tools.currentId }));
  check(indicateEsc.count === 0 && indicateEsc.expanded === 'false' && indicateEsc.tool === 'select', '按 Esc 只收起工具子菜单，不改变当前工具');
  await indicateBtn.click();
  await page.click('#statusbar');
  check((await ev(() => document.querySelectorAll('.tool-submenu').length)) === 0 && (await indicateBtn.getAttribute('aria-expanded')) === 'false', '点击菜单以外区域收起工具子菜单');
  undo0 = (await state()).undo;
  await tool('measure');
  const afterPickMeasure = await ev(() => ({ tool: __tmw.Tools.currentId, menu: document.querySelectorAll('.tool-submenu').length, active: document.querySelector('#tool-buttons .tool-menu-btn').classList.contains('active'), status: document.getElementById('status-tool').innerText, buttons: Array.from(document.querySelectorAll('#tool-options button')).map(b => b.innerText) }));
  check(afterPickMeasure.tool === 'measure' && afterPickMeasure.menu === 0 && afterPickMeasure.active && afterPickMeasure.status === '工具：测量' && afterPickMeasure.buttons.includes('清除测量线') && afterPickMeasure.buttons.includes('退出测量工具'),
    '从子菜单选择“测量”后进入测距工具：菜单收起、入口高亮、选项条只有测量工具的选项（说明在顶栏“指示”入口的悬停气泡里）');
  await dragMap(64, 64, 256, 256);
  let m = await ev(() => __tmw.Tools.state.m);
  check(m && Math.abs(m.x1 - m.x0 - 192) < 0.01 && Math.abs(m.y1 - m.y0 - 192) < 0.01, '测量线从 (64,64) 到 (256,256)');
  check((await state()).undo === undo0, '测量不修改场景数据、不进入历史');
  await shot('12-measure.png');
  await indicateBtn.click();
  const indicateActiveSub = await ev(() => Array.from(document.querySelectorAll('#tool-menu-root .tool-subitem')).map(x => ({ id: x.dataset.tool, active: x.classList.contains('active'), current: x.getAttribute('aria-current') })));
  check(indicateActiveSub[0].active && indicateActiveSub[0].current === 'true' && !indicateActiveSub[1].active, '重新展开子菜单时，当前子工具“测量”显示为激活状态');
  await page.click('#tool-menu-root .tool-subitem[data-tool="measure"]');
  check(await curTool() === 'select' && (await ev(() => __tmw.Tools.state.m)) === undefined, '再次选择当前子工具“测量”退出测距，返回选择工具');
  check((await indicateBtn.getAttribute('aria-expanded')) === 'false' && !(await ev(() => document.querySelector('#tool-buttons .tool-menu-btn').classList.contains('active'))), '退出子工具后菜单收起，入口不再高亮');
  await tool('ping');
  const afterPickPing = await ev(() => ({ tool: __tmw.Tools.currentId, status: document.getElementById('status-tool').innerText, buttons: Array.from(document.querySelectorAll('#tool-options button')).map(b => b.innerText), active: document.querySelector('#tool-buttons .tool-menu-btn').classList.contains('active') }));
  check(afterPickPing.tool === 'ping' && afterPickPing.status === '工具：指示' && afterPickPing.buttons.includes('退出指示工具') && afterPickPing.active, '从同一子菜单选择“指示”后进入位置指示工具，入口同样高亮');
  await clickMap(640, 480);
  check((await ev(() => __tmw.pings.length)) === 1, '位置指示已添加');
  await tool('ping');
  check(await curTool() === 'select', '再次选择当前子工具“指示”返回选择工具');
  await page.waitForTimeout(2500);
  check((await ev(() => __tmw.pings.length)) === 0, '位置指示约 2 秒后自动消失');

  // ---------------------------------------------------------------
  step(13, '连续撤销和重做棋子、形状、数据表及迷雾操作');
  const fogSnap = () => ev(() => Array.from(__tmw.scene().fog.cells).join(''));
  const f1 = await fogSnap();
  await page.click('#btn-undo');
  st = await state();
  check(await fogCell(4, 2) === 0, '撤销“迷雾笔刷遮盖”后该区域重新揭示');
  await page.click('#btn-undo');
  st = await state();
  check(st.fog.covered === 1, '撤销“迷雾笔刷揭示”后恢复全部遮盖');
  await page.click('#btn-redo');
  await page.click('#btn-redo');
  check((await fogSnap()) === f1, '两次重做后迷雾恢复原状');
  check((await ev(() => document.getElementById('btn-redo').disabled)) === true, '重做栈为空时重做按钮不可用');
  await page.click('#btn-undo');
  check((await ev(() => document.getElementById('btn-redo').disabled)) === false, '撤销后重做按钮可用');
  await page.click('#btn-redo');
  // 表格字段：连续输入合并为一次历史
  const hist0 = (await state()).undo;
  const orcRow = row(orc.id).locator('input[data-field="status"]');
  await orcRow.fill('中');
  await orcRow.fill('中毒');
  st = await state();
  check(st.undo === hist0 + 1, '连续编辑同一表格字段合并为 1 条历史');
  check(st.tokens[0].data.status === '中毒', '状态字段已保存');
  await page.click('#btn-undo');
  st = await state();
  check(st.tokens[0].data.status === '', '撤销表格修改');
  await page.click('#btn-redo');
  check((await state()).tokens[0].data.status === '中毒', '重做表格修改');
  // 撤销后执行新操作，清空重做分支
  await page.click('#btn-undo');
  await btn('#left', '纯色指示物').click();
  st = await state();
  check(st.redo === 0, '撤销后执行新操作，重做分支已清空');
  check((await ev(() => document.getElementById('btn-redo').disabled)) === true, '重做按钮变为不可用');
  await page.click('#btn-undo');
  st = await state();
  check(st.tokens.length === 4, '撤销“添加棋子”');
  // 一直撤销到头
  let guard = 0;
  while (!(await ev(() => document.getElementById('btn-undo').disabled)) && guard++ < 200) await page.click('#btn-undo');
  st = await state();
  check(st.tokens.length === 0 && st.shapes.length === 0 && st.library.length === 0 && st.undo === 0, '全部撤销后回到空白场景（棋子 ' + st.tokens.length + '、形状 ' + st.shapes.length + '、自定义形状 ' + st.library.length + '）');
  guard = 0;
  while (!(await ev(() => document.getElementById('btn-redo').disabled)) && guard++ < 200) await page.click('#btn-redo');
  st = await state();
  check(st.tokens.length === 5 && st.shapes.length === 4 && st.library.length === 1 && st.scenes.length === 2, '全部重做后恢复（棋子 ' + st.tokens.length + '、形状 ' + st.shapes.length + '、自定义形状 ' + st.library.length + '、场景 ' + st.scenes.length + '）');
  check((await fogSnap()) === f1, '重做后迷雾状态一致');
  await shot('13-after-redo.png');

  // ---------------------------------------------------------------
  step(14, '刷新页面，确认工程完整恢复');
  await ev(() => __tmw.flushSave());
  const beforeReload = await state();
  const tableDump = () => ev(() => Array.from(document.querySelectorAll('#bottom-body tbody tr[data-id]')).map(tr =>
    Array.from(tr.querySelectorAll('input')).map(i => i.value).join('|')));
  const tableBefore = await tableDump();
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(400);
  st = await state();
  check(st.projId === beforeReload.projId && st.projName === '验收测试工程', '刷新后自动恢复最近工程');
  check(st.scenes.length === 2 && st.tokens.length === 5 && st.shapes.length === 4 && st.library.length === 1, '场景、棋子、形状、自定义形状均恢复');
  check(!!st.map && st.assets === 2, '地图与棋子图片已恢复');
  const tableAfter = await tableDump();
  check(tableAfter.length === 5 && tableAfter.join(' ; ') === tableBefore.join(' ; '), '棋子数据表内容与刷新前一致：' + tableAfter.join(' ; '));
  check(tableAfter[0] === '兽人 A|15|3|10|0|0||' && tableAfter[1] === '法师|18|12|12|0|0||' && tableAfter[2] === '哥布林|12|6|6|0|0||'
    && tableAfter[3] === 'token||||0|0||' && tableAfter[4] === '棋子 5||||0|0||' && st.tokens[0].data.status === '',
    '名称、先攻值、生命值、空白护盾 / 装甲余额、空白回避和状态均已恢复，内部先攻顺序决定的表格行顺序保持不变；刷新后法力 / 精神四列也回到默认折叠状态');
  check((await fogSnap()) === f1 && st.fog.enabled, '迷雾状态已恢复');
  check(st.undo === 0, '刷新后不保留撤销历史');
  await shot('14-after-reload.png');

  // ---------------------------------------------------------------
  step(15, '导出并重新导入工程');
  const [download] = await Promise.all([page.waitForEvent('download'), btn('#left', '导出工程').click()]);
  const exportPath = path.join(TMP, 'export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  check(exported.format === 'tabletop-map-workbench' && exported.version === 2 && exported.project.version === 2 && !!exported.project.cards && !('card' in exported.project.scenes[0].tokens[0]),
    '导出文件包含格式标识与数据版本号 v2，角色卡在工程级 cards 卡库里，棋子不再内嵌 card 原文');
  check(exported.project.scenes.length === 2 && exported.project.shapeLibrary.length === 1, '导出文件包含场景与自定义形状库');
  check(typeof exported.project.scenes[0].fog.cells === 'string', '导出文件包含迷雾数据');
  check(Object.values(exported.project.assets).every(a => a.dataUrl.startsWith('data:image/')), '导出文件内嵌地图和棋子图片');
  const canon = (p) => JSON.stringify({ scenes: p.scenes, shapeLibrary: p.shapeLibrary, assets: Object.keys(p.assets).length });
  const origJson = canon(exported.project);
  await page.setInputFiles('#file-project', exportPath);
  await page.waitForFunction(() => __tmw.state.project.name.indexOf('（导入）') > 0, null, { timeout: 8000 });
  st = await state();
  check(st.projName === '验收测试工程（导入）', '导入后作为新工程打开，不覆盖原工程');
  const importedJson = canon(await ev(() => __tmw.Schema.serialize(__tmw.state.project)));
  const diff = importedJson === origJson ? '' : '；首个差异：' + firstDiff(JSON.parse(origJson), JSON.parse(importedJson));
  check(importedJson === origJson, '导入后地图、棋子、自定义形状、棋子数据和迷雾均未丢失' + diff);
  // 异常文件
  const badFiles = {
    'bad-text.json': '这不是 JSON',
    'bad-format.json': JSON.stringify({ format: 'other', version: 1, project: {} }),
    'bad-version.json': JSON.stringify({ format: 'tabletop-map-workbench', version: 99, project: {} }),
    'bad-data.json': JSON.stringify({ format: 'tabletop-map-workbench', version: 1, project: { id: 'x', name: 'x', version: 1, assets: {}, shapeLibrary: [], scenes: 'oops' } })
  };
  for (const name of Object.keys(badFiles)) {
    const idBefore = (await state()).projId;
    await page.setInputFiles('#file-project', path.join(TMP, name).replace(/.*$/, (() => { const f = path.join(TMP, name); fs.writeFileSync(f, badFiles[name]); return f; })()));
    await page.waitForTimeout(350);
    st = await state();
    check(st.projId === idBefore, '导入 ' + name + ' 被拒绝，当前工程未受影响');
    const toastText = await page.locator('#toast-root').innerText();
    const modalText = await page.locator('#modal-root').innerText();
    check(/导入失败/.test(toastText + modalText), '导入 ' + name + ' 给出了明确提示');
    const closeBtn = page.locator('#modal-root .modal-foot button');
    if (await closeBtn.count()) await closeBtn.first().click();
  }

  // 迷雾数据损坏：明确提示，不影响当前工程
  const corrupt = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  corrupt.project.scenes[0].fog.cells = '@@@不是 base64@@@';
  const corruptPath = path.join(TMP, 'bad-fog.json');
  fs.writeFileSync(corruptPath, JSON.stringify(corrupt));
  const idBeforeFog = (await state()).projId;
  await page.setInputFiles('#file-project', corruptPath);
  await page.waitForTimeout(350);
  st = await state();
  check(st.projId === idBeforeFog && st.fog.covered > 0, '导入迷雾数据损坏的文件被拒绝，当前工程及其迷雾未受影响');
  check(/导入失败/.test(await page.locator('#toast-root').innerText()), '迷雾数据损坏时给出了明确提示');

  // ---------------------------------------------------------------
  step('附加', '工程切换落盘、保存失败确认与多标签页索引');
  // 1.3.6：切换 / 新建 / 导入前先把当前工程落盘；保存失败且有未落盘修改时弹确认框，取消则留在原工程
  const waitProject = (id) => page.waitForFunction(id => !!__tmw.state.project && __tmw.state.project.id === id, id, { timeout: 8000 });
  const switchTo = async (id) => { await ev(id => __tmw.actions.switchProject(id), id); await waitProject(id); };
  const storedTokenName = (pid, tid) => ev(async ([pid, tid]) => {
    const d = await __tmw.Store.loadProject(pid);
    const t = d && d.scenes[0].tokens.find(x => x.id === tid);
    return t ? t.base.name : null;
  }, [pid, tid]);
  const ids15 = await ev(() => ({ cur: __tmw.state.project.id, orig: (__tmw.state.index.find(e => e.name === '验收测试工程') || {}).id }));
  const idImp = ids15.cur, idOrig = ids15.orig;

  // 修改后立即切换：旧工程先落盘，等待 1.5 秒后 IndexedDB 里是新值
  await switchTo(idOrig);
  const origTok = await ev(() => { const t = __tmw.scene().tokens[0]; return { id: t.id, name: t.base.name }; });
  await ev(([tid, pid]) => { __tmw.actions.updateToken(tid, 'base', { name: '切换落盘' }, '改名'); __tmw.actions.switchProject(pid); }, [origTok.id, idImp]);
  await waitProject(idImp);
  await page.waitForFunction(() => /^已保存/.test(document.getElementById('save-status').textContent), null, { timeout: 5000 });
  check(/^已保存/.test(await page.locator('#save-status').innerText()), '修改工程“验收测试工程”的棋子名后立即切到导入工程：切换后顶栏保存状态是“已保存”');
  await page.waitForTimeout(1500);
  check((await storedTokenName(idOrig, origTok.id)) === '切换落盘', '等待 1.5 秒后，IndexedDB 里旧工程的棋子名已经是新值（旧工程先落盘再切换）');
  await switchTo(idOrig);
  const backName = await row(origTok.id).locator('input[data-field="name"]').inputValue();
  check(backName === '切换落盘' && (await ev(id => __tmw.findToken(id).base.name, origTok.id)) === '切换落盘', '切回旧工程，数据表与内存里都是新名字');
  await ev(t => __tmw.actions.updateToken(t.id, 'base', { name: t.name }, '改名'), origTok);   // 恢复原名

  // 三个临时工程，各放一枚棋子
  const scratch = [];
  for (const nm of ['甲', '乙', '丙']) {
    scratch.push(await ev(async nm => {
      const A = __tmw;
      await A.actions.newProject();
      const t = A.actions.addToken({ name: nm + '棋子', x: 96, y: 96 });
      return { id: A.state.project.id, tokenId: t.id, name: nm + '棋子' };
    }, nm));
  }
  const [pA, pB, pC] = scratch;

  // 连续快速切换 甲→乙→丙→甲：只让最后一次请求生效，三个工程的改名都已落盘
  for (const p of scratch) {
    await switchTo(p.id);
    await ev(t => __tmw.actions.updateToken(t.tokenId, 'base', { name: t.name + '改' }, '改名'), p);
  }
  const rapid = await ev(async ([a, b, c]) => {
    const A = __tmw, S = A.Store;
    A.actions.switchProject(b.id); A.actions.switchProject(c.id); A.actions.switchProject(a.id);   // 连续三次，不等待
    const t0 = Date.now();
    while (A.state.project.id !== a.id && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 20));
    await new Promise(r => setTimeout(r, 400));
    const names = [];
    for (const p of [a, b, c]) { const d = await S.loadProject(p.id); names.push(d.scenes[0].tokens[0].base.name); }
    return { cur: A.state.project.id, last: await S.getMeta('lastProjectId', null), names };
  }, scratch);
  check(rapid.cur === pA.id && rapid.last === pA.id, '连续快速切换 甲→乙→丙→甲：“最近工程”是最后切到的甲');
  check(rapid.names.join(',') === '甲棋子改,乙棋子改,丙棋子改', '三个工程的改名都已落盘：' + rapid.names.join(' / '));

  // 慢保存竞态：把工程甲的第一次保存挂起，保存进行中切到乙，放行后“最近工程”仍是乙
  await ev(idA => {
    const S = __tmw.Store, orig = S.__origSave = S.saveProject;
    const gate = window.__saveGate = { armed: true, release: null, lateProject: null };
    S.saveProject = function (p) {
      if (gate.armed && p.id === idA) {
        gate.armed = false;
        return new Promise(function (resolve, reject) {
          gate.release = function () {
            gate.lateProject = __tmw.state.project && __tmw.state.project.id;
            orig.call(S, p).then(resolve, reject);
          };
        });
      }
      return orig.call(S, p);
    };
  }, pA.id);
  await ev(t => __tmw.actions.updateToken(t.tokenId, 'base', { name: t.name + '慢' }, '改名'), pA);
  await page.waitForFunction(() => __tmw.save.timer === null && window.__saveGate.release !== null, null, { timeout: 5000 });   // 自动保存已触发，第一次保存被挂起
  await ev(id => { __tmw.actions.switchProject(id); }, pB.id);
  await waitProject(pB.id);
  await ev(() => window.__saveGate.release());
  await page.waitForFunction(() => window.__saveGate.lateProject !== null, null, { timeout: 5000 });
  await page.waitForTimeout(300);
  const race = await ev(async () => ({ late: window.__saveGate.lateProject, last: await __tmw.Store.getMeta('lastProjectId', null), dirty: __tmw.isDirty(), state: __tmw.save.state }));
  check(race.late === pB.id && race.last === pB.id && race.state === 'saved' && !race.dirty, '工程甲的保存被挂起期间切到乙，放行后“最近工程”仍是乙，保存状态没有被旧工程改写');
  await ev(() => { const S = __tmw.Store; S.saveProject = S.__origSave; delete S.__origSave; delete window.__saveGate; });

  // 保存失败拦截：Store.saveProject 换成 reject，切换 / 新建 / 导入都要先确认
  const errsBeforeFail = errors.length;
  await ev(() => {
    const S = __tmw.Store;
    S.__origSave = S.saveProject;
    S.saveProject = function () { return Promise.reject(new Error('模拟保存失败')); };
  });
  const confirmBox = page.locator('#modal-root .modal:has(.modal-head > span:text-is("未保存的修改"))');
  const waitConfirm = () => confirmBox.waitFor({ state: 'visible', timeout: 5000 });
  await ev(t => __tmw.actions.updateToken(t.tokenId, 'base', { name: '保存失败中' }, '改名'), pB);
  await ev(id => { __tmw.actions.switchProject(id); }, pC.id);
  await waitConfirm();
  const confirmText = await confirmBox.locator('.confirm-text').innerText();
  await confirmBox.locator('.modal-foot button:text-is("取消")').click();
  await page.waitForTimeout(150);
  const afterCancel = await ev(t => {
    const A = __tmw, tok = A.findToken(t.tokenId);
    return { cur: A.state.project.id, name: tok && tok.base.name, dirty: A.isDirty(), state: A.save.state, left: document.querySelector('#left select').value };
  }, pB);
  check(afterCancel.cur === pB.id && afterCancel.name === '保存失败中' && afterCancel.dirty && afterCancel.state === 'failed' && afterCancel.left === pB.id && /继续会丢失这些修改/.test(confirmText),
    '保存失败时切换工程弹出“未保存的修改”确认；点“取消”后留在原工程，内存里的修改还在');
  await ev(id => { __tmw.actions.switchProject(id); }, pC.id);
  await waitConfirm();
  await confirmBox.locator('.modal-foot button:text-is("仍然继续")').click();
  await waitProject(pC.id);
  check((await ev(() => __tmw.state.project.id)) === pC.id, '再次切换并点“仍然继续”：切到工程丙');
  await ev(t => __tmw.actions.updateToken(t.tokenId, 'base', { name: '丙未保存' }, '改名'), pC);
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });   // 清掉之前“已新建工程”的提示
  await btn('#left', '新建工程').click();
  await waitConfirm();
  await confirmBox.locator('.modal-foot button:text-is("取消")').click();
  await page.waitForTimeout(150);
  const afterNewCancel = await ev(() => ({ cur: __tmw.state.project.id, name: __tmw.scene().tokens[0].base.name, toast: document.getElementById('toast-root').innerText }));
  check(afterNewCancel.cur === pC.id && afterNewCancel.name === '丙未保存' && !/已新建工程/.test(afterNewCancel.toast), '保存失败时点“新建工程”同样弹确认；取消后仍是原工程，没有“已新建工程”提示');
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  await page.setInputFiles('#file-project', exportPath);
  await waitConfirm();
  await confirmBox.locator('.modal-foot button:text-is("取消")').click();
  await page.waitForTimeout(150);
  const afterImportCancel = await ev(() => ({ cur: __tmw.state.project.id, toast: document.getElementById('toast-root').innerText }));
  check(afterImportCancel.cur === pC.id && /已取消导入/.test(afterImportCancel.toast), '保存失败时导入工程同样弹确认；取消后提示“已取消导入”，当前工程不变');
  await ev(() => { const S = __tmw.Store; S.saveProject = S.__origSave; delete S.__origSave; });
  const failLogs = errors.slice(errsBeforeFail);
  errors.length = errsBeforeFail;   // 预期内的保存失败日志不计入“全程无控制台错误”
  check(failLogs.length > 0 && failLogs.every(e => e.indexOf('[save] 失败') === 0), '保存失败按预期记录了 [save] 失败 日志，这段流程没有其他控制台错误');

  // 多标签页：两个页面各自新建工程，工程列表互相不覆盖
  await switchTo(idImp);
  const page2 = await context.newPage();
  page2.on('console', m => { if (m.type() === 'error') errors.push('标签页 2：' + m.text()); });
  page2.on('pageerror', e => errors.push('PAGEERROR(标签页 2)：' + e.message));
  await page2.goto(FILE);
  await page2.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  const tab2Before = await page2.evaluate(() => __tmw.state.project.id);
  await page2.locator('#left button:text-is("新建工程")').click();
  await page2.waitForFunction(id => __tmw.state.project.id !== id, tab2Before, { timeout: 8000 });
  const tab2New = await page2.evaluate(() => __tmw.state.project.id);
  await page.waitForTimeout(200);
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, idImp, { timeout: 8000 });
  await page.waitForTimeout(200);
  const tab1New = (await state()).projId;
  const merged = await ev(async ([n1, n2, o, i]) => {
    const idx = await __tmw.Store.getMeta('index', []);
    return { stored: [n1, n2, o, i].every(id => idx.some(e => e.id === id)), mem: [n1, n2, o, i].every(id => __tmw.state.index.some(e => e.id === id)),
      opt2: !!document.querySelector('#left select option[value="' + n2 + '"]') };
  }, [tab1New, tab2New, idOrig, idImp]);
  check(tab1New !== tab2New && merged.stored && merged.mem && merged.opt2, '两个标签页各自新建工程后，存储里的工程索引同时包含两个新工程和原有工程，标签页 1 的下拉框里也能看到标签页 2 新建的工程');
  await page2.evaluate(id => __tmw.actions.switchProject(id), idImp);   // 标签页 2 切回导入工程，恢复“最近工程”
  await page2.waitForFunction(id => __tmw.state.project.id === id, idImp, { timeout: 8000 });
  const seenIn2 = await page2.evaluate(id => !!document.querySelector('#left select option[value="' + id + '"]'), tab1New);
  check(seenIn2, '标签页 2 切换工程后，列表里也能看到标签页 1 新建的工程');
  await page2.close();

  // ---------------------------------------------------------------
  step('附加', '几何缓存：同 ID 的模板与地形在工程边界不串用');
  const geo = await ev(async () => {
    const A = __tmw;
    await A.actions.newProject();
    const tpl = A.Shapes.makeCustom({ name: '缓存测试模板', cells: [0, 0], cols: 1, rows: 1 });
    A.actions.addTemplate(tpl);
    const sh = A.actions.addShape(tpl.id, null, 128, 128, 0);
    const tr = A.actions.addTerrain({ name: '缓存测试地形', cells: [0, 0], cols: 1, rows: 1, x: 128, y: 256 });
    return { pid: A.state.project.id, tplId: tpl.id, shapeId: sh.id, terrainId: tr.id };
  });
  const probeGeo = (ids) => ev(ids => {
    const A = __tmw, p = A.project(), s = A.scene(), g = s.grid;
    const sh = s.shapes.find(x => x.id === ids.shapeId), tr = s.shapes.find(x => x.id === ids.terrainId);
    const b = A.objectBounds({ type: 'shape', id: ids.shapeId });
    const hit = (x, y) => { const r = A.hitTest(x, y); return r && r.type === 'shape' ? r.id : null; };
    return { shapeCells: A.Shapes.resolve(p, sh).cells.length / 2, terrainCells: A.Shapes.resolve(p, tr).cells.length / 2, boundsCells: (b.maxX - b.minX) / g.size,
      shapeHit0: hit(sh.x + g.size * 0.5, sh.y + g.size * 0.5), shapeHit1: hit(sh.x + g.size * 1.5, sh.y + g.size * 0.5),
      terrainHit0: hit(tr.x + g.size * 0.5, tr.y + g.size * 0.5), terrainHit1: hit(tr.x + g.size * 1.5, tr.y + g.size * 0.5) };
  }, ids);
  const geoBefore = await probeGeo(geo);
  const [geoDl] = await Promise.all([page.waitForEvent('download'), btn('#left', '导出工程').click()]);
  const geoPath = path.join(TMP, 'geo-export.json');
  await geoDl.saveAs(geoPath);
  // 导出备份（1 格）之后，把原工程里的模板和地形都改成 2 格，再导入备份
  await ev(ids => {
    __tmw.actions.updateTemplate(ids.tplId, { cells: [0, 0, 1, 0], cols: 2, rows: 1 });
    __tmw.actions.setTerrainCells(ids.terrainId, [0, 0, 1, 0]);
  }, geo);
  const geoAfterEdit = await probeGeo(geo);
  await page.setInputFiles('#file-project', geoPath);
  await page.waitForFunction(id => __tmw.state.project.id !== id, geo.pid, { timeout: 8000 });
  await frames();
  const geoImpId = (await state()).projId;
  const geoImp = await probeGeo(geo);
  check(geoBefore.shapeCells === 1 && geoBefore.terrainCells === 1 && geoAfterEdit.shapeCells === 2 && geoAfterEdit.terrainCells === 2 && geoImp.shapeCells === 1 && geoImp.terrainCells === 1,
    '导出 1 格的模板与地形 → 原工程改成 2 格 → 导入备份：导入工程里同 ID 的模板和地形都按备份里的 1 格解析，没有沿用原工程的缓存');
  check(geoImp.boundsCells === 1 && geoImp.shapeHit0 === geo.shapeId && geoImp.shapeHit1 === null && geoImp.terrainHit0 === geo.terrainId && geoImp.terrainHit1 === null,
    '导入工程的包围盒与命中测试同样按 1 格：第一格点得到，第二格点不到');
  await switchTo(geo.pid);
  const geoBack = await probeGeo(geo);
  await switchTo(geoImpId);
  const geoAgain = await probeGeo(geo);
  check(geoBack.shapeCells === 2 && geoBack.terrainCells === 2 && geoAgain.shapeCells === 1 && geoAgain.terrainCells === 1, '切回原工程是 2 格；再切到导入工程仍是备份里的 1 格');

  // ---------------------------------------------------------------
  step('附加', '导入校验：硬错误、软修复与资源上限');
  const clearToasts = () => ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const closeModals = async () => { const b = page.locator('#modal-root .modal-foot button'); if (await b.count()) await b.first().click(); };
  // 导入一个应当被拒绝的文件：等到出现匹配的提示，返回 { ok, text }
  const expectRejected = async (file, re, timeout) => {
    await closeModals();
    await clearToasts();
    const before = (await state()).projId;
    await page.setInputFiles('#file-project', file);
    await page.waitForFunction(src => new RegExp(src).test(document.getElementById('modal-root').innerText + document.getElementById('toast-root').innerText), re.source, { timeout: timeout || 4000 });
    const text = (await page.locator('#modal-root').innerText()) + (await page.locator('#toast-root').innerText());
    const ok = /导入失败/.test(text) && (await state()).projId === before;
    await closeModals();
    return { ok: ok, text: text };
  };
  const writeJson = (name, data) => { const f = path.join(TMP, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };

  // 硬错误：没有场景的工程
  const emptyProj = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  emptyProj.project.id = 'proj_empty_scenes'; emptyProj.project.name = '空场景测试';
  emptyProj.project.scenes = []; emptyProj.project.activeSceneId = 'sc_none';
  const emptyRes = await expectRejected(writeJson('bad-empty.json', emptyProj), /工程至少需要一个场景/);
  check(emptyRes.ok, '空场景文件被拒绝并列出“工程至少需要一个场景”，当前工程不变');

  // 硬错误：约 1 KB 的文件带着 cols = rows = 100000 的迷雾，必须在 1 秒内被拒绝
  const bomb = await ev(() => {
    const S = __tmw.Schema, p = S.newProject('迷雾炸弹');
    p.scenes[0].fog = { enabled: true, cellSize: 64, cols: 100000, rows: 100000, cells: '' };
    return { format: S.FORMAT, version: S.VERSION, exportedAt: new Date().toISOString(), project: S.serialize(p) };
  });
  const bombPath = writeJson('fog-bomb.json', bomb);
  const bombSize = fs.statSync(bombPath).size;
  const bombT0 = Date.now();
  const bombRes = await expectRejected(bombPath, /迷雾尺寸过大/, 1000);
  const bombMs = Date.now() - bombT0;
  check(bombRes.ok && bombMs <= 1000 && bombSize < 2048, '约 ' + bombSize + ' 字节、迷雾 cols = rows = 100000 的文件在 ' + bombMs + ' ms 内被拒绝并提示“迷雾尺寸过大”，当前工程不变');

  // 软修复：重复 ID（两枚棋子、两个场景、两个形状）
  const dup = await ev(() => {
    const A = __tmw, S = A.Schema, p = S.newProject('重复 ID 测试');
    const s1 = p.scenes[0], s2 = S.newScene('场景 2');
    s2.id = s1.id;
    const t1 = S.newToken({ name: '甲', x: 64, y: 64 }), t2 = S.newToken({ name: '乙', x: 128, y: 64 });
    t2.id = t1.id;
    const tpl = A.Shapes.getTemplate(p, 'tpl_builtin_square');
    const sh1 = S.newShape(tpl, 64, 128, null, 0), sh2 = S.newShape(tpl, 128, 128, null, 0);
    sh2.id = sh1.id;
    s1.tokens = [t1, t2]; s1.shapes = [sh1, sh2];
    p.scenes.push(s2);
    p.activeSceneId = s1.id;
    return { format: S.FORMAT, version: S.VERSION, exportedAt: new Date().toISOString(), project: S.serialize(p) };
  });
  await closeModals();
  await clearToasts();
  await page.setInputFiles('#file-project', writeJson('dup-ids.json', dup));
  await page.waitForFunction(() => __tmw.state.project.name === '重复 ID 测试', null, { timeout: 8000 });
  await frames();
  const dupToast = await page.locator('#toast-root').innerText();
  const dupInfo = await ev(() => {
    const A = __tmw, p = A.project(), ids = [];
    p.scenes.forEach(s => { ids.push(s.id); s.tokens.forEach(t => ids.push(t.id)); s.shapes.forEach(x => ids.push(x.id)); });
    p.shapeLibrary.forEach(t => ids.push(t.id));
    return { total: ids.length, unique: new Set(ids).size, sceneCount: p.scenes.length, sceneIds: p.scenes.map(s => s.id), shapeIds: p.scenes[0].shapes.map(x => x.id),
      tokenIds: p.scenes[0].tokens.map(t => t.id), active: A.scene().name };
  });
  check(dupInfo.total === dupInfo.unique && dupInfo.sceneCount === 2 && dupInfo.sceneIds[0] !== dupInfo.sceneIds[1] && dupInfo.shapeIds[0] !== dupInfo.shapeIds[1]
    && dupInfo.tokenIds[0] !== dupInfo.tokenIds[1] && /已自动修正 3 个重复 ID/.test(dupToast),
    '重复 ID 的文件导入成功：两枚棋子、两个场景、两个形状各自换成新 ID，提示“已自动修正 3 个重复 ID”');
  const dupRenamed = await ev(() => {
    const A = __tmw, toks = A.scene().tokens;
    A.actions.updateToken(toks[0].id, 'base', { name: '改甲' }, '改名');
    A.actions.updateToken(toks[1].id, 'base', { name: '改乙' }, '改名');
    return A.scene().tokens.map(t => t.base.name).join(',');
  });
  check(dupRenamed === '改甲,改乙' && dupInfo.active === '场景 1', '导入后两枚棋子都能按 ID 单独改名；当前场景仍是保留原 ID 的第一个场景');
  const tplDup = await ev(() => {
    const A = __tmw, S = A.Schema, p = S.newProject('重复模板 ID');
    const t1 = A.Shapes.makeCustom({ name: '模板甲', cells: [0, 0], cols: 1, rows: 1 }), t2 = A.Shapes.makeCustom({ name: '模板乙', cells: [0, 0, 1, 0], cols: 2, rows: 1 });
    t2.id = t1.id;
    p.shapeLibrary = [t1, t2];
    const sh = S.newShape(t1, 0, 0, null, 0);
    p.scenes[0].shapes = [sh];
    const report = { renamedIds: 0, droppedBindings: 0 };
    S.normalize(p, report);
    return { renamed: report.renamedIds, ids: p.shapeLibrary.map(t => t.id), ref: sh.templateId, cells: A.Shapes.resolve(p, sh).cells.length / 2, name: A.Shapes.getTemplate(p, sh.templateId).name };
  });
  check(tplDup.renamed === 1 && tplDup.ids[0] === tplDup.ref && tplDup.ids[1] !== tplDup.ref && tplDup.cells === 1 && tplDup.name === '模板甲',
    '形状库里两个同 ID 的模板：后者换新 ID 并计数，形状的引用仍指向第一个模板');

  // 软修复：坏视觉绑定
  const bindCases = [
    { file: 'bind-null.json', name: '坏绑定 null', bindings: [null] },
    { file: 'bind-stops.json', name: '坏绑定 colorStops', bindings: [{ type: 'bar', source: 'hpCurrent', max: 'hpMax', target: 'hpBar', colorStops: 'x' }] }
  ];
  for (const c of bindCases) {
    const f = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    f.project.id = 'proj_' + c.file.replace(/\W/g, '_'); f.project.name = c.name; f.project.visualBindings = c.bindings;
    await closeModals();
    await clearToasts();
    const errsBefore = errors.length;
    await page.setInputFiles('#file-project', writeJson(c.file, f));
    await page.waitForFunction(n => __tmw.state.project.name === n, c.name, { timeout: 8000 });
    await frames();
    await frames();
    const r = await ev(() => ({ binds: JSON.stringify(__tmw.state.project.visualBindings), def: JSON.stringify(__tmw.Schema.defaultBindings()) }));
    const toast = await page.locator('#toast-root').innerText();
    check(r.binds === r.def && toast.includes('已忽略 1 条无效视觉绑定') && errors.length === errsBefore,
      'visualBindings 为 ' + JSON.stringify(c.bindings) + ' 的文件导入成功：无效绑定被丢弃并回到默认绑定，提示“已忽略 1 条无效视觉绑定”，无页面错误');
  }
  const drawBad = await ev(() => {
    const A = __tmw, p = A.project(), keep = p.visualBindings;
    p.visualBindings = [null, { type: 'bar', source: 'hpCurrent', max: 'hpMax', target: 'hpBar', colorStops: 'x' }, 42];
    let threw = null;
    try { A.Render.draw(); } catch (err) { threw = err.message; }
    p.visualBindings = keep;
    A.Render.draw();
    return threw;
  });
  check(drawBad === null, '渲染层防御：工程里即使留着坏视觉绑定，绘制也不抛错');

  // 资源上限：临时调小 Schema.LIMITS 的各项，合法文件分别因超限被拒绝；测完恢复
  const cardLimitFile = await ev(() => {
    const p = __tmw.Schema.newProject('卡文上限');
    p.cards = { card_test: { id: 'card_test', name: '测试卡', text: '这是一段用来验证卡文上限的角色卡原文。', createdAt: '', updatedAt: '' } };
    return { format: __tmw.Schema.FORMAT, version: __tmw.Schema.VERSION, exportedAt: new Date().toISOString(), project: __tmw.Schema.serialize(p) };
  });
  const cardLimitPath = writeJson('card-limit.json', cardLimitFile);
  const limitCases = [
    ['assetChars', 10, /图片数据超过上限/, exportPath, '素材图片数据'],
    ['imageDim', 10, /尺寸超出上限/, exportPath, '素材与地图的宽高'],
    ['templateCells', 1, /形状库第 1 项超出上限/, exportPath, '自定义模板占格数'],
    ['templateDim', 1, /形状库第 1 项超出上限/, exportPath, '自定义模板 cols / rows'],
    ['cardChars', 5, /原文超过上限/, cardLimitPath, '角色卡原文'],
    ['sceneCells', 1, /地图尺寸超出上限/, exportPath, '场景格数'],
    ['fogCells', 1, /迷雾尺寸过大/, exportPath, '迷雾格数']
  ];
  const limitsBefore = await ev(() => Object.assign({}, __tmw.Schema.LIMITS));
  try {
    for (const [key, value, re, file, what] of limitCases) {
      await ev(([k, v]) => { __tmw.Schema.LIMITS[k] = v; }, [key, value]);
      const r = await expectRejected(file, re);
      check(r.ok, '临时把 Schema.LIMITS.' + key + ' 调小到 ' + value + '：' + what + ' 超限的文件被拒绝并说明原因，当前工程不变');
    }
    // 迷雾 base64 长度：cols × rows 在上限内，但 base64 换算后的长度超限
    await ev(() => { __tmw.Schema.LIMITS.fogCells = 16; });
    const b64 = await ev(() => { const p = __tmw.Schema.newProject('迷雾 base64 上限'); p.scenes[0].fog = { enabled: true, cellSize: 64, cols: 4, rows: 4, cells: 'A'.repeat(100) }; return { format: __tmw.Schema.FORMAT, version: __tmw.Schema.VERSION, exportedAt: new Date().toISOString(), project: __tmw.Schema.serialize(p) }; });
    const b64Res = await expectRejected(writeJson('fog-b64.json', b64), /迷雾数据过大/);
    check(b64Res.ok, '迷雾 cols × rows 在上限内、但 base64 换算后超限的文件同样被拒绝（上限按换算后的字节数计算）');
  } finally {
    await ev(orig => { Object.assign(__tmw.Schema.LIMITS, orig); }, limitsBefore);
  }
  const limitsAfter = await ev(() => Object.assign({}, __tmw.Schema.LIMITS));
  check(JSON.stringify(limitsAfter) === JSON.stringify(limitsBefore), '测试结束后 Schema.LIMITS 已恢复原值');

  await switchTo(idImp);
  st = await state();
  check(st.projId === idImp && st.projName === '验收测试工程（导入）', '切回步骤 15 导入的工程，后续流程继续使用它');

  // ---------------------------------------------------------------
  step('附加', '替换地图、删除确认、扩展接口与性能');
  await page.setInputFiles('#file-map', path.join(ASSETS, 'map2.png'));
  await page.waitForFunction(() => __tmw.scene().map.w === 1024, null, { timeout: 5000 });
  st = await state();
  check(st.tokens.length === 5 && st.shapes.length === 4 && st.grid.size === 64, '替换地图后已有对象和网格设置保留');
  check(st.fog.cols === 16 && st.fog.rows === 12 && st.fog.covered > 0, '迷雾随新地图尺寸调整并保留已有内容');
  // 删除自定义形状：提示使用情况
  await openShapeMenu('custom');
  await tplItem('L 形').locator('button:text-is("删除")').click();
  let modalText = await page.locator('#modal-root .confirm-text').innerText();
  check(/正在被 2 个场景中的 2 个形状使用/.test(modalText), '删除自定义形状前提示了使用情况');
  await page.locator('#modal-root .modal-foot button:text-is("删除")').click();
  st = await state();
  check(st.library.length === 0 && st.shapes.length === 3, '删除自定义形状后相关形状一并移除');
  await page.click('#btn-undo');
  st = await state();
  check(st.library.length === 1 && st.shapes.length === 4, '撤销后自定义形状及其形状对象恢复');
  // 删除场景：二次确认
  await page.locator('#left .list-item:has(span.name:text-is("场景 2")) button:text-is("删除")').click();
  check(/确定删除场景/.test(await page.locator('#modal-root .confirm-text').innerText()), '删除场景需要二次确认');
  await page.locator('#modal-root .modal-foot button:text-is("删除场景")').click();
  st = await state();
  check(st.scenes.length === 1, '场景已删除');
  await page.click('#btn-undo');
  check((await state()).scenes.length === 2, '撤销后场景恢复');
  // 撤销后状态一致：把地图换回去
  await page.click('#btn-undo');
  st = await state();
  check(st.map.w === 1280 && st.fog.cols === 20, '撤销“替换地图”后地图与迷雾尺寸恢复');

  // 画布操作：滚轮缩放、拖动平移、适应窗口、默认缩放；平移缩放后各图层仍然对齐
  const cam = () => ev(() => ({ scale: __tmw.Render.cam.scale, tx: __tmw.Render.cam.tx, ty: __tmw.Render.cam.ty }));
  const screenPixel = (sx, sy) => ev(([sx, sy]) => {
    const d = __tmw.Render.dpr, q = __tmw.Render.ctx.getImageData(Math.round(sx * d), Math.round(sy * d), 1, 1).data;
    return [q[0], q[1], q[2]];
  }, [sx, sy]);
  // 血条取样点按渲染层的布局（Render.barLayout）计算，任意缩放下都落在血条内部
  const barPixel = async (id) => {
    await frames();
    const p = await ev((id) => {
      const A = __tmw, t = A.findToken(id), s = A.Render.cam.scale, r = A.tokenRadius(A.scene(), t);
      const bind = A.project().visualBindings.find(b => b.type === 'bar');
      const layout = A.Render.barLayout(A.scene(), t, bind, { r: r, s: s, px: 1 / s });
      const q = A.Render.toScreen(layout.bx + layout.bw * 0.15, layout.by + layout.bh / 2);
      return [q.x, q.y];
    }, id);
    return screenPixel(p[0], p[1]);
  };
  // 死阈条取样点：按渲染层的几何参数计算，落在血条下方的死阈条内部（frac = 沿血条宽度从左到右的位置）
  const deathPixel = async (id, frac) => {
    await frames();
    return ev(([id, frac]) => {
      const A = __tmw, t = A.findToken(id), s = A.Render.cam.scale, r = A.tokenRadius(A.scene(), t);
      const bind = A.project().visualBindings.find(b => b.type === 'bar');
      const layout = A.Render.barLayout(A.scene(), t, bind, { r: r, s: s, px: 1 / s });
      const bh = layout.bh, thh = Math.max(bh * 0.6, 3 / s);
      const q = A.Render.toScreen(layout.bx + layout.bw * frac, layout.trackY + thh / 2);
      const d = A.Render.dpr, x = Math.round(q.x * d), y = Math.round(q.y * d);
      // 死阈条很细，描边抗锯齿后可能盖住中间那一行：在相邻三行里取最紫的一行
      const px = A.Render.ctx.getImageData(x, y - 1, 1, 3).data;
      let best = null, bestScore = -Infinity;
      for (let i = 0; i < 3; i++) {
        const c = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]], score = c[0] + c[2] - 2 * c[1];
        if (score > bestScore) { bestScore = score; best = c; }
      }
      return best;
    }, [id, frac]);
  };
  // 以某个地图点为锚点：滚轮放大（光标下的地图点不动），再用“移动”工具朝画布中心方向拖动平移
  const zoomPanAt = async (mx, my, wheel) => {
    const before = await cam();
    const box = await page.locator('#map-canvas').boundingBox();
    const p0 = await mapToPage(mx, my);
    const px = Math.round(p0.x), py = Math.round(p0.y);   // 鼠标坐标取整，与浏览器事件坐标一致
    const sx = px - box.x, sy = py - box.y;
    const under = () => ev(([x, y]) => { const m = __tmw.Render.toMap(x, y); return [m.x, m.y]; }, [sx, sy]);
    const under0 = await under();
    await page.mouse.move(px, py);
    await page.mouse.wheel(0, wheel);
    await frames();
    const zoomed = await cam();
    const under1 = await under();
    const dx = px > box.x + box.width / 2 ? -60 : 60, dy = py > box.y + box.height / 2 ? -40 : 40;
    await tool('pan');
    await page.mouse.move(px, py);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(px + dx * i / 6, py + dy * i / 6);
    await page.mouse.up();
    await tool('pan');
    return { before: before, zoomed: zoomed, after: await cam(), under0: under0, under1: under1, dx: dx, dy: dy };
  };
  await page.click('#btn-fit');
  await frames();
  const undoCam0 = (await state()).undo;
  const mageTok = (await state()).tokens[2];
  await viewToggle('迷雾', false);   // 先隐藏迷雾，避免遮住血条
  const z1 = await zoomPanAt(mageTok.x, mageTok.y, -400);
  check(z1.zoomed.scale > z1.before.scale * 1.3, '滚轮向上放大地图：' + z1.before.scale.toFixed(2) + ' → ' + z1.zoomed.scale.toFixed(2));
  check(Math.abs(z1.under1[0] - z1.under0[0]) < 0.5 && Math.abs(z1.under1[1] - z1.under0[1]) < 0.5, '缩放以鼠标位置为中心，光标下的地图点不变');
  check(Math.abs(z1.after.tx - z1.zoomed.tx - z1.dx) < 0.5 && Math.abs(z1.after.ty - z1.zoomed.ty - z1.dy) < 0.5 && z1.after.scale === z1.zoomed.scale, '用“移动”工具拖动平移了地图');
  check(await curTool() === 'select', '再次点击工具按钮退出移动工具');
  let bp = await barPixel(mageTok.id);
  check(bp[1] > 150 && bp[0] < 100, '平移缩放后血条仍贴在棋子下方（绿色）：' + bp.join(','));
  await page.click('#btn-fit');
  await frames();
  const fitView = await ev(() => {
    const R = __tmw.Render, a = R.toScreen(0, 0), b = R.toScreen(1280, 960);
    return { a: a, b: b, w: R.width, h: R.height, scale: R.cam.scale };
  });
  check(fitView.a.x >= -1 && fitView.a.y >= -1 && fitView.b.x <= fitView.w + 1 && fitView.b.y <= fitView.h + 1 && fitView.scale < z1.after.scale,
    '“适应窗口”后整张地图完整显示在画布内（缩放 ' + fitView.scale.toFixed(2) + '）');
  await viewToggle('迷雾', true);
  const z2 = await zoomPanAt(480, 160, -300);
  await frames();
  const fogDark = await pixel(288, 160), fogOpen = await pixel(480, 160);
  check(fogDark[0] < 60 && fogDark[1] < 60 && fogDark[2] < 70 && fogOpen[0] > 60,
    '平移缩放后迷雾仍与地图坐标对齐：遮盖格 ' + fogDark.join(',') + '，揭示格 ' + fogOpen.join(','));
  await page.click('#btn-reset-zoom');
  await frames();
  check((await cam()).scale === 1, '“默认缩放”恢复到 100%');
  check((await state()).undo === undoCam0, '缩放和平移不进入撤销历史');

  // 吸附目标：网格交点 / 格子中心 / 不吸附（棋子以中心为基准，形状以左上角为基准）
  const frac = (v, size) => ((v % size) + size) % size;      // 数值在格子内的偏移
  const tokBase = (id) => ev((id) => Object.assign({}, __tmw.findToken(id).base), id);
  const shapeOf = (id) => ev((id) => { const s = __tmw.findShape(id); return { x: s.x, y: s.y, snap: s.snap }; }, id);
  const snapSelect = () => field('#right', '吸附');
  await page.click('#btn-fit');
  await frames();
  await row(mageTok.id).locator('td.idx').click();           // 通过表格选中法师
  check((await snapSelect().inputValue()) === 'center', '新棋子默认吸附到格子中心');
  const b0 = await tokBase(mageTok.id);
  await dragMap(b0.x, b0.y, b0.x + 40, b0.y + 40);      // 跨过格子边界才会换格
  const b1 = await tokBase(mageTok.id);
  check(b1.x !== b0.x && frac(b1.x, 64) === 32 && frac(b1.y, 64) === 32, '吸附到格子中心：拖动后棋子中心落在格心 (' + b1.x + ',' + b1.y + ')');
  await snapSelect().selectOption('vertex');
  check((await tokBase(mageTok.id)).snap === 'vertex' && (await snapSelect().inputValue()) === 'vertex', '可切换为吸附到网格交点');
  await page.click('#btn-undo');
  check((await tokBase(mageTok.id)).snap === 'center' && (await snapSelect().inputValue()) === 'center', '切换吸附目标可撤销');
  await page.click('#btn-redo');
  await dragMap(b1.x, b1.y, b1.x + 40, b1.y + 40);
  const b2 = await tokBase(mageTok.id);
  check(b2.x !== b1.x && frac(b2.x, 64) === 0 && frac(b2.y, 64) === 0, '吸附到网格交点：拖动后棋子中心落在交点 (' + b2.x + ',' + b2.y + ')');
  await snapSelect().selectOption('off');
  await dragMap(b2.x, b2.y, b2.x + 10, b2.y + 7);
  const b3 = await tokBase(mageTok.id);
  check(b3.snap === 'off' && Math.abs(b3.x - b2.x - 10) <= 5 && Math.abs(b3.y - b2.y - 7) <= 5 && frac(b3.x, 64) !== 0 && frac(b3.x, 64) !== 32,
    '不吸附：棋子停在拖到的位置 (' + b3.x.toFixed(1) + ',' + b3.y.toFixed(1) + ')');
  // 形状以左上角为基准
  await clickMap(96, 352);
  st = await state();
  check(st.selection && st.selection.type === 'shape' && st.selection.id === st.shapes[0].id, '选中方形');
  const sqId = st.shapes[0].id;
  check((await snapSelect().inputValue()) === 'vertex', '新形状默认吸附到网格交点');
  const s0 = await shapeOf(sqId);
  await snapSelect().selectOption('center');
  await dragMap(s0.x + 96, s0.y + 96, s0.x + 116, s0.y + 116);
  const s1 = await shapeOf(sqId);
  check(s1.snap === 'center' && frac(s1.x, 64) === 32 && frac(s1.y, 64) === 32, '形状左上角吸附到格子中心：(' + s1.x + ',' + s1.y + ')');
  await snapSelect().selectOption('vertex');
  await dragMap(s1.x + 96, s1.y + 96, s1.x + 116, s1.y + 116);
  const s2 = await shapeOf(sqId);
  check(s2.snap === 'vertex' && frac(s2.x, 64) === 0 && frac(s2.y, 64) === 0, '形状左上角吸附到网格交点：(' + s2.x + ',' + s2.y + ')');
  // 修改网格后，开启吸附的对象按各自目标重新对齐；不吸附的保持原位
  const orcTok = (await state()).tokens[0];
  const orcBefore = await tokBase(orcTok.id);
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  await setNum('格子尺寸（像素）', 80);
  const b4 = await tokBase(orcTok.id), b5 = await tokBase(mageTok.id), s3 = await shapeOf(sqId);
  check(frac(b4.x, 80) === 40 && frac(b4.y, 80) === 40 && frac(s3.x, 80) === 0 && frac(s3.y, 80) === 0,
    '网格改为 80 后：格心棋子对齐新格心，交点形状对齐新交点');
  check(b5.x === b3.x && b5.y === b3.y, '不吸附的棋子不随网格变化移动');
  await page.click('#btn-undo');
  const orcAfter = await tokBase(orcTok.id);
  check((await state()).grid.size === 64 && orcAfter.x === orcBefore.x && orcAfter.y === orcBefore.y, '撤销后网格与对象位置恢复');
  // 旧工程里的开/关吸附设置可平滑升级
  const legacy = await ev(() => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.Schema.serialize(A.project())));
    p.scenes.forEach(function (s) { s.tokens.forEach(function (t) { t.base.snap = true; }); s.shapes.forEach(function (x) { x.snap = false; }); });
    const n = A.Schema.normalize(A.Schema.deserialize(p));
    return {
      tokens: Array.from(new Set(n.scenes[0].tokens.map(function (t) { return t.base.snap; }))).join(),
      shapes: Array.from(new Set(n.scenes[0].shapes.map(function (x) { return x.snap; }))).join()
    };
  });
  check(legacy.tokens === 'center' && legacy.shapes === 'off', '旧工程里的开/关吸附设置可平滑升级：棋子 ' + legacy.tokens + '，形状 ' + legacy.shapes);

  // 吸附目标“格子边缘”（棋子专用）：外接正方形左上角对齐网格交点，奇数格和偶数格的边缘都落在网格线上
  const undoEdge0 = (await state()).undo;
  await row(orcTok.id).locator('td.idx').click();
  const snapOpts = await snapSelect().locator('option').allTextContents();
  check(snapOpts.join(',') === '不吸附,网格交点,格子中心,格子边缘', '棋子的吸附下拉框多出“格子边缘”：' + snapOpts.join(','));
  await snapSelect().selectOption('edge');
  let eb = await tokBase(orcTok.id);
  check(eb.snap === 'edge' && frac(eb.x, 64) === 32 && frac(eb.y, 64) === 32, '1 格棋子改用“格子边缘”后立即对齐：中心在格心，边缘在网格线上');
  const snapHint = (await page.locator('#right .section:has(.section-title > span:text-is("棋子")) .muted.small-text').allTextContents()).join(' ');
  check(/左上角对齐网格线/.test(snapHint), '面板说明改为以左上角对齐：' + snapHint.slice(0, 40));
  const edgeOk = [];
  for (let n = 1; n <= 5; n++) {
    await setNum('尺寸（格）', n);
    await dragMap(eb.x, eb.y, eb.x + 40, eb.y + 40);
    eb = await tokBase(orcTok.id);
    edgeOk.push(n + '格' + (frac(eb.x - n * 32, 64) === 0 && frac(eb.y - n * 32, 64) === 0 ? '齐' : '不齐(' + eb.x + ',' + eb.y + ')'));
  }
  check(edgeOk.every(function (s) { return s.endsWith('齐'); }), '1～5 格棋子改尺寸并拖动后，左上角都在网格交点：' + edgeOk.join(' '));
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));   // 取消选中，右侧回到场景面板
  await setNum('格子尺寸（像素）', 80);
  eb = await tokBase(orcTok.id);
  check(eb.sizeCells === 5 && frac(eb.x - 200, 80) === 0 && frac(eb.y - 200, 80) === 0, '网格改为 80 后，5 格棋子的左上角重新对齐新网格：(' + eb.x + ',' + eb.y + ')');
  await page.click('#btn-undo');
  await clickMap(s2.x + 96, s2.y + 96);
  check((await snapSelect().locator('option').count()) === 3 && (await snapSelect().inputValue()) === 'vertex', '形状的吸附下拉框没有“格子边缘”');
  const shapeEdge = await ev(() => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.Schema.serialize(A.project())));
    p.scenes[0].shapes.forEach(function (x) { x.snap = 'edge'; });
    return A.Schema.normalize(A.Schema.deserialize(p)).scenes[0].shapes.map(function (x) { return x.snap; }).join();
  });
  check(shapeEdge === (await state()).shapes.map(function () { return 'vertex'; }).join(), '数据里给形状写了“格子边缘”时按网格交点处理：' + shapeEdge);
  while ((await state()).undo > undoEdge0) await page.click('#btn-undo');
  eb = await tokBase(orcTok.id);
  check(eb.snap === 'center' && eb.sizeCells === 1 && eb.x === orcBefore.x && eb.y === orcBefore.y && (await state()).grid.size === 64, '撤销后棋子恢复原来的吸附方式、尺寸和位置');

  // 地图尺寸：按格数自由调整（3～50 格），手动指定后不再跟随图片
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  st = await state();
  const undoMap0 = st.undo;
  check(st.size.cols === 20 && st.size.rows === 15 && st.size.auto, '导入图片后地图尺寸跟随图片：20×15 格');
  await setNum('宽（格）', 10);
  await setNum('高（格）', 8);
  st = await state();
  const mapExt = await ev(() => __tmw.worldExtent(__tmw.scene()));
  check(st.size.cols === 10 && st.size.rows === 8 && !st.size.auto && mapExt.w === 640 && mapExt.h === 512, '地图尺寸改为 10×8 格（640×512 像素）');
  check(st.fog.cols === 10 && st.fog.rows === 8, '迷雾随地图范围调整为 10×8');
  await setNum('宽（格）', 2);
  await setNum('高（格）', 99);
  st = await state();
  check(st.size.cols === 3 && st.size.rows === 50, '超出范围的值被限制在 3～50 格：' + st.size.cols + '×' + st.size.rows);
  while ((await state()).undo > undoMap0) await page.click('#btn-undo');
  st = await state();
  check(st.size.cols === 20 && st.size.rows === 15 && st.size.auto && st.fog.cols === 20 && st.fog.rows === 15, '撤销后地图尺寸与迷雾恢复');
  await setNum('格子尺寸（像素）', 80);
  check((await state()).size.cols === 16 && (await state()).size.rows === 12, '跟随图片时，改格子尺寸后格数按图片重新折算：16×12');
  await page.click('#btn-undo');
  await setNum('宽（格）', 10);
  await setNum('格子尺寸（像素）', 80);
  st = await state();
  check(st.size.cols === 10 && st.size.rows === 15 && !st.size.auto, '手动指定后，改格子尺寸不再改变格数：10×15');
  await btn('#right', '按图片大小').click();
  st = await state();
  check(st.size.cols === 16 && st.size.rows === 12 && st.size.auto, '“按图片大小”恢复跟随图片：16×12');
  while ((await state()).undo > undoMap0) await page.click('#btn-undo');
  st = await state();
  check(st.size.cols === 20 && st.size.rows === 15 && st.size.auto && st.grid.size === 64 && st.fog.cols === 20, '全部撤销后恢复为 20×15 格、格子 64 像素');

  // 棋子：默认属于“无”阵营（方形、灰色边缘）；外形三种、尺寸 1～5 格、填充颜色与边缘颜色分开设置
  st = await state();
  const imgTok = st.tokens[3], mage0 = st.tokens.find(t => t.id === mageTok.id);
  check(st.tokens[0].edge === '#7f8c8d' && st.tokens[0].shape === 'square', '纯色棋子默认属于“无”阵营：方形、灰色边缘：' + st.tokens[0].edge);
  check(imgTok.edge === '#7f8c8d' && imgTok.shape === 'square' && imgTok.sizeCells === 1 && mage0.shape === 'square', '图片棋子默认同样是“无”阵营：方形、灰色边缘、1 格');
  await row(mageTok.id).locator('td.idx').click();
  check((await field('#right', '外形').locator('option').count()) === 3, '外形有三种可选');
  await field('#right', '填充颜色').fill('#123456');
  await field('#right', '边缘颜色').fill('#00ff00');
  st = await state();
  const mk = () => st.tokens.find(t => t.id === mageTok.id);
  check(mk().color === '#123456' && mk().edge === '#00ff00', '填充颜色与边缘颜色可分别设置');
  await page.click('#btn-fit');
  await viewToggle('迷雾', false);
  await field('#right', '外形').selectOption('square');
  await frames();
  let tpx = await pixel(mage0.x - 27, mage0.y - 27);
  check(tpx.join(',') === '18,52,86', '方形棋子：四角有填充：' + tpx.join(','));
  tpx = await pixel(mage0.x - 32, mage0.y);
  check(tpx[1] > 150 && tpx[0] < 90 && tpx[2] < 90, '边缘颜色生效（方形左边缘为绿色）：' + tpx.join(','));
  await clickMap(mage0.x - 30, mage0.y - 30);
  check((await state()).selection && (await state()).selection.id === mageTok.id, '方形棋子的角上也能点中');
  await field('#right', '外形').selectOption('cut');
  await frames();
  tpx = await pixel(mage0.x - 30, mage0.y - 30);
  check(tpx.join(',') !== '18,52,86', '切角方形：切掉的角上没有填充：' + tpx.join(','));
  const cutFillPixels = await countFillColor(mageTok.id, [18, 52, 86]);
  check(cutFillPixels > 50, '切角方形：主体是填充颜色（格点采样 ' + cutFillPixels + ' 个纯填色像素）');
  await clickMap(mage0.x - 30, mage0.y - 30);
  check((await state()).selection === null, '切角方形的切角处点不中');
  await row(mageTok.id).locator('td.idx').click();
  await field('#right', '外形').selectOption('circle');
  await frames();
  tpx = await pixel(mage0.x - 30, mage0.y - 30);
  check(tpx.join(',') !== '18,52,86', '圆形：四角没有填充：' + tpx.join(','));
  const circleFillPixels = await countFillColor(mageTok.id, [18, 52, 86]);
  check(circleFillPixels > 50, '圆形：内部是填充颜色（格点采样 ' + circleFillPixels + ' 个纯填色像素）');
  // 图片棋子：边缘颜色可自定义
  await row(imgTok.id).locator('td.idx').click();
  await field('#right', '边缘颜色').fill('#ff00ff');
  await frames();
  tpx = await pixel(imgTok.x + 31, imgTok.y);   // 右侧描边内侧：避开内移到上缘的名字标签，取到整像素的边线色
  check(tpx[0] > 150 && tpx[1] < 110 && tpx[2] > 150, '图片棋子的边缘颜色可自定义：' + tpx.join(','));
  await field('#right', '边缘颜色').fill('#ffffff');
  // 尺寸 1～5 格
  await row(mageTok.id).locator('td.idx').click();
  await setNum('尺寸（格）', 3);
  st = await state();
  check(mk().sizeCells === 3, '棋子尺寸可设为 3 格');
  await setNum('尺寸（格）', 9);
  await setNum('尺寸（格）', 0);
  await setNum('尺寸（格）', 2.4);
  st = await state();
  check(mk().sizeCells === 2, '尺寸超出范围时限制在 1～5 格，小数取整：' + mk().sizeCells);
  await setNum('尺寸（格）', 1);
  await field('#right', '外形').selectOption('circle');
  await field('#right', '填充颜色').fill(mage0.color);
  await field('#right', '边缘颜色').fill(mage0.edge);
  await viewToggle('迷雾', true);
  st = await state();
  check(mk().sizeCells === 1 && mk().shape === 'circle' && mk().color === mage0.color && mk().edge === mage0.edge, '棋子恢复为原来的外形、颜色和尺寸');

  // 死阈：生命值降到 0 以下进入死阈，负值绝对值达到死阈（默认最大生命值的一半）时死亡；死阈可单独调整
  const isPurple = (c) => c[0] > 120 && c[2] > 140 && c[1] < 120;
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  await page.click('#btn-fit');
  await viewToggle('迷雾', false);
  const undoD0 = (await state()).undo;
  const hpRow = row(mageTok.id);
  const dataText = () => page.locator('#right .section:has(.section-title > span:text-is("数据"))').innerText();
  const tokState = (id) => ev((id) => {
    const t = __tmw.findToken(id);
    return { th: __tmw.deathThreshold(t), downed: __tmw.isDowned(t), dead: __tmw.isDead(t), raw: t.data.deathThreshold };
  }, id);
  await hpRow.locator('td.idx').click();
  check((await field('#right', '死阈').inputValue()) === '', '死阈默认为空（取最大生命值的一半）');
  check(/当前 6/.test(await dataText()) && /降到 -6 时死亡/.test(await dataText()), '面板说明当前死阈为 6：' + (await dataText()).replace(/\s+/g, ' '));
  let dpx = await deathPixel(mageTok.id, 0.12);
  check(!isPurple(dpx), '生命值为正时不显示死阈条：' + dpx.join(','));
  await hpRow.locator('input').nth(2).fill('-3');
  await hpRow.locator('input').nth(2).press('Enter');
  st = await state();
  check(st.tokens.find(t => t.id === mageTok.id).data.hpCurrent === -3, '当前生命值可以填负数');
  let ts = await tokState(mageTok.id);
  check(ts.downed && !ts.dead, '生命值 -3：进入死阈，尚未死亡');
  check(/还差 3 点/.test(await dataText()), '面板提示还差 3 点');
  const cr = await ev((c) => { const q = __tmw.util.hexToRgb(c); return [q.r, q.g, q.b]; }, mage0.color);
  // 棋子内、靠近左右侧边的纯色区（避开内移后的名字、缩写、血条、选中圈与叉号）；
  // 在左右两个候选点里取离竖向网格线最远的那个，避免网格线压暗取样像素
  const bodyPixel = async () => {
    await frames();
    return ev(([x, y]) => {
      const A = __tmw, g = A.scene().grid, R = A.Render, d = R.dpr;
      const toLine = (v, off) => { const u = (v - off) / g.size; return Math.abs(u - Math.round(u)) * g.size; };
      let best = null, bestD = -1;
      [[24, 0], [-24, 0]].forEach(function (c) {
        const dd = toLine(x + c[0], g.offsetX);
        if (dd > bestD) { bestD = dd; best = c; }
      });
      const q = R.toScreen(x + best[0], y + best[1]);
      const px = R.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data;
      return [px[0], px[1], px[2]];
    }, [mage0.x, mage0.y]);
  };
  let bpx = await bodyPixel();
  check(bpx[0] > cr[0] * 0.75 && bpx[1] > cr[1] * 0.75, '濒死（进入死阈但未死亡）的棋子不压暗、不打叉：' + bpx.join(','));
  dpx = await deathPixel(mageTok.id, 0.12);
  check(isPurple(dpx), '血条下方出现紫色死阈条，填到一半：' + dpx.join(','));
  dpx = await deathPixel(mageTok.id, 0.38);
  check(!isPurple(dpx), '死阈条右半段未填充：' + dpx.join(','));
  await hpRow.locator('input').nth(2).fill('-6');
  await hpRow.locator('input').nth(2).press('Enter');
  ts = await tokState(mageTok.id);
  check(ts.dead, '生命值 -6：达到死阈（最大生命值 12 的一半），死亡');
  check(/已死亡/.test(await dataText()), '面板提示已死亡');
  bpx = await bodyPixel();
  check(bpx[0] < cr[0] * 0.6, '突破死阈的棋子被压暗并打叉：' + bpx.join(','));
  dpx = await deathPixel(mageTok.id, 0.38);
  check(isPurple(dpx), '死阈条填满：' + dpx.join(','));
  await setNum('死阈', 10);
  ts = await tokState(mageTok.id);
  check(ts.th === 10 && !ts.dead, '把死阈改成 10 后，-6 不再算死亡');
  bpx = await bodyPixel();
  check(bpx[0] > cr[0] * 0.75, '死阈改成 10 后棋子不再压暗、不打叉：' + bpx.join(','));
  await setNum('死阈', 4);
  ts = await tokState(mageTok.id);
  check(ts.dead, '把死阈改成 4 后，-6 算死亡');
  bpx = await bodyPixel();
  check(bpx[0] < cr[0] * 0.6, '死阈改成 4 后棋子被压暗并打叉：' + bpx.join(','));
  const roundD = await ev((id) => {
    const A = __tmw, p = A.project();
    const q = A.Schema.normalize(A.Schema.deserialize(JSON.parse(JSON.stringify(A.Schema.serialize(p)))));
    return q.scenes[0].tokens.find(x => x.id === id).data.deathThreshold;
  }, mageTok.id);
  check(roundD === 4, '死阈随工程导出往返保留');
  await field('#right', '死阈').fill('');
  await field('#right', '死阈').press('Enter');
  ts = await tokState(mageTok.id);
  check(ts.raw === null && ts.th === 6, '清空死阈后回到最大生命值的一半');
  while ((await state()).undo > undoD0) await page.click('#btn-undo');
  st = await state();
  check(st.tokens.find(t => t.id === mageTok.id).data.hpCurrent === 12 && st.tokens.find(t => t.id === mageTok.id).data.hpMax === 12, '撤销后生命值恢复为 12/12');
  await viewToggle('迷雾', true);

  // 地形：内置纹理库、拖拽拉出矩形、图层顺序、面板修改、实例级占格单元、撤销
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  const undoT0 = (await state()).undo;
  check((await ev(() => __tmw.Textures.defs.length)) === 55, '内置纹理库有 55 种纹理');
  await openShapeMenu('terrain');
  check((await page.locator('.shape-submenu .tex-swatch').count()) === 56, '地形库列出 55 种纹理和“纯色”');
  await page.locator('.shape-submenu .tex-swatch[data-texture="brick"]').click();
  check((await page.locator('.shape-submenu').count()) === 0 && await curTool() === 'terrain', '点选“砖墙”后收起菜单并进入地形工具');
  await dragMap(160, 96, 416, 96);
  st = await state();
  const wall = st.shapes.find(s => s.kind === 'terrain');
  check(!!wall && wall.cols === 5 && wall.rows === 1 && wall.cells === 5 && wall.x === 128 && wall.y === 64 && wall.texture === 'brick', '沿一行拖出 1×5 的砖墙，位于 (128,64)');
  check(st.undoLabel === '放置地形', '放置地形进入编辑历史');
  const kept = await ev((id) => {
    const A = __tmw, p = A.project(), s = A.findShape(id);
    const q = A.Schema.normalize(A.Schema.deserialize(JSON.parse(JSON.stringify(A.Schema.serialize(p)))));
    const t = q.scenes[0].shapes.find(x => x.id === id);
    return !!t && t.kind === 'terrain' && t.cells.join(',') === s.cells.join(',') && t.style.texture === 'brick';
  }, wall.id);
  check(kept, '地形随工程序列化往返保留（占格单元与纹理）');
  const undoT1 = st.undo;
  await viewToggle('迷雾', false);
  await frames();
  let wpx = await pixel(160, 96);
  check(wpx[0] > 120 && wpx[0] > wpx[1] * 1.3 && wpx[0] > wpx[2] * 1.3, '墙格内是砖红色：' + wpx.join(','));
  await ev(() => __tmw.actions.addTerrain({ cols: 1, rows: 1, x: 0, y: 0 }));
  await frames();
  wpx = await pixel(32, 32);
  check(wpx.join(',') === '139,145,153', '纯色地形用填充颜色绘制：' + wpx.join(','));
  await page.click('#btn-undo');
  // 图层：地形在形状之下；重叠时先选中形状
  await ev(() => { const A = __tmw; A.actions.updateShape(A.actions.addShape('tpl_builtin_square', { size: 1 }, 128, 64, 0).id, { style: { fill: '#00ff00', fillOpacity: 1 } }); });
  await frames();
  wpx = await pixel(160, 96);
  check(wpx.join(',') === '0,255,0', '地形始终画在形状之下：' + wpx.join(','));
  await tool('terrain');
  await clickMap(160, 96);
  st = await state();
  check(st.selection && st.selection.type === 'shape' && st.shapes.find(s => s.id === st.selection.id).kind === 'area', '形状与地形重叠时先选中形状');
  while ((await state()).undo > undoT1) await page.click('#btn-undo');
  // 选中地形：面板、尺寸、纹理、色调、显示开关
  await clickMap(160, 96);
  st = await state();
  check(st.selection && st.selection.id === wall.id && (await page.locator('#right .section-title > span:first-child').first().textContent()) === '地形', '点击墙选中地形，右侧显示地形面板');
  await setNum('宽（格）', 3);
  st = await state();
  const w2 = st.shapes.find(s => s.id === wall.id);
  check(w2.cols === 3 && w2.rows === 1 && w2.cells === 3 && w2.x === 128 && w2.y === 64, '面板里把墙改成 3×1，位置不变');
  await page.locator('#right .tex-group:text-is("墙体") + .tex-grid .tex-swatch:has(span.name:text-is("石墙"))').click();
  await frames();
  wpx = await pixel(160, 96);
  check(Math.abs(wpx[0] - wpx[2]) < 40 && wpx[0] > 90, '换成石墙后是灰色：' + wpx.join(','));
  const stonePx = wpx.join(',');
  await field('#right', '色调').fill('#6688ff');
  await frames();
  wpx = await pixel(160, 96);
  check(wpx[2] > wpx[0] + 30, '色调把纹理染成偏蓝：' + wpx.join(','));
  await btn('#right', '重置色调').click();
  await viewToggle('地形', false);
  await frames();
  wpx = await pixel(160, 96);
  check(wpx.join(',') !== stonePx, '关闭“地形”显示后墙不再绘制：' + wpx.join(','));
  await viewToggle('地形', true);
  await btn('#right', '旋转').click();
  st = await state();
  const w3 = st.shapes.find(s => s.id === wall.id);
  check(w3.rotation === 1 && w3.x === 192 && w3.y === 0, '旋转后 3×1 变成 1×3，按网格重新对齐到 (192,0)');
  // 实例级占格单元：扩展入口，改写后外接框与位置自动归一化
  await ev((id) => __tmw.actions.setTerrainCells(id, [0, 0, 1, 0, 0, 1]), wall.id);
  st = await state();
  const w4 = st.shapes.find(s => s.id === wall.id);
  check(w4.cells === 3 && w4.cols === 2 && w4.rows === 2 && !(await ev((id) => __tmw.Shapes.isRect(__tmw.findShape(id).cells, 2, 2), wall.id)), '占格单元可以直接改写：2×2 的外接框里保留 3 格');
  check((await field('#right', '宽（格）').isDisabled()) === true, '不规则地形不能直接改尺寸');
  await page.keyboard.press('Delete');
  st = await state();
  check(!st.shapes.some(s => s.id === wall.id) && st.undoLabel === '删除地形', 'Delete 删除地形，历史标签为“删除地形”');
  while ((await state()).undo > undoT0) await page.click('#btn-undo');
  await viewToggle('迷雾', true);
  st = await state();
  check(st.shapes.length === 4 && !st.shapes.some(s => s.kind === 'terrain') && st.undo === undoT0 && await curTool() === 'select', '全部撤销后恢复原状');

  // 立体墙、物件、覆盖：邻格感知、描边与投影、默认边框、透明与色调、旋转
  await viewToggle('迷雾', false);
  const cam0 = await ev(() => Object.assign({}, __tmw.Render.cam));
  const OX = 30, OY = 30;   // 放在远离已有形状和棋子的位置，读取像素时不会互相遮挡
  await ev(([ox, oy]) => { const c = __tmw.Render.cam; c.scale = 1; c.tx = 40 - ox * 64; c.ty = 40 - oy * 64; __tmw.Render.requestDraw(); }, [OX, OY]);
  await frames();
  const undoR0 = (await state()).undo;
  const tilePx = (id, variant, x, y) => ev(([id, variant, x, y]) => Array.from(__tmw.Textures.tile(id, '#ffffff', variant).getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)), [id, variant, x, y]);
  const texel = (cx, cy, tx, ty) => pixel((OX + cx) * 64 + tx * 4 + 2, (OY + cy) * 64 + ty * 4 + 2);   // 第 cx、cy 格里的第 tx、ty 个贴图像素（每格 16×16 个，每个占 4 个地图像素）
  const same = (a, b) => a.join(',') === b.join(',');
  const groups = await ev(() => __tmw.Textures.groups().map(g => g.group + ':' + g.items.length));
  check(groups.join('|') === '立体墙体:6|墙体:6|立体门窗:3|门窗:3|地面:6|流体:3|覆盖物:6|家具:9|陈设:9|隔断:4', '地形库按分组排列，立体系列排在前面：' + groups.join('|'));
  await ev(([x, y]) => __tmw.actions.addTerrain({ texture: 'flagstone', cols: 6, rows: 6, x: x, y: y }), [OX * 64, OY * 64]);
  const wallId = await ev(([x, y]) => __tmw.actions.addTerrain({ texture: 'brick_relief', cols: 1, rows: 3, x: x, y: y, border: false }).id, [(OX + 1) * 64, (OY + 1) * 64]);
  await ev(() => __tmw.select(null, null));
  await frames();
  const topPx = await tilePx('brick_relief', 'top', 8, 8), frontPx = await tilePx('brick_relief', 'front', 8, 8);
  check(same(await texel(1, 1, 8, 8), topPx) && same(await texel(1, 2, 8, 8), topPx), '立体墙：南侧还有墙的格子画顶面');
  check(same(await texel(1, 3, 8, 8), frontPx) && !same(frontPx, topPx) && same(await texel(1, 3, 8, 2), await tilePx('brick_relief', 'top', 8, 2)),
    '立体墙：最南一格画"顶盖 + 正面"');
  const rim = await ev(() => __tmw.Textures.rim('brick_relief'));
  check(same(await texel(1, 1, 8, 0), rim.n) && same(await texel(1, 2, 0, 8), rim.side) && same(await texel(1, 2, 15, 8), rim.side), '立体墙：外露的北、西、东边各有一道描边');
  const lit = await texel(4, 4, 8, 1), shade = await texel(1, 4, 8, 1);
  check(shade.every((v, i) => v < lit[i] - 6 && v > lit[i] * 0.7), '立体墙：南沿向下投半透明阴影（' + shade.join(',') + ' 对 ' + lit.join(',') + '）');
  // 物件：透明底、默认不描边框、色调只染精灵本身、随地形旋转
  const tableId = await ev(([x, y]) => __tmw.actions.addTerrain({ texture: 'table', cols: 1, rows: 1, x: x, y: y }).id, [(OX + 3) * 64, (OY + 1) * 64]);
  await ev(() => __tmw.select(null, null));
  await frames();
  check((await ev((id) => __tmw.findShape(id).style.border, tableId)) === false, '物件地形默认不描边框');
  check(same(await texel(3, 1, 0, 0), await tilePx('flagstone', '', 0, 0)), '物件精灵的透明处露出下面的地面');
  check(same(await texel(3, 1, 8, 4), await tilePx('table', '', 8, 4)), '物件精灵画在格子里');
  await ev((id) => __tmw.actions.updateShape(id, { style: { tint: '#6688ff' } }, '修改地形色调'), tableId);
  await frames();
  const tinted = await texel(3, 1, 8, 4), plain = await tilePx('table', '', 8, 4);
  check(same(await texel(3, 1, 0, 0), await tilePx('flagstone', '', 0, 0)) && tinted[0] < plain[0] - 60 && Math.abs(tinted[2] - plain[2]) <= 2,
    '色调只染精灵本身，透明处不变：' + tinted.join(','));
  await ev((id) => __tmw.actions.updateShape(id, { style: { tint: '#ffffff' }, rotation: 1 }, '旋转地形'), tableId);
  await ev(() => __tmw.select(null, null));
  await frames();
  check(same(await texel(3, 1, 13, 4), await tilePx('table', '', 4, 2)), '物件精灵随地形顺时针旋转 90°');
  // 覆盖：内部平铺，外露边镶边
  const carpetId = await ev(([x, y]) => __tmw.actions.addTerrain({ texture: 'carpet_red', cols: 2, rows: 2, x: x, y: y }).id, [(OX + 4) * 64, (OY + 3) * 64]);
  await ev(() => __tmw.select(null, null));
  await frames();
  const gold = [217, 178, 74];
  check(same(await texel(4, 3, 8, 0), gold) && same(await texel(5, 4, 8, 15), gold) && same(await texel(5, 4, 15, 8), gold) && same(await texel(4, 3, 0, 8), gold),
    '覆盖地形：外露的四边镶金边');
  check(same(await texel(5, 4, 8, 0), await tilePx('carpet_red', '', 8, 0)) && same(await texel(4, 3, 8, 8), await tilePx('carpet_red', '', 8, 8))
    && (await ev((id) => __tmw.findShape(id).style.border, carpetId)) === false, '覆盖地形：内部平铺原贴图，默认不描边框');
  // 右侧面板：按分组列出纹理，并说明画法
  await ev((id) => __tmw.select('shape', id), wallId);
  await frames();
  const info = await page.locator('#right .muted.small-text').first().textContent();
  check(info.includes('立体，侧面朝南') && (await page.locator('#right .tex-group').count()) === 10, '右侧面板按分组列出纹理，并说明画法：' + info);
  // 地形工具：按纹理决定默认边框
  await openShapeMenu('terrain');
  await page.locator('.shape-submenu .tex-swatch[data-texture="table"]').click();
  await clickMap((OX + 5) * 64 + 32, (OY + 5) * 64 + 32);
  const toolTable = (await state()).shapes.filter(s => s.kind === 'terrain').pop();
  check(toolTable.texture === 'table' && (await ev((id) => __tmw.findShape(id).style.border, toolTable.id)) === false, '用地形工具放置物件：默认不描边框');
  await openShapeMenu('terrain');
  await page.locator('.shape-submenu .tex-swatch[data-texture="brick_relief"]').click();
  await clickMap((OX + 5) * 64 + 32, (OY + 5) * 64 + 32);
  const toolWall = (await state()).shapes.filter(s => s.kind === 'terrain').pop();
  check(toolWall.texture === 'brick_relief' && toolWall.id !== toolTable.id && (await ev((id) => __tmw.findShape(id).style.border, toolWall.id)) === true, '用地形工具放置立体墙：默认描边框');
  await tool('terrain');
  while ((await state()).undo > undoR0) await page.click('#btn-undo');
  await ev((c) => { Object.assign(__tmw.Render.cam, c); __tmw.Render.requestDraw(); }, cam0);
  await viewToggle('迷雾', true);
  await frames();
  st = await state();
  check(st.shapes.length === 4 && !st.shapes.some(s => s.kind === 'terrain') && st.undo === undoR0 && await curTool() === 'select', '立体、物件、覆盖地形全部撤销后恢复原状');

  // 旋转：形状库里的旋转（内置 / 自定义）与已放置形状的旋转（右侧面板 / 右键菜单）
  const shapeGeo = (id) => ev((id) => { const A = __tmw, g = A.Shapes.resolve(A.project(), A.findShape(id)); return { cells: g.cells.join(','), cols: g.cols, rows: g.rows }; }, id);
  const shapeState = (id) => ev((id) => { const s = __tmw.findShape(id); return { x: s.x, y: s.y, rotation: s.rotation }; }, id);
  const legacyGeo = await ev(() => {
    const g = __tmw.Shapes.resolve(__tmw.project(), { templateId: 'tpl_builtin_cornerCut', params: { size: 4, cut: 1 }, rotation: 1 });
    return g ? g.cells.length / 2 + ' 格 ' + g.cols + '×' + g.rows : '缺失';
  });
  check(legacyGeo === '12 格 4×4', '旧工程里已放置的缺角方形仍能解析和旋转（只是不再出现在形状库）：' + legacyGeo);
  // 1) 右侧面板：已放置的形状顺时针旋转 90°
  await clickMap(736, 288);
  st = await state();
  const triId = st.shapes[2].id;
  check(st.selection && st.selection.type === 'shape' && st.selection.id === triId, '选中直角三角形');
  const tri0 = await shapeState(triId), triGeo0 = await shapeGeo(triId);
  check(triGeo0.cells === '0,0,0,1,1,1,0,2,1,2,2,2', '直角三角形默认直角在左下角（3×3 · 6 格）');
  await btn('#right', '旋转').click();
  const tri1 = await shapeState(triId);
  check(tri1.rotation === 1 && (await shapeGeo(triId)).cells === '2,0,1,0,1,1,0,0,0,1,0,2', '右侧面板“旋转”后顺时针转 90°，直角移到左上角');
  check(tri1.x === tri0.x && tri1.y === tri0.y, '外接框为方形的形状旋转后位置不变');
  st = await state();
  check(st.undoLabel === '旋转形状', '旋转进入编辑历史：' + st.undoLabel);
  await page.click('#btn-undo');
  check((await shapeState(triId)).rotation === 0 && (await shapeGeo(triId)).cells === triGeo0.cells, '撤销旋转后恢复原状');
  await page.click('#btn-redo');
  check((await shapeState(triId)).rotation === 1, '重做旋转');
  // 2) 右键菜单：再转 90°
  await clickMap(736, 288, { button: 'right' });
  await page.locator('.ctx-menu .ctx-item:text-is("旋转形状")').click();
  check((await shapeState(triId)).rotation === 2, '右键菜单“旋转形状”再转 90°（共 180°）');
  await page.click('#btn-undo');
  await page.click('#btn-undo');
  check((await shapeState(triId)).rotation === 0, '两次旋转可分别撤销');
  // 3) 形状库里的内置形状：旋转只影响之后放置的形状
  await openShapeMenu('builtin');
  await tplItem('直角三角形').locator('label.field:has(span.field-label:text-is("底边（格）")) input').fill('4');
  await tplItem('直角三角形').locator('label.field:has(span.field-label:text-is("底边（格）")) input').press('Enter');
  await tplItem('直角三角形').locator('label.field:has(span.field-label:text-is("高（格）")) input').fill('2');
  await tplItem('直角三角形').locator('label.field:has(span.field-label:text-is("高（格）")) input').press('Enter');
  check((await tplItem('直角三角形').locator('span.meta').textContent()) === '4×2 · 4 格', '在二级菜单里修改尺寸参数：4×2 · 4 格');
  const undoLib = (await state()).undo;
  await tplItem('直角三角形').locator('button:text-is("旋转")').click();
  check((await tplItem('直角三角形').locator('span.meta').textContent()) === '2×4 · 4 格', '在形状库里旋转内置形状：宽高互换为 2×4');
  check((await state()).undo === undoLib && (await shapeState(triId)).rotation === 0, '形状库里的旋转不改工程数据，也不影响已放置的形状');
  await tplItem('直角三角形').locator('button:text-is("放置")').click();
  await clickMap(1000, 800);
  st = await state();
  const libTri = st.shapes.find(s => s.id !== triId && s.templateId === 'tpl_builtin_rightTriangle');
  check(!!libTri && libTri.rotation === 1 && (await shapeGeo(libTri.id)).cols === 2, '从形状库放置的形状带着旋转（90°，2×4）');
  await page.click('#btn-undo');
  await tool('shape');
  check((await state()).shapes.length === 4, '撤销后场景恢复为 4 个形状');
  // 4) 形状库里的自定义形状：模板旋转，所有使用它的形状一起跟着转
  await openShapeMenu('custom');
  await tplItem('L 形').locator('button:text-is("旋转")').click();
  st = await state();
  check(st.library[0].cells.join(',') === '5,0,4,0,3,0,3,1,3,2' && st.undoLabel === '旋转自定义形状', '自定义形状在形状库里旋转：占格单元顺时针转 90°');
  check((await shapeGeo(st.shapes[3].id)).cells === '5,0,4,0,3,0,3,1,3,2', '使用该自定义形状的形状对象一起旋转');
  await page.click('#btn-undo');
  check((await state()).library[0].cells.join(',') === '0,0,0,1,0,2,1,2,2,2', '撤销后自定义形状恢复原状');
  // 5) 非方形形状：绕外接框中心旋转，再按吸附重新对齐左上角
  await btn('#left', '新建自定义形状').click();
  await page.locator('.shape-editor input[type="text"]').fill('长条');
  await page.locator('.shape-editor input[type="number"]').nth(0).fill('4');
  await page.locator('.shape-editor input[type="number"]').nth(0).press('Enter');
  await page.locator('.shape-editor input[type="number"]').nth(1).fill('2');
  await page.locator('.shape-editor input[type="number"]').nth(1).press('Enter');
  const box2 = await (page.locator('.shape-editor .editor-grid canvas')).boundingBox();
  const cs2 = box2.width / 4;
  for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 4; cx++) await page.mouse.click(box2.x + (cx + 0.5) * cs2, box2.y + (cy + 0.5) * cs2);
  check((await page.locator('.shape-editor .editor-side .muted').textContent()) === '已占用 8 格', '新建 4×2 的自定义形状“长条”');
  await btn('.modal', '保存到形状库').click();
  await clickMap(288, 800);   // 取格子中部，避免落在格子边界上
  st = await state();
  const barId = st.shapes.find(s => s.name === '长条').id;
  const bar0 = await shapeState(barId);
  check(bar0.x === 128 && bar0.y === 704, '长条放置在 (128,704)');
  await btn('#right', '旋转').click();
  const bar1 = await shapeState(barId), barGeo = await shapeGeo(barId);
  check(bar1.rotation === 1 && barGeo.cols === 2 && barGeo.rows === 4 && barGeo.cells.split(',').length === 16, '4×2 的自定义形状旋转后变为 2×4');
  check(bar1.x === bar0.x + 64 && bar1.y === bar0.y - 64, '非方形形状绕中心旋转后仍吸附在网格交点：(128,704) → (192,640)');
  await page.click('#btn-undo');
  await page.click('#btn-undo');
  await page.click('#btn-undo');
  await tool('shape');
  st = await state();
  check(st.library.length === 1 && st.shapes.length === 4 && st.library[0].name === 'L 形', '撤销旋转、放置和新建后恢复原状');

  // 快捷键：Esc 回到选择工具、Delete 删除所选对象；菜单、弹窗和输入框各有自己的规则
  const keysList = await ev(() => __tmw.Keys.list().map(g => g.group + '：' + g.items.map(i => i.keys.join('/') + ' → ' + i.label).join('；')).join(' | '));
  check(/Esc/.test(keysList) && /Del/.test(keysList), '快捷键登记表可列出全部快捷键：' + keysList);
  await tool('shape');
  check(await curTool() === 'shape', '进入形状工具');
  await page.keyboard.press('Escape');
  check(await curTool() === 'select', '按 Esc 回到选择工具');
  await openShapeMenu('builtin');
  await page.keyboard.press('Escape');
  check((await page.locator('.shape-submenu').count()) === 0 && await curTool() === 'select', '二级菜单打开时按 Esc 只收起菜单');
  await tool('fog');
  await btn('#left', '新建自定义形状').click();
  check((await page.locator('#modal-root .modal').count()) === 1 && await curTool() === 'fog', '在迷雾工具中打开了弹窗');
  await page.keyboard.press('Escape');
  check((await page.locator('#modal-root .modal').count()) === 0 && await curTool() === 'fog', '有弹窗时按 Esc 只关闭弹窗，不切换工具');
  await page.keyboard.press('Escape');
  check(await curTool() === 'select', '再按一次 Esc 回到选择工具');
  const tokN = (await state()).tokens.length;
  await row(mageTok.id).locator('td.idx').click();
  check((await state()).selection && (await state()).selection.id === mageTok.id, '选中法师');
  await page.keyboard.press('Delete');
  st = await state();
  check(st.tokens.length === tokN - 1 && !st.tokens.some(t => t.id === mageTok.id), '按 Delete 删除了所选棋子');
  await page.click('#btn-undo');
  check((await state()).tokens.length === tokN, '撤销后棋子恢复');
  await clickMap(96, 352, { button: 'right' });
  st = await state();
  check((await page.locator('.ctx-menu').count()) === 1 && st.selection && st.selection.id === st.shapes[0].id, '右键菜单已打开，并选中了方形');
  await page.keyboard.press('Escape');
  st = await state();
  check((await page.locator('.ctx-menu').count()) === 0 && st.shapes.length === 4 && st.selection && st.selection.id === st.shapes[0].id, '右键菜单打开时按 Esc 只收起菜单；已在选择工具时不会取消选中');
  await page.keyboard.press('Delete');
  st = await state();
  check(st.shapes.length === 3 && st.undoLabel === '删除形状', '按 Delete 删除了所选形状');
  await page.click('#btn-undo');
  check((await state()).shapes.length === 4, '撤销后形状恢复');
  // 焦点在输入框里：Delete 只改文字
  await row(mageTok.id).locator('td.idx').click();
  const nameInput = row(mageTok.id).locator('input').nth(0);
  await nameInput.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  st = await state();
  check(st.tokens.length === tokN && st.tokens.find(t => t.id === mageTok.id).name === '师', '焦点在输入框时按 Delete 只删文字，不删除棋子');
  await nameInput.fill('法师');
  await nameInput.press('Enter');
  check((await state()).tokens.find(t => t.id === mageTok.id).name === '法师', '棋子名称已恢复');
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  await page.keyboard.press('Delete');
  check((await state()).tokens.length === tokN && (await state()).shapes.length === 4, '没有选中对象时按 Delete 不删除任何东西');
  await row(mageTok.id).locator('td.idx').click();
  await page.keyboard.press('Control+Delete');
  check((await state()).tokens.length === tokN, 'Ctrl+Delete 不触发删除（按键组合不同）');
  await ev(() => __tmw.select(null, null, { source: 'canvas' }));
  await btn('#topbar', '快捷键').click();
  const helpText = (await page.locator('#modal-root .modal').innerText()).replace(/\s+/g, ' ');
  check(/Esc/.test(helpText) && /Del/.test(helpText) && /回到选择工具/.test(helpText) && /删除所选/.test(helpText), '顶栏“快捷键”按钮打开说明面板：' + helpText);
  await page.keyboard.press('Escape');
  check((await page.locator('#modal-root .modal').count()) === 0, '按 Esc 关闭说明面板');
  // 性能：约百枚棋子 + 多个形状
  const perf = await ev(() => {
    const scene = __tmw.scene();
    for (let i = 0; i < 96; i++) {
      __tmw.actions.addToken({ name: '测试 ' + i, x: 64 * (i % 18) + 32, y: 64 * Math.floor(i / 18) + 32, color: __tmw.Schema.TOKEN_COLORS[i % 10] });
      if (i % 4 === 0) __tmw.actions.addShape('tpl_builtin_circle', { radius: 2 }, 64 * (i % 18), 64 * Math.floor(i / 18));
    }
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) __tmw.Render.draw();
    const fitMs = (performance.now() - t0) / 30;
    __tmw.Render.cam.scale = 1.5; __tmw.Render.cam.tx = -200; __tmw.Render.cam.ty = -100;
    const t1 = performance.now();
    for (let i = 0; i < 30; i++) __tmw.Render.draw();
    const zoomMs = (performance.now() - t1) / 30;
    return { tokens: scene.tokens.length, shapes: scene.shapes.length, fitMs: fitMs, zoomMs: zoomMs };
  });
  console.log('  性能：' + perf.tokens + ' 枚棋子 + ' + perf.shapes + ' 个形状，单帧绘制 ' + perf.fitMs.toFixed(2) + ' ms（适应窗口）/ ' + perf.zoomMs.toFixed(2) + ' ms（放大）');
  check(perf.fitMs < 16 && perf.zoomMs < 16, '百枚棋子下每帧绘制耗时低于 16 ms');
  await page.click('#btn-fit');
  await frames();
  await shot('15-many-tokens.png');

  // 扩展接口：登记新字段、新形状生成器、新视觉绑定和新工具，都不需要改动现有模块
  const ext = await ev(() => {
    const A = __tmw;
    // 1) 棋子字段：登记后表格与右侧面板自动出现对应控件
    A.Schema.registerField({ id: 'tempHp', label: '临时生命值', type: 'number', group: 'data', width: 88 });
    // 2) 形状生成器：与内置形状同一套模板结构
    A.Shapes.registerGenerator('line', {
      label: '直线',
      params: [{ key: 'length', label: '长度（格）', min: 1, max: 40, def: 3 }],
      clamp: function (p) { return { length: Math.min(40, Math.max(1, Math.round(Number(p.length) || 3))) }; },
      build: function (p) { const cells = []; for (let x = 0; x < p.length; x++) cells.push(x, 0); return { cells: cells, cols: p.length, rows: 1 }; }
    });
    // 3) 视觉绑定：新类型由渲染层按注册表分发
    window.__extBadge = 0;
    A.Render.registerBinding('badge', function () { window.__extBadge++; });
    A.project().visualBindings.push({ id: 'ext-badge', type: 'badge', source: 'tempHp', target: 'badge', label: '临时生命值标记' });
    // 4) 工具：登记后自动获得工具栏按钮
    window.__extClicks = [];
    A.Tools.register({ id: 'marker', label: '标记', down: function (p) { window.__extClicks.push([Math.round(p.mx), Math.round(p.my)]); } });
    A.refresh();
    A.Render.draw();
    return { fields: A.Schema.FIELDS.length, badge: window.__extBadge, tokens: A.scene().tokens.length, builtin: A.Shapes.BUILTIN.map(t => t.id) };
  });
  check(ext.fields === 22 && ext.builtin.indexOf('tpl_builtin_line') > 0, '登记自定义字段和形状生成器后无需改动现有模块（内置字段 21 项，加扩展字段共 22 项）');
  check(ext.badge === ext.tokens, '新视觉绑定类型按注册表分发到每枚棋子（' + ext.badge + '/' + ext.tokens + '）');
  check((await page.locator('#bottom-body thead th:text-is("临时生命值")').count()) === 1, '数据表自动出现新字段列');
  await openShapeMenu('builtin');
  check((await tplItem('直线').count()) === 1, '形状库二级菜单自动出现新形状');
  check((await page.locator('#tool-buttons .tool-btn[data-tool="marker"]').count()) === 1, '工具栏自动出现新工具按钮');
  // 新字段可编辑、可撤销、可重做
  const firstId = (await state()).tokens[0].id;
  await row(firstId).locator('input[data-field="tempHp"]').fill('5');
  check((await state()).tokens[0].data.tempHp === 5, '在表格中编辑新字段');
  await page.click('#btn-undo');
  check((await state()).tokens[0].data.tempHp === null, '新字段的修改可撤销');
  await page.click('#btn-redo');
  check((await state()).tokens[0].data.tempHp === 5, '新字段的修改可重做');
  // 新生成器的形状可以放置，并解析出占格单元
  await openShapeMenu('builtin');
  await tplItem('直线').locator('button:text-is("放置")').click();
  await clickMap(300, 500);
  st = await state();
  const lineShape = st.shapes.find(s => s.templateId === 'tpl_builtin_line');
  const lineGeo = lineShape ? await ev((id) => {
    const A = __tmw, g = A.Shapes.resolve(A.project(), A.scene().shapes.find(s => s.id === id));
    return g.cells.length / 2 + ' 格 ' + g.cols + '×' + g.rows;
  }, lineShape.id) : '未放置';
  check(!!lineShape && lineGeo === '3 格 3×1', '新生成器的形状可放置并解析出占格单元：' + lineGeo);
  await tool('shape');
  check(await curTool() === 'select', '再次点击工具按钮退出形状工具');
  // 新工具收到画布事件
  await tool('marker');
  await clickMap(640, 480);
  check((await ev(() => window.__extClicks.length)) === 1 && (await ev(() => window.__extClicks[0].join(','))) === '640,480', '新工具收到画布事件');
  await tool('marker');
  check(await curTool() === 'select', '再次点击新工具按钮退出');
  // 5) 快捷键：登记后立即生效并出现在说明列表里；先登记的优先，场景条件不满足的后登记项不触发
  const keyIds = await ev(() => {
    const A = __tmw;
    window.__keyLog = [];
    A.Keys.register({ id: 'ext-key', keys: 'Ctrl+Shift+U', group: '扩展', label: '扩展快捷键', run: function (ctx) { window.__keyLog.push(ctx.combo); } });
    A.Keys.register({ id: 'ext-key-guarded', keys: 'Ctrl+Shift+U', hidden: true, when: function () { return false; }, run: function () { window.__keyLog.push('guarded'); } });
    return A.Keys.list().map(g => g.items.map(i => i.id).join(',')).join('|');
  });
  check(keyIds.indexOf('ext-key') >= 0 && keyIds.indexOf('ext-key-guarded') < 0, '登记的快捷键出现在说明列表里，隐藏项不出现');
  await page.keyboard.press('Control+Shift+U');
  check((await ev(() => window.__keyLog.join(','))) === 'Ctrl+Shift+U', '扩展快捷键生效：' + (await ev(() => window.__keyLog.join(','))));
  await ev(() => { __tmw.Keys.unregister('ext-key'); __tmw.Keys.unregister('ext-key-guarded'); });
  check(!(await ev(() => __tmw.Keys.list().some(g => g.items.some(i => i.id === 'ext-key')))), '注销后不再出现在说明列表里');
  // 扩展数据有独立存放位置，并随工程序列化往返保留
  const extOk = await ev(() => {
    const A = __tmw, p = A.project(), s = A.scene(), i = p.scenes.indexOf(s);
    p.ext.ruleModule = { version: 1 }; s.ext.turn = 3; s.tokens[0].ext.ownerId = 'u_1'; s.shapes[0].ext.tag = 'area';
    const round = A.Schema.normalize(A.Schema.deserialize(JSON.parse(JSON.stringify(A.Schema.serialize(p)))));
    return round.ext.ruleModule.version === 1 && round.scenes[i].ext.turn === 3 && round.scenes[i].tokens[0].ext.ownerId === 'u_1'
      && round.scenes[i].shapes[0].ext.tag === 'area' && round.scenes[i].tokens[0].data.tempHp === 5;
  });
  check(extOk, '扩展数据（ext）与新字段值随工程序列化往返保留');
  // 编辑历史使用统一的操作描述
  const patchDesc = await ev(() => {
    const e = __tmw.History.undoStack[__tmw.History.undoStack.length - 1];
    return e ? e.patches.map(p => p.op + ':' + p.path.join('/')) : [];
  });
  check(patchDesc.length > 0 && patchDesc.every(s => /^(set|insert|remove):/.test(s)), '编辑历史使用统一的操作描述：' + patchDesc.join(' | '));

  // 角色卡：绑定时改名并按卡片重置生命值；识别规则；查看、更换、解除、撤销、复制、导出
  const cardInfo = await ev(() => {
    const S = __tmw.Schema, one = (t) => { const r = S.cardInfo(t); return r.name + '|' + r.maxHp; };
    return [one('稀树草原斑纹大蛞蝓\nHP 10+（体质+力量/2）x5=45'), one('# **地精** 队长\n生命值：20/35'), one('石像鬼\n最大生命值 60\n体力 12'), one('1. `石像鬼`\nHP = 10 + 5 = 15'), one('无名\n没有数值')].join(' ; ');
  });
  check(cardInfo === '稀树草原斑纹大蛞蝓|45 ; 地精 队长|35 ; 石像鬼|60 ; 石像鬼|15 ; 无名|null', '角色卡识别：名字去掉 Markdown 标记；生命值取“=”后的数或“当前/最大”的后者：' + cardInfo);
  st = await state();
  const cardTok = st.tokens[4];
  const ct = () => st.tokens.find(t => t.id === cardTok.id);
  await row(cardTok.id).locator('td.idx').click();
  check((await btn('#right', '粘贴或导入角色卡').count()) === 1, '未绑定的棋子显示“粘贴或导入角色卡”');
  await setNum('死阈', 7);
  await btn('#right', '粘贴或导入角色卡').click();
  const CARD = '稀树草原斑纹大蛞蝓\n性别:雌\n【衍生属性】\nHP 10+（体质+力量/2）x5=45\nMP智力+魅力=10\n速度:6';
  await page.locator('#modal-root .card-bind-text').fill(CARD);
  check(/识别到最大生命值 45/.test(await page.locator('#modal-root .modal-body').innerText()), '对话框实时显示识别到的生命值');
  await btn('.modal', '绑定').click();
  st = await state();
  check(ct().name === '稀树草原斑纹大蛞蝓' && ct().abbr === '稀' && ct().data.hpMax === 45 && ct().data.hpCurrent === 45, '绑定后棋子改名、缩写取名字第一个字，最大生命值 45，当前生命值重置为 45');
  check((await ev((id) => __tmw.deathThreshold(__tmw.findToken(id)), cardTok.id)) === 22.5, '绑定角色卡后死阈回到默认（最大生命值 45 的一半）');
  check((await ev((id) => { const A = __tmw; return A.Schema.cardOfToken(A.project(), A.findToken(id)).text; }, cardTok.id)) === CARD && (await row(cardTok.id).locator('input').nth(0).inputValue()) === '稀树草原斑纹大蛞蝓',
    '卡片文本已保存到工程级角色卡库，棋子通过 cardId 引用它，数据表同步显示新名字');
  await row(cardTok.id).locator('input').nth(2).fill('30');
  st = await state();
  check(ct().data.hpCurrent === 30 && ct().data.hpMax === 45, '绑定后生命值仍可手动修改');
  await btn('#right', '查看').click();
  check((await page.locator('#modal-root .card-text').innerText()).indexOf('HP 10+') >= 0, '“查看”弹窗显示角色卡全文');
  await page.keyboard.press('Escape');
  await page.click('#btn-undo');
  await page.click('#btn-undo');
  st = await state();
  check(ct().name === cardTok.name && ct().abbr === cardTok.abbr && ct().data.hpMax === null && ct().data.hpCurrent === null && (await ev((id) => __tmw.findToken(id).cardId, cardTok.id)) === null
    && (await ev(() => Object.keys(__tmw.project().cards).length)) === 0, '撤销绑定后名字、缩写、引用和生命值全部还原，新建的卡库条目也一并撤销');
  await page.click('#btn-redo');
  st = await state();
  check(ct().name === '稀树草原斑纹大蛞蝓' && ct().data.hpCurrent === 45, '重做后恢复绑定状态');
  // 更换：Markdown 标题的名字、“当前/最大”写法的生命值
  await btn('#right', '更换').click();
  await page.locator('#modal-root .card-bind-text').fill('## **地精** 队长\n生命值：20/35');
  await btn('.modal', '绑定').click();
  st = await state();
  check(ct().name === '地精 队长' && ct().abbr === '地' && ct().data.hpMax === 35 && ct().data.hpCurrent === 35 && st.undoLabel === '更换角色卡', '更换角色卡：名字去掉 Markdown 标记，缩写取第一个字，生命值取 35');
  // 识别不到生命值：仍可绑定，只提示
  await btn('#right', '更换').click();
  await page.locator('#modal-root .card-bind-text').fill('无血量怪\n只是一段描述');
  check(/未识别到生命值/.test(await page.locator('#modal-root .modal-body').innerText()), '没有生命值时对话框给出提示');
  await btn('.modal', '绑定').click();
  st = await state();
  check(ct().name === '无血量怪' && ct().data.hpMax === 35 && (await ev((id) => { const A = __tmw; return A.Schema.cardOfToken(A.project(), A.findToken(id)).maxHp; }, cardTok.id)) === null, '识别不到生命值时仍可绑定，生命值保持不变');
  // 从文件读取
  const cardFile = path.join(TMP, 'card.txt');
  fs.writeFileSync(cardFile, '文件里的角色\nHP 8');
  await btn('#right', '更换').click();
  await page.setInputFiles('#file-card', cardFile);
  await page.waitForFunction(() => document.querySelector('#modal-root .card-bind-text').value.indexOf('文件里的角色') === 0);
  check(/识别到最大生命值 8/.test(await page.locator('#modal-root .modal-body').innerText()), '从文件读取角色卡并识别生命值');
  await btn('.modal', '取消').click();
  // 创建棋子副本：共享同一张角色卡引用；在副本上更换角色卡只改副本的引用；导出往返保留
  await btn('#right', '创建副本').click();
  const copyInfo = await ev((id) => {
    const A = __tmw, S = A.Schema, p = A.project(), s = A.scene(), orig = A.findToken(id), copy = s.tokens[s.tokens.length - 1];
    const sharedBefore = copy.cardId === orig.cardId && !!S.cardOfToken(p, orig) && S.cardOfToken(p, orig) === S.cardOfToken(p, copy);
    const cardsAfterCopy = Object.keys(p.cards).length, usageAfterCopy = S.cardUseCount(p, orig.cardId);
    const origCardText = S.cardOfToken(p, orig).text;
    A.actions.bindCard(copy.id, '副本改过的卡\nHP 3');
    const q = S.normalize(S.migrate(S.deserialize(JSON.parse(JSON.stringify(S.serialize(p))))));
    const back = q.scenes[0].tokens.find(x => x.id === id);
    const origCard = S.cardOfToken(p, orig), copyCard = S.cardOfToken(p, copy), backCard = S.cardOfToken(q, back);
    return { sharedBefore, cardsAfterCopy, usageAfterCopy, origCardText, copyId: copy.id, origId: orig.id,
      same: copy.cardId === orig.cardId, copyText: copyCard && copyCard.text, origText: origCard && origCard.text,
      origHp: origCard && origCard.maxHp, backText: backCard && backCard.text, backHp: backCard && backCard.maxHp, backRef: back.cardId === orig.cardId,
      cardsAfterRebind: Object.keys(p.cards).length, usageOrig: S.cardUseCount(p, orig.cardId), usageCopy: S.cardUseCount(p, copy.cardId) };
  }, cardTok.id);
  check(copyInfo.copyId !== copyInfo.origId && copyInfo.sharedBefore && copyInfo.usageAfterCopy === 2 && copyInfo.cardsAfterRebind === copyInfo.cardsAfterCopy + 1
    && copyInfo.same === false && copyInfo.usageOrig === 1 && copyInfo.usageCopy === 1,
    '创建副本只共享同一张角色卡的引用（同一 cardId，卡库不新增条目，使用数变为 2）；在副本上更换角色卡才为副本新增一张卡并只改副本引用');
  check(copyInfo.copyText === '副本改过的卡\nHP 3' && copyInfo.origText === '无血量怪\n只是一段描述' && copyInfo.origHp === null
    && copyInfo.backText === copyInfo.origText && copyInfo.backHp === null && copyInfo.backRef,
    '修改副本的绑定不影响原棋子；角色卡库与 cardId 引用随工程导出往返保留：' + JSON.stringify(copyInfo));
  // 解除绑定
  await row(cardTok.id).locator('td.idx').click();
  await btn('#right', '解除绑定').click();
  st = await state();
  const unboundInfo = await ev((id) => { const A = __tmw, p = A.project(), t = A.findToken(id); return { cardId: t.cardId, bound: t.cardBoundAt, cards: Object.keys(p.cards).length }; }, cardTok.id);
  check(unboundInfo.cardId === null && unboundInfo.bound === null && unboundInfo.cards === copyInfo.cardsAfterRebind && ct().name === '无血量怪' && ct().data.hpMax === 35,
    '解除绑定只去掉该棋子的 cardId / 绑定时间，角色卡仍留在工程级卡库中（不删除），名字和生命值不变');

  // ---------------------------------------------------------------
  step('附加', '形状填充与边框“无色”、棋子图片素材删除');
  // 以下两组检查各用一个新建的独立工程，不影响前面 15 步验收留下的工程
  const prevProjForNew = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, prevProjForNew, { timeout: 8000 });
  await page.waitForTimeout(150);

  // 形状填充与边框“无色”：控件、数据、画布像素、撤销重做、序列化
  await openShapeMenu('builtin');
  await tplItem('方形').locator('button:text-is("放置")').click();
  await clickMap(200, 200);
  await page.click('#tool-buttons .tool-btn[data-tool="shape"]');   // 退出形状工具，回到选择工具
  check(await curTool() === 'select', '无色测试：放置方形后退出形状工具');
  const noneShapeId = (await state()).shapes[0].id;
  const shapeStyle = () => ev((id) => Object.assign({}, __tmw.findShape(id).style), noneShapeId);
  const shapeNoneBtn = (kind) => page.locator('#right .color-none-btn[data-none="' + kind + '"]');
  // 镜头固定到 100% 并把方形居中，方便在固定屏幕偏移处取像素
  await ev((id) => {
    const A = __tmw, s = A.findShape(id), g = A.scene().grid.size, geo = A.Shapes.resolve(A.project(), s);
    A.Render.cam.scale = 1;
    A.Render.centerOn(s.x + geo.cols * g / 2, s.y + geo.rows * g / 2);
    A.Render.requestDraw();
  }, noneShapeId);
  await frames();
  await clickMap(224, 224);
  await frames();
  st = await state();
  check(st.selection && st.selection.type === 'shape' && st.selection.id === noneShapeId, '无色测试：点击选中了方形');
  check((await shapeNoneBtn('fill').count()) === 1 && (await shapeNoneBtn('border').count()) === 1
    && (await shapeNoneBtn('fill').textContent()) === '无色' && (await shapeNoneBtn('border').textContent()) === '无色',
    '形状样式区为填充和边框分别提供“无色”按钮');
  check((await shapeNoneBtn('fill').getAttribute('aria-pressed')) === 'false' && (await shapeNoneBtn('border').getAttribute('aria-pressed')) === 'false', '新形状默认不是无色：两个按钮都未按下');
  let ns = await shapeStyle();
  check(ns.fill === '#e74c3c' && ns.fillOpacity === 0.35 && ns.border === true && ns.borderColor === '#e74c3c' && ns.borderWidth === 2, '默认样式保持不变：半透明红色填充 + 红色边框');
  const bgRgb = await ev(() => { const c = __tmw.util.hexToRgb(__tmw.scene().background); return [c.r, c.g, c.b]; });
  // 在填充方格中心取样；再横跨左边界扫 9 个像素，看有没有红色边框
  const shapeScan = async () => {
    const sb = await ev((id) => { const s = __tmw.findShape(id), g = __tmw.scene().grid.size; return { x: s.x, y: s.y, g: g }; }, noneShapeId);
    const interior = await pixel(sb.x + sb.g / 2, sb.y + sb.g / 2);
    const edge = [];
    for (let dx = -4; dx <= 4; dx++) edge.push(await pixel(sb.x, sb.y + sb.g / 2, dx, 0));
    return { interior: interior, edge: edge, maxRed: Math.max.apply(null, edge.map(c => c[0])) };
  };
  const deselectShape = async () => { await ev(() => __tmw.select(null, null, { source: 'canvas' })); await frames(); };
  const selectNoneShape = async () => { await clickMap(224, 224); await frames(); };
  await deselectShape();
  let scan = await shapeScan();
  check(scan.interior[0] > bgRgb[0] + 30 && scan.interior[1] < 100, '默认填充可见：' + scan.interior.join(','));
  check(scan.maxRed > scan.interior[0] + 40, '默认边框可见：边缘最红像素 ' + scan.maxRed);
  await selectNoneShape();
  await shapeNoneBtn('border').click();
  await frames();
  ns = await shapeStyle();
  check(ns.border === false && ns.borderColor === '#e74c3c' && ns.borderWidth === 2, '边框“无色”：border 关闭并保留原边框颜色和粗细');
  check((await shapeNoneBtn('border').getAttribute('aria-pressed')) === 'true' && (await shapeNoneBtn('fill').getAttribute('aria-pressed')) === 'false', '仅边框按钮变为无色，填充不受影响');
  check((await page.locator('#right label.check:has(span:text-is("显示边框")) input').isChecked()) === false, '“显示边框”同步为不勾选');
  check((await ev(() => __tmw.History.undoLabel())) === '边框设为无色', '边框无色记为一步“边框设为无色”历史');
  await deselectShape();
  scan = await shapeScan();
  check(scan.maxRed <= scan.interior[0] + 5, '边框无色后画布不再绘制红色边框（边缘最红 ' + scan.maxRed + '，填充内部 ' + scan.interior.join(',') + '）');
  check(scan.interior[0] > bgRgb[0] + 30, '边框无色时填充仍保持可见');
  await page.click('#btn-undo');
  await frames();
  check((await shapeStyle()).border === true, '撤销“边框设为无色”后边框恢复');
  scan = await shapeScan();
  check(scan.maxRed > scan.interior[0] + 40, '撤销后画布重新绘制红色边框：边缘最红像素 ' + scan.maxRed);
  await page.click('#btn-redo');
  await frames();
  check((await shapeStyle()).border === false, '重做后边框再次无色');
  await page.click('#btn-undo');
  await frames();
  check((await shapeStyle()).border === true, '再次撤销恢复边框');
  await selectNoneShape();
  const fillRange = page.locator('#right .section:has(.section-title > span:text-is("样式")) input[type="range"]');
  await fillRange.fill('0.8');
  await frames();
  ns = await shapeStyle();
  check(Math.abs(ns.fillOpacity - 0.8) < 1e-6, '填充透明度可调为 80%：' + ns.fillOpacity);
  await page.waitForTimeout(1600);   // 等过同一形状 1.5 秒的历史合并窗口，让“填充设为无色”成为独立的一步
  await shapeNoneBtn('fill').click();
  await frames();
  ns = await shapeStyle();
  check(ns.fillOpacity === 0 && ns.fill === '#e74c3c' && ns.border === true && ns.borderColor === '#e74c3c', '填充“无色”：透明度归零，保留原填充色与可见边框');
  check((await shapeNoneBtn('fill').getAttribute('aria-pressed')) === 'true' && (await shapeNoneBtn('border').getAttribute('aria-pressed')) === 'false', '仅填充按钮变为无色');
  check((await page.locator('#right .section:has(.section-title > span:text-is("样式"))').innerText()).includes('填充透明度 0%'), '填充透明度滑块同步显示 0%');
  check((await ev(() => __tmw.History.undoLabel())) === '填充设为无色', '填充无色记为一步“填充设为无色”历史');
  await deselectShape();
  scan = await shapeScan();
  check(scan.interior.every((v, i) => Math.abs(v - bgRgb[i]) <= 2), '填充无色后内部透出场景背景色：' + scan.interior.join(','));
  check(scan.maxRed > scan.interior[0] + 40, '仅填充无色时边框仍可见：边缘最红像素 ' + scan.maxRed);
  await page.click('#btn-undo');
  await frames();
  check(Math.abs((await shapeStyle()).fillOpacity - 0.8) < 1e-6, '撤销填充无色后恢复 80% 透明度');
  scan = await shapeScan();
  check(scan.interior[0] > bgRgb[0] + 100, '撤销后填充重新可见：' + scan.interior.join(','));
  await page.click('#btn-redo');
  await frames();
  check((await shapeStyle()).fillOpacity === 0, '重做后填充再次无色');
  scan = await shapeScan();
  check(Math.abs(scan.interior[0] - bgRgb[0]) <= 2, '重做后画布内部再次透出背景色');
  await page.click('#btn-undo');
  await frames();
  check(Math.abs((await shapeStyle()).fillOpacity - 0.8) < 1e-6, '再次撤销恢复填充透明度');
  await selectNoneShape();
  await shapeNoneBtn('fill').click();
  await frames();
  check((await shapeStyle()).fillOpacity === 0, '再次点击填充“无色”');
  await shapeNoneBtn('fill').click();
  await frames();
  ns = await shapeStyle();
  check(Math.abs(ns.fillOpacity - 0.8) < 1e-6 && ns.fill === '#e74c3c' && (await shapeNoneBtn('fill').getAttribute('aria-pressed')) === 'false',
    '再点一次“无色”恢复原填充色与上次的填充透明度 80%');
  await shapeNoneBtn('border').click();
  await frames();
  await shapeNoneBtn('fill').click();
  await frames();
  ns = await shapeStyle();
  check(ns.border === false && ns.fillOpacity === 0 && ns.fill === '#e74c3c' && ns.borderColor === '#e74c3c', '填充与边框可同时设为无色，原颜色仍保留在数据中');
  const roundNone = await ev((id) => {
    const A = __tmw, p = JSON.parse(JSON.stringify(A.Schema.serialize(A.project())));
    const q = A.Schema.normalize(A.Schema.deserialize(p));
    const s = q.scenes[0].shapes.find(x => x.id === id);
    return { fillOpacity: s.style.fillOpacity, border: s.style.border, fill: s.style.fill, borderColor: s.style.borderColor };
  }, noneShapeId);
  check(roundNone.fillOpacity === 0 && roundNone.border === false && roundNone.fill === '#e74c3c' && roundNone.borderColor === '#e74c3c', '填充无色与边框无色随工程序列化往返保留');
  await deselectShape();
  scan = await shapeScan();
  check(Math.abs(scan.interior[0] - bgRgb[0]) <= 2 && scan.maxRed <= bgRgb[0] + 5, '填充和边框都无色时形状完全透明，只透出背景（含网格线）');
  await clickMap(224, 224);
  await frames();
  check((await state()).selection && (await state()).selection.id === noneShapeId, '完全无色后仍可点击占格选中形状');

  // 棋子图片素材删除：列表按钮、使用情况确认、取消、删除、撤销重做、跨场景、刷新保持
  const shapeProjId = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, shapeProjId, { timeout: 8000 });
  await page.waitForTimeout(150);
  const assetSnap = () => ev(() => {
    const A = __tmw;
    return {
      ids: Object.keys(A.project().assets).filter(k => A.project().assets[k].kind === 'token'),
      scenes: A.project().scenes.map(s => ({ id: s.id, name: s.name, tokens: s.tokens.map(t => ({ id: t.id, assetId: t.base.assetId, name: t.base.name, abbr: t.base.abbr, color: t.base.color, border: t.base.borderColor })) }))
    };
  });
  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.values(__tmw.state.project.assets).some(a => a.kind === 'token'));
  const assetId = await ev(() => Object.keys(__tmw.project().assets).find(k => __tmw.project().assets[k].kind === 'token'));
  const assetItem = () => assetRow(assetId);
  const assetSection = page.locator('#left .section:has(#btn-open-assets)');
  check((await page.locator('#left #btn-open-assets').innerText()) === '素材库（1）' && (await assetSection.locator('.list').count()) === 0 && (await page.locator('#left [data-asset-id]').count()) === 0
    && (await assetSection.innerText()).includes('纯色指示物') && (await assetSection.innerText()).includes('导入棋子图片'),
    '棋子图片导入后侧栏只显示“素材库（1）”入口和“纯色指示物”“导入棋子图片”快捷按钮，不再把素材行铺在侧栏里');
  await openAssetLib();
  check((await assetItem().count()) === 1 && (await assetItem().locator('.name').getAttribute('title')) === 'token（128×128 像素）' && (await assetItem().locator('button:text-is("创建棋子")').count()) === 1,
    '棋子图片导入后出现在“素材库”弹窗的素材列表里，尺寸显示在名称的悬浮提示中');
  check((await assetItem().locator('button:text-is("删除")').count()) === 1 && (await assetItem().locator('button:text-is("删除")').getAttribute('title')) === '删除素材（可撤销）', '每条棋子图片素材旁有“删除”按钮');
  await page.waitForFunction(id => { const img = document.querySelector('#asset-library .asset-row[data-asset-id="' + id + '"] img.asset-thumb'); return !!img && img.complete && img.naturalWidth > 0; }, assetId);
  const assetThumb = await assetItem().locator('img.asset-thumb').evaluate(img => ({ complete: img.complete, nw: img.naturalWidth, nh: img.naturalHeight, src: img.src.slice(0, 22), w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height }));
  check(assetThumb.complete && assetThumb.nw === 128 && assetThumb.nh === 128 && assetThumb.src === 'data:image/png;base64,' && assetThumb.w >= 48 && assetThumb.h >= 48,
    '素材库为每条素材显示真实图片缩略图（128×128，实际显示 ' + Math.round(assetThumb.w) + '×' + Math.round(assetThumb.h) + 'px）');
  await assetItem().locator('button:text-is("创建棋子")').click();
  await assetItem().locator('button:text-is("创建棋子")').click();
  st = await state();
  check(st.sceneName === '场景 1' && st.tokens.length === 2 && st.tokens.every(t => t.assetId === assetId), '用同一张素材创建了 2 枚图片棋子');
  check((await assetItem().count()) === 1 && (await assetLib().count()) === 1, '点击“创建棋子”后素材库弹窗保持打开，可连续创建多枚图片棋子');
  await closeAssetLib();
  await btn('#left', '新建').click();
  st = await state();
  check(st.sceneName === '场景 2' && st.tokens.length === 0, '新建场景 2');
  await openAssetLib();
  await assetItem().locator('button:text-is("创建棋子")').click();
  st = await state();
  check(st.tokens.length === 1 && st.tokens[0].assetId === assetId, '素材列表在所有场景通用：在场景 2 再创建 1 枚图片棋子');
  await closeAssetLib();
  await page.locator('#left .list-item:has(span.name:text-is("场景 1")) span.name').click();
  st = await state();
  check(st.sceneName === '场景 1' && st.tokens.length === 2, '切回场景 1');
  const beforeDelete = await assetSnap();
  await openAssetLib();
  await assetItem().locator('button:text-is("删除")').click();
  // 素材库本身也是一个模态框；删除确认 / 改名输入是叠在它上面的最上层模态框
  const assetModal = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await assetModal.waitFor({ state: 'visible' });
  check((await assetModal.locator('.modal-head > span').innerText()) === '删除素材', '删除素材前弹出确认框');
  const assetMsg = await assetModal.locator('.confirm-text').innerText();
  check(assetMsg.includes('正在被 2 个场景中的 3 枚棋子使用') && assetMsg.includes('场景 1：2 枚') && assetMsg.includes('场景 2：1 枚'), '确认框按场景列出素材使用情况：' + assetMsg.replace(/\s+/g, ' ').slice(0, 90));
  check(assetMsg.includes('移除图片') && assetMsg.includes('纯色棋子') && assetMsg.includes('撤销'), '确认框说明删除后棋子移除图片并可用撤销恢复');
  await assetModal.locator('.modal-foot button:text-is("取消")').click();
  await frames();
  let as = await assetSnap();
  check(as.ids.includes(assetId) && as.scenes.every(s => s.tokens.every(t => t.assetId === assetId)), '取消删除后素材与全部图片棋子保持原样');
  check((await assetLib().count()) === 1 && (await assetItem().count()) === 1, '取消删除只收起确认框，素材库弹窗与素材行保持打开');
  await assetItem().locator('button:text-is("删除")').click();
  const assetModal2 = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await assetModal2.waitFor({ state: 'visible' });
  await assetModal2.locator('.modal-foot button:text-is("删除")').click();
  await page.waitForFunction(id => !__tmw.project().assets[id], assetId);
  await page.waitForFunction(() => !document.querySelector('#asset-library .asset-row'));
  await frames();
  as = await assetSnap();
  check(as.ids.length === 0 && as.scenes.every(s => s.tokens.every(t => t.assetId === null)), '确认删除后素材从工程中移除，两个场景中的 3 枚棋子都移除了图片引用');
  check(as.scenes[0].tokens.length === 2 && as.scenes[1].tokens.length === 1
    && ['name', 'abbr', 'color', 'border'].every(k => as.scenes.every((s, si) => s.tokens.every((t, ti) => t[k] === beforeDelete.scenes[si].tokens[ti][k]))),
    '删除素材不删除棋子：名称、缩写、填充色和边缘色都保留，棋子恢复为纯色显示');
  check((await assetItem().count()) === 0 && /还没有棋子图片素材/.test(await page.locator('#asset-library .asset-empty').innerText())
    && (await page.locator('#left #btn-open-assets').innerText()) === '素材库（0）' && /还没有棋子图片/.test(await assetSection.locator('.empty-note').innerText()),
    '删除后素材库弹窗显示空状态，侧栏入口同步变为“素材库（0）”并显示空提示');
  check((await ev(() => __tmw.History.undoLabel())) === '删除素材', '删除素材记为一步可撤销的编辑历史');
  await closeAssetLib();
  await row(as.scenes[0].tokens[0].id).locator('td.idx').click();
  check((await page.locator('#right').innerText()).includes('纯色指示物（未设置图片）'), '删除素材后棋子的属性面板显示为未设置图片的纯色棋子');
  await page.click('#btn-undo');
  await frames();
  as = await assetSnap();
  check(as.ids.length === 1 && as.ids.includes(assetId) && as.scenes.every((s, si) => s.tokens.every((t, ti) => t.assetId === assetId && t.name === beforeDelete.scenes[si].tokens[ti].name)), '撤销“删除素材”后素材恢复，两个场景的 3 枚棋子都重新挂回原图片');
  const restoredAsset = await ev((id) => { const a = __tmw.project().assets[id]; return a ? { name: a.name, w: a.w, h: a.h, mime: a.mime, head: a.dataUrl.slice(0, 22) } : null; }, assetId);
  check(restoredAsset && restoredAsset.name === 'token' && restoredAsset.w === 128 && restoredAsset.h === 128 && restoredAsset.mime === 'image/png' && restoredAsset.head === 'data:image/png;base64,', '撤销后素材的名称、尺寸、类型和图片数据完整恢复');
  check((await page.locator('#left #btn-open-assets').innerText()) === '素材库（1）', '撤销“删除素材”后侧栏素材库入口的数量恢复为 1');
  await openAssetLib();
  check((await assetItem().count()) === 1 && (await assetItem().locator('button:text-is("创建棋子")').count()) === 1 && (await assetItem().locator('button:text-is("删除")').count()) === 1, '撤销后素材列表恢复“创建棋子”和“删除”按钮');
  await page.waitForFunction(id => { const img = document.querySelector('#asset-library .asset-row[data-asset-id="' + id + '"] img.asset-thumb'); return !!img && img.complete && img.naturalWidth === 128; }, assetId);
  const restoredThumb = await assetItem().locator('img.asset-thumb').evaluate(img => ({ complete: img.complete, nw: img.naturalWidth, nh: img.naturalHeight }));
  check(restoredThumb.complete && restoredThumb.nw === 128 && restoredThumb.nh === 128, '撤销后素材库重新显示恢复素材的缩略图');
  check((await page.locator('#right').innerText()).includes('图片：token'), '撤销后仍选中的棋子恢复图片显示');
  await closeAssetLib();
  await page.click('#btn-redo');
  await frames();
  as = await assetSnap();
  check(as.ids.length === 0 && as.scenes.every(s => s.tokens.every(t => t.assetId === null)), '重做“删除素材”再次移除素材与全部图片引用');
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  as = await assetSnap();
  check(as.ids.length === 0 && as.scenes.length === 2 && as.scenes[0].tokens.length === 2 && as.scenes[1].tokens.length === 1 && as.scenes.every(s => s.tokens.every(t => t.assetId === null && t.name === 'token')), '刷新后删除结果保持：素材不在，3 枚棋子仍为移除图片后的纯色状态');
  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.values(__tmw.state.project.assets).some(a => a.kind === 'token'));
  const unusedId = await ev(() => Object.keys(__tmw.project().assets).find(k => __tmw.project().assets[k].kind === 'token'));
  const unusedItem = () => assetRow(unusedId);
  await openAssetLib();
  await unusedItem().locator('button:text-is("删除")').click();
  const assetModal3 = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await assetModal3.waitFor({ state: 'visible' });
  const unusedMsg = await assetModal3.locator('.confirm-text').innerText();
  check(unusedMsg.includes('确定删除素材“token”') && !unusedMsg.includes('正在被'), '未使用的素材删除时只提示确认，不提示棋子受影响');
  await assetModal3.locator('.modal-foot button:text-is("删除")').click();
  await page.waitForFunction(id => !__tmw.project().assets[id], unusedId);
  await page.waitForFunction(() => !document.querySelector('#asset-library .asset-row'));
  check((await ev(() => Object.keys(__tmw.project().assets).filter(k => __tmw.project().assets[k].kind === 'token').length)) === 0, '未使用的素材确认后从工程中删除');
  check((await assetLib().count()) === 1 && /还没有棋子图片素材/.test(await page.locator('#asset-library .asset-empty').innerText()) && (await page.locator('#left #btn-open-assets').innerText()) === '素材库（0）',
    '删除未使用素材后弹窗原地显示空状态，侧栏入口数量同步为 0');
  await closeAssetLib();
  await page.click('#btn-undo');
  await frames();
  check(!!(await ev(id => __tmw.project().assets[id], unusedId)), '未使用素材的删除同样可以撤销');
  check((await page.locator('#left #btn-open-assets').innerText()) === '素材库（1）', '撤销未使用素材的删除后侧栏入口数量恢复为 1');

  // ---------------------------------------------------------------
  step('附加', '素材改名、导出先攻、整场截图与剪贴板');
  const beforeRound2 = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, beforeRound2, { timeout: 8000 });
  await page.waitForTimeout(150);

  // 素材改名 + 列表按钮 + 尺寸悬浮提示
  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.values(__tmw.state.project.assets).some(a => a.kind === 'token'));
  const renameAssetId = await ev(() => Object.keys(__tmw.project().assets).find(k => __tmw.project().assets[k].kind === 'token'));
  const renameItem = () => assetRow(renameAssetId);
  await openAssetLib();
  const renameText = await renameItem().innerText();
  check((await renameItem().locator('button:text-is("改名")').count()) === 1 && (await renameItem().locator('button:text-is("创建棋子")').count()) === 1 && (await renameItem().locator('button:text-is("删除")').count()) === 1,
    '素材库弹出界面里每条素材旁都有“创建棋子”“改名”“删除”三个按钮');
  check(renameText.includes('改名') && renameText.includes('128×128 像素') && (await renameItem().locator('.name').getAttribute('title')) === 'token（128×128 像素）',
    '弹窗空间更大：素材尺寸显示为缩略图旁的可见小字，同时保留名称悬浮提示：' + await renameItem().locator('.name').getAttribute('title'));
  await renameItem().locator('button:text-is("改名")').click();
  const renameModal = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await renameModal.waitFor({ state: 'visible' });
  check((await renameModal.locator('.modal-head > span').innerText()) === '重命名素材' && (await renameModal.locator('input[type=text]').inputValue()) === 'token', '点击“改名”弹出重命名对话框并带出原名称');
  await renameModal.locator('input[type=text]').fill('兽人图腾');
  await renameModal.locator('.modal-foot button:text-is("确定")').click();
  await page.waitForFunction(id => __tmw.project().assets[id].name === '兽人图腾', renameAssetId);
  await page.waitForFunction(id => { const n = document.querySelector('#asset-library .asset-row[data-asset-id="' + id + '"] .name'); return !!n && n.textContent === '兽人图腾'; }, renameAssetId);
  check((await renameItem().locator('.name').innerText()) === '兽人图腾' && (await renameItem().locator('.name').getAttribute('title')) === '兽人图腾（128×128 像素）' && (await ev(() => __tmw.History.undoLabel())) === '重命名素材',
    '素材已改名，改名对话框关闭后素材库弹窗保持打开并原地刷新名称与悬浮提示，记为一步“重命名素材”历史');
  await renameItem().locator('button:text-is("创建棋子")').click();
  st = await state();
  check(st.tokens.length === 1 && st.tokens[0].name === '兽人图腾' && st.tokens[0].assetId === renameAssetId, '改名后再创建棋子使用新的素材名称');
  await renameItem().locator('button:text-is("改名")').click();
  const renameModal2 = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await renameModal2.waitFor({ state: 'visible' });
  await renameModal2.locator('input[type=text]').fill('旧版图腾');
  await renameModal2.locator('.modal-foot button:text-is("确定")').click();
  await page.waitForFunction(id => __tmw.project().assets[id].name === '旧版图腾', renameAssetId);
  await page.waitForFunction(id => { const n = document.querySelector('#asset-library .asset-row[data-asset-id="' + id + '"] .name'); return !!n && n.textContent === '旧版图腾'; }, renameAssetId);
  st = await state();
  check(st.tokens[0].name === '兽人图腾', '再次改名只改素材库名称，已创建棋子的名称保持不变：' + st.tokens[0].name);
  await closeAssetLib();
  await page.click('#btn-undo');
  await frames();
  check((await ev(id => __tmw.project().assets[id].name, renameAssetId)) === '兽人图腾' && (await state()).tokens[0].name === '兽人图腾', '撤销改名后素材名称恢复，棋子名称不受影响');

  // 先攻导出：内部排序仍是排序按钮和上下移按钮的唯一依据，但不再显示为列
  for (let i = 0; i < 3; i++) await btn('#left', '纯色指示物').click();
  st = await state();
  check(st.tokens.length === 4, '继续添加 3 枚纯色棋子用于先攻导出测试');
  const exportIds = st.tokens.map(t => t.id);
  const exportRows = [
    { name: '兽人图腾', init: 15, hp: [7, 10] }, { name: '法师', init: 18, hp: [12, 12] },
    { name: '哥布林', init: 12, hp: [6, 6] }, { name: '棋子 4', init: null, hp: [null, null] }
  ];
  for (let i = 0; i < 3; i++) {
    const er = row(exportIds[i]);
    await er.locator('input').nth(0).fill(exportRows[i].name); await er.locator('input').nth(0).press('Enter');
    await er.locator('input').nth(1).fill(String(exportRows[i].init)); await er.locator('input').nth(1).press('Enter');
    await er.locator('input').nth(2).fill(String(exportRows[i].hp[0])); await er.locator('input').nth(2).press('Enter');
    await er.locator('input').nth(3).fill(String(exportRows[i].hp[1])); await er.locator('input').nth(3).press('Enter');
  }
  st = await state();
  check(st.tokens.map(t => t.name + ':' + t.data.initiative).join(',') === '兽人图腾:15,法师:18,哥布林:12,棋子 4:null', '四枚棋子的名称、先攻值和生命值已写入（新列序）');
  await btn('#bottom-head', '按先攻值排序').click();
  let exportOrder = await rowOrder();
  check(exportOrder.join(',') === [exportIds[1], exportIds[0], exportIds[2], exportIds[3]].join(','), '按先攻值排序：法师 18、兽人图腾 15、哥布林 12、未填最后');
  await row(exportIds[1]).locator('button:text-is("↓")').click();
  exportOrder = await rowOrder();
  st = await state();
  check(exportOrder.join(',') === exportIds.join(',') && st.tokens.find(t => t.id === exportIds[0]).data.initiativeOrder === 1 && st.tokens.find(t => t.id === exportIds[1]).data.initiativeOrder === 2,
    '上下移仍通过内部先攻顺序调整表格顺序，界面上没有“先攻顺序”输入列');
  let exportText = await ev(() => __tmw.UI.initiativeText());
  check(exportText === '兽人图腾：15\n法师：18\n哥布林：12\n棋子 4：未填', '导出先攻文本按当前表格顺序，只含棋子名称和先攻值，未填显示“未填”：' + JSON.stringify(exportText));
  check((await page.locator('#bottom-head button:text-is("导出先攻")').count()) === 1 && (await page.locator('#bottom-head #btn-export-init').innerText()) === '导出先攻', '数据表第一行（bottom-head）提供“导出先攻”按钮');
  await page.click('#bottom-head button:text-is("导出先攻")');
  await page.waitForFunction(() => document.getElementById('toast-root').innerText.includes('已导出先攻列表'), null, { timeout: 4000 });
  let clipText = await ev(() => navigator.clipboard.readText());
  check(clipText.replace(/\r\n/g, '\n') === exportText, '点击“导出先攻”把文本写入剪贴板，内容完全一致：' + JSON.stringify(clipText));
  check(!/当前生命值|最大生命值|状态\/备注/.test(clipText), '导出的先攻文本不含生命值、状态等其他数值或列名');

  // 整场截图：80% 缩放、平移后视口只看到左上半，且选中有棋子；截图像素应覆盖完整地图并排除选中框
  await page.setInputFiles('#file-map', path.join(ASSETS, 'map.png'));
  await page.waitForFunction(() => __tmw.scene().map && __tmw.scene().map.w === 1280, null, { timeout: 6000 });
  await page.waitForTimeout(150);
  await page.click('#btn-fit');
  await frames();
  await page.click('#btn-reset-zoom');
  await frames();
  await page.click('#btn-zoom-out');
  await frames();
  const shotScale = await ev(() => __tmw.Render.cam.scale);
  check(Math.abs(shotScale - 0.8) < 1e-9, '截图前用顶栏缩放按钮把当前显示比例调到 80%：' + shotScale);
  await ev(() => { const c = __tmw.Render.cam; c.tx = 0; c.ty = 0; __tmw.Render.requestDraw(); __tmw.select('token', __tmw.scene().tokens[0].id); });
  await frames();
  const shotView = await ev(() => { const A = __tmw, c = A.Render.cam; return { w: A.Render.width, h: A.Render.height, xMax: (A.Render.width - c.tx) / c.scale, yMax: (A.Render.height - c.ty) / c.scale, sel: A.state.selection && A.state.selection.id }; });
  check(shotView.xMax < 1200 && shotView.yMax < 900 && shotView.sel === exportIds[0], '当前视口只显示战场左上部分（右下角 1200,900 在视口外），且已选中一枚棋子');
  const shotPlan = await ev(() => { __tmw.UI.lastShot = null; return __tmw.Render.capturePlan(__tmw.scene()); });
  check(shotPlan.scale === 0.8 && shotPlan.bounds.x === 0 && shotPlan.bounds.y === 0 && shotPlan.bounds.w === 1280 && shotPlan.bounds.h === 960
    && shotPlan.outW === 1024 && shotPlan.outH === 768 && shotPlan.width === shotPlan.outW / shotPlan.dpr && shotPlan.height === shotPlan.outH / shotPlan.dpr,
    '截图计划按当前 80% 比例只输出 1280×960 战场本身，不再外扩留白：' + shotPlan.outW + '×' + shotPlan.outH);
  check(shotPlan.outW > shotView.w && shotPlan.outH > shotView.h, '截图尺寸大于当前画布视口，不被界面遮挡或窗口裁切');
  await page.locator('#btn-screenshot').click();
  await page.waitForFunction(() => !__tmw.UI._shooting && !!__tmw.UI.lastShot && __tmw.UI.lastShot.plan.scale === 0.8, null, { timeout: 20000 });
  const shotInfo = await ev(() => { const r = __tmw.UI.lastShot; return { w: r.canvas.width, h: r.canvas.height, type: r.blob.type, size: r.blob.size, toast: document.getElementById('toast-root').innerText }; });
  check(shotInfo.w === shotPlan.outW && shotInfo.h === shotPlan.outH && shotInfo.type === 'image/png' && shotInfo.size > 1000, '点击顶栏“截图”生成当前比例的整场 PNG：' + shotInfo.w + '×' + shotInfo.h);
  check(shotInfo.toast.includes('已复制整场战斗截图到剪贴板') && (await page.locator('#btn-screenshot').innerText()) === '截图' && (await page.locator('#btn-screenshot').isDisabled()) === false, '截图完成后提示已复制，按钮恢复可用');
  const clipImage = await ev(async () => {
    const items = await navigator.clipboard.read();
    const item = items.find(it => it.types.includes('image/png'));
    if (!item) return { found: false, types: items.map(it => it.types.slice()) };
    const blob = await item.getType('image/png');
    const bmp = await createImageBitmap(blob);
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
    const plan = __tmw.UI.lastShot.plan;
    const at = (mx, my) => Array.from(cx.getImageData(Math.round((mx - plan.bounds.x) * plan.scale * plan.dpr), Math.round((my - plan.bounds.y) * plan.scale * plan.dpr), 1, 1).data);
    return { found: true, types: item.types.slice(), w: bmp.width, h: bmp.height, topLeft: at(10, 10), blueCircle: at(800, 690), bottomRight: at(1200, 900) };
  });
  check(clipImage.found && clipImage.w === shotPlan.outW && clipImage.h === shotPlan.outH, '系统剪贴板中确实写入了同尺寸的 PNG 图片');
  check(clipImage.topLeft[0] > 50 && clipImage.topLeft[2] > clipImage.topLeft[0] && clipImage.blueCircle[2] > clipImage.blueCircle[0] + 40 && clipImage.bottomRight[0] > 45,
    '截图从地图左上角一直到视口外的右下角都绘制了地图内容（非界面/背景色）：左上 ' + clipImage.topLeft.slice(0, 3).join(',') + '，中部 ' + clipImage.blueCircle.slice(0, 3).join(',') + '，右下 ' + clipImage.bottomRight.slice(0, 3).join(','));
  const shotRestored = await ev(() => { const A = __tmw; return { scale: A.Render.cam.scale, tx: A.Render.cam.tx, ty: A.Render.cam.ty, w: A.Render.width, h: A.Render.height, hasCtx: !!A.Render.ctx, sel: A.state.selection && A.state.selection.id, ctxIsMain: A.Render.ctx === A.Render.canvas.getContext('2d') }; });
  check(shotRestored.scale === 0.8 && shotRestored.tx === 0 && shotRestored.ty === 0 && shotRestored.w === shotView.w && shotRestored.h === shotView.h && shotRestored.hasCtx && shotRestored.ctxIsMain && shotRestored.sel === exportIds[0],
    '截图后主画布的缩放、平移、视口尺寸和选中状态完全恢复');
  const shotHash = () => ev(async () => { const buf = await __tmw.UI.lastShot.blob.arrayBuffer(); const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join(''); });
  const shotHashA = await shotHash();
  await ev(() => { __tmw.select(null, null, { source: 'canvas' }); __tmw.UI.lastShot = null; });
  await frames();
  await page.locator('#btn-screenshot').click();
  await page.waitForFunction(() => !__tmw.UI._shooting && !!__tmw.UI.lastShot, null, { timeout: 20000 });
  check((await shotHash()) === shotHashA, '截图不包含选中框：选中与取消选中得到逐字节相同的画面');
  await ev(() => { __tmw.Render.cam.scale = 16; __tmw.Render.requestDraw(); __tmw.UI.lastShot = null; });
  await page.locator('#btn-screenshot').click();
  await page.waitForFunction(() => !__tmw.UI._shooting && document.getElementById('toast-root').innerText.includes('超过单张上限'), null, { timeout: 6000 });
  check((await ev(() => __tmw.UI.lastShot)) === null && /超过单张上限/.test(await page.locator('#toast-root').innerText()) && (await page.locator('#btn-screenshot').innerText()) === '截图' && (await page.locator('#btn-screenshot').isDisabled()) === false,
    '缩放比例过大导致输出超过单张上限时明确提示，不生成截图且按钮恢复可用');

  // ---------------------------------------------------------------
  step('附加', '清空先攻值、表头提示删除与排序/操作分列');
  const round3Heads = await page.locator('#bottom-body thead th').allTextContents();
  check(round3Heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作', '默认折叠法力 / 精神四列时，数据表列含护盾 / 装甲余额，其余字段、回避、排序、操作保持原顺序：' + round3Heads.join('、'));
  const round3HeadText = await page.locator('#bottom-head').innerText();
  check(!round3HeadText.includes('点击行可在地图上选中棋子') && !round3HeadText.includes('手动调整'), '数据表第一行不再显示“点击可在地图上选择棋子……”等说明文案');
  const round3HeadButtons = await page.locator('#bottom-head button').allTextContents();
  check(round3HeadButtons.some(t => t.includes('收起棋子数据表')) && round3HeadButtons.some(t => t.includes('展开 MP / SP 列')) && round3HeadButtons.includes('按先攻值排序') && round3HeadButtons.includes('清空先攻值') && round3HeadButtons.includes('导出先攻'),
    '数据表第一行包含展开 MP / SP 列、按先攻值排序、清空先攻值、导出先攻按钮：' + round3HeadButtons.map(t => t.trim()).join(' / '));
  const round3SortBtns = await row(exportIds[0]).locator('td.sort button').allTextContents();
  const round3OpsBtns = await row(exportIds[0]).locator('td.ops button').allTextContents();
  check(round3SortBtns.join(',') === '↑,↓' && round3OpsBtns.join(',') === '重设,进回合,删除', '↑ ↓ 单独放在“排序”列，“操作”列依次是“重设”“进回合”“删除”：排序[' + round3SortBtns.join(' ') + '] 操作[' + round3OpsBtns.join(' ') + ']');
  const round3Before = await ev(() => {
    const A = __tmw, scene = A.scene();
    return { order: A.actions.sortedTokens(scene).map(t => t.id), rows: scene.tokens.map(t => ({ id: t.id, init: t.data.initiative, order: t.data.initiativeOrder, hp: [t.data.hpCurrent, t.data.hpMax], status: t.data.status })), undo: A.History.undoStack.length };
  });
  check(round3Before.rows.every(r => r.hp[0] === null || typeof r.hp[0] === 'number') && round3Before.rows.filter(r => typeof r.init === 'number').length === 3, '清空前：4 枚棋子中 3 枚有先攻值（15、18、12），1 枚未填');
  await page.locator('#bottom-head button:text-is("清空先攻值")').click();
  await frames();
  st = await state();
  const round3After = await ev(() => {
    const A = __tmw, scene = A.scene();
    return { order: A.actions.sortedTokens(scene).map(t => t.id), rows: scene.tokens.map(t => ({ id: t.id, init: t.data.initiative, order: t.data.initiativeOrder, hp: [t.data.hpCurrent, t.data.hpMax], status: t.data.status })), undo: A.History.undoStack.length, label: A.History.undoLabel(), text: A.UI.initiativeText(), inputs: A.actions.sortedTokens(scene).map(t => document.querySelector('#bottom-body tr[data-id="' + t.id + '"] input[type="number"]').value) };
  });
  check(round3After.rows.every(r => r.init === null), '点击“清空先攻值”后当前场景所有棋子的先攻值都被清空');
  check(round3After.rows.every((r, i) => r.order === round3Before.rows[i].order) && round3After.order.join(',') === round3Before.order.join(','), '清空先攻值只清 initiative，不动内部先攻顺序和当前表格行顺序');
  check(round3After.rows.every((r, i) => r.hp[0] === round3Before.rows[i].hp[0] && r.hp[1] === round3Before.rows[i].hp[1] && r.status === round3Before.rows[i].status) && round3After.inputs.slice(0, 3).join(',') === ',,', '生命值、状态等其他数据和输入框不受影响');
  check(round3After.undo === round3Before.undo + 1 && round3After.label === '清空先攻值' && (await page.locator('#toast-root').innerText()).includes('已清空 3 枚棋子的先攻值（可撤销）'), '批量清空只记为一条“清空先攻值”历史并提示数量');
  check(round3After.text === '兽人图腾：未填\n法师：未填\n哥布林：未填\n棋子 4：未填', '清空后导出先攻文本全部为“未填”：' + JSON.stringify(round3After.text));
  await page.locator('#bottom-head button:text-is("清空先攻值")').click();
  await frames();
  check((await ev(() => __tmw.History.undoStack.length)) === round3After.undo && (await page.locator('#toast-root').innerText()).includes('当前场景的棋子本来就没有先攻值'), '先攻值已经为空时再次点击不新增历史，只提示无需清空');
  await page.click('#btn-undo');
  await frames();
  st = await state();
  check(st.tokens.every((t, i) => t.data.initiative === round3Before.rows[i].init || (t.id === round3Before.rows[i].id && t.data.initiative === round3Before.rows[i].init)) && JSON.stringify(st.tokens.map(t => t.data.initiative)) === JSON.stringify(round3Before.rows.map(r => r.init)),
    '撤销一次“清空先攻值”恢复全部 3 个先攻值：' + JSON.stringify(st.tokens.map(t => t.data.initiative)));
  await page.click('#btn-redo');
  await frames();
  check((await state()).tokens.every(t => t.data.initiative === null), '重做后所有先攻值再次清空');
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify((await state()).tokens.map(t => t.data.initiative)) === JSON.stringify(round3Before.rows.map(r => r.init)), '再次撤销恢复清空前的先攻值');
  // 清空后重新录入先攻值并排序，确认可以重新安排先攻顺序
  await page.locator('#bottom-head button:text-is("清空先攻值")').click();
  await frames();
  const round3NewValues = [[exportIds[2], '30'], [exportIds[0], '20'], [exportIds[1], '5']];
  for (const [tid, val] of round3NewValues) {
    const ir = row(tid).locator('input').nth(1);
    await ir.fill(val); await ir.press('Enter');
  }
  await btn('#bottom-head', '按先攻值排序').click();
  await frames();
  const round3NewOrder = await rowOrder();
  check(round3NewOrder.join(',') === [exportIds[2], exportIds[0], exportIds[1], exportIds[3]].join(','), '清空后重新填写先攻值 30 / 20 / 5，再点“按先攻值排序”恢复为新的顺序：哥布林 30、兽人图腾 20、法师 5、未填');
  const round3NewText = await ev(() => __tmw.UI.initiativeText());
  check(round3NewText === '哥布林：30\n兽人图腾：20\n法师：5\n棋子 4：未填', '重新安排后的导出先攻文本同步反映新顺序：' + JSON.stringify(round3NewText));

  // ---------------------------------------------------------------
  step('附加', '角色卡 HP 行尾随数据容错与版本号更新履历');
  const hpCases = await ev(() => {
    const S = __tmw.Schema, c = (s) => { const r = S.cardInfo('测试角色\n' + s); return r.maxHp; };
    return {
      userExample: c('HP45 MP10'), spaced: c('HP 45 MP 10'), eqOtherField: c('HP=45 MP=10'), noSpace: c('HP45MP10'), lower: c('hp45 mp10'),
      fullwidthEq: c('HP＝45 MP＝10'), ac: c('HP 45（AC 15）'), comma: c('HP 45，AC：15'), chineseField: c('HP 45 法力 10'), level: c('HP 45 等级3'),
      fracWithMp: c('HP 45/50 MP 10'), spacedFrac: c('HP 45 / 50 MP 10'), formulaWithMp: c('HP 10+（体质+力量/2）x5=45 MP 10'),
      eqChainWithAc: c('HP = 10 + 5 = 15 AC 20', 0),
      formula: c('HP 10+（体质+力量/2）x5=45'), eqChain: c('HP = 10 + 5 = 15'), frac: c('生命值：20/35'), maxPrefix: c('最大生命值 60'), plain: c('HP 45'),
      noValue: c('HP MP10')
    };
  });
  check(hpCases.userExample === 45 && hpCases.spaced === 45 && hpCases.eqOtherField === 45 && hpCases.noSpace === 45 && hpCases.lower === 45 && hpCases.fullwidthEq === 45,
    'HP 行后带 MP 等同级数据时只取 HP 自己的值：HP45 MP10→' + hpCases.userExample + '，HP=45 MP=10→' + hpCases.eqOtherField + '，HP45MP10→' + hpCases.noSpace);
  check(hpCases.ac === 45 && hpCases.comma === 45 && hpCases.chineseField === 45 && hpCases.level === 45 && hpCases.formulaWithMp === 45,
    'HP 后的 AC、中文属性、等级等其他数据不会污染生命值：AC ' + hpCases.ac + '，法力 ' + hpCases.chineseField + '，公式带 MP ' + hpCases.formulaWithMp);
  check(hpCases.fracWithMp === 50 && hpCases.spacedFrac === 50 && hpCases.frac === 35,
    '“当前/最大”写法仍取后者，即使同一行后面还有 MP：HP 45/50 MP 10→' + hpCases.fracWithMp + '，生命值：20/35→' + hpCases.frac);
  check(hpCases.formula === 45 && hpCases.eqChain === 15 && hpCases.plain === 45 && hpCases.maxPrefix === 60 && hpCases.noValue === null,
    '原有“=结果”“最大生命值”“普通 HP 数值”的识别规则保持有效；没有数字时返回 null');

  // 通过真实绑定对话框验证：卡名带 Markdown 标题，HP 行尾随 MP 和 AC
  await row(exportIds[2]).locator('td.idx').click();
  check((await btn('#right', '粘贴或导入角色卡').count()) === 1, '选择未绑定角色卡的棋子准备测试');
  await btn('#right', '粘贴或导入角色卡').click();
  const malformedCard = '## 兽人酋长\nHP45 MP10\nAC 16';
  await page.locator('#modal-root .card-bind-text').fill(malformedCard);
  check(/识别到最大生命值 45/.test(await page.locator('#modal-root .modal-body').innerText()), '绑定对话框实时显示识别到最大生命值 45（不是行尾的 10）');
  await btn('.modal', '绑定').click();
  await frames();
  const boundWithTrailing = await ev((id) => { const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t); return { name: t.base.name, hpMax: t.data.hpMax, hpCurrent: t.data.hpCurrent, cardMax: c && c.maxHp }; }, exportIds[2]);
  check(boundWithTrailing.name === '兽人酋长' && boundWithTrailing.hpMax === 45 && boundWithTrailing.hpCurrent === 45 && boundWithTrailing.cardMax === 45,
    '绑定含“HP45 MP10”的角色卡后，最大生命值、当前生命值和卡片记录的生命值都是 45');

  // 版本号及更新履历：源文本 -> 构建内置 -> 按钮显示 -> 弹窗
  const CHANGELOG_MAX = 2750;   // 更新履历弹窗的可读长度上限；放宽时同步交接文档 3.14
  const expectedVersion = fs.readFileSync(path.resolve(__dirname, '../src/version.txt'), 'utf8').replace(/^\uFEFF/, '').trim();
  const expectedChangelog = fs.readFileSync(path.resolve(__dirname, '../src/更新履历.txt'), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  check(/^\d+\.\d+\.\d+$/.test(expectedVersion) && expectedChangelog.length > 0 && expectedChangelog.includes('\n'), '源文件夹下的 version.txt 是三段式版本号，更新履历.txt 是可手动编辑的纯文本');
  const versionButton = page.locator('#btn-version');
  check((await versionButton.count()) === 1 && (await versionButton.innerText()).includes(expectedVersion) && (await versionButton.innerText()).includes('更新履历') && (await versionButton.getAttribute('title')) === '版本号及更新履历',
    '顶栏按钮显示当前版本号与更新履历：' + (await versionButton.innerText()).replace(/\s+/g, ' '));
  const embeddedInfo = await ev(() => __tmw.UI.appInfo());
  check(embeddedInfo.version === expectedVersion && embeddedInfo.changelog === expectedChangelog, '构建时把 src/version.txt 与 src/更新履历.txt 原样内置进单页 HTML（履历 ' + embeddedInfo.changelog.length + ' 字符）');
  await versionButton.click();
  const versionModal = page.locator('#modal-root .modal');
  await versionModal.waitFor({ state: 'visible' });
  check((await versionModal.locator('.modal-head > span').innerText()) === '版本号及更新履历' && (await versionModal.locator('.changelog-version').innerText()).includes('v' + expectedVersion), '点击版本按钮打开“版本号及更新履历”弹窗并显示当前版本 v' + expectedVersion);
  const historyText = await versionModal.locator('.changelog-text').textContent();
  const historyStyle = await versionModal.locator('.changelog-text').evaluate(el => { const cs = getComputedStyle(el); return { whiteSpace: cs.whiteSpace, overflowY: cs.overflowY, userSelect: cs.userSelect || cs.webkitUserSelect }; });
  check(historyText === expectedChangelog && historyStyle.whiteSpace === 'pre-wrap' && historyStyle.overflowY === 'auto', '弹窗显示的更新履历正文与源文本逐字一致，按纯文本保留换行并可滚动阅读');
  // 结构检查（不绑定具体版本号）：第一条是当前版本、每个“版本 X”标题后都有非空正文、版本号严格递减。
  // 正文在标题后第 3 行（标题 → 32 个短横线 → 空行 → 正文）。
  const headings = [];
  expectedChangelog.split('\n').forEach(function (line, i, all) {
    const m = line.match(/^版本 (\d+(?:\.\d+)*)（/);
    if (m) headings.push({ version: m[1].split('.').map(Number), body: (all[i + 3] || '').trim() });
  });
  const descending = headings.every(function (h, i) {
    if (!i) return true;
    const a = headings[i - 1].version, b = h.version;
    for (let k = 0; k < Math.max(a.length, b.length); k++) { const x = a[k] || 0, y = b[k] || 0; if (x !== y) return x > y; }
    return false;
  });
  check(headings.length > 0 && headings[0].version.join('.') === expectedVersion && headings.every(function (h) { return !!h.body; }) && descending,
    '更新履历结构：第一条是当前版本、每条都有正文、版本号递减');
  check(expectedChangelog.length < CHANGELOG_MAX, '更新履历长度（' + expectedChangelog.length + ' 字符）低于可读上限 ' + CHANGELOG_MAX);
  await page.keyboard.press('Escape');
  await frames();
  check((await page.locator('#modal-root .modal').count()) === 0, 'Esc 关闭更新履历弹窗');

  // ---------------------------------------------------------------
  step('附加', '法力值 / 精神值字段、角色卡 MP / SP 识别与按角色卡重设');
  const manaPrevProj = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, manaPrevProj, { timeout: 8000 });
  await page.waitForTimeout(150);
  const manaFieldDefs = await ev(() => __tmw.Schema.FIELDS.map(f => ({ id: f.id, label: f.label, short: f.short || '' })));
  check(manaFieldDefs.map(f => f.id).join('|') === 'name|initiative|hpCurrent|hpMax|shieldCurrent|armorCurrent|mpCurrent|mpMax|spCurrent|spMax|evasion|resPhysical|resMagic|resFire|resCold|resLightning|resRadiant|resNecrotic|resAcid|resPoison|status'
    && manaFieldDefs.filter(f => ['mpCurrent', 'mpMax', 'spCurrent', 'spMax'].indexOf(f.id) >= 0).map(f => f.label).join(',') === '当前法力值,最大法力值,当前精神值,最大精神值'
    && manaFieldDefs.find(f => f.id === 'hpCurrent').short === 'HP' && manaFieldDefs.find(f => f.id === 'hpMax').short === 'MHP'
    && manaFieldDefs.find(f => f.id === 'mpCurrent').short === 'MP' && manaFieldDefs.find(f => f.id === 'mpMax').short === 'MMP'
    && manaFieldDefs.find(f => f.id === 'spCurrent').short === 'SP' && manaFieldDefs.find(f => f.id === 'spMax').short === 'MSP',
    '棋子字段注册表在生命值后新增当前法力值、最大法力值、当前精神值、最大精神值；字段显示名保持中文全称，表头登记 HP / MHP、MP / MMP、SP / MSP 缩写');
  for (let i = 0; i < 5; i++) await btn('#left', '纯色指示物').click();
  if (!(await page.locator('#bottom').evaluate(el => el.classList.contains('expanded')))) await page.locator('#bottom-head button').first().click();
  st = await state();
  check(st.tokens.length === 5 && st.tokens.every(t => t.data.mpCurrent === null && t.data.mpMax === null && t.data.spCurrent === null && t.data.spMax === null),
    '新棋子的当前 / 最大法力值和当前 / 最大精神值默认为空（null）');
  const manaIds = st.tokens.map(t => t.id);
  const manaFolded = await ev(() => {
    const body = document.getElementById('bottom-body'), b = document.getElementById('btn-toggle-mana');
    return {
      heads: Array.from(body.querySelectorAll('thead th')).map(t => t.textContent),
      manaLabels: ['mpCurrent', 'mpMax', 'spCurrent', 'spMax'].map(f => body.querySelector('thead th[data-field="' + f + '"]') ? 1 : 0),
      inputs: body.querySelectorAll('input[data-field="mpCurrent"], input[data-field="mpMax"], input[data-field="spCurrent"], input[data-field="spMax"]').length,
      btn: b ? b.textContent : '', expanded: b ? b.getAttribute('aria-expanded') : '', rows: body.querySelectorAll('tbody tr[data-id]').length
    };
  });
  check(manaFolded.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && manaFolded.manaLabels.every(x => x === 0) && manaFolded.inputs === 0,
    '数据表平时折叠 MP / MMP / SP / MSP 四列：默认显示其余 11 列（含护盾 / 装甲余额与始终可见的回避），四列的表头和输入框都不渲染，也不占列宽');
  check(manaFolded.btn.includes('展开 MP / SP 列') && manaFolded.expanded === 'false' && manaFolded.rows === 5,
    '数据表第一行提供“展开 MP / SP 列”按钮（aria-expanded=false），5 行棋子仍照常显示');
  await page.locator('#btn-toggle-mana').click();
  await frames();
  const manaToggleOpen = await ev(() => {
    const b = document.getElementById('btn-toggle-mana'), body = document.getElementById('bottom-body');
    return { text: b.textContent, expanded: b.getAttribute('aria-expanded'), heads: Array.from(body.querySelectorAll('thead th')).map(t => t.textContent), rows: body.querySelectorAll('tbody tr[data-id]').length };
  });
  check(manaToggleOpen.expanded === 'true' && manaToggleOpen.text.includes('收起 MP / SP 列') && manaToggleOpen.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|状态/备注|排序|操作' && manaToggleOpen.rows === 5,
    '点击“展开 MP / SP 列”后按原顺序显示 MP、MMP、SP、MSP 四列，按钮切换为“收起 MP / SP 列”：' + manaToggleOpen.heads.join('、'));
  const manaHeads = await page.locator('#bottom-body thead th').evaluateAll(ths => ths.map(t => ({ text: t.textContent, title: t.getAttribute('title') })));
  check(manaHeads.map(h => h.text).join('|') === '#|名称|先攻|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|状态/备注|排序|操作',
    '数据表在生命值后依次新增 MP、MMP、SP、MSP 四列，原有列的输入顺序不变：' + manaHeads.map(h => h.text).join('、'));
  check(manaHeads.find(h => h.text === 'HP').title === '当前生命值' && manaHeads.find(h => h.text === 'MHP').title === '最大生命值'
    && manaHeads.find(h => h.text === 'MP').title === '当前法力值' && manaHeads.find(h => h.text === 'MMP').title === '最大法力值'
    && manaHeads.find(h => h.text === 'SP').title === '当前精神值' && manaHeads.find(h => h.text === 'MSP').title === '最大精神值',
    '缩写表头带完整字段名悬浮提示，避免看不明白缩写含义');
  const manaLayout = await ev(() => {
    const body = document.getElementById('bottom-body'), table = body.querySelector('table.data');
    const ops = Array.from(table.querySelectorAll('tbody tr td.ops'));
    const head = document.getElementById('bottom-head');
    return {
      client: body.clientWidth, scroll: body.scrollWidth, cols: table.querySelectorAll('thead th').length,
      opsFit: ops.every(td => td.scrollWidth <= td.clientWidth + 1), headFit: head.scrollWidth <= head.clientWidth + 1,
      headLineHeight: Math.round(head.getBoundingClientRect().height)
    };
  });
  check(manaLayout.scroll <= manaLayout.client + 1 && manaLayout.opsFit && manaLayout.headFit && manaLayout.cols === 15,
    '1440×900 窗口下 15 列完整显示、数据表没有横向滚动，“重设”“删除”都放得下，第一行按钮不溢出：' + JSON.stringify(manaLayout));

  // 角色卡 MP / SP 识别：同行、单独成行、中文标签、分式、算式、大小写、容错与边界
  const manaParse = await ev(() => {
    const S = __tmw.Schema, c = (s) => { const r = S.cardInfo('测试角色\n' + s); return [r.maxHp, r.maxMp, r.maxSp]; };
    return {
      combined: c('HP45 MP10 SP5'), spaced: c('HP 45 MP 10 SP 5'), eq: c('HP=45 MP=10 SP=5'), compact: c('HP45MP10SP5'), lower: c('hp45 mp10 sp5'),
      fractions: c('HP 45/50 MP 10/20 SP 5/8'), names: c('生命值：20/35\n法力值：15\n精神值：9'), maxPrefix: c('最大法力值 25\n最大精神值 14'),
      shortCn: c('体力 12\n法力 8\n精神 7'), inlineCn: c('HP 45 法力 10 精神 8'), formula: c('MP智力+魅力=10 SP = 4 + 5 = 9'),
      zeros: c('MP 0\nSP 0'), invalid: c('HP 30 MP abc SP 999'), clamp: c('HP 30 MP 10000 SP 9999'), decimal: c('MP 10.6 SP 2.4'),
      words: c('IMP 10 DSP 20'), hpTrail: c('HP 45（AC 15）')
    };
  });
  const manaPair = (v) => JSON.stringify(v);
  check(['combined', 'spaced', 'eq', 'compact', 'lower'].every(k => manaPair(manaParse[k]) === '[45,10,5]'),
    'HP / MP / SP 写在同一行时三项都能读到，带不带空格、等号、大小写都支持：' + ['combined', 'spaced', 'eq', 'compact', 'lower'].map(k => manaParse[k].join('/')).join(' ; '));
  check(manaPair(manaParse.fractions) === '[50,20,8]' && manaPair(manaParse.names) === '[35,15,9]' && manaPair(manaParse.maxPrefix) === '[null,25,14]'
    && manaPair(manaParse.shortCn) === '[12,8,7]' && manaPair(manaParse.inlineCn) === '[45,10,8]',
    '分式取后者、单独的“法力值 / 精神值 / 最大…”行、中文简称“法力 / 精神”和夹在 HP 后面的中文属性都能识别：'
      + [manaParse.fractions, manaParse.names, manaParse.maxPrefix, manaParse.shortCn, manaParse.inlineCn].map(v => v.join('/')).join(' ; '));
  check(manaPair(manaParse.formula) === '[null,10,9]' && manaPair(manaParse.zeros) === '[null,0,0]' && manaPair(manaParse.invalid) === '[30,null,999]'
    && manaPair(manaParse.clamp) === '[30,9999,9999]' && manaPair(manaParse.decimal) === '[null,11,2]' && manaPair(manaParse.words) === '[null,null,null]' && manaPair(manaParse.hpTrail) === '[45,null,null]',
    'MP / SP 的算式、0 上限、四舍五入、9999 封顶、识别失败不误取其他数值、不把 IMP / DSP 当标签、HP 括号里的 AC 不影响其他项：'
      + [manaParse.formula, manaParse.zeros, manaParse.invalid, manaParse.clamp, manaParse.decimal, manaParse.words, manaParse.hpTrail].map(v => v.join('/')).join(' ; '));

  // 真实绑定对话框：自动读取并重置最大生命值 / 最大法力值 / 最大精神值及对应当前值
  await row(manaIds[0]).locator('td.idx').click();
  await btn('#right', '粘贴或导入角色卡').click();
  const manaCard0 = '## 兽人酋长\nHP 45/60 MP 10/20 SP 5/8\nAC 16';
  await page.locator('#modal-root .card-bind-text').fill(manaCard0);
  const manaBindHint = await page.locator('#modal-root .modal-body').innerText();
  check(/识别到最大生命值 60、最大法力值 20、最大精神值 8/.test(manaBindHint) && manaBindHint.includes('来源：HP 45/60 MP 10/20 SP 5/8'),
    '绑定对话框实时显示识别到的三项最大值，并标明来源行：' + manaBindHint.replace(/\s+/g, ' ').slice(0, 150));
  await btn('.modal', '绑定').click();
  await frames();
  const manaBound0 = await ev(id => {
    const t = __tmw.findToken(id), d = t.data;
    const c = __tmw.Schema.cardOfToken(__tmw.project(), t);
    return { name: t.base.name, abbr: t.base.abbr, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], death: d.deathThreshold,
      card: c ? { name: c.name, text: c.text, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, createdAt: c.createdAt, updatedAt: c.updatedAt, boundAt: t.cardBoundAt } : null };
  }, manaIds[0]);
  check(manaBound0.name === '兽人酋长' && manaBound0.abbr === '兽' && manaBound0.hp.join('/') === '60/60' && manaBound0.mp.join('/') === '20/20' && manaBound0.sp.join('/') === '8/8' && manaBound0.death === null
    && manaBound0.card.maxHp === 60 && manaBound0.card.maxMp === 20 && manaBound0.card.maxSp === 8 && manaBound0.card.text === manaCard0,
    '绑定角色卡时自动读取并保存最大生命值 60、最大法力值 20、最大精神值 8，并把对应当前值重置为最大值、死阈清空');
  const manaSummary0 = await ev(() => Array.from(document.querySelectorAll('#right .muted.small-text')).map(x => x.textContent).join(' | '));
  check(manaSummary0.includes('卡片生命值：60') && manaSummary0.includes('卡片法力值：20') && manaSummary0.includes('卡片精神值：8'),
    '右侧角色卡面板同时显示识别到的生命值、法力值、精神值');
  const manaShown0 = await row(manaIds[0]).evaluate(tr => ['hpCurrent', 'hpMax', 'mpCurrent', 'mpMax', 'spCurrent', 'spMax'].map(f => tr.querySelector('input[data-field="' + f + '"]').value));
  check(manaShown0.join('/') === '60/60/20/20/8/8', '数据表对应六格同步显示角色卡数值：' + manaShown0.join('/'));
  const manaOtherBind = await ev(ids => {
    const A = __tmw, pick = (id) => { const t = A.findToken(id), d = t.data; return { name: t.base.name, abbr: t.base.abbr, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], death: d.deathThreshold,
      card: (function (c) { return c ? { maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp } : null; })(A.Schema.cardOfToken(A.project(), t)) }; };
    A.actions.bindCard(ids[1], '精灵法师\nHP 30\nMP 80\nSP 40\n智力 18');
    A.actions.bindCard(ids[2], '见习牧师\nHP 24\n法力值 12\n精神值 9');
    A.actions.bindCard(ids[4], '无蓝战士\nHP 20/25\nMP 0\nSP 0');
    return { one: pick(ids[1]), two: pick(ids[2]), three: pick(ids[3]), four: pick(ids[4]) };
  }, manaIds);
  check(manaPair(manaOtherBind.one.hp) === '[30,30]' && manaPair(manaOtherBind.one.mp) === '[80,80]' && manaPair(manaOtherBind.one.sp) === '[40,40]'
    && manaPair(manaOtherBind.two.hp) === '[24,24]' && manaPair(manaOtherBind.two.mp) === '[12,12]' && manaPair(manaOtherBind.two.sp) === '[9,9]'
    && manaPair(manaOtherBind.four.hp) === '[25,25]' && manaPair(manaOtherBind.four.mp) === '[0,0]' && manaPair(manaOtherBind.four.sp) === '[0,0]'
    && manaOtherBind.four.card.maxMp === 0 && manaOtherBind.four.card.maxSp === 0,
    '只写 HP / MP / SP 的独立行、中文“法力值 / 精神值”都能绑定；MP 0、SP 0 也作为合法的最大值设为当前值');
  check(manaOtherBind.three.card === null && manaOtherBind.three.mp[0] === null && manaOtherBind.three.sp[1] === null,
    '未绑定角色卡的棋子不会凭空获得法力值 / 精神值');

  // 在数据表里直接修改新增的四列、名称和状态，再准备两张内容不同的角色卡
  const manaEdits = [['name', '被改名的酋长'], ['status', '负伤'], ['hpCurrent', 31], ['hpMax', 70], ['mpCurrent', 7], ['mpMax', 30], ['spCurrent', 2], ['spMax', 15]];
  for (const [fid, val] of manaEdits) {
    const inp = row(manaIds[0]).locator('input[data-field="' + fid + '"]');
    await inp.fill(String(val));
    await inp.press('Enter');
  }
  const manaUpdatedCardText = '## 兽人酋长\nHP 45/60 MP 10/25 SP 5/9\nAC 16';
  const manaEditState = await ev(({ id, text }) => {
    const A = __tmw, t = A.findToken(id), card = A.Schema.cardOfToken(A.project(), t);
    A.actions.updateToken(id, 'base', { abbr: '改' }, '修改棋子缩写');
    A.actions.updateToken(id, 'data', { deathThreshold: 9 }, '修改死阈');
    card.text = text;   // 模拟卡库里的角色卡原文已更新，但缓存的识别结果仍是旧的
    const d = t.data;
    return { name: t.base.name, abbr: t.base.abbr, status: d.status, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], death: d.deathThreshold,
      cache: [card.maxHp, card.maxMp, card.maxSp] };
  }, { id: manaIds[0], text: manaUpdatedCardText });
  check(manaEditState.name === '被改名的酋长' && manaEditState.hp.join('/') === '31/70' && manaEditState.mp.join('/') === '7/30' && manaEditState.sp.join('/') === '2/15' && manaEditState.status === '负伤'
    && manaEditState.cache.join('/') === '60/20/8',
    '数据表可直接编辑新增的 MP / MMP / SP / MSP 四列，并与角色卡旧缓存独立（手动改成了 31/70、7/30、2/15）');
  await ev(ids => {
    const A = __tmw;
    A.actions.updateToken(ids[1], 'data', { hpCurrent: 1, hpMax: 44, mpCurrent: 5, mpMax: 999, spCurrent: 0, spMax: 55, deathThreshold: 4, initiative: 12, status: '中毒' }, '手动改乱 1');
    A.actions.updateToken(ids[2], 'data', { hpCurrent: 2, mpCurrent: 1, spMax: 99 }, '手动改乱 2');
    A.actions.updateToken(ids[4], 'data', { hpCurrent: 1, mpCurrent: 7, spCurrent: 3, spMax: 77, deathThreshold: 5 }, '手动改乱 4');
  }, manaIds);

  const manaSnap = () => ev(() => {
    const A = __tmw, s = A.scene();
    return {
      undo: A.History.undoStack.length, label: A.History.undoLabel(), toast: document.getElementById('toast-root').innerText,
      tokens: s.tokens.map(t => ({
        id: t.id, name: t.base.name, abbr: t.base.abbr, x: t.base.x, y: t.base.y, data: Object.assign({}, t.data),
        card: (function (c) { return c ? { id: c.id, name: c.name, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, text: c.text, createdAt: c.createdAt, updatedAt: c.updatedAt, boundAt: t.cardBoundAt } : null; })(A.Schema.cardOfToken(A.project(), t))
      }))
    };
  });
  const manaOpsAll = await page.locator('#bottom-body tbody tr').evaluateAll(trs => trs.map(tr => Array.from(tr.querySelectorAll('td.ops button')).map(b => b.textContent).join(',')));
  check(manaOpsAll.length === 5 && manaOpsAll.every(s => s === '重设,进回合,删除'), '每一条数据的“操作”列依次是“重设”“进回合”“删除”：' + manaOpsAll.join(' | '));
  const manaResetAllBtn = page.locator('#bottom-head #btn-reset-all-cards');
  check((await manaResetAllBtn.count()) === 1 && (await manaResetAllBtn.innerText()) === '按角色卡全部重设', '数据表第一行新增“按角色卡全部重设”按钮');

  // 单枚重设：只影响第 1 行；重新从卡文里识别（MP 20→25、SP 8→9），旧缓存不参与
  const manaBeforeSingle = await manaSnap();
  await row(manaIds[0]).locator('td.ops button:text-is("重设")').click();
  await frames();
  const manaAfterSingle = await manaSnap();
  const manaT0 = manaAfterSingle.tokens[0];
  check(manaT0.name === '兽人酋长' && manaT0.abbr === '兽' && manaT0.data.hpCurrent === 60 && manaT0.data.hpMax === 60 && manaT0.data.mpCurrent === 25 && manaT0.data.mpMax === 25
    && manaT0.data.spCurrent === 9 && manaT0.data.spMax === 9 && manaT0.data.deathThreshold === null && manaT0.data.status === '负伤',
    '行内“重设”重新读取绑定的角色卡：名字 / 缩写恢复，HP 60/60、MP 25/25、SP 9/9（来自更新后的卡文），死阈清空，状态保留');
  check(manaT0.card.maxHp === 60 && manaT0.card.maxMp === 25 && manaT0.card.maxSp === 9 && manaT0.card.text === manaUpdatedCardText && manaT0.card.boundAt === manaBeforeSingle.tokens[0].card.boundAt,
    '重设同步刷新卡片上缓存的识别结果，不改角色卡原文和绑定时间');
  check(JSON.stringify(manaAfterSingle.tokens.slice(1)) === JSON.stringify(manaBeforeSingle.tokens.slice(1)), '单枚重设只改对应的一行，其余棋子的数据完全不变');
  check(manaAfterSingle.undo === manaBeforeSingle.undo + 1 && manaAfterSingle.label === '按角色卡重设' && manaAfterSingle.toast.includes('已按角色卡重设“兽人酋长”的数据（可撤销）'),
    '单枚重设记为一条“按角色卡重设”历史并给出提示');
  const manaShownAfter = await row(manaIds[0]).evaluate(tr => ['hpCurrent', 'hpMax', 'mpCurrent', 'mpMax', 'spCurrent', 'spMax'].map(f => tr.querySelector('input[data-field="' + f + '"]').value));
  check(manaShownAfter.join('/') === '60/60/25/25/9/9', '重设后数据表对应六格立即刷新为：' + manaShownAfter.join('/'));
  await shot('16-mana-spirit-reset.png');

  // 已一致 / 未绑定：不新增历史，只提示
  const manaUndoAfterSingle = manaAfterSingle.undo;
  await row(manaIds[0]).locator('td.ops button:text-is("重设")').click();
  await frames();
  const manaNoopSingle = await manaSnap();
  check(manaNoopSingle.undo === manaUndoAfterSingle && manaNoopSingle.toast.includes('“兽人酋长”的数据已经与角色卡一致，无需重设'), '数据已经与角色卡一致时再次点“重设”不新增历史，只提示无需重设');
  await page.locator('#toast-root').evaluate(el => el.replaceChildren());
  const manaUnboundBefore = JSON.stringify(manaNoopSingle.tokens[3]);
  await row(manaIds[3]).locator('td.ops button:text-is("重设")').click();
  await frames();
  const manaUnboundAfter = await manaSnap();
  check(manaUnboundAfter.undo === manaUndoAfterSingle && JSON.stringify(manaUnboundAfter.tokens[3]) === manaUnboundBefore
    && manaUnboundAfter.toast.includes('该棋子未绑定角色卡，无法重设'), '未绑定角色卡的棋子点“重设”只提示，不改数据也不新增历史');

  // 单枚重设的撤销 / 重做
  await page.click('#btn-undo');
  await frames();
  const manaUndoSingle = await manaSnap();
  const manaUT0 = manaUndoSingle.tokens[0];
  check(manaUT0.name === '被改名的酋长' && manaUT0.abbr === '改' && manaUT0.data.hpCurrent === 31 && manaUT0.data.hpMax === 70 && manaUT0.data.mpCurrent === 7 && manaUT0.data.mpMax === 30
    && manaUT0.data.spCurrent === 2 && manaUT0.data.spMax === 15 && manaUT0.data.deathThreshold === 9 && manaUT0.data.status === '负伤' && manaUT0.card.maxMp === 20 && manaUT0.card.maxSp === 8,
    '撤销单枚重设一步还原名字、缩写、六项数值、死阈和卡片缓存');
  await page.click('#btn-redo');
  await frames();
  const manaRedoSingle = await manaSnap();
  check(JSON.stringify(manaRedoSingle.tokens) === JSON.stringify(manaAfterSingle.tokens), '重做单枚重设恢复按角色卡重设后的全部数据');

  // 全部重设：一条历史覆盖当前场景所有已绑定棋子，跳过未绑定棋子，保留其他字段和位置
  const manaBeforeAll = await manaSnap();
  await manaResetAllBtn.click();
  await frames();
  const manaAfterAll = await manaSnap();
  const manaAT = manaAfterAll.tokens;
  check(manaAT[0].data.mpMax === 25 && manaAT[0].data.mpCurrent === 25
    && manaAT[1].name === '精灵法师' && manaAT[1].abbr === '精' && manaAT[1].data.hpCurrent === 30 && manaAT[1].data.hpMax === 30 && manaAT[1].data.mpCurrent === 80 && manaAT[1].data.mpMax === 80
    && manaAT[1].data.spCurrent === 40 && manaAT[1].data.spMax === 40 && manaAT[1].data.deathThreshold === null
    && manaAT[2].data.hpCurrent === 24 && manaAT[2].data.hpMax === 24 && manaAT[2].data.mpCurrent === 12 && manaAT[2].data.mpMax === 12 && manaAT[2].data.spCurrent === 9 && manaAT[2].data.spMax === 9 && manaAT[2].data.deathThreshold === null
    && manaAT[4].name === '无蓝战士' && manaAT[4].data.hpCurrent === 25 && manaAT[4].data.hpMax === 25 && manaAT[4].data.mpCurrent === 0 && manaAT[4].data.mpMax === 0 && manaAT[4].data.spCurrent === 0 && manaAT[4].data.spMax === 0 && manaAT[4].data.deathThreshold === null,
    '“按角色卡全部重设”把当前场景所有已绑定棋子的生命、法力、精神值与死阈恢复为各自角色卡的数据（包括把 MP / SP 重设回 0）');
  check(JSON.stringify(manaAT[3]) === JSON.stringify(manaBeforeAll.tokens[3]) && manaAT[1].data.initiative === 12 && manaAT[1].data.status === '中毒' && manaAT[0].data.status === '负伤',
    '全部重设跳过未绑定角色卡的棋子，也不改先攻值和状态 / 备注等非角色卡数据');
  check(manaAT.every((t, i) => t.x === manaBeforeAll.tokens[i].x && t.y === manaBeforeAll.tokens[i].y), '全部重设不移动地图上的棋子');
  check(manaAfterAll.undo === manaBeforeAll.undo + 1 && manaAfterAll.label === '按角色卡全部重设' && manaAfterAll.toast.includes('已按角色卡重设 4 枚棋子，跳过 1 枚未绑定角色卡的棋子（可撤销）'),
    '全部重设的所有棋子改动只记为一条“按角色卡全部重设”历史，并提示重设 / 跳过的数量');
  await page.click('#btn-undo');
  await frames();
  const manaUndoAll = await manaSnap();
  check(JSON.stringify(manaUndoAll.tokens) === JSON.stringify(manaBeforeAll.tokens) && manaUndoAll.undo === manaBeforeAll.undo,
    '撤销一次“按角色卡全部重设”一次恢复全部棋子的重设前数据');
  await page.click('#btn-redo');
  await frames();
  const manaRedoAll = await manaSnap();
  check(JSON.stringify(manaRedoAll.tokens) === JSON.stringify(manaAfterAll.tokens), '重做一次“按角色卡全部重设”恢复全部重设结果');
  const manaUndoBeforeNoopAll = manaRedoAll.undo;
  await manaResetAllBtn.click();
  await frames();
  const manaNoopAll = await manaSnap();
  check(manaNoopAll.undo === manaUndoBeforeNoopAll && manaNoopAll.toast.includes('已绑定角色卡的 4 枚棋子数据本来就和角色卡一致，无需重设'),
    '所有绑定棋子都已一致时再次点“按角色卡全部重设”不新增历史，只提示无需重设');

  // 角色卡缺少 MP / SP：重设只覆盖识别到的项，其余保持原值
  await btn('#left', '纯色指示物').click();
  st = await state();
  const manaPartialId = st.tokens[st.tokens.length - 1].id;
  const manaPartialBefore = await ev(id => {
    const A = __tmw, t = A.findToken(id);
    A.actions.bindCard(id, '铁甲卫兵\nHP 33\n装备：长剑');
    A.actions.updateToken(id, 'base', { name: '临时改名' }, '临时改名');
    A.actions.updateToken(id, 'data', { mpCurrent: 4, mpMax: 50, spCurrent: 1, spMax: 20, deathThreshold: 6 }, '写入无卡数据的数值');
    const c = A.Schema.cardOfToken(A.project(), t);
    return { name: t.base.name, data: Object.assign({}, t.data), card: { maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp } };
  }, manaPartialId);
  check(manaPartialBefore.data.hpCurrent === 33 && manaPartialBefore.data.hpMax === 33 && manaPartialBefore.data.mpMax === 50 && manaPartialBefore.data.spMax === 20
    && manaPartialBefore.card.maxMp === null && manaPartialBefore.card.maxSp === null,
    '只有 HP 的角色卡：绑定只重设生命值，卡片缓存记录法力 / 精神值未识别');
  await row(manaPartialId).locator('td.ops button:text-is("重设")').click();
  await frames();
  const manaPartialAfter = await ev(id => {
    const A = __tmw, t = A.findToken(id), d = t.data, c = A.Schema.cardOfToken(A.project(), t);
    return { name: t.base.name, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], death: d.deathThreshold, card: { maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp } };
  }, manaPartialId);
  check(manaPartialAfter.name === '铁甲卫兵' && manaPartialAfter.hp.join('/') === '33/33' && manaPartialAfter.death === null && manaPartialAfter.mp.join('/') === '4/50' && manaPartialAfter.sp.join('/') === '1/20'
    && manaPartialAfter.card.maxHp === 33 && manaPartialAfter.card.maxMp === null && manaPartialAfter.card.maxSp === null,
    '重设只覆盖角色卡识别到的项：名字、HP 33/33 和死阈恢复，未识别到的法力 / 精神值保持 4/50、1/20 不变');

  // 序列化 / 旧数据补齐
  const manaRound = await ev(() => {
    const A = __tmw, S = A.Schema;
    const fresh = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    const t0 = fresh.scenes[0].tokens[0];
    const c0 = S.cardOfToken(fresh, t0);
    const old = JSON.parse(JSON.stringify(S.serialize(A.project())));
    const srcCards = old.cards;
    old.scenes.forEach(s => s.tokens.forEach(t => {
      const c = t.cardId && srcCards[t.cardId];
      t.card = c ? { name: c.name, text: c.text, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, boundAt: t.cardBoundAt || '' } : null;
      delete t.cardId; delete t.cardBoundAt;
    }));
    delete old.cards; old.version = 1;
    const ot = old.scenes[0].tokens[0];
    delete ot.data.mpCurrent; delete ot.data.mpMax; delete ot.data.spCurrent; delete ot.data.spMax;
    delete ot.card.maxMp; delete ot.card.maxSp;
    const migrated = S.migrate(S.deserialize(old));
    const oldErrs = S.validate(migrated);
    const restoredP = S.normalize(migrated), restored = restoredP.scenes[0].tokens[0], rc = S.cardOfToken(restoredP, restored);
    return {
      fresh: { mpCurrent: t0.data.mpCurrent, mpMax: t0.data.mpMax, spCurrent: t0.data.spCurrent, spMax: t0.data.spMax, cardMp: c0.maxMp, cardSp: c0.maxSp, cards: Object.keys(fresh.cards).length, version: fresh.version },
      old: { mpCurrent: restored.data.mpCurrent, mpMax: restored.data.mpMax, spCurrent: restored.data.spCurrent, spMax: restored.data.spMax, cardMp: rc && rc.maxMp, cardSp: rc && rc.maxSp,
        version: migrated.version, cards: Object.keys(migrated.cards).length, errs: oldErrs.length, legacyLeft: 'card' in restored, migratedRef: typeof restored.cardId === 'string' }
    };
  });
  check(manaRound.fresh.mpCurrent === 25 && manaRound.fresh.mpMax === 25 && manaRound.fresh.spCurrent === 9 && manaRound.fresh.spMax === 9 && manaRound.fresh.cardMp === 25 && manaRound.fresh.cardSp === 9
    && manaRound.fresh.version === 2 && manaRound.fresh.cards === 5,
    '新增的四列数值、工程级角色卡库（5 张卡）和识别结果随 v2 工程序列化往返保留');
  check(manaRound.old.mpCurrent === null && manaRound.old.mpMax === null && manaRound.old.spCurrent === null && manaRound.old.spMax === null && manaRound.old.cardMp === null && manaRound.old.cardSp === null
    && manaRound.old.version === 2 && manaRound.old.cards === 5 && manaRound.old.errs === 0 && !manaRound.old.legacyLeft && manaRound.old.migratedRef,
    '旧 v1 工程缺少法力 / 精神字段或旧角色卡没有缓存 MP / SP 时，自动迁移为 v2 卡库引用并将缺失项补齐为空值，不影响旧数据');

  // 自动保存后刷新页面，新增字段与重设结果仍然保留
  const manaSaved = await ev(() => ({ id: __tmw.state.project.id, count: __tmw.scene().tokens.length }));
  await page.waitForFunction(() => __tmw.save && __tmw.save.state === 'saved', null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  const manaReload = await ev(() => {
    const A = __tmw, s = A.scene(), t1 = s.tokens[1], t0 = s.tokens[0], d = t1.data;
    const c1 = A.Schema.cardOfToken(A.project(), t1);
    return { id: A.state.project.id, count: s.tokens.length, cards: Object.keys(A.project().cards).length, version: A.project().version,
      t1: [t1.base.name, d.hpCurrent, d.hpMax, d.mpCurrent, d.mpMax, d.spCurrent, d.spMax, c1 && c1.maxMp, c1 && c1.maxSp],
      t0: [t0.data.mpCurrent, t0.data.mpMax, t0.data.spCurrent, t0.data.spMax] };
  });
  check(manaReload.id === manaSaved.id && manaReload.count === manaSaved.count && manaReload.cards === 5 && manaReload.version === 2 && manaReload.t1.join('/') === '精灵法师/30/30/80/80/40/40/80/40' && manaReload.t0.join('/') === '25/25/9/9',
    '自动保存后刷新页面，v2 角色卡库（5 张共享卡）与法力值 / 精神值四列、识别结果（含重设后的 25/25、9/9）仍然保留');

  // ---------------------------------------------------------------
  step('附加', '真实长角色卡防误读：点数说明与正文里的 HP / MP / SP 不当作属性');
  const longPrevProj = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, longPrevProj, { timeout: 8000 });
  await page.waitForTimeout(150);
  if (!(await page.locator('#bottom').evaluate(el => el.classList.contains('expanded')))) await page.locator('#bottom-head button').first().click();
  const longCard = fs.readFileSync(path.join(ASSETS, 'huangye-card.txt'), 'utf8');
  const longInfo = await ev(card => {
    const S = __tmw.Schema, r = S.cardInfo(card);
    const hitLines = card.split(/\r?\n/).map(l => S.cardStatsOf(l)).filter(s => s.hp !== null || s.mp !== null || s.sp !== null);
    const noise = [
      '1属性（0/5）5HP（0/7）1MP（0/7）1SP（0/7）',
      '【请游戏主持人仔细检查消耗升级点：5HP/1SP/1MP为1点，1属性/6技能点/专业为2点，战技/传奇为4点】',
      '此外你每次失手射击都使你失去1点精神',
      '选择范围内的一个生物，目标恢复1点精神，并且立刻解除崩溃。'
    ].map(l => { const s = S.cardStatsOf(l); return [s.hp, s.mp, s.sp]; });
    return { name: r.name, maxHp: r.maxHp, maxMp: r.maxMp, maxSp: r.maxSp, lines: [r.line, r.mpLine, r.spLine], hitCount: hitLines.length, noise };
  }, longCard);
  check(longInfo.name === '荒叶' && longInfo.maxHp === 50 && longInfo.maxMp === 2 && longInfo.maxSp === 9 && longInfo.hitCount === 3
    && longInfo.lines[0].includes('力量/2）x5=50') && longInfo.lines[1].includes('智力+魅力=2') && longInfo.lines[2].includes('魅力+体质=9'),
    '完整长角色卡只从实际衍生属性行读取：HP 50、MP 2、SP 9（来源：' + longInfo.lines.join(' / ') + '）');
  check(longInfo.noise.every(v => v.every(x => x === null)),
    '以升级点数说明、消耗说明或叙述开头、仅夹带 HP / MP / SP 字样的行不再被当作属性行（不再误读成 7 或 1）');
  const longLead = await ev(() => {
    const S = __tmw.Schema, c = (s) => { const r = S.cardInfo('测试角色\n' + s); return [r.maxHp, r.maxMp, r.maxSp]; };
    return { bullet: c('- HP 45'), quote: c('> MP 10'), bold: c('**SP** 12'), heading: c('### 生命值 30'), cap: c('最大法力值 20'), cnCap: c('法力值上限 6'),
      spellName: c('法力通道'), cnProse: c('精神崩溃中恢复 3 点'), noise: c('1属性（0/5）5HP（0/7）1MP（0/7）1SP（0/7）') };
  });
  const longJson = (v) => JSON.stringify(v);
  check(longJson(longLead.bullet) === '[45,null,null]' && longJson(longLead.quote) === '[null,10,null]' && longJson(longLead.bold) === '[null,null,12]'
    && longJson(longLead.heading) === '[30,null,null]' && longJson(longLead.cap) === '[null,20,null]' && longJson(longLead.cnCap) === '[null,6,null]'
    && longJson(longLead.spellName) === '[null,null,null]' && longJson(longLead.cnProse) === '[null,null,null]' && longJson(longLead.noise) === '[null,null,null]',
    '属性行前的 Markdown 列表 / 引用 / 标题 / 强调符号和中文“上限”写法仍能识别；正文中的“法力通道”“精神崩溃中恢复 3 点”和点数说明不会被误读');

  // 真实对话框绑定 + 行内重设：用户报告的这张卡应为 HP 50、MP 2、SP 9，而不是 7
  await btn('#left', '纯色指示物').click();
  st = await state();
  const longTokId = st.tokens[0].id;
  await row(longTokId).locator('td.idx').click();
  await btn('#right', '粘贴或导入角色卡').click();
  await page.locator('#modal-root .card-bind-text').fill(longCard);
  const longHint = await page.locator('#modal-root .modal-body').innerText();
  check(/识别到最大生命值 50、最大法力值 2、最大精神值 9/.test(longHint) && !/最大生命值 7|最大法力值 7|最大精神值 7/.test(longHint),
    '绑定长角色卡时对话框实时显示识别到的 HP 50 / MP 2 / SP 9，而不是升级点数行里的 7：' + longHint.replace(/\s+/g, ' ').slice(0, 110));
  await btn('.modal', '绑定').click();
  await frames();
  const longAfterBind = await ev(id => {
    const A = __tmw, t = A.findToken(id), d = t.data, c = A.Schema.cardOfToken(A.project(), t);
    return { name: t.base.name, abbr: t.base.abbr, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], card: [c.maxHp, c.maxMp, c.maxSp] };
  }, longTokId);
  check(longAfterBind.name === '荒叶' && longAfterBind.abbr === '荒' && longAfterBind.hp.join('/') === '50/50' && longAfterBind.mp.join('/') === '2/2' && longAfterBind.sp.join('/') === '9/9' && longAfterBind.card.join('/') === '50/2/9',
    '绑定长角色卡后棋子改名为荒叶，HP 50/50、MP 2/2、SP 9/9，卡片缓存为 50/2/9');
  await ev(id => { __tmw.actions.updateToken(id, 'data', { hpCurrent: 7, hpMax: 7, mpCurrent: 7, mpMax: 7, spCurrent: 7, spMax: 7, deathThreshold: 3 }, '模拟误读为 7'); }, longTokId);
  await page.locator('#toast-root').evaluate(el => el.replaceChildren());
  await row(longTokId).locator('td.ops button:text-is("重设")').click();
  await frames();
  const longAfterReset = await ev(id => {
    const t = __tmw.findToken(id), d = t.data;
    return { name: t.base.name, abbr: t.base.abbr, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], death: d.deathThreshold, toast: document.getElementById('toast-root').innerText };
  }, longTokId);
  check(longAfterReset.name === '荒叶' && longAfterReset.hp.join('/') === '50/50' && longAfterReset.mp.join('/') === '2/2' && longAfterReset.sp.join('/') === '9/9' && longAfterReset.death === null
    && longAfterReset.toast.includes('已按角色卡重设“荒叶”的数据（可撤销）'),
    '把数值改成 7 后点行内“重设”：重新读取长角色卡得到正确的 HP 50/50、MP 2/2、SP 9/9，死阈清空；不再被升级点数说明里的 7 污染');

  // ---------------------------------------------------------------
  step('附加', '选中棋子自动滚动数据表时避开吸顶表头');
  if (!(await page.locator('#bottom').evaluate(el => el.classList.contains('expanded')))) await page.locator('#bottom-head button').first().click();
  await ev(() => { for (let i = 0; i < 29; i++) __tmw.actions.addPlainToken(); });
  await frames();
  const scrollIds = await page.locator('#bottom-body tbody tr[data-id]').evaluateAll(trs => trs.map(tr => tr.getAttribute('data-id')));
  const scrollMetrics = () => ev(() => {
    const body = document.getElementById('bottom-body');
    const th = body.querySelector('thead th');
    const rows = Array.from(body.querySelectorAll('tbody tr[data-id]'));
    const sel = rows.find(tr => tr.classList.contains('selected'));
    const br = body.getBoundingClientRect(), hr = th.getBoundingClientRect(), sr = sel ? sel.getBoundingClientRect() : null;
    return { scrollTop: body.scrollTop, maxScroll: body.scrollHeight - body.clientHeight, rows: rows.length, selectedIndex: sel ? rows.indexOf(sel) : -1,
      selTop: sr && sr.top, selBottom: sr && sr.bottom, bodyTop: br.top, headerBottom: hr.bottom, visibleBottom: br.top + body.clientHeight };
  });
  const scrollVisible = (m, index) => m.selectedIndex === index && m.selTop >= m.headerBottom - 0.5 && m.selBottom <= m.visibleBottom + 0.5;
  const scrollInit = await scrollMetrics();
  check(scrollInit.rows === 30 && scrollInit.maxScroll > 100, '测试准备：30 行棋子让数据表出现纵向滚动（最大滚动 ' + Math.round(scrollInit.maxScroll) + 'px，吸顶表头高 ' + Math.round(scrollInit.headerBottom - scrollInit.bodyTop) + 'px）');
  // 表格滚到最底部时从地图选中第 1 行：旧实现让行顶对齐滚动容器顶部，结果被吸顶表头挡住
  await ev(() => { const b = document.getElementById('bottom-body'); b.scrollTop = b.scrollHeight; });
  await frames();
  await ev(id => __tmw.select('token', id, { source: 'canvas' }), scrollIds[0]);
  await frames();
  const scrollPickFirst = await scrollMetrics();
  check(scrollVisible(scrollPickFirst, 0) && scrollPickFirst.scrollTop === 0,
    '从表格底部选中第 1 行：数据表自动滚回顶部，选中行紧贴表头下缘完整可见（行顶 ' + Math.round(scrollPickFirst.selTop) + 'px，表头底 ' + Math.round(scrollPickFirst.headerBottom) + 'px）');
  // 表格在顶部时选中最后一行：完整露在底部，不越界
  await ev(() => { document.getElementById('bottom-body').scrollTop = 0; });
  await frames();
  await ev(id => __tmw.select('token', id, { source: 'canvas' }), scrollIds[scrollIds.length - 1]);
  await frames();
  const scrollPickLast = await scrollMetrics();
  check(scrollVisible(scrollPickLast, scrollIds.length - 1) && scrollPickLast.selTop > scrollPickLast.headerBottom,
    '从表格顶部选中最后一行：数据表滚到底部，选中行完整可见且没有被表头遮挡（行 ' + Math.round(scrollPickLast.selTop) + '–' + Math.round(scrollPickLast.selBottom) + 'px，可视区 ' + Math.round(scrollPickLast.headerBottom) + '–' + Math.round(scrollPickLast.visibleBottom) + 'px）');
  // 中间位置向上选中被滚出视口的行：原来会再次贴到顶部被表头遮住
  await ev(() => { document.getElementById('bottom-body').scrollTop = 300; });
  await frames();
  await ev(id => __tmw.select('token', id, { source: 'canvas' }), scrollIds[4]);
  await frames();
  const scrollPickUp = await scrollMetrics();
  check(scrollVisible(scrollPickUp, 4) && scrollPickUp.selTop - scrollPickUp.headerBottom >= 0.5,
    '从中间位置向上选中被滚出视口的第 5 行：同样自动滚动到表头下方并完整显示');
  // 已经在可视区内的相邻行：不额外跳动
  const scrollBeforeAdjacent = scrollPickUp.scrollTop;
  await ev(id => __tmw.select('token', id, { source: 'canvas' }), scrollIds[5]);
  await frames();
  const scrollPickAdjacent = await scrollMetrics();
  check(scrollVisible(scrollPickAdjacent, 5) && scrollPickAdjacent.scrollTop === scrollBeforeAdjacent,
    '选中的相邻行本来就在表头下方完整可见时，不进行多余滚动（scrollTop 保持 ' + scrollBeforeAdjacent + '）');

  // ---------------------------------------------------------------
  step('附加', '数据表高度拖动与 MP / SP 四列折叠');
  if ((await page.locator('#btn-toggle-mana').getAttribute('aria-expanded')) !== 'true') { await page.locator('#btn-toggle-mana').click(); await frames(); }
  const foldState = () => ev(() => {
    const A = __tmw, body = document.getElementById('bottom-body'), b = document.getElementById('btn-toggle-mana');
    return {
      rows: body.querySelectorAll('tbody tr[data-id]').length,
      heads: Array.from(body.querySelectorAll('thead th')).map(t => t.textContent),
      manaLabels: ['mpCurrent', 'mpMax', 'spCurrent', 'spMax'].map(f => !!body.querySelector('thead th[data-field="' + f + '"]')),
      manaInputs: body.querySelectorAll('input[data-field="mpCurrent"], input[data-field="mpMax"], input[data-field="spCurrent"], input[data-field="spMax"]').length,
      btn: b ? b.textContent : '', expanded: b ? b.getAttribute('aria-expanded') : '',
      history: A.History.undoStack.length, redo: A.History.redoStack.length, selected: A.state.selection && A.state.selection.id,
      data: A.scene().tokens.map(t => [t.data.hpCurrent, t.data.hpMax, t.data.mpCurrent, t.data.mpMax, t.data.spCurrent, t.data.spMax])
    };
  });
  const foldBefore = await foldState();
  check(foldBefore.expanded === 'true' && foldBefore.manaInputs === foldBefore.rows * 4 && foldBefore.data[0][2] === 2 && foldBefore.data[0][4] === 9,
    '测试准备：法力 / 精神列处于展开状态，30 行 × 4 个输入框都在，首行保留角色卡数值 MP 2/2、SP 9/9');
  await page.locator('#btn-toggle-mana').click();
  await frames();
  const foldClosed = await foldState();
  check(foldClosed.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && foldClosed.manaLabels.every(x => !x) && foldClosed.manaInputs === 0 && foldClosed.btn.includes('展开 MP / SP 列') && foldClosed.expanded === 'false',
    '再点一次按钮把 MP / MMP / SP / MSP 四列重新折叠：四列表头和输入框都从数据表移除，其余 11 列照常显示');
  check(JSON.stringify(foldClosed.data) === JSON.stringify(foldBefore.data) && foldClosed.history === foldBefore.history && foldClosed.selected === foldBefore.selected,
    '折叠只影响数据表显示，不改法力 / 精神值数据、选中行，也不新增撤销历史');
  await page.locator('#btn-toggle-mana').click();
  await frames();
  const foldOpen = await foldState();
  const foldManaInput = await row(scrollIds[0]).locator('input[data-field="mpCurrent"]').inputValue();
  check(foldOpen.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|状态/备注|排序|操作' && foldOpen.manaInputs === foldOpen.rows * 4 && foldOpen.btn.includes('收起 MP / SP 列') && foldOpen.expanded === 'true'
    && foldManaInput === '2' && JSON.stringify(foldOpen.data) === JSON.stringify(foldBefore.data) && foldOpen.history === foldBefore.history,
    '重新展开后四列回到原位置、每行恢复四个输入框，折叠前已有的 MP 2 仍显示在输入框里（数据没有丢失）');

  const tableGeom = () => ev(() => {
    const A = __tmw, b = document.getElementById('bottom'), body = document.getElementById('bottom-body'), wrap = document.getElementById('canvas-wrap'), res = document.getElementById('bottom-resizer'), head = document.getElementById('bottom-head'), turn = document.getElementById('turn-bar');
    const br = body.getBoundingClientRect();
    const rows = Array.from(body.querySelectorAll('tbody tr[data-id]'));
    return {
      expanded: b.classList.contains('expanded'), bottomH: b.getBoundingClientRect().height, bodyH: body.clientHeight,
      wrapH: wrap.clientHeight, renderH: A.Render.height, canvasH: A.Render.canvas.height / A.Render.dpr,
      resH: res.getBoundingClientRect().height, resDisplay: getComputedStyle(res).display,
      dragging: document.body.classList.contains('table-resizing') || res.classList.contains('dragging'),
      headH: head.getBoundingClientRect().height, stateH: A.state.ui.tableHeight, min: A.UI.tableMinHeight(), max: A.UI.tableMaxHeight(),
      turnH: turn.getBoundingClientRect().height,
      ariaNow: Number(res.getAttribute('aria-valuenow')), ariaMax: Number(res.getAttribute('aria-valuemax')),
      visibleRows: rows.filter(tr => { const r = tr.getBoundingClientRect(); return r.top >= br.top && r.bottom <= br.bottom + 0.5; }).length,
      history: A.History.undoStack.length, redo: A.History.redoStack.length, selected: A.state.selection && A.state.selection.id
    };
  });
  const dragResizerTo = async (targetY) => {
    const rb = await page.locator('#bottom-resizer').boundingBox();
    const x = rb.x + rb.width / 2, y = rb.y + rb.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x, y + (targetY - y) * i / 10);
    await page.mouse.up();
    await frames();
  };
  await ev(() => { document.getElementById('bottom-body').scrollTop = 0; });
  const geom0 = await tableGeom();
  check(geom0.expanded && Math.abs(geom0.bottomH - 232) < 1.5 && geom0.resDisplay === 'block' && geom0.resH > 0 && geom0.canvasH === geom0.wrapH && geom0.renderH === geom0.wrapH,
    '数据表展开时默认高 232px，上沿显示横向拖动条，画布实际高度与数据表占用的高度衔接：' + JSON.stringify({ bottom: geom0.bottomH, canvas: geom0.wrapH, resizer: geom0.resH }));
  let rb0 = await page.locator('#bottom-resizer').boundingBox();
  await dragResizerTo(rb0.y + rb0.height / 2 - 140);
  const geomUp = await tableGeom();
  check(Math.abs(geomUp.bottomH - (geom0.bottomH + 140)) < 1.5 && Math.abs(geomUp.stateH - geomUp.bottomH) < 1.5 && Math.abs(geomUp.bodyH - (geom0.bodyH + 140)) < 1.5,
    '向上拖动拖动条 140px：数据表从 ' + Math.round(geom0.bottomH) + 'px 增高到 ' + Math.round(geomUp.bottomH) + 'px，表格滚动区同步增高');
  check(Math.abs(geomUp.wrapH - (geom0.wrapH - 140)) < 1.5 && geomUp.renderH === geomUp.wrapH && geomUp.canvasH === geomUp.wrapH && geomUp.visibleRows > geom0.visibleRows,
    '数据表变高时画布同步变矮 140px 并立即重算渲染尺寸，同时完整显示的棋子行从 ' + geom0.visibleRows + ' 行增加到 ' + geomUp.visibleRows + ' 行');
  check(geomUp.history === geom0.history && geomUp.redo === geom0.redo && geomUp.selected === geom0.selected && !geomUp.dragging && geomUp.ariaNow === Math.round(geomUp.bottomH) && geomUp.ariaMax === geomUp.max,
    '拖动只调整界面高度：不写入撤销 / 重做历史，不改变选中状态，松手后退出拖动状态并更新拖动条的无障碍数值');
  await dragResizerTo(885);
  const geomMin = await tableGeom();
  check(Math.abs(geomMin.bottomH - geomMin.min) < 1.5 && geomMin.bottomH >= 100 && geomMin.visibleRows >= 1 && geomMin.renderH === geomMin.wrapH && geomMin.wrapH > geomUp.wrapH,
    '向下拖过底限时高度被限制在最小值 ' + Math.round(geomMin.min) + 'px：仍保留表头和至少一行数据，画布不会被挤出，渲染尺寸同步');
  await dragResizerTo(2);
  const geomMax = await tableGeom();
  check(Math.abs(geomMax.bottomH - geomMax.max) < 1.5 && geomMax.stateH === geomMax.max && Math.abs(geomMax.wrapH - 140) < 1.5 && geomMax.renderH === geomMax.wrapH && geomMax.visibleRows > geomUp.visibleRows,
    '向上拖到顶时高度被限制在最大值 ' + Math.round(geomMax.max) + 'px：画布保留最小 140px 高度，数据表可完整看到 ' + geomMax.visibleRows + ' 行棋子');
  await page.locator('#bottom-head button').first().click();
  await frames();
  const geomCollapsed = await tableGeom();
  check(!geomCollapsed.expanded && geomCollapsed.turnH >= 30 && Math.abs(geomCollapsed.bottomH - (geomCollapsed.turnH + geomCollapsed.headH + 1)) < 1.5 && geomCollapsed.resDisplay === 'none' && geomCollapsed.stateH === geomMax.stateH && geomCollapsed.renderH === geomCollapsed.wrapH && geomCollapsed.wrapH > geomMax.wrapH,
    '收起数据表后只隐藏表格主体：回合控制条和按钮行仍然显示（合计 ' + Math.round(geomCollapsed.bottomH) + 'px），拖动条隐藏，画布变高，同时保留拖动后的高度记录');
  await page.locator('#bottom-head button').first().click();
  await frames();
  const geomRestored = await tableGeom();
  check(geomRestored.expanded && Math.abs(geomRestored.bottomH - geomMax.bottomH) < 1.5 && geomRestored.resDisplay === 'block' && geomRestored.renderH === geomRestored.wrapH && geomRestored.visibleRows === geomMax.visibleRows,
    '重新展开数据表时沿用收起前的拖动高度 ' + Math.round(geomRestored.bottomH) + 'px，不需要重新拖动');
  const rbReset = await page.locator('#bottom-resizer').boundingBox();
  await page.mouse.dblclick(rbReset.x + rbReset.width / 2, rbReset.y + rbReset.height / 2);
  await frames();
  const geomReset = await tableGeom();
  check(Math.abs(geomReset.bottomH - 232) < 1.5 && geomReset.stateH === 232 && geomReset.renderH === geomReset.wrapH && geomReset.visibleRows === geom0.visibleRows,
    '双击拖动条恢复默认高度 232px，画布与渲染尺寸再次同步');
  await page.locator('#bottom-resizer').focus();
  await page.keyboard.press('ArrowUp');
  await frames();
  const geomKey = await tableGeom();
  await page.keyboard.press('Home');
  await frames();
  const geomHome = await tableGeom();
  check(Math.abs(geomKey.bottomH - (232 + 24)) < 1.5 && Math.abs(geomHome.bottomH - 232) < 1.5 && geomHome.renderH === geomHome.wrapH,
    '拖动条支持键盘微调：聚焦后按 ↑ 增高 24px，按 Home 恢复默认高度');
  const finalDragState = await ev(() => {
    const A = __tmw;
    return { history: A.History.undoStack.length, redo: A.History.redoStack.length, selected: A.state.selection && A.state.selection.id,
      data: A.scene().tokens.map(t => [t.data.hpCurrent, t.data.hpMax, t.data.mpCurrent, t.data.mpMax, t.data.spCurrent, t.data.spMax]),
      manaOpen: A.state.ui.tableManaOpen, tableH: A.state.ui.tableHeight, expanded: A.state.ui.tableExpanded };
  });
  const finalDiff = [];
  if (finalDragState.history !== foldBefore.history) finalDiff.push('history ' + foldBefore.history + '→' + finalDragState.history);
  if (finalDragState.redo !== foldBefore.redo) finalDiff.push('redo ' + foldBefore.redo + '→' + finalDragState.redo);
  if (finalDragState.selected !== foldBefore.selected) finalDiff.push('selected ' + foldBefore.selected + '→' + finalDragState.selected);
  if (JSON.stringify(finalDragState.data) !== JSON.stringify(foldBefore.data)) finalDiff.push('data changed');
  if (finalDragState.manaOpen !== true) finalDiff.push('manaOpen=' + finalDragState.manaOpen);
  if (finalDragState.expanded !== true) finalDiff.push('expanded=' + finalDragState.expanded);
  if (finalDragState.tableH !== 232) finalDiff.push('tableH=' + finalDragState.tableH);
  check(finalDiff.length === 0,
    '拖动高度、键盘调整与展开 / 收起都是纯界面状态：不改棋子数据、选中、撤销 / 重做历史，法力 / 精神列的展开状态也保持' + (finalDiff.length ? '（' + finalDiff.join('，') + '）' : ''));

  // ---------------------------------------------------------------
  step('附加', '素材库弹窗：缩略图、名称筛选、大量素材滚动与弹窗内导入');
  const libPrevProj = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, libPrevProj, { timeout: 8000 });
  await page.waitForTimeout(150);
  const libSection = page.locator('#left .section:has(#btn-open-assets)');
  const emptySectionH = await libSection.evaluate(el => el.getBoundingClientRect().height);
  check((await page.locator('#left #btn-open-assets').innerText()) === '素材库（0）' && /还没有棋子图片/.test(await libSection.locator('.empty-note').innerText())
    && (await libSection.locator('button:text-is("纯色指示物")').count()) === 1 && (await libSection.locator('button:text-is("导入棋子图片")').count()) === 1,
    '新工程的“棋子与素材”只占固定的一小块：标题旁是“素材库（0）”入口，下方两个快捷按钮始终可用');
  await openAssetLib();
  check((await page.locator('#asset-library .asset-row').count()) === 0 && /还没有棋子图片素材/.test(await page.locator('#asset-library .asset-empty').innerText())
    && (await page.locator('#asset-library #btn-asset-import').count()) === 1,
    '没有素材时打开素材库显示空状态和“导入图片”按钮');
  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => document.querySelectorAll('#asset-library .asset-row').length === 1);
  check((await assetLib().count()) === 1 && (await page.locator('#asset-library .asset-row').count()) === 1 && (await page.locator('#left #btn-open-assets').innerText()) === '素材库（1）',
    '素材库弹窗开着时导入图片，弹窗不关闭并原地出现新素材，侧栏入口数量同步变为“素材库（1）”');
  // 再导入 9 张同样的图片（共 10 张素材），用来验证大量素材时弹窗内部滚动而侧栏不增长
  for (let i = 2; i <= 10; i++) {
    await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
    await page.waitForFunction(n => document.querySelectorAll('#asset-library .asset-row').length === n, i, { timeout: 5000 });
  }
  const libIds = await ev(() => Object.keys(__tmw.project().assets).filter(k => __tmw.project().assets[k].kind === 'token'));
  const libNames = ['兽人图腾', 'Goblin 头像', '法师肖像', '精灵射手', '矮人战士', '石像鬼', '骷髅兵', '宝箱怪', '巨龙', '史莱姆'];
  await ev(names => {
    const A = __tmw, p = A.project();
    const ids = Object.keys(p.assets).filter(k => p.assets[k].kind === 'token');
    ids.forEach((id, i) => A.actions.renameAsset(id, names[i]));
    A.UI.refreshAssetLibrary();
  }, libNames);
  await page.waitForFunction(() => document.querySelector('#asset-library .asset-row .name') && document.querySelector('#asset-library .asset-row .name').textContent === '兽人图腾');
  // 缩略图按需生成（阶段 2）：同步刷新后先等这一批行的缩略图全部加载完成，再检查尺寸与显示
  await page.waitForFunction(() => {
    const rows = Array.from(document.querySelectorAll('#asset-library .asset-row img.asset-thumb'));
    return rows.length === 10 && rows.every(i => i.complete && i.naturalWidth === 128 && i.naturalHeight === 128);
  }, null, { timeout: 10000 });
  const libAfterMany = await ev(() => {
    const lib = document.getElementById('asset-library'), box = lib.querySelector('.asset-list-box'), rows = Array.from(lib.querySelectorAll('.asset-row'));
    return {
      rows: rows.length, names: rows.map(r => r.querySelector('.name').textContent),
      allThumbs: rows.every(r => { const img = r.querySelector('img.asset-thumb'); return !!img && img.complete && img.naturalWidth === 128 && img.naturalHeight === 128 && img.getBoundingClientRect().width >= 48; }),
      overflowY: getComputedStyle(box).overflowY, scrollH: box.scrollHeight, clientH: box.clientHeight,
      count: lib.querySelector('.asset-count').textContent,
      sectionH: document.querySelector('#left .section:has(#btn-open-assets)').getBoundingClientRect().height,
      sectionLists: document.querySelectorAll('#left .section:has(#btn-open-assets) .list').length,
      leftScroll: document.getElementById('left').scrollHeight, leftClient: document.getElementById('left').clientHeight
    };
  });
  check(libAfterMany.rows === 10 && libAfterMany.allThumbs && libAfterMany.count === '共 10 个素材',
    '10 条素材全部带可用的真实缩略图，弹窗计数显示“共 10 个素材”');
  check(libAfterMany.overflowY === 'auto' && libAfterMany.scrollH > libAfterMany.clientH + 50 && libAfterMany.clientH <= 521,
    '素材很多时在弹窗的素材列表内部滚动（内容高 ' + Math.round(libAfterMany.scrollH) + 'px，可视高 ' + Math.round(libAfterMany.clientH) + 'px），不撑高弹窗');
  check(libAfterMany.sectionLists === 0 && libAfterMany.sectionH <= emptySectionH + 1 && libAfterMany.sectionH < 100,
    '侧栏“棋子与素材”不随素材数量增长：10 条素材时栏目高 ' + Math.round(libAfterMany.sectionH) + 'px（空素材时 ' + Math.round(emptySectionH) + 'px），侧栏里没有任何素材行');
  // 名称筛选：中文、英文大小写不敏感、无匹配、清空恢复
  const libFilter = page.locator('#asset-filter');
  await libFilter.fill('兽人');
  let libFiltered = await ev(() => ({ names: Array.from(document.querySelectorAll('#asset-library .asset-row .name')).map(n => n.textContent), count: document.querySelector('#asset-library .asset-count').textContent, focused: document.activeElement && document.activeElement.id }));
  check(libFiltered.names.join('|') === '兽人图腾' && libFiltered.count === '筛选：显示 1 / 10 个素材' && libFiltered.focused === 'asset-filter',
    '按名称筛选：输入“兽人”只显示“兽人图腾”，计数变为“显示 1 / 10 个素材”，筛选框保持焦点');
  await libFilter.fill('GOBLIN');
  libFiltered = await ev(() => Array.from(document.querySelectorAll('#asset-library .asset-row .name')).map(n => n.textContent));
  check(libFiltered.join('|') === 'Goblin 头像', '名称筛选不区分英文大小写：输入 GOBLIN 匹配“Goblin 头像”');
  await libFilter.fill('不存在的素材');
  libFiltered = await ev(() => ({ rows: document.querySelectorAll('#asset-library .asset-row').length, empty: document.querySelector('#asset-library .asset-empty').textContent, count: document.querySelector('#asset-library .asset-count').textContent }));
  check(libFiltered.rows === 0 && libFiltered.empty.includes('不存在的素材') && libFiltered.count === '筛选：显示 0 / 10 个素材',
    '筛选没有匹配项时显示明确的无匹配提示与 0 / 10 计数');
  await libFilter.fill('');
  check((await page.locator('#asset-library .asset-row').count()) === 10, '清空筛选框后 10 条素材全部恢复显示');
  // 筛选状态下直接创建棋子
  await libFilter.fill('兽人');
  await page.locator('#asset-library .asset-row button:text-is("创建棋子")').click();
  st = await state();
  const libToken = st.tokens[0];
  const libTargetId = await ev(name => Object.keys(__tmw.project().assets).find(k => __tmw.project().assets[k].name === name), '兽人图腾');
  check(st.tokens.length === 1 && libToken.name === '兽人图腾' && libToken.assetId === libTargetId && (await assetLib().count()) === 1 && (await page.locator('#asset-library .asset-row').count()) === 1,
    '在筛选结果里点“创建棋子”会用对应素材在当前场景创建图片棋子，筛选条件与弹窗保持不变');
  await page.screenshot({ path: path.join(SHOTS, '17-asset-library.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#asset-library'));
  await frames();
  check((await assetLib().count()) === 0 && (await page.locator('#left #btn-open-assets').innerText()) === '素材库（10）' && (await state()).tokens.length === 1,
    'Esc 关闭素材库弹窗后回到侧栏，入口仍显示“素材库（10）”，刚创建的棋子保留');

  // 清理未使用素材（v1.5.4）：只删没有任何场景对象引用的棋子图片，批量一步历史，可撤销重做
  const cleanBefore = await ev(() => {
    const A = __tmw, p = A.project();
    return {
      undo: A.History.undoStack.length, label: A.History.undoLabel(),
      ids: Object.keys(p.assets).filter(k => p.assets[k].kind === 'token'),
      tokenAsset: A.scene().tokens[0] && A.scene().tokens[0].base.assetId
    };
  });
  await openAssetLib();
  const cleanBtn = page.locator('#asset-library #btn-clean-unused-assets');
  check((await cleanBtn.count()) === 1 && (await cleanBtn.innerText()) === '清理未使用素材'
    && /未使用/.test(await cleanBtn.getAttribute('title') || ''),
    '素材库工具栏新增“清理未使用素材”按钮');
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  await cleanBtn.click();
  const cleanModal = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await cleanModal.waitFor({ state: 'visible' });
  const cleanMsg = await cleanModal.locator('.confirm-text').innerText();
  check((await cleanModal.locator('.modal-head > span').innerText()) === '清理未使用素材'
    && cleanMsg.includes('9 个未被任何棋子使用的图片素材') && cleanMsg.includes('约 ') && cleanMsg.includes('撤销') && !cleanMsg.includes('兽人图腾'),
    '清理前确认框列出 9 个未使用素材及约占用体积，不把仍被引用的“兽人图腾”算进去');
  await cleanModal.locator('.modal-foot button:text-is("取消")').click();
  await frames();
  let cleanState = await ev(() => {
    const A = __tmw, p = A.project(), t = A.scene().tokens[0];
    return {
      assets: Object.keys(p.assets).filter(k => p.assets[k].kind === 'token').length,
      undo: A.History.undoStack.length, label: A.History.undoLabel(), tokenAsset: t && t.base.assetId
    };
  });
  check(cleanState.assets === 10 && cleanState.undo === cleanBefore.undo && cleanState.label === cleanBefore.label && cleanState.tokenAsset === libTargetId,
    '取消清理不删除素材、不改棋子图片、不新增历史');
  await cleanBtn.click();
  const cleanModal2 = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
  await cleanModal2.locator('.modal-foot button:text-is("清理")').click();
  await page.waitForFunction(id => {
    const p = __tmw.project(), ids = Object.keys(p.assets).filter(k => p.assets[k].kind === 'token');
    return ids.length === 1 && ids[0] === id;
  }, libTargetId, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelectorAll('#asset-library .asset-row').length === 1);
  await frames();
  const cleanAfter = await ev(id => {
    const A = __tmw, p = A.project(), t = A.scene().tokens[0];
    return {
      assets: Object.keys(p.assets).filter(k => p.assets[k].kind === 'token'), usedExists: !!p.assets[id],
      tokenAsset: t && t.base.assetId, undo: A.History.undoStack.length, label: A.History.undoLabel(),
      toast: document.getElementById('toast-root').innerText,
      sidebar: document.getElementById('btn-open-assets').innerText,
      rows: document.querySelectorAll('#asset-library .asset-row').length
    };
  }, libTargetId);
  check(cleanAfter.assets.length === 1 && cleanAfter.assets[0] === libTargetId && cleanAfter.usedExists && cleanAfter.tokenAsset === libTargetId,
    '确认清理后只删除 9 个未使用素材，正在使用的“兽人图腾”和它的棋子图片保留');
  check(cleanAfter.undo === cleanBefore.undo + 1 && cleanAfter.label === '清理未使用素材' && cleanAfter.sidebar === '素材库（1）'
    && cleanAfter.rows === 1 && cleanAfter.toast.includes('已清理 9 个未使用素材') && cleanAfter.toast.includes('可撤销'),
    '整批清理只记一条“清理未使用素材”历史，并原地刷新素材库列表、侧栏数量与提示');
  await closeAssetLib();
  await page.click('#btn-undo');
  await frames();
  const cleanUndone = await ev(id => {
    const A = __tmw, p = A.project(), t = A.scene().tokens[0];
    return {
      ids: Object.keys(p.assets).filter(k => p.assets[k].kind === 'token').sort(),
      tokenAsset: t && t.base.assetId, sidebar: document.getElementById('btn-open-assets').innerText
    };
  }, libTargetId);
  check(cleanUndone.ids.length === 10 && cleanUndone.ids.join('|') === cleanBefore.ids.slice().sort().join('|')
    && cleanUndone.tokenAsset === libTargetId && cleanUndone.sidebar === '素材库（10）',
    '撤销“清理未使用素材”后 9 个素材全部恢复，仍在使用的那一个和棋子图片不变');
  await page.click('#btn-redo');
  await frames();
  const cleanRedone = await ev(id => {
    const A = __tmw, p = A.project(), t = A.scene().tokens[0];
    return {
      assets: Object.keys(p.assets).filter(k => p.assets[k].kind === 'token'),
      tokenAsset: t && t.base.assetId, sidebar: document.getElementById('btn-open-assets').innerText
    };
  }, libTargetId);
  check(cleanRedone.assets.length === 1 && cleanRedone.assets[0] === libTargetId && cleanRedone.tokenAsset === libTargetId && cleanRedone.sidebar === '素材库（1）',
    '重做“清理未使用素材”再次移除 9 个未使用素材，正在使用的素材保留');
  await openAssetLib();
  await ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const undoBeforeNoop = await ev(() => __tmw.History.undoStack.length);
  await cleanBtn.click();
  await page.waitForFunction(() => document.getElementById('toast-root').innerText.includes('没有未使用的图片素材'), null, { timeout: 3000 });
  const cleanNoop = await ev(() => ({
    overlay: document.querySelectorAll('#modal-root .modal:not(.asset-library-modal)').length,
    toast: document.getElementById('toast-root').innerText, undo: __tmw.History.undoStack.length,
    assets: Object.keys(__tmw.project().assets).filter(k => __tmw.project().assets[k].kind === 'token').length
  }));
  check(cleanNoop.overlay === 0 && cleanNoop.undo === undoBeforeNoop && cleanNoop.assets === 1 && /没有未使用的图片素材/.test(cleanNoop.toast),
    '没有未使用素材时点击只提示“没有未使用的图片素材”，不弹确认框、不新增历史');
  await closeAssetLib();

  // ---------------------------------------------------------------
  step('附加', '共享角色卡库：引用去重、角色卡库弹窗、共享编辑与旧工程迁移');
  const cardProjPrev = (await state()).projId;
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, cardProjPrev, { timeout: 8000 });
  await page.waitForTimeout(150);
  check((await page.locator('#left #btn-open-cards').innerText()) === '角色卡库（0）'
    && (await ev(() => __tmw.project().version === 2 && Object.keys(__tmw.project().cards).length === 0 && __tmw.project().scenes.every(s => s.tokens.every(t => t.cardId === null && !('card' in t))))),
    '新工程为数据版本 v2：带空的工程级 cards 卡库，棋子只带 cardId / cardBoundAt 占位；侧栏显示“角色卡库（0）”入口');
  await page.locator('#btn-open-cards').click();
  await page.waitForSelector('#card-library');
  await frames();
  check((await page.locator('#card-library').locator('xpath=ancestor::div[contains(@class,"modal")]').locator('.modal-head > span').innerText()) === '角色卡库'
    && (await page.locator('#card-library .card-row').count()) === 0 && /还没有角色卡/.test(await page.locator('#card-library .card-library-empty').innerText())
    && (await page.locator('#card-library .card-count').innerText()) === '共 0 张角色卡' && (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'card-filter',
    '没有角色卡时打开“角色卡库”弹窗：显示空状态、0 张计数，筛选框自动获得焦点');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('card-library'));
  await frames();

  for (let i = 0; i < 3; i++) await btn('#left', '纯色指示物').click();
  st = await state();
  const sharedIds = st.tokens.map(t => t.id);
  const sharedCardText = '共享测试卡\nHP 20\nMP 5\nSP 3\n原始描述';
  await row(sharedIds[0]).locator('td.idx').click();
  await btn('#right', '粘贴或导入角色卡').click();
  await page.locator('#modal-root .card-bind-text').fill(sharedCardText);
  await btn('.modal', '绑定').click();
  await frames();
  const sharedAfterBind = await ev(() => { const A = __tmw, p = A.project(); return { cards: Object.keys(p.cards).length, version: p.version, tokens: A.scene().tokens.map(t => ({ id: t.id, cardId: t.cardId, cardBoundAt: t.cardBoundAt, card: 'card' in t })) }; });
  const sharedCardId = sharedAfterBind.tokens[0].cardId;
  check(sharedAfterBind.cards === 1 && sharedAfterBind.version === 2 && typeof sharedCardId === 'string' && sharedCardId.length > 0
    && sharedAfterBind.tokens[0].cardBoundAt && sharedAfterBind.tokens[1].cardId === null && sharedAfterBind.tokens[2].cardId === null
    && sharedAfterBind.tokens.every(t => !t.card),
    '绑定角色卡后在工程级 cards 卡库里只新增一张卡；棋子只保存 cardId 引用和自己的 cardBoundAt，不再内嵌整张卡对象');
  await btn('#right', '创建副本').click();
  await frames();
  st = await state();
  const sharedDupId = st.tokens[3].id;
  const sharedRefs = await ev(({ tokId, cardId }) => { const A = __tmw, p = A.project(), ts = A.scene().tokens, orig = ts.find(t => t.id === tokId), dup = ts[ts.length - 1]; return { cards: Object.keys(p.cards).length, a: orig.cardId, dup: dup.cardId, usage: A.Schema.cardUseCount(p, cardId), sameObj: A.Schema.cardOfToken(p, orig) === A.Schema.cardOfToken(p, dup), createdAt: A.Schema.cardOfToken(p, dup).createdAt }; }, { tokId: sharedIds[0], cardId: sharedCardId });
  check(sharedRefs.cards === 1 && sharedRefs.a === sharedCardId && sharedRefs.dup === sharedCardId && sharedRefs.sameObj && sharedRefs.usage === 2,
    '创建副本只复制 cardId 引用，与原棋子指向卡库里的同一张卡，卡库条目数和原文都不增加（使用数变为 2）');
  const reuseBind = await ev(({ id, text }) => { const A = __tmw, p = A.project(), before = Object.keys(p.cards).length; A.actions.bindCard(id, text); return { before, after: Object.keys(p.cards).length, cardId: A.findToken(id).cardId, usage: Object.keys(p.cards).map(k => [k, A.Schema.cardUseCount(p, k)]) }; }, { id: sharedIds[2], text: sharedCardText });
  check(reuseBind.before === 1 && reuseBind.after === 1 && reuseBind.cardId === sharedCardId && reuseBind.usage[0][1] === 3,
    '另一枚棋子单独绑定完全相同的卡文时也复用已有卡库条目（仍为 1 张卡、3 枚引用），不会产生重复卡');
  await btn('#left', '新建').click();
  const goblinText = 'Goblin 小队\nHP 8\n说明行';
  await btn('#left', '纯色指示物').click();
  st = await state();
  await ev(({ id, text }) => __tmw.actions.bindCard(id, text), { id: st.tokens[0].id, text: goblinText });
  await page.locator('#left .list-item:has(span.name:text-is("场景 1")) span.name').click();
  await btn('#left', '纯色指示物').click();
  st = await state();
  await ev(({ id, text }) => __tmw.actions.bindCard(id, text), { id: st.tokens[st.tokens.length - 1].id, text: goblinText });
  const cardLibSummary = await ev(id => { const A = __tmw, p = A.project(); const g = Object.keys(p.cards).find(k => p.cards[k].name === 'Goblin 小队'); return { cards: Object.keys(p.cards).length, usageA: A.Schema.cardUseCount(p, id), usageG: A.Schema.cardUseCount(p, g), gId: g, usageGList: A.Schema.cardUsage(p, g) }; }, sharedCardId);
  const goblinCardId = cardLibSummary.gId;
  check(cardLibSummary.cards === 2 && cardLibSummary.usageA === 3 && cardLibSummary.usageG === 2 && cardLibSummary.usageGList.length === 2
    && cardLibSummary.usageGList.map(u => u.sceneName + ':' + u.count).join('|') === '场景 1:1|场景 2:1'
    && (await page.locator('#left #btn-open-cards').innerText()) === '角色卡库（2）',
    '跨场景绑定相同卡文仍共享一张卡：卡库共 2 张（卡 A 使用 3 枚；Goblin 卡跨两个场景各 1 枚），侧栏入口显示“角色卡库（2）”');
  await page.locator('#btn-open-cards').click();
  await page.locator('#card-library').waitFor({ state: 'visible' });
  await frames();
  const cardLibRow = (id) => page.locator('#card-library .card-row[data-card-id="' + id + '"]');
  const cardRowAInfo = await cardLibRow(sharedCardId).evaluate(r => ({
    name: r.querySelector('.card-row-name').textContent, usage: r.querySelector('.card-row-usage').textContent, usageTitle: r.querySelector('.card-row-usage').title,
    preview: r.querySelector('.card-row-preview').textContent, meta: r.querySelector('.card-row-meta').textContent,
    buttons: Array.from(r.querySelectorAll('button')).map(b => b.textContent)
  }));
  check((await page.locator('#card-library .card-row').count()) === 2 && (await page.locator('#card-library .card-count').innerText()) === '共 2 张角色卡'
    && cardRowAInfo.name === '共享测试卡' && cardRowAInfo.usage === '使用 3 枚棋子' && cardRowAInfo.usageTitle.includes('场景 1：3 枚')
    && cardRowAInfo.preview.includes('原始描述') && /5 行/.test(cardRowAInfo.meta) && /字符/.test(cardRowAInfo.meta) && /B|KB/.test(cardRowAInfo.meta)
    && cardRowAInfo.buttons.join(',') === '查看,编辑',
    '角色卡库按唯一卡展示 2 条：每条显示卡名、使用枚数、原文预览、行数 / 字符 / 大小与“查看”“编辑”按钮：' + JSON.stringify(cardRowAInfo));
  const cardRowGUsage = await cardLibRow(goblinCardId).evaluate(r => ({ usage: r.querySelector('.card-row-usage').textContent, title: r.querySelector('.card-row-usage').title }));
  check(cardRowGUsage.usage === '使用 2 枚棋子' && cardRowGUsage.title.includes('场景 1：1 枚') && cardRowGUsage.title.includes('场景 2：1 枚'),
    '角色卡库的使用数量跨场景统计，悬浮可看各场景枚数：' + cardRowGUsage.title.replace(/\n/g, ' / '));
  // 名称筛选：中文、英文大小写不敏感、无匹配、清空恢复
  const cardFilter = page.locator('#card-filter');
  await cardFilter.fill('共享');
  check((await page.locator('#card-library .card-row').count()) === 1 && (await page.locator('#card-library .card-row-name').innerText()) === '共享测试卡'
    && (await page.locator('#card-library .card-count').innerText()) === '筛选：显示 1 / 2 张角色卡',
    '角色卡库按名称筛选：输入“共享”只显示“共享测试卡”，计数变为“显示 1 / 2 张角色卡”');
  await cardFilter.fill('goblin');
  check((await page.locator('#card-library .card-row').count()) === 1 && (await page.locator('#card-library .card-row-name').innerText()) === 'Goblin 小队',
    '角色卡库名称筛选不区分英文大小写：输入 goblin 匹配“Goblin 小队”');
  await cardFilter.fill('不存在的角色卡');
  check((await page.locator('#card-library .card-row').count()) === 0 && (await page.locator('#card-library .card-library-empty').innerText()).includes('不存在的角色卡')
    && (await page.locator('#card-library .card-count').innerText()) === '筛选：显示 0 / 2 张角色卡',
    '角色卡库筛选无匹配时显示明确的无匹配提示与 0 / 2 计数');
  await cardFilter.fill('');
  check((await page.locator('#card-library .card-row').count()) === 2, '清空筛选框后两张角色卡全部恢复显示');
  // 查看全文
  await cardLibRow(sharedCardId).locator('button:text-is("查看")').click();
  const cardLibViewModal = page.locator('#modal-root .modal:not(.card-library-modal)').last();
  await cardLibViewModal.waitFor({ state: 'visible' });
  check((await cardLibViewModal.locator('.modal-head > span').innerText()) === '共享测试卡' && (await cardLibViewModal.locator('.card-text').innerText()) === sharedCardText,
    '角色卡库的“查看”弹窗显示选中卡片的完整原文');
  await cardLibViewModal.locator('.modal-foot button:text-is("关闭")').click();
  await frames();
  check((await page.locator('#card-library').count()) === 1 && (await page.locator('#card-library .card-row').count()) === 2, '关闭查看弹窗后角色卡库保持打开和原筛选列表');

  // 仅修改描述文字：卡文更新，但不会重置任何棋子的当前值 / 名称 / 死阈
  await ev(id => { __tmw.actions.updateToken(id, 'data', { hpCurrent: 7, deathThreshold: 4 }, '手动受伤测试'); }, sharedIds[0]);
  const beforeDescEdit = await ev(() => __tmw.project().scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data) }))));
  await cardLibRow(sharedCardId).locator('button:text-is("编辑")').click();
  const cardEditor1 = page.locator('#modal-root .modal:not(.card-library-modal)').last();
  await cardEditor1.waitFor({ state: 'visible' });
  const cardEditWarning = await cardEditor1.locator('.card-share-warning').innerText();
  check((await cardEditor1.locator('.modal-head > span').innerText()) === '编辑角色卡' && (await cardEditor1.locator('.card-edit-text').inputValue()) === sharedCardText
    && cardEditWarning.includes('3 枚棋子') && cardEditWarning.includes('场景 1：3 枚') && cardEditWarning.includes('同步') && cardEditWarning.includes('撤销'),
    '共享卡“编辑”弹窗带出原文并明确提示影响的棋子数量与范围：' + cardEditWarning.replace(/\s+/g, ' ').slice(0, 115));
  const descEditedText = '共享测试卡\nHP 20\nMP 5\nSP 3\n只改描述的新文本';
  await cardEditor1.locator('.card-edit-text').fill(descEditedText);
  check(/识别到最大生命值 20、最大法力值 5、最大精神值 3/.test(await cardEditor1.locator('.small-text').first().innerText()),
    '编辑共享卡时实时重新识别名字与生命 / 法力 / 精神最大值');
  await cardEditor1.locator('.modal-foot button:text-is("保存")').click();
  await page.waitForFunction(text => Object.values(__tmw.project().cards).some(c => c.text === text), descEditedText);
  await frames();
  const afterDescEdit = await ev(() => { const A = __tmw, p = A.project(); return { modals: document.querySelectorAll('#modal-root .modal').length, library: !!document.getElementById('card-library'),
    tokens: p.scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data) }))),
    card: Object.values(p.cards).find(c => c.name === '共享测试卡'), undoLabel: A.History.undoLabel() }; });
  check(afterDescEdit.modals === 1 && afterDescEdit.library && afterDescEdit.undoLabel === '编辑角色卡'
    && afterDescEdit.card.text === descEditedText && afterDescEdit.card.maxHp === 20 && afterDescEdit.card.maxMp === 5 && afterDescEdit.card.maxSp === 3
    && JSON.stringify(afterDescEdit.tokens) === JSON.stringify(beforeDescEdit),
    '共享卡只改描述文字：原文和卡库更新、编辑弹窗关闭后角色卡库保持打开并原地刷新；所有棋子的名字、当前值、死阈完全不变');
  check((await cardLibRow(sharedCardId).locator('.card-row-preview').innerText()).includes('只改描述的新文本') && (await page.locator('#toast-root').innerText()).includes('已更新共享角色卡“共享测试卡”'),
    '保存后角色卡库行预览即时刷新，并提示已更新共享角色卡');

  // 修改卡名与识别数值：所有引用者同步
  const beforeMetaEdit = await ev(() => { const A = __tmw, p = A.project(); return {
    tokens: p.scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data), cardId: t.cardId }))),
    card: Object.assign({}, Object.values(p.cards).find(c => c.name === '共享测试卡')), undo: A.History.undoStack.length }; });
  await cardLibRow(sharedCardId).locator('button:text-is("编辑")').click();
  const cardEditor2 = page.locator('#modal-root .modal:not(.card-library-modal)').last();
  await cardEditor2.waitFor({ state: 'visible' });
  const metaEditedText = '共享改名卡\nHP 30\nMP 6\nSP 4\n只改描述的新文本';
  await cardEditor2.locator('.card-edit-text').fill(metaEditedText);
  await cardEditor2.locator('.modal-foot button:text-is("保存")').click();
  await page.waitForFunction(() => Object.values(__tmw.project().cards).some(c => c.name === '共享改名卡' && c.maxHp === 30));
  await page.waitForFunction(id => { const r = document.querySelector('#card-library .card-row[data-card-id="' + id + '"] .card-row-name'); return r && r.textContent === '共享改名卡'; }, sharedCardId);
  const afterMetaEdit = await ev(id => { const A = __tmw, p = A.project(), c = p.cards[id]; return {
    modals: document.querySelectorAll('#modal-root .modal').length, library: !!document.getElementById('card-library'),
    card: { name: c.name, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, text: c.text, updatedChanged: c.updatedAt !== p.cards[id].createdAt, updatedAt: c.updatedAt },
    tokens: p.scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data), cardId: t.cardId }))),
    usage: A.Schema.cardUseCount(p, id), undo: A.History.undoStack.length, label: A.History.undoLabel(), toast: document.getElementById('toast-root').innerText }; }, sharedCardId);
  const syncedA = afterMetaEdit.tokens[0].filter(t => t.cardId === sharedCardId);
  const untouchedG = afterMetaEdit.tokens.flatMap(s => s.filter(t => t.cardId === goblinCardId));
  const untouchedGBefore = beforeMetaEdit.tokens.flatMap(s => s.filter(t => t.cardId === goblinCardId));
  check(afterMetaEdit.modals === 1 && afterMetaEdit.library && afterMetaEdit.card.name === '共享改名卡' && afterMetaEdit.card.maxHp === 30 && afterMetaEdit.card.maxMp === 6 && afterMetaEdit.card.maxSp === 4
    && afterMetaEdit.card.text === metaEditedText && afterMetaEdit.usage === 3 && afterMetaEdit.undo === beforeMetaEdit.undo + 1 && afterMetaEdit.label === '编辑角色卡'
    && afterMetaEdit.toast.includes('已更新共享角色卡并同步 3 枚棋子（可撤销）'),
    '修改共享卡的名字与识别数值：卡库条目更新（一次“编辑角色卡”历史），角色卡库原地刷新并提示同步了 3 枚棋子');
  check(syncedA.length === 3 && syncedA.every(t => t.name === '共享改名卡' && t.abbr === '共' && t.data.hpCurrent === 30 && t.data.hpMax === 30 && t.data.mpCurrent === 6 && t.data.mpMax === 6
    && t.data.spCurrent === 4 && t.data.spMax === 4 && t.data.deathThreshold === null),
    '三枚引用者（含跨副本、单独绑定同文的棋子）都同步为新卡名、缩写、HP 30/30、MP 6/6、SP 4/4，死阈清空');
  check(untouchedG.length === 2 && JSON.stringify(untouchedG) === JSON.stringify(untouchedGBefore),
    '其他角色卡（Goblin 小队的 2 枚棋子）完全不受编辑共享卡 A 的影响');
  await page.screenshot({ path: path.join(SHOTS, '18-card-library.png') });

  // 关闭角色卡库后撤销 / 重做共享卡编辑
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('card-library'));
  await frames();
  await page.click('#btn-undo');
  await frames();
  const afterUndoMeta = await ev(id => { const A = __tmw, p = A.project(), c = p.cards[id]; return {
    card: { name: c.name, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, text: c.text, updatedAt: c.updatedAt },
    tokens: p.scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data), cardId: t.cardId }))) }; }, sharedCardId);
  check(afterUndoMeta.card.name === '共享测试卡' && afterUndoMeta.card.maxHp === 20 && afterUndoMeta.card.maxMp === 5 && afterUndoMeta.card.maxSp === 3 && afterUndoMeta.card.text === descEditedText
    && afterUndoMeta.card.updatedAt === beforeMetaEdit.card.updatedAt && JSON.stringify(afterUndoMeta.tokens) === JSON.stringify(beforeMetaEdit.tokens),
    '撤销一次“编辑角色卡”完整还原卡库条目（原文、识别结果、updatedAt）和全部 3 枚棋子的名字、缩写、数值、死阈；其他卡不变');
  await page.click('#btn-redo');
  await frames();
  const afterRedoMeta = await ev(id => { const A = __tmw, p = A.project(), c = p.cards[id]; return { card: { name: c.name, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, text: c.text }, tokens: p.scenes.map(s => s.tokens.map(t => ({ id: t.id, name: t.base.name, abbr: t.base.abbr, data: Object.assign({}, t.data), cardId: t.cardId }))) }; }, sharedCardId);
  check(afterRedoMeta.card.name === '共享改名卡' && afterRedoMeta.card.maxHp === 30 && afterRedoMeta.card.text === metaEditedText && JSON.stringify(afterRedoMeta.tokens) === JSON.stringify(afterMetaEdit.tokens),
    '重做“编辑角色卡”恢复共享卡的新名称 / 新数值 / 新原文，以及 3 枚引用者同步后的全部状态');

  // 刷新后共享卡库、引用和右栏共享提示仍保留
  await ev(() => __tmw.flushSave());
  await page.waitForTimeout(250);
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(200);
  const afterCardReload = await ev(id => { const A = __tmw, p = A.project(), c = p.cards[id]; let bound = 0, same = 0, legacy = 0; p.scenes.forEach(s => s.tokens.forEach(t => { if (t.cardId === id) { bound++; if (A.Schema.cardOfToken(p, t) === c) same++; } if ('card' in t) legacy++; })); return { version: p.version, cards: Object.keys(p.cards).length, name: c.name, maxHp: c.maxHp, text: c.text, bound, same, legacy }; }, sharedCardId);
  check(afterCardReload.version === 2 && afterCardReload.cards === 2 && afterCardReload.name === '共享改名卡' && afterCardReload.maxHp === 30 && afterCardReload.text === metaEditedText
    && afterCardReload.bound === 3 && afterCardReload.same === 3 && afterCardReload.legacy === 0 && (await page.locator('#left #btn-open-cards').innerText()) === '角色卡库（2）',
    '自动保存并刷新后仍为 v2：卡库只有 2 张共享卡，新卡文 / 数值和 3 个 cardId 引用完整保留、没有回退成内嵌副本');
  await page.locator('#bottom-body tr[data-id]').first().locator('td.idx').click();
  const sharedPanel = await page.locator('#right .section:has(.section-title > span:text-is("角色卡"))').innerText();
  check(sharedPanel.includes('共享改名卡') && sharedPanel.includes('共享角色卡') && sharedPanel.includes('3 枚棋子使用') && sharedPanel.includes('卡片生命值：30'),
    '刷新后选中引用者，右侧角色卡面板显示新卡名、识别值和“共享角色卡 · 3 枚棋子使用”提示');

  // 剪贴板持有共享引用：撤销掉原绑定后粘贴，仍能用剪贴板快照恢复卡条目，不产生悬空 cardId
  await btn('#left', '纯色指示物').click();
  st = await state();
  const clipCardTokenId = st.tokens[st.tokens.length - 1].id;
  const clipCardText = '剪贴板回退卡\nHP 12';
  await ev(({ id, text }) => { __tmw.actions.bindCard(id, text); }, { id: clipCardTokenId, text: clipCardText });
  const clipCardInfo = await ev(id => { const A = __tmw, p = A.project(), t = A.findToken(id), c = A.Schema.cardOfToken(p, t); return { cardId: t.cardId, count: Object.keys(p.cards).length, clipCards: A.Clipboard.copySelection() ? Object.keys(A.Clipboard.data.cards || {}) : [] }; }, clipCardTokenId);
  await page.click('#btn-undo');
  await frames();
  const afterClipUndo = await ev(({ tokId, cardId }) => { const A = __tmw, p = A.project(), t = A.findToken(tokId); return { cardId: t.cardId, exists: !!p.cards[cardId], count: Object.keys(p.cards).length }; }, { tokId: clipCardTokenId, cardId: clipCardInfo.cardId });
  check(afterClipUndo.cardId === null && !afterClipUndo.exists && afterClipUndo.count === 2 && clipCardInfo.clipCards.includes(clipCardInfo.cardId),
    '复制带共享卡的角色卡棋子时剪贴板快照附带被引用的卡条目；撤销绑定会移除未被引用的新卡库条目');
  await page.keyboard.press('Control+v');
  await frames();
  const afterClipPaste = await ev(({ sourceId, cardId }) => { const A = __tmw, p = A.project(), src = A.findToken(sourceId), pasted = A.scene().tokens[A.scene().tokens.length - 1], c = A.Schema.cardOfToken(p, pasted); return { sourceCardId: src.cardId, pastedCardId: pasted.cardId, pastedCard: pasted.id !== sourceId, text: c && c.text, count: Object.keys(p.cards).length, restoresSameId: pasted.cardId === cardId }; }, { sourceId: clipCardTokenId, cardId: clipCardInfo.cardId });
  check(afterClipPaste.sourceCardId === null && afterClipPaste.pastedCard && afterClipPaste.restoresSameId && afterClipPaste.text === clipCardText && afterClipPaste.count === 3,
    '撤销原绑定后再粘贴：剪贴板用快照恢复缺失的卡库条目，粘贴出的棋子 cardId 有效且指向原文（无悬空引用）');
  await page.click('#btn-undo');
  await frames();
  const afterClipPasteUndo = await ev(({ sourceId, cardId }) => { const A = __tmw, p = A.project(), pasted = A.scene().tokens.find(t => t.id !== sourceId && t.base.name === '剪贴板回退卡'); return { pastedGone: !pasted, cardGone: !p.cards[cardId], count: Object.keys(p.cards).length }; }, { sourceId: clipCardTokenId, cardId: clipCardInfo.cardId });
  check(afterClipPasteUndo.pastedGone && afterClipPasteUndo.cardGone && afterClipPasteUndo.count === 2, '撤销这次粘贴同时移除粘贴出的棋子和为它恢复的卡库条目，项目状态保持一致');

  // 旧 v1 工程（角色卡内嵌在 token.card）导入：按原文合并重复卡、保留字样数值与引用
  const legacyV1 = await ev(() => {
    const S = __tmw.Schema;
    const p = S.newProject('旧版重复角色卡迁移');
    p.version = 1; delete p.cards;
    const textA = '旧版长卡甲\nHP 45/60\nMP 10/20\nSP 5/8\n' + '这是很长的角色卡正文。'.repeat(80);
    const textB = '旧版短卡乙\nHP 12\n说明';
    const infoA = S.cardInfo(textA), infoB = S.cardInfo(textB);
    const mk = (name, rawText, info, boundAt) => {
      const t = S.newToken({ name: name, x: 128, y: 128 });
      delete t.cardId; delete t.cardBoundAt;
      t.card = { name: info.name, text: rawText, maxHp: info.maxHp, maxMp: info.maxMp, maxSp: info.maxSp, boundAt: boundAt };
      return t;
    };
    const boundAtA = '2026-12-18T08:00:00.000Z', boundAtB = '2026-12-18T09:00:00.000Z';
    const unbound = S.newToken({ name: '无卡棋子', x: 256, y: 128 }); delete unbound.cardId; delete unbound.cardBoundAt;
    p.scenes[0].tokens = [mk('旧版甲一', textA, infoA, boundAtA), mk('旧版甲二', textA, infoA, boundAtA), unbound, mk('旧版乙', textB, infoB, boundAtB)];
    const s2 = S.newScene('场景 2'); s2.tokens = [mk('旧版甲三', textA, infoA, boundAtA)]; p.scenes.push(s2);
    return { format: S.FORMAT, version: 1, exportedAt: '2026-12-18T10:00:00.000Z', project: S.serialize(p) };
  });
  const legacyPath = path.join(TMP, 'legacy-v1-cards.json');
  fs.writeFileSync(legacyPath, JSON.stringify(legacyV1));
  await page.setInputFiles('#file-project', legacyPath);
  await page.waitForFunction(() => __tmw.state.project.name === '旧版重复角色卡迁移', null, { timeout: 8000 });
  await page.waitForTimeout(150);
  const migratedV1 = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project();
    const errs = S.validate(p);
    const all = p.scenes.flatMap(s => s.tokens.map(t => ({ t, s })));
    const bound = all.filter(x => x.t.cardId);
    const byText = {}; bound.forEach(x => { const c = S.cardOfToken(p, x.t); (byText[c.text] = byText[c.text] || []).push(x.t); });
    const groups = Object.values(byText);
    const longText = Object.keys(byText).find(t => t.startsWith('旧版长卡甲'));
    const longCard = Object.values(p.cards).find(c => c.text === longText);
    return { version: p.version, cards: Object.keys(p.cards).length, bound: bound.length, legacyLeft: all.filter(x => 'card' in x.t).length,
      groupSizes: groups.map(g => g.length).sort().join(','), sameTextSameId: groups.every(g => g.every(t => t.cardId === g[0].cardId)),
      boundAtKept: bound.every(x => x.t.cardBoundAt === '2026-12-18T08:00:00.000Z' || x.t.cardBoundAt === '2026-12-18T09:00:00.000Z'),
      longMeta: [longCard.name, longCard.maxHp, longCard.maxMp, longCard.maxSp, longCard.text.length], errs: errs.length };
  });
  check(migratedV1.version === 2 && migratedV1.cards === 2 && migratedV1.bound === 4 && migratedV1.legacyLeft === 0 && migratedV1.groupSizes === '1,3' && migratedV1.sameTextSameId
    && migratedV1.boundAtKept && migratedV1.longMeta[0] === '旧版长卡甲' && migratedV1.longMeta[1] === 60 && migratedV1.longMeta[2] === 20 && migratedV1.longMeta[3] === 8
    && migratedV1.longMeta[4] === legacyV1.project.scenes[0].tokens[0].card.text.length && migratedV1.errs === 0,
    '导入旧 v1 工程自动迁移为 v2：4 次旧内嵌绑定按原文合并成 2 张卡库条目（长卡 3 枚共享、短卡 1 枚），所有 cardBoundAt、识别数值和长原文完整保留且通过校验');
  await ev(() => __tmw.flushSave());
  await page.waitForTimeout(250);
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(200);
  const migratedReload = await ev(() => { const A = __tmw, p = A.project(); return { name: p.name, version: p.version, cards: Object.keys(p.cards).length, legacyLeft: p.scenes.some(s => s.tokens.some(t => 'card' in t)), bound: p.scenes.reduce((n, s) => n + s.tokens.filter(t => !!A.Schema.cardOfToken(p, t) || t.cardId).length, 0) }; });
  check(migratedReload.name === '旧版重复角色卡迁移' && migratedReload.version === 2 && migratedReload.cards === 2 && migratedReload.legacyLeft === false && migratedReload.bound === 4
    && (await page.locator('#left #btn-open-cards').innerText()) === '角色卡库（2）',
    '迁移后的 v2 工程刷新仍保持 2 张共享卡与 4 个有效引用，不会重复迁移或回退为旧结构');

  // ---------------------------------------------------------------
  // 1.2.1：棋子边缘只描设置的边缘颜色，内外都不再衬黑边
  const outlinePrev = await ev(() => __tmw.state.project.id);
  await btn('#left', '新建工程').click();
  await page.waitForFunction(id => __tmw.state.project.id !== id, outlinePrev, { timeout: 8000 });
  await frames();
  const outlineProbe = await ev(() => {
    const A = __tmw, a = A.actions, s = A.scene();
    const t = a.addToken({ name: '', abbr: '', x: 320, y: 320, color: '#123456', shape: 'square' });
    a.updateToken(t.id, 'base', { borderColor: '#00ff00', shape: 'square', abbr: '' }, '设置边缘颜色');
    A.select(null);
    s.grid.visible = false; s.fog.enabled = false; s.view.labels = false; s.view.bars = false;
    const R = A.Render;
    R.cam.scale = 1; R.cam.tx = 0; R.cam.ty = 0;
    R.draw();
    const d = R.dpr, q = R.toScreen(t.base.x, t.base.y);
    const px = (dx, dy) => { const p = R.ctx.getImageData(Math.round(q.x * d) + dx, Math.round(q.y * d) + dy, 1, 1).data; return [p[0], p[1], p[2], p[3]]; };
    return { dpr: d, radius: A.tokenRadius(s, t) * R.cam.scale,
      bg: px(-40, 0), fill: px(-28, 0),
      border: [px(-33, 0), px(-32, 0), px(31, 0), px(32, 0)],
      inner: [px(-30, 0), px(-29, 0), px(28, 0), px(29, 0)],
      outer: [px(-36, 0), px(-35, 0), px(34, 0), px(35, 0), px(36, 0)] };
  });
  const pureGreen = (p) => p[0] === 0 && p[1] === 255 && p[2] === 0 && p[3] === 255;
  check(outlineProbe.bg.join(',') === '32,36,46,255' && outlineProbe.fill.join(',') === '18,52,86,255' && outlineProbe.border.every(pureGreen),
    '方形棋子仍按设置的边缘颜色描边：1×1 棋子在 100% 缩放下左右描边都是纯绿色');
  check(outlineProbe.outer.every(p => p.join(',') === outlineProbe.bg.join(',')), '边缘色外侧不再有半透明黑色衬边：紧贴描边的外侧像素与场景背景完全一致');
  check(outlineProbe.inner.every(p => p.join(',') === outlineProbe.fill.join(',')), '边缘色内侧也不再有黑色描边：描边内侧立即是棋子填充色，左右对称');

  check(errors.length === 0, '全程无控制台错误' + (errors.length ? '：' + errors.join(' | ') : ''));
  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
  browser = null;
})().catch(async e => {
  console.error('\n测试失败：' + e.message);
  if (browser) {
    try { await Promise.race([browser.close(), new Promise(r => setTimeout(r, 3000))]); } catch (err) {}
  }
  process.exit(1);
});
