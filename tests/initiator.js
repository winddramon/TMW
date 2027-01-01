// 1.3.1 专项验收：命中 / 伤害的“发起者”、单选棋子右键的“发起命中 / 发起伤害”、两行工具条。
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
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const mapToPage = (mx, my) => ev(([mx, my]) => {
    const r = document.getElementById('map-canvas').getBoundingClientRect(), s = __tmw.Render.toScreen(mx, my);
    return { x: r.left + s.x, y: r.top + s.y };
  }, [mx, my]);
  const clickMap = async (mx, my) => { const p = await mapToPage(mx, my); await page.mouse.click(p.x, p.y); await frames(); };
  const tool = id => page.click('#tool-buttons .tool-btn[data-tool="' + id + '"]');
  const historyInfo = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  // 自动保存会把 project.updatedAt 更新为当前时间，它不属于本次发起者操作写入的内容。
  const projectSnapshot = () => ev(() => JSON.stringify(Object.assign({}, __tmw.state.project, { updatedAt: '' })));
  const selectOptions = prefix => ev(prefix => Array.from(document.querySelectorAll('#' + prefix + '-initiator option')).map(o => o.value + ':' + o.textContent), prefix);
  const selectValue = prefix => page.locator('#' + prefix + '-initiator').inputValue();
  const tokenCenter = id => ev(id => { const t = __tmw.findToken(id); return { x: t.base.x, y: t.base.y }; }, id);
  const rightClickToken = async id => {
    const p = await tokenCenter(id), q = await mapToPage(p.x, p.y);
    await page.mouse.click(q.x, q.y, { button: 'right' });
    await page.locator('.ctx-menu').waitFor({ state: 'visible' });
    await frames();
  };
  const menuLabels = () => page.locator('.ctx-menu .ctx-item').allTextContents();
  const marks = () => ev(() => __tmw.scene().tokens.map(t => ({ id: t.id, hit: t.data.hitMark, damage: t.data.damageMark,
    queue: __tmw.Schema.damageQueueOf(t).length })));

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });

  // ---------------------------------------------------------------
  step('版本与默认状态');
  const boot = await ev(() => {
    const A = __tmw;
    return { version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText,
      hit: A.state.ui.hitInitiator, damage: A.state.ui.damageInitiator,
      selectors: ['#hit-initiator', '#damage-initiator'].map(s => !!document.querySelector(s)),
      serialized: JSON.stringify(A.state.project) };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version), '应用版本号是三段式版本号，顶栏版本按钮同步显示');
  check(boot.hit === '' && boot.damage === '' && boot.selectors.join('|') === 'false|false' && !boot.serialized.includes('initiator'),
    '初始化时命中 / 伤害发起者均为空（不指定），工程数据不含发起者字段，只有进入对应工具才出现下拉框');

  const fx = await ev(() => {
    const A = __tmw, a = A.actions, s = A.scene(), g = s.grid;
    const mk = (name, col, row, opts) => {
      const o = opts || {};
      const x = o.x !== undefined ? o.x : g.offsetX + (col + 0.5) * g.size;
      const y = o.y !== undefined ? o.y : g.offsetY + (row + 0.5) * g.size;
      const t = a.addToken({ name: name, x: x, y: y, sizeCells: 1 });
      const data = {}, base = {};
      ['evasion', 'hpCurrent', 'hpMax'].forEach(k => { if (o[k] !== undefined) data[k] = o[k]; });
      ['visible'].forEach(k => { if (o[k] !== undefined) base[k] = o[k]; });
      if (Object.keys(data).length) a.updateToken(t.id, 'data', data, '测试准备');
      if (Object.keys(base).length) a.updateToken(t.id, 'base', base, '测试准备');
      return t;
    };
    const visible = mk('勇者', 3, 3, { evasion: 10 });
    const hidden = mk('潜伏者', 4, 3, { visible: false });
    const dead = mk('阵亡者', 5, 3, { hpCurrent: -10, hpMax: 10 });
    const outside = mk('场外者', 0, 0, { x: -5000, y: -5000 });
    const twin1 = mk('同名', 3, 5);
    const twin2 = mk('同名', 4, 5);
    const proto = mk('__proto__', 6, 5);
    const mainId = s.id;
    a.addScene();
    const other = a.addToken({ name: '异场景', x: 200, y: 200 });
    const otherSceneId = A.scene().id;
    A.switchScene(mainId);
    A.History.clear();
    A.changed();
    return { visible: visible.id, hidden: hidden.id, dead: dead.id, outside: outside.id, twin1: twin1.id, twin2: twin2.id, proto: proto.id,
      other: other.id, mainId: mainId, otherSceneId: otherSceneId };
  });
  const states = await ev(ids => {
    const A = __tmw, by = name => A.scene().tokens.find(t => t.base.name === name);
    const h = A.findToken(ids.hidden), d = A.findToken(ids.dead), o = A.findToken(ids.outside);
    return { hidden: h.base.visible, dead: A.isDead(d), outX: o.base.x };
  }, fx);
  check(states.hidden === false && states.dead === true && states.outX < 0,
    '测试准备齐全：当前场景有普通、隐藏、明确死亡和地图范围外的棋子');

  // ---------------------------------------------------------------
  step('命中工具：发起者选项来自当前场景全部棋子');
  await tool('hit');
  await frames();
  const hitInfo = await ev(() => {
    const ui = __tmw.state.ui, box = document.getElementById('tool-options');
    const rows = Array.from(box.querySelectorAll(':scope > .tool-options-row'));
    const sel = document.getElementById('hit-initiator'), label = sel.closest('label');
    return { value: sel.value, state: ui.hitInitiator, aria: sel.getAttribute('aria-label'), label: label.querySelector('span').textContent,
      options: Array.from(sel.querySelectorAll('option')).map(o => o.value + ':' + o.textContent),
      twoRows: box.classList.contains('two-rows'), rowCount: rows.length,
      rowControls: rows.map(r => Array.from(r.querySelectorAll('input,select,button')).map(e => e.id || e.textContent.trim())),
      hints: rows.map(r => { const h = r.querySelector('.hint'); return h ? h.textContent : ''; }),
      height: Math.round(box.getBoundingClientRect().height), overflow: box.scrollWidth > box.clientWidth + 1,
      hitValue: ui.hitValue, hitRange: ui.hitRange, faction: ui.hitFaction, invert: ui.hitFactionInvert };
  });
  const expectedOptions = [':不指定', fx.visible + ':勇者', fx.hidden + ':潜伏者', fx.dead + ':阵亡者', fx.outside + ':场外者',
    fx.twin1 + ':同名（1）', fx.twin2 + ':同名（2）', fx.proto + ':__proto__'].join('|');
  check(hitInfo.options.join('|') === expectedOptions && !hitInfo.options.some(s => s.includes(fx.other) || s.includes('异场景')),
    '命中发起者第一项是“不指定”，随后按当前场景顺序列出全部棋子（含隐藏 / 死亡 / 地图外，同名以序号区分，特殊名称不误判为重名），不列其他场景');
  check(hitInfo.value === '' && hitInfo.state === '' && hitInfo.aria === '发起者' && hitInfo.label === '发起者',
    '初始填写“不指定”，下拉框的可访问名称和可见标签都是“发起者”');
  check(hitInfo.twoRows && hitInfo.rowCount === 2 && hitInfo.overflow === false && hitInfo.height < 100,
    '命中工具条固定两行、1440×900 下不横向溢出且高度为 ' + hitInfo.height + 'px');
  check(JSON.stringify(hitInfo.rowControls[0]) === JSON.stringify(['hit-initiator', 'hit-value', 'hit-range'])
    && JSON.stringify(hitInfo.rowControls[1]) === JSON.stringify(['hit-faction', 'hit-faction-invert', 'btn-clear-hit-marks', '退出命中工具'])
    && hitInfo.hints[0] === '' && hitInfo.hints[1] === '',
    '命中工具条不含提示语：第一行是发起者 + 命中值 + 命中范围，第二行是阵营过滤器 + 清除命中标记 + 退出命中工具');
  // 工具说明已从工具选项条移到顶栏按钮的悬停气泡：悬停“命中”按钮即出现
  await page.locator('#tool-buttons .tool-btn[data-tool="hit"]').hover();
  await page.locator('#tip-root .tip').waitFor({ state: 'visible' });
  const hitTip = await ev(() => {
    const tip = document.querySelector('#tip-root .tip');
    return { title: (tip.querySelector('.tip-title') || {}).textContent || '', body: Array.from(tip.querySelectorAll('.tip-line')).map(x => x.textContent).join('\n') };
  });
  check(hitTip.title === '命中' && hitTip.body.startsWith('填写 d20＋加值') && hitTip.body.includes('只重新判定范围内的棋子'),
    '命中工具的说明改为顶栏“命中”按钮的悬停气泡：标题是“命中”，正文说明填写命中值、选择范围并点击地图');
  check(hitInfo.hitValue === null && hitInfo.hitRange === 1 && hitInfo.faction === 'fac_enemy' && hitInfo.invert === false,
    '加入发起者后，命中值、范围的原有默认值不变；阵营过滤器默认“敌人”、不反转');

  const beforeSelect = { project: await projectSnapshot(), history: await historyInfo(), marks: await marks() };
  await page.locator('#hit-initiator').selectOption(fx.hidden);
  await frames();
  const afterSelect = await ev(ids => ({ value: document.getElementById('hit-initiator').value, state: __tmw.state.ui.hitInitiator,
    history: { undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() },
    project: JSON.stringify(Object.assign({}, __tmw.state.project, { updatedAt: '' })), marks: __tmw.scene().tokens.map(t => ({ id: t.id, hit: t.data.hitMark, damage: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length })),
    hitValue: __tmw.state.ui.hitValue, hitRange: __tmw.state.ui.hitRange }), [fx.hidden]);
  check(afterSelect.value === fx.hidden && afterSelect.state === fx.hidden && afterSelect.hitValue === null && afterSelect.hitRange === 1,
    '可在下拉框中选择隐藏棋子作为发起者，选择只更新该临时字段，不改变其他工具参数');
  check(afterSelect.project === beforeSelect.project && JSON.stringify(afterSelect.marks) === JSON.stringify(beforeSelect.marks)
    && JSON.stringify(afterSelect.history) === JSON.stringify(beforeSelect.history),
    '选择发起者不写工程、不改标记、不新增撤销历史');

  // 发起者本身也是合法目标；命中值 / 范围仍完全由既有规则驱动。
  await page.locator('#hit-initiator').selectOption(fx.visible);
  await page.locator('#hit-value').fill('10');
  await page.locator('#hit-range').selectOption('1');
  await page.locator('#hit-faction').selectOption('');   // 1.5.1 起目标阵营默认“敌人”：这枚棋子是“无”阵营，先回到“全部阵营”
  const center = await tokenCenter(fx.visible);
  const beforeSelfHit = await historyInfo();
  await clickMap(center.x, center.y);
  const selfHit = await ev(id => { const t = __tmw.findToken(id); return { mark: t.data.hitMark, origin: __tmw.state.ui.hitInitiator,
    history: { undo: __tmw.History.undoStack.length, label: __tmw.History.undoLabel() } }; }, fx.visible);
  check(selfHit.mark === 'hit' && selfHit.origin === fx.visible && selfHit.history.undo === beforeSelfHit.undo + 1 && selfHit.history.label === '命中判定',
    '发起者可以作为目标：发起者是勇者时，以 1 格范围点击它所在格仍按回避值正常标 HIT! 并记一条命中判定历史');

  // ---------------------------------------------------------------
  step('切换工具后保留、独立状态与伤害工具');
  await tool('select');
  await tool('hit');
  await frames();
  const reHit = await ev(ids => ({ origin: __tmw.state.ui.hitInitiator, value: document.getElementById('hit-initiator').value,
    hitValue: __tmw.state.ui.hitValue, range: __tmw.state.ui.hitRange, faction: __tmw.state.ui.hitFaction, invert: __tmw.state.ui.hitFactionInvert,
    mark: __tmw.findToken(ids.visible).data.hitMark }), fx);
  check(reHit.origin === fx.visible && reHit.value === fx.visible && reHit.hitValue === 10 && reHit.range === 1 && reHit.faction === '' && reHit.invert === false,
    '退出命中工具再进入：发起者、命中值 10、范围与阵营过滤器原样保留（阵营过滤器是判定发起者时选的“全部阵营”）');
  check(reHit.mark === 'hit', '重新进入工具只保留临时参数，不清除既有命中标记');

  await page.locator('#hit-initiator').selectOption(fx.hidden);
  await tool('damage');
  await frames();
  const damageInfo = await ev(() => {
    const ui = __tmw.state.ui, box = document.getElementById('tool-options');
    const rows = Array.from(box.querySelectorAll(':scope > .tool-options-row'));
    const sel = document.getElementById('damage-initiator');
    return { value: sel.value, state: ui.damageInitiator, hitMemory: ui.hitInitiator,
      options: Array.from(sel.querySelectorAll('option')).map(o => o.value + ':' + o.textContent),
      rowControls: rows.map(r => Array.from(r.querySelectorAll('input,select,button')).map(e => e.id || e.textContent.trim())),
      twoRows: box.classList.contains('two-rows'), height: Math.round(box.getBoundingClientRect().height), overflow: box.scrollWidth > box.clientWidth + 1 };
  });
  check(damageInfo.value === '' && damageInfo.state === '' && damageInfo.options.join('|') === expectedOptions && damageInfo.hitMemory === fx.hidden,
    '伤害工具另有独立发起者：首次进入仍是默认“不指定”，选项同样来自当前场景全部棋子；命中工具的发起者独立保留');
  check(damageInfo.twoRows && damageInfo.rowControls.length === 2
    && JSON.stringify(damageInfo.rowControls[0]) === JSON.stringify(['damage-initiator', 'damage-value', 'damage-type', 'damage-type2', 'damage-range'])
    && JSON.stringify(damageInfo.rowControls[1]) === JSON.stringify(['damage-faction', 'damage-faction-invert',
      'damage-attack-multiplier', 'damage-defense-multiplier', 'damage-ignore', 'damage-ignore-value',
      'btn-apply-damage', 'btn-clear-damage-marks', 'btn-damage-detail', '退出伤害工具'])
    && damageInfo.overflow === false && damageInfo.height < 100,
    '伤害工具条保持两行：第一行在提示语后增加发起者，其余判定参数与第二行原有顺序不变，1440×900 下不溢出（高 ' + damageInfo.height + 'px）');

  await page.locator('#damage-value').fill('8');
  await page.locator('#damage-type').selectOption('fire');
  await page.locator('#damage-range').selectOption('3');
  await page.locator('#damage-initiator').selectOption(fx.dead);
  await frames();
  const damageChosen = await ev(() => ({ origin: __tmw.state.ui.damageInitiator, hitOrigin: __tmw.state.ui.hitInitiator,
    value: __tmw.state.ui.damageValue, type: __tmw.state.ui.damageType, range: __tmw.state.ui.damageRange,
    select: document.getElementById('damage-initiator').value }));
  check(damageChosen.origin === fx.dead && damageChosen.select === fx.dead && damageChosen.hitOrigin === fx.hidden
    && damageChosen.value === 8 && damageChosen.type === 'fire' && damageChosen.range === 3,
    '伤害发起者可选死亡的棋子，选择只改伤害的发起者，不影响已填伤害值 / 类型 / 范围，也不动命中的独立状态');

  // ---------------------------------------------------------------
  step('单选棋子右键：发起命中 / 发起伤害');
  await tool('select');
  const beforeMenu = { project: await projectSnapshot(), history: await historyInfo(), marks: await marks() };
  await rightClickToken(fx.visible);
  const singleMenu = await menuLabels();
  check(singleMenu.includes('发起命中') && singleMenu.includes('发起伤害'),
    '单选棋子的右键菜单提供“发起命中”和“发起伤害”');
  await page.locator('.ctx-menu .ctx-item:text-is("发起命中")').click();
  await frames();
  const fromMenuHit = await ev(ids => {
    const ui = __tmw.state.ui;
    return { tool: __tmw.Tools.currentId, origin: ui.hitInitiator, value: document.getElementById('hit-initiator').value,
      hitValue: ui.hitValue, range: ui.hitRange, faction: ui.hitFaction, invert: ui.hitFactionInvert, damageOrigin: ui.damageInitiator,
      history: { undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() },
      project: JSON.stringify(Object.assign({}, __tmw.state.project, { updatedAt: '' })),
      marks: __tmw.scene().tokens.map(t => ({ id: t.id, hit: t.data.hitMark, damage: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length })) };
  }, fx);
  check(fromMenuHit.tool === 'hit' && fromMenuHit.origin === fx.visible && fromMenuHit.value === fx.visible,
    '点击“发起命中”切换到命中工具，并把被右键点击的勇者填入发起者');
  check(fromMenuHit.hitValue === 10 && fromMenuHit.range === 1 && fromMenuHit.faction === '' && fromMenuHit.invert === false
    && fromMenuHit.damageOrigin === fx.dead,
    '从其他工具通过右键进入命中时只换发起者：已填的命中值 10、范围与阵营过滤器保留，伤害工具的独立状态不变');
  check(fromMenuHit.project === beforeMenu.project && JSON.stringify(fromMenuHit.marks) === JSON.stringify(beforeMenu.marks)
    && JSON.stringify({ undo: fromMenuHit.history.undo, redo: fromMenuHit.history.redo, label: fromMenuHit.history.label }) === JSON.stringify(beforeMenu.history),
    '右键发起命中不判定、不写标记或数值、不新增历史记录');

  // 已在命中工具内：只换发起者，不把已填的本次参数清掉。
  await page.locator('#hit-value').fill('17');
  await page.locator('#hit-range').selectOption('4');
  await page.locator('#hit-faction').selectOption('fac_enemy');
  await rightClickToken(fx.dead);
  const activeMenu = await menuLabels();
  await page.locator('.ctx-menu .ctx-item:text-is("发起命中")').click();
  await frames();
  const sameTool = await ev(ids => { const ui = __tmw.state.ui; return { tool: __tmw.Tools.currentId, origin: ui.hitInitiator, select: document.getElementById('hit-initiator').value,
    hitValue: ui.hitValue, range: ui.hitRange, faction: ui.hitFaction }; }, fx);
  check(activeMenu.includes('发起命中') && activeMenu.includes('发起伤害') && sameTool.tool === 'hit' && sameTool.origin === fx.dead && sameTool.select === fx.dead,
    '已在命中工具内右键另一枚棋子并“发起命中”：只更换发起者为阵亡者');
  check(sameTool.hitValue === 17 && sameTool.range === 4 && sameTool.faction === 'fac_enemy',
    '已在命中工具内通过右键更换发起者不会清空已填命中值、范围或阵营过滤器');

  const beforeDamageMenu = { project: await projectSnapshot(), history: await historyInfo(), marks: await marks() };
  await rightClickToken(fx.visible);
  await page.locator('.ctx-menu .ctx-item:text-is("发起伤害")').click();
  await frames();
  const fromMenuDamage = await ev(ids => { const ui = __tmw.state.ui; return { tool: __tmw.Tools.currentId, origin: ui.damageInitiator,
    select: document.getElementById('damage-initiator').value, value: ui.damageValue, type: ui.damageType, type2: ui.damageType2, range: ui.damageRange,
    ignore: ui.damageIgnore, ignoreValue: ui.damageIgnoreValue, faction: ui.damageFaction, invert: ui.damageFactionInvert,
    history: { undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() },
    project: JSON.stringify(Object.assign({}, __tmw.state.project, { updatedAt: '' })),
    marks: __tmw.scene().tokens.map(t => ({ id: t.id, hit: t.data.hitMark, damage: t.data.damageMark, queue: __tmw.Schema.damageQueueOf(t).length })) }; }, fx);
  check(fromMenuDamage.tool === 'damage' && fromMenuDamage.origin === fx.visible && fromMenuDamage.select === fx.visible,
    '从命中工具右键另一枚棋子并“发起伤害”：切换到伤害工具，自动填写被右键的勇者为发起者');
  check(fromMenuDamage.value === 8 && fromMenuDamage.type === 'fire' && fromMenuDamage.type2 === '' && fromMenuDamage.range === 3
    && fromMenuDamage.ignore === false && fromMenuDamage.ignoreValue === null && fromMenuDamage.faction === 'fac_enemy' && fromMenuDamage.invert === false,
    '右键进入伤害工具时只换发起者：已填的伤害值 8、类型“火焰”与范围 3 保留，忽视抗性与阵营过滤器仍是默认值（目标阵营默认“敌人”）');
  check(fromMenuDamage.project === beforeDamageMenu.project && JSON.stringify(fromMenuDamage.marks) === JSON.stringify(beforeDamageMenu.marks)
    && JSON.stringify({ undo: fromMenuDamage.history.undo, redo: fromMenuDamage.history.redo, label: fromMenuDamage.history.label }) === JSON.stringify(beforeDamageMenu.history),
    '右键发起伤害不结算、不写首条 / 队列或数值、不新增历史记录');

  // ---------------------------------------------------------------
  step('多选棋子右键不提供两个命令');
  await tool('select');
  const multiBefore = await ev(ids => {
    const A = __tmw;
    A.setSelection([{ type: 'token', id: ids.visible }, { type: 'token', id: ids.twin1 }], { source: 'canvas' });
    A.changed();
    return { selected: A.state.selected.length, tool: A.Tools.currentId, history: A.History.undoStack.length };
  }, fx);
  await rightClickToken(fx.visible);
  const multiMenu = await menuLabels();
  const multiAfter = await ev(() => ({ selected: __tmw.state.selected.length, tool: __tmw.Tools.currentId, history: __tmw.History.undoStack.length }));
  check(multiBefore.selected === 2 && multiMenu.includes('锁定') && multiMenu.includes('解锁')
    && !multiMenu.includes('发起命中') && !multiMenu.includes('发起伤害'),
    '多选两枚棋子后右键其中一枚：仍显示多选菜单，但不提供“发起命中”或“发起伤害”');
  check(multiAfter.selected === 2 && multiAfter.tool === 'select' && multiAfter.history === multiBefore.history,
    '多选右键不触发工具切换、不改变选区、不新增历史');
  await page.keyboard.press('Escape');
  await frames();

  // ---------------------------------------------------------------
  step('工具打开期间：棋子改名、显隐、死亡、移出地图、增删与切换场景');
  await tool('hit');
  await page.locator('#hit-initiator').selectOption(fx.visible);
  await frames();
  const afterPick = await ev(() => __tmw.state.ui.hitInitiator);
  await ev(id => __tmw.actions.updateToken(id, 'base', { name: '新勇者' }, '测试改名'), fx.visible);
  await frames();
  let optNow = await selectOptions('hit');
  let choice = await ev(() => ({ state: __tmw.state.ui.hitInitiator, select: document.getElementById('hit-initiator').value }));
  check(afterPick === fx.visible && optNow.includes(fx.visible + ':新勇者') && choice.state === fx.visible && choice.select === fx.visible,
    '工具打开期间发起者棋子改名：下拉选项原地更新名字，当前选择保持为同一枚棋子');
  await ev(id => __tmw.actions.updateToken(id, 'base', { visible: false }, '测试隐藏'), fx.visible);
  await frames();
  choice = await ev(() => ({ state: __tmw.state.ui.hitInitiator, select: document.getElementById('hit-initiator').value }));
  optNow = await selectOptions('hit');
  check(choice.state === fx.visible && choice.select === fx.visible && optNow.includes(fx.visible + ':新勇者'),
    '已选发起者被隐藏后仍留在全量选项中，选择不被清空');
  await ev(id => __tmw.actions.updateToken(id, 'data', { hpCurrent: -10 }, '测试死亡'), fx.visible);
  await frames();
  choice = await ev(() => __tmw.state.ui.hitInitiator);
  check(choice === fx.visible, '已选发起者处于明确死亡状态时仍保持选择（发起者选项包含死亡棋子）');
  await ev(id => __tmw.actions.updateToken(id, 'base', { x: -5000, y: -5000 }, '测试移出地图'), fx.visible);
  await frames();
  choice = await ev(() => __tmw.state.ui.hitInitiator);
  check(choice === fx.visible, '已选发起者移到地图范围外时仍保持选择（发起者选项包含地图外棋子）');

  const added = await ev(() => {
    const A = __tmw, t = A.actions.addToken({ name: '新棋子', x: 260, y: 320 });
    A.UI.renderToolOptions(true);
    return t.id;
  });
  await frames();
  optNow = await selectOptions('hit');
  choice = await ev(() => ({ state: __tmw.state.ui.hitInitiator, select: document.getElementById('hit-initiator').value }));
  check(optNow.includes(added + ':新棋子') && choice.state === fx.visible && choice.select === fx.visible,
    '工具打开期间新增棋子：下拉框原地补上新选项，不清空当前发起者');

  await ev(id => __tmw.actions.deleteToken(id), fx.visible);
  await frames();
  let afterDelete = await ev(() => ({ state: __tmw.state.ui.hitInitiator, select: document.getElementById('hit-initiator').value }));
  optNow = await selectOptions('hit');
  check(afterDelete.state === '' && afterDelete.select === '' && !optNow.some(s => s.startsWith(fx.visible + ':')),
    '删除已选发起者后，选择自动清回“不指定”，失效选项消失');
  await ev(() => __tmw.undo());
  await frames();
  afterDelete = await ev(ids => ({ state: __tmw.state.ui.hitInitiator, select: document.getElementById('hit-initiator').value,
    exists: !!__tmw.findToken(ids.visible) }), fx);
  optNow = await selectOptions('hit');
  check(afterDelete.exists && afterDelete.state === '' && afterDelete.select === '' && optNow.includes(fx.visible + ':新勇者'),
    '撤销删除会恢复棋子与选项，但不会自动恢复已经清空的发起者选择');

  await ev(id => { __tmw.state.ui.hitInitiator = id; __tmw.UI.renderToolOptions(true); }, fx.visible);
  await frames();
  await ev(id => __tmw.switchScene(id), fx.otherSceneId);
  await frames();
  const switched = await ev(() => ({ scene: __tmw.scene().id, tool: __tmw.Tools.currentId, state: __tmw.state.ui.hitInitiator,
    select: document.getElementById('hit-initiator').value }));
  optNow = await selectOptions('hit');
  check(switched.scene === fx.otherSceneId && switched.tool === 'hit' && switched.state === '' && switched.select === ''
    && optNow.join('|') === ':不指定|' + fx.other + ':异场景',
    '工具打开期间切换场景：当前选择清回“不指定”，选项立即换成新当前场景的全部棋子');
  await ev(id => __tmw.switchScene(id), fx.mainId);
  await frames();
  optNow = await selectOptions('hit');
  const back = await ev(() => __tmw.state.ui.hitInitiator);
  check(optNow.includes(fx.visible + ':新勇者') && optNow.includes(fx.dead + ':阵亡者') && back === '',
    '切回原场景：原场景全部棋子重新出现在选项里，但之前的选择不会恢复');

  // ---------------------------------------------------------------
  step('刷新只重置临时状态，不把发起者写入工程');
  await page.locator('#hit-initiator').selectOption(fx.visible);
  await tool('damage');
  await page.locator('#damage-initiator').selectOption(fx.dead);
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  const reloaded = await ev(() => ({ hit: __tmw.state.ui.hitInitiator, damage: __tmw.state.ui.damageInitiator,
    tool: __tmw.Tools.currentId, serialized: JSON.stringify(__tmw.state.project) }));
  check(reloaded.hit === '' && reloaded.damage === '' && reloaded.tool === 'select',
    '刷新页面后：两个发起者都回到“不指定”，工具回到选择工具');
  await tool('hit');
  await frames();
  const reloadInfo = await ev(ids => ({ value: document.getElementById('hit-initiator').value, state: __tmw.state.ui.hitInitiator,
    hasVisible: !!document.querySelector('#hit-initiator option[value="' + ids.visible + '"]'), noInitiatorKey: !JSON.stringify(__tmw.state.project).includes('initiator') }), fx);
  check(reloadInfo.value === '' && reloadInfo.state === '' && reloadInfo.hasVisible && reloadInfo.noInitiatorKey,
    '刷新后重新进入命中工具，发起者仍是默认“不指定”，项目数据不包含发起者，选项从当前棋子重新生成');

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
