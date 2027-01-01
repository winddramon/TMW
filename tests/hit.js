// 1.2.0 专项验收：命中判定工具、HIT! / MISS 标记、回避字段与角色卡最终数值解析。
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  await page.addInitScript(() => {
    window.__markTexts = [];
    const proto = CanvasRenderingContext2D.prototype, orig = proto.fillText;
    proto.fillText = function (text, x, y, maxWidth) {
      if (text === 'HIT!' || text === 'MISS') {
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
  const hitValueInput = () => page.locator('#hit-value');
  const hitRangeInput = () => page.locator('#hit-range');
  const clearToasts = () => ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const toastText = () => page.locator('#toast-root').innerText();
  const marks = () => ev(() => {
    const out = {};
    __tmw.scene().tokens.forEach(t => { out[t.base.name] = t.data.hitMark; });
    return out;
  });
  const dataWithoutMarks = () => ev(() => JSON.stringify(__tmw.scene().tokens.map(t => {
    const data = Object.assign({}, t.data); delete data.hitMark;
    return { id: t.id, name: t.base.name, visible: t.base.visible, locked: t.base.locked, x: t.base.x, y: t.base.y, sizeCells: t.base.sizeCells, data: data };
  })));
  const historyInfo = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  const newProject = async () => {
    const old = await ev(() => __tmw.state.project.id);
    await page.locator('#left button:text-is("新建工程")').click();
    await page.waitForFunction(id => __tmw.state.project.id !== id, old, { timeout: 8000 });
    await frames();
  };
  const prepareHit = async (value, range) => {
    if ((await ev(() => __tmw.Tools.currentId)) !== 'hit') await tool('hit');
    await hitValueInput().fill(String(value));
    await hitRangeInput().selectOption(String(range));
    // 1.5.1 起目标阵营默认“敌人”：判定用例一律显式回到“全部阵营”、不反转。
    await page.locator('#hit-faction').selectOption('');
    await page.locator('#hit-faction-invert').setChecked(false);
    await frames();
  };
  const addTokens = defs => ev(defs => {
    const A = __tmw, s = A.scene(), g = s.grid;
    return defs.map(d => {
      const x = d.x !== undefined ? d.x : g.offsetX + (d.col + 0.5) * g.size;
      const y = d.y !== undefined ? d.y : g.offsetY + (d.row + 0.5) * g.size;
      const t = A.actions.addToken({ name: d.name, x: x, y: y, sizeCells: d.sizeCells || 1, color: d.color });
      const data = {}, base = {};
      ['evasion', 'hpCurrent', 'hpMax', 'mpCurrent', 'mpMax', 'spCurrent', 'spMax', 'status', 'deathThreshold'].forEach(k => {
        if (d[k] !== undefined) data[k] = d[k];
      });
      if (Object.keys(data).length) A.actions.updateToken(t.id, 'data', data, '测试准备');
      ['locked', 'visible'].forEach(k => { if (d[k] !== undefined) base[k] = d[k]; });
      if (Object.keys(base).length) A.actions.updateToken(t.id, 'base', base, '测试准备');
      return t.id;
    });
  }, defs);
  const tableInput = (id, field) => page.locator('#bottom-body tr[data-id="' + id + '"] input[data-field="' + field + '"]');
  const rightInput = label => page.locator('#right label.field:has(span.field-label:text-is("' + label + '"))').locator('input, textarea, select');

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });

  // ---------------------------------------------------------------
  step('版本号、工具顺序、字段注册与默认界面');
  const boot = await ev(() => {
    const A = __tmw, S = A.Schema;
    return {
      version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText,
      tools: Array.from(document.querySelectorAll('#tool-buttons .tool-btn')).map(b => ({ id: b.getAttribute('data-tool') || b.getAttribute('data-menu'), text: b.innerText.trim() })),
      fields: S.FIELDS.map(f => f.id), evasion: Object.assign({}, S.FIELD_MAP.evasion),
      fresh: S.newToken({}), hitDef: { label: A.Tools.defs.hit.label, cursor: A.Tools.defs.hit.cursor }
    };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version) && boot.button.includes('更新履历'), '应用版本号是三段式版本号，顶栏版本按钮同步显示');
  check(boot.tools.map(t => t.text).join('|') === '选择|移动|形状|地形|线条|迷雾|指示|命中|伤害' && boot.tools.map(t => t.id).join('|') === 'select|pan|shape|terrain|line|fog|indicate|hit|damage' && boot.hitDef.label === '命中' && boot.hitDef.cursor === 'crosshair',
    '“命中”仍紧接在“指示”子菜单入口之后，“伤害”排在命中之后：' + boot.tools.map(t => t.text).join('、'));
  check(boot.fields.join('|') === 'name|initiative|hpCurrent|hpMax|shieldCurrent|armorCurrent|mpCurrent|mpMax|spCurrent|spMax|evasion|resPhysical|resMagic|resFire|resCold|resLightning|resRadiant|resNecrotic|resAcid|resPoison|status'
    && boot.evasion.label === '回避' && boot.evasion.type === 'number' && boot.evasion.integer === true && boot.evasion.group === 'data',
    '回避登记在扩展后的 MP / SP 四列之后、“状态/备注”之前，是可编辑的整数字段');
  check(boot.fresh.data.evasion === null && boot.fresh.data.hitMark === null, '新棋子的回避与命中标记默认为空（null），没有标记不会绘制任何东西');

  await tool('hit');
  const hitDefault = await ev(() => ({
    tool: __tmw.Tools.currentId, value: __tmw.state.ui.hitValue, range: __tmw.state.ui.hitRange,
    input: document.getElementById('hit-value').value, type: document.getElementById('hit-value').type,
    step: document.getElementById('hit-value').getAttribute('step'), rangeValue: document.getElementById('hit-range').value,
    rangeOptions: Array.from(document.querySelectorAll('#hit-range option')).map(o => o.value + ':' + o.textContent),
    filter: (function () {
      const s = document.getElementById('hit-faction'), c = document.getElementById('hit-faction-invert');
      return s && c ? { label: s.previousElementSibling ? s.previousElementSibling.textContent : '',
        options: Array.from(s.querySelectorAll('option')).map(o => o.value + ':' + o.textContent), value: s.value, checked: c.checked } : null;
    })(),
    buttons: Array.from(document.querySelectorAll('#tool-options button')).map(b => b.textContent),
    optionsTop: document.getElementById('tool-options').getBoundingClientRect().top, topbarBottom: document.getElementById('topbar').getBoundingClientRect().bottom
  }));
  check(hitDefault.tool === 'hit' && hitDefault.value === null && hitDefault.input === '' && hitDefault.type === 'number' && hitDefault.step === '1',
    '选中“命中”后第二行出现命中值输入框，初始为空且只接受整数步进');
  check(hitDefault.range === 1 && hitDefault.rangeValue === '1' && hitDefault.rangeOptions.join('|') === '1:1 格|2:2 格|3:3 格|4:4 格|5:5 格',
    '命中范围为 1～5 格的选项，默认 1 格');
  check(hitDefault.buttons.includes('清除命中标记') && hitDefault.buttons.includes('退出命中工具') && hitDefault.optionsTop >= hitDefault.topbarBottom - 1,
    '第二行提供清除标记与退出工具，工具选项条位于顶栏下方');
  check(hitDefault.filter && hitDefault.filter.label === '目标阵营' && hitDefault.filter.value === 'fac_enemy' && hitDefault.filter.checked === false
    && hitDefault.filter.options.join('|') === ':全部阵营|fac_none:无|fac_ally:盟友|fac_enemy:敌人|fac_third:第三方',
    '命中工具条的“目标阵营”下拉框默认“敌人”（仍可选“全部阵营”不过滤）并列出四个内置阵营，“反转”复选框默认不勾选');
  const tableLayout = await ev(() => {
    const A = __tmw, body = document.getElementById('bottom-body'), table = body.querySelector('table.data');
    const heads = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent);
    const bounds = Array.from(table.querySelectorAll('tbody tr:first-child input')).every(i => {
      const r = i.getBoundingClientRect(), td = i.closest('td').getBoundingClientRect();
      return r.left >= td.left - 1 && r.right <= td.right + 1;
    });
    return { heads: heads, cells: A.UI.tableFields().map(f => f.id), scroll: body.scrollWidth, client: body.clientWidth, bounds: bounds };
  });
  check(tableLayout.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && tableLayout.cells.includes('evasion'),
    '默认折叠时回避列始终可见，护盾 / 装甲余额紧随 MHP：' + tableLayout.heads.join('、'));
  await page.locator('#btn-toggle-mana').click();
  await frames();
  const expandedHeads = await page.locator('#bottom-body thead th').allTextContents();
  check(expandedHeads.join('|') === '#|名称|先攻|HP|MHP|盾|装|MP|MMP|SP|MSP|回避|状态/备注|排序|操作',
    '展开 MP / SP 四列后，回避仍排在 MSP 之后、状态/备注之前：' + expandedHeads.join('、'));
  const expandedLayout = await ev(() => {
    const body = document.getElementById('bottom-body'), ops = Array.from(body.querySelectorAll('td.ops'));
    return { scroll: body.scrollWidth, client: body.clientWidth, opsFit: ops.every(td => td.scrollWidth <= td.clientWidth + 1) };
  });
  check(expandedLayout.scroll <= expandedLayout.client + 1 && expandedLayout.opsFit && tableLayout.bounds,
    '1440×900 下完整 15 列不产生横向滚动，各输入框与操作按钮不溢出单元格');
  await page.locator('#btn-toggle-mana').click();
  await frames();

  // ---------------------------------------------------------------
  step('角色卡最终数值解析：回避与 HP / MP / SP');
  const parse = await ev(() => {
    const S = __tmw.Schema;
    const info = text => S.cardInfo(text);
    const evd = text => info('测试角色\n' + text).evasion;
    const hp = text => info('测试角色\n' + text).maxHp;
    const triple = text => { const r = info('测试角色\n' + text); return [r.maxHp, r.maxMp, r.maxSp]; };
    return {
      js: info('js\nHP 10+(体质+力量/2)x5+力量x2=10+25=35+4=39\nMP智力+魅力=9\nSP魅力+体质=5\n回避:15+敏捷/2=15+4=19+4').evasion,
      rain: evd('回避:12+敏捷=20+1'), flight: evd('回避：15+敏捷/2=20（飞行时额外+1）'),
      shield: evd('回避:15+敏捷/2=19+2\n战斗开始时获得5护盾，有护盾时闪避+1'), wild: evd('回避：15+敏捷=19+4=23'),
      simple: evd('回避18'), colon: info('测试角色\n回避：18').evasion, alias: evd('闪避：17'), md: evd('- **闪避**：17'), md2: evd('**回避** 18'),
      sameLine: info('逐秋\nSP 11  回避18'), spaced: evd('- 闪避 = 18'), plus: evd('回避：18+2（有护盾时+1）'),
      firstBlock: evd('回避：20\n【动物伙伴】\n回避:15+敏捷/2=19+2'),
      incomplete: evd('回避：15+敏捷/2'), zeroResult: evd('回避：15+敏捷/2=0'), prose1: evd('每有4点飞行技能，便获得+1闪避和命中奖励'),
      prose2: evd('战斗开始时获得5护盾，有护盾时闪避+1'), prose3: evd('回避能力提高，数值为18'), rate: evd('回避率+1'), noVal: evd('回避：暂无'),
      jsFull: triple('HP 10+(体质+力量/2)x5+力量x2=10+25=35+4=39\nMP智力+魅力=9\nSP魅力+体质=5'),
      qing: hp('HP 10+（体质+力量/2）x5=45+10+10（膨胀值2/7）'), fei: hp('HP 10+（体质+力量/2）x5=50+10'),
      plainAdd: hp('HP 10+5'), mult: triple('MP = 2x3+4\nSP 20-5+1'), decimal: triple('MP 20-5.4\nSP 4.4+0.2'),
      frac: triple('HP 45/50 MP 10/20 SP 5/8'), fracWord: triple('生命值：20/35 法力值 10/12 精神值 4/9'),
      noResult: triple('HP 10+（体质+力量/2）x5\nMP 智力+魅力\nSP 敏捷+体质'), alphaAdd: hp('HP 45+10（临时加值）'),
      mix: evd('回避：10+5x2=10+10+5'), fulljs: (() => { const r = info('js\nHP 10+(体质+力量/2)x5+力量x2=10+25=35+4=39\n回避:15+敏捷/2=15+4=19+4'); return [r.maxHp, r.evasion]; })()
    };
  });
  check(parse.js === 23 && parse.rain === 21 && parse.flight === 20 && parse.shield === 21 && parse.wild === 23 && parse.mix === 25,
    '算式读到最终结果：js 19+4→23、暴雨 20+1→21、荒叶 23；括号内条件加值不计，清涤飞行+1 得 20、菲塔护盾+1 得 21');
  check(parse.simple === 18 && parse.colon === 18 && parse.alias === 17 && parse.md === 17 && parse.md2 === 18 && parse.spaced === 18
    && parse.plus === 20 && parse.sameLine.evasion === 18 && parse.sameLine.maxSp === 11,
    '支持回避／闪避、全半角冒号、空格、Markdown 强调及与 SP 同行的属性：逐秋同时读到 SP 11 与回避 18');
  check(parse.firstBlock === 20, '同一张卡后面的动物伙伴 / 其他形态即使再写回避，也仍取第一段主属性：20');
  check(parse.incomplete === null && parse.zeroResult === 0 && parse.prose1 === null && parse.prose2 === null && parse.prose3 === null
    && parse.rate === null && parse.noVal === null,
    '含属性名但未算出结果的式子返回空，明确的 0 仍为有效回避值；正文中的闪避加成、回避能力 / 回避率和无数值的描述都不误读');
  check(JSON.stringify(parse.jsFull) === '[39,9,5]' && parse.qing === 65 && parse.fei === 60,
    'HP / MP / SP 同样计算最终值：js 得 HP 39，清涤 45+10+10→65，菲塔 50+10→60');
  check(parse.plainAdd === 15 && JSON.stringify(parse.mult) === '[null,10,16]' && JSON.stringify(parse.decimal) === '[null,15,5]'
    && JSON.stringify(parse.frac) === '[50,20,8]' && JSON.stringify(parse.fracWord) === '[35,12,9]',
    'HP / MP / SP 的加法、乘法、减法、小数舍入和“当前/最大”取后者均保持正确');
  check(JSON.stringify(parse.noResult) === '[null,null,null]' && parse.alphaAdd === 55 && JSON.stringify(parse.fulljs) === '[39,23]',
    '只含属性名、没有最终数值的公式不猜成首个数字；括号说明不在算式内，js 的 HP 与回避可同时读为 39 / 23');

  // ---------------------------------------------------------------
  step('回避列手动编辑、同步规则与角色卡重设');
  await newProject();
  const editIds = await addTokens([{ name: '手动甲', col: 3, row: 3 }, { name: '手动乙', col: 5, row: 3 }]);
  const editId = editIds[0];
  check(await tableInput(editId, 'evasion').inputValue() === '' && (await rightInput('回避').inputValue()) === '',
    '未绑定棋子的回避列与右侧“回避”输入框均为空');
  await tableInput(editId, 'evasion').fill('15');
  await tableInput(editId, 'evasion').press('Enter');
  await frames();
  let manual = await ev(id => ({ value: __tmw.findToken(id).data.evasion, label: __tmw.History.undoLabel() }), editId);
  check(manual.value === 15 && manual.label === '修改回避' && (await rightInput('回避').inputValue()) === '15',
    '在数据表填写回避 15 后，棋子数据与右侧面板即时同步，并记为“修改回避”');
  await rightInput('回避').fill('22');
  await rightInput('回避').press('Tab');
  await frames();
  check((await ev(id => __tmw.findToken(id).data.evasion, editId)) === 22 && (await tableInput(editId, 'evasion').inputValue()) === '22',
    '在右侧面板二次修改为 22 后，数据表同步显示');
  await tableInput(editId, 'evasion').fill('15.8');
  await tableInput(editId, 'evasion').press('Enter');
  await frames();
  const rounded = await ev(id => __tmw.findToken(id).data.evasion, editId);
  check(rounded === 16 && Number.isInteger(rounded) && (await tableInput(editId, 'evasion').inputValue()) === '16',
    '回避按整数保存：输入 15.8 会四舍五入为 16，输入框失焦后显示归一化结果');
  await tableInput(editId, 'evasion').fill('-3');
  await tableInput(editId, 'evasion').press('Enter');
  check((await ev(id => __tmw.findToken(id).data.evasion, editId)) === -3, '手动回避允许负整数，便于表示临时减益');
  await tableInput(editId, 'evasion').fill('');
  await tableInput(editId, 'evasion').press('Enter');
  check((await ev(id => __tmw.findToken(id).data.evasion, editId)) === null, '清空输入框会把回避置为 null，而不是 0');

  const formulaCard = '## 公式测试者\nHP 10+（体质+力量/2）x5=50+10\nMP = 2+3\nSP 5\n回避:15+敏捷/2=15+4=19+4\n护甲：0';
  const sharedIds = await addTokens([{ name: '公式甲', col: 3, row: 6 }, { name: '公式乙', col: 5, row: 6 }]);
  await page.locator('#bottom-body tr[data-id="' + sharedIds[0] + '"] td.idx').click();
  await page.locator('#right button:text-is("粘贴或导入角色卡")').click();
  await page.locator('#modal-root .card-bind-text').fill(formulaCard);
  const bindHint = await page.locator('#modal-root .modal-body').innerText();
  check(/识别到最大生命值 60、最大法力值 5、最大精神值 5、回避值 23/.test(bindHint) && bindHint.includes('回避:15+敏捷/2=15+4=19+4')
    && bindHint.includes('棋子的回避值会更新为识别值'),
    '绑定对话框实时识别最终 HP 60、MP 5、SP 5、回避 23，并标出回避来源与更新说明');
  await page.locator('#modal-root .modal-foot button:text-is("绑定")').click();
  await frames();
  const boundA = await ev(id => {
    const A = __tmw, t = A.findToken(id), d = t.data, c = A.Schema.cardOfToken(A.project(), t);
    return { id: t.cardId, name: t.base.name, abbr: t.base.abbr, hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], ev: d.evasion,
      card: { hp: c.maxHp, mp: c.maxMp, sp: c.maxSp, ev: c.evasion, text: c.text } };
  }, sharedIds[0]);
  check(boundA.name === '公式测试者' && boundA.abbr === '公' && boundA.hp.join('/') === '60/60' && boundA.mp.join('/') === '5/5'
    && boundA.sp.join('/') === '5/5' && boundA.ev === 23 && boundA.card.hp === 60 && boundA.card.ev === 23 && boundA.card.text === formulaCard,
    '绑定后棋子改名，HP / MP / SP 重置为识别到的最大值，回避写入 23，卡片缓存含最终数值');
  const rightSummary = await ev(() => document.getElementById('right').innerText);
  check(rightSummary.includes('卡片回避值：23') && rightSummary.includes('卡片生命值：60') && rightSummary.includes('卡片法力值：5') && rightSummary.includes('卡片精神值：5'),
    '右侧角色卡面板同时显示识别到的生命、法力、精神与回避值');
  const sameCardB = await ev(([id, text]) => {
    const A = __tmw, info = A.actions.bindCard(id, text);
    return { cardId: A.findToken(id).cardId, ev: A.findToken(id).data.evasion, infoEv: info.evasion };
  }, [sharedIds[1], formulaCard]);
  check(sameCardB.cardId === boundA.id && sameCardB.ev === 23 && sameCardB.infoEv === 23, '第二枚棋子绑定相同卡文时复用同一张卡，也读到回避 23');
  const manualBefore = await ev(id => {
    const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t);
    return { text: c.text, ev: c.evasion };
  }, sharedIds[0]);
  await tableInput(sharedIds[0], 'evasion').fill('10');
  await tableInput(sharedIds[0], 'evasion').press('Enter');
  await frames();
  const manualState = await ev(ids => {
    const A = __tmw, a = A.findToken(ids[0]), b = A.findToken(ids[1]), c = A.Schema.cardOfToken(A.project(), a);
    return { a: a.data.evasion, b: b.data.evasion, card: c.evasion, text: c.text, undoLabel: A.History.undoLabel() };
  }, sharedIds);
  check(manualState.a === 10 && manualState.b === 23 && manualState.card === 23 && manualState.text === manualBefore.text && manualState.undoLabel === '修改回避',
    '手动把公式甲的回避改为 10：只改这枚棋子，同卡公式乙仍为 23，卡库原文和识别值不变');
  await page.click('#btn-undo');
  await frames();
  check((await ev(ids => [__tmw.findToken(ids[0]).data.evasion, __tmw.findToken(ids[1]).data.evasion], sharedIds)).join('/') === '23/23', '撤销手动回避修改后公式甲恢复 23');
  await page.click('#btn-redo');
  await frames();
  check((await ev(id => __tmw.findToken(id).data.evasion, sharedIds[0])) === 10, '重做后公式甲的临时回避 10 恢复');
  // 给公式乙单独设置 30，再验证行内“重设”只覆盖当前棋子。
  await tableInput(sharedIds[1], 'evasion').fill('30');
  await tableInput(sharedIds[1], 'evasion').press('Enter');
  await frames();
  await page.locator('#bottom-body tr[data-id="' + sharedIds[0] + '"] td.ops button:text-is("重设")').click();
  await frames();
  const afterResetA = await ev(ids => ({ values: ids.map(id => __tmw.findToken(id).data.evasion), label: __tmw.History.undoLabel(), toast: document.getElementById('toast-root').innerText }), sharedIds);
  check(afterResetA.values.join('/') === '23/30' && afterResetA.label === '按角色卡重设' && afterResetA.toast.includes('已按角色卡重设“公式测试者”'),
    '行内“重设”用角色卡回避 23 覆盖公式甲的手动值，公式乙的手动 30 不受影响');
  await page.click('#btn-undo');
  await frames();
  check((await ev(ids => [__tmw.findToken(ids[0]).data.evasion, __tmw.findToken(ids[1]).data.evasion], sharedIds)).join('/') === '10/30', '撤销行内重设同时恢复公式甲的手动 10 与公式乙的 30');
  await page.click('#btn-redo');
  await frames();
  await page.locator('#btn-reset-all-cards').click();
  await frames();
  const afterResetAll = await ev(ids => ({ values: ids.map(id => __tmw.findToken(id).data.evasion), label: __tmw.History.undoLabel() }), sharedIds);
  check(afterResetAll.values.join('/') === '23/23' && afterResetAll.label === '按角色卡全部重设', '“按角色卡全部重设”把当前场景两枚引用者的回避都重置为 23');

  const updatedCardText = formulaCard.replace('回避:15+敏捷/2=15+4=19+4', '回避：15+敏捷/2=25');
  const sharedUpdate = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text);
    const p = A.project(), vals = p.scenes.flatMap(s => s.tokens.filter(t => t.cardId === cardId).map(t => t.data.evasion));
    return { ok: r.ok, synced: r.synced, cardEv: p.cards[cardId].evasion, vals: vals, label: A.History.undoLabel(), rEv: r.info.evasion };
  }, { cardId: boundA.id, text: updatedCardText });
  check(sharedUpdate.ok && sharedUpdate.synced === 2 && sharedUpdate.cardEv === 25 && sharedUpdate.rEv === 25 && sharedUpdate.vals.join('/') === '25/25' && sharedUpdate.label === '编辑角色卡',
    '编辑共享卡把回避公式改为 25：卡库缓存和两枚引用棋子同步为 25，整批记为“编辑角色卡”');
  await page.click('#btn-undo');
  await frames();
  const afterUndoCard = await ev(({ cardId, ids }) => ({ cardEv: __tmw.project().cards[cardId].evasion, vals: ids.map(id => __tmw.findToken(id).data.evasion) }), { cardId: boundA.id, ids: sharedIds });
  check(afterUndoCard.cardEv === 23 && afterUndoCard.vals.join('/') === '23/23', '撤销共享卡编辑后，卡库识别值、两枚棋子的回避和原文一起恢复');
  await page.click('#btn-redo');
  await frames();

  await tableInput(sharedIds[0], 'evasion').fill('10');
  await tableInput(sharedIds[0], 'evasion').press('Enter');
  await frames();
  const descText = updatedCardText + '\n背景：只补充描述，不改任何数值。';
  const descUpdate = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text);
    return { changed: r.changed, synced: r.synced, vals: [A.state.project.scenes[0].tokens.find(t => t.cardId === cardId).data.evasion], ids: A.state.project.scenes[0].tokens.filter(t => t.cardId === cardId).map(t => t.data.evasion) };
  }, { cardId: boundA.id, text: descText });
  check(descUpdate.changed && descUpdate.synced === 0 && descUpdate.ids.join('/') === '10/25',
    '只改共享卡描述且识别值不变时不重置棋子：公式甲的手动 10 保留，公式乙仍为卡里的 25');
  await ev(({ cardId }) => { __tmw.actions.updateCard(cardId, __tmw.project().cards[cardId].text); }, { cardId: boundA.id }); // 同文保存应为无操作
  const noopSave = await historyInfo();
  const removeEvText = updatedCardText.replace('回避：15+敏捷/2=25', '');
  const removedEv = await ev(({ cardId, text }) => {
    const A = __tmw, r = A.actions.updateCard(cardId, text);
    const p = A.project();
    return { rEv: r.info.evasion, cardEv: p.cards[cardId].evasion, vals: p.scenes[0].tokens.filter(t => t.cardId === cardId).map(t => t.data.evasion) };
  }, { cardId: boundA.id, text: removeEvText });
  check(removedEv.rEv === null && removedEv.cardEv === null && removedEv.vals.every(v => v === null),
    '共享卡删掉回避属性后，识别值与引用棋子的回避清空为 null');
  await page.click('#btn-undo');
  await frames();
  const restoredEv = await ev(({ cardId, ids }) => {
    const A = __tmw, p = A.project();
    return { cardEv: p.cards[cardId].evasion, vals: ids.map(id => A.findToken(id).data.evasion) };
  }, { cardId: boundA.id, ids: sharedIds });
  check(restoredEv.cardEv === 25 && restoredEv.vals.join('/') === '10/25', '撤销删掉回避的卡文修改后，卡库与各棋子各自的原回避（手动 10 / 自动 25）分别恢复');
  const replaceNoEv = await ev(id => {
    const A = __tmw, t = A.findToken(id), info = A.actions.bindCard(id, '无回避的新卡\nHP 20');
    return { ev: t.data.evasion, infoEv: info.evasion, hp: [t.data.hpCurrent, t.data.hpMax] };
  }, sharedIds[0]);
  check(replaceNoEv.ev === null && replaceNoEv.infoEv === null && replaceNoEv.hp.join('/') === '20/20', '更换成没有回避的新卡时，棋子名字与 HP 照常读取，旧回避被清空为 null');
  const unbindKeep = await ev(id => { const A = __tmw, t = A.findToken(id); A.actions.unbindCard(id); return { ev: t.data.evasion, cardId: t.cardId }; }, sharedIds[1]);
  check(unbindKeep.ev === 25 && unbindKeep.cardId === null, '解除角色卡绑定只去掉引用，不清除棋子当前回避值');

  // ---------------------------------------------------------------
  step('居中方形范围与悬浮预览');
  await newProject();
  const squareCases = await ev(() => {
    const A = __tmw, T = A.Tools, g = { size: 64, offsetX: 13, offsetY: -7 };
    const scene = { grid: g };
    const mk = (n, u, v) => { const q = T.hitSquare(scene, n, g.offsetX + u * g.size, g.offsetY + v * g.size); return [q.col0, q.row0, q.w, q.h]; };
    return { n1: mk(1, 8.5, 6.5), n2a: mk(2, 8.1, 6.1), n2b: mk(2, 8.6, 6.6), n3: mk(3, 8.1, 6.9), n4: mk(4, 8.2, 6.3), n5: mk(5, 8.99, 6.01),
      clampLow: T.hitSquare(scene, 0, g.offsetX + 8.5 * 64, g.offsetY + 6.5 * 64).cells, clampHigh: T.hitSquare(scene, 99, 0, 0).cells };
  });
  check(JSON.stringify(squareCases.n1) === '[8,6,64,64]' && JSON.stringify(squareCases.n3) === '[7,5,192,192]' && JSON.stringify(squareCases.n5) === '[6,4,320,320]',
    '奇数范围以鼠标所在格为中心：1 格只覆盖该格，3 / 5 格向四周对称扩展 N×N 格');
  check(JSON.stringify(squareCases.n2a) === '[7,5,128,128]' && JSON.stringify(squareCases.n2b) === '[8,6,128,128]' && JSON.stringify(squareCases.n4) === '[6,4,256,256]',
    '偶数范围以离鼠标最近的网格交点为中心，仍是 2×2 / 4×4 个完整格；正中线时取右下交点');
  check(squareCases.clampLow === 1 && squareCases.clampHigh === 5, '范围参数限制在 1～5 之间');
  await ev(() => {
    const A = __tmw;
    A.actions.updateGrid({ size: 64, offsetX: 13, offsetY: 7, visible: false });
    A.actions.setSceneProp('background', '#000000', '测试黑底');
  });
  await frames();
  await tool('hit');
  await frames();
  const g0 = await ev(() => Object.assign({}, __tmw.scene().grid));
  const pointer1 = { mx: g0.offsetX + 8.5 * g0.size, my: g0.offsetY + 6.5 * g0.size };
  const canvasPixel = (mx, my) => ev(([mx, my]) => {
    const A = __tmw, q = A.Render.toScreen(mx, my), d = A.Render.dpr;
    return Array.from(A.Render.ctx.getImageData(Math.round(q.x * d), Math.round(q.y * d), 1, 1).data);
  }, [mx, my]);
  const basePix = await canvasPixel(pointer1.mx, pointer1.my);
  check(basePix.join(',') === '0,0,0,255' && (await ev(() => __tmw.Tools.state.cursor)) === null, '测试准备：纯黑无网格底图，鼠标不在画布时没有范围预览');
  const histBeforePreview = await historyInfo();
  // 自动保存只刷新 project.updatedAt，它不属于悬浮 / 改范围写入的内容，比较前去掉（与 distance / initiator 套件一致）
  const projBeforePreview = await ev(() => JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })));
  await moveMap(pointer1.mx, pointer1.my);
  const preview1 = await ev(() => {
    const A = __tmw, ui = A.state.ui, c = A.Tools.state.cursor, q = A.Tools.hitSquare(A.scene(), ui.hitRange, c.mx, c.my);
    return { q: q, cursor: c };
  });
  const p1 = await canvasPixel(preview1.q.x + 8, preview1.q.y + 8);
  const o1 = await canvasPixel(preview1.q.x - 8, preview1.q.y + preview1.q.h / 2);
  check(preview1.q.cells === 1 && preview1.q.x === g0.offsetX + 8 * g0.size && preview1.q.y === g0.offsetY + 6 * g0.size && preview1.q.w === 64,
    '悬浮 1 格范围精确对齐到鼠标所在格的边界');
  check(p1[0] > p1[1] && p1[1] > p1[2] && p1[0] > 20 && o1.join(',') === '0,0,0,255',
    '范围预览是跟随鼠标的半透明暖色方块：格内像素变亮，格外保持底色');
  await hitRangeInput().selectOption('3');
  await frames();
  const preview3 = await ev(() => {
    const A = __tmw, ui = A.state.ui, c = A.Tools.state.cursor, q = A.Tools.hitSquare(A.scene(), ui.hitRange, c.mx, c.my);
    return { q: q, cursor: c };
  });
  const p3 = await canvasPixel(preview3.q.x + 8, preview3.q.y + 8);
  const oldCorner = await canvasPixel(preview3.q.x + preview3.q.w - 4, preview3.q.y + preview3.q.h - 4);
  check(preview3.q.cells === 3 && preview3.q.x === g0.offsetX + 7 * g0.size && preview3.q.y === g0.offsetY + 5 * g0.size && preview3.q.w === 192
    && p3[0] > p3[1] && oldCorner[0] > oldCorner[1],
    '把范围改为 3 后悬浮预览立即变为以同一格为中心的 3×3 格');
  const histAfterPreview = await historyInfo();
  const projAfterPreview = await ev(() => JSON.stringify(Object.assign(__tmw.Schema.serialize(__tmw.project()), { updatedAt: '' })));
  check(projBeforePreview === projAfterPreview && JSON.stringify(histBeforePreview) === JSON.stringify(histAfterPreview),
    '悬浮、改范围只更新临时预览，不写工程、不进入撤销历史');
  await page.mouse.move(20, 20);   // 移到顶栏，真正离开画布
  await frames();
  check((await ev(() => __tmw.Tools.state.cursor)) === null && (await canvasPixel(preview3.q.x + 8, preview3.q.y + 8)).join(',') === '0,0,0,255',
    '鼠标离开画布即收起范围预览，不残留色块');

  await moveMap(pointer1.mx, pointer1.my);
  await hitValueInput().fill('18');
  await hitRangeInput().selectOption('5');
  await page.locator('#hit-faction').selectOption('fac_ally');
  await page.locator('#hit-faction-invert').check();
  await frames();
  check((await ev(() => ({ value: __tmw.state.ui.hitValue, range: __tmw.state.ui.hitRange }))).value === 18, '输入命中值 18、选择范围 5 后，工具状态即时记录');
  await tool('pan');
  await tool('hit');
  const keptByReselect = await ev(() => ({ value: __tmw.state.ui.hitValue, range: __tmw.state.ui.hitRange, input: document.getElementById('hit-value').value, rangeInput: document.getElementById('hit-range').value, cursor: __tmw.Tools.state.cursor,
    facUi: [__tmw.state.ui.hitFaction, __tmw.state.ui.hitFactionInvert], facDom: [document.getElementById('hit-faction').value, document.getElementById('hit-faction-invert').checked] }));
  check(keptByReselect.value === 18 && keptByReselect.range === 5 && keptByReselect.input === '18' && keptByReselect.rangeInput === '5' && keptByReselect.cursor === null,
    '切换到其他工具再重新选中“命中”：命中值 18、范围 5 原样保留，只有旧悬浮位置清除');
  check(JSON.stringify(keptByReselect.facUi) === JSON.stringify(['fac_ally', true]) && JSON.stringify(keptByReselect.facDom) === JSON.stringify(['fac_ally', true]),
    '重新选中“命中”时，阵营过滤器仍是“盟友”＋“反转”，没有被重置');
  await hitValueInput().fill('18');
  await hitRangeInput().selectOption('3');
  await page.locator('#hit-faction').selectOption('fac_enemy');
  await page.locator('#hit-faction-invert').check();
  await frames();
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  await tool('hit');
  const resetByReload = await ev(() => ({ value: __tmw.state.ui.hitValue, range: __tmw.state.ui.hitRange, input: document.getElementById('hit-value').value, rangeInput: document.getElementById('hit-range').value,
    facUi: [__tmw.state.ui.hitFaction, __tmw.state.ui.hitFactionInvert], facDom: [document.getElementById('hit-faction').value, document.getElementById('hit-faction-invert').checked] }));
  check(resetByReload.value === null && resetByReload.range === 1 && resetByReload.input === '' && resetByReload.rangeInput === '1',
    '刷新后命中值同样为空、范围回到默认 1；这两个参数不随工程保存');
  check(JSON.stringify(resetByReload.facUi) === JSON.stringify(['fac_enemy', false]) && JSON.stringify(resetByReload.facDom) === JSON.stringify(['fac_enemy', false]),
    '刷新后阵营过滤器回到默认“敌人”、不反转，不随工程保存');

  // ---------------------------------------------------------------
  step('判定、只覆盖范围内标记、数值不变与手动清除');
  await newProject();
  const ids1 = await addTokens([
    { name: '甲', col: 3, row: 3, evasion: 15, hpCurrent: 7, hpMax: 20, mpCurrent: 2, mpMax: 9, spCurrent: 4, spMax: 8, status: '原有状态' },
    { name: '乙', col: 4, row: 3, evasion: 16, hpCurrent: 11, hpMax: 21 },
    { name: '丙', col: 5, row: 3, evasion: 15, hpCurrent: 5, hpMax: 15 },
    { name: '丁', col: 1, row: 1, evasion: 10, hpCurrent: 9, hpMax: 12 },
    { name: '负值', col: 9, row: 8, evasion: -5, hpCurrent: 1, hpMax: 9 }
  ]);
  const valuesBefore = await dataWithoutMarks();
  const histBeforeJudge1 = await historyInfo();
  await prepareHit(15, 3);
  await clearToasts();
  await clickMap(g0.offsetX + 4.5 * g0.size, g0.offsetY + 3.5 * g0.size);
  let mk = await marks();
  let hist = await historyInfo();
  check(mk['甲'] === 'hit' && mk['乙'] === 'miss' && mk['丙'] === 'hit' && mk['丁'] === null && mk['负值'] === null,
    '命中值 15、居中 3×3：回避 15 的甲 / 丙标 HIT!（等于也算命中），回避 16 的乙标 MISS，范围外丁不变');
  check(hist.label === '命中判定' && hist.undo === histBeforeJudge1.undo + 1 && (await toastText()).includes('HIT! 2 枚，MISS 1 枚'), '一次判定只记一条“命中判定”并汇总 HIT! 2 枚、MISS 1 枚');
  check(await dataWithoutMarks() === valuesBefore, '判定只写 hitMark：HP / MP / SP、回避、状态、位置等全部数据保持原样');
  const log1 = await ev(() => {
    window.__markTexts.length = 0; __tmw.Render.draw();
    return { items: window.__markTexts.slice(), styles: __tmw.Render.HIT_MARK_STYLES };
  });
  check(log1.items.length === 3 && log1.items.filter(x => x.text === 'HIT!').length === 2 && log1.items.filter(x => x.text === 'MISS').length === 1
    && log1.items.filter(x => x.text === 'HIT!').every(x => x.fill === log1.styles.hit.ink && x.font.includes('800') && x.baseline === 'middle')
    && log1.items.filter(x => x.text === 'MISS').every(x => x.fill === log1.styles.miss.ink) && log1.styles.hit.fill !== log1.styles.miss.fill,
    'HIT! 与 MISS 以不同高对比度颜色画在各自棋子中央，字体加粗，不靠修改棋子名称或状态来实现');
  await prepareHit(20, 1);
  await clearToasts();
  await clickMap(g0.offsetX + 1.5 * g0.size, g0.offsetY + 1.5 * g0.size);
  mk = await marks();
  check(mk['丁'] === 'hit' && mk['甲'] === 'hit' && mk['乙'] === 'miss' && mk['丙'] === 'hit' && (await historyInfo()).label === '命中判定',
    '在远处的丁上单独判定：丁被标记，甲 / 乙 / 丙的旧标记保持不动');
  await prepareHit(20, 1);
  await clickMap(g0.offsetX + 4.5 * g0.size, g0.offsetY + 3.5 * g0.size);
  mk = await marks();
  check(mk['乙'] === 'hit' && mk['甲'] === 'hit' && mk['丙'] === 'hit' && mk['丁'] === 'hit',
    '对同一枚乙以新的命中值 20 重新判定，只覆盖乙的 MISS 为 HIT!，其余棋子不受影响');
  await prepareHit(15, 3);
  await clickMap(g0.offsetX + 4.5 * g0.size, g0.offsetY + 3.5 * g0.size);
  mk = await marks();
  check(mk['甲'] === 'hit' && mk['丙'] === 'hit' && mk['乙'] === 'miss' && mk['丁'] === 'hit',
    '再次判定 3×3 时只重算范围内甲 / 乙 / 丙，乙改回 MISS，范围外的丁保持 HIT!');
  await prepareHit(-5, 1);
  await clickMap(g0.offsetX + 9.5 * g0.size, g0.offsetY + 8.5 * g0.size);
  check((await marks())['负值'] === 'hit', '负数命中值 -5 与临时回避 -5 相等时同样判为 HIT!');
  // 只改范围参数 / 输入值，不会自动重新判定。
  const beforeParamChange = await marks();
  await hitValueInput().fill('999');
  await hitRangeInput().selectOption('5');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify(beforeParamChange), '仅修改命中值或范围不会自动改写已有标记，只有地图点击才触发判定');
  // 无效输入：不判定，也不覆盖已有标记或新增历史。
  const histBeforeInvalid = await historyInfo();
  await hitValueInput().fill('');
  await clearToasts();
  await clickMap(g0.offsetX + 1.5 * g0.size, g0.offsetY + 1.5 * g0.size);
  check(JSON.stringify(await marks()) === JSON.stringify(beforeParamChange) && JSON.stringify(await historyInfo()) === JSON.stringify(histBeforeInvalid)
    && (await toastText()).includes('请先填写整数命中值'), '命中值为空时点击地图只提示，不判定、不覆盖旧标记、不写历史');
  await hitValueInput().fill('12.5');
  await clearToasts();
  await clickMap(g0.offsetX + 1.5 * g0.size, g0.offsetY + 1.5 * g0.size);
  check(JSON.stringify(await marks()) === JSON.stringify(beforeParamChange) && (await toastText()).includes('请先填写整数命中值'), '小数命中值不参与判定，避免误覆盖已有结果');
  await hitValueInput().fill('12');
  await hitRangeInput().selectOption('2');
  await frames();
  await tool('select');
  check(JSON.stringify(await marks()) === JSON.stringify(beforeParamChange), '退出命中工具后 HIT! / MISS 继续保留');
  await tool('hit');
  const clearBtn = page.locator('#btn-clear-hit-marks');
  check(await clearBtn.count() === 1 && await hitValueInput().inputValue() === '12' && await hitRangeInput().inputValue() === '2',
    '重新进入命中工具时标记仍在，输入的命中值 12 与范围 2 也原样保留');
  const histBeforeClear = await historyInfo();
  await clearToasts();
  await clearBtn.click();
  await frames();
  const allNull = Object.values(await marks()).every(v => v === null);
  hist = await historyInfo();
  check(allNull && hist.undo === histBeforeClear.undo + 1 && hist.label === '清除命中标记' && (await toastText()).includes('已清除当前场景 5 枚棋子'),
    '“清除命中标记”一次清除当前场景全部 HIT! / MISS（含范围外旧标记），记为一条可撤销操作');
  check(await dataWithoutMarks() === valuesBefore, '手动清除也只改标记，所有棋子的其他数值仍与判定前完全一致');
  await clearToasts();
  await clearBtn.click();
  await frames();
  check((await toastText()).includes('当前场景没有命中标记') && (await historyInfo()).undo === hist.undo, '没有标记时再次清除只提示，不新增历史');
  await page.click('#btn-undo');
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify(beforeParamChange), '撤销“清除命中标记”恢复清除前每枚棋子的不同结果');
  await page.click('#btn-redo');
  await frames();
  check(Object.values(await marks()).every(v => v === null), '重做清除后再次全部为空');
  await page.click('#btn-undo');
  await frames();
  check((await marks())['乙'] === 'miss' && (await marks())['丁'] === 'hit', '再次撤销清除恢复完整标记，供保存与渲染测试使用');

  // 第二场景的标记不随当前场景的手动清除而消失。
  const scene1Id = await ev(() => __tmw.scene().id);
  const scene2 = await ev(() => { const A = __tmw; A.actions.addScene(); const s = A.scene(); const t = A.actions.addToken({ name: '二场棋子', x: 224, y: 224 }); A.actions.updateToken(t.id, 'data', { evasion: 10 }, '准备'); return { id: s.id, token: t.id }; });
  await prepareHit(10, 1);
  await clickMap(224, 224);
  check((await ev(id => __tmw.findToken(id).data.hitMark, scene2.token)) === 'hit', '第二个场景中也能独立判定并标记');
  await ev(id => { __tmw.project().activeSceneId = id; __tmw.refresh(); }, scene1Id);
  await hitValueInput().fill('10');
  await hitRangeInput().selectOption('1');
  await page.locator('#btn-clear-hit-marks').click();
  await frames();
  const crossScene = await ev(({ s1, s2 }) => ({ first: __tmw.project().scenes.find(s => s.id === s1).tokens.map(t => t.data.hitMark), second: __tmw.project().scenes.find(s => s.id === s2).tokens.map(t => t.data.hitMark) }), { s1: scene1Id, s2: scene2.id });
  check(crossScene.first.every(v => v === null) && crossScene.second[0] === 'hit', '手动清除只作用于当前场景，另一个场景的 HIT! 标记原样保留');
  await ev(id => { __tmw.project().activeSceneId = id; __tmw.refresh(); }, scene1Id);
  await page.click('#btn-undo');
  await frames();

  // ---------------------------------------------------------------
  step('参与判定范围：隐藏、死亡、锁定、状态、大棋子、缺回避、迷雾');
  await newProject();
  const ids2 = await addTokens([
    { name: '普通', col: 5, row: 5, evasion: 15 },
    { name: '锁定', col: 4, row: 4, evasion: 15, locked: true },
    { name: '状态', col: 6, row: 4, evasion: 15, status: '中毒' },
    { name: '濒死', col: 4, row: 5, evasion: 15, hpCurrent: -1, hpMax: 10 },
    { name: '死亡', col: 6, row: 5, evasion: 0, hpCurrent: -10, hpMax: 10 },
    { name: '隐藏', col: 5, row: 4, evasion: 0, visible: false },
    { name: '缺失', col: 5, row: 6, evasion: 12 },
    { name: '高回避', col: 4, row: 6, evasion: 20 },
    { name: '大型', x: 480, y: 320, sizeCells: 2, evasion: 15 }
  ]);
  const filtBefore = await ev(() => {
    const A = __tmw, s = A.scene();
    return s.tokens.map(t => ({ name: t.base.name, dead: A.isDead(t), downed: A.isDowned(t), visible: t.base.visible, locked: t.base.locked, size: t.base.sizeCells }));
  });
  check(filtBefore.find(t => t.name === '死亡').dead && !filtBefore.find(t => t.name === '濒死').dead && filtBefore.find(t => t.name === '濒死').downed
    && filtBefore.find(t => t.name === '锁定').locked,
    '测试准备：死亡棋子的生命已越过死阈；濒死棋子尚未死亡；锁定棋子与带状态棋子在同一场景');
  await prepareHit(10, 1);
  await clearToasts();
  await clickMap(352, 416);
  check((await marks())['缺失'] === 'miss', '准备：先以回避 12 对缺失棋子判定 10，得到合法的旧标记 MISS');
  await ev(id => __tmw.actions.setTokenField(id, 'evasion', null), ids2[6]);
  await prepareHit(15, 3);
  await clearToasts();
  await clickMap(352, 352);
  mk = await marks();
  const filtResult = await ev(() => {
    const A = __tmw, s = A.scene();
    return s.tokens.map(t => ({ name: t.base.name, locked: t.base.locked, visible: t.base.visible, status: t.data.status, hp: t.data.hpCurrent, hpMax: t.data.hpMax, evasion: t.data.evasion, dead: A.isDead(t) }));
  });
  const ft = name => filtResult.find(t => t.name === name);
  check(mk['普通'] === 'hit' && mk['锁定'] === 'hit' && mk['状态'] === 'hit' && mk['濒死'] === 'hit' && mk['大型'] === 'hit',
    '未隐藏的锁定、带状态、仅濒死未死亡棋子都参与：回避 15 均标 HIT!');
  check(ft('锁定').locked === true && ft('状态').status === '中毒' && ft('濒死').hp === -1 && ft('濒死').dead === false && mk['高回避'] === 'miss',
    '判定不改锁定 / 状态 / 生命值；回避 20 的高回避棋子得到 MISS');
  check(mk['死亡'] === null && ft('死亡').dead && ft('死亡').hp === -10 && mk['隐藏'] === null && ft('隐藏').visible === false,
    '明确死亡的棋子和隐藏棋子不参与，均不留下标记，其原数据与显隐不变');
  check(mk['缺失'] === 'miss' && ft('缺失').evasion === null, '回避为空的范围内棋子不参与比较：不清除、不改写它先前已有的 MISS，保持原标记');
  const filtToast = await toastText();
  check(filtToast.includes('HIT! 5 枚，MISS 1 枚') && filtToast.includes('缺失') && filtToast.includes('回避值为空') && filtToast.includes('原标记保持不变'),
    '判定汇总 HIT! 5 枚、MISS 1 枚，并明确提示缺失棋子回避为空、未参与比较且旧标记保留');
  const bigGeometry = await ev(() => {
    const A = __tmw, s = A.scene(), big = s.tokens.find(t => t.base.name === '大型'), sq = A.Tools.hitSquare(s, 3, 352, 352);
    const r = A.tokenRadius(s, big);
    return { rect: [big.base.x - r, big.base.y - r, big.base.x + r, big.base.y + r], sq: [sq.x, sq.y, sq.x + sq.w, sq.y + sq.h], ids: A.Tools.hitTargets(s, sq).map(t => t.base.name) };
  });
  check(bigGeometry.rect[0] < bigGeometry.sq[2] && bigGeometry.rect[2] > bigGeometry.sq[0] && bigGeometry.ids.includes('大型'),
    '2×2 大型棋子的中心不在 3×3 范围内，但占格只有一部分重叠仍参与判定（HIT!）');
  check(!bigGeometry.ids.includes('死亡') && !bigGeometry.ids.includes('隐藏'), '参与集合不包含死亡和隐藏棋子');
  await ev(() => { const A = __tmw; A.actions.setFogEnabled(true); A.actions.fogAll(true); });
  const fogTargets = await ev(() => { const A = __tmw, s = A.scene(), sq = A.Tools.hitSquare(s, 3, 352, 352); return { ids: A.Tools.hitTargets(s, sq).map(t => t.base.name), enabled: s.fog.enabled, covered: A.Fog.coveredRatio(s.fog) }; });
  check(fogTargets.enabled && fogTargets.covered === 1 && fogTargets.ids.includes('普通') && fogTargets.ids.includes('大型') && !fogTargets.ids.includes('死亡'),
    '全图迷雾遮盖不改变参与判定的棋子集合：迷雾只作画面遮盖，不排除棋子');
  await ev(() => { const A = __tmw; A.actions.fogAll(false); A.actions.setFogEnabled(false); });
  const histFiltClear = await historyInfo();
  await clearToasts();
  await page.locator('#btn-clear-hit-marks').click();
  await frames();
  check(Object.values(await marks()).every(v => v === null) && (await historyInfo()).undo === histFiltClear.undo + 1,
    '手动清除会清除所有标记，包括缺失棋子残留的旧 MISS；死亡 / 隐藏棋子没有被凭空加标记');

  // ---------------------------------------------------------------
  step('持久化、复制、整场截图与图层规则');
  await newProject();
  const ids3 = await addTokens([
    { name: '截图命中', col: 4, row: 4, evasion: 15, color: '#2f6fde' },
    { name: '截图未中', col: 6, row: 4, evasion: 20, color: '#2f6fde' },
    { name: '范围外', col: 9, row: 7, evasion: 1, color: '#2f6fde' }
  ]);
  await prepareHit(16, 3);
  await clickMap(g0.offsetX + 5.5 * g0.size, g0.offsetY + 4.5 * g0.size);
  check(JSON.stringify(await marks()) === JSON.stringify({ '截图命中': 'hit', '截图未中': 'miss', '范围外': null }), '渲染测试准备：同一范围内分别标出 HIT! 与 MISS');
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
  const green = await ev(() => __tmw.Render.HIT_MARK_STYLES.hit.fill), red = await ev(() => __tmw.Render.HIT_MARK_STYLES.miss.fill);
  await page.mouse.move(20, 20);   // 鼠标离开画布，避免暖色范围预览叠在标记上影响像素取样
  await frames();
  await ev(() => __tmw.Render.draw());
  const greenMain = await colorCount(ids3[0], green, false), redMain = await colorCount(ids3[1], red, false);
  check(greenMain > 0 && redMain > 0, '主画布上同时出现 HIT! 的亮绿底与 MISS 的亮红底（实测填充像素 ' + greenMain + ' / ' + redMain + '）');
  const shot = await ev(async () => {
    const A = __tmw;
    window.__markTexts.length = 0;
    const plan = A.Render.capturePlan(), r = await A.Render.renderCapture(plan);
    A._lastCaptureCanvas = r.canvas; A._lastCapturePlan = r.plan;
    return { texts: window.__markTexts.filter(x => x.canvas === 'offscreen').map(x => x.text), width: r.canvas.width, height: r.canvas.height };
  });
  check(shot.texts.filter(x => x === 'HIT!').length === 1 && shot.texts.filter(x => x === 'MISS').length === 1,
    '整场截图的离屏重绘保留 HIT! 与 MISS（各有 1 枚入镜）');
  const greenShot = await colorCount(ids3[0], green, true), redShot = await colorCount(ids3[1], red, true);
  check(greenShot > 0 && redShot > 0, '截图像素中实际含有绿 / 红标记，而非仅在主画布可见（' + greenShot + ' / ' + redShot + '）');
  const shotWithCursor = await ev(async () => { const A = __tmw, plan = A.Render.capturePlan(), r = await A.Render.renderCapture(plan); return r.canvas.toDataURL(); });
  await moveMap(g0.offsetX + 5.5 * g0.size, g0.offsetY + 4.5 * g0.size);
  const previewActive = await ev(() => !!__tmw.Tools.state.cursor);
  const shotWithPreview = await ev(async () => { const A = __tmw, plan = A.Render.capturePlan(), r = await A.Render.renderCapture(plan); return r.canvas.toDataURL(); });
  check(previewActive && shotWithCursor === shotWithPreview, '截图与操作辅助分离：鼠标悬浮预览开启 / 关闭时输出的 PNG 完全一致，范围色块不进入截图');
  await page.mouse.move(20, 20);
  await frames();
  await ev(() => { const A = __tmw; A.actions.setFogEnabled(true); A.actions.fogAll(true); A.Render.draw(); });
  const greenFog = await colorCount(ids3[0], green, false), redFog = await colorCount(ids3[1], red, false);
  check(greenFog === 0 && redFog === 0, '迷雾按现有覆盖层规则盖在标记之上：全遮盖后画布上不再露出绿 / 红标记');
  await ev(() => { const A = __tmw; A.actions.fogAll(false); A.actions.setFogEnabled(false); A.Render.draw(); });
  check((await colorCount(ids3[0], green, false)) > 0 && (await marks())['截图命中'] === 'hit', '揭示迷雾后标记原样恢复显示，数据从未被改动');
  await ev(id => { __tmw.actions.updateToken(id, 'base', { visible: false }, '测试隐藏'); __tmw.Render.draw(); }, ids3[1]);
  const logsHidden = await ev(() => { __markTexts.length = 0; __tmw.Render.draw(); return __markTexts.map(x => x.text); });
  check(!logsHidden.includes('MISS') && logsHidden.includes('HIT!') && (await marks())['截图未中'] === 'miss', '隐藏棋子时不绘制其 MISS 标记，但标记仍保存在棋子上');
  await ev(id => { __tmw.actions.updateToken(id, 'base', { visible: true }, '恢复显示'); __tmw.actions.setView('tokens', false); __tmw.Render.draw(); }, ids3[1]);
  const logsLayerOff = await ev(() => { __markTexts.length = 0; __tmw.Render.draw(); return __markTexts.map(x => x.text); });
  check(logsLayerOff.length === 0 && (await marks())['截图命中'] === 'hit' && (await marks())['截图未中'] === 'miss', '关闭“棋子”图层时标记随棋子一起隐藏，数据保留；重新开启图层即恢复');
  await ev(() => { __tmw.actions.setView('tokens', true); __tmw.refresh(); });
  const dup = await ev(id => { const A = __tmw, before = A.scene().tokens.length; A.actions.duplicateToken(id); return { mark: A.scene().tokens[before].data.hitMark, id: A.scene().tokens[before].id }; }, ids3[0]);
  check(dup.mark === 'hit', '复制已标记的棋子时，新副本携带独立的同一标记状态');
  // 保存、刷新、序列化往返都保留持久标记。
  const beforeReloadMarks = await marks();
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && __tmw.state.project, null, { timeout: 10000 });
  await frames();
  check(JSON.stringify(await marks()) === JSON.stringify(beforeReloadMarks), '自动保存并刷新页面后，HIT! / MISS / 未标记状态全部保留');
  const round = await ev(() => {
    const A = __tmw, S = A.Schema, q = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    return q.scenes[0].tokens.map(t => t.data.hitMark);
  });
  check(JSON.stringify(round) === JSON.stringify(Object.values(beforeReloadMarks)), '工程序列化往返（导出 / 导入使用的同一条路径）同样保留标记字段');
  await tool('hit');
  check(await hitValueInput().inputValue() === '' && await hitRangeInput().inputValue() === '1' && await page.locator('#hit-faction').inputValue() === 'fac_enemy',
    '刷新后命中工具本身恢复默认：命中值为空、范围为 1、目标阵营“敌人”，而棋子上的标记仍在');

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
