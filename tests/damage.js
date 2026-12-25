// 1.2.0 专项验收：伤害判定工具、待处理伤害标记、处理 / 清除、九项抗性与角色卡读取。
const { chromium } = require('playwright');
const path = require('path');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  await page.addInitScript(() => {
    window.__markTexts = [];
    const proto = CanvasRenderingContext2D.prototype, orig = proto.fillText;
    proto.fillText = function (text, x, y, maxWidth) {
      if (text === 'HIT!' || text === 'MISS' || text === 'ZERO' || /^-\d+$/.test(text)) {
        window.__markTexts.push({ text: text, x: x, y: y, fill: this.fillStyle, font: this.font, baseline: this.textBaseline,
          canvas: this.canvas.id || 'offscreen' });
      }
      return orig.apply(this, arguments);
    };
  });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const mapToPage = (mx, my) => ev(([mx, my]) => {
    const r = document.getElementById('map-canvas').getBoundingClientRect(), s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const moveMap = async (mx, my) => { const p = await mapToPage(mx, my); await page.mouse.move(p.x, p.y); await frames(); };
  const clickMap = async (mx, my) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y); await frames(); };
  const tool = id => page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
  const valueInput = () => page.locator('#damage-value');
  const typeInput = () => page.locator('#damage-type');
  const type2Input = () => page.locator('#damage-type2');
  const rangeInput = () => page.locator('#damage-range');
  const ignoreInput = () => page.locator('#damage-ignore');
  const ignoreValueInput = () => page.locator('#damage-ignore-value');
  const clearToasts = () => ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const toastText = () => page.locator('#toast-root').innerText();
  const marks = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = t.data.damageMark; });
    return out;
  });
  const hitMarks = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = t.data.hitMark; });
    return out;
  });
  const withoutMarks = () => ev(() => JSON.stringify(__tmw.scene().tokens.map(t => {
    const data = Object.assign({}, t.data); delete data.hitMark; delete data.damageMark;
    return { id: t.id, name: t.base.name, visible: t.base.visible, locked: t.base.locked, x: t.base.x, y: t.base.y, sizeCells: t.base.sizeCells, data: data };
  })));
  const historyInfo = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  const newProject = async () => {
    const old = await ev(() => __tmw.state.project.id);
    await page.locator('#left button:text-is("新建工程")').click();
    await page.waitForFunction(id => __tmw.state.project.id !== id, old, { timeout: 8000 });
    await frames();
  };
  const RES_FIELDS = ['resPhysical', 'resMagic', 'resFire', 'resCold', 'resLightning', 'resRadiant', 'resNecrotic', 'resAcid', 'resPoison'];
  const addTokens = defs => ev(({ defs, RES_FIELDS }) => {
    const A = __tmw, s = A.scene(), g = s.grid;
    return defs.map(d => {
      const x = d.x !== undefined ? d.x : g.offsetX + (d.col + 0.5) * g.size;
      const y = d.y !== undefined ? d.y : g.offsetY + (d.row + 0.5) * g.size;
      const t = A.actions.addToken({ name: d.name, x: x, y: y, sizeCells: d.sizeCells || 1, color: d.color });
      const data = {}, base = {};
      ['evasion', 'hpCurrent', 'hpMax', 'mpCurrent', 'mpMax', 'spCurrent', 'spMax', 'status', 'deathThreshold', 'hitMark'].concat(RES_FIELDS).forEach(k => {
        if (d[k] !== undefined) data[k] = d[k];
      });
      if (Object.keys(data).length) A.actions.updateToken(t.id, 'data', data, '测试准备');
      ['locked', 'visible'].forEach(k => { if (d[k] !== undefined) base[k] = d[k]; });
      if (Object.keys(base).length) A.actions.updateToken(t.id, 'base', base, '测试准备');
      return t.id;
    });
  }, { defs, RES_FIELDS });
  const tableInput = (id, field) => page.locator('#bottom-body tr[data-id="' + id + '"] input[data-field="' + field + '"]');
  const rightInput = label => page.locator('#right label.field:has(span.field-label:text-is("' + label + '"))').locator('input, textarea, select');
  const prepareDamage = async (value, type1, type2, range, ignore, ignoreValue) => {
    if ((await ev(() => __tmw.Tools.currentId)) !== 'damage') await tool('damage');
    await typeInput().selectOption(type1 || '');
    await type2Input().selectOption(type2 || '');
    await valueInput().fill(value === null ? '' : String(value));
    await rangeInput().selectOption(String(range || 1));
    await ignoreInput().setChecked(!!ignore);
    await ignoreValueInput().fill(ignoreValue === undefined || ignoreValue === null ? '' : String(ignoreValue));
    await frames();
  };
  const colorCount = (id, hex, canvasOffscreen) => ev(({ id, hex, canvasOffscreen }) => {
    const A = __tmw, t = A.findToken(id), c = canvasOffscreen ? A._lastCaptureCanvas : A.Render.ctx.canvas;
    const ctx = c.getContext('2d'), target = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    let n = 0;
    if (canvasOffscreen) {
      const plan = A._lastCapturePlan, r = 40 * plan.scale;
      const sx = (t.base.x - plan.bounds.x) * plan.scale * plan.dpr, sy = (t.base.y - plan.bounds.y) * plan.scale * plan.dpr;
      const d = ctx.getImageData(Math.round(sx - r), Math.round(sy - r), Math.max(1, Math.round(r * 2)), Math.max(1, Math.round(r * 2))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] === target[0] && d[i + 1] === target[1] && d[i + 2] === target[2]) n++;
    } else {
      const q = A.Render.toScreen(t.base.x, t.base.y), rr = 40 * A.Render.cam.scale * A.Render.dpr;
      const d = ctx.getImageData(Math.round(q.x * A.Render.dpr - rr), Math.round(q.y * A.Render.dpr - rr), Math.max(1, Math.round(rr * 2)), Math.max(1, Math.round(rr * 2))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] === target[0] && d[i + 1] === target[1] && d[i + 2] === target[2]) n++;
    }
    return n;
  }, { id: id, hex: hex, canvasOffscreen: !!canvasOffscreen });

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });

  // ---------------------------------------------------------------
  step('工具顺序、抗性字段注册与默认折叠');
  const boot = await ev(() => {
    const A = __tmw, S = A.Schema;
    return {
      version: A.UI.appInfo().version,
      tools: Array.from(document.querySelectorAll('#tool-buttons .tool-btn')).map(b => ({ id: b.getAttribute('data-tool') || b.getAttribute('data-menu'), text: b.innerText.trim() })),
      damageDef: { label: A.Tools.defs.damage.label, cursor: A.Tools.defs.damage.cursor },
      types: S.RESISTANCE_TYPES.map(t => ({ id: t.id, label: t.label, short: t.short, field: t.field })),
      fields: S.FIELDS.map(f => ({ id: f.id, label: f.label, short: f.short || '', tableGroup: f.tableGroup || '', integer: f.integer === true, defaultValue: f.defaultValue })),
      fresh: Object.assign({}, S.newToken({}).data),
      ui: { resistOpen: A.state.ui.tableResistOpen, manaOpen: A.state.ui.tableManaOpen }
    };
  });
  check(boot.version === '1.2.6' && boot.tools.map(t => t.id).join('|') === 'select|pan|shape|terrain|fog|indicate|hit|damage'
    && boot.tools[7].text === '伤害' && boot.damageDef.label === '伤害' && boot.damageDef.cursor === 'crosshair',
    '“伤害”是排在“命中”之后的独立工具，提供伤害判定，光标为 crosshair：' + boot.tools.map(t => t.text).join('、'));
  const topbarStable = await ev(() => {
    const bar = document.getElementById('topbar'), status = document.getElementById('save-status'), original = status.textContent;
    return ['保存中…', '已保存 17:24:58', '已保存 17:24', '尚未保存', '保存失败'].map(function (text) {
      status.textContent = text;
      return { text: text, width: Math.round(status.getBoundingClientRect().width), height: Math.round(bar.getBoundingClientRect().height) };
    }).map(function (item, index, all) {
      if (index === all.length - 1) status.textContent = original;
      return item;
    });
  });
  check(topbarStable.every(x => x.width === topbarStable[0].width && x.height === topbarStable[0].height),
    '缩短按钮后顶栏在“保存中 / 已保存 / 尚未保存 / 保存失败”等状态文字下宽度和高度稳定，不会因保存状态切换而换行抖动');
  check(JSON.stringify(boot.types.map(t => t.label + '/' + t.short)) === JSON.stringify(['物理/甲', '法术/法', '火焰/火', '寒冷/冰', '雷电/雷', '光耀/光', '暗蚀/暗', '酸/酸', '毒/毒']),
    '九种抗性依次为物理甲、法术法、火焰火、寒冷冰、雷电雷、光耀光、暗蚀暗、酸、毒');
  const resFieldDefs = boot.fields.filter(f => f.tableGroup === 'resistance');
  check(boot.fields.map(f => f.id).join('|') === 'name|initiative|hpCurrent|hpMax|shieldCurrent|armorCurrent|mpCurrent|mpMax|spCurrent|spMax|evasion|resPhysical|resMagic|resFire|resCold|resLightning|resRadiant|resNecrotic|resAcid|resPoison|status',
    '护盾值、装甲值登记在最大生命值之后，九项本体抗性仍在回避之后、状态/备注之前，共用同一注册表');
  check(resFieldDefs.length === 9 && resFieldDefs.every(f => f.integer && f.defaultValue === 0) && resFieldDefs.map(f => f.short).join('') === '甲法火冰雷光暗酸毒',
    '九项抗性都是可填写负数的整数字段，空白 / 缺失默认为 0；默认只在数据表中折叠');
  check(boot.fresh.damageMark === null && boot.fresh.hitMark === null && RES_FIELDS.every(k => boot.fresh[k] === 0) && boot.ui.resistOpen === false && boot.ui.manaOpen === false,
    '新棋子的伤害 / 命中标记相互独立且默认为空；九项抗性默认为 0；抗性列与法力 / 精神列默认都折叠');

  await tool('damage');
  const options = await ev(() => {
    const ui = __tmw.state.ui, box = document.getElementById('tool-options');
    return {
      tool: __tmw.Tools.currentId, value: ui.damageValue, type: ui.damageType, type2: ui.damageType2, range: ui.damageRange,
      input: { id: 'damage-value', type: document.getElementById('damage-value').type, min: document.getElementById('damage-value').getAttribute('min'),
        step: document.getElementById('damage-value').getAttribute('step'), value: document.getElementById('damage-value').value },
      typeOptions: Array.from(document.querySelectorAll('#damage-type option')).map(o => o.value + ':' + o.textContent),
      type2Options: Array.from(document.querySelectorAll('#damage-type2 option')).map(o => o.value + ':' + o.textContent),
      rangeOptions: Array.from(document.querySelectorAll('#damage-range option')).map(o => o.value + ':' + o.textContent),
      buttons: Array.from(box.querySelectorAll('button')).map(b => b.textContent),
      ignore: (function () {
        const c = document.getElementById('damage-ignore'), v = document.getElementById('damage-ignore-value');
        return c && v ? { type: c.type, checked: c.checked, value: v.value, numType: v.type, min: v.getAttribute('min'), step: v.getAttribute('step'), aria: v.getAttribute('aria-label'), inBox: box.contains(c) && box.contains(v) } : null;
      })(),
      hint: box.querySelector('.hint').textContent,
      filter: (function () {
        const s = document.getElementById('damage-faction'), c = document.getElementById('damage-faction-invert');
        return s && c ? { options: Array.from(s.querySelectorAll('option')).map(o => o.value + ':' + o.textContent), value: s.value, checked: c.checked,
          inBox: box.contains(s) && box.contains(c), group: !!s.closest('.faction-filter-group') } : null;
      })(),
      lines: (function () {
        const centers = Array.from(box.children).filter(el => el.getBoundingClientRect().width > 0 && !el.classList.contains('tool-options-break'))
          .map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; });
        const groups = [];
        centers.forEach(c => { if (!groups.some(g => Math.abs(g - c) <= 10)) groups.push(c); });
        return groups.length;
      })(),
      overflow: box.scrollWidth > box.clientWidth + 1,
      optionsTop: box.getBoundingClientRect().top, topbarBottom: document.getElementById('topbar').getBoundingClientRect().bottom,
      optionsHeight: Math.round(box.getBoundingClientRect().height)
    };
  });
  check(options.tool === 'damage' && options.value === null && options.type === '' && options.type2 === '' && options.range === 1
    && options.input.type === 'number' && options.input.min === '0' && options.input.step === '1' && options.input.value === '',
    '选中伤害判定后：伤害值、主类型、第二类型、范围均复位，伤害值输入从空开始，step=1 且不接受负步进');
  check(options.typeOptions.join('|') === ':请选择|physical:物理（甲）|magic:法术（法）|fire:火焰（火）|cold:寒冷（冰）|lightning:雷电（雷）|radiant:光耀（光）|necrotic:暗蚀（暗）|acid:酸（酸）|poison:毒（毒）'
    && options.type2Options[0] === ':无（单属性）' && options.type2Options.length === 10,
    '第一个类型必须明确选择，第二个类型默认“无（单属性）”且可任选一种不同属性');
  check(options.rangeOptions.join('|') === '1:1 格|2:2 格|3:3 格|4:4 格|5:5 格'
    && ['处理伤害', '清除伤害标记', '退出伤害工具'].every(t => options.buttons.includes(t)) && options.optionsTop >= options.topbarBottom - 1,
    '范围仍是 1～5 格；第二行同时提供处理伤害、清除伤害标记和退出工具');
  check(options.ignore && options.ignore.type === 'checkbox' && options.ignore.checked === false && options.ignore.numType === 'number'
    && options.ignore.min === '0' && options.ignore.step === '1' && options.ignore.value === '' && options.ignore.aria === '忽视抗性值' && options.ignore.inBox
    && options.hint.startsWith('伤害：') && options.hint.length < 40,
    '伤害工具条新增默认不勾选的“忽视抗性”复选框和对应的非负整数数值框（初始为空、step=1），最左侧提示语精简到 ' + options.hint.length + ' 个字符');
  check(options.filter && options.filter.value === '' && options.filter.checked === false && options.filter.inBox && options.filter.group
    && options.filter.options.join('|') === ':全部阵营|fac_none:无|fac_ally:盟友|fac_enemy:敌人|fac_third:第三方',
    '伤害工具条新增阵营目标过滤器：阵营下拉框默认“全部阵营”（不过滤）并列出四个内置阵营，“反转”复选框默认不勾选');
  check(options.optionsHeight < 100 && options.lines === 2 && !options.overflow,
    '1440×900 下伤害工具条分成两行：第一行是判定参数，第二行是阵营过滤器、忽视抗性、处理 / 清除与退出（高 ' + options.optionsHeight + 'px），不横向溢出');
  await page.setViewportSize({ width: 1920, height: 900 });
  await frames();
  const wide = await ev(() => {
    const box = document.getElementById('tool-options'), br = box.querySelector('.tool-options-break');
    return { height: Math.round(box.getBoundingClientRect().height), overflow: box.scrollWidth > box.clientWidth + 1, breakShown: !!br && getComputedStyle(br).display !== 'none' };
  });
  check(wide.height < 50 && !wide.overflow && !wide.breakShown, '宽屏（1920×900）下伤害工具条恢复单行（高 ' + wide.height + 'px）且不横向溢出');
  await page.setViewportSize({ width: 1440, height: 900 });
  await frames();

  // ---------------------------------------------------------------
  step('抗性列折叠、手动编辑与 24 列布局');
  await newProject();
  const manualIds = await addTokens([{ name: '手动甲', col: 3, row: 3 }, { name: '手动乙', col: 5, row: 3 }]);
  const manualId = manualIds[0];
  await page.locator('#bottom-body tr[data-id="' + manualId + '"] td.idx').click();
  await frames();
  const folded = await ev(() => {
    const body = document.getElementById('bottom-body'), b = document.getElementById('btn-toggle-resistance');
    return { heads: Array.from(body.querySelectorAll('thead th')).map(t => t.textContent), resInputs: body.querySelectorAll('input[data-field^="res"]').length,
      btn: b && b.textContent, expanded: b && b.getAttribute('aria-expanded'), right: Array.from(document.querySelectorAll('#right .field-label')).map(x => x.textContent).filter(x => /抗性$/.test(x)) };
  });
  check(folded.heads.join('|') === '#|名称|先攻值|HP|MHP|盾|装|回避|状态/备注|排序|操作' && folded.resInputs === 0 && folded.btn.includes('展开抗性列') && folded.expanded === 'false',
    '默认折叠时不渲染九项本体抗性的表头和输入框，也不占列宽：护盾 / 装甲余额两列始终显示，共 11 列');
  check(folded.right.length === 9 && folded.right.join('、') === '物理抗性、法术抗性、火焰抗性、寒冷抗性、雷电抗性、光耀抗性、暗蚀抗性、酸抗性、毒抗性',
    '右侧面板仍列出九项抗性的完整名称输入框');
  const resGridLayout = await ev(() => {
    const grid = document.querySelector('#right .data-res-grid');
    if (!grid) return null;
    const fields = Array.from(grid.querySelectorAll('label.field'));
    const boxes = fields.map(el => {
      const r = el.getBoundingClientRect(), input = el.querySelector('input');
      return { label: el.querySelector('.field-label').textContent, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width),
        num: !!input && input.type === 'number', field: input ? input.getAttribute('data-field') || '' : '' };
    });
    const rows = [];
    boxes.forEach(b => { const row = rows.find(r => Math.abs(r.y - b.y) <= 1); if (row) row.items.push(b.label); else rows.push({ y: b.y, items: [b.label] }); });
    const cs = getComputedStyle(grid), sec = grid.closest('.section');
    const labels = Array.from(sec.querySelectorAll('.field-label')).map(s => s.textContent);
    return { aria: grid.getAttribute('aria-label'), cols: cs.gridTemplateColumns.split(' ').length, columns: cs.gridTemplateColumns,
      fields: boxes.map(b => b.label), widths: Array.from(new Set(boxes.map(b => b.w))).length, allNumber: boxes.every(b => b.num),
      rows: rows.map(r => r.items), rowCount: rows.length, rowWrapped: Array.from(sec.querySelectorAll('.row .field-label')).filter(s => /抗性$/.test(s.textContent)).length,
      order: labels.join('|'), statusAfter: labels.indexOf('状态/备注') > labels.indexOf('毒抗性') && labels.indexOf('毒抗性') === labels.length - 2 };
  });
  check(resGridLayout && resGridLayout.aria === '本体抗性' && resGridLayout.cols === 3 && resGridLayout.allNumber && resGridLayout.widths === 1
    && resGridLayout.fields.length === 9 && resGridLayout.fields.join('、') === '物理抗性、法术抗性、火焰抗性、寒冷抗性、雷电抗性、光耀抗性、暗蚀抗性、酸抗性、毒抗性',
    '棋子本体右侧“数据”区的九项抗性排成三列网格（CSS：' + (resGridLayout ? resGridLayout.columns : '') + '），九个数字框等宽、标签仍为完整名称');
  check(resGridLayout && resGridLayout.rowCount === 3 && JSON.stringify(resGridLayout.rows) === JSON.stringify([['物理抗性', '法术抗性', '火焰抗性'], ['寒冷抗性', '雷电抗性', '光耀抗性'], ['暗蚀抗性', '酸抗性', '毒抗性']])
    && resGridLayout.rowWrapped === 0 && resGridLayout.statusAfter,
    '九项本体抗性不再各占一整行：一行三个框、共三行（原九行），位于回避之后、状态 / 备注之前');
  await page.locator('#btn-toggle-resistance').click();
  await frames();
  const unfolded = await ev(() => {
    const A = __tmw, body = document.getElementById('bottom-body'), table = body.querySelector('table.data'), b = document.getElementById('btn-toggle-resistance');
    return { heads: Array.from(table.querySelectorAll('thead th')).map(t => ({ text: t.textContent, title: t.getAttribute('title'), field: t.dataset.field || '' })),
      resInputs: body.querySelectorAll('input[data-field^="res"]').length, rows: body.querySelectorAll('tbody tr[data-id]').length,
      btn: b.textContent, expanded: b.getAttribute('aria-expanded'), state: A.state.ui.tableResistOpen, mana: A.state.ui.tableManaOpen,
      scroll: body.scrollWidth, client: body.clientWidth, opsFit: Array.from(table.querySelectorAll('td.ops')).every(td => td.scrollWidth <= td.clientWidth + 1),
      bounds: Array.from(table.querySelectorAll('tbody tr:first-child input')).every(i => { const r = i.getBoundingClientRect(), td = i.closest('td').getBoundingClientRect(); return r.left >= td.left - 1 && r.right <= td.right + 1; }) };
  });
  check(unfolded.expanded === 'true' && unfolded.btn.includes('收起抗性列') && unfolded.state && !unfolded.mana
    && unfolded.heads.map(x => x.text).join('|') === '#|名称|先攻值|HP|MHP|盾|装|回避|甲|法|火|冰|雷|光|暗|酸|毒|状态/备注|排序|操作' && unfolded.resInputs === unfolded.rows * 9,
    '展开抗性后，九项窄列按甲、法、火、冰、雷、光、暗、酸、毒插在回避后，每行 9 个可编辑本体抗性输入框');
  check(unfolded.heads.filter(h => h.field.startsWith('res')).every(h => h.title.endsWith('抗性')) && unfolded.heads.find(h => h.field === 'resFire').title === '火焰抗性',
    '表头缩写悬浮显示完整抗性名称');
  check(unfolded.scroll <= unfolded.client + 1 && unfolded.opsFit && unfolded.bounds,
    '1440×900 下展开九项抗性仍无横向滚动，输入框和“重设 / 删除”均留在单元格内');
  await tableInput(manualId, 'resFire').fill('-3');
  await tableInput(manualId, 'resFire').press('Enter');
  await frames();
  const edit1 = await ev(id => ({ value: __tmw.findToken(id).data.resFire, label: __tmw.History.undoLabel() }), manualId);
  check(edit1.value === -3 && edit1.label === '修改火焰抗性' && (await rightInput('火焰抗性').inputValue()) === '-3',
    '数据表把火焰抗性改为 -3：右侧面板同步，记为“修改火焰抗性”并允许负值');
  await rightInput('寒冷抗性').fill('2.6');
  await rightInput('寒冷抗性').press('Tab');
  await frames();
  check((await ev(id => __tmw.findToken(id).data.resCold, manualId)) === 3 && (await tableInput(manualId, 'resCold').inputValue()) === '3',
    '右侧面板修改寒冷抗性 2.6：按整数四舍五入为 3，数据表同步');
  await tableInput(manualId, 'resPhysical').fill('5');
  await tableInput(manualId, 'resPhysical').press('Enter');
  await page.waitForTimeout(1600);   // 同一字段 1.5 秒内的连续输入会被历史合并；这里等它成为独立的一步
  await tableInput(manualId, 'resPhysical').fill('');
  await tableInput(manualId, 'resPhysical').press('Enter');
  check((await ev(id => __tmw.findToken(id).data.resPhysical, manualId)) === 0, '清空抗性输入框保存为 0（无修正），不会留下 null');
  const histBeforeParam = await historyInfo();
  await page.locator('#btn-toggle-mana').click();
  await frames();
  const allCols = await ev(() => {
    const body = document.getElementById('bottom-body'), table = body.querySelector('table.data');
    return { heads: Array.from(table.querySelectorAll('thead th')).map(t => t.textContent),
      scroll: body.scrollWidth, client: body.clientWidth, opsFit: Array.from(table.querySelectorAll('td.ops')).every(td => td.scrollWidth <= td.clientWidth + 1),
      bounds: Array.from(table.querySelectorAll('tbody tr:first-child input')).every(i => { const r = i.getBoundingClientRect(), td = i.closest('td').getBoundingClientRect(); return r.left >= td.left - 1 && r.right <= td.right + 1; }) };
  });
  check(allCols.heads.join('|') === '#|名称|先攻值|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|甲|法|火|冰|雷|光|暗|酸|毒|状态/备注|排序|操作' && allCols.heads.length === 24,
    '法力 / 精神四列与九项抗性可同时展开，共 24 列且各自保持原定顺序');
  check(allCols.scroll <= allCols.client + 1 && allCols.opsFit && allCols.bounds,
    '1440×900 下 22 列全部可见且无横向滚动，数字输入框和操作按钮不溢出');
  await page.locator('#btn-toggle-resistance').click();
  await page.locator('#btn-toggle-mana').click();
  await frames();
  check(JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeParam) && (await tableInput(manualId, 'resFire').count()) === 0,
    '折叠 / 展开抗性只改当前页面会话的显示状态，不写历史；折叠后数据仍保留');
  check((await ev(id => __tmw.findToken(id).data.resFire, manualId)) === -3, '收起抗性列后手动填写的 -3 没有被清除');
  await page.click('#btn-undo');
  await frames();
  const undoResState = await ev(id => { const A = __tmw, d = A.findToken(id).data; return { physical: d.resPhysical, cold: d.resCold, fire: d.resFire, label: A.History.undoLabel() }; }, manualId);
  check(undoResState.physical === 5 && undoResState.cold === 3 && undoResState.fire === -3,
    '撤销“清空物理抗性”后只恢复它的 5，已保留的火焰 -3 与寒冷 3 不受影响：' + JSON.stringify(undoResState));
  await page.click('#btn-redo');
  await frames();
  check((await ev(id => __tmw.findToken(id).data.resPhysical, manualId)) === 0 && (await ev(id => __tmw.findToken(id).data.resCold, manualId)) === 3,
    '重做后物理抗性再次回到 0，寒冷手动值 3 保留');

  // ---------------------------------------------------------------
  step('角色卡抗性读取：类型、护甲、全抗、算式与误读边界');
  const parse = await ev(() => {
    const S = __tmw.Schema;
    const arr = text => { const r = S.cardInfo('测试角色\n' + text).resistances; return S.RESISTANCE_TYPES.map(t => r[t.id]); };
    const all = text => arr(text).join('/');
    const fullText = '## 测试角色\nHP 30/40\n回避：15\n护甲：2\n法术抗性：3\n火焰抗性：-4\n寒冷抗性：-2\n雷电抗性：5\n光耀抗性：4\n暗蚀抗性：1\n酸抗性：0\n毒抗性：-1\n全抗：2';
    const full = S.cardInfo(fullText);
    const onlyAll = S.cardInfo('测试角色\n全抗：2');
    const negAll = S.cardInfo('测试角色\n全抗：-2');
    const none = S.cardInfo('测试角色\nHP 10\n没有抗性');
    const alias = S.cardInfo('测试角色\n物理抗性：4\n护甲：2\n火抗：5\n全抗性：-1');
    const same = S.cardInfo('测试角色\nHP 40 MP 8 SP 5 回避 15 护甲 2 火焰抗性 -3 全抗 +1');
    const md = S.cardInfo('测试角色\n- **火焰抗性**：-3\n**护甲** 3\n> **全抗性**：1');
    const arith = S.cardInfo('测试角色\n火焰抗性：2+3\n寒冷抗性：-2.6\n全抗：1+1=2');
    const clamp = S.cardInfo('测试角色\n护甲：9999\n火焰抗性：-9999\n全抗：9999');
    const first = S.cardInfo('测试角色\n火焰抗性：3\n火焰抗性：8\n全抗：1\n全抗：5');
    return {
      full: { values: S.RESISTANCE_TYPES.map(t => full.resistances[t.id]), all: full.allResist, lines: full.resistanceLines },
      expectedFull: arr(fullText), onlyAll: onlyAll.resistances.physical + '/' + onlyAll.resistances.poison, negAll: negAll.resistances.fire + '/' + negAll.resistances.physical,
      noneAll: none.allResist, noneVals: all('没有抗性'),
      alias: [alias.resistances.physical, alias.resistances.fire, alias.resistances.cold],
      same: [same.resistances.physical, same.resistances.fire, same.resistances.magic, same.resistances.cold],
      md: [md.resistances.physical, md.resistances.fire, md.resistances.cold],
      arith: [arith.resistances.fire, arith.resistances.cold, arith.resistances.lightning],
      clamp: [clamp.resistances.physical, clamp.resistances.fire, clamp.resistances.lightning],
      first: [first.resistances.fire, first.resistances.cold, first.allResist],
      prose: [all('这件装置在护盾存在时获得2点寒冷抗性'), all('你免疫火伤'), all('攻击造成火焰伤害'), all('护甲附魔：火焰'), all('火焰抗性说明：3'), all('全抗性提高2点')],
      proseLines: Object.keys(S.cardInfo('测试角色\n这件装置在护盾存在时获得2点寒冷抗性').resistanceLines).length,
      conditional: [all('护甲：2\n这件装置在护盾存在时获得2点寒冷抗性'), S.cardInfo('测试角色\n护甲：0\n【护甲】\n现代重型护甲，对小口径枪弹有一定效果').resistances.physical],
      explicitZero: Object.keys(S.cardInfo('测试角色\n护甲：0').resistanceLines).length
    };
  });
  check(JSON.stringify(parse.full.values) === JSON.stringify(parse.expectedFull)
    && parse.expectedFull.join('/') === '4/5/-2/0/7/6/3/2/1' && parse.full.all === 2 && Object.keys(parse.full.lines).length === 10,
    '护甲计物理，九项分别读取；全抗 +2 加到包括物理在内的每一项（负抗性也照加）：4/5/-2/0/7/6/3/2/1');
  check(parse.onlyAll === '2/2' && parse.negAll === '-2/-2' && parse.noneAll === null && parse.noneVals === '0/0/0/0/0/0/0/0/0',
    '只写全抗时九项同值；负全抗降低全部抗性；未写的抗性按 0 计算');
  check(parse.alias.join('/') === '3/4/-1' && parse.same.join('/') === '3/-2/1/1' && parse.conditional.join('/') === '2/0/0/0/0/0/0/0/0/0',
    '物理抗性与护甲同字段取首个有效值；HP / MP / SP 同行可读护甲、抗性、全抗；条件抗性描述不叠加进属性');
  check(parse.md.join('/') === '4/-2/1' && parse.explicitZero === 1,
    '支持列表、Markdown 强调、全角冒号、空格 / 带符号写法；明确写出的 0 仍算已识别属性');
  const parseOk = parse.arith[0] === 7 && parse.arith[1] === -1 && parse.arith[2] === 2
    && parse.clamp[0] === 9999 && parse.clamp[1] === 0 && parse.clamp[2] === 9999
    && parse.first.join('/') === '4/1/1'
    && parse.prose.every(x => x === '0/0/0/0/0/0/0/0/0') && parse.proseLines === 0;
  check(parseOk, '算式读到最终值、小数四舍五入、结果限制在 ±9999；同一字段重复只取首个，正文 / 装备标题 / 条件免疫均不误读');

  // ---------------------------------------------------------------
  step('角色卡绑定、重设、共享同步与旧工程补齐');
  await newProject();
  const cardIds = await addTokens([{ name: '卡甲', col: 3, row: 3, hpCurrent: 5, hpMax: 5, resCold: 7, resFire: -8 }, { name: '卡乙', col: 5, row: 3 }]);
  const fullCard = '## 护甲测试者\nHP 30/40\nMP 5\nSP 8\n回避：15\n护甲：2\n法术抗性：3\n火焰抗性：-4\n寒冷抗性：-2\n雷电抗性：5\n光耀抗性：4\n暗蚀抗性：1\n酸抗性：0\n毒抗性：-1\n全抗：2';
  const expectCard = [4, 5, -2, 0, 7, 6, 3, 2, 1];
  await page.locator('#bottom-body tr[data-id="' + cardIds[0] + '"] td.idx').click();
  await page.locator('#right button:text-is("粘贴或导入角色卡")').click();
  await page.locator('#modal-root .card-bind-text').fill(fullCard);
  const bindHint = await page.locator('#modal-root .modal-body').innerText();
  check(/识别到最大生命值 40、最大法力值 5、最大精神值 8、回避值 15、抗性 物理 4、法术 5、火焰 -2、雷电 7、光耀 6、暗蚀 3、酸 2、毒 1/.test(bindHint)
    && bindHint.includes('火焰抗性：-4') && bindHint.includes('全抗：2') && bindHint.includes('九项抗性会按角色卡重设') && bindHint.includes('未写的类型为 0'),
    '绑定对话框实时显示计入全抗后的九项结果，标明来源行，并说明会重设九项、未写为 0');
  await page.locator('#modal-root .modal-foot button:text-is("绑定")').click();
  await frames();
  const bound = await ev(ids => {
    const A = __tmw, t = A.findToken(ids[0]), c = A.Schema.cardOfToken(A.project(), t);
    return { name: t.base.name, comp: [t.data.hpCurrent, t.data.hpMax, t.data.mpCurrent, t.data.spCurrent, t.data.evasion],
      res: A.Schema.RESISTANCE_TYPES.map(r => t.data[r.field]), cache: A.Schema.RESISTANCE_TYPES.map(r => c.resistances[r.id]),
      right: document.getElementById('right').innerText };
  }, cardIds);
  check(bound.name === '护甲测试者' && bound.comp.join('/') === '40/40/5/8/15' && JSON.stringify(bound.res) === JSON.stringify(expectCard)
    && JSON.stringify(bound.cache) === JSON.stringify(expectCard),
    '绑定后棋子九项抗性写入计入全抗后的最终值（原有手动 -8 / 7 被重设），卡库缓存同步为同一组结果');
  check(bound.right.includes('卡片抗性：物理 4、法术 5、火焰 -2、雷电 7、光耀 6、暗蚀 3、酸 2、毒 1'),
    '右侧角色卡面板显示识别到的非零卡片抗性');
  const sameCard = await ev(({ id, text }) => {
    const A = __tmw, info = A.actions.bindCard(id, text), t = A.findToken(id);
    return { id: t.cardId, res: A.Schema.RESISTANCE_TYPES.map(r => t.data[r.field]), info: A.Schema.RESISTANCE_TYPES.map(r => info.resistances[r.id]) };
  }, { id: cardIds[1], text: fullCard });
  check(sameCard.id === (await ev(id => __tmw.findToken(id).cardId, cardIds[0])) && JSON.stringify(sameCard.res) === JSON.stringify(expectCard)
    && JSON.stringify(sameCard.info) === JSON.stringify(expectCard), '第二枚棋子绑定同一张卡复用卡库条目，并读到相同九项抗性');
  const cardId = sameCard.id;
  if (!(await ev(() => __tmw.state.ui.tableResistOpen))) await page.locator('#btn-toggle-resistance').click();
  await frames();
  await tableInput(cardIds[0], 'resFire').fill('9');
  await tableInput(cardIds[0], 'resFire').press('Enter');
  await frames();
  const manualCard = await ev(ids => {
    const A = __tmw, a = A.findToken(ids[0]), b = A.findToken(ids[1]), c = A.project().cards[a.cardId];
    return { a: a.data.resFire, b: b.data.resFire, cache: c.resistances.fire, text: c.text, label: A.History.undoLabel() };
  }, cardIds);
  check(manualCard.a === 9 && manualCard.b === -2 && manualCard.cache === -2 && manualCard.text === fullCard && manualCard.label === '修改火焰抗性',
    '手动把卡甲的火焰抗性改为 9：只改这枚棋子，同卡的卡乙与卡库缓存 / 原文都不变');
  await tableInput(cardIds[1], 'resCold').fill('30');
  await tableInput(cardIds[1], 'resCold').press('Enter');
  await frames();
  await page.locator('#bottom-body tr[data-id="' + cardIds[0] + '"] td.ops button:text-is("重设")').click();
  await frames();
  const afterReset = await ev(ids => {
    const A = __tmw; return { a: A.findToken(ids[0]).data.resFire, b: A.findToken(ids[1]).data.resCold, label: A.History.undoLabel() };
  }, cardIds);
  check(afterReset.a === -2 && afterReset.b === 30 && afterReset.label === '按角色卡重设',
    '行内重设把卡甲火焰抗性恢复为卡文最终值 -2，同卡卡乙的手动寒冷 30 不受影响');
  await page.click('#btn-undo');
  await frames();
  check((await ev(ids => [__tmw.findToken(ids[0]).data.resFire, __tmw.findToken(ids[1]).data.resCold], cardIds)).join('/') === '9/30',
    '撤销行内重设后，卡甲手动 9 与卡乙手动 30 各自恢复');
  await page.click('#btn-redo');
  await frames();
  const updatedText = fullCard.replace('全抗：2', '全抗：3').replace('火焰抗性：-4', '火焰抗性：-3');
  const synced = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text), p = A.project();
    const vals = p.scenes.flatMap(s => s.tokens.filter(t => t.cardId === cardId).map(t => A.Schema.RESISTANCE_TYPES.map(k => t.data[k.field])));
    return { ok: r.ok, synced: r.synced, vals: vals, cache: A.Schema.RESISTANCE_TYPES.map(k => p.cards[cardId].resistances[k.id]), label: A.History.undoLabel() };
  }, { cardId: cardId, text: updatedText });
  const expectUpdated = [5, 6, 0, 1, 8, 7, 4, 3, 2];
  check(synced.ok && synced.synced === 2 && synced.label === '编辑角色卡' && synced.vals.length === 2
    && synced.vals.every(v => JSON.stringify(v) === JSON.stringify(expectUpdated)) && JSON.stringify(synced.cache) === JSON.stringify(expectUpdated),
    '编辑共享卡改变火焰与全抗后，卡库缓存和两枚引用者的九项抗性同步更新，整批一条历史');
  await page.click('#btn-undo');
  await frames();
  const undone = await ev(({ cardId, ids }) => {
    const A = __tmw, p = A.project();
    return { cache: A.Schema.RESISTANCE_TYPES.map(k => p.cards[cardId].resistances[k.id]), vals: ids.map(id => A.Schema.RESISTANCE_TYPES.map(k => A.findToken(id).data[k.field])) };
  }, { cardId: cardId, ids: cardIds });
  const expectBPrev = [4, 5, -2, 30, 7, 6, 3, 2, 1];
  check(JSON.stringify(undone.cache) === JSON.stringify(expectCard) && JSON.stringify(undone.vals[0]) === JSON.stringify(expectCard)
    && JSON.stringify(undone.vals[1]) === JSON.stringify(expectBPrev), '撤销共享卡编辑恢复卡库原抗性，以及卡甲（含被重设后的 -2）和卡乙各自的原状态（含手动 30）');
  await page.click('#btn-redo');
  await frames();
  const descResult = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text + '\n背景：仅补充描述。');
    return { changed: r.changed, synced: r.synced, vals: A.project().scenes[0].tokens.filter(t => t.cardId === cardId).map(t => t.data.resFire) };
  }, { cardId: cardId, text: updatedText });
  check(descResult.changed && descResult.synced === 0 && descResult.vals.every(v => v === 0),
    '只追加共享卡描述且抗性结果不变时不同步、不重置棋子当前抗性');
  const noResText = '## 护甲测试者\nHP 40\n只有描述，没有抗性属性。';
  const removed = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text), p = A.project();
    return { r: r.synced, cache: A.Schema.RESISTANCE_TYPES.map(k => p.cards[cardId].resistances[k.id]),
      vals: p.scenes.flatMap(s => s.tokens.filter(t => t.cardId === cardId).map(t => A.Schema.RESISTANCE_TYPES.map(k => t.data[k.field]))) };
  }, { cardId: cardId, text: noResText });
  check(removed.r === 2 && removed.cache.every(v => v === 0) && removed.vals.length === 2 && removed.vals.every(v => v.every(n => n === 0)),
    '共享卡删去全部抗性属性后，卡库缓存和两枚引用者的九项抗性都清为 0');
  await page.click('#btn-undo');
  await frames();
  const restored = await ev(({ cardId, ids }) => {
    const A = __tmw, p = A.project();
    return { cache: A.Schema.RESISTANCE_TYPES.map(k => p.cards[cardId].resistances[k.id]), a: ids.map(id => A.Schema.RESISTANCE_TYPES.map(k => A.findToken(id).data[k.field])) };
  }, { cardId: cardId, ids: cardIds });
  check(JSON.stringify(restored.cache) === JSON.stringify(expectUpdated) && restored.a.every(v => JSON.stringify(v) === JSON.stringify(expectUpdated)),
    '撤销删除抗性后，卡库与两枚棋子的九项抗性全部恢复');
  const backfill = await ev(({ RES_FIELDS }) => {
    const A = __tmw, S = A.Schema, raw = JSON.parse(JSON.stringify(S.serialize(A.project())));
    Object.values(raw.cards).forEach(c => { delete c.resistances; });
    raw.scenes.forEach(s => s.tokens.forEach(t => RES_FIELDS.forEach(k => { delete t.data[k]; })));
    const q = S.normalize(raw), qs = q.scenes[0].tokens;
    const second = JSON.parse(JSON.stringify(S.serialize(A.project())));
    second.scenes[0].tokens.forEach(t => { if (t.cardId) { t.data.resFire = 0; } });
    Object.values(second.cards).forEach(c => { delete c.resistances; });
    const r = S.normalize(second);
    return { card: Object.values(q.cards).map(c => S.RESISTANCE_TYPES.map(t => c.resistances[t.id])), vals: qs.map(t => S.RESISTANCE_TYPES.map(k => t.data[k.field])), kept: r.scenes[0].tokens.filter(t => t.cardId).map(t => t.data.resFire) };
  }, { RES_FIELDS });
  const legacyExpected = JSON.stringify(expectUpdated);
  check(backfill.card.length === 1 && JSON.stringify(backfill.card[0]) === legacyExpected && backfill.vals.length === 2 && backfill.vals.every(v => JSON.stringify(v) === legacyExpected),
    '旧工程首次归一化：缺抗性字段的已绑定棋子从卡文补齐九项，缺失卡库缓存重新识别');
  check(backfill.kept.length === 2 && backfill.kept.every(v => v === 0),
    '已有抗性字段（即使手动为 0）的棋子再次归一化时不会被卡文自动覆盖');

  // ---------------------------------------------------------------
  step('工具预览、参数临时状态与重新进入复位');
  await newProject();
  await ev(() => {
    const A = __tmw;
    A.actions.updateGrid({ size: 64, offsetX: 13, offsetY: 7, visible: false });
    A.actions.setSceneProp('background', '#000000', '测试黑底');
  });
  await frames();
  if ((await ev(() => __tmw.Tools.currentId)) !== 'damage') await tool('damage');
  await ev(() => __tmw.Render.draw());
  await frames();
  const g0 = await ev(() => Object.assign({}, __tmw.scene().grid));
  const pointer = await ev(() => { const c = __tmw.Render.viewCenter(); return { mx: c.x, my: c.y }; });
  const canvasPixel = (mx, my) => ev(([mx, my]) => {
    const A = __tmw, q = A.Render.toScreen(mx, my), d = A.Render.dpr;
    return Array.from(A.Render.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data);
  }, [mx, my]);
  const before = await ev(() => ({ hist: JSON.stringify({ u: __tmw.History.undoStack.length, r: __tmw.History.redoStack.length }), proj: JSON.stringify(__tmw.Schema.serialize(__tmw.project())) }));
  const prepPixel = await canvasPixel(pointer.mx, pointer.my), prepCursor = await ev(() => __tmw.Tools.state.cursor);
  const prepDbg = await ev(() => { const A = __tmw, c = A.Render.canvas, r = c.getBoundingClientRect(); return { rw: A.Render.width, rh: A.Render.height, cw: c.width, ch: c.height, rect: [r.x, r.y, r.width, r.height], bg: A.scene().background, grid: A.scene().grid, cam: A.Render.cam, tool: A.Tools.currentId, bottom: document.getElementById('bottom').getBoundingClientRect().height }; });
  check(prepPixel.join(',') === '0,0,0,255' && prepCursor === null,
    '测试准备：纯黑无网格底图，鼠标未进入画布时无预览（像素 ' + prepPixel.join(',') + ' / 光标 ' + JSON.stringify(prepCursor) + ' / 状态 ' + JSON.stringify(prepDbg) + '）');
  await moveMap(pointer.mx, pointer.my);
  const prev1 = await ev(() => { const A = __tmw, c = A.Tools.state.cursor, ui = A.state.ui, q = A.Tools.hitSquare(A.scene(), ui.damageRange, c.mx, c.my); return { q: q, cursor: c }; });
  const inside1 = await canvasPixel(prev1.q.x + 8, prev1.q.y + 8), outside1 = await canvasPixel(prev1.q.x - 8, prev1.q.y + prev1.q.h / 2);
  check(prev1.q.cells === 1 && inside1[0] > inside1[1] && inside1[0] > inside1[2] && inside1[0] > 20 && outside1.join(',') === '0,0,0,255',
    '伤害范围悬浮预览沿用居中方形：1 格贴合格子边界，半透明暖红方块只覆盖范围内');
  await rangeInput().selectOption('3');
  await frames();
  const prev3 = await ev(() => { const A = __tmw, c = A.Tools.state.cursor, ui = A.state.ui, q = A.Tools.hitSquare(A.scene(), ui.damageRange, c.mx, c.my); return { q: q }; });
  const inside3 = await canvasPixel(prev3.q.x + 8, prev3.q.y + 8), outer3 = await canvasPixel(prev3.q.x + prev3.q.w - 4, prev3.q.y + prev3.q.h - 4);
  check(prev3.q.cells === 3 && prev3.q.w === 192 && inside3[0] > inside3[1] && outer3[0] > outer3[1],
    '范围改为 3 后悬浮预览立即更新为 3×3 格，范围色块覆盖三圈');
  const afterPreview = await ev(() => ({ hist: JSON.stringify({ u: __tmw.History.undoStack.length, r: __tmw.History.redoStack.length }), proj: JSON.stringify(__tmw.Schema.serialize(__tmw.project())) }));
  check(before.proj === afterPreview.proj && before.hist === afterPreview.hist, '悬浮、改变范围只更新临时预览，不修改工程也不进入历史');
  await page.mouse.move(20, 20);
  await frames();
  check((await ev(() => __tmw.Tools.state.cursor)) === null && (await canvasPixel(prev3.q.x + 8, prev3.q.y + 8)).join(',') === '0,0,0,255', '鼠标移出画布即收起预览，不残留色块');
  await moveMap(pointer.mx, pointer.my);
  await prepareDamage(17, 'fire', 'cold', 5, true, 7);
  await page.locator('#damage-faction').selectOption('fac_enemy');
  await page.locator('#damage-faction-invert').check();
  await frames();
  const paramState = await ev(() => ({ ui: { v: __tmw.state.ui.damageValue, t: __tmw.state.ui.damageType, t2: __tmw.state.ui.damageType2, r: __tmw.state.ui.damageRange },
    dom: { v: document.getElementById('damage-value').value, t: document.getElementById('damage-type').value, t2: document.getElementById('damage-type2').value, r: document.getElementById('damage-range').value },
    ign: { uiOn: __tmw.state.ui.damageIgnore, uiVal: __tmw.state.ui.damageIgnoreValue, on: document.getElementById('damage-ignore').checked, val: document.getElementById('damage-ignore-value').value },
    fac: { ui: [__tmw.state.ui.damageFaction, __tmw.state.ui.damageFactionInvert], dom: [document.getElementById('damage-faction').value, document.getElementById('damage-faction-invert').checked] } }));
  check(paramState.ui.v === 17 && paramState.ui.t === 'fire' && paramState.ui.t2 === 'cold' && paramState.ui.r === 5
    && paramState.dom.v === '17' && paramState.dom.t === 'fire' && paramState.dom.t2 === 'cold' && paramState.dom.r === '5',
    '选择双属性火焰＋寒冷、伤害值 17、范围 5 后，工具状态与四个控件保持一致');
  check(paramState.ign.uiOn === true && paramState.ign.uiVal === 7 && paramState.ign.on === true && paramState.ign.val === '7',
    '勾选“忽视抗性”并填入 7 后，工具状态与复选框 / 数值框保持一致');
  check(JSON.stringify(paramState.fac.ui) === JSON.stringify(['fac_enemy', true]) && JSON.stringify(paramState.fac.dom) === JSON.stringify(['fac_enemy', true]),
    '阵营过滤器选“敌人”并勾选“反转”后，工具状态与下拉框 / 复选框保持一致');
  await tool('pan');
  await tool('damage');
  const resetReselect = await ev(() => ({ ui: [__tmw.state.ui.damageValue, __tmw.state.ui.damageType, __tmw.state.ui.damageType2, __tmw.state.ui.damageRange],
    dom: [document.getElementById('damage-value').value, document.getElementById('damage-type').value, document.getElementById('damage-type2').value, document.getElementById('damage-range').value],
    ignUi: [__tmw.state.ui.damageIgnore, __tmw.state.ui.damageIgnoreValue], ignDom: [document.getElementById('damage-ignore').checked, document.getElementById('damage-ignore-value').value],
    facUi: [__tmw.state.ui.damageFaction, __tmw.state.ui.damageFactionInvert], facDom: [document.getElementById('damage-faction').value, document.getElementById('damage-faction-invert').checked],
    cursor: __tmw.Tools.state.cursor }));
  check(JSON.stringify(resetReselect.ui) === JSON.stringify([null, '', '', 1]) && JSON.stringify(resetReselect.dom) === JSON.stringify(['', '', '', '1']) && resetReselect.cursor === null,
    '退出后重新进入伤害判定，伤害值、两种类型、范围与悬浮位置全部复位');
  check(JSON.stringify(resetReselect.ignUi) === JSON.stringify([false, null]) && JSON.stringify(resetReselect.ignDom) === JSON.stringify([false, '']),
    '重新进入伤害工具时，忽视抗性的勾选与数值也恢复为未勾选、空值');
  check(JSON.stringify(resetReselect.facUi) === JSON.stringify(['', false]) && JSON.stringify(resetReselect.facDom) === JSON.stringify(['', false]),
    '重新进入伤害工具时，阵营过滤器也恢复为“全部阵营”、不反转');
  await prepareDamage(23, 'radiant', 'necrotic', 4, true, 5);
  await page.locator('#damage-faction').selectOption('fac_ally');
  await page.locator('#damage-faction-invert').check();
  await frames();
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('damage');
  const resetReload = await ev(() => ({ ui: [__tmw.state.ui.damageValue, __tmw.state.ui.damageType, __tmw.state.ui.damageType2, __tmw.state.ui.damageRange],
    dom: [document.getElementById('damage-value').value, document.getElementById('damage-type').value, document.getElementById('damage-type2').value, document.getElementById('damage-range').value],
    ignUi: [__tmw.state.ui.damageIgnore, __tmw.state.ui.damageIgnoreValue], ignDom: [document.getElementById('damage-ignore').checked, document.getElementById('damage-ignore-value').value],
    facUi: [__tmw.state.ui.damageFaction, __tmw.state.ui.damageFactionInvert], facDom: [document.getElementById('damage-faction').value, document.getElementById('damage-faction-invert').checked] }));
  check(JSON.stringify(resetReload.ui) === JSON.stringify([null, '', '', 1]) && JSON.stringify(resetReload.dom) === JSON.stringify(['', '', '', '1']),
    '刷新页面后伤害判定参数同样复位；它们不随工程保存');
  check(JSON.stringify(resetReload.ignUi) === JSON.stringify([false, null]) && JSON.stringify(resetReload.ignDom) === JSON.stringify([false, '']),
    '刷新后忽视抗性的勾选与数值同样复位，不随工程保存或导出');
  check(JSON.stringify(resetReload.facUi) === JSON.stringify(['', false]) && JSON.stringify(resetReload.facDom) === JSON.stringify(['', false]),
    '刷新后阵营过滤器同样复位为“全部阵营”、不反转，不随工程保存或导出');

  // ---------------------------------------------------------------
  step('判定：标记时应用抗性、双属性取较小值、纯手动与只覆盖范围内标记');
  await newProject();
  const ids = await addTokens([
    { name: '甲', col: 4, row: 3, hpCurrent: 10, hpMax: 20, mpCurrent: 4, mpMax: 8, spCurrent: 3, spMax: 6, status: '原有状态', resPhysical: 4, resFire: 2, resCold: 5, resLightning: -3, hitMark: 'hit' },
    { name: '乙', col: 3, row: 3, hpCurrent: 5, hpMax: 10, resFire: 2, resCold: -3, hitMark: 'miss' },
    { name: '丙', col: 5, row: 3, hpCurrent: 1, hpMax: 10, resFire: 10, resCold: 8 },
    { name: '丁', col: 9, row: 8, hpCurrent: 9, hpMax: 12 }
  ]);
  const g = await ev(() => Object.assign({}, __tmw.scene().grid));
  const center = { mx: g.offsetX + 4.5 * g.size, my: g.offsetY + 3.5 * g.size };
  const far = { mx: g.offsetX + 9.5 * g.size, my: g.offsetY + 8.5 * g.size };
  const beforeJudgeData = await withoutMarks();
  const beforeJudgeHit = await hitMarks();
  const histBeforeJudge = await historyInfo();
  await prepareDamage(10, 'fire', '', 3);
  await clearToasts();
  await clickMap(center.mx, center.my);
  let dm = await marks();
  let hm = await hitMarks();
  let hist = await historyInfo();
  check(JSON.stringify(dm) === JSON.stringify({ '甲': 8, '乙': 8, '丙': 0, '丁': null }),
    '10 点火焰、3×3 命中三枚：火焰抗性 2 → -8（甲、乙），抗性 10 完全抵消 → 0（丙），范围外丁仍为空');
  check(hist.undo === histBeforeJudge.undo + 1 && hist.label === '伤害判定' && (await toastText()).includes('标记 3 枚，2 枚共 16 点待处理伤害，1 枚 ZERO'),
    '一次判定只记一条“伤害判定”，提示区分实际伤害与 ZERO（两枚共 16 点、一枚无伤）');
  check(await withoutMarks() === beforeJudgeData && JSON.stringify(hm) === JSON.stringify(beforeJudgeHit),
    '判定只写 damageMark：HP / MP / SP、抗性、状态、位置等全部不变，原有 HIT! / MISS 原样保留（包括 MISS 和没有命中标记的棋子）');

  await page.mouse.move(20, 20);
  await frames();
  const firstLog = await ev(() => {
    window.__markTexts.length = 0; __tmw.Render.draw();
    return { items: window.__markTexts.filter(x => x.canvas === 'map-canvas'), styles: __tmw.Render.DAMAGE_MARK_STYLES, hit: __tmw.Render.HIT_MARK_STYLES };
  });
  const textsOf = items => items.map(x => x.text);
  const hitItem = firstLog.items.find(x => x.text === 'HIT!'), missItem = firstLog.items.find(x => x.text === 'MISS');
  const positives = firstLog.items.filter(x => x.text === '-8'), zeroItem = firstLog.items.find(x => x.text === 'ZERO');
  check(textsOf(firstLog.items).filter(t => t === '-8').length === 2 && textsOf(firstLog.items).filter(t => t === 'ZERO').length === 1
    && hitItem && missItem && zeroItem, '主画布同时画出一枚 HIT!、一枚 MISS、两枚 -8 与一枚 ZERO，互不覆盖');
  check(firstLog.items.filter(x => x.text === '-8').every(x => x.fill === firstLog.styles.damage.ink && x.font.includes('800') && x.baseline === 'middle')
    && zeroItem.fill === firstLog.styles.zero.ink && firstLog.styles.damage.fill !== firstLog.styles.zero.fill
    && firstLog.styles.damage.fill !== firstLog.hit.hit.fill && firstLog.styles.damage.fill !== firstLog.hit.miss.fill
    && firstLog.styles.zero.fill !== firstLog.hit.hit.fill && firstLog.styles.zero.fill !== firstLog.hit.miss.fill,
    '伤害用琥珀底、ZERO 用中性蓝灰底，均加粗描边并与 HIT! 绿 / MISS 红区分');
  const xOf = async id => ev(id => __tmw.findToken(id).base.x, id);
  const x1 = await xOf(ids[0]), x2 = await xOf(ids[1]);
  const p1 = positives.find(x => Math.abs(x.x - x1) < 0.01);
  const p2 = positives.find(x => Math.abs(x.x - x2) < 0.01);
  check(hitItem && p1 && Math.abs(hitItem.x - p1.x) < 0.01 && Math.abs(hitItem.y - p1.y) > 6 && missItem && p2 && Math.abs(missItem.x - p2.x) < 0.01 && Math.abs(missItem.y - p2.y) > 6,
    '同一棋子同时有命中与伤害标记时上下错开，两枚文字均完整显示');
  check((await colorCount(ids[0], firstLog.styles.damage.fill, false)) > 0 && (await colorCount(ids[2], firstLog.styles.zero.fill, false)) > 0,
    '主画布实测出现伤害琥珀底与 ZERO 蓝灰底的填充像素');
  const shotFirst = await ev(async () => {
    const A = __tmw;
    window.__markTexts.length = 0;
    const plan = A.Render.capturePlan(), r = await A.Render.renderCapture(plan);
    A._lastCaptureCanvas = r.canvas; A._lastCapturePlan = r.plan;
    return { texts: window.__markTexts.filter(x => x.canvas === 'offscreen').map(x => x.text).sort() };
  });
  const shotDamage = await colorCount(ids[0], firstLog.styles.damage.fill, true), shotZero = await colorCount(ids[2], firstLog.styles.zero.fill, true);
  check(shotFirst.texts.join('|').split('|').filter(t => t === '-8').length === 2 && shotFirst.texts.includes('ZERO') && shotFirst.texts.includes('HIT!') && shotFirst.texts.includes('MISS')
    && shotDamage > 0 && shotZero > 0, '整场截图保留 HIT!、MISS、-N 与 ZERO 的文本和实际底色，伤害标记是持久显示层');

  // 标记保存的是判定当时算好的最终伤害；之后改抗性不会追溯重算。
  await ev(id => __tmw.actions.setTokenField(id, 'resFire', 100), ids[0]);
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 8, '丙': 0, '丁': null })
    && (await historyInfo()).label === '修改火焰抗性',
    '把甲的火焰抗性从 2 改成 100 后，已挂起的 -8 不追溯重算，仍是原判定结果');
  await page.click('#btn-undo');
  await frames();
  check((await ev(id => __tmw.findToken(id).data.resFire, ids[0])) === 2
    && JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 8, '丙': 0, '丁': null }),
    '撤销抗性修改后火焰抗性回到 2，伤害标记仍保持 -8 / -8 / ZERO，没有产生额外的伤害历史');

  await prepareDamage(10, 'fire', 'cold', 3);
  await clearToasts();
  await clickMap(center.mx, center.my);
  dm = await marks();
  check(JSON.stringify(dm) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': null }) && (await toastText()).includes('3 枚共 23 点待处理伤害'),
    '双属性取较小的有符号抗性：甲 min(2,5)=2 → 8，乙 min(2,-3)=-3 → 13，丙 min(10,8)=8 → 2（不是相加或平均）');
  check(await withoutMarks() === beforeJudgeData && JSON.stringify(await hitMarks()) === JSON.stringify(beforeJudgeHit),
    '双属性判定同样不扣血、不改抗性，HIT! / MISS 保持不变');
  await prepareDamage(20, 'fire', '', 1);
  await clickMap(far.mx, far.my);
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 }),
    '换到远处丁单独判 20 点：丁被标记，范围外甲、乙、丙的旧伤害保留，未累加');
  const histBeforeSame = await historyInfo();
  await prepareDamage(10, 'fire', 'cold', 3);
  await clickMap(center.mx, center.my);
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 })
    && JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeSame),
    '同样参数再判一次结果不变，不新增历史也不累加');

  // 无效输入只提示，不覆盖任何已有伤害标记。
  await prepareDamage(null, 'fire', '', 3);
  await clearToasts(); await clickMap(center.mx, center.my);
  const invalidEmpty = await toastText();
  await valueInput().fill('12.5'); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidDecimal = await toastText();
  await valueInput().fill('-1'); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidNegative = await toastText();
  await prepareDamage(10, '', '', 3); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidMissingType = await toastText();
  await prepareDamage(10, 'fire', 'fire', 3); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidDuplicate = await toastText();
  check(invalidEmpty.includes('非负整数伤害值') && invalidDecimal.includes('非负整数伤害值') && invalidNegative.includes('非负整数伤害值')
    && invalidMissingType.includes('请先选择一种伤害类型') && invalidDuplicate.includes('不能相同'),
    '空值、小数、负数伤害与缺失 / 重复伤害类型分别提示，不进行判定');
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 }) && JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeSame),
    '上述无效点击均不覆盖已有标记，也不新增历史');
  await prepareDamage(999, 'fire', '', 5);
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 }),
    '仅修改伤害值、类型或范围不会自动重判，必须左键点击地图');

  // 撤销 / 重做伤害判定。
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': null }),
    '撤销最近一次实际生效的伤害判定只移除丁的标记，先前范围内的结果保留');
  await page.click('#btn-redo');
  await frames();
  check((await marks())['丁'] === 20, '重做后丁的 -20 恢复');

  // ---------------------------------------------------------------
  step('清除伤害标记与处理伤害：只扣 HP、批量历史、完全不扣血 / 不动命中');
  const hpBeforeProcess = await ev(() => __tmw.scene().tokens.map(t => t.data.hpCurrent));
  const hitBeforeClear = await hitMarks();
  const histBeforeHitClear = await historyInfo();
  const hitClear = await ev(() => __tmw.actions.clearHitMarks());
  check(hitClear.cleared === 2 && Object.values(await hitMarks()).every(v => v === null)
    && JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 })
    && (await historyInfo()).undo === histBeforeHitClear.undo + 1,
    '清除命中标记只清除 HIT! / MISS，四枚棋子的待处理伤害原封不动');
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await hitMarks()) === JSON.stringify(hitBeforeClear), '撤销清除命中后 HIT! / MISS 恢复；伤害从未被改动');
  const histBeforeClear = await historyInfo();
  await clearToasts();
  await page.locator('#btn-clear-damage-marks').click();
  await frames();
  hist = await historyInfo();
  check(Object.values(await marks()).every(v => v === null) && hist.undo === histBeforeClear.undo + 1 && hist.label === '清除伤害标记'
    && (await toastText()).includes('4 枚棋子的伤害标记，生命值、护盾与装甲均未改动')
    && JSON.stringify(await ev(() => __tmw.scene().tokens.map(t => t.data.hpCurrent))) === JSON.stringify(hpBeforeProcess)
    && JSON.stringify(await hitMarks()) === JSON.stringify(hitBeforeClear),
    '“清除伤害标记”一次清除当前场景全部四枚伤害标记，不扣 HP，也不动已恢复的 HIT! / MISS，记为一条可撤销历史');
  await clearToasts();
  await page.locator('#btn-clear-damage-marks').click();
  await frames();
  check((await toastText()).includes('当前场景没有伤害标记') && (await historyInfo()).undo === hist.undo, '没有伤害标记时再点清除只提示，不新增历史');
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 }),
    '撤销清除伤害标记后，四枚不同数额的标记全部恢复');
  await page.click('#btn-redo');
  await frames();
  check(Object.values(await marks()).every(v => v === null), '重做清除后再次全部为空');
  await page.click('#btn-undo');
  await frames();

  const histBeforeApply = await historyInfo();
  const noMarkData = await withoutMarks();
  await clearToasts();
  await page.locator('#btn-apply-damage').click();
  await frames();
  hist = await historyInfo();
  const applied = await ev(ids => {
    const A = __tmw, s = A.scene();
    return s.tokens.map(t => ({ name: t.base.name, hp: t.data.hpCurrent, mark: t.data.damageMark, hit: t.data.hitMark,
      dead: A.isDead(t), downed: A.isDowned(t), mp: t.data.mpCurrent, sp: t.data.spCurrent, status: t.data.status,
      res: A.Schema.RESISTANCE_TYPES.map(r => t.data[r.field]) }));
  }, ids);
  check(applied.map(t => t.hp).join('/') === '2/-8/-1/-11' && applied.every(t => t.mark === null)
    && hist.label === '处理伤害' && hist.undo === histBeforeApply.undo + 1 && (await toastText()).includes('已处理 4 枚棋子：生命值扣除 43 点'),
    '“处理伤害”从当前生命值分别扣除 8 / 13 / 2 / 20 得 2 / -8 / -1 / -11，清除全部伤害标记并记一条“处理伤害”');
  check(applied.every(t => t.hit === hitBeforeClear[t.name]) && applied[0].mp === 4 && applied[0].sp === 3 && applied[0].status === '原有状态'
    && JSON.stringify(applied[0].res) === JSON.stringify([4, 0, 2, 5, -3, 0, 0, 0, 0]),
    '处理伤害只改当前生命值与伤害标记：MP / SP、抗性、状态及 HIT! / MISS 全部保留');
  check(applied[1].dead && applied[1].downed && !applied[0].dead && !applied[0].downed && applied[3].dead,
    '扣成负数沿用现有死阈：乙与丁越过死阈死亡，甲（2/20）仍在阈值之上');
  await page.click('#btn-undo');
  await frames();
  const undoneApply = await ev(() => __tmw.scene().tokens.map(t => ({ hp: t.data.hpCurrent, mark: t.data.damageMark, hit: t.data.hitMark })));
  check(undoneApply.map(t => t.hp).join('/') === '10/5/1/9' && undoneApply.map(t => t.mark).join('/') === '8/13/2/20'
    && JSON.stringify(undoneApply.map(t => t.hit)) === JSON.stringify(['hit', 'miss', null, null]),
    '撤销“处理伤害”同时恢复全部 HP 与待处理伤害标记');
  await page.click('#btn-redo');
  await frames();
  check((await ev(() => __tmw.scene().tokens.map(t => t.data.hpCurrent))).join('/') === '2/-8/-1/-11'
    && Object.values(await marks()).every(v => v === null), '重做“处理伤害”再次应用同一批扣血并清除标记');
  const histAfterApply = await historyInfo();
  await clearToasts();
  await page.locator('#btn-apply-damage').click();
  await frames();
  check((await toastText()).includes('当前场景没有待处理的伤害标记') && (await historyInfo()).undo === histAfterApply.undo,
    '没有待处理伤害时点击处理只提示，不新增历史、不改任何数值');
  await page.click('#btn-undo');
  await frames();

  // ---------------------------------------------------------------
  step('忽视抗性：可选开关与数值框、正抗性下调到 0 为止、拒绝负值、双属性与有效池聚合');
  {
    await newProject();
    const ignIds = await addTokens([
      { name: '高抗', col: 4, row: 3, hpCurrent: 20, hpMax: 20, resFire: 10, resCold: 3 },
      { name: '低抗', col: 3, row: 3, hpCurrent: 20, hpMax: 20, resFire: 3, resCold: 8 },
      { name: '无抗', col: 5, row: 3, hpCurrent: 20, hpMax: 20 },
      { name: '弱抗', col: 4, row: 4, hpCurrent: 20, hpMax: 20, resFire: -3, resCold: 5 },
      { name: '远处', col: 9, row: 8, hpCurrent: 20, hpMax: 20, resFire: 6 }
    ]);
    const ignG = await ev(() => Object.assign({}, __tmw.scene().grid));
    const ignCenter = { mx: ignG.offsetX + 4.5 * ignG.size, my: ignG.offsetY + 3.5 * ignG.size };
    const ignBefore = await withoutMarks();
    const ignPlain = { '高抗': 0, '低抗': 7, '无抗': 10, '弱抗': 13, '远处': null };

    await prepareDamage(10, 'fire', '', 3, false, 5);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify(ignPlain) && (await ev(() => __tmw.state.ui.damageIgnoreValue)) === 5,
      '未勾选“忽视抗性”时即使数值框填了 5 也不生效：10 点火焰按原抗性 10 / 3 / 0 / −3 得 0 / 7 / 10 / 13，范围外远处仍为空');

    await prepareDamage(10, 'fire', '', 3, true, 4);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 4, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null })
      && (await toastText()).includes('本次忽视抗性 4'),
      '勾选并填 4 后：火焰 10→6 得 4；3 被降到 0 不再继续降成 −1，得 10；原本无抗性仍是 0 得 10；弱点 −3 保持原样得 13');
    check(await withoutMarks() === ignBefore,
      '忽视抗性只改变本次判定的待处理值：棋子的本体抗性、生命值和 HP / MP / 其它数据都不被改写');

    await prepareDamage(10, 'fire', '', 3, true, 20);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 10, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null }),
      '忽视值 20 大于高抗的 10 时抗性只降到 0（伤害 10 而不是 20），大于无抗性的 0 时也不会变成负抗性');

    await prepareDamage(10, 'fire', '', 3, true, null);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignEmpty = await marks();
    await prepareDamage(10, 'fire', '', 3, true, 0);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignZero = await marks();
    check(JSON.stringify(ignEmpty) === JSON.stringify(ignPlain) && JSON.stringify(ignZero) === JSON.stringify(ignPlain),
      '勾选但数值留空或填 0 时等同不忽视，伤害结果与未勾选时一致');

    const ignHistBeforeInvalid = await historyInfo();
    await prepareDamage(10, 'fire', '', 3, true, -1);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    const ignNegToast = await toastText();
    await prepareDamage(10, 'fire', '', 3, true, 2.5);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    const ignDecToast = await toastText();
    check(ignNegToast.includes('忽视抗性值必须填写非负整数') && ignDecToast.includes('忽视抗性值必须填写非负整数')
      && JSON.stringify(await marks()) === JSON.stringify(ignPlain) && JSON.stringify(await historyInfo()) === JSON.stringify(ignHistBeforeInvalid),
      '勾选后填负数 −1 或小数 2.5 都被拒绝并提示“忽视抗性值必须填写非负整数”，不覆盖旧标记、不新增历史');
    const ignApiInvalid = await ev(() => {
      const A = __tmw, g = A.scene().grid, sq = A.Tools.hitSquare(A.scene(), 3, g.offsetX + 4.5 * g.size, g.offsetY + 3.5 * g.size);
      return [-1, 0.5, NaN, Infinity, '3'].map(v => { const r = A.actions.judgeDamage(10, ['fire'], sq, v); return r.ok + ':' + r.reason; });
    });
    check(ignApiInvalid.every(s => s === 'false:invalid-ignore') && JSON.stringify(await marks()) === JSON.stringify(ignPlain),
      '动作层同样只接受非负安全整数：负数、小数、NaN、Infinity 与字符串都返回 invalid-ignore，不改任何标记');
    const ignHelper = await ev(() => {
      const f = __tmw.Schema.resistanceAfterIgnore;
      return [f(10, 4), f(3, 4), f(0, 4), f(-3, 4), f(10, 0), f(10, null), f(-3, 0), f(-3, 99)].join('/');
    });
    check(ignHelper === '6/0/0/-3/10/10/-3/-3',
      '忽视抗性的纯计算规则：正抗性减到 0 为止，无抗性与负抗性不变成负数；未填忽视值（0 / null）时原样返回原有符号（含弱点）');
    const ignRoundTrip = await ev(() => {
      const r = __tmw.actions.judgeDamage(10, ['fire'], __tmw.Tools.hitSquare(__tmw.scene(), 3, 0, 0), undefined);
      return r.ignoreResistance;
    });
    check(ignRoundTrip === 0, '省略第 4 个参数调用旧接口时忽视抗性按 0 处理，已有调用方式保持兼容');

    await prepareDamage(10, 'fire', 'cold', 3, false, 0);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 7, '低抗': 7, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性未忽视时仍取较小的有符号有效抗性：高抗 min(10,3)=3 → 7，低抗 min(3,8)=3 → 7，弱抗 min(−3,5)=−3 → 13');
    await prepareDamage(10, 'fire', 'cold', 3, true, 2);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 9, '低抗': 9, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性各自先减忽视值再取较小值：火焰 10−2=8 与寒冷 3−2=1 取 1 → 9；另一枚 3−2=1 与 8−2=6 取 1 → 9，都不是相加或平均');
    await prepareDamage(10, 'fire', 'cold', 3, true, 4);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 10, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性的两种抗性都被忽视到 0 时待处理值为原伤害 10；弱点仍不被放大，保持 13');

    const poolIgnId = (await addTokens([{ name: '池抗', col: 5, row: 4, hpCurrent: 30, hpMax: 30, resFire: 2 }]))[0];
    await ev(id => {
      const A = __tmw, s = A.Schema.defaultPoolResistances(), a = A.Schema.defaultPoolResistances();
      s.fire = 4; a.fire = 3;
      A.actions.updateToken(id, 'data', { shieldCurrent: 10, armorCurrent: 5, shieldResistances: s, armorResistances: a }, '测试准备');
    }, poolIgnId);
    await prepareDamage(10, 'fire', '', 3, true, 4);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignPoolState = await ev(id => {
      const A = __tmw, t = A.findToken(id), d = t.data;
      return { mark: d.damageMark, hp: d.hpCurrent, shield: d.shieldCurrent, armor: d.armorCurrent,
        shieldFire: d.shieldResistances.fire, armorFire: d.armorResistances.fire, baseFire: d.resFire, effective: A.Schema.effectiveResistance(t, 'fire') };
    }, poolIgnId);
    check(ignPoolState.mark === 5 && ignPoolState.hp === 30 && ignPoolState.shield === 10 && ignPoolState.armor === 5
      && ignPoolState.shieldFire === 4 && ignPoolState.armorFire === 3 && ignPoolState.baseFire === 2 && ignPoolState.effective === 9,
      '多个来源的有效抗性先聚合（本体 2＋护盾 4＋装甲 3＝9）再减忽视 4 得 5 → 10 点火焰挂起 5；棋子抗性、护盾 / 装甲余额与附带抗性原样保留');
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 4, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null, '池抗': 5 }),
      '新增的池抗棋子与范围内其他棋子一起按各自的最终抗性计算，范围外远处仍不参与');
    await prepareDamage(10, 'fire', '', 3, true, 20);
    await clickMap(ignCenter.mx, ignCenter.my);
    check((await marks())['池抗'] === 10, '忽视 20 超过聚合后的有效抗性 9 时，池抗棋子的抗性也只降到 0，挂起原伤害 10');

    await prepareDamage(10, 'fire', '', 3, true, 4);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignFrozenMarks = await marks();
    await prepareDamage(10, 'fire', '', 3, false, 0);   // 判定后改工具参数：只改临时参数，不点击，不重算旧标记
    check(JSON.stringify(await marks()) === JSON.stringify(ignFrozenMarks) && ignFrozenMarks['高抗'] === 4 && ignFrozenMarks['池抗'] === 5,
      '忽视抗性在点击判定时计入并冻结：之后取消勾选或改数值不会追溯重算已有伤害标记');
    await page.locator('#btn-apply-damage').click();
    await frames();
    const ignProcessed = await ev(() => __tmw.scene().tokens.map(t => ({ name: t.base.name, hp: t.data.hpCurrent, mark: t.data.damageMark, shield: t.data.shieldCurrent, armor: t.data.armorCurrent })));
    const ignBy = {}; ignProcessed.forEach(t => { ignBy[t.name] = t; });
    check(ignBy['高抗'].hp === 16 && ignBy['低抗'].hp === 10 && ignBy['无抗'].hp === 10 && ignBy['弱抗'].hp === 7
      && ignBy['池抗'].hp === 30 && ignBy['池抗'].shield === 5 && ignBy['池抗'].armor === 5 && ignProcessed.every(t => t.mark === null),
      '“处理伤害”直接使用冻结的、已计忽视抗性的待处理值：高抗 / 低抗 / 无抗 / 弱抗分别扣 4 / 10 / 10 / 13 点生命值，池抗 5 点由护盾吸收且不重新应用当前抗性或忽视值');
  }

  // 零伤害标记处理：只清除标记，不碰 HP；空 HP 的扣血规则也一并验证。
  await newProject();
  const zeroIds = await addTokens([{ name: '无伤者', col: 3, row: 3, hpCurrent: 7, hpMax: 10, resFire: 10 }, { name: '空血者', col: 7, row: 3, resPhysical: -2 }]);
  await prepareDamage(10, 'fire', '', 1);
  await clickMap(g.offsetX + 3.5 * g.size, g.offsetY + 3.5 * g.size);
  check((await marks())['无伤者'] === 0, '测试准备：抗性 10 抵消 10 点伤害，待处理标记为 0');
  await clearToasts();
  await page.locator('#btn-apply-damage').click();
  await frames();
  check((await ev(id => ({ hp: __tmw.findToken(id).data.hpCurrent, mark: __tmw.findToken(id).data.damageMark }), zeroIds[0])).hp === 7
    && (await marks())['无伤者'] === null && (await toastText()).includes('生命值未扣除'),
    '处理 ZERO 标记只清除标记，7 点生命值保持不变，不把“无伤”当治疗或扣除');
  await prepareDamage(3, 'physical', '', 1);
  await clickMap(g.offsetX + 7.5 * g.size, g.offsetY + 3.5 * g.size);
  check((await marks())['空血者'] === 5, '物理抗性 -2 把 3 点伤害增为 5 点，挂起 -5');
  await page.locator('#btn-apply-damage').click();
  await frames();
  check((await ev(id => __tmw.findToken(id).data.hpCurrent, zeroIds[1])) === -5, '未填写当前生命值的棋子按 0 起扣，-5 后变为 -5');

  // ---------------------------------------------------------------
  step('参与范围与处理范围：锁定的参与，隐藏 / 死亡不参与新判定，残留标记仍可清除 / 处理');
  await newProject();
  const scopeIds = await addTokens([
    { name: '普通', col: 4, row: 4, hpCurrent: 10, hpMax: 10 },
    { name: '锁定', col: 5, row: 4, hpCurrent: 10, hpMax: 10, locked: true },
    { name: '隐藏', col: 4, row: 5, hpCurrent: 10, hpMax: 10, visible: false },
    { name: '死亡', col: 5, row: 5, hpCurrent: -10, hpMax: 10, deathThreshold: 5 },
    { name: '大型', x: g.offsetX + 6.5 * g.size, y: g.offsetY + 4.5 * g.size, sizeCells: 2, hpCurrent: 10, hpMax: 10 }
  ]);
  await prepareDamage(5, 'physical', '', 3);
  await clickMap(g.offsetX + 4.5 * g.size, g.offsetY + 4.5 * g.size);
  dm = await marks();
  check(dm['普通'] === 5 && dm['锁定'] === 5 && dm['大型'] === 5 && dm['隐藏'] === null && dm['死亡'] === null,
    '伤害范围同样按占格交集：未隐藏的锁定棋子参与，2×2 大型棋子只重叠一部分也参与；隐藏和已死亡不参与');
  check((await ev(ids => ids.map(id => __tmw.findToken(id).data.hpCurrent), scopeIds)).join('/') === '10/10/10/-10/10',
    '范围内被标记的普通、锁定、大型棋子并未被立即扣血');
  // 先标上再隐藏 / 死亡，验证清除与处理不会遗留“看不见的欠账”。
  await ev(ids => {
    const A = __tmw;
    A.actions.updateToken(ids[2], 'base', { visible: true }, '准备隐藏前标记');
    A.actions.updateToken(ids[3], 'data', { hpCurrent: 10 }, '准备死亡前标记');
  }, scopeIds);
  await prepareDamage(7, 'fire', '', 5);
  await clickMap(g.offsetX + 4.5 * g.size, g.offsetY + 4.5 * g.size);
  dm = await marks();
  check(dm['隐藏'] === 7 && dm['死亡'] === 7 && dm['普通'] === 7 && dm['锁定'] === 7 && dm['大型'] === 7,
    '先给五枚棋子都挂上 -7，作为隐藏 / 死亡残留标记的准备');
  await ev(ids => {
    const A = __tmw;
    A.actions.updateToken(ids[2], 'base', { visible: false }, '再次隐藏');
    A.actions.updateToken(ids[3], 'data', { hpCurrent: -10 }, '再次死亡');
  }, scopeIds);
  const hpBeforeResidualClear = await ev(ids => ids.map(id => __tmw.findToken(id).data.hpCurrent), scopeIds);
  await page.locator('#btn-clear-damage-marks').click();
  await frames();
  check(Object.values(await marks()).every(v => v === null) && (await ev(ids => ids.map(id => __tmw.findToken(id).data.hpCurrent), scopeIds)).join('/') === hpBeforeResidualClear.join('/'),
    '手动清除伤害会清除当前场景全部标记，包括已隐藏 / 已死亡棋子上的残留，不扣生命值');
  await page.click('#btn-undo');
  await frames();
  check((await marks())['隐藏'] === 7 && (await marks())['死亡'] === 7, '撤销清除后隐藏 / 死亡棋子的残留标记也恢复');
  await page.locator('#btn-apply-damage').click();
  await frames();
  const residual = await ev(ids => ids.map(id => ({ hp: __tmw.findToken(id).data.hpCurrent, mark: __tmw.findToken(id).data.damageMark })), scopeIds);
  check(residual.map(x => x.hp).join('/') === '3/3/3/-17/3' && residual.every(x => x.mark === null),
    '处理伤害包括待处理标记落在隐藏 / 死亡棋子上的残留：它们同样扣 7 点并被清除，不遗留标记');

  // ---------------------------------------------------------------
  step('场景隔离、持久化、复制与导出往返');
  // 上面处理完后恢复一组带伤害标记的状态用于保存，同时加入零伤害便于核对 ZERO 持久化。
  await ev(ids => { const A = __tmw; A.actions.updateToken(ids[0], 'data', { hpCurrent: 10 }, '准备保存'); }, scopeIds);
  await prepareDamage(10, 'fire', '', 1);
  await clickMap(g.offsetX + 4.5 * g.size, g.offsetY + 4.5 * g.size);
  check((await marks())['普通'] === 10, '准备持久化：普通棋子带上 -10 伤害标记');
  const scene1 = await ev(() => __tmw.scene().id);
  const scene2Id = await ev(() => { const A = __tmw; A.actions.addScene(); A.actions.updateGrid({ size: 64, offsetX: 13, offsetY: 7, visible: false }); return A.scene().id; });
  const scene2Token = await ev(() => { const A = __tmw, t = A.actions.addToken({ name: '二场棋子', x: 224, y: 224 }); return t.id; });
  await prepareDamage(4, 'cold', '', 1);
  await clickMap(224, 224);
  const crossBefore = await ev(({ s1, s2 }) => {
    const A = __tmw;
    return { s1: A.project().scenes.find(s => s.id === s1).tokens.map(t => t.data.damageMark), s2: A.project().scenes.find(s => s.id === s2).tokens.map(t => t.data.damageMark) };
  }, { s1: scene1, s2: scene2Id });
  check(crossBefore.s2[0] === 4 && crossBefore.s1[0] === 10, '第二个场景可以独立判定：二场棋子待扣 4，第一场景的标记不受影响');
  await page.locator('#btn-apply-damage').click();
  await frames();
  const crossAfter = await ev(({ s1, s2, id }) => {
    const A = __tmw, p = A.project();
    return { s1: p.scenes.find(s => s.id === s1).tokens.map(t => t.data.damageMark), s2: p.scenes.find(s => s.id === s2).tokens.find(t => t.id === id) };
  }, { s1: scene1, s2: scene2Id, id: scene2Token });
  check(crossAfter.s2.data.damageMark === null && crossAfter.s2.data.hpCurrent === -4 && crossAfter.s1[0] === 10,
    '二场处理扣除当前场景棋子 4 点（空 HP 从 0 到 -4）并清除其标记，第一场景待处理的 -10 保留');
  const s2hp = await ev(id => __tmw.findToken(id).data.hpCurrent, scene2Token);
  check(s2hp === -4, '第二场景处理后的 HP 为 -4');
  await ev(id => { __tmw.project().activeSceneId = id; __tmw.refresh(); }, scene1);
  await frames();
  check((await ev(() => __tmw.scene().tokens.map(t => t.data.damageMark)))[0] === 10, '切回第一场景后原 -10 标记仍在');

  const dup = await ev(id => {
    const A = __tmw, before = A.scene().tokens.length;
    A.actions.duplicateToken(id);
    const copy = A.scene().tokens[before], orig = A.findToken(id);
    return { mark: copy.data.damageMark, origMark: orig.data.damageMark, res: [copy.data.resPhysical, copy.data.resFire], origRes: [orig.data.resPhysical, orig.data.resFire], id: copy.id, origId: orig.id };
  }, scopeIds[0]);
  check(dup.mark === 10 && dup.origMark === 10 && dup.id !== dup.origId && JSON.stringify(dup.res) === JSON.stringify(dup.origRes),
    '创建副本携带独立的伤害标记和抗性快照');
  await ev(({ copy, orig }) => __tmw.actions.updateToken(copy, 'data', { damageMark: 33 }, '测试副本独立'), { copy: dup.id, orig: dup.origId });
  check((await ev(({ copy, orig }) => [__tmw.findToken(copy).data.damageMark, __tmw.findToken(orig).data.damageMark], { copy: dup.id, orig: dup.origId })).join('/') === '33/10',
    '修改副本的伤害标记不会影响原棋子的 10');
  await page.click('#btn-undo');
  await frames();
  const beforeReload = await ev(() => ({
    marks: __tmw.scene().tokens.map(t => [t.base.name, t.data.damageMark]), res: __tmw.scene().tokens.map(t => __tmw.Schema.RESISTANCE_TYPES.map(k => t.data[k.field])),
    hits: __tmw.scene().tokens.map(t => t.data.hitMark)
  }));
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('damage');
  const afterReload = await ev(() => ({
    marks: __tmw.scene().tokens.map(t => [t.base.name, t.data.damageMark]), res: __tmw.scene().tokens.map(t => __tmw.Schema.RESISTANCE_TYPES.map(k => t.data[k.field])),
    hits: __tmw.scene().tokens.map(t => t.data.hitMark),
    params: [__tmw.state.ui.damageValue, __tmw.state.ui.damageType, __tmw.state.ui.damageType2, __tmw.state.ui.damageRange, document.getElementById('damage-value').value]
  }));
  check(JSON.stringify(afterReload.marks) === JSON.stringify(beforeReload.marks) && JSON.stringify(afterReload.res) === JSON.stringify(beforeReload.res)
    && JSON.stringify(afterReload.hits) === JSON.stringify(beforeReload.hits),
    '自动保存并刷新后，伤害标记、抗性、命中标记全部保留');
  check(JSON.stringify(afterReload.params) === JSON.stringify([null, '', '', 1, '']),
    '刷新后伤害判定的伤害值、类型、范围与输入控件恢复默认，标记仍在棋子上');
  const round = await ev(() => {
    const A = __tmw, S = A.Schema, q = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    return q.scenes.find(s => s.id === q.activeSceneId).tokens.map(t => [t.data.damageMark, t.data.hitMark, S.RESISTANCE_TYPES.map(k => t.data[k.field])]);
  });
  const expectedRound = beforeReload.marks.map((m, i) => [m[1], beforeReload.hits[i], beforeReload.res[i]]);
  check(JSON.stringify(round) === JSON.stringify(expectedRound),
    '工程序列化 → 反序列化 → 归一化（导出 / 导入同路径）完整保留伤害标记、命中标记和九项抗性');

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
