// 1.3.0 专项验收：伤害判定工具、伤害队列（首条 + 入队）、处理 / 清除 / 处理明细、九项抗性与角色卡读取。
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
    // 画布徽标文本：HIT! / MISS / -N / ZERO，以及带队列条数的 -N &M / ZERO &M。
    const MARK_TEXT = /^(HIT!|MISS|ZERO( &\d+)?|-\d+( &\d+)?)$/;
    proto.fillText = function (text, x, y, maxWidth) {
      if (typeof text === 'string' && MARK_TEXT.test(text)) {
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
  const queues = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => {
      out[t.base.name] = __tmw.Schema.damageQueueOf(t).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore }));
    });
    return out;
  });
  const rawQueues = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => {
      out[t.base.name] = __tmw.Schema.damageQueueOf(t).map(e => Object.assign({}, e, { types: e.types.slice() }));
    });
    return out;
  });
  const queueLens = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = __tmw.Schema.damageQueueOf(t).length; });
    return out;
  });
  const hitMarks = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = t.data.hitMark; });
    return out;
  });
  const withoutMarks = () => ev(() => JSON.stringify(__tmw.scene().tokens.map(t => {
    const data = Object.assign({}, t.data); delete data.hitMark; delete data.damageMark; delete data.damageQueue;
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
    await typeInput().selectOption(type1);
    await type2Input().selectOption(type2 || '');
    await valueInput().fill(value === null ? '' : String(value));
    await rangeInput().selectOption(String(range || 1));
    await ignoreInput().setChecked(!!ignore);
    await ignoreValueInput().fill(ignoreValue === undefined || ignoreValue === null ? '' : String(ignoreValue));
    // 1.5.1 起参数在切换工具后保留、目标阵营默认“敌人”：判定用例一律显式回到“全部阵营”、不反转、倍率 ×1 / ×1。
    await page.locator('#damage-faction').selectOption('');
    await page.locator('#damage-faction-invert').setChecked(false);
    await setMultiplier('attack', '1');
    await setMultiplier('defense', '1');
    await ev(() => { __tmw.state.ui.damageRounding = 'floor'; });   // 两侧都是整数倍率时取整框收起，直接把隐藏的会话状态归位
    await frames();
  };
  const setMultiplier = async (side, value, custom) => {
    await page.locator('#damage-' + side + '-multiplier').selectOption(value);
    await frames();
    if (value === 'custom' && custom !== undefined) {
      await page.locator('#damage-' + side + '-custom').fill(String(custom));
      await frames();
    }
  };
  const setRounding = async value => { await page.locator('#damage-rounding').selectOption(value); await frames(); };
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
      version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText,
      tools: Array.from(document.querySelectorAll('#tool-buttons .tool-btn')).map(b => ({ id: b.getAttribute('data-tool') || b.getAttribute('data-menu'), text: b.innerText.trim() })),
      damageDef: { label: A.Tools.defs.damage.label, cursor: A.Tools.defs.damage.cursor },
      types: S.RESISTANCE_TYPES.map(t => ({ id: t.id, label: t.label, short: t.short, field: t.field })),
      fields: S.FIELDS.map(f => ({ id: f.id, label: f.label, short: f.short || '', tableGroup: f.tableGroup || '', integer: f.integer === true, defaultValue: f.defaultValue })),
      fresh: Object.assign({}, S.newToken({}).data),
      ui: { resistOpen: A.state.ui.tableResistOpen, manaOpen: A.state.ui.tableManaOpen }
    };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version) && boot.tools.map(t => t.id).join('|') === 'select|pan|shape|terrain|line|fog|indicate|hit|damage'
    && boot.tools[8].text === '伤害' && boot.damageDef.label === '伤害' && boot.damageDef.cursor === 'crosshair',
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
  check(boot.fresh.damageMark === null && boot.fresh.hitMark === null && Array.isArray(boot.fresh.damageQueue) && boot.fresh.damageQueue.length === 0
    && RES_FIELDS.every(k => boot.fresh[k] === 0) && boot.ui.resistOpen === false && boot.ui.manaOpen === false,
    '新棋子的伤害 / 命中标记相互独立且默认为空，伤害队列默认为空数组；九项抗性默认为 0；抗性列与法力 / 精神列默认都折叠');

  await tool('damage');
  const options = await ev(() => {
    const ui = __tmw.state.ui, box = document.getElementById('tool-options');
    const rows = Array.from(box.querySelectorAll(':scope > .tool-options-row'));
    return {
      tool: __tmw.Tools.currentId, value: ui.damageValue, type: ui.damageType, type2: ui.damageType2, range: ui.damageRange,
      input: { id: 'damage-value', type: document.getElementById('damage-value').type, min: document.getElementById('damage-value').getAttribute('min'),
        step: document.getElementById('damage-value').getAttribute('step'), value: document.getElementById('damage-value').value },
      typeOptions: Array.from(document.querySelectorAll('#damage-type option')).map(o => o.value + ':' + o.textContent),
      typeSelected: document.getElementById('damage-type').value,
      type2Options: Array.from(document.querySelectorAll('#damage-type2 option')).map(o => o.value + ':' + o.textContent),
      rangeOptions: Array.from(document.querySelectorAll('#damage-range option')).map(o => o.value + ':' + o.textContent),
      buttons: Array.from(box.querySelectorAll('button')).map(b => b.textContent),
      twoRows: box.classList.contains('two-rows'),
      rowCount: rows.length,
      rows: rows.map(r => ({
        hint: !!r.querySelector('.hint'),
        controls: Array.from(r.querySelectorAll('input, select, button')).map(el => el.id || el.textContent.trim()),
        faction: !!r.querySelector('.faction-filter-group'),
        ignoreGroup: !!r.querySelector('.damage-ignore-group')
      })),
      break: !!box.querySelector('.tool-options-break'),
      ignore: (function () {
        const c = document.getElementById('damage-ignore'), v = document.getElementById('damage-ignore-value');
        return c && v ? { type: c.type, checked: c.checked, value: v.value, numType: v.type, min: v.getAttribute('min'), step: v.getAttribute('step'), aria: v.getAttribute('aria-label'), inBox: box.contains(c) && box.contains(v) } : null;
      })(),
      hint: box.querySelector('.hint') ? box.querySelector('.hint').textContent : '',
      filter: (function () {
        const s = document.getElementById('damage-faction'), c = document.getElementById('damage-faction-invert');
        return s && c ? { label: s.previousElementSibling ? s.previousElementSibling.textContent : '',
          options: Array.from(s.querySelectorAll('option')).map(o => o.value + ':' + o.textContent), value: s.value, checked: c.checked,
          inBox: box.contains(s) && box.contains(c), group: !!s.closest('.faction-filter-group') } : null;
      })(),
      overflow: box.scrollWidth > box.clientWidth + 1,
      optionsTop: box.getBoundingClientRect().top, topbarBottom: document.getElementById('topbar').getBoundingClientRect().bottom,
      optionsHeight: Math.round(box.getBoundingClientRect().height)
    };
  });
  // 工具说明已从工具选项条移到顶栏按钮的悬停气泡：悬停“伤害”按钮即出现
  await page.locator('#tool-buttons .tool-btn[data-tool="damage"]').hover();
  await page.locator('#tip-root .tip').waitFor({ state: 'visible' });
  const damageTip = await ev(() => {
    const tip = document.querySelector('#tip-root .tip');
    return { title: (tip.querySelector('.tip-title') || {}).textContent || '', body: Array.from(tip.querySelectorAll('.tip-line')).map(x => x.textContent).join('\n') };
  });
  check(options.tool === 'damage' && options.value === null && options.type === 'physical' && options.type2 === '' && options.range === 1
    && options.input.type === 'number' && options.input.min === '0' && options.input.step === '1' && options.input.value === '',
    '选中伤害判定后：伤害值为空、类型默认“物理（甲）”、第二类型“无”、范围 1，伤害值输入从空开始，step=1 且不接受负步进');
  check(options.typeOptions.join('|') === 'physical:物理（甲）|magic:法术（法）|fire:火焰（火）|cold:寒冷（冰）|lightning:雷电（雷）|radiant:光耀（光）|necrotic:暗蚀（暗）|acid:酸（酸）|poison:毒（毒）'
    && options.typeSelected === 'physical' && options.type2Options[0] === ':无（单属性）' && options.type2Options.length === 10,
    '类型下拉已取消“请选择”：直接列出九种类型并默认选中“物理（甲）”；第二个类型默认“无（单属性）”且可任选一种不同属性');
  check(options.rangeOptions.join('|') === '1:1 格|2:2 格|3:3 格|4:4 格|5:5 格'
    && JSON.stringify(options.buttons) === JSON.stringify(['处理伤害', '清除伤害标记', '处理明细', '退出伤害工具'])
    && options.optionsTop >= options.topbarBottom - 1,
    '范围仍是 1～5 格；按钮依次为处理伤害、清除伤害标记、处理明细、退出伤害工具');
  check(options.twoRows && options.rowCount === 2 && !options.break
    && JSON.stringify(options.rows[0].controls) === JSON.stringify(['damage-initiator', 'damage-value', 'damage-type', 'damage-type2', 'damage-range'])
    && !options.rows[0].hint && !options.rows[0].faction && !options.rows[0].ignoreGroup
    && JSON.stringify(options.rows[1].controls) === JSON.stringify(['damage-faction', 'damage-faction-invert',
      'damage-attack-multiplier', 'damage-defense-multiplier', 'damage-ignore', 'damage-ignore-value',
      'btn-apply-damage', 'btn-clear-damage-marks', 'btn-damage-detail', '退出伤害工具'])
    && !options.rows[1].hint && options.rows[1].faction && options.rows[1].ignoreGroup,
    '伤害工具条固定两行且不含提示语：第一行是发起者 + 伤害值 / 类型 / 第二类型 / 范围，第二行依次是阵营过滤器、两个倍率、忽视抗性与四个按钮；旧 .tool-options-break 已不存在');
  check(options.ignore && options.ignore.type === 'checkbox' && options.ignore.checked === false && options.ignore.numType === 'number'
    && options.ignore.min === '0' && options.ignore.step === '1' && options.ignore.value === '' && options.ignore.aria === '忽视抗性值' && options.ignore.inBox
    && options.hint === '' && damageTip.title === '伤害'
    && damageTip.body === '填值选类型点地图，目标阵营默认“敌人”；已有首条则入队；处理时先扣首条，再按当时抗性逐条结算。',
    '伤害工具条提供默认不勾选的“忽视抗性”复选框和对应的非负整数数值框（初始为空、step=1）；选项条里不再有提示语，顶栏“伤害”按钮的悬停气泡说明目标阵营默认“敌人”与“已有首条则入队；处理时先扣首条，再按当时抗性逐条结算”');
  check(options.filter && options.filter.label === '目标阵营' && options.filter.value === 'fac_enemy' && options.filter.checked === false && options.filter.inBox && options.filter.group
    && options.filter.options.join('|') === ':全部阵营|fac_none:无|fac_ally:盟友|fac_enemy:敌人|fac_third:第三方',
    '伤害工具条的“目标阵营”下拉框默认“敌人”（仍可选“全部阵营”不过滤）并列出四个内置阵营，“反转”复选框默认不勾选');
  check(options.optionsHeight < 100 && options.rowCount === 2 && !options.overflow,
    '1440×900 下伤害工具条分成两行：第一行是判定参数，第二行是阵营过滤器、忽视抗性、处理 / 清除与退出（高 ' + options.optionsHeight + 'px），不横向溢出');
  await page.setViewportSize({ width: 1920, height: 900 });
  await frames();
  const wide = await ev(() => {
    const box = document.getElementById('tool-options');
    return { height: Math.round(box.getBoundingClientRect().height), overflow: box.scrollWidth > box.clientWidth + 1,
      twoRows: box.classList.contains('two-rows'), rows: box.querySelectorAll(':scope > .tool-options-row').length,
      breakShown: !!box.querySelector('.tool-options-break') };
  });
  check(wide.twoRows && wide.rows === 2 && !wide.overflow && !wide.breakShown && wide.height === options.optionsHeight,
    '宽屏（1920×900）下伤害工具条仍是固定两行（高 ' + wide.height + 'px，不随宽度合并成单行），不横向溢出');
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
  check(folded.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && folded.resInputs === 0 && folded.btn.includes('展开抗性列') && folded.expanded === 'false',
    '默认折叠时不渲染九项本体抗性的表头和输入框，也不占列宽：护盾 / 装甲余额两列始终显示，共 11 列');
  check(folded.right.length === 9 && folded.right.join('、') === '物理抗性、法术抗性、火焰抗性、寒冷抗性、雷电抗性、光耀抗性、暗蚀抗性、酸抗性、毒抗性',
    '右侧面板仍列出九项抗性的完整名称输入框');
  const compact = await ev(() => {
    const A = __tmw, table = document.querySelector('#bottom-body table.data');
    const ths = Array.from(table.querySelectorAll('thead th'));
    const byField = id => ths.find(t => t.dataset.field === id);
    const width = id => +byField(id).getBoundingClientRect().width.toFixed(2);
    const numeric = ['initiative', 'hpCurrent', 'hpMax', 'shieldCurrent', 'armorCurrent', 'evasion'];
    const inputs = Array.from(table.querySelectorAll('tbody tr:first-child input.table-four-digits'));
    const sample = inputs[0], cs = getComputedStyle(sample);
    const span = document.createElement('span');
    span.style.cssText = 'position:absolute;visibility:hidden;font:' + cs.font + ';letter-spacing:' + cs.letterSpacing;
    span.textContent = '0000';
    document.body.appendChild(span);
    const fourCh = +span.getBoundingClientRect().width.toFixed(2);
    span.remove();
    return {
      numeric: numeric,
      header: byField('initiative').textContent, headerTitle: byField('initiative').title,
      rightLabel: Array.from(document.querySelectorAll('#right .field-label')).some(x => x.textContent === '先攻值'),
      inputIds: inputs.map(i => i.dataset.field),
      sizes: inputs.map(i => i.size), hasMaxlength: inputs.some(i => i.hasAttribute('maxlength')),
      inputWidths: inputs.map(i => +i.getBoundingClientRect().width.toFixed(2)), fourCh: fourCh,
      numericWidths: numeric.map(width), statusWidth: width('status'), nameWidth: width('name'),
      declared: numeric.map(id => A.Schema.FIELD_MAP[id].tableWidth), statusDeclared: A.Schema.FIELD_MAP.status.tableWidth,
      configured: A.UI.TABLE_FOUR_DIGIT_FIELDS.slice()
    };
  });
  check(compact.header === '先攻' && compact.headerTitle === '先攻值' && compact.rightLabel,
    '数据表把“先攻值”表头显示为“先攻”，悬浮仍可看到完整名称，右侧面板仍叫“先攻值”');
  check(compact.configured.join('|') === 'initiative|hpCurrent|hpMax|shieldCurrent|armorCurrent|mpCurrent|mpMax|spCurrent|spMax|evasion'
    && compact.inputIds.join('|') === compact.numeric.join('|') && compact.sizes.every(s => s === 4) && !compact.hasMaxlength
    && compact.inputWidths.every(w => Math.abs(w - (compact.fourCh + 14)) <= 1),
    '先攻到回避的十个数值字段按四位数字宽度显示（默认可见六个，size=4、不限制实际输入位数）：实测四位宽 ' + compact.fourCh + 'px，输入框 ' + compact.inputWidths.join(' / ') + 'px');
  const savedDeclared = 32.3 - compact.declared.reduce((sum, w) => sum + parseFloat(w), 0);
  check(compact.declared.every(w => w === '4.7%') && compact.statusDeclared === '14.5%' && Math.abs(savedDeclared - 4.1) < 1e-9
    && compact.numericWidths.every(w => w < 54) && compact.statusWidth > compact.nameWidth + 25,
    '数值列的列宽同步收窄（' + compact.numericWidths.join(' / ') + 'px），省下的 ' + savedDeclared.toFixed(1) + '% 全部给“状态/备注”列（' + compact.statusWidth + 'px，较宽于名称列）');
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
    && unfolded.heads.map(x => x.text).join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|甲|法|火|冰|雷|光|暗|酸|毒|状态/备注|排序|操作' && unfolded.resInputs === unfolded.rows * 9,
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
  check(allCols.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|甲|法|火|冰|雷|光|暗|酸|毒|状态/备注|排序|操作' && allCols.heads.length === 24,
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
  step('工具预览、参数临时状态、切换工具后保留与刷新复位');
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
  // 自动保存只刷新 project.updatedAt，它不属于悬浮 / 改范围写入的内容，比较前去掉（与 distance / initiator 套件一致）
  const before = await ev(() => ({ hist: JSON.stringify({ u: __tmw.History.undoStack.length, r: __tmw.History.redoStack.length }), proj: JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })) }));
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
  const afterPreview = await ev(() => ({ hist: JSON.stringify({ u: __tmw.History.undoStack.length, r: __tmw.History.redoStack.length }), proj: JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })) }));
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
  const keptReselect = await ev(() => ({ ui: [__tmw.state.ui.damageValue, __tmw.state.ui.damageType, __tmw.state.ui.damageType2, __tmw.state.ui.damageRange],
    dom: [document.getElementById('damage-value').value, document.getElementById('damage-type').value, document.getElementById('damage-type2').value, document.getElementById('damage-range').value],
    ignUi: [__tmw.state.ui.damageIgnore, __tmw.state.ui.damageIgnoreValue], ignDom: [document.getElementById('damage-ignore').checked, document.getElementById('damage-ignore-value').value],
    facUi: [__tmw.state.ui.damageFaction, __tmw.state.ui.damageFactionInvert], facDom: [document.getElementById('damage-faction').value, document.getElementById('damage-faction-invert').checked],
    cursor: __tmw.Tools.state.cursor }));
  check(JSON.stringify(keptReselect.ui) === JSON.stringify([17, 'fire', 'cold', 5]) && JSON.stringify(keptReselect.dom) === JSON.stringify(['17', 'fire', 'cold', '5']) && keptReselect.cursor === null,
    '切换到其他工具再回到伤害判定：伤害值、两种类型、范围原样保留，只有悬浮位置清除');
  check(JSON.stringify(keptReselect.ignUi) === JSON.stringify([true, 7]) && JSON.stringify(keptReselect.ignDom) === JSON.stringify([true, '7']),
    '重新进入伤害工具时，忽视抗性的勾选与数值同样保留');
  check(JSON.stringify(keptReselect.facUi) === JSON.stringify(['fac_enemy', true]) && JSON.stringify(keptReselect.facDom) === JSON.stringify(['fac_enemy', true]),
    '重新进入伤害工具时，阵营过滤器仍是“敌人”＋“反转”，没有被重置');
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
  check(JSON.stringify(resetReload.ui) === JSON.stringify([null, 'physical', '', 1]) && JSON.stringify(resetReload.dom) === JSON.stringify(['', 'physical', '', '1']),
    '刷新页面后伤害判定参数才回到默认（伤害值空、类型“物理（甲）”、范围 1）；它们不随工程保存');
  check(JSON.stringify(resetReload.ignUi) === JSON.stringify([false, null]) && JSON.stringify(resetReload.ignDom) === JSON.stringify([false, '']),
    '刷新后忽视抗性的勾选与数值同样复位，不随工程保存或导出');
  check(JSON.stringify(resetReload.facUi) === JSON.stringify(['fac_enemy', false]) && JSON.stringify(resetReload.facDom) === JSON.stringify(['fac_enemy', false]),
    '刷新后阵营过滤器回到默认“敌人”、不反转，不随工程保存或导出');

  // ---------------------------------------------------------------
  step('判定：首条按当时抗性冻结、双属性取较小值、范围外不受影响');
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
  check(JSON.stringify(await queueLens()) === JSON.stringify({ '甲': 0, '乙': 0, '丙': 0, '丁': 0 }),
    '首次判定只写首条：三枚棋子的伤害队列都还是空的');
  check(hist.undo === histBeforeJudge.undo + 1 && hist.label === '伤害判定'
    && (await toastText()).includes('伤害判定：新增首条 3 枚，2 枚共 16 点待处理伤害，1 枚 ZERO（抗性后无伤害）'),
    '一次判定只记一条“伤害判定”，提示按“新增首条”计数并区分实际伤害与 ZERO（两枚共 16 点、一枚无伤）');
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

  // 撤销上一次判定后三枚棋子重新回到“没有首条”，这样才能验证双属性写首条时的取较小值。
  await page.click('#btn-undo');
  await frames();
  check(Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0),
    '撤销这次判定后甲、乙、丙的首条全部清空（准备验证双属性首条）');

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
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 })
    && JSON.stringify(await queueLens()) === JSON.stringify({ '甲': 0, '乙': 0, '丙': 0, '丁': 0 }),
    '换到远处丁单独判 20 点：丁被标记，范围外甲、乙、丙的首条原样保留，既不覆盖也不入队');

  // 已有首条的棋子再次判定：不再覆盖首条，而是把原始值 + 类型 + 本次忽视抗性追加到队尾。
  const histBeforeQueue = await historyInfo();
  await prepareDamage(10, 'fire', 'cold', 3);
  await clearToasts();
  await clickMap(center.mx, center.my);
  const queuedOnce = await queues();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 })
    && JSON.stringify(queuedOnce) === JSON.stringify({
      '甲': [{ value: 10, types: ['fire', 'cold'], ignore: 0 }],
      '乙': [{ value: 10, types: ['fire', 'cold'], ignore: 0 }],
      '丙': [{ value: 10, types: ['fire', 'cold'], ignore: 0 }],
      '丁': [] })
    && (await historyInfo()).undo === histBeforeQueue.undo + 1
    && (await toastText()).includes('伤害判定：入队 3 枚（原始伤害合计 30，处理时才算抗性）'),
    '同样参数再判一次：首条 8 / 13 / 2 / 20 原样保留，三枚范围内棋子各入队一条 { 原始值 10、火焰＋寒冷、忽视 0 }，记一条“伤害判定”');

  // 无效输入只提示，不覆盖任何已有首条，也不入队。
  const histBeforeInvalid = await historyInfo();
  const dataBeforeInvalid = JSON.stringify({ m: await marks(), q: await queues() });
  await prepareDamage(null, 'fire', '', 3);
  await clearToasts(); await clickMap(center.mx, center.my);
  const invalidEmpty = await toastText();
  await valueInput().fill('12.5'); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidDecimal = await toastText();
  await valueInput().fill('-1'); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidNegative = await toastText();
  // 类型下拉已没有空项：缺主类型只会出现在动作层调用里，界面无法再产生。
  const invalidMissingType = await ev(([mx, my]) => __tmw.actions.judgeDamage(10, [], __tmw.Tools.hitSquare(__tmw.scene(), 3, mx, my)).reason, [center.mx, center.my]);
  await prepareDamage(10, 'fire', 'fire', 3); await clearToasts(); await clickMap(center.mx, center.my);
  const invalidDuplicate = await toastText();
  check(invalidEmpty.includes('非负整数伤害值') && invalidDecimal.includes('非负整数伤害值') && invalidNegative.includes('非负整数伤害值')
    && invalidMissingType === 'invalid-type' && invalidDuplicate.includes('不能相同'),
    '空值、小数、负数伤害与重复伤害类型分别提示，不进行判定；动作层仍拒绝缺主类型的调用（invalid-type）');
  check(JSON.stringify({ m: await marks(), q: await queues() }) === dataBeforeInvalid && JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeInvalid),
    '上述无效点击既不覆盖已有首条，也不往队列里追加条目，也不新增历史');
  await prepareDamage(999, 'fire', '', 5);
  check(JSON.stringify({ m: await marks(), q: await queues() }) === dataBeforeInvalid,
    '仅修改伤害值、类型或范围不会自动重判，必须左键点击地图');

  // 撤销 / 重做伤害判定。
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': 20 })
    && Object.values(await queueLens()).every(n => n === 0),
    '撤销这次入队判定：三枚棋子刚追加的队列条目全部移除，首条与丁的标记保留');
  await page.click('#btn-redo');
  await frames();
  check(JSON.stringify(await queueLens()) === JSON.stringify({ '甲': 1, '乙': 1, '丙': 1, '丁': 0 }), '重做后三条队列条目恢复');
  await page.click('#btn-undo');
  await frames();
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify({ '甲': 8, '乙': 13, '丙': 2, '丁': null })
    && Object.values(await queueLens()).every(n => n === 0),
    '再撤销一步（丁的那次判定）：只移除丁的标记，先前范围内的首条结果保留');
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
    && !(await toastText()).includes('含队列')
    && JSON.stringify(await ev(() => __tmw.scene().tokens.map(t => t.data.hpCurrent))) === JSON.stringify(hpBeforeProcess)
    && JSON.stringify(await hitMarks()) === JSON.stringify(hitBeforeClear),
    '“清除伤害标记”一次清除当前场景全部四枚的首条（没有队列时提示不带“含队列”段），不扣 HP，也不动已恢复的 HIT! / MISS，记为一条可撤销历史');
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
      queue: A.Schema.damageQueueOf(t).length,
      res: A.Schema.RESISTANCE_TYPES.map(r => t.data[r.field]) }));
  }, ids);
  check(applied.map(t => t.hp).join('/') === '2/-8/-1/-11' && applied.every(t => t.mark === null && t.queue === 0)
    && hist.label === '处理伤害' && hist.undo === histBeforeApply.undo + 1 && (await toastText()).includes('已处理 4 枚棋子：生命值扣除 43 点')
    && (await toastText()).includes('逐条明细见“处理明细”') && !(await toastText()).includes('队列结算'),
    '“处理伤害”从当前生命值分别扣除 8 / 13 / 2 / 20 得 2 / -8 / -1 / -11，清除全部首条并记一条“处理伤害”；没有队列时提示不带“队列结算”段，但会指向“处理明细”');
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
    && Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0),
    '重做“处理伤害”再次应用同一批扣血并清除标记');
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

    // 每一组参数都从“没有首条”的状态重新判定：先判一次、核对结果，再撤销这次判定，避免第二次点击变成入队。
    const undoJudge = async () => { await page.click('#btn-undo'); await frames(); };

    await prepareDamage(10, 'fire', '', 3, false, 5);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify(ignPlain) && (await ev(() => __tmw.state.ui.damageIgnoreValue)) === 5
      && Object.values(await queueLens()).every(n => n === 0),
      '未勾选“忽视抗性”时即使数值框填了 5 也不生效：10 点火焰按原抗性 10 / 3 / 0 / −3 得 0 / 7 / 10 / 13，范围外远处仍为空，也没有入队');
    await undoJudge();

    await prepareDamage(10, 'fire', '', 3, true, 4);
    await clearToasts(); await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 4, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null })
      && (await toastText()).includes('本次忽视抗性 4'),
      '勾选并填 4 后：火焰 10→6 得 4；3 被降到 0 不再继续降成 −1，得 10；原本无抗性仍是 0 得 10；弱点 −3 保持原样得 13');
    check(await withoutMarks() === ignBefore,
      '忽视抗性只改变本次判定的待处理值：棋子的本体抗性、生命值和 HP / MP / 其它数据都不被改写');
    await undoJudge();

    await prepareDamage(10, 'fire', '', 3, true, 20);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 10, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null }),
      '忽视值 20 大于高抗的 10 时抗性只降到 0（伤害 10 而不是 20），大于无抗性的 0 时也不会变成负抗性');
    await undoJudge();

    await prepareDamage(10, 'fire', '', 3, true, null);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignEmpty = await marks();
    await undoJudge();
    await prepareDamage(10, 'fire', '', 3, true, 0);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignZero = await marks();
    await undoJudge();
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
      && Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0)
      && JSON.stringify(await historyInfo()) === JSON.stringify(ignHistBeforeInvalid),
      '勾选后填负数 −1 或小数 2.5 都被拒绝并提示“忽视抗性值必须填写非负整数”，不写首条也不入队、不新增历史');
    const ignApiInvalid = await ev(() => {
      const A = __tmw, g = A.scene().grid, sq = A.Tools.hitSquare(A.scene(), 3, g.offsetX + 4.5 * g.size, g.offsetY + 3.5 * g.size);
      return [-1, 0.5, NaN, Infinity, '3'].map(v => { const r = A.actions.judgeDamage(10, ['fire'], sq, v); return r.ok + ':' + r.reason; });
    });
    check(ignApiInvalid.every(s => s === 'false:invalid-ignore') && Object.values(await marks()).every(v => v === null),
      '动作层同样只接受非负安全整数：负数、小数、NaN、Infinity 与字符串都返回 invalid-ignore，不改任何标记');
    const ignHelper = await ev(() => {
      const f = __tmw.Schema.resistanceAfterIgnore;
      return [f(10, 4), f(3, 4), f(0, 4), f(-3, 4), f(10, 0), f(10, null), f(-3, 0), f(-3, 99)].join('/');
    });
    check(ignHelper === '6/0/0/-3/10/10/-3/-3',
      '忽视抗性的纯计算规则：正抗性减到 0 为止，无抗性与负抗性不变成负数；未填忽视值（0 / null）时原样返回原有符号（含弱点）');
    const ignRoundTrip = await ev(() => {
      const r = __tmw.actions.judgeDamage(10, ['fire'], __tmw.Tools.hitSquare(__tmw.scene(), 3, 0, 0), undefined);
      return { ignore: r.ignoreResistance, total: r.total, changed: r.changed };
    });
    check(ignRoundTrip.ignore === 0 && ignRoundTrip.total === 0 && ignRoundTrip.changed === false,
      '省略第 4 个参数调用旧接口时忽视抗性按 0 处理；打在空白处不命中任何棋子、不写历史，已有调用方式保持兼容');

    await prepareDamage(10, 'fire', 'cold', 3, false, 0);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 7, '低抗': 7, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性未忽视时仍取较小的有符号有效抗性：高抗 min(10,3)=3 → 7，低抗 min(3,8)=3 → 7，弱抗 min(−3,5)=−3 → 13');
    await undoJudge();
    await prepareDamage(10, 'fire', 'cold', 3, true, 2);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 9, '低抗': 9, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性各自先减忽视值再取较小值：火焰 10−2=8 与寒冷 3−2=1 取 1 → 9；另一枚 3−2=1 与 8−2=6 取 1 → 9，都不是相加或平均');
    await undoJudge();
    await prepareDamage(10, 'fire', 'cold', 3, true, 4);
    await clickMap(ignCenter.mx, ignCenter.my);
    check(JSON.stringify(await marks()) === JSON.stringify({ '高抗': 10, '低抗': 10, '无抗': 10, '弱抗': 13, '远处': null }),
      '双属性的两种抗性都被忽视到 0 时待处理值为原伤害 10；弱点仍不被放大，保持 13');
    await undoJudge();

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
    await undoJudge();
    await prepareDamage(10, 'fire', '', 3, true, 20);
    await clickMap(ignCenter.mx, ignCenter.my);
    check((await marks())['池抗'] === 10, '忽视 20 超过聚合后的有效抗性 9 时，池抗棋子的抗性也只降到 0，挂起原伤害 10');
    await undoJudge();

    await prepareDamage(10, 'fire', '', 3, true, 4);
    await clickMap(ignCenter.mx, ignCenter.my);
    const ignFrozenMarks = await marks();
    await prepareDamage(10, 'fire', '', 3, false, 0);   // 判定后改工具参数：只改临时参数，不点击，不重算旧标记
    check(JSON.stringify(await marks()) === JSON.stringify(ignFrozenMarks) && ignFrozenMarks['高抗'] === 4 && ignFrozenMarks['池抗'] === 5
      && Object.values(await queueLens()).every(n => n === 0),
      '忽视抗性在点击判定时计入并冻结：之后取消勾选或改数值不会追溯重算已有首条，也不会产生队列条目');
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
  // 撤销这次判定，让范围内棋子回到“没有首条”，第二次判定才会重新写首条而不是入队。
  await page.click('#btn-undo');
  await frames();
  check(Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0),
    '撤销第一次判定后首条全部清空（准备给五枚棋子重新挂首条，而不是入队）');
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
  await prepareDamage(4, 'cold', '', 1);
  await clickMap(g.offsetX + 4.5 * g.size, g.offsetY + 4.5 * g.size);
  check(JSON.stringify((await queues())['普通']) === JSON.stringify([{ value: 4, types: ['cold'], ignore: 0 }])
    && (await marks())['普通'] === 10,
    '准备持久化：普通棋子再判一次，首条仍是 -10，队列里多一条 { 寒冷 4 }');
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
    return { mark: copy.data.damageMark, queue: A.Schema.damageQueueOf(copy).length, origMark: orig.data.damageMark, origQueue: A.Schema.damageQueueOf(orig).length,
      res: [copy.data.resPhysical, copy.data.resFire], origRes: [orig.data.resPhysical, orig.data.resFire], id: copy.id, origId: orig.id };
  }, scopeIds[0]);
  check(dup.mark === null && dup.queue === 0 && dup.origMark === 10 && dup.origQueue === 1 && dup.id !== dup.origId
    && JSON.stringify(dup.res) === JSON.stringify(dup.origRes),
    '创建副本不带待结算的首条与队列：副本首条为空、队列为空，原棋子仍是 -10 且队列保留 1 条，抗性快照独立');
  await ev(({ copy, orig }) => __tmw.actions.updateToken(copy, 'data', { damageMark: 33 }, '测试副本独立'), { copy: dup.id, orig: dup.origId });
  check((await ev(({ copy, orig }) => [__tmw.findToken(copy).data.damageMark, __tmw.findToken(orig).data.damageMark], { copy: dup.id, orig: dup.origId })).join('/') === '33/10',
    '修改副本的伤害标记不会影响原棋子的 10');
  await page.click('#btn-undo');
  await frames();
  const beforeReload = await ev(() => ({
    marks: __tmw.scene().tokens.map(t => [t.base.name, t.data.damageMark]), res: __tmw.scene().tokens.map(t => __tmw.Schema.RESISTANCE_TYPES.map(k => t.data[k.field])),
    hits: __tmw.scene().tokens.map(t => t.data.hitMark),
    queues: __tmw.scene().tokens.map(t => [t.base.name, __tmw.Schema.damageQueueOf(t).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore }))])
  }));
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('damage');
  const afterReload = await ev(() => ({
    marks: __tmw.scene().tokens.map(t => [t.base.name, t.data.damageMark]), res: __tmw.scene().tokens.map(t => __tmw.Schema.RESISTANCE_TYPES.map(k => t.data[k.field])),
    hits: __tmw.scene().tokens.map(t => t.data.hitMark),
    queues: __tmw.scene().tokens.map(t => [t.base.name, __tmw.Schema.damageQueueOf(t).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore }))]),
    params: [__tmw.state.ui.damageValue, __tmw.state.ui.damageType, __tmw.state.ui.damageType2, __tmw.state.ui.damageRange, document.getElementById('damage-value').value]
  }));
  check(JSON.stringify(afterReload.marks) === JSON.stringify(beforeReload.marks) && JSON.stringify(afterReload.res) === JSON.stringify(beforeReload.res)
    && JSON.stringify(afterReload.hits) === JSON.stringify(beforeReload.hits) && JSON.stringify(afterReload.queues) === JSON.stringify(beforeReload.queues),
    '自动保存并刷新后，首条、伤害队列、抗性、命中标记全部保留');
  check(JSON.stringify(afterReload.params) === JSON.stringify([null, 'physical', '', 1, '']),
    '刷新后伤害判定的伤害值、类型（回到“物理”）、范围与输入控件恢复默认，标记仍在棋子上');
  const round = await ev(() => {
    const A = __tmw, S = A.Schema, q = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    return q.scenes.find(s => s.id === q.activeSceneId).tokens.map(t => [t.data.damageMark, t.data.hitMark,
      S.damageQueueOf(t).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore })), S.RESISTANCE_TYPES.map(k => t.data[k.field])]);
  });
  const expectedRound = beforeReload.marks.map((m, i) => [m[1], beforeReload.hits[i], beforeReload.queues[i][1], beforeReload.res[i]]);
  check(JSON.stringify(round) === JSON.stringify(expectedRound),
    '工程序列化 → 反序列化 → 归一化（导出 / 导入同路径）完整保留首条、伤害队列、命中标记和九项抗性');

  // ---------------------------------------------------------------
  step('伤害队列：已有首条再次判定只入队、徽标 -N &M / ZERO &M、队列已满整次拒绝');
  await newProject();
  const qIds = await addTokens([
    { name: '队甲', col: 4, row: 3, hpCurrent: 30, hpMax: 30, resFire: 4 },
    { name: '队乙', col: 3, row: 3, hpCurrent: 30, hpMax: 30, resFire: 10 },
    { name: '队丙', col: 5, row: 3, hpCurrent: 30, hpMax: 30 },
    { name: '队外', col: 9, row: 8, hpCurrent: 30, hpMax: 30 },
    { name: '队长', col: 12, row: 3, hpCurrent: 30, hpMax: 30 }
  ]);
  const qG = await ev(() => Object.assign({}, __tmw.scene().grid));
  const qCell = (col, row) => ({ mx: qG.offsetX + (col + 0.5) * qG.size, my: qG.offsetY + (row + 0.5) * qG.size });
  const qCenter = qCell(4, 3), qFar = qCell(9, 8), qLong = qCell(12, 3), qBlank = qCell(7, 6);

  await prepareDamage(10, 'fire', '', 3);
  await clearToasts();
  await clickMap(qCenter.mx, qCenter.my);
  check(JSON.stringify(await marks()) === JSON.stringify({ '队甲': 6, '队乙': 0, '队丙': 10, '队外': null, '队长': null })
    && Object.values(await queueLens()).every(n => n === 0)
    && (await toastText()).includes('伤害判定：新增首条 3 枚，2 枚共 16 点待处理伤害，1 枚 ZERO（抗性后无伤害）'),
    '第一段伤害写首条：火焰抗性 4 → 6、抗性 10 完全抵消 → ZERO、无抗性 → 10；队列仍为空，范围外的队外 / 队长不参与');

  await prepareDamage(5, 'cold', '', 3);
  await clearToasts();
  await clickMap(qCenter.mx, qCenter.my);
  check(JSON.stringify(await marks()) === JSON.stringify({ '队甲': 6, '队乙': 0, '队丙': 10, '队外': null, '队长': null })
    && JSON.stringify(await queues()) === JSON.stringify({
      '队甲': [{ value: 5, types: ['cold'], ignore: 0 }],
      '队乙': [{ value: 5, types: ['cold'], ignore: 0 }],
      '队丙': [{ value: 5, types: ['cold'], ignore: 0 }],
      '队外': [], '队长': [] })
    && (await toastText()).includes('伤害判定：入队 3 枚（原始伤害合计 15，处理时才算抗性）'),
    '已有首条（含净值为 0 的 ZERO）再次判定不再覆盖：首条原样保留，各入队一条 { 原始值 5、寒冷、忽视 0 }');

  await prepareDamage(7, 'fire', 'cold', 3, true, 3);
  await clearToasts();
  await clickMap(qCenter.mx, qCenter.my);
  check(JSON.stringify((await queues())['队甲']) === JSON.stringify([{ value: 5, types: ['cold'], ignore: 0 }, { value: 7, types: ['fire', 'cold'], ignore: 3 }])
    && (await toastText()).includes('入队 3 枚（原始伤害合计 21，处理时才算抗性）；本次忽视抗性 3'),
    '队尾追加按判定顺序排列：第二条记录原始值 7、双类型火焰＋寒冷 与本次忽视抗性 3（抗性留到处理时才算）');

  const qBadge = await ev(() => {
    const A = __tmw, R = A.Render;
    window.__markTexts.length = 0; R.draw();
    return { texts: window.__markTexts.filter(x => x.canvas === 'map-canvas').map(x => x.text).sort(),
      api: [R.damageMarkText(6, 0), R.damageMarkText(6, 2), R.damageMarkText(0, 0), R.damageMarkText(0, 2), R.damageMarkText(10, 10)].join('|'),
      min: R.DAMAGE_MARK_FONT_MIN, max: A.Schema.DAMAGE_QUEUE_MAX };
  });
  check(qBadge.api === '-6|-6 &2|ZERO|ZERO &2|-10 &10' && qBadge.min === 6 && qBadge.max === 10,
    '徽标文本规则：无队列时是 -N / ZERO，有队列时追加条数（-6 &2、ZERO &2、-10 &10）；队列上限 10 条，字号下限 6');
  check(JSON.stringify(qBadge.texts) === JSON.stringify(['-10 &2', '-6 &2', 'ZERO &2']),
    '主画布实测三枚带队列的棋子分别显示 -6 &2、ZERO &2、-10 &2；没有首条的队外 / 队长不画徽标');

  // 文本很长时按棋子宽度缩小字号，但不低于下限。
  await prepareDamage(999999, 'fire', '', 1);
  await clickMap(qLong.mx, qLong.my);
  await prepareDamage(999999, 'fire', '', 1);
  await clickMap(qLong.mx, qLong.my);
  const fit = await ev(id => {
    const A = __tmw, R = A.Render, ctx = R.ctx, t = A.findToken(id), s = R.cam.scale;
    const r = A.tokenRadius(A.scene(), t), maxW = Math.max(12, r * s * 1.84), base = Math.min(22, Math.max(8.5, r * s * 0.36));
    window.__markTexts.length = 0; R.draw();
    const want = R.damageMarkText(t.data.damageMark, A.Schema.damageQueueOf(t).length);
    const item = window.__markTexts.filter(x => x.canvas === 'map-canvas').find(x => x.text === want);
    const fs = parseFloat(item.font.match(/([\d.]+)px/)[1]) * s;
    ctx.save(); ctx.font = item.font.replace(/[\d.]+px/, fs + 'px');
    const width = ctx.measureText(item.text).width + 2 * Math.max(2.6, fs * 0.30);
    ctx.restore();
    return { text: want, fs: fs, base: base, maxW: maxW, width: width, min: R.DAMAGE_MARK_FONT_MIN };
  }, qIds[4]);
  check(fit.text === '-999999 &1' && fit.fs < fit.base - 0.01 && fit.fs >= fit.min - 0.01 && (fit.width <= fit.maxW + 0.5 || fit.fs <= fit.min + 0.01),
    '徽标文本变长（-999999 &1）时按棋子宽度自适应缩小字号（' + fit.base.toFixed(1) + 'px → ' + fit.fs.toFixed(1) + 'px，不低于 ' + fit.min + 'px），尽量不溢出棋子');

  // 把队甲的队列填满到上限 10 条（只点它自己所在的 1 格）。
  await prepareDamage(1, 'fire', '', 1);
  for (let i = 0; i < 8; i++) await clickMap(qCenter.mx, qCenter.my);
  check(JSON.stringify(await queueLens()) === JSON.stringify({ '队甲': 10, '队乙': 2, '队丙': 2, '队外': 0, '队长': 1 })
    && JSON.stringify((await queues())['队甲'][9]) === JSON.stringify({ value: 1, types: ['fire'], ignore: 0 }),
    '队甲连续入队到上限 10 条（只算队列、不含首条），同一次点击里的队乙 / 队丙仍是 2 条');

  const beforeFull = JSON.stringify({ m: await marks(), q: await queues() });
  const histBeforeFull = await historyInfo();
  await prepareDamage(9, 'fire', '', 3);
  await clearToasts();
  await clickMap(qCenter.mx, qCenter.my);
  const fullToast = await toastText();
  check(fullToast.includes('有 1 枚棋子的伤害队列已满（上限 10 条），请先处理伤害；本次没有写入任何伤害')
    && JSON.stringify({ m: await marks(), q: await queues() }) === beforeFull && JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeFull),
    '范围内只要有一枚棋子队列已满，整次点击被拒绝：提示“有 1 枚棋子的伤害队列已满（上限 10 条）…”，队乙 / 队丙也没有被写入，不写历史');
  const apiFull = await ev(() => {
    const A = __tmw, g = A.scene().grid, sq = A.Tools.hitSquare(A.scene(), 3, g.offsetX + 4.5 * g.size, g.offsetY + 3.5 * g.size);
    const r = A.actions.judgeDamage(9, ['fire'], sq, 0);
    return { ok: r.ok, reason: r.reason, total: r.total, queueFull: r.queueFull, types: r.types, ignoreResistance: r.ignoreResistance,
      filtered: r.filtered, changed: r.changed, marked: r.marked, queued: r.queued };
  });
  check(apiFull.ok === false && apiFull.reason === 'queue-full' && apiFull.total === 3 && apiFull.queueFull === 1
    && JSON.stringify(apiFull.types) === JSON.stringify(['fire']) && apiFull.ignoreResistance === 0 && apiFull.filtered === 0
    && apiFull.changed === false && apiFull.marked === 0 && apiFull.queued === 0,
    '动作层同样返回 { ok:false, reason:"queue-full", total:3, queueFull:1, types, ignoreResistance, filtered }，且 changed 为 false');

  await prepareDamage(1, 'fire', '', 1);
  await clearToasts();
  await clickMap(qBlank.mx, qBlank.my);
  check((await toastText()).includes('伤害范围内没有可判定的棋子') && JSON.stringify({ m: await marks(), q: await queues() }) === beforeFull,
    '已满的棋子不在范围内时不阻塞点击；范围内没有棋子仍是“伤害范围内没有可判定的棋子”');

  await prepareDamage(4, 'cold', '', 1);
  await clearToasts();
  await clickMap(qFar.mx, qFar.my);
  check((await marks())['队外'] === 4 && (await queueLens())['队甲'] === 10
    && (await toastText()).includes('伤害判定：新增首条 1 枚，1 枚共 4 点待处理伤害'),
    '远处单独判 4 点寒冷：队外拿到首条 4，范围外已满的队甲不受影响');

  // ---------------------------------------------------------------
  step('伤害队列结算：先扣首条、再按当时抗性逐条结算，池耗尽立即清空附带抗性');
  await newProject();
  const sIds = await addTokens([
    { name: '结甲', col: 4, row: 3, hpCurrent: 20, hpMax: 20, resFire: 5, resCold: 2, resPhysical: -3 },
    { name: '结乙', col: 6, row: 3, hpCurrent: 3, hpMax: 10, deathThreshold: 1 },
    { name: '结丙', col: 8, row: 3, hpCurrent: 10, hpMax: 10, resFire: 1, resCold: 4 }
  ]);
  const sG = await ev(() => Object.assign({}, __tmw.scene().grid));
  const sCell = (col, row) => ({ mx: sG.offsetX + (col + 0.5) * sG.size, my: sG.offsetY + (row + 0.5) * sG.size });
  await ev(id => {
    const A = __tmw, s = A.Schema.defaultPoolResistances();
    s.fire = 4;
    A.actions.updateToken(id, 'data', { shieldCurrent: 6, shieldResistances: s }, '测试准备');
  }, sIds[0]);

  // 结甲：首条按“本体 5 + 护盾附带 4 = 9”冻结为 1；随后把本体火焰抗性改成 0，验证首条冻结、队列项重算。
  await prepareDamage(10, 'fire', '', 1);
  await clickMap(sCell(4, 3).mx, sCell(4, 3).my);
  check((await marks())['结甲'] === 1, '测试准备：结甲首条按本体 5 + 护盾附带 4 = 9 冻结为 1');
  await ev(id => __tmw.actions.setTokenField(id, 'resFire', 0), sIds[0]);
  await prepareDamage(10, 'fire', '', 1);                      await clickMap(sCell(4, 3).mx, sCell(4, 3).my);
  await prepareDamage(5, 'fire', 'cold', 1, true, 3);         await clickMap(sCell(4, 3).mx, sCell(4, 3).my);
  await prepareDamage(0, 'physical', '', 1);                   await clickMap(sCell(4, 3).mx, sCell(4, 3).my);
  await prepareDamage(100, 'cold', '', 1);                     await clickMap(sCell(4, 3).mx, sCell(4, 3).my);
  // 结乙：首条 2，队列 0 / 2 / 2 / 2（第一条净值为 0，中途死亡后剩余条目照常结算）。
  await prepareDamage(2, 'physical', '', 1);                   await clickMap(sCell(6, 3).mx, sCell(6, 3).my);
  await prepareDamage(0, 'physical', '', 1);                   await clickMap(sCell(6, 3).mx, sCell(6, 3).my);
  await prepareDamage(2, 'physical', '', 1);                   await clickMap(sCell(6, 3).mx, sCell(6, 3).my);
  await prepareDamage(2, 'physical', '', 1);                   await clickMap(sCell(6, 3).mx, sCell(6, 3).my);
  await prepareDamage(2, 'physical', '', 1);                   await clickMap(sCell(6, 3).mx, sCell(6, 3).my);
  // 结丙：首条 10 寒冷（抗性 4）→ 6；队列两条双类型，分别验证取较小有效抗性与忽视抗性。
  await prepareDamage(10, 'cold', '', 1);                      await clickMap(sCell(8, 3).mx, sCell(8, 3).my);
  await prepareDamage(10, 'fire', 'cold', 1);                  await clickMap(sCell(8, 3).mx, sCell(8, 3).my);
  await prepareDamage(10, 'fire', 'cold', 1, true, 1);         await clickMap(sCell(8, 3).mx, sCell(8, 3).my);
  check(JSON.stringify(await queueLens()) === JSON.stringify({ '结甲': 4, '结乙': 4, '结丙': 2 }) && (await marks())['结甲'] === 1,
    '测试准备：三枚棋子各带首条与队列（结甲 4 条、结乙 4 条、结丙 2 条），结甲首条仍是冻结的 1');

  const hpBeforeSettle = await ev(() => __tmw.scene().tokens.map(t => t.data.hpCurrent));
  await clearToasts();
  await page.locator('#btn-apply-damage').click();
  await frames();
  const settle = await ev(() => {
    const A = __tmw, r = A.UI.lastDamageReport;
    return { result: r.result, sceneName: r.sceneName, toast: document.getElementById('toast-root').innerText,
      after: A.scene().tokens.map(t => ({ name: t.base.name, hp: t.data.hpCurrent, shield: t.data.shieldCurrent, armor: t.data.armorCurrent,
        shieldFire: t.data.shieldResistances.fire, mark: t.data.damageMark, queue: A.Schema.damageQueueOf(t).length, dead: A.isDead(t) })) };
  });
  const rowsOf = d => d.rows.map(r => ({ kind: r.kind, index: r.index, types: r.types, value: r.value, ignore: r.ignore, resist: r.resist,
    net: r.net, shield: r.shield, armor: r.armor, hp: r.hp, depleted: r.depleted }));
  const detailOf = name => rowsOf(settle.result.details.find(d => d.name === name));
  check(settle.result.processed === 3 && settle.result.totalDamage === 146 && settle.result.hpDamage === 140
    && settle.result.shieldAbsorbed === 6 && settle.result.armorAbsorbed === 0 && settle.result.queued === 10
    && settle.result.depletedPools.length === 1 && settle.result.depletedPools[0].name === '结甲' && settle.result.depletedPools[0].pool === 'shield',
    '处理 3 枚棋子：总伤害 146（首条净值 + 各队列项净值）、生命值扣除 140、护盾吸收 6、队列结算 10 条，护盾耗尽 1 个');
  check(JSON.stringify(detailOf('结甲')) === JSON.stringify([
    { kind: 'head', index: 0, types: [], value: null, ignore: 0, resist: null, net: 1, shield: 1, armor: 0, hp: 0, depleted: [] },
    { kind: 'queue', index: 1, types: ['fire'], value: 10, ignore: 0, resist: 4, net: 6, shield: 5, armor: 0, hp: 1, depleted: ['shield'] },
    { kind: 'queue', index: 2, types: ['fire', 'cold'], value: 5, ignore: 3, resist: 0, net: 5, shield: 0, armor: 0, hp: 5, depleted: [] },
    { kind: 'queue', index: 3, types: ['physical'], value: 0, ignore: 0, resist: -3, net: 3, shield: 0, armor: 0, hp: 3, depleted: [] },
    { kind: 'queue', index: 4, types: ['cold'], value: 100, ignore: 0, resist: 2, net: 98, shield: 0, armor: 0, hp: 98, depleted: [] }]),
    '结甲逐条结算：首条冻结 1（抗性已不重算）先扣护盾；队列 1 读到本体 0 + 护盾 4 = 4 扣 6 并把护盾打到 0（附带抗性清空）；队列 2 读到新抗性并应用忽视 3 得 5；队列 3 原始值 0 因弱点 −3 变成 3；队列 4 寒冷抗性 2 得 98');
  check(JSON.stringify(detailOf('结乙')) === JSON.stringify([
    { kind: 'head', index: 0, types: [], value: null, ignore: 0, resist: null, net: 2, shield: 0, armor: 0, hp: 2, depleted: [] },
    { kind: 'queue', index: 1, types: ['physical'], value: 0, ignore: 0, resist: 0, net: 0, shield: 0, armor: 0, hp: 0, depleted: [] },
    { kind: 'queue', index: 2, types: ['physical'], value: 2, ignore: 0, resist: 0, net: 2, shield: 0, armor: 0, hp: 2, depleted: [] },
    { kind: 'queue', index: 3, types: ['physical'], value: 2, ignore: 0, resist: 0, net: 2, shield: 0, armor: 0, hp: 2, depleted: [] },
    { kind: 'queue', index: 4, types: ['physical'], value: 2, ignore: 0, resist: 0, net: 2, shield: 0, armor: 0, hp: 2, depleted: [] }]),
    '结乙逐条结算：净值为 0 的条目不碰任何层；中途越过死阈死亡后剩余条目照常结算（生命值继续变负）');
  check(JSON.stringify(detailOf('结丙')) === JSON.stringify([
    { kind: 'head', index: 0, types: [], value: null, ignore: 0, resist: null, net: 6, shield: 0, armor: 0, hp: 6, depleted: [] },
    { kind: 'queue', index: 1, types: ['fire', 'cold'], value: 10, ignore: 0, resist: 1, net: 9, shield: 0, armor: 0, hp: 9, depleted: [] },
    { kind: 'queue', index: 2, types: ['fire', 'cold'], value: 10, ignore: 1, resist: 0, net: 10, shield: 0, armor: 0, hp: 10, depleted: [] }]),
    '结丙逐条结算：双类型在结算时取较小有效抗性 min(火焰 1, 寒冷 4)=1 得 9；各自先减忽视 1 再取较小值得 0，得原伤害 10');
  const afterBy = {}; settle.after.forEach(t => { afterBy[t.name] = t; });
  check(afterBy['结甲'].hp === -87 && afterBy['结甲'].shield === 0 && afterBy['结甲'].shieldFire === 0
    && afterBy['结乙'].hp === -5 && afterBy['结乙'].dead === true && afterBy['结丙'].hp === -15
    && settle.after.every(t => t.mark === null && t.queue === 0) && JSON.stringify(hpBeforeSettle) === JSON.stringify([20, 3, 10]),
    '结算后：结甲生命值 -87、护盾 0 且附带抗性被清空；结乙 -5 已死亡；结丙 -15；三枚棋子的首条与队列都被清空');
  check(settle.toast.includes('已处理 3 枚棋子：护盾吸收 6 点，生命值扣除 140 点，并清除伤害标记（可撤销）；队列结算 10 条；护盾耗尽 1 个，附带抗性已清除；逐条明细见“处理明细”'),
    '处理提示在旧文案后追加“队列结算 10 条”“护盾耗尽 1 个，附带抗性已清除”和“逐条明细见“处理明细””');

  // ---------------------------------------------------------------
  step('伤害队列的清除、撤销 / 重做、克隆清空与序列化归一化');
  await newProject();
  const cIds = await addTokens([
    { name: '清甲', col: 4, row: 3, hpCurrent: 20, hpMax: 20, resFire: 2 },
    { name: '清乙', col: 5, row: 3, hpCurrent: 20, hpMax: 20, resFire: 10 },
    { name: '清丙', col: 9, row: 8, hpCurrent: 20, hpMax: 20 }
  ]);
  const cG = await ev(() => Object.assign({}, __tmw.scene().grid));
  const cCell = (col, row) => ({ mx: cG.offsetX + (col + 0.5) * cG.size, my: cG.offsetY + (row + 0.5) * cG.size });
  await prepareDamage(10, 'fire', '', 3);
  await clickMap(cCell(4, 3).mx, cCell(4, 3).my);
  await prepareDamage(4, 'cold', '', 3);
  await clickMap(cCell(4, 3).mx, cCell(4, 3).my);
  await prepareDamage(6, 'physical', '', 1);
  await clickMap(cCell(9, 8).mx, cCell(9, 8).my);
  const cBefore = JSON.stringify({ m: await marks(), q: await queues() });
  check(cBefore === JSON.stringify({ m: { '清甲': 8, '清乙': 0, '清丙': 6 },
    q: { '清甲': [{ value: 4, types: ['cold'], ignore: 0 }], '清乙': [{ value: 4, types: ['cold'], ignore: 0 }], '清丙': [] } }),
    '测试准备：清甲 -8 + 队列 1 条、清乙 ZERO + 队列 1 条、清丙 -6');
  const clearApi = await ev(() => __tmw.actions.clearDamageMarks());
  check(clearApi.ok === true && clearApi.cleared === 3 && clearApi.clearedQueue === 2 && clearApi.changed === true
    && Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0),
    '清除伤害标记同时清空首条与队列：返回 { cleared:3, clearedQueue:2 }，三枚棋子的首条与队列都为空');
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify({ m: await marks(), q: await queues() }) === cBefore, '撤销清除后首条与队列一起恢复');
  await page.click('#btn-redo');
  await frames();
  check(Object.values(await marks()).every(v => v === null) && Object.values(await queueLens()).every(n => n === 0), '重做清除后首条与队列再次全部为空');
  await page.click('#btn-undo');
  await frames();
  await clearToasts();
  await page.locator('#btn-clear-damage-marks').click();
  await frames();
  check((await toastText()).includes('已清除当前场景 3 枚棋子的伤害标记（含队列 2 条），生命值、护盾与装甲均未改动（可撤销）'),
    '界面提示带队列段：“已清除当前场景 3 枚棋子的伤害标记（含队列 2 条），生命值、护盾与装甲均未改动（可撤销）”');
  await page.click('#btn-undo');
  await frames();

  // 克隆清空：创建副本 / 多选创建副本 / 复制粘贴 / 复制场景都不带首条与队列；剪切后第一次粘贴保留。
  const tokenState = id => ev(id => {
    const A = __tmw, t = A.findToken(id);
    return t ? { name: t.base.name, mark: t.data.damageMark, queue: A.Schema.damageQueueOf(t).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore })) } : null;
  }, id);
  const lastTokenId = () => ev(() => { const s = __tmw.scene(); return s.tokens[s.tokens.length - 1].id; });
  await page.locator('#bottom-body tr[data-id="' + cIds[0] + '"] td.idx').click();
  await page.locator('#right button:text-is("创建副本")').click();
  await frames();
  const dupCopy = await tokenState(await lastTokenId());
  check(dupCopy && dupCopy.name === '清甲 副本1' && dupCopy.mark === null && dupCopy.queue.length === 0
    && JSON.stringify(await tokenState(cIds[0])) === JSON.stringify({ name: '清甲', mark: 8, queue: [{ value: 4, types: ['cold'], ignore: 0 }] }),
    '“创建副本”得到的副本不带首条与队列，原棋子的 -8 与队列 1 条原样保留');

  await tool('select');
  await clickMap(cCell(4, 3).mx, cCell(4, 3).my);
  await page.keyboard.down('Shift');
  await clickMap(cCell(5, 3).mx, cCell(5, 3).my);
  await page.keyboard.up('Shift');
  await frames();
  const multiSelected = await ev(() => __tmw.state.selected.map(x => x.type + ':' + x.id));
  const multiBefore = await ev(() => __tmw.scene().tokens.length);
  await page.locator('#right button:text-is("创建副本")').click();
  await frames();
  const multiCopies = await ev(n => __tmw.scene().tokens.slice(n).map(t => ({ name: t.base.name, mark: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length })), multiBefore);
  check(multiSelected.length === 2 && multiCopies.length === 2 && multiCopies.every(c => c.mark === null && c.queue === 0)
    && JSON.stringify(await tokenState(cIds[0])) === JSON.stringify({ name: '清甲', mark: 8, queue: [{ value: 4, types: ['cold'], ignore: 0 }] })
    && JSON.stringify(await tokenState(cIds[1])) === JSON.stringify({ name: '清乙', mark: 0, queue: [{ value: 4, types: ['cold'], ignore: 0 }] }),
    '多选后“创建副本”（Actions.createCopies）生成的两枚副本同样不带首条与队列，被选中的原棋子不受影响');

  await clickMap(cCell(9, 8).mx, cCell(9, 8).my);
  await frames();
  await page.locator('#right button:text-is("复制")').click();
  await frames();
  const beforePaste = await ev(() => __tmw.scene().tokens.length);
  await page.keyboard.press('Control+v');
  await frames();
  const pastedCopy = await ev(n => { const t = __tmw.scene().tokens[n]; return { name: t.base.name, mark: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length }; }, beforePaste);
  check(pastedCopy && pastedCopy.name === '清丙' && pastedCopy.mark === null && pastedCopy.queue === 0
    && (await tokenState(cIds[2])).mark === 6,
    '剪贴板“复制”后粘贴得到的新棋子不带首条与队列，原棋子仍保留 -6');

  await clickMap(cCell(4, 3).mx, cCell(4, 3).my);
  await frames();
  await page.locator('#right button:text-is("剪切")').click();
  await frames();
  const afterCut = await ev(id => __tmw.findToken(id) === null, cIds[0]);
  await page.keyboard.press('Control+v');
  await frames();
  const pastedCut = await ev(() => {
    const A = __tmw, t = A.scene().tokens.filter(x => x.base.name === '清甲');
    return t.map(x => ({ id: x.id, x: x.base.x, y: x.base.y, mark: x.data.damageMark, queue: A.Schema.damageQueueOf(x).map(e => ({ value: e.value, types: e.types.slice(), ignore: e.ignore })) }));
  });
  check(afterCut && pastedCut.length === 1 && pastedCut[0].id !== cIds[0] && pastedCut[0].mark === 8
    && pastedCut[0].x === cG.offsetX + 4.5 * cG.size && pastedCut[0].y === cG.offsetY + 3.5 * cG.size
    && JSON.stringify(pastedCut[0].queue) === JSON.stringify([{ value: 4, types: ['cold'], ignore: 0 }]),
    '“剪切”后的第一次粘贴视为移动同一枚棋子：回到原坐标的新棋子保留首条 -8 与队列 1 条（复制粘贴才会清空）');

  const sceneDup = await ev(() => {
    const A = __tmw, before = A.project().scenes.length;
    A.actions.duplicateScene(A.scene().id);
    return { added: A.project().scenes.length - before, tokens: A.scene().tokens.map(t => ({ name: t.base.name, mark: t.data.damageMark, queue: A.Schema.damageQueueOf(t).length })) };
  });
  check(sceneDup.added === 1 && sceneDup.tokens.length > 0 && sceneDup.tokens.every(t => t.mark === null && t.queue === 0),
    '“复制场景”得到的副本里，所有棋子都不带首条与队列');

  // 序列化与归一化规则：非法项丢弃、超长截断到最早的 10 条、孤儿队列保留。
  const norm = await ev(() => {
    const A = __tmw, S = A.Schema;
    const raw = JSON.parse(JSON.stringify(S.serialize(A.project())));
    const tokens = raw.scenes.find(s => s.id === raw.activeSceneId).tokens;
    tokens[0].data.damageMark = 5;
    tokens[0].data.damageQueue = [
      { value: 3, types: ['fire'], ignore: 0 },
      { value: -1, types: ['fire'], ignore: 0 },
      { value: 2.5, types: ['fire'], ignore: 0 },
      { value: 4, types: [], ignore: 0 },
      { value: 4, types: ['fire', 'fire'], ignore: 0 },
      { value: 4, types: ['fire', 'bogus'], ignore: 0 },
      { value: 4, types: ['fire', 'cold', 'acid'], ignore: 0 },
      { value: 4, types: ['fire'], ignore: -2 },
      { value: 4, types: ['fire'], ignore: 1.5 },
      null,
      { value: 6, types: ['cold'], ignore: 2 },
      { value: 7, types: ['acid'] }
    ];
    tokens[1].data.damageMark = 1;
    tokens[1].data.damageQueue = [];
    for (let i = 1; i <= 13; i++) tokens[1].data.damageQueue.push({ value: i, types: ['fire'], ignore: 0 });
    tokens[2].data.damageMark = null;
    tokens[2].data.damageQueue = [{ value: 9, types: ['poison'], ignore: 0 }];
    const out = S.normalize(raw).scenes.find(s => s.id === raw.activeSceneId).tokens;
    return {
      filtered: S.damageQueueOf(out[0]).map(e => e.value + ':' + e.types.join('+') + ':' + e.ignore),
      kept: S.damageQueueOf(out[1]).map(e => e.value),
      orphan: { mark: out[2].data.damageMark, queue: S.damageQueueOf(out[2]).map(e => e.value + ':' + e.types.join('+')) },
      entry: [S.normalizeDamageQueueEntry(null), S.normalizeDamageQueueEntry({ value: 1, types: ['fire'], ignore: 0 })].map(x => x === null ? 'null' : JSON.stringify(x)),
      nonArray: S.normalizeDamageQueue('不是数组').length,
      max: S.DAMAGE_QUEUE_MAX
    };
  });
  check(JSON.stringify(norm.filtered) === JSON.stringify(['3:fire:0', '4:fire:0', '6:cold:2', '7:acid:0']) && norm.nonArray === 0
    && norm.entry[0] === 'null' && norm.entry[1] === '{"value":1,"types":["fire"],"ignore":0}',
    '归一化丢弃非法队列项：负值 / 小数 / 无类型 / 重复类型 / 三种类型 / 负或小数忽视值 / 非对象整条丢弃；非法类型 id 被过滤后仍合法的保留，缺失的忽视值补 0');
  check(JSON.stringify(norm.kept) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) && norm.max === 10,
    '队列超过上限时只保留最早的 10 条（第 11～13 条被截断）');
  check(norm.orphan.mark === null && JSON.stringify(norm.orphan.queue) === JSON.stringify(['9:poison']),
    '有队列但没有首条的数据会被保留（结算时照常处理）');

  // ---------------------------------------------------------------
  step('“处理明细”弹窗：上次处理的逐条明细、当前待处理只读列表与撤销后清空');
  await newProject();
  const dIds = await addTokens([
    { name: '明甲', col: 4, row: 3, hpCurrent: 20, hpMax: 20, resFire: 5 },
    { name: '明乙', col: 6, row: 3, hpCurrent: 20, hpMax: 20 },
    { name: '明丙', col: 9, row: 8, hpCurrent: 20, hpMax: 20 }
  ]);
  const dG = await ev(() => Object.assign({}, __tmw.scene().grid));
  const dCell = (col, row) => ({ mx: dG.offsetX + (col + 0.5) * dG.size, my: dG.offsetY + (row + 0.5) * dG.size });
  await prepareDamage(10, 'fire', '', 1);
  await clickMap(dCell(4, 3).mx, dCell(4, 3).my);
  await prepareDamage(10, 'fire', '', 1, true, 3);
  await clickMap(dCell(4, 3).mx, dCell(4, 3).my);
  await prepareDamage(5, 'physical', '', 1);
  await clickMap(dCell(9, 8).mx, dCell(9, 8).my);
  await ev(id => __tmw.actions.updateToken(id, 'data', { damageQueue: [{ value: 6, types: ['cold'], ignore: 0 }] }, '测试准备'), dIds[1]);
  const readDetail = () => ev(() => {
    const root = document.getElementById('modal-root');
    return {
      title: (root.querySelector('.modal-head span') || {}).textContent || '',
      foot: Array.from(root.querySelectorAll('.modal-foot button')).map(b => b.textContent),
      sections: Array.from(root.querySelectorAll('.damage-detail-section')).map(s => ({
        title: (s.querySelector('.damage-detail-title') || {}).textContent || '',
        note: (s.querySelector('.damage-detail-note') || {}).textContent || '',
        empty: (s.querySelector('.muted') || {}).textContent || '',
        buttons: s.querySelectorAll('button').length,
        tokens: Array.from(s.querySelectorAll('.damage-token')).map(t => ({
          name: (t.querySelector('.damage-token-name') || {}).textContent || '',
          heads: Array.from(t.querySelectorAll('table.damage-report thead th')).map(x => x.textContent),
          rows: Array.from(t.querySelectorAll('table.damage-report tbody tr')).map(tr => Array.from(tr.querySelectorAll('td')).map(td => td.textContent)),
          lines: Array.from(t.querySelectorAll('.damage-pending-lines > div')).map(x => x.textContent)
        }))
      }))
    };
  });
  await page.locator('#btn-damage-detail').click();
  await frames();
  const detailBefore = await readDetail();
  check(detailBefore.title === '处理明细' && JSON.stringify(detailBefore.foot) === JSON.stringify(['关闭'])
    && detailBefore.sections.length === 2 && detailBefore.sections[0].title === '上次处理明细' && detailBefore.sections[1].title === '当前待处理（只读）',
    '“处理明细”弹窗标题为“处理明细”，分“上次处理明细”和“当前待处理（只读）”两个小节，只有一个“关闭”按钮');
  check(JSON.stringify(detailBefore.sections[1].tokens.map(t => [t.name, t.lines])) === JSON.stringify([
      ['明甲', ['首条：-5（已计抗性、倍率，冻结）', '队列 1：火焰 10（忽视抗性 3）（处理时才算抗性）']],
      ['明乙', ['队列 1：寒冷 6（处理时才算抗性）']],
      ['明丙', ['首条：-5（已计抗性、倍率，冻结）']] ])
    && detailBefore.sections[1].buttons === 0,
    '“当前待处理（只读）”逐枚列出首条与各队列项（没有首条的孤儿队列只有队列行），不提供任何删除按钮');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();

  await page.locator('#btn-apply-damage').click();
  await frames();
  const lastReport = await ev(() => { const r = __tmw.UI.lastDamageReport; return r ? { sceneName: r.sceneName, at: r.at, processed: r.result.processed, queued: r.result.queued, hp: r.result.hpDamage } : null; });
  await page.locator('#btn-damage-detail').click();
  await frames();
  const detailAfter = await readDetail();
  const lastSection = detailAfter.sections[0], pendingSection = detailAfter.sections[1];
  const tokenRows = name => lastSection.tokens.find(t => t.name === name);
  check(lastReport && lastReport.sceneName === '场景 1' && typeof lastReport.at === 'string' && lastReport.processed === 3 && lastReport.queued === 2 && lastReport.hp === 24
    && lastSection.note.includes('处理 3 枚棋子') && lastSection.note.includes('队列结算 2 条'),
    '通过界面处理后 UI.lastDamageReport 记下 { sceneName, at, result }，弹窗注明“处理 3 枚棋子…队列结算 2 条”');
  check(JSON.stringify(tokenRows('明甲').heads) === JSON.stringify(['来源', '伤害', '有效抗性', '净值', '扣层', '备注'])
    && JSON.stringify(tokenRows('明甲').rows) === JSON.stringify([
      ['首条', '判定时已计抗性、倍率（冻结）', '—', '-5', '生命值 5', ''],
      ['队列 1', '火焰 10（忽视抗性 3）', '2', '8', '生命值 8', ''] ])
    && JSON.stringify(tokenRows('明乙').rows) === JSON.stringify([['队列 1', '寒冷 6', '0', '6', '生命值 6', '']])
    && pendingSection.empty.includes('当前场景没有待处理的伤害'),
    '上次明细按棋子列出表格（来源 / 伤害 / 有效抗性 / 净值 / 扣层 / 备注）：首条行写“判定时已计抗性、倍率（冻结）”、有效抗性为“—”，队列行形如“队列 1”“火焰 10（忽视抗性 3）”；处理后待处理列表为空');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();

  await page.click('#btn-undo');
  await frames();
  const afterUndo = await ev(() => __tmw.UI.lastDamageReport === null);
  await page.locator('#btn-damage-detail').click();
  await frames();
  const detailUndone = await readDetail();
  check(afterUndo && detailUndone.sections[0].empty.includes('还没有处理记录')
    && detailUndone.sections[1].tokens.length === 3,
    '撤销“处理伤害”后上次明细被清空（弹窗回到“还没有处理记录”），当前待处理重新列出三枚棋子');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();
  await page.click('#btn-redo');
  await frames();
  check(await ev(() => __tmw.UI.lastDamageReport === null), '重做“处理伤害”同样把上次明细清空');

  // 再撤销一次恢复待处理伤害，重新处理一次生成新的明细，确认它不会随工程保存。
  await page.click('#btn-undo');
  await frames();
  await page.locator('#btn-apply-damage').click();
  await frames();
  const reportBeforeReload = await ev(() => !!__tmw.UI.lastDamageReport);
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('damage');
  await page.locator('#btn-damage-detail').click();
  await frames();
  const detailFresh = await readDetail();
  check(reportBeforeReload && (await ev(() => __tmw.UI.lastDamageReport === null))
    && detailFresh.sections[0].empty.includes('还没有处理记录') && detailFresh.sections[1].empty.includes('当前场景没有待处理的伤害'),
    '处理明细只存在内存里：重新处理后 lastDamageReport 有值，自动保存并刷新后变为空（弹窗回到“还没有处理记录”），不随工程保存');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();

  // ---------------------------------------------------------------
  step('v1.3.2 双阶段倍率：纯函数、队列归一化与工具条交互');
  const scaleMath = await ev(() => {
    const S = __tmw.Schema;
    const calc = (value, resist, attack, defense, rounding) => {
      const token = S.newToken({ name: '公式' });
      token.data.resFire = resist;
      const r = S.damageWithScale(token, value, ['fire'], 0, S.normalizeDamageScale({ attack: attack, defense: defense, rounding: rounding }));
      return r && { attackDamage: r.attackDamage, resist: r.resist, afterResistance: r.afterResistance, net: r.net };
    };
    const legacyQueue = S.normalizeDamageQueueEntry({ value: 1, types: ['fire'], ignore: 0 });
    const scaledQueue = S.normalizeDamageQueueEntry({ value: 9, types: ['fire'], ignore: 0, attackMultiplier: 0.5, defenseMultiplier: 2, rounding: 'ceil' });
    const identityQueue = S.normalizeDamageQueueEntry({ value: 1, types: ['fire'], ignore: 0, attackMultiplier: 1, defenseMultiplier: 1, rounding: 'ceil' });
    const badQueues = [
      { value: 1, types: ['fire'], ignore: 0, attackMultiplier: 0 },
      { value: 1, types: ['fire'], ignore: 0, attackMultiplier: -1 },
      { value: 1, types: ['fire'], ignore: 0, attackMultiplier: 1.234 },
      { value: 1, types: ['fire'], ignore: 0, defenseMultiplier: null },
      { value: 1, types: ['fire'], ignore: 0, rounding: 'nearest' }
    ].map(x => S.normalizeDamageQueueEntry(x));
    return {
      cases: [
        calc(9, 3, 0.5, 1, 'floor'), calc(9, 3, 0.5, 1, 'ceil'),
        calc(10, 3, 1, 0.5, 'floor'), calc(10, 3, 1, 0.5, 'ceil'),
        calc(9, 3, 0.5, 2, 'floor'), calc(9, 3, 0.5, 2, 'ceil'),
        calc(9, 0, 0.5, 0.5, 'floor'), calc(9, 0, 0.5, 0.5, 'ceil'),
        calc(10, 0, 0.29, 1, 'floor'), calc(10, 0, 0.29, 1, 'ceil'),
        calc(10, 10, 1, 10, 'floor'), calc(9, -2, 0.5, 2, 'floor')
      ],
      direct: [S.scaleDamageAmount(10, 29, 'floor'), S.scaleDamageAmount(10, 29, 'ceil')],
      defaults: S.normalizeDamageScale(undefined),
      explicit: S.normalizeDamageScale({ attack: 0.5, defense: 2, rounding: 'ceil' }),
      invalidScale: [null, {}, { attack: 0 }, { attack: 1.234 }, { defense: -1 }, { defense: null }, { rounding: 'nearest' }].map(function (s, i) {
        return i === 0 ? S.normalizeDamageScale(s) === null || S.normalizeDamageScale(s).attackHundredths === 100 : S.normalizeDamageScale(s);
      }),
      legacyQueue: legacyQueue, scaledQueue: scaledQueue, identityQueue: identityQueue, badQueues: badQueues,
      legacyKeys: Object.keys(legacyQueue).join('|'), identityKeys: Object.keys(identityQueue).join('|')
    };
  });
  check(JSON.stringify(scaleMath.cases) === JSON.stringify([
    { attackDamage: 4, resist: 3, afterResistance: 1, net: 1 },
    { attackDamage: 5, resist: 3, afterResistance: 2, net: 2 },
    { attackDamage: 10, resist: 3, afterResistance: 7, net: 3 },
    { attackDamage: 10, resist: 3, afterResistance: 7, net: 4 },
    { attackDamage: 4, resist: 3, afterResistance: 1, net: 2 },
    { attackDamage: 5, resist: 3, afterResistance: 2, net: 4 },
    { attackDamage: 4, resist: 0, afterResistance: 4, net: 2 },
    { attackDamage: 5, resist: 0, afterResistance: 5, net: 3 },
    { attackDamage: 2, resist: 0, afterResistance: 2, net: 2 },
    { attackDamage: 3, resist: 0, afterResistance: 3, net: 3 },
    { attackDamage: 10, resist: 10, afterResistance: 0, net: 0 },
    { attackDamage: 4, resist: -2, afterResistance: 6, net: 12 }
  ]), '倍率计算顺序：攻击倍率在抗性前、防御倍率在抗性后；向下 / 向上在每次乘法后各自取整，抗性后为 0 时防御倍率不能把伤害乘回来，负抗性仍抬高伤害');
  check(scaleMath.cases[0].net === 1 && scaleMath.cases[1].net === 2 && scaleMath.cases[2].net === 3 && scaleMath.cases[3].net === 4
    && scaleMath.cases[4].net === 2 && scaleMath.cases[5].net === 4 && scaleMath.cases[6].net === 2 && scaleMath.cases[7].net === 3
    && scaleMath.direct.join('/') === '2/3',
    '9×0.5 向下为 4、向上为 5，再减抗性；抗性后 7×0.5 向下为 3、向上为 4；9×0.5×0.5 逐次取整为 2 / 3；0.29 不因浮点误差算错');
  check(scaleMath.defaults.attackHundredths === 100 && scaleMath.defaults.defenseHundredths === 100 && scaleMath.defaults.rounding === 'floor'
    && scaleMath.explicit.attackHundredths === 50 && scaleMath.explicit.defenseHundredths === 200 && scaleMath.explicit.rounding === 'ceil'
    && scaleMath.invalidScale[2] === null && scaleMath.invalidScale[3] === null && scaleMath.invalidScale[4] === null && scaleMath.invalidScale[5] === null && scaleMath.invalidScale[6] === null,
    '倍率归一化：省略按 ×1 / ×1 / 向下处理，0、负数、超过两位小数、显式 null 和非法取整被拒绝');
  check(scaleMath.legacyKeys === 'value|types|ignore' && scaleMath.legacyQueue.attackMultiplier === undefined
    && JSON.stringify(scaleMath.scaledQueue) === JSON.stringify({ value: 9, types: ['fire'], ignore: 0, attackMultiplier: 0.5, defenseMultiplier: 2, rounding: 'ceil' })
    && scaleMath.identityKeys === 'value|types|ignore' && scaleMath.badQueues.every(x => x === null),
    '旧队列 { value, types, ignore } 保持原样；新队列只保存非默认倍率与取整；非法可选字段使整条丢弃');

  await ev(() => __tmw.Tools.set('select'));
  await newProject();
  await tool('damage');
  await frames();
  const scaleUiDefault = await ev(() => {
    const box = document.getElementById('tool-options'), a = document.getElementById('damage-attack-multiplier'), d = document.getElementById('damage-defense-multiplier');
    const group = box.querySelector('.damage-scale-group');
    return {
      a: a && a.value, d: d && d.value, options: a ? Array.from(a.options).map(o => o.textContent) : [],
      dOptions: d ? Array.from(d.options).map(o => o.textContent) : [],
      labels: a && d ? [a.closest('label').querySelector('span').textContent, d.closest('label').querySelector('span').textContent] : [],
      titles: a && d ? [a.getAttribute('title') || a.closest('label').getAttribute('title') || '', d.closest('label').getAttribute('title') || ''] : [],
      rounding: !!document.getElementById('damage-rounding'), custom: !!document.querySelector('.damage-multiplier-custom'),
      ui: { ap: __tmw.state.ui.damageAttackPreset, a: __tmw.state.ui.damageAttackMultiplier, dp: __tmw.state.ui.damageDefensePreset,
        d: __tmw.state.ui.damageDefenseMultiplier, round: __tmw.state.ui.damageRounding },
      group: !!group, overflow: box.scrollWidth > box.clientWidth + 1, height: Math.round(box.getBoundingClientRect().height),
      persistent: Object.keys(__tmw.Schema.newToken({}).data).filter(k => /multiplier|rounding/i.test(k))
    };
  });
  check(scaleUiDefault.a === '1' && scaleUiDefault.d === '1' && scaleUiDefault.options.join('|') === '×1（原值）|×0.5|×2|×10|自定义…'
    && scaleUiDefault.dOptions.join('|') === scaleUiDefault.options.join('|') && scaleUiDefault.labels.join('|') === '攻击（抗性前）|防御（抗性后）'
    && scaleUiDefault.ui.ap === '1' && scaleUiDefault.ui.a === 1 && scaleUiDefault.ui.dp === '1' && scaleUiDefault.ui.d === 1 && scaleUiDefault.ui.round === 'floor'
    && scaleUiDefault.rounding === false && scaleUiDefault.custom === false && scaleUiDefault.group && !scaleUiDefault.overflow && scaleUiDefault.height < 100,
    '伤害工具新增两个独立倍率，默认都是 ×1（原值），标签写明“攻击（抗性前）”“防御（抗性后）”；没有默认自定义框 / 取整框，工具条仍两行不溢出');
  check(scaleUiDefault.persistent.length === 0 && scaleUiDefault.titles[0].includes('计算抗性前') && scaleUiDefault.titles[1].includes('抗性之后'),
    '倍率只是伤害工具的会话参数，不是棋子 / 工程字段；两个选项的悬浮说明写清在抗性前或抗性后生效');

  const scaleHistBefore = await historyInfo();
  const scaleProjectBefore = await ev(() => JSON.stringify(__tmw.project()));
  await setMultiplier('attack', '0.5');
  const scalePreset = await ev(() => ({ a: document.getElementById('damage-attack-multiplier').value, d: document.getElementById('damage-defense-multiplier').value,
    rounding: !!document.getElementById('damage-rounding'), roundingValue: document.getElementById('damage-rounding') && document.getElementById('damage-rounding').value,
    ui: Object.assign({}, __tmw.state.ui) }));
  check(scalePreset.a === '0.5' && scalePreset.d === '1' && scalePreset.rounding && scalePreset.roundingValue === 'floor'
    && scalePreset.ui.damageAttackMultiplier === 0.5 && scalePreset.ui.damageDefenseMultiplier === 1 && scalePreset.ui.damageRounding === 'floor',
    '选择预设 ×0.5 立即生效，并显示默认“向下取整”');
  await setMultiplier('defense', '2');
  const scaleBoth = await ev(() => ({ a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier, rounding: !!document.getElementById('damage-rounding') }));
  check(scaleBoth.a === 0.5 && scaleBoth.d === 2 && scaleBoth.rounding, '两个倍率可同时设为不同的非 1 值（攻击 ×0.5 + 防御 ×2），无需模式开关');
  await setMultiplier('attack', '2');
  const scaleInteger = await ev(() => ({ a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier,
    rounding: !!document.getElementById('damage-rounding'), value: __tmw.state.ui.damageRounding }));
  check(scaleInteger.a === 2 && scaleInteger.d === 2 && !scaleInteger.rounding && scaleInteger.value === 'floor',
    '两侧都是整数倍率时隐藏取整选项，不影响无小数的结果');
  await setMultiplier('attack', '0.5');
  await setRounding('ceil');
  const scaleCeil = await ev(() => ({ value: __tmw.state.ui.damageRounding, shown: document.getElementById('damage-rounding').value }));
  check(scaleCeil.value === 'ceil' && scaleCeil.shown === 'ceil', '任一侧带小数时可选择向上取整，两侧共用该规则');
  await setMultiplier('defense', 'custom', 1.25);
  await setMultiplier('attack', 'custom', 0.29);
  const scaleCustom = await ev(() => {
    const box = document.getElementById('tool-options');
    return { a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier, ap: __tmw.state.ui.damageAttackPreset,
      dp: __tmw.state.ui.damageDefensePreset, ac: document.getElementById('damage-attack-custom').value, dc: document.getElementById('damage-defense-custom').value,
      rounding: document.getElementById('damage-rounding').value, overflow: box.scrollWidth > box.clientWidth + 1, height: Math.round(box.getBoundingClientRect().height) };
  });
  check(scaleCustom.a === 0.29 && scaleCustom.d === 1.25 && scaleCustom.ap === 'custom' && scaleCustom.dp === 'custom'
    && scaleCustom.ac === '0.29' && scaleCustom.dc === '1.25' && scaleCustom.rounding === 'ceil' && !scaleCustom.overflow && scaleCustom.height < 100,
    '选择“自定义…”才出现数字框，两枚小数倍率可同时保留，向上取整在 1440×900 下仍不溢出');
  await setMultiplier('defense', 'custom', 2);
  await setMultiplier('attack', 'custom', 3);
  const scaleCustomInteger = await ev(() => ({ a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier,
    rounding: !!document.getElementById('damage-rounding'), ceil: __tmw.state.ui.damageRounding }));
  check(scaleCustomInteger.a === 3 && scaleCustomInteger.d === 2 && !scaleCustomInteger.rounding && scaleCustomInteger.ceil === 'ceil',
    '自定义框输入整数后取整选项随即收起，既不重建工具条也不丢失当前会话的取整选择');
  check(await historyInfo().then(h => JSON.stringify(h) === JSON.stringify(scaleHistBefore)) && (await ev(() => JSON.stringify(__tmw.project()))) === scaleProjectBefore,
    '调整倍率与取整只改工具会话状态，不判定、不写工程或历史');

  await ev(() => __tmw.Tools.set('select'));
  await tool('damage');
  await frames();
  const scaleKept = await ev(() => ({ a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier, r: __tmw.state.ui.damageRounding,
    ap: __tmw.state.ui.damageAttackPreset, dp: __tmw.state.ui.damageDefensePreset, custom: !!document.querySelector('.damage-multiplier-custom'),
    ac: document.getElementById('damage-attack-custom').value, dc: document.getElementById('damage-defense-custom').value,
    rounding: !!document.getElementById('damage-rounding') }));
  check(scaleKept.a === 3 && scaleKept.d === 2 && scaleKept.r === 'ceil' && scaleKept.ap === 'custom' && scaleKept.dp === 'custom'
    && scaleKept.custom && scaleKept.ac === '3' && scaleKept.dc === '2' && !scaleKept.rounding,
    '离开伤害工具再进入，两枚倍率、自定义输入与取整方式原样保留（两侧都是整数倍率，取整框仍收起）');

  // ---------------------------------------------------------------
  step('v1.3.2 倍率在首条、队列快照、处理明细与刷新中的行为');
  await newProject();
  const mxIds = await addTokens([
    { name: '攻守', col: 4, row: 3, hpCurrent: 30, hpMax: 30, resFire: 2 },
    { name: '护盾', col: 7, row: 3, hpCurrent: 30, hpMax: 30 }
  ]);
  await ev(id => __tmw.actions.updateToken(id, 'data', { shieldCurrent: 6 }, '测试准备'), mxIds[1]);
  await tool('damage');
  const mxGrid = await ev(() => Object.assign({}, __tmw.scene().grid));
  const mxCell = (col, row) => ({ mx: mxGrid.offsetX + (col + 0.5) * mxGrid.size, my: mxGrid.offsetY + (row + 0.5) * mxGrid.size });

  // 9 × 0.5 → 向下 4；4 − 火焰抗性 2 = 2；× 防御 2 = 4（首条冻结为 4）。
  await prepareDamage(9, 'fire', '', 1);
  await setMultiplier('attack', '0.5');
  await setMultiplier('defense', '2');
  await setRounding('floor');
  await clearToasts();
  await clickMap(mxCell(4, 3).mx, mxCell(4, 3).my);
  const mxHead = await ev(id => {
    const A = __tmw, t = A.findToken(id), s = A.scene(), h = A.History;
    return { mark: t.data.damageMark, hp: t.data.hpCurrent, shield: t.data.shieldCurrent, queue: A.Schema.damageQueueOf(t).length,
      undo: h.undoStack.length, label: h.undoLabel(), toast: document.getElementById('toast-root').innerText };
  }, mxIds[0]);
  check(mxHead.mark === 4 && mxHead.hp === 30 && mxHead.shield === 0 && mxHead.queue === 0 && mxHead.label === '伤害判定'
    && mxHead.toast.includes('新增首条 1 枚') && mxHead.toast.includes('1 枚共 4 点待处理伤害'),
    '首条按完整顺序冻结：9 × 攻击 0.5 向下为 4，减火焰抗性 2 得 2，× 防御 2 得 4；点击只挂起、不改 HP / 护盾');
  await setMultiplier('attack', '10');
  await setMultiplier('defense', '10');
  const mxHeadFrozen = await ev(id => ({ mark: __tmw.findToken(id).data.damageMark, hp: __tmw.findToken(id).data.hpCurrent }), mxIds[0]);
  check(mxHeadFrozen.mark === 4 && mxHeadFrozen.hp === 30, '判定后把两个倍率改成 ×10，不改写已冻结的首条');
  await page.locator('#btn-apply-damage').click();
  await frames();
  const mxAfterFirst = await ev(id => { const A = __tmw, t = A.findToken(id); return { hp: t.data.hpCurrent, shield: t.data.shieldCurrent,
    mark: t.data.damageMark, queue: A.Schema.damageQueueOf(t).length, ap: A.state.ui.damageAttackMultiplier, dp: A.state.ui.damageDefenseMultiplier }; }, mxIds[0]);
  check(mxAfterFirst.hp === 26 && mxAfterFirst.shield === 0 && mxAfterFirst.mark === null && mxAfterFirst.queue === 0
    && mxAfterFirst.ap === 10 && mxAfterFirst.dp === 10,
    '“处理伤害”按冻结的首条 4 扣生命值 30→26，不改写倍率输入；伤害工具参数与其他值一样，处理完成后仍留在工具条上');

  // 新首条：7 × 2 − 2 = 12；随后 0.5 / 0.5 / 向上取整的 9 进入队列。
  await prepareDamage(7, 'fire', '', 1);
  await setMultiplier('attack', '2');
  await setMultiplier('defense', '1');
  await clickMap(mxCell(4, 3).mx, mxCell(4, 3).my);
  const mxHead12 = await ev(id => __tmw.findToken(id).data.damageMark, mxIds[0]);
  await prepareDamage(9, 'fire', '', 1);
  await setMultiplier('attack', '0.5');
  await setMultiplier('defense', '0.5');
  await setRounding('ceil');
  await clearToasts();
  await clickMap(mxCell(4, 3).mx, mxCell(4, 3).my);
  const mxQueued = await ev(id => {
    const A = __tmw, t = A.findToken(id);
    return { mark: t.data.damageMark, hp: t.data.hpCurrent, queue: A.Schema.damageQueueOf(t).map(e => Object.assign({}, e, { types: e.types.slice() })),
      toast: document.getElementById('toast-root').innerText };
  }, mxIds[0]);
  check(mxHead12 === 12 && mxQueued.mark === 12 && mxQueued.hp === 26 && mxQueued.queue.length === 1
    && JSON.stringify(mxQueued.queue) === JSON.stringify([{ value: 9, types: ['fire'], ignore: 0, attackMultiplier: 0.5, defenseMultiplier: 0.5, rounding: 'ceil' }])
    && mxQueued.toast.includes('入队 1 枚（原始伤害合计 9，处理时才算抗性）'),
    '已有首条时只追加一条队列（不因两个倍率多占条目），保存原始值 9 与攻击 ×0.5、防御 ×0.5、向上取整的快照；首条 12 不变');
  await page.click('#btn-undo');
  await frames();
  const mxQueueUndo = await ev(id => ({ mark: __tmw.findToken(id).data.damageMark, len: __tmw.Schema.damageQueueOf(__tmw.findToken(id)).length }), mxIds[0]);
  await page.click('#btn-redo');
  await frames();
  const mxQueueRedo = await rawQueues();
  check(mxQueueUndo.mark === 12 && mxQueueUndo.len === 0 && JSON.stringify(mxQueueRedo['攻守']) === JSON.stringify(mxQueued.queue),
    '撤销入队移除整条记录（首条保留），重做完整恢复原始值、两个倍率与取整方式');
  await setMultiplier('attack', '10');
  await setMultiplier('defense', '10');
  const mxQueueAfterEdit = await rawQueues();
  check(JSON.stringify(mxQueueAfterEdit['攻守']) === JSON.stringify(mxQueued.queue),
    '入队后再改工具条倍率，不改写已提交的队列快照');

  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('damage');
  await frames();
  const mxReloaded = await ev(id => {
    const A = __tmw, t = A.findToken(id);
    return { mark: t.data.damageMark, hp: t.data.hpCurrent, queue: A.Schema.damageQueueOf(t).map(e => Object.assign({}, e, { types: e.types.slice() })),
      ap: A.state.ui.damageAttackMultiplier, dp: A.state.ui.damageDefenseMultiplier, rounding: A.state.ui.damageRounding,
      roundShown: !!document.getElementById('damage-rounding'), custom: !!document.querySelector('.damage-multiplier-custom') };
  }, mxIds[0]);
  check(mxReloaded.mark === 12 && mxReloaded.hp === 26
    && JSON.stringify(mxReloaded.queue) === JSON.stringify(mxQueued.queue)
    && mxReloaded.ap === 1 && mxReloaded.dp === 1 && mxReloaded.rounding === 'floor' && !mxReloaded.roundShown && !mxReloaded.custom,
    '自动保存并刷新：未结算首条、队列原始值与可选倍率 / 取整快照完整恢复；工具条两枚倍率与取整复位为 ×1 / 向下');
  await page.locator('#btn-damage-detail').click();
  await frames();
  const mxDetailPending = await readDetail();
  const mxPendingLines = mxDetailPending.sections[1].tokens.find(t => t.name === '攻守').lines;
  check(JSON.stringify(mxPendingLines) === JSON.stringify(['首条：-12（已计抗性、倍率，冻结）', '队列 1：火焰 9（攻击 ×0.5、防御 ×0.5；向上取整）（处理时才算抗性）']),
    '刷新后的“当前待处理”仍能显示首条冻结值，以及队列的攻击 / 防御倍率和向上取整方式');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();

  // 刷新后工具条是默认 ×1，再把当前控件改成 ×10 / ×10；已入队伤害仍按自己的快照结算。
  await setMultiplier('attack', '10');
  await setMultiplier('defense', '10');
  const mxPendingAgain = await rawQueues();
  check(JSON.stringify(mxPendingAgain['攻守']) === JSON.stringify(mxQueued.queue), '刷新后把两枚倍率改成 ×10，仍不改写已入队的旧快照');
  await page.locator('#btn-apply-damage').click();
  await frames();
  const mxSettled = await ev(id => {
    const A = __tmw, t = A.findToken(id), r = A.UI.lastDamageReport && A.UI.lastDamageReport.result;
    const d = r && r.details.find(x => x.name === '攻守');
    return { hp: t.data.hpCurrent, mark: t.data.damageMark, queue: A.Schema.damageQueueOf(t).length,
      ap: A.state.ui.damageAttackMultiplier, dp: A.state.ui.damageDefenseMultiplier,
      result: r && { processed: r.processed, totalDamage: r.totalDamage, hpDamage: r.hpDamage, queued: r.queued },
      rows: d ? d.rows.map(x => ({ kind: x.kind, value: x.value, attackMultiplier: x.attackMultiplier, defenseMultiplier: x.defenseMultiplier,
        rounding: x.rounding, resist: x.resist, net: x.net, shield: x.shield, armor: x.armor, hp: x.hp })) : null };
  }, mxIds[0]);
  check(mxSettled.hp === 12 && mxSettled.mark === null && mxSettled.queue === 0 && mxSettled.ap === 10 && mxSettled.dp === 10
    && JSON.stringify(mxSettled.result) === JSON.stringify({ processed: 1, totalDamage: 14, hpDamage: 14, queued: 1 }),
    '处理仍按提交快照：先扣冻结首条 12（HP 26→14），再算队列 ⌈9×0.5⌉=5、减抗性 2 得 3、⌈3×0.5⌉=2（HP 14→12）；之后工具条仍保留当前 ×10 / ×10');
  check(JSON.stringify(mxSettled.rows) === JSON.stringify([
    { kind: 'head', value: null, attackMultiplier: undefined, defenseMultiplier: undefined, rounding: undefined, resist: null, net: 12, shield: 0, armor: 0, hp: 12 },
    { kind: 'queue', value: 9, attackMultiplier: 0.5, defenseMultiplier: 0.5, rounding: 'ceil', resist: 2, net: 2, shield: 0, armor: 0, hp: 2 }
  ]), '处理明细结果保留队列当前抗性 2、净值 2，以及提交时的攻击 / 防御倍率和取整方式（首条已冻结，没有倍率原字段）');
  await page.locator('#btn-damage-detail').click();
  await frames();
  const mxDetailDone = await readDetail();
  const mxDoneRows = mxDetailDone.sections[0].tokens.find(t => t.name === '攻守').rows;
  check(JSON.stringify(mxDoneRows) === JSON.stringify([
    ['首条', '判定时已计抗性、倍率（冻结）', '—', '-12', '生命值 12', ''],
    ['队列 1', '火焰 9（攻击 ×0.5、防御 ×0.5；向上取整）', '2', '2', '生命值 2', '']
  ]), '“处理明细”表格显示首条已计倍率，并在队列行显示攻击 ×0.5、防御 ×0.5、向上取整、抗性 2 与净值 2');
  await page.locator('#modal-root .modal-foot button:text-is("关闭")').click();
  await frames();
  await ev(() => __tmw.Tools.set('select'));
  await tool('damage');
  await frames();
  const mxResetAfter = await ev(() => ({ a: __tmw.state.ui.damageAttackMultiplier, d: __tmw.state.ui.damageDefenseMultiplier,
    r: __tmw.state.ui.damageRounding, shown: !!document.getElementById('damage-rounding') }));
  check(mxResetAfter.a === 10 && mxResetAfter.d === 10 && mxResetAfter.r === 'floor' && !mxResetAfter.shown,
    '处理后再切换工具，倍率与取整仍保留在工具条上；已处理完的状态不受影响');

  // 防御倍率位于抗性之后、扣护盾之前：10 × 0.5 = 5，由护盾 6 全吸收，生命值不动。
  await ev(() => __tmw.Tools.set('select'));
  await newProject();
  const guardIds = await addTokens([{ name: '减半盾', col: 4, row: 3, hpCurrent: 30, hpMax: 30 }]);
  await ev(id => __tmw.actions.updateToken(id, 'data', { shieldCurrent: 6 }, '测试准备'), guardIds[0]);
  await tool('damage');
  const guardGrid = await ev(() => Object.assign({}, __tmw.scene().grid));
  const guardCell = { mx: guardGrid.offsetX + 4.5 * guardGrid.size, my: guardGrid.offsetY + 3.5 * guardGrid.size };
  await prepareDamage(10, 'fire', '', 1);
  await setMultiplier('defense', '0.5');
  await setRounding('floor');
  await clickMap(guardCell.mx, guardCell.my);
  const guardMark = await ev(id => { const t = __tmw.findToken(id); return { mark: t.data.damageMark, hp: t.data.hpCurrent, shield: t.data.shieldCurrent }; }, guardIds[0]);
  check(guardMark.mark === 5 && guardMark.hp === 30 && guardMark.shield === 6,
    '防御倍率在结算前已作用于待处理值：10 × 0.5 向下为 5，点击时只挂起 -5，未动护盾与生命值');
  await page.locator('#btn-apply-damage').click();
  await frames();
  const guardDone = await ev(id => { const t = __tmw.findToken(id); return { hp: t.data.hpCurrent, shield: t.data.shieldCurrent, mark: t.data.damageMark }; }, guardIds[0]);
  check(guardDone.hp === 30 && guardDone.shield === 1 && guardDone.mark === null,
    '防御倍率在抗性之后、扣护盾之前：5 点由护盾 6 吸收后余 1，生命值不扣；不是先由护盾吸收 6 再把余下 4 减半');

  // ---------------------------------------------------------------
  step('v1.3.2 自定义倍率、取整与溢出的校验，以及整次拒绝');
  await ev(() => __tmw.Tools.set('select'));
  await newProject();
  const badIds = await addTokens([{ name: '倍率校验', col: 4, row: 3, hpCurrent: 20, hpMax: 20 }]);
  await tool('damage');
  const badGrid = await ev(() => Object.assign({}, __tmw.scene().grid));
  const badCell = { mx: badGrid.offsetX + 4.5 * badGrid.size, my: badGrid.offsetY + 3.5 * badGrid.size };
  const badApi = await ev(id => {
    const A = __tmw, g = A.scene().grid, t = A.findToken(id);
    const sq = A.Tools.hitSquare(A.scene(), 1, g.offsetX + 4.5 * g.size, g.offsetY + 3.5 * g.size);
    const reason = scale => A.actions.judgeDamage(10, ['fire'], sq, 0, undefined, scale).reason;
    const before = JSON.stringify({ mark: t.data.damageMark, queue: t.data.damageQueue, hp: t.data.hpCurrent });
    const hist = A.History.undoStack.length;
    const attackBad = [null, 0, -1, 0.001, 1.234, NaN, Infinity, '2'].map(v => reason({ attack: v }));
    const defenseBad = [null, 0, -1, 0.001, 1.234, NaN, Infinity, '2'].map(v => reason({ defense: v }));
    const roundingBad = [null, 'nearest', 1].map(v => reason({ rounding: v }));
    const shapeBad = ['x', [], true].map(v => reason(v));
    const overflow = A.actions.judgeDamage(Number.MAX_SAFE_INTEGER, ['fire'], sq, 0, undefined, { attack: 2 });
    return { attackBad, defenseBad, roundingBad, shapeBad, overflow: overflow.ok + ':' + overflow.reason,
      unchanged: JSON.stringify({ mark: t.data.damageMark, queue: t.data.damageQueue, hp: t.data.hpCurrent }) === before,
      histSame: A.History.undoStack.length === hist, boundary: A.Schema.normalizeDamageScale({ attack: 0.01, defense: 999.99 }) };
  }, badIds[0]);
  check(badApi.attackBad.every(x => x === 'invalid-attack') && badApi.defenseBad.every(x => x === 'invalid-defense')
    && badApi.roundingBad.every(x => x === 'invalid-rounding') && badApi.shapeBad.every(x => x === 'invalid-scale'),
    '动作层拒绝两枚倍率的 null / 0 / 负数 / 不足 0.01 / 超过两位小数 / NaN / Infinity / 字符串，以及非法取整和整个参数对象');
  check(badApi.overflow === 'false:damage-overflow' && badApi.unchanged && badApi.histSame
    && badApi.boundary.attackHundredths === 1 && badApi.boundary.defenseHundredths === 99999 && badApi.boundary.rounding === 'floor',
    '倍率导致结果超出安全整数时返回 damage-overflow；所有非法调用不写标记、队列、HP 或历史；0.01 到 999.99 的两位小数边界可接受');

  await prepareDamage(10, 'fire', '', 1);
  await setMultiplier('attack', 'custom', '');
  await clearToasts();
  await clickMap(badCell.mx, badCell.my);
  const badAttackToast = await toastText();
  await setMultiplier('attack', '1');
  await setMultiplier('defense', 'custom', '');
  await clearToasts();
  await clickMap(badCell.mx, badCell.my);
  const badDefenseToast = await toastText();
  await setMultiplier('defense', '1');
  await setMultiplier('attack', 'custom', '1.234');
  await clearToasts();
  await clickMap(badCell.mx, badCell.my);
  const badDecimalsToast = await toastText();
  const badAfterUi = await ev(id => { const t = __tmw.findToken(id); return { mark: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length, hp: t.data.hpCurrent, label: __tmw.History.undoLabel() }; }, badIds[0]);
  check(badAttackToast.includes('攻击倍率必须填写大于 0、最多两位小数的数值') && badDefenseToast.includes('防御倍率必须填写大于 0、最多两位小数的数值')
    && badDecimalsToast.includes('攻击倍率必须填写大于 0、最多两位小数的数值') && badAfterUi.mark === null && badAfterUi.queue === 0 && badAfterUi.hp === 20,
    '界面在自定义倍数留空或超过两位小数时分别对攻击 / 防御给出提示，整次点击不写任何伤害');
  await setMultiplier('attack', 'custom', '0.01');
  await setMultiplier('defense', '1');
  await clearToasts();
  await clickMap(badCell.mx, badCell.my);
  const minBoundary = await ev(id => { const t = __tmw.findToken(id); return { mark: t.data.damageMark, hp: t.data.hpCurrent, label: __tmw.History.undoLabel() }; }, badIds[0]);
  check(minBoundary.mark === 0 && minBoundary.hp === 20 && minBoundary.label === '伤害判定',
    '自定义倍率 0.01 是合法下界：10 × 0.01 向下为 0，首条记 ZERO，不扣生命值');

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
