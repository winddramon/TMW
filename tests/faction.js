// 1.2.5 专项验收：阵营（阵营表、棋子阵营与外观联动、阵营设置、命中 / 伤害的目标过滤器、迁移与持久化）。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
const ASSETS = path.resolve(__dirname, 'assets');
const TMP = path.resolve(__dirname, 'tmp');
fs.mkdirSync(TMP, { recursive: true });

let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const step = (msg) => console.log('\n' + msg);

let browser = null;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
  const clickMap = async (mx, my) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y); await frames(); };
  const tool = id => page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
  const clearToasts = () => ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const toastText = () => page.locator('#toast-root').innerText();
  const historyInfo = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  const newProject = async () => {
    const old = await ev(() => __tmw.state.project.id);
    await page.locator('#left button:text-is("新建工程")').click();
    await page.waitForFunction(id => __tmw.state.project.id !== id, old, { timeout: 8000 });
    await frames();
  };
  const rightField = label => page.locator('#right label.field:has(span.field-label:text-is("' + label + '"))').locator('input, textarea, select');
  const selectToken = async (id) => { await page.locator('#bottom-body tr[data-id="' + id + '"] td.idx').click(); await frames(); };
  const viewToggle = async (label, on) => {
    const cb = page.locator('#left label.check:has(span:text-is("' + label + '")) input');
    if ((await cb.isChecked()) !== on) await cb.click();
  };
  const tokenInfo = id => ev(id => {
    const t = __tmw.findToken(id);
    return t ? { faction: t.data.faction, shape: t.base.shape, edge: t.base.borderColor, color: t.base.color, assetId: t.base.assetId, name: t.base.name } : null;
  }, id);
  // 造棋子：col / row 是格坐标，faction 省略时用默认阵营；data 里只写下面列出的字段。
  const addTokens = defs => ev(defs => {
    const A = __tmw, s = A.scene(), g = s.grid;
    return defs.map(d => {
      const x = d.x !== undefined ? d.x : g.offsetX + (d.col + 0.5) * g.size;
      const y = d.y !== undefined ? d.y : g.offsetY + (d.row + 0.5) * g.size;
      const t = A.actions.addToken({ name: d.name, x: x, y: y, sizeCells: d.sizeCells || 1, color: d.color, faction: d.faction });
      const data = {};
      ['evasion', 'hpCurrent', 'hpMax', 'hitMark', 'damageMark', 'resFire'].forEach(k => { if (d[k] !== undefined) data[k] = d[k]; });
      if (Object.keys(data).length) A.actions.updateToken(t.id, 'data', data, '测试准备');
      return t.id;
    });
  }, defs);
  // 读画布像素：floor 模式落在描边正中的那一像素（边缘色检查用），round 模式用于普通取样。
  const pixelAt = (mx, my, mode) => ev(([mx, my, mode]) => {
    const s = __tmw.Render.toScreen(mx, my), d = __tmw.Render.dpr;
    const f = mode === 'floor' ? Math.floor : Math.round;
    const p = __tmw.Render.ctx.getImageData(f(s.x * d), f(s.y * d), 1, 1).data;
    return [p[0], p[1], p[2]];
  }, [mx, my, mode || 'round']);
  const marks = field => ev(field => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = t.data[field]; });
    return out;
  }, field);
  const dataWithout = fields => ev(fields => JSON.stringify(__tmw.scene().tokens.map(t => {
    const data = Object.assign({}, t.data);
    fields.forEach(f => { delete data[f]; });
    return { id: t.id, name: t.base.name, x: t.base.x, y: t.base.y, shape: t.base.shape, edge: t.base.borderColor, color: t.base.color, data: data };
  })), fields);
  const rightOptions = () => ev(() => Array.from(document.querySelectorAll('#token-faction option')).map(o => o.value + ':' + o.textContent).join('|'));
  // 打开阵营设置并等它把光标放进“新增阵营”输入框，再开始操作。
  const openFactionSettings = async () => {
    await page.click('#btn-open-factions');
    await page.locator('#faction-settings').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'faction-new-name', null, { timeout: 3000 });
  };
  const renameInModal = async (id, name) => {
    const input = page.locator('#faction-settings input[data-faction-name="' + id + '"]');
    await input.fill(name);
    await input.press('Enter');
    await page.waitForFunction(([id, name]) => __tmw.Schema.factionOf(__tmw.project(), id).name === name, [id, name], { timeout: 3000 });
  };
  const renameExpectError = async (id, name, text) => {
    const input = page.locator('#faction-settings input[data-faction-name="' + id + '"]');
    await input.fill(name);
    await input.press('Enter');
    await page.waitForFunction(text => document.getElementById('toast-root').innerText.includes(text), text, { timeout: 3000 });
  };

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await ev(() => {
    window.__rightField = label => Array.from(document.querySelectorAll('#right label.field')).find(l => {
      const s = l.querySelector('span.field-label');
      return s && s.textContent === label;
    });
  });

  // ---------------------------------------------------------------
  step('版本、阵营表与新棋子默认外观');
  const boot = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project();
    const fresh = S.newToken({});
    return {
      version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText, schemaVersion: S.VERSION, defaultId: S.DEFAULT_FACTION_ID, nameMax: S.FACTION_NAME_MAX,
      builtins: S.FACTION_BUILTINS.map(f => f.id + ':' + f.name + ':' + f.shape + ':' + f.borderColor),
      table: S.factionList(p).map(f => f.id + ':' + f.name + ':' + f.shape + ':' + f.borderColor + ':' + f.builtin),
      raw: Object.keys(p.factions).join('|'),
      fresh: { faction: fresh.data.faction, shape: fresh.base.shape, edge: fresh.base.borderColor, color: fresh.base.color },
      looks: ['fac_none', 'fac_ally', 'fac_enemy', 'fac_third', 'fac_custom'].map(id => { const t = S.newToken({ faction: id }); return id + ':' + t.base.shape + ':' + t.base.borderColor; }),
      explicit: (() => { const t = S.newToken({ faction: 'fac_ally', shape: 'square', borderColor: '#00ff00' }); return t.base.shape + ':' + t.base.borderColor; })(),
      fields: S.FIELDS.map(f => f.id).join('|')
    };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version) && boot.schemaVersion === 2, '应用版本号是三段式版本号，顶栏同步显示；阵营是向后兼容的新增数据，工程数据版本仍为 2');
  check(boot.defaultId === 'fac_none' && boot.nameMax === 20
    && boot.builtins.join('|') === 'fac_none:无:square:#7f8c8d|fac_ally:盟友:circle:#3498db|fac_enemy:敌人:cut:#e74c3c|fac_third:第三方:cut:#f1c40f',
    '内置四个阵营：无（方形灰边）、盟友（圆形蓝边）、敌人（切角方形红边）、第三方（切角方形黄边）');
  check(boot.table.join('|') === boot.builtins.map(x => x + ':true').join('|') && boot.raw === 'fac_none|fac_ally|fac_enemy|fac_third',
    '新工程的阵营表包含四个内置阵营，顺序固定，都标记为内置');
  check(boot.fresh.faction === 'fac_none' && boot.fresh.shape === 'square' && boot.fresh.edge === '#7f8c8d' && boot.fresh.color === '#e74c3c',
    '新棋子默认属于“无”阵营：方形、灰色边缘，填充颜色不变');
  check(boot.looks.join('|') === 'fac_none:square:#7f8c8d|fac_ally:circle:#3498db|fac_enemy:cut:#e74c3c|fac_third:cut:#f1c40f|fac_custom:square:#7f8c8d'
    && boot.explicit === 'square:#00ff00',
    '按阵营创建棋子得到对应的外形和边缘色；未知阵营与新增阵营用“无”的外观；显式传入的外形 / 边缘色优先');
  check(boot.fields === 'name|initiative|hpCurrent|hpMax|shieldCurrent|armorCurrent|mpCurrent|mpMax|spCurrent|spMax|evasion|resPhysical|resMagic|resFire|resCold|resLightning|resRadiant|resNecrotic|resAcid|resPoison|status',
    '阵营不登记进字段注册表：现有字段列表保持不变');

  check((await page.locator('#btn-open-factions').innerText()) === '阵营设置（4）', '左侧“阵营”区提供“阵营设置（4）”入口');
  await page.locator('#left button:text-is("纯色指示物")').click();
  await frames();
  const plain = await ev(() => { const t = __tmw.scene().tokens[0]; return { faction: t.data.faction, shape: t.base.shape, edge: t.base.borderColor, assetId: t.base.assetId }; });
  check(plain.faction === 'fac_none' && plain.shape === 'square' && plain.edge === '#7f8c8d' && plain.assetId === null,
    '点“纯色指示物”创建的棋子默认是“无”阵营：方形、灰边');
  const panel = await ev(() => ({
    options: Array.from(document.querySelectorAll('#token-faction option')).map(o => o.value + ':' + o.textContent).join('|'),
    value: document.getElementById('token-faction').value,
    hint: (Array.from(document.querySelectorAll('#right .muted.small-text')).map(x => x.textContent).find(x => x.indexOf('改阵营') === 0)) || '',
    tableInputs: document.querySelectorAll('#bottom-body input[data-field="faction"]').length,
    heads: Array.from(document.querySelectorAll('#bottom-body thead th')).map(th => th.textContent).join('|')
  }));
  check(panel.options === 'fac_none:无|fac_ally:盟友|fac_enemy:敌人|fac_third:第三方' && panel.value === 'fac_none' && panel.hint.includes('改阵营会重设外形和边缘颜色'),
    '右侧面板新增“阵营”下拉框，列出四个内置阵营，并说明改阵营会重设外形和边缘颜色');
  check(panel.tableInputs === 0 && panel.heads === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作',
    '阵营不显示在棋子数据表里，表头仍是 11 列');

  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.keys(__tmw.state.project.assets).length > 0, null, { timeout: 8000 });
  await page.click('#btn-open-assets');
  await page.locator('#asset-library .asset-row button:text-is("创建棋子")').first().click();
  await frames();
  const img = await ev(() => { const t = __tmw.scene().tokens[__tmw.scene().tokens.length - 1]; return { faction: t.data.faction, shape: t.base.shape, edge: t.base.borderColor, assetId: t.base.assetId }; });
  check(img.faction === 'fac_none' && img.shape === 'square' && img.edge === '#7f8c8d' && !!img.assetId,
    '素材库“创建棋子”得到的图片棋子同样默认“无”阵营：方形、灰边，图片保留');
  await page.locator('#modal-root .asset-library-modal .modal-foot button:text-is("关闭")').click();
  await frames();

  // ---------------------------------------------------------------
  step('右侧面板切换阵营：外观联动、填充不变、一次撤销');
  await newProject();
  const [tid] = await addTokens([{ name: '甲', col: 2, row: 2, color: '#123456' }]);
  await selectToken(tid);
  await viewToggle('网格', false);
  await page.click('#btn-reset-zoom');
  await ev(() => __tmw.Render.centerOn(160, 160));
  await frames();
  const pos = await ev(id => { const t = __tmw.findToken(id); return { x: t.base.x, y: t.base.y }; }, tid);
  const FILL = '18,52,86';
  const edgePx = () => pixelAt(pos.x - 32, pos.y, 'floor');
  const cornerPx = d => pixelAt(pos.x - d, pos.y - d);
  const noneInfo = await tokenInfo(tid);
  check(noneInfo.faction === 'fac_none' && noneInfo.shape === 'square' && noneInfo.edge === '#7f8c8d'
    && (await cornerPx(27)).join(',') === FILL && (await edgePx()).join(',') === '127,140,141',
    '“无”阵营的棋子：方形（四角有填充），左边缘是灰色 #7f8c8d');

  const hist0 = await historyInfo();
  await rightField('阵营').selectOption('fac_ally');
  await frames();
  const ally = await tokenInfo(tid);
  const allyUi = await ev(() => ({ shape: __rightField('外形').querySelector('select').value, edge: __rightField('边缘颜色').querySelector('input').value,
    fill: __rightField('填充颜色').querySelector('input').value, select: document.getElementById('token-faction').value }));
  const hist1 = await historyInfo();
  check(ally.faction === 'fac_ally' && ally.shape === 'circle' && ally.edge === '#3498db' && ally.color === '#123456',
    '改成“盟友”：阵营、圆形、蓝色边缘一起写入，填充颜色不变');
  check(allyUi.shape === 'circle' && allyUi.edge === '#3498db' && allyUi.fill === '#123456' && allyUi.select === 'fac_ally',
    '右侧面板的外形、边缘颜色控件同步显示新值');
  check(hist1.undo === hist0.undo + 1 && hist1.label === '修改棋子阵营', '一次改阵营只记一条“修改棋子阵营”历史');
  check((await cornerPx(27)).join(',') !== FILL && (await edgePx()).join(',') === '52,152,219',
    '画布上变成圆形（四角没有填充），左边缘是蓝色 #3498db');

  await page.click('#btn-undo');
  await frames();
  const undone = await tokenInfo(tid);
  check(undone.faction === 'fac_none' && undone.shape === 'square' && undone.edge === '#7f8c8d' && undone.color === '#123456'
    && (await cornerPx(27)).join(',') === FILL && (await edgePx()).join(',') === '127,140,141',
    '一次撤销同时还原阵营、方形和灰色边缘，画布同步');
  await page.click('#btn-redo');
  await frames();
  const redone = await tokenInfo(tid);
  check(redone.faction === 'fac_ally' && redone.shape === 'circle' && redone.edge === '#3498db', '重做再次应用“盟友”的外观');

  const histSame = await historyInfo();
  await rightField('阵营').selectOption('fac_ally');
  await frames();
  check((await historyInfo()).undo === histSame.undo && (await tokenInfo(tid)).faction === 'fac_ally', '选择当前已有的阵营不产生新历史');

  await rightField('阵营').selectOption('fac_enemy');
  await frames();
  const enemy = await tokenInfo(tid);
  check(enemy.shape === 'cut' && enemy.edge === '#e74c3c' && enemy.color === '#123456'
    && (await cornerPx(30)).join(',') !== FILL && (await edgePx()).join(',') === '231,76,60',
    '改成“敌人”：切角方形（四角切掉）、红色边缘，填充不变');
  await rightField('阵营').selectOption('fac_third');
  await frames();
  const third = await tokenInfo(tid);
  check(third.shape === 'cut' && third.edge === '#f1c40f' && (await edgePx()).join(',') === '241,196,15',
    '改成“第三方”：切角方形、黄色边缘');

  await rightField('外形').selectOption('square');
  await rightField('边缘颜色').fill('#00ff00');
  await frames();
  const manual = await tokenInfo(tid);
  await rightField('阵营').selectOption('fac_ally');
  await frames();
  const again = await tokenInfo(tid);
  check(manual.shape === 'square' && manual.edge === '#00ff00' && manual.faction === 'fac_third'
    && again.faction === 'fac_ally' && again.shape === 'circle' && again.edge === '#3498db',
    '手动改过外形和边缘色后，再改阵营会按新阵营重新覆盖');

  await page.setInputFiles('#file-token', path.join(ASSETS, 'token.png'));
  await page.waitForFunction(() => Object.keys(__tmw.state.project.assets).length > 0, null, { timeout: 8000 });
  const imgId = await ev(() => { const A = __tmw, a = Object.values(A.project().assets).find(x => x.kind === 'token'); return A.actions.addImageToken(a.id).id; });
  await selectToken(imgId);
  await rightField('阵营').selectOption('fac_enemy');
  await frames();
  const imgTok = await tokenInfo(imgId);
  check(imgTok.faction === 'fac_enemy' && imgTok.shape === 'cut' && imgTok.edge === '#e74c3c' && !!imgTok.assetId,
    '图片棋子改阵营：外形和边缘色跟着变，图片填充保留');

  const bad = await ev(id => {
    const A = __tmw, before = A.History.undoStack.length, t = A.findToken(id);
    const r = A.actions.setTokenFaction(id, 'fac_nope');
    return { ok: r.ok, reason: r.reason, undo: A.History.undoStack.length - before, info: t.data.faction + ':' + t.base.shape + ':' + t.base.borderColor };
  }, tid);
  check(bad.ok === false && bad.reason === 'invalid-faction' && bad.undo === 0 && bad.info === 'fac_ally:circle:#3498db',
    '阵营 id 不存在时拒绝修改，不写数据、不记历史');

  // ---------------------------------------------------------------
  step('阵营设置：改名、新增、校验、撤销与持久化');
  await newProject();
  const [mid] = await addTokens([{ name: '乙', col: 3, row: 3, color: '#2ecc71', faction: 'fac_ally' }]);
  await selectToken(mid);
  const beforeRename = await tokenInfo(mid);
  await openFactionSettings();
  const modal0 = await ev(() => ({
    title: document.querySelector('#modal-root .modal-head > span').textContent,
    rows: Array.from(document.querySelectorAll('#faction-settings .faction-row')).map(r => r.getAttribute('data-faction-id') + ':' + r.querySelector('input').value + ':' + r.querySelector('.faction-meta').textContent),
    swatches: Array.from(document.querySelectorAll('#faction-settings .faction-swatch')).map(s => s.getAttribute('data-shape') + ':' + s.style.borderColor),
    count: document.querySelector('#faction-settings .faction-count').textContent,
    note: document.querySelector('#faction-settings .faction-note').textContent
  }));
  check(modal0.title === '阵营设置' && modal0.count === '共 4 个阵营'
    && modal0.rows.join('|') === 'fac_none:无:内置 · 方形 · 未被使用|fac_ally:盟友:内置 · 圆形 · 使用 1 枚棋子|fac_enemy:敌人:内置 · 切角方形 · 未被使用|fac_third:第三方:内置 · 切角方形 · 未被使用',
    '阵营设置弹窗按固定顺序列出四个内置阵营，显示外形和使用数量');
  check(modal0.swatches.join('|') === 'square:rgb(127, 140, 141)|circle:rgb(52, 152, 219)|cut:rgb(231, 76, 60)|cut:rgb(241, 196, 15)'
    && modal0.note.includes('内置阵营不能删除'),
    '每个阵营带外观示意（外形 + 边缘色），并说明内置阵营不能删除');

  const histM0 = await historyInfo();
  await renameInModal('fac_ally', '我方');
  const renamed = await ev(() => ({
    name: __tmw.Schema.factionOf(__tmw.project(), 'fac_ally').name,
    row: document.querySelector('#faction-settings input[data-faction-name="fac_ally"]').value,
    right: Array.from(document.querySelectorAll('#token-faction option')).map(o => o.value + ':' + o.textContent).join('|'),
    open: __tmw.UI.factionSettingsOpen()
  }));
  const afterRename = await tokenInfo(mid);
  const histM1 = await historyInfo();
  check(renamed.name === '我方' && renamed.row === '我方' && renamed.open && renamed.right === 'fac_none:无|fac_ally:我方|fac_enemy:敌人|fac_third:第三方',
    '改名为“我方”后，弹窗保持打开，右侧下拉同步显示新名称');
  check(histM1.undo === histM0.undo + 1 && histM1.label === '重命名阵营'
    && afterRename.faction === 'fac_ally' && afterRename.shape === beforeRename.shape && afterRename.edge === beforeRename.edge,
    '改名记一条“重命名阵营”历史，不改动任何棋子的阵营、外形和边缘色');

  await clearToasts();
  await renameExpectError('fac_enemy', '我方', '已经有同名的阵营');
  const dup = await ev(() => ({ value: document.querySelector('#faction-settings input[data-faction-name="fac_enemy"]').value, name: __tmw.Schema.factionOf(__tmw.project(), 'fac_enemy').name }));
  check(dup.value === '敌人' && dup.name === '敌人' && (await toastText()).includes('已经有同名的阵营'),
    '改成已有的名称被拒绝，输入框恢复原名并提示');
  await clearToasts();
  await renameExpectError('fac_enemy', '   ', '阵营名称不能为空');
  const empty = await ev(() => document.querySelector('#faction-settings input[data-faction-name="fac_enemy"]').value);
  check(empty === '敌人' && (await toastText()).includes('阵营名称不能为空'), '空名称被拒绝，输入框恢复原名并提示');
  const invalid = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project(), before = A.History.undoStack.length;
    const r1 = A.actions.addFaction(''), r2 = A.actions.addFaction('我方'), r3 = A.actions.addFaction('一'.repeat(21));
    const trim = S.checkFactionName(p, '  空格  ', null);
    return { r1: r1.reason, r2: r2.reason, r3: r3.reason, trim: [trim.ok, trim.name], count: S.factionList(p).length, undo: A.History.undoStack.length - before };
  });
  check(invalid.r1 === 'empty' && invalid.r2 === 'duplicate' && invalid.r3 === 'too-long' && invalid.trim[0] === true && invalid.trim[1] === '空格'
    && invalid.count === 4 && invalid.undo === 0,
    '新增阵营的名称校验：空、重名、超过 20 字都被拒绝且不记历史；首尾空白会被去掉');

  const histBlocked = await historyInfo();
  await page.locator('#modal-root .modal-head').click();
  await page.keyboard.press('Control+z');
  await frames();
  check((await historyInfo()).undo === histBlocked.undo, '弹窗打开时全局撤销被拦截（与素材库、角色卡库一致）');

  await page.locator('#faction-new-name').fill('佣兵');
  await page.click('#btn-add-faction');
  await frames();
  const added = await ev(() => {
    const A = __tmw, list = A.Schema.factionList(A.project()), f = list[list.length - 1];
    return { id: f.id, name: f.name, shape: f.shape, edge: f.borderColor, builtin: f.builtin, count: list.length,
      left: document.getElementById('btn-open-factions').textContent, input: document.getElementById('faction-new-name').value,
      right: Array.from(document.querySelectorAll('#token-faction option')).map(o => o.value + ':' + o.textContent).join('|'),
      rows: document.querySelectorAll('#faction-settings .faction-row').length };
  });
  check(added.name === '佣兵' && added.shape === 'square' && added.edge === '#7f8c8d' && added.builtin === false && added.count === 5 && added.rows === 5
    && added.left === '阵营设置（5）' && added.input === '' && added.right.endsWith(added.id + ':佣兵'),
    '新增阵营“佣兵”：外观与“无”相同（方形、灰边），排在最后，入口数量、弹窗和右侧下拉同步');
  await page.keyboard.press('Escape');
  await frames();
  check(await ev(() => document.querySelectorAll('#modal-root .modal-backdrop').length) === 0, 'Esc 关闭阵营设置');

  await selectToken(mid);
  await rightField('阵营').selectOption(added.id);
  await frames();
  const merc = await tokenInfo(mid);
  check(merc.faction === added.id && merc.shape === 'square' && merc.edge === '#7f8c8d' && merc.color === '#2ecc71',
    '把棋子改成新增阵营：方形、灰边，填充不变');
  const freshFaction = await ev(() => __tmw.actions.addPlainToken().data.faction);
  check(freshFaction === 'fac_none', '新增阵营后，新棋子仍然默认属于“无”');

  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  const persisted = await ev(id => {
    const A = __tmw, p = A.project(), t = A.findToken(id);
    return { names: A.Schema.factionList(p).map(f => f.id + ':' + f.name).join('|'), token: t ? t.data.faction : null, left: document.getElementById('btn-open-factions').textContent };
  }, mid);
  check(persisted.names === 'fac_none:无|fac_ally:我方|fac_enemy:敌人|fac_third:第三方|' + added.id + ':佣兵' && persisted.token === added.id && persisted.left === '阵营设置（5）',
    '刷新后改名的阵营、新增的阵营和棋子的阵营都保留');

  await selectToken(mid);
  await openFactionSettings();
  await renameInModal('fac_enemy', '敌军');
  await page.keyboard.press('Escape');
  await frames();
  const h1 = await historyInfo();
  await page.click('#btn-undo');
  await frames();
  const u1 = await ev(() => ({ name: __tmw.Schema.factionOf(__tmw.project(), 'fac_enemy').name, right: Array.from(document.querySelectorAll('#token-faction option')).map(o => o.textContent).join('|') }));
  await page.click('#btn-redo');
  await frames();
  const r1 = await ev(() => __tmw.Schema.factionOf(__tmw.project(), 'fac_enemy').name);
  check(h1.label === '重命名阵营' && u1.name === '敌人' && u1.right === '无|我方|敌人|第三方|佣兵' && r1 === '敌军',
    '改名可以撤销 / 重做，右侧下拉里的名称同步');

  const defaultById = await ev(() => {
    const A = __tmw, before = A.History.undoStack.length;
    A.actions.renameFaction('fac_none', '默认');
    const t = A.actions.addPlainToken();
    const out = { faction: t.data.faction, label: Array.from(document.querySelectorAll('#token-faction option')).find(o => o.value === 'fac_none').textContent, undo: A.History.undoStack.length - before };
    return out;
  });
  check(defaultById.faction === 'fac_none' && defaultById.label === '默认', '给默认阵营“无”改名后，新棋子仍归入它（按 id 记住，不依赖名称）');
  await page.click('#btn-undo');
  await page.click('#btn-undo');
  await frames();
  check(await ev(() => __tmw.Schema.factionOf(__tmw.project(), 'fac_none').name) === '无', '撤销后默认阵营的名称恢复为“无”');

  await selectToken(mid);
  const dangling = await ev(id => {
    const A = __tmw, S = A.Schema, p = A.project(), t = A.findToken(id);
    const saved = t.data.faction, entry = Object.assign({}, p.factions[saved]);
    delete p.factions[saved];
    A.refresh();
    const out = { effective: S.tokenFactionId(p, t), select: document.getElementById('token-faction').value, options: document.querySelectorAll('#token-faction option').length };
    p.factions[saved] = entry;
    A.refresh();
    return out;
  }, mid);
  check(dangling.effective === 'fac_none' && dangling.select === 'fac_none' && dangling.options === 4,
    '棋子指向已不存在的阵营时按“无”处理（阵营表被外部改动的兜底）');

  // 旧工程：没有阵营表、棋子没有阵营字段
  const legacy = await ev(() => {
    const S = __tmw.Schema, p = S.newProject('旧版无阵营工程');
    delete p.factions;
    const t1 = S.newToken({ name: '旧甲', x: 128, y: 128 }); delete t1.data.faction; t1.base.shape = 'cut'; t1.base.borderColor = '#00ff00';
    const t2 = S.newToken({ name: '旧乙', x: 256, y: 128 }); t2.data.faction = 'fac_missing';
    p.scenes[0].tokens = [t1, t2];
    return { format: S.FORMAT, version: 2, exportedAt: '2026-12-24T00:00:00.000Z', project: S.serialize(p) };
  });
  const legacyPath = path.join(TMP, 'faction-legacy.json');
  fs.writeFileSync(legacyPath, JSON.stringify(legacy));
  await page.setInputFiles('#file-project', legacyPath);
  await page.waitForFunction(() => __tmw.state.project.name === '旧版无阵营工程', null, { timeout: 8000 });
  await frames();
  const migrated = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project();
    return { errs: S.validate(p).length, factions: S.factionList(p).map(f => f.id + ':' + f.name).join('|'),
      tokens: p.scenes[0].tokens.map(t => t.data.faction + ':' + t.base.shape + ':' + t.base.borderColor).join('|') };
  });
  check(migrated.errs === 0 && migrated.factions === 'fac_none:无|fac_ally:盟友|fac_enemy:敌人|fac_third:第三方',
    '没有阵营表的旧工程可以正常导入，并补上四个内置阵营');
  check(migrated.tokens === 'fac_none:cut:#00ff00|fac_none:square:#7f8c8d',
    '旧棋子只补上“无”阵营，外形和边缘色保持原样；指向不存在阵营的引用回退为“无”');

  // ---------------------------------------------------------------
  step('命中工具的阵营目标过滤器');
  await newProject();
  const g = await ev(() => Object.assign({}, __tmw.scene().grid));
  await addTokens([
    { name: '友', col: 3, row: 3, faction: 'fac_ally', evasion: 10 },
    { name: '敌', col: 4, row: 3, faction: 'fac_enemy', evasion: 10 },
    { name: '无', col: 5, row: 3, faction: 'fac_none', evasion: 10 },
    { name: '三', col: 6, row: 3, faction: 'fac_third', evasion: 20 },
    { name: '空', col: 5, row: 4, faction: 'fac_none' }   // 没有回避值：用来确认被过滤的棋子不会进“回避为空”名单
  ]);
  const center = { mx: g.offsetX + 4.5 * g.size, my: g.offsetY + 3.5 * g.size };
  const setHitMarks = value => ev(value => { __tmw.scene().tokens.forEach(t => { t.data.hitMark = value; }); }, value);
  const hitMarks = () => marks('hitMark');
  const prepareHit = async (value, range, faction, invert) => {
    if ((await ev(() => __tmw.Tools.currentId)) !== 'hit') await tool('hit');
    await page.locator('#hit-value').fill(String(value));
    await page.locator('#hit-range').selectOption(String(range));
    await page.locator('#hit-faction').selectOption(faction || '');
    await page.locator('#hit-faction-invert').setChecked(!!invert);
    await frames();
  };
  await tool('hit');
  const optDefault = await ev(() => ({ f: __tmw.state.ui.hitFaction, inv: __tmw.state.ui.hitFactionInvert, sel: document.getElementById('hit-faction').value, chk: document.getElementById('hit-faction-invert').checked }));
  check(optDefault.f === 'fac_enemy' && optDefault.inv === false && optDefault.sel === 'fac_enemy' && optDefault.chk === false, '进入命中工具时，过滤器默认是“敌人”、不反转');

  // 1.5.1：默认“敌人”直接生效——不碰阵营下拉框，只填命中值点击。
  await setHitMarks('miss');
  await page.locator('#hit-value').fill('15');
  await page.locator('#hit-range').selectOption('5');
  await frames();
  await clearToasts();
  await clickMap(center.mx, center.my);
  let mk = await hitMarks();
  let toast = await toastText();
  check(mk['敌'] === 'hit' && mk['友'] === 'miss' && mk['无'] === 'miss' && mk['三'] === 'miss' && mk['空'] === 'miss'
    && toast.includes('HIT! 1 枚，MISS 0 枚') && toast.includes('已按阵营过滤 4 枚'),
    '默认“敌人”直接生效：只填命中值就点击，范围内只有“敌人”被重新判定，其余棋子保留原标记');
  await page.click('#btn-undo');   // 撤销这次默认判定并清空标记，再验证“不过滤”
  await frames();
  await setHitMarks(null);

  await prepareHit(15, 5, '', false);
  await clearToasts();
  const hitDataBefore = await dataWithout(['hitMark']);
  await clickMap(center.mx, center.my);
  mk = await hitMarks();
  toast = await toastText();
  check(mk['友'] === 'hit' && mk['敌'] === 'hit' && mk['无'] === 'hit' && mk['三'] === 'miss' && mk['空'] === null,
    '不过滤：范围内四个有回避值的棋子全部判定（15 ≥ 10 命中，20 未命中），没有回避值的不标');
  check(toast.includes('HIT! 3 枚，MISS 1 枚') && toast.includes('空 的回避值为空') && !toast.includes('已按阵营过滤'),
    '提示汇总命中 / 未命中与缺回避的棋子，不提过滤');

  await setHitMarks('miss');
  await prepareHit(15, 5, 'fac_enemy', false);
  await clearToasts();
  const histB = await historyInfo();
  await clickMap(center.mx, center.my);
  mk = await hitMarks();
  toast = await toastText();
  check(mk['敌'] === 'hit' && mk['友'] === 'miss' && mk['无'] === 'miss' && mk['三'] === 'miss' && mk['空'] === 'miss',
    '只对“敌人”生效：只有敌被重新判定，其余棋子保留原标记');
  check(toast.includes('HIT! 1 枚，MISS 0 枚') && toast.includes('已按阵营过滤 4 枚') && !toast.includes('回避值为空')
    && (await historyInfo()).undo === histB.undo + 1,
    '提示说明过滤了 4 枚；被过滤的无回避棋子不再列入“回避为空”名单；只记一条历史');
  check(await dataWithout(['hitMark']) === hitDataBefore, '判定只写 hitMark：阵营、外形、边缘色和其他数值都没变');

  await prepareHit(15, 5, 'fac_enemy', true);
  await clearToasts();
  await clickMap(center.mx, center.my);
  mk = await hitMarks();
  toast = await toastText();
  check(mk['敌'] === 'hit' && mk['友'] === 'hit' && mk['无'] === 'hit' && mk['三'] === 'miss' && mk['空'] === 'miss',
    '勾选“反转”后避开“敌人”：友、无、三重新判定，敌和空保留上一轮的标记');
  check(toast.includes('HIT! 2 枚，MISS 1 枚') && toast.includes('已按阵营过滤 1 枚') && toast.includes('空 的回避值为空'),
    '反转时提示过滤 1 枚，并列出缺回避的棋子');

  await setHitMarks('miss');
  await prepareHit(15, 5, 'fac_none', false);
  await clickMap(center.mx, center.my);
  mk = await hitMarks();
  check(mk['无'] === 'hit' && mk['友'] === 'miss' && mk['敌'] === 'miss' && mk['三'] === 'miss' && mk['空'] === 'miss',
    '“无”也是普通阵营：只对“无”生效时只判定无，其他棋子保留原标记');

  await setHitMarks('miss');
  await prepareHit(15, 1, 'fac_ally', false);
  await clearToasts();
  const histC = await historyInfo();
  await clickMap(center.mx, center.my);
  mk = await hitMarks();
  toast = await toastText();
  check(Object.values(mk).every(v => v === 'miss') && toast.includes('命中范围内没有可判定的棋子') && toast.includes('已按阵营过滤 1 枚')
    && (await historyInfo()).undo === histC.undo,
    '范围内只有被过滤的棋子：不判定、不改标记、不记历史，只提示');

  await page.click('#btn-undo');
  await frames();
  mk = await hitMarks();
  check(Object.values(mk).every(v => v === 'miss') && (await historyInfo()).label === '命中判定',
    '撤销上一轮判定：只有当时被判定的棋子恢复原标记');

  const api = await ev(() => {
    const A = __tmw, sq = A.Tools.hitSquare(A.scene(), 5, 288, 224);
    const all = A.actions.judgeHit(15, sq), only = A.actions.judgeHit(15, sq, { factionId: 'fac_ally', invert: false });
    const avoid = A.actions.judgeHit(15, sq, { factionId: 'fac_ally', invert: true }), bad = A.actions.judgeHit(15, sq, { factionId: 'nope' });
    const badVal = A.actions.judgeHit(1.5, sq, { factionId: 'fac_ally' });
    return { all: [all.ok, all.total, all.filtered], only: [only.ok, only.total, only.filtered], avoid: [avoid.ok, avoid.total, avoid.filtered],
      bad: [bad.ok, bad.reason], badVal: [badVal.ok, badVal.reason] };
  });
  check(api.all.join() === 'true,5,0' && api.only.join() === 'true,1,4' && api.avoid.join() === 'true,4,1'
    && api.bad.join() === 'false,invalid-faction' && api.badVal.join() === 'false,invalid-hit',
    '动作层：省略过滤器时不过滤（兼容旧调用）；只对 / 避开某阵营返回正确的目标数和过滤数；失效阵营与非法命中值各有明确原因');

  const temp = await ev(() => __tmw.actions.addFaction('临时').faction.id);
  const refreshed = await ev(() => Array.from(document.querySelectorAll('#hit-faction option')).map(o => o.value + ':' + o.textContent).join('|'));
  check(refreshed.endsWith(temp + ':临时'), '工具开着时新增阵营：命中工具的下拉框原地刷新，不需要重进工具');
  await prepareHit(15, 5, temp, false);
  await page.locator('#topbar .brand').click();
  await page.keyboard.press('Control+z');
  await frames();
  const stale = await ev(() => ({ ui: __tmw.state.ui.hitFaction, value: document.getElementById('hit-faction').value,
    options: Array.from(document.querySelectorAll('#hit-faction option')).map(o => o.value + ':' + o.textContent).join('|') }));
  check(stale.ui === temp && stale.value === temp && stale.options.endsWith(temp + ':（已失效的阵营）'),
    '工具开着时撤销“新增阵营”：下拉框如实显示已失效的选项');
  await setHitMarks('miss');
  await clearToasts();
  const histD = await historyInfo();
  await clickMap(center.mx, center.my);
  check((await toastText()).includes('所选阵营已不存在') && (await hitMarks())['敌'] === 'miss' && (await historyInfo()).undo === histD.undo,
    '用已失效的阵营点击：明确提示，不判定、不改标记、不记历史');

  // ---------------------------------------------------------------
  step('伤害工具的阵营目标过滤器');
  await newProject();
  const g2 = await ev(() => Object.assign({}, __tmw.scene().grid));
  await addTokens([
    { name: '友', col: 3, row: 3, faction: 'fac_ally', hpCurrent: 20, hpMax: 20, damageMark: 7 },
    { name: '敌', col: 4, row: 3, faction: 'fac_enemy', hpCurrent: 20, hpMax: 20, damageMark: 7 },
    { name: '无', col: 5, row: 3, faction: 'fac_none', hpCurrent: 20, hpMax: 20 },
    { name: '三', col: 6, row: 3, faction: 'fac_third', hpCurrent: 20, hpMax: 20, resFire: 10 }
  ]);
  const center2 = { mx: g2.offsetX + 4.5 * g2.size, my: g2.offsetY + 3.5 * g2.size };
  const dmgMarks = () => marks('damageMark');
  // 1.3.0 起已有首条的棋子再次被判定时改为入队：队列项只存“原始值:类型:本次忽视抗性”，抗性到处理时才算。
  const dmgQueues = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = __tmw.Schema.damageQueueOf(t).map(e => e.value + ':' + e.types.join('+') + ':' + e.ignore); });
    return out;
  });
  const prepareDamage = async (value, type, range, faction, invert) => {
    if ((await ev(() => __tmw.Tools.currentId)) !== 'damage') await tool('damage');
    await page.locator('#damage-type').selectOption(type);
    await page.locator('#damage-value').fill(String(value));
    await page.locator('#damage-range').selectOption(String(range));
    await page.locator('#damage-faction').selectOption(faction || '');
    await page.locator('#damage-faction-invert').setChecked(!!invert);
    await frames();
  };
  // 1.5.1：伤害工具的目标阵营默认“敌人”、类型默认“物理（甲）”；不碰这两个下拉框，只填伤害值点击即可生效。
  await tool('damage');
  await frames();
  const dmgDefault = await ev(() => ({ f: __tmw.state.ui.damageFaction, inv: __tmw.state.ui.damageFactionInvert, t: __tmw.state.ui.damageType,
    sel: document.getElementById('damage-faction').value, chk: document.getElementById('damage-faction-invert').checked, type: document.getElementById('damage-type').value }));
  check(dmgDefault.f === 'fac_enemy' && dmgDefault.inv === false && dmgDefault.sel === 'fac_enemy' && dmgDefault.chk === false && dmgDefault.t === 'physical' && dmgDefault.type === 'physical',
    '进入伤害工具时，过滤器默认是“敌人”、不反转，类型默认是“物理（甲）”');
  await page.locator('#damage-value').fill('10');
  await page.locator('#damage-range').selectOption('5');
  await frames();
  await clearToasts();
  const dmgDataBefore = await dataWithout(['damageMark', 'damageQueue']);
  await clickMap(center2.mx, center2.my);
  let dm = await dmgMarks();
  let dq = await dmgQueues();
  toast = await toastText();
  check(dm['敌'] === 7 && dq['敌'].join('|') === '10:physical:0' && dm['友'] === 7 && dq['友'].length === 0 && dm['无'] === null && dm['三'] === null
    && toast.includes('入队 1 枚') && toast.includes('已按阵营过滤 3 枚'),
    '默认“敌人”直接生效：只填伤害值就点击，范围内唯一的“敌人”按物理入队一条（已有首条 -7），其余三个阵营被过滤且原标记不变');
  await page.click('#btn-undo');   // 撤销这次默认判定，恢复到没有队列项的状态再验证“只对盟友生效”
  await frames();
  await prepareDamage(10, 'fire', 5, 'fac_ally', false);
  await clearToasts();
  await clickMap(center2.mx, center2.my);
  dm = await dmgMarks();
  dq = await dmgQueues();
  toast = await toastText();
  check(dm['友'] === 7 && dq['友'].join('|') === '10:fire:0' && dm['敌'] === 7 && dq['敌'].length === 0 && dm['无'] === null && dm['三'] === null,
    '只对“盟友”生效：友已有首条 -7，10 点火焰改为入队（首条不变）；被过滤的敌、无、三既不写首条也不入队');
  check(toast.includes('入队 1 枚') && toast.includes('已按阵营过滤 3 枚'), '提示说明入队 1 枚、过滤 3 枚');

  await prepareDamage(10, 'fire', 5, 'fac_ally', true);
  await clearToasts();
  await clickMap(center2.mx, center2.my);
  dm = await dmgMarks();
  dq = await dmgQueues();
  toast = await toastText();
  check(dm['友'] === 7 && dq['友'].join('|') === '10:fire:0' && dm['敌'] === 7 && dq['敌'].join('|') === '10:fire:0' && dm['无'] === 10 && dq['无'].length === 0 && dm['三'] === 0 && dq['三'].length === 0,
    '勾选“反转”后避开“盟友”：无写首条 -10，三（火焰抗性 10）写 ZERO，敌已有首条改为入队；被过滤的友首条与队列都不变');
  check(toast.includes('新增首条 2 枚') && toast.includes('1 枚 ZERO') && toast.includes('入队 1 枚') && toast.includes('已按阵营过滤 1 枚'),
    '提示汇总新增首条 2 枚、其中 1 枚 ZERO、入队 1 枚，并说明过滤 1 枚');
  check(await dataWithout(['damageMark', 'damageQueue']) === dmgDataBefore, '判定只写 damageMark 与 damageQueue：阵营、外形、边缘色和其他数值都没变');

  await page.click('#btn-apply-damage');
  await frames();
  const hp = await ev(() => __tmw.scene().tokens.map(t => t.base.name + ':' + t.data.hpCurrent + ':' + t.data.damageMark + ':' + __tmw.Schema.damageQueueOf(t).length).join('|'));
  check(hp === '友:3:null:0|敌:3:null:0|无:10:null:0|三:20:null:0',
    '“处理伤害”照常处理场景里全部棋子的首条与队列（先扣首条再逐条结算队列），不受当前过滤器影响');

  // ---------------------------------------------------------------
  step('副本、剪贴板、复制场景与导入导出');
  await newProject();
  const [aId, bId] = await addTokens([{ name: '甲', col: 3, row: 3, faction: 'fac_enemy' }, { name: '乙', col: 5, row: 3, faction: 'fac_third' }]);
  const dupTok = await ev(id => {
    const A = __tmw, before = A.scene().tokens.length;
    A.actions.duplicateToken(id);
    const t = A.scene().tokens[before];
    return { count: A.scene().tokens.length - before, id: t.id, look: t.data.faction + ':' + t.base.shape + ':' + t.base.borderColor };
  }, aId);
  check(dupTok.count === 1 && dupTok.id !== aId && dupTok.look === 'fac_enemy:cut:#e74c3c', '“创建副本”保留阵营、外形和边缘色，副本有独立 id');
  await ev(id => __tmw.actions.setTokenFaction(id, 'fac_ally'), aId);
  const afterChange = await ev(id => { const t = __tmw.findToken(id); return t.data.faction + ':' + t.base.shape + ':' + t.base.borderColor; }, dupTok.id);
  check(afterChange === 'fac_enemy:cut:#e74c3c', '改原棋子的阵营不影响副本');
  const copies = await ev(ids => {
    const A = __tmw;
    A.setSelection(ids.map(id => ({ type: 'token', id: id })), { source: 'canvas' });
    const before = A.scene().tokens.length;
    A.actions.createCopies();
    return A.scene().tokens.slice(before).map(t => t.base.name + ':' + t.data.faction).join('|');
  }, [aId, bId]);
  check(copies === '甲 副本2:fac_ally|乙 副本1:fac_third', '整组“创建副本”各自保留阵营和分别递增的编号');
  const pasted = await ev(ids => {
    const A = __tmw;
    A.setSelection(ids.map(id => ({ type: 'token', id: id })), { source: 'canvas' });
    A.Clipboard.copySelection();
    const before = A.scene().tokens.length;
    A.Clipboard.paste();
    return A.scene().tokens.slice(before).map(t => t.base.name + ':' + t.data.faction + ':' + t.base.shape).join('|');
  }, [aId, bId]);
  check(pasted === '甲:fac_ally:circle|乙:fac_third:cut', '复制 / 粘贴保留阵营、外形和边缘色');
  const sceneCopy = await ev(() => {
    const A = __tmw, before = A.project().scenes.length;
    A.actions.duplicateScene(A.scene().id);
    return { added: A.project().scenes.length - before, tokens: A.scene().tokens.map(t => t.base.name + ':' + t.data.faction).join('|') };
  });
  check(sceneCopy.added === 1 && sceneCopy.tokens === '甲:fac_ally|乙:fac_third|甲 副本1:fac_enemy|甲 副本2:fac_ally|乙 副本1:fac_third|甲:fac_ally|乙:fac_third',
    '复制场景保留每枚棋子的阵营');

  const extra = await ev(() => {
    const A = __tmw;
    A.actions.addFaction('佣兵');
    A.actions.renameFaction('fac_third', '中立');
    return A.Schema.factionList(A.project()).map(f => f.id + ':' + f.name + ':' + f.builtin).join('|');
  });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#left button:text-is("导出工程")').click()]);
  const exportPath = path.join(TMP, 'faction-export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  check(exported.version === 2 && exported.project.factions && Object.keys(exported.project.factions).length === 5
    && exported.project.scenes[0].tokens.map(t => t.data.faction).join('|') === 'fac_ally|fac_third|fac_enemy|fac_ally|fac_third|fac_ally|fac_third',
    '导出文件包含阵营表（含新增和改名的阵营）以及每枚棋子的阵营');
  await page.setInputFiles('#file-project', exportPath);
  await page.waitForFunction(() => __tmw.state.project.name.indexOf('（导入）') > 0, null, { timeout: 8000 });
  await frames();
  const imported = await ev(() => {
    const A = __tmw;
    return { factions: A.Schema.factionList(A.project()).map(f => f.id + ':' + f.name + ':' + f.builtin).join('|'),
      tokens: A.scene().tokens.map(t => t.base.name + ':' + t.data.faction + ':' + t.base.shape + ':' + t.base.borderColor).join('|') };
  });
  check(imported.factions === extra && imported.tokens === '甲:fac_ally:circle:#3498db|乙:fac_third:cut:#f1c40f|甲 副本1:fac_enemy:cut:#e74c3c|甲 副本2:fac_ally:circle:#3498db|乙 副本1:fac_third:cut:#f1c40f|甲:fac_ally:circle:#3498db|乙:fac_third:cut:#f1c40f',
    '导入后阵营表和每枚棋子的阵营、外形、边缘色完整保留');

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
