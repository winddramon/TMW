// 1.4.0 专项验收：回合 / 轮次追踪（数据表顶端的控制条、三阶段、轮首尾提示、突袭轮、本轮行动标记）。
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
  const click = async (id) => { await page.locator('#' + id).click(); await frames(); };
  const next = async (n) => { for (let i = 0; i < (n || 1); i++) await click('btn-turn-next'); };
  const btnIds = (b) => b.buttons.map(x => x.id).join(',');
  const btnTexts = (b) => b.buttons.map(x => x.text).join(',');
  const bar = () => ev(() => {
    const b = document.getElementById('turn-bar'), q = (sel) => b.querySelector(sel);
    return {
      step: b.getAttribute('data-step'), active: b.classList.contains('active'), text: b.innerText.replace(/\s+/g, ' ').trim(),
      buttons: Array.from(b.querySelectorAll('button')).map(x => ({ id: x.id, text: x.textContent.trim(), disabled: x.disabled })),
      round: q('.turn-round') ? q('.turn-round').textContent : '',
      token: q('.turn-token') ? q('.turn-token').firstChild.textContent : '',
      info: q('.turn-token small') ? q('.turn-token small').textContent : '',
      phase: q('.turn-phase') ? q('.turn-phase').textContent : '',
      prompt: q('.turn-prompt') ? q('.turn-prompt').textContent : '',
      pending: q('.turn-pending') ? q('.turn-pending').textContent : '',
      hint: q('.turn-hint') ? q('.turn-hint').textContent : '',
      chips: Array.from(b.querySelectorAll('.turn-chip')).map(x => x.firstChild.textContent),
      inputs: b.querySelectorAll('input,select,textarea').length,
      overflow: b.scrollWidth > b.clientWidth + 1
    };
  });
  const rows = () => ev(() => Array.from(document.querySelectorAll('#bottom-body tr[data-id]')).map(tr => {
    const mark = tr.querySelector('.turn-mark');
    return {
      id: tr.getAttribute('data-id'), name: tr.querySelector('input[data-field="name"]').value, cls: tr.className,
      now: !!tr.querySelector('.turn-now'), mark: mark ? mark.textContent : '', markKind: mark ? mark.className.replace('turn-mark ', '') : '',
      idx: tr.querySelector('td.idx').textContent
    };
  }));
  const rowOf = (list, id) => list.find(r => r.id === id);
  const view = () => ev(() => {
    const A = __tmw, v = A.actions.combatView(A.scene());
    return { active: v.active, step: v.step, round: v.round, surpriseIndex: v.surpriseIndex, tokenId: v.tokenId,
      acted: v.acted, entered: v.entered, surprise: v.surprise, reentered: v.reentered, shifted: v.shifted, factionId: v.factionId };
  });
  const history = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  const toastText = () => page.locator('#toast-root').innerText();
  const heads = () => page.locator('#bottom-body thead th').allTextContents();
  // “#”格里的回合标记是否完整落在单元格内（两位数行号 + ▶ + 已 / 未）
  const idxFit = () => ev(() => Array.from(document.querySelectorAll('#bottom-body td.idx')).every(td => {
    const box = td.querySelector('.idx-box'), cs = getComputedStyle(td), r = box.getBoundingClientRect();
    return r.width <= td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) + 1;
  }));
  const rowVisible = (id) => ev(id => {
    const body = document.getElementById('bottom-body');
    const tr = Array.from(body.querySelectorAll('tr[data-id]')).find(x => x.getAttribute('data-id') === id);
    if (!tr) return false;
    const th = body.querySelector('thead th'), headerH = th ? th.getBoundingClientRect().height : 0;
    const br = body.getBoundingClientRect(), rr = tr.getBoundingClientRect();
    return rr.top >= br.top + headerH - 0.5 && rr.bottom <= br.top + body.clientHeight + 0.5;
  }, id);

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });

  // 测试准备：四枚棋子（按先攻 18 / 15 / 12 / 9 排序），勇者与法师是盟友，哥布林与骷髅是敌人。
  const fx = await ev(() => {
    const A = __tmw, a = A.actions, s = A.scene(), g = s.grid;
    const mk = (name, col, row, o) => {
      const t = a.addToken({ name: name, x: g.offsetX + (col + 0.5) * g.size, y: g.offsetY + (row + 0.5) * g.size });
      const data = { initiative: o.init };
      if (o.hp !== undefined) { data.hpCurrent = o.hp; data.hpMax = 20; }
      if (o.status) data.status = o.status;
      a.updateToken(t.id, 'data', data, '测试准备');
      if (o.faction) a.setTokenFaction(t.id, o.faction);
      return t.id;
    };
    const hero = mk('勇者', 2, 2, { init: 18, hp: 20, status: '中毒', faction: 'fac_ally' });
    const goblin = mk('哥布林', 3, 2, { init: 15, hp: 12, faction: 'fac_enemy' });
    const skeleton = mk('骷髅', 4, 2, { init: 12, hp: 20, faction: 'fac_enemy' });
    const mage = mk('法师', 5, 2, { init: 9, hp: 8, faction: 'fac_ally' });
    a.sortByInitiative();
    A.History.clear();
    A.changed();
    return { hero: hero, goblin: goblin, skeleton: skeleton, mage: mage, sceneId: s.id,
      order: a.sortedTokens(s).map(t => t.base.name).join(',') };
  });

  // ---------------------------------------------------------------
  step('版本与默认状态');
  const boot = await ev(() => {
    const A = __tmw;
    return { version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText, combat: JSON.stringify(A.scene().combat) };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version), '应用版本号是三段式版本号，顶栏版本按钮同步显示');
  check(fx.order === '勇者,哥布林,骷髅,法师' && boot.combat === '{"active":false,"round":0,"surpriseIndex":-1,"step":"idle","tokenId":null,"rounds":[{"acted":[],"entered":[]}],"surprise":[]}',
    '测试准备：表格顺序为勇者、哥布林、骷髅、法师；场景带一份未开始的战斗进度（轮次 0、阶段 idle、无标记、无突袭轮）');
  const b0 = await bar();
  check(b0.step === 'idle' && !b0.active && b0.text.includes('回合追踪：未开始') && btnIds(b0) === 'btn-turn-surprise-add,btn-turn-start' && !b0.buttons[1].disabled && b0.chips.length === 0,
    '未开始时控制条显示“回合追踪：未开始”，只有突袭轮“添加”和“开始战斗”');
  const r0 = await rows();
  check(r0.length === 4 && r0.every(r => r.mark === '' && !r.now && r.cls.indexOf('current-turn') < 0) && (await heads()).join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作',
    '未开战时数据表行内没有任何行动标记，列也不变（默认 11 列）');

  // ---------------------------------------------------------------
  step('开始战斗、轮开始提示与三阶段');
  const tokensBefore = await ev(() => JSON.stringify(__tmw.scene().tokens));
  const h0 = await history();
  await click('btn-turn-start');
  const b1 = await bar(), v1 = await view(), h1 = await history();
  check(b1.step === 'round-start' && b1.active && b1.round === '第1轮开始' && b1.prompt === '请确认是否有专门判定' && b1.pending === '' && b1.token === ''
    && btnTexts(b1) === '继续,上一位,结束战斗' && b1.buttons[1].disabled && !b1.buttons[0].disabled,
    '点击“开始战斗”后停在“第1轮开始”提示：文字是“请确认是否有专门判定”，只有“继续 / 上一位（禁用）/ 结束战斗”，没有“跳过回合”');
  check(h1.undo === h0.undo && h1.redo === h0.redo && v1.active && v1.round === 1 && v1.surpriseIndex === -1 && v1.tokenId === null && (await toastText()).includes('战斗开始：第1轮'),
    '开始战斗只写场景的战斗进度：不新增撤销历史，轮次为 1，还没有当前回合角色');
  await click('btn-turn-next');
  const b2 = await bar(), r2 = await rows();
  check(b2.step === 'turn-start' && b2.round === '第1轮' && b2.token === '勇者' && b2.info === 'HP 20/20 · 中毒' && b2.phase === '回合开始阶段：' && b2.prompt === '请进行本阶段判定'
    && b2.hint === '' && btnTexts(b2) === '下一阶段,跳过回合,上一位,结束战斗' && b2.buttons[2].disabled && !b2.overflow && b2.inputs === 0,
    '点“继续”进入第一位的回合开始阶段：显示轮次、名字、生命值与状态、阶段名和固定占位提示；没有上一位时“上一位”禁用；提示文字不可编辑（控制条里没有输入框）');
  check(r2.map(r => r.idx).join('|') === '▶1未|2未|3未|4未' && r2[0].cls === 'current-turn' && r2[0].now && r2.slice(1).every(r => !r.now && r.cls.indexOf('current-turn') < 0)
    && (await heads()).join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && (await idxFit()),
    '数据表“#”格显示“▶1未”：当前回合角色带“▶”并整行标记，其余棋子是“未”；不新增列，标记完整落在单元格里');
  await next(1);
  const b3 = await bar();
  check(b3.step === 'turn-process' && b3.phase === '回合过程阶段：' && b3.token === '勇者' && b3.prompt === '请进行本阶段判定', '再点“下一阶段”进入回合过程阶段');
  await next(1);
  const b4 = await bar();
  check(b4.step === 'turn-end' && b4.phase === '回合结束阶段：' && b4.token === '勇者', '再点“下一阶段”进入回合结束阶段');
  const hBefore = await history();
  await next(1);
  const b5 = await bar(), r5 = await rows(), v5 = await view(), h5 = await history();
  check(b5.step === 'turn-start' && b5.token === '哥布林' && b5.hint === '' && rowOf(r5, fx.hero).mark === '已' && rowOf(r5, fx.hero).markKind === 'acted' && !rowOf(r5, fx.hero).now
    && rowOf(r5, fx.goblin).now && rowOf(r5, fx.goblin).mark === '未' && v5.acted.join(',') === fx.hero && h5.undo === hBefore.undo && h5.redo === hBefore.redo,
    '在回合结束阶段再点“下一阶段”完成回合：第一位记为“本轮已行动”，进入下一位的回合开始阶段，不写撤销历史');

  // ---------------------------------------------------------------
  step('跳过回合、轮结束提示与新一轮');
  await click('btn-turn-skip');
  const b6 = await bar(), r6 = await rows();
  check(b6.step === 'turn-start' && b6.token === '骷髅' && b6.hint === '' && rowOf(r6, fx.goblin).mark === '未' && rowOf(r6, fx.skeleton).now && !rowOf(r6, fx.skeleton).cls.includes('selected'),
    '“跳过回合”直接进入下一位：被跳过的哥布林仍是“未”，也不会出现已行动提示');
  await click('btn-turn-skip');
  await click('btn-turn-skip');   // 跳过最后一位（法师）
  const b7 = await bar();
  check(b7.step === 'round-end' && b7.round === '第1轮结束' && b7.prompt === '请确认是否有专门判定' && b7.pending === '本轮未行动：哥布林、骷髅、法师' && b7.token === '' && btnTexts(b7) === '继续,上一位,结束战斗',
    '最后一位之后停在“第1轮结束”提示：列出本轮未行动的角色（被跳过的哥布林、骷髅、法师），没有“跳过回合”');
  const skipAtPrompt = await ev(() => __tmw.actions.combatSkip());
  check(skipAtPrompt === null, '轮首尾提示期间不能跳过回合');
  await click('btn-turn-next');
  const b8 = await bar(), r8 = await rows(), v8 = await view();
  check(b8.step === 'round-start' && b8.round === '第2轮开始' && v8.round === 2 && v8.acted.length === 0 && v8.entered.length === 0
    && r8.every(r => r.mark === '未' && !r.now && !r.cls.includes('current-turn')),
    '点“继续”进入“第2轮开始”：新一轮开始时全部行动标记清除');
  await click('btn-turn-next');
  const b9 = await bar();
  check(b9.step === 'turn-start' && b9.round === '第2轮' && b9.token === '勇者' && (await ev(() => JSON.stringify(__tmw.scene().tokens))) === tokensBefore,
    '再点“继续”回到第一位的回合开始阶段，轮次显示第2轮；整个过程没有改动任何棋子数据');

  // ---------------------------------------------------------------
  step('上一位与再次进入已行动过的角色');
  const b9b = await bar();
  await click('btn-turn-back');
  const b10 = await bar(), r10 = await rows(), v10 = await view();
  check(!b9b.buttons[2].disabled && b10.step === 'turn-start' && b10.round === '第1轮' && b10.token === '法师' && b10.hint === '' && v10.round === 1
    && rowOf(r10, fx.hero).mark === '已' && rowOf(r10, fx.goblin).mark === '未' && rowOf(r10, fx.skeleton).mark === '未' && rowOf(r10, fx.mage).mark === '未' && rowOf(r10, fx.mage).now,
    '“上一位”可跨轮：从第2轮第一位回到第1轮最后一位（法师），上一轮的行动标记一并恢复（勇者已、其余未）');
  await click('btn-turn-back');
  await click('btn-turn-back');
  const b11 = await bar();
  check(b11.token === '哥布林' && b11.hint === '' && b11.round === '第1轮', '继续“上一位”依次回到骷髅、哥布林：它们本轮没行动过，不出现提示');
  await click('btn-turn-back');
  const b12 = await bar();
  check(b12.token === '勇者' && b12.hint === '勇者 本轮已行动过' && !b12.buttons[0].disabled && !b12.buttons[1].disabled && !b12.buttons[3].disabled,
    '回到本轮已行动过的勇者：控制条显示“勇者 本轮已行动过”，“下一阶段 / 跳过回合 / 结束战斗”仍可用（不阻断；“上一位”因为没有上一位而禁用）');
  await next(1);
  const b13 = await bar();
  check(b13.step === 'turn-process' && b13.token === '勇者' && b13.hint === '勇者 本轮已行动过', '有提示时仍可正常推进阶段');
  await next(2);
  const b14 = await bar();
  await ev(id => __tmw.actions.moveOrder(id, 1), fx.hero);   // “排序”列的 ↓：勇者下移一位
  const order = await ev(() => __tmw.actions.sortedTokens(__tmw.scene()).map(t => t.base.name).join(','));
  await next(3);
  const b15 = await bar(), r15 = await rows();
  check(b14.token === '哥布林' && order === '哥布林,勇者,骷髅,法师' && b15.token === '勇者' && b15.hint === '勇者 本轮已行动过'
    && rowOf(r15, fx.hero).mark === '已' && rowOf(r15, fx.hero).now && b15.buttons.every(x => !x.disabled),
    '用“排序”列把已行动的勇者调到当前角色之后：再次进入它的回合时出现提示，但没有任何功能阻碍');

  // ---------------------------------------------------------------
  step('选区与当前回合角色互不绑定');
  await page.locator('#bottom-body tr[data-id="' + fx.skeleton + '"] td.idx').click();
  await frames();
  const selA = await ev(() => __tmw.state.selection && __tmw.state.selection.id);
  const b16 = await bar(), r16 = await rows();
  check(selA === fx.skeleton && b16.token === '勇者' && rowOf(r16, fx.hero).cls === 'current-turn' && rowOf(r16, fx.skeleton).cls === 'selected',
    '在勇者的回合点骷髅的行：选区变成骷髅，回合角色仍是勇者；选中高亮和当前回合标记是两套，互不借用');
  await next(3);
  const selB = await ev(() => __tmw.state.selection && __tmw.state.selection.id);
  const b17 = await bar(), r17 = await rows();
  check(selB === fx.skeleton && b17.token === '骷髅' && rowOf(r17, fx.skeleton).cls === 'selected current-turn',
    '推进回合不会改动选区：三个阶段后选区仍是骷髅（此时它既是选中行也是当前回合行）');

  // ---------------------------------------------------------------
  step('结束战斗');
  await click('btn-turn-end');
  await page.locator('.modal-backdrop').waitFor({ state: 'visible' });
  const confirmText = await page.locator('.modal .confirm-text').innerText();
  await page.locator('.modal-foot button:text-is("取消")').click();
  await frames();
  const vCancel = await view();
  check(confirmText.includes('确定结束战斗吗') && vCancel.active && vCancel.step === 'turn-start' && vCancel.tokenId === fx.skeleton, '点“结束战斗”先弹确认框，取消后进度不变');
  await click('btn-turn-end');
  await page.locator('.modal-foot button:text-is("结束战斗")').click();
  await frames();
  const b18 = await bar(), r18 = await rows(), v18 = await view();
  check(b18.step === 'idle' && !b18.active && !v18.active && v18.round === 0 && v18.acted.length === 0 && r18.every(r => r.mark === '' && !r.now) && (await toastText()).includes('已结束战斗'),
    '确认后回到未开始：轮次、回合进度和行动标记全部清零，行内不再显示标记');

  // ---------------------------------------------------------------
  step('突袭轮：按阵营各加一轮，不占编号');
  const factionOpts = await page.locator('#turn-surprise-faction option').allTextContents();
  await page.locator('#turn-surprise-faction').selectOption('fac_ally');
  await click('btn-turn-surprise-add');
  await page.locator('#turn-surprise-faction').selectOption('fac_enemy');
  await click('btn-turn-surprise-add');
  const b19 = await bar();
  check(factionOpts.join('|') === '无|盟友|敌人|第三方' && b19.chips.join('|') === '突袭轮·盟友|突袭轮·敌人' && (await toastText()).includes('已添加突袭轮·敌人'),
    '未开始时可用阵营下拉加突袭轮：依次给盟友、敌人各加一次，按添加先后显示');
  await page.locator('#turn-surprise-faction').selectOption('fac_ally');
  await click('btn-turn-surprise-add');
  const b20 = await bar();
  await page.locator('#turn-surprise-faction').selectOption('fac_third');
  await click('btn-turn-surprise-add');
  const b21 = await bar();
  check(b20.chips.length === 2 && (await toastText()).includes('已经有一轮突袭轮') && b21.chips.length === 2, '同一阵营重复添加、或该阵营没有可行动的棋子时都被拒绝并提示');
  await page.locator('.turn-chip button').nth(1).click();
  await frames();
  const b22 = await bar();
  await page.locator('#turn-surprise-faction').selectOption('fac_enemy');
  await click('btn-turn-surprise-add');
  const b23 = await bar();
  check(b22.chips.join('|') === '突袭轮·盟友' && b23.chips.join('|') === '突袭轮·盟友|突袭轮·敌人', '点突袭轮标签上的 × 可以移除，移除后可以重新添加');
  await click('btn-turn-start');
  const b24 = await bar(), v24 = await view();
  check(b24.step === 'round-start' && b24.round === '突袭轮·盟友开始' && v24.surpriseIndex === 0 && v24.round === 0 && v24.factionId === 'fac_ally',
    '开始战斗后先进入第一轮突袭轮（突袭轮·盟友），常规轮次编号仍是 0');
  await click('btn-turn-next');
  const b25 = await bar(), r25 = await rows();
  check(b25.token === '勇者' && rowOf(r25, fx.hero).now && rowOf(r25, fx.hero).mark === '未' && rowOf(r25, fx.mage).mark === '未'
    && rowOf(r25, fx.goblin).mark === '' && rowOf(r25, fx.skeleton).mark === '',
    '突袭轮里只有该阵营的棋子参战：盟友显示“未”，其他阵营的棋子不显示标记');
  await next(3);
  const b26 = await bar();
  await next(3);
  const b27 = await bar();
  check(b26.token === '法师' && b27.step === 'round-end' && b27.round === '突袭轮·盟友结束' && b27.pending === '本轮所有角色都已行动',
    '盟友按先攻顺序各走完一次回合后停在“突袭轮·盟友结束”，未行动名单只统计该阵营');
  await click('btn-turn-next');
  const b28 = await bar(), r28 = await rows();
  check(b28.round === '突袭轮·敌人开始' && rowOf(r28, fx.hero).mark === '' && rowOf(r28, fx.mage).mark === '' && rowOf(r28, fx.goblin).mark === '未' && rowOf(r28, fx.skeleton).mark === '未',
    '继续进入下一轮突袭轮（敌人）：标记清除，其他阵营不显示');
  await click('btn-turn-next');
  await click('btn-turn-skip');
  await next(3);
  const b29 = await bar();
  check(b29.round === '突袭轮·敌人结束' && b29.pending === '本轮未行动：哥布林', '敌人突袭轮结束时列出该阵营未行动的哥布林');
  await click('btn-turn-next');
  const b30 = await bar(), v30 = await view();
  const locked = await ev(() => ({ add: __tmw.actions.combatAddSurprise('fac_ally'), remove: __tmw.actions.combatRemoveSurprise('fac_ally'), hasAdd: !!document.getElementById('btn-turn-surprise-add') }));
  check(b30.round === '第1轮开始' && v30.round === 1 && v30.surpriseIndex === -1 && locked.add.ok === false && locked.add.reason === 'active' && locked.remove === false && locked.hasAdd === false,
    '两个突袭轮之后才是第1轮（突袭轮不占用轮次编号）；战斗开始后不能再增减突袭轮');
  await click('btn-turn-next');
  const b31 = await bar(), r31 = await rows();
  check(b31.token === '哥布林' && r31.every(r => r.mark === '未'), '第1轮从数据表当前顺序的第一位开始（此时顺序已被调成哥布林、勇者、骷髅、法师），所有棋子都是“未”');

  // ---------------------------------------------------------------
  step('死亡棋子自动跳过');
  await ev(id => __tmw.actions.updateToken(id, 'data', { hpCurrent: -15 }, '测试准备'), fx.skeleton);   // 死阈 10：-15 已死亡
  const skeletonDead = await ev(id => __tmw.isDead(__tmw.findToken(id)), fx.skeleton);
  await next(3);
  const b32a = await bar();
  await next(3);
  const b32 = await bar(), r32 = await rows();
  check(skeletonDead && b32a.token === '勇者' && b32.token === '法师' && (await toastText()).includes('已自动跳过 1 枚死亡棋子：骷髅') && rowOf(r32, fx.skeleton).mark === '—' && rowOf(r32, fx.skeleton).markKind === 'dead',
    '排在中间的骷髅死亡后自动跳过并提示；它的行标记是“—”');
  await next(3);
  const b34 = await bar();
  check(b34.step === 'round-end' && b34.pending === '本轮所有角色都已行动', '死亡棋子不进“未行动”名单：活着的棋子都行动过时显示“本轮所有角色都已行动”');
  await ev(id => __tmw.actions.updateToken(id, 'data', { hpCurrent: 0 }, '测试准备'), fx.hero);   // 濒死：进入死阈但未死亡
  const heroState = await ev(id => ({ dead: __tmw.isDead(__tmw.findToken(id)), downed: __tmw.isDowned(__tmw.findToken(id)) }), fx.hero);
  await click('btn-turn-next');
  await click('btn-turn-next');
  await click('btn-turn-skip');
  const b35 = await bar();
  check(!heroState.dead && heroState.downed && b35.token === '勇者', '濒死（进入死阈但未死亡）的勇者照常轮到');

  // ---------------------------------------------------------------
  step('当前回合角色消失时顺延');
  await ev(id => __tmw.actions.deleteToken(id), fx.hero);
  const b36 = await bar(), v36 = await view();
  check(b36.step === 'turn-start' && b36.token === '法师' && !v36.shifted && v36.tokenId === fx.mage, '删除当前回合角色（勇者）后顺延到本轮还没进入过的下一位（法师；已死亡的骷髅不参战），进度随即修正');
  const fx2 = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene(), g = s.grid;
    const mk = (name, col, faction) => { const t = a.addToken({ name: name, x: g.offsetX + (col + 0.5) * g.size, y: g.offsetY + 0.5 * g.size }); a.setTokenFaction(t.id, faction); return t.id; };
    const out = { a1: mk('甲', 1, 'fac_ally'), a2: mk('乙', 2, 'fac_ally'), e1: mk('丙', 3, 'fac_enemy'), sceneId: s.id };
    A.History.clear();
    A.changed();
    return out;
  });
  await page.locator('#turn-surprise-faction').selectOption('fac_ally');
  await click('btn-turn-surprise-add');
  await click('btn-turn-start');
  await click('btn-turn-next');
  const b37 = await bar();
  await ev(id => __tmw.actions.setTokenFaction(id, 'fac_enemy'), fx2.a1);   // 甲在突袭轮中途改到敌方
  const b38 = await bar();
  check(b37.token === '甲' && b38.token === '乙' && b38.round === '突袭轮·盟友', '突袭轮里当前角色被改到别的阵营后，顺延到本轮还没进入过的同阵营棋子（乙）');
  await ev(() => {
    const A = __tmw;
    A.actions.combatEnd();
    A.scene().tokens.forEach(t => A.actions.updateToken(t.id, 'data', { hpCurrent: -50, hpMax: 20 }, '测试准备'));
  });
  await frames();
  const b39 = await bar(), v39 = await view();
  const startRefused = await ev(() => __tmw.actions.combatStart());
  check(!v39.active && b39.step === 'idle' && b39.buttons.find(x => x.id === 'btn-turn-start').disabled && startRefused.ok === false && startRefused.reason === 'no-tokens',
    '另一个场景回到未开始；没有可行动的棋子时“开始战斗”不可用，动作层也拒绝开始');
  await ev(id => __tmw.switchScene(id), fx.sceneId);
  await frames();
  const v40 = await view();
  check(v40.active && v40.round === 2 && v40.step === 'turn-start' && v40.tokenId === fx.mage && v40.acted.length === 0, '切回原场景后战斗进度仍在（每个场景各记一套）');

  // ---------------------------------------------------------------
  step('保存、刷新、导出导入、复制场景与归一化');
  await ev(() => __tmw.flushSave());
  const beforeReload = await view();
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const afterReload = await view(), r41 = await rows();
  check(JSON.stringify(afterReload) === JSON.stringify(beforeReload) && afterReload.active && afterReload.tokenId === fx.mage,
    '刷新页面后轮次、回合角色、阶段和行动标记都保留');
  check(r41.length === 3 && rowOf(r41, fx.mage).now && rowOf(r41, fx.mage).mark === '未' && rowOf(r41, fx.goblin).mark === '未' && rowOf(r41, fx.skeleton).mark === '—', '刷新后数据表恢复当前回合行与行动标记（勇者已被删除，骷髅仍是“—”）');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#left button:text-is("导出工程")').click()]);
  const exportPath = path.join(TMP, 'turns-export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  const exportedCombat = exported.project.scenes.find(s => s.id === fx.sceneId).combat;
  check(exported.format === 'tabletop-map-workbench' && !!exportedCombat && exportedCombat.active === true && exportedCombat.round === 2 && exportedCombat.step === 'turn-start' && exportedCombat.tokenId === fx.mage,
    '导出文件包含场景的战斗进度');
  await page.setInputFiles('#file-project', exportPath);
  await page.waitForFunction(() => __tmw.state.project.name.indexOf('（导入）') > 0, null, { timeout: 8000 });
  const v42 = await view();
  check(v42.active && v42.round === 2 && v42.tokenId === fx.mage && v42.step === 'turn-start', '导入后战斗进度原样恢复');
  await ev(id => __tmw.actions.duplicateScene(id), fx.sceneId);
  await frames();
  const v43 = await view();
  await ev(id => __tmw.switchScene(id), fx.sceneId);
  await frames();
  check(!v43.active && v43.round === 0 && v43.surprise.length === 0 && (await view()).tokenId === fx.mage, '复制场景不带战斗进度：副本是未开始，原场景不受影响');
  const norm = await ev(() => {
    const A = __tmw, S = A.Schema, p = A.project(), j = JSON.stringify;
    const out = {
      bare: j(S.normalizeCombat(undefined, p)), junk: j(S.normalizeCombat('x', p)), arr: j(S.normalizeCombat([], p)),
      odd: j(S.normalizeCombat({ active: true, step: 'turn-start', tokenId: 'tk_x', round: -5, surpriseIndex: 3, surprise: ['fac_ally', 'fac_ally', 'fac_nope', 7], rounds: 'bad' }, p)),
      mid: j(S.normalizeCombat({ active: true, step: 'turn-end', tokenId: 'tk_x', round: 2.4, surpriseIndex: 0, surprise: ['fac_enemy'],
        rounds: [{ acted: ['a', 'a', 3], entered: ['b'] }, null, { acted: ['c'] }] }, p)),
      idleDirty: j(S.normalizeCombat({ active: false, step: 'turn-end', tokenId: 'tk_x', round: 9, acted: ['a'], surprise: ['fac_ally'] }, p))
    };
    const clone = A.util.clone(p);
    delete clone.scenes[0].combat;
    S.normalize(clone);
    out.legacy = j(clone.scenes[0].combat);
    return out;
  });
  const idle = '{"active":false,"round":0,"surpriseIndex":-1,"step":"idle","tokenId":null,"rounds":[{"acted":[],"entered":[]}],"surprise":[]}';
  check(norm.bare === idle && norm.junk === idle && norm.arr === idle && norm.legacy === idle,
    '归一化：缺失 / 损坏 / 数组形式的战斗进度都回到未开始；旧工程没有 combat 字段时补成未开始');
  check(norm.odd === '{"active":true,"round":1,"surpriseIndex":-1,"step":"turn-start","tokenId":"tk_x","rounds":[{"acted":[],"entered":[]}],"surprise":["fac_ally"]}'
    && norm.mid === '{"active":true,"round":2,"surpriseIndex":0,"step":"turn-end","tokenId":"tk_x","rounds":[{"acted":["a"],"entered":["b"]},{"acted":[],"entered":[]},{"acted":["c"],"entered":[]}],"surprise":["fac_enemy"]}'
    && norm.idleDirty === '{"active":false,"round":0,"surpriseIndex":-1,"step":"idle","tokenId":null,"rounds":[{"acted":[],"entered":[]}],"surprise":["fac_ally"]}',
    '归一化：进行中的进度会修正不自洽的轮次 / 突袭轮下标，丢弃不存在的阵营与非法 id；未开始时保留已配置好的突袭轮');

  // ---------------------------------------------------------------
  step('收起数据表、布局与自动滚动');
  const fx3 = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene(), g = s.grid, ids = [];
    for (let i = 0; i < 30; i++) {
      const t = a.addToken({ name: '兵' + (i + 1), x: g.offsetX + ((i % 10) + 0.5) * g.size, y: g.offsetY + (Math.floor(i / 10) + 0.5) * g.size });
      a.updateToken(t.id, 'data', { initiative: 30 - i }, '测试准备');
      ids.push(t.id);
    }
    a.sortByInitiative();
    A.History.clear();
    A.changed();
    return { ids: ids, sceneId: s.id };
  });
  await click('btn-turn-start');
  await click('btn-turn-next');
  await page.locator('#bottom-head button').first().click();
  await frames();
  const collapsed = await ev(() => {
    const b = document.getElementById('bottom'), bar = document.getElementById('turn-bar'), body = document.getElementById('bottom-body'), head = document.getElementById('bottom-head');
    return { expanded: b.classList.contains('expanded'), barH: bar.getBoundingClientRect().height, barText: bar.innerText.replace(/\s+/g, ' '),
      bodyDisplay: getComputedStyle(body).display, bottomH: b.getBoundingClientRect().height, headH: head.getBoundingClientRect().height };
  });
  check(!collapsed.expanded && collapsed.barH >= 30 && collapsed.barText.includes('兵1') && collapsed.bodyDisplay === 'none' && Math.abs(collapsed.bottomH - (collapsed.barH + collapsed.headH + 1)) < 1.5,
    '收起数据表时控制条仍然显示（只隐藏表格主体），底栏高度 = 控制条 + 按钮行');
  await page.locator('#bottom-head button').first().click();
  await frames();
  const scrollTop = () => ev(() => document.getElementById('bottom-body').scrollTop);
  const g0 = await scrollTop();
  for (let i = 0; i < 11; i++) await click('btn-turn-skip');   // 兵1 → 兵12
  const g1 = await scrollTop(), vis12 = await rowVisible(fx3.ids[11]);
  await click('btn-turn-next');   // 同一回合内切阶段
  const g2 = await scrollTop();
  check(g0 === 0 && g1 > 0 && vis12 && g2 === g1, '回合角色变化时表格自动滚动到当前回合行（30 行时第 12 行完整可见）；同一回合内切换阶段不滚动');
  const p1 = await ev(id => {
    const t = __tmw.findToken(id), r = document.getElementById('map-canvas').getBoundingClientRect(), s = __tmw.Render.toScreen(t.base.x, t.base.y);
    return { x: r.left + s.x, y: r.top + s.y };
  }, fx3.ids[0]);
  await page.mouse.click(p1.x, p1.y);
  await frames();
  const g3 = await scrollTop(), sel3 = await ev(() => __tmw.state.selection && __tmw.state.selection.id);
  await click('btn-turn-skip');   // 兵12 → 兵13
  const g4 = await scrollTop(), vis13 = await rowVisible(fx3.ids[12]), b44 = await bar();
  check(sel3 === fx3.ids[0] && g3 === 0 && g4 > 0 && vis13 && b44.token === '兵13',
    '在画布上选中第 1 枚棋子：表格按既有行为滚到它的行；再推进回合，表格又滚到新的当前回合行（兵13）');
  const layout = await ev(() => {
    const bar = document.getElementById('turn-bar'), body = document.getElementById('bottom-body');
    return { barOverflow: bar.scrollWidth > bar.clientWidth + 1, tableScroll: body.scrollWidth > body.clientWidth + 1, heads: Array.from(body.querySelectorAll('thead th')).map(t => t.textContent).join('|') };
  });
  check(!layout.barOverflow && !layout.tableScroll && (await idxFit()) && layout.heads === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作',
    '1440×900 下控制条不横向溢出；两位数行号的行标记（▶13未）完整落在“#”格内，不新增列');
  await click('btn-toggle-resistance');
  const resist = await ev(() => {
    const body = document.getElementById('bottom-body');
    return { tableScroll: body.scrollWidth > body.clientWidth + 1, cols: body.querySelectorAll('thead th').length, nowShown: getComputedStyle(body.querySelector('.turn-now')).display };
  });
  await click('btn-toggle-resistance');
  check(!resist.tableScroll && resist.cols === 20 && (await idxFit()), '展开九项抗性（20 列）后行标记仍不溢出单元格、表格不横向滚动');

  // ---------------------------------------------------------------
  step('行内“进回合”：直接跳到指定角色的回合');
  const fx4 = await ev(() => {
    const A = __tmw, a = A.actions;
    a.addScene();
    const s = A.scene(), g = s.grid, ids = {};
    const mk = (key, name, col, init, faction, hp) => {
      const t = a.addToken({ name: name, x: g.offsetX + (col + 0.5) * g.size, y: g.offsetY + 0.5 * g.size });
      a.updateToken(t.id, 'data', { initiative: init, hpCurrent: hp === undefined ? 20 : hp, hpMax: 20 }, '测试准备');
      if (faction) a.setTokenFaction(t.id, faction);
      ids[key] = t.id;
    };
    mk('hero', '勇者', 1, 18, 'fac_ally');
    mk('goblin', '哥布林', 2, 15, 'fac_enemy');
    mk('skeleton', '骷髅', 3, 12, 'fac_enemy');
    mk('mage', '法师', 4, 9, 'fac_ally');
    mk('dead', '亡者', 5, 6, 'fac_enemy', -20);   // 生命值 -20 / 最大 20：死阈 10，已死亡
    a.sortByInitiative();
    A.History.clear();
    A.changed();
    return { ids: ids, sceneId: s.id };
  });
  const I = fx4.ids;
  const enterBtn = (id) => page.locator('#bottom-body tr[data-id="' + id + '"] td.ops button:text-is("进回合")');
  const enterState = async (id) => { const b = enterBtn(id); return { disabled: await b.isDisabled(), title: await b.getAttribute('title') }; };
  const opsTexts = () => page.locator('#bottom-body tbody tr').evaluateAll(trs => trs.map(tr => Array.from(tr.querySelectorAll('td.ops button')).map(b => b.textContent).join(',')));
  const sel = () => ev(() => __tmw.state.selected.map(r => r.type + ':' + r.id).join(','));
  const reasonOf = (id) => ev(id => { const r = __tmw.actions.combatEnterToken(id); return r ? r.reason : null; }, id);
  const offscreen = (id) => ev(id => { const A = __tmw, t = A.findToken(id), s = A.Render.toScreen(t.base.x, t.base.y); return s.x < 0 || s.y < 0 || s.x > A.Render.width || s.y > A.Render.height; }, id);

  const tIdle = [];
  for (const k of ['hero', 'goblin', 'skeleton', 'mage', 'dead']) tIdle.push(await enterState(I[k]));
  const tOps4 = await opsTexts();
  check(tOps4.length === 5 && tOps4.every(t => t === '重设,进回合,删除') && tIdle.every(s => s.disabled && s.title === '开始战斗后才能进回合'),
    '每行“操作”列依次是“重设 / 进回合 / 删除”；未开战时“进回合”全部置灰，悬浮说明“开始战斗后才能进回合”');

  await click('btn-turn-start');
  const tRs = await enterState(I.hero);
  check(tRs.disabled && tRs.title.includes('先点“继续”') && (await view()).step === 'round-start' && (await reasonOf(I.hero)) === 'round-prompt',
    '开战后的“第1轮开始”提示上“进回合”置灰（需先点“继续”）；直接调用动作层同样被拒绝');

  await click('btn-turn-next');   // 第 1 轮第一位：勇者
  const tH0 = await history();
  await enterBtn(I.mage).click(); await frames();
  const tV1 = await view(), tB1 = await bar(), tR1 = await rows();
  check(tV1.step === 'turn-start' && tV1.round === 1 && tV1.tokenId === I.mage && tV1.acted.length === 0 && tV1.entered.join() === I.hero + ',' + I.mage
    && tB1.token === '法师' && tB1.phase === '回合开始阶段：' && rowOf(tR1, I.mage).now && rowOf(tR1, I.mage).cls.includes('current-turn') && rowOf(tR1, I.hero).mark === '未',
    '点法师的“进回合”：立刻进入法师的回合开始阶段；被跳过的勇者仍是“未”，没有任何“已行动”标记，轮次不变');
  check((await history()).undo.length === tH0.undo.length && (await sel()) === 'token:' + I.mage && (await toastText()).includes('已进入“法师”的回合'),
    '跳转不写撤销历史；顺带选中法师并给出提示');

  await enterBtn(I.goblin).click(); await frames();
  const tV2 = await view(), tB2 = await bar();
  check(tV2.step === 'turn-start' && tV2.round === 1 && tV2.tokenId === I.goblin && tV2.acted.length === 0 && tB2.token === '哥布林',
    '再点排在后面的哥布林（往回跳）：同样直接进入，轮次和标记都不变');

  await enterBtn(I.goblin).click(); await frames();
  const tV3 = await view();
  check(tV3.tokenId === I.goblin && tV3.step === 'turn-start' && (await toastText()).includes('已经在回合中'), '点当前回合角色自己的“进回合”：状态不变，只提示“已经在回合中”');

  await next(3);   // 哥布林：开始 → 过程 → 结束 → 完成回合，进入下一位
  const tV4 = await view();
  await enterBtn(I.goblin).click(); await frames();
  const tV5 = await view(), tB5 = await bar();
  check(tV4.tokenId === I.skeleton && tV4.acted.join() === I.goblin && tV5.tokenId === I.goblin && tV5.reentered && tV5.acted.join() === I.goblin && tB5.hint === '哥布林 本轮已行动过',
    '哥布林走完回合后再点它的“进回合”：回到它的回合开始阶段，只提示“本轮已行动过”，已行动标记不重复、不清空');

  const tDead = await enterState(I.dead);
  check(tDead.disabled && tDead.title === '已死亡，本轮自动跳过' && (await reasonOf(I.dead)) === 'dead', '死亡棋子的“进回合”置灰；直接调用返回 dead');

  await click('btn-turn-skip');   // 哥布林 → 骷髅
  await click('btn-turn-skip');   // 骷髅 → 法师
  await click('btn-turn-skip');   // 法师 → 轮结束（亡者已死亡，自动跳过）
  const tV6 = await view(), tRe = await enterState(I.hero);
  check(tV6.step === 'round-end' && tV6.round === 1 && tRe.disabled && tRe.title.includes('先点“继续”') && (await reasonOf(I.hero)) === 'round-prompt',
    '“第1轮结束”提示上“进回合”同样置灰，不会绕过轮尾提示直接跳到下一轮');

  await click('btn-turn-next');   // 第 2 轮开始
  await click('btn-turn-next');   // 第 2 轮第一位
  await enterBtn(I.mage).click(); await frames();
  const tV7 = await view();
  check(tV7.round === 2 && tV7.step === 'turn-start' && tV7.tokenId === I.mage && tV7.acted.length === 0 && tV7.entered.join() === I.hero + ',' + I.mage,
    '第 2 轮里点法师的“进回合”：进入法师的回合，本轮标记按新的一轮重新计');

  await ev(ids => __tmw.setSelection(ids.map(id => ({ type: 'token', id: id })), { source: 'canvas' }), [I.hero, I.goblin]);
  await ev(() => __tmw.Render.centerOn(-4000, -4000));   // 把镜头移开，让骷髅在画面外
  const tOffBefore = await offscreen(I.skeleton);
  await enterBtn(I.skeleton).click(); await frames();
  const tOffAfter = await offscreen(I.skeleton);
  check(tOffBefore && !tOffAfter && (await sel()) === 'token:' + I.skeleton && (await view()).tokenId === I.skeleton,
    '点“进回合”会顺带选中该棋子（原来的多选被替换）；棋子不在画面内时镜头移过去');

  await ev(() => { const a = __tmw.actions; a.combatEnd(); a.combatAddSurprise('fac_enemy'); a.combatStart(); });
  await click('btn-turn-next');   // 突袭轮第一位：哥布林
  const tAlly = await enterState(I.hero), tEnemy = await enterState(I.skeleton), tMage = await enterState(I.mage);
  await enterBtn(I.skeleton).click(); await frames();
  const tV8 = await view();
  check(tAlly.disabled && tMage.disabled && tAlly.title.includes('突袭轮') && !tEnemy.disabled && tV8.surpriseIndex === 0 && tV8.tokenId === I.skeleton && (await reasonOf(I.hero)) === 'surprise-faction',
    '突袭轮里只有该阵营的“进回合”可点：点骷髅直接进入；其他阵营的棋子置灰，直接调用返回 surprise-faction');

  await ev(id => __tmw.actions.setTokenField(id, 'status', '中毒', { left: false, right: false }), I.hero);
  await enterBtn(I.goblin).click(); await frames();
  await page.keyboard.press('Control+z'); await frames();
  const tV9 = await view(), tSt9 = await ev(id => __tmw.findToken(id).data.status, I.hero);
  check(tV9.tokenId === I.goblin && tSt9 === '', '“进回合”不进撤销历史：Ctrl+Z 只撤销了棋子数据修改，回合角色没有回退');

  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const tV10 = await view();
  check(tV10.active && tV10.surpriseIndex === 0 && tV10.tokenId === I.goblin && tV10.step === 'turn-start', '刷新后仍停在“进回合”指定的位置');

  const opsFitAll = () => ev(() => {
    const body = document.getElementById('bottom-body'), table = body.querySelector('table.data');
    return { scroll: body.scrollWidth > body.clientWidth + 1, fit: Array.from(table.querySelectorAll('td.ops')).every(td => td.scrollWidth <= td.clientWidth + 1),
      cols: table.querySelectorAll('thead th').length, texts: Array.from(table.querySelectorAll('tbody tr:first-child td.ops button')).map(b => b.textContent).join(',') };
  });
  const tL0 = await opsFitAll();
  await click('btn-toggle-mana'); const tL1 = await opsFitAll();
  await click('btn-toggle-resistance'); const tL2 = await opsFitAll();
  await click('btn-toggle-mana'); const tL3 = await opsFitAll();
  await click('btn-toggle-resistance');
  check(tL0.cols === 11 && tL1.cols === 15 && tL2.cols === 24 && tL3.cols === 20 && [tL0, tL1, tL2, tL3].every(l => !l.scroll && l.fit && l.texts === '重设,进回合,删除'),
    '1440×900 下四种列布局（11 / 15 / 24 / 20 列）“操作”列都放得下三个按钮，表格不横向滚动');
  await page.setViewportSize({ width: 1366, height: 900 });
  await frames();
  const tN0 = await opsFitAll();
  await click('btn-toggle-resistance'); const tN1 = await opsFitAll();
  await click('btn-toggle-resistance');
  await page.setViewportSize({ width: 1440, height: 900 });
  await frames();
  check(tN0.cols === 11 && tN1.cols === 20 && !tN0.scroll && !tN1.scroll && tN0.fit && tN1.fit && tN0.texts === '重设,进回合,删除',
    '窗口收窄到 1366 宽时排序与操作按钮自动收紧内边距，默认布局与展开抗性都不横向滚动');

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
