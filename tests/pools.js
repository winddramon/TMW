// 1.2.2 专项验收：护盾 / 装甲余额、附带抗性、聚合减伤、挂起冻结、归零清除与界面。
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
    window.__poolTexts = [];
    const proto = CanvasRenderingContext2D.prototype, orig = proto.fillText;
    proto.fillText = function (text, x, y, maxWidth) {
      window.__poolTexts.push({ text: String(text), x: x, y: y, fill: this.fillStyle, font: this.font,
        align: this.textAlign, baseline: this.textBaseline, canvas: this.canvas.id || 'offscreen' });
      return orig.apply(this, arguments);
    };
  });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const toastText = () => ev(() => document.getElementById('toast-root').innerText);
  const clearToasts = () => ev(() => document.getElementById('toast-root').replaceChildren());
  const historyInfo = () => ev(() => ({ undo: __tmw.History.undoStack.length, redo: __tmw.History.redoStack.length, label: __tmw.History.undoLabel() }));
  const newProject = async () => {
    const old = await ev(() => __tmw.state.project.id);
    await page.locator('#left button:text-is("新建工程")').click();
    await page.waitForFunction(id => __tmw.state.project.id !== id, old, { timeout: 8000 });
    await frames();
  };
  const addOne = (def) => ev(def => {
    const A = __tmw, S = A.Schema, g = A.scene().grid;
    // 未指定位置时按当前棋子数自动分散到不同格子，确保范围 1 的判定只命中测试目标。
    const n = A.scene().tokens.length;
    const col = def.col === undefined ? 2 + (n % 8) : def.col;
    const row = def.row === undefined ? 2 + Math.floor(n / 8) : def.row;
    const x = def.x !== undefined ? def.x : g.offsetX + (col + 0.5) * g.size;
    const y = def.y !== undefined ? def.y : g.offsetY + (row + 0.5) * g.size;
    const t = A.actions.addToken({ name: def.name || '棋子', x: x, y: y, sizeCells: def.sizeCells || 1 });
    const data = {};
    ['hpCurrent', 'hpMax', 'resPhysical', 'resFire', 'resCold', 'resMagic'].forEach(k => { if (def[k] !== undefined) data[k] = def[k]; });
    [['shield', 'shieldCurrent', 'shieldResistances'], ['armor', 'armorCurrent', 'armorResistances']].forEach(pair => {
      if (def[pair[0]] !== undefined) {
        data[pair[1]] = def[pair[0]];
        data[pair[2]] = Object.assign(S.defaultPoolResistances(), def[pair[0] + 'Res'] || {});
      }
    });
    ['evasion', 'status', 'deathThreshold'].forEach(k => { if (def[k] !== undefined) data[k] = def[k]; });
    if (Object.keys(data).length) A.actions.updateToken(t.id, 'data', data, '测试准备');
    ['visible', 'locked'].forEach(k => { if (def[k] !== undefined) A.actions.updateToken(t.id, 'base', { [k]: def[k] }, '测试准备'); });
    return t.id;
  }, def);
  const tokenState = id => ev(id => {
    const A = __tmw, t = A.findToken(id), d = t.data;
    return JSON.parse(JSON.stringify({ shield: d.shieldCurrent, armor: d.armorCurrent, shieldRes: d.shieldResistances, armorRes: d.armorResistances,
      hp: d.hpCurrent, mark: d.damageMark, queue: d.damageQueue, effective: A.Schema.effectiveResistances(t) }));
  }, id);
  const judge = (id, raw, types) => ev(({ id, raw, types }) => {
    const A = __tmw, t = A.findToken(id), sq = A.Tools.hitSquare(A.scene(), 1, t.base.x, t.base.y);
    return A.actions.judgeDamage(raw, types, sq);
  }, { id, raw, types });
  // 1.3.0 起已有首条的棋子再次被判定时改为入队；需要“每次都重新写首条”的段落先清掉待处理伤害。
  const clearMarks = () => ev(() => __tmw.actions.clearDamageMarks());
  const tableInput = (id, field) => page.locator('#bottom-body tr[data-id="' + id + '"] input[data-field="' + field + '"]');
  const rightPoolRes = (pool, type) => page.locator('#right [data-pool-res="' + pool + ':' + type + '"]');
  const rightPoolBalance = pool => page.locator('#right [data-pool-balance="' + pool + '"]');
  const colorCount = (id, hex, offscreen) => ev(({ id, hex, offscreen }) => {
    const A = __tmw, t = A.findToken(id), c = offscreen ? A._lastCaptureCanvas : A.Render.ctx.canvas;
    const ctx = c.getContext('2d'), target = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    let n = 0;
    if (offscreen) {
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
  }, { id, hex, offscreen: !!offscreen });

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });

  // ---------------------------------------------------------------
  step('版本、字段注册、新棋子默认值与无“全抗”字段');
  const firstId = await addOne({ name: '默认棋子', col: 4, row: 3 });
  await ev(id => __tmw.select('token', id), firstId);
  await ev(() => __tmw.refresh());
  const boot = await ev(() => {
    const A = __tmw, S = A.Schema, a = S.newToken({}), b = S.newToken({});
    a.data.shieldResistances.fire = 9;
    return {
      version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText, schemaVersion: S.VERSION,
      pools: S.POOL_TYPES.map(p => Object.assign({}, p)),
      fresh: Object.assign({}, b.data), independent: b.data.shieldResistances.fire === 0 && b.data.shieldResistances !== a.data.shieldResistances,
      fields: S.FIELDS.filter(f => f.poolId).map(f => ({ id: f.id, label: f.label, short: f.short, int: f.integer, def: f.defaultValue, group: f.group, pool: f.poolId })),
      hasAllRes: S.FIELDS.some(f => /全抗/.test(f.label + f.id)) || Object.keys(b.data).some(k => /allres/i.test(k)),
      effective: S.effectiveResistances(b)
    };
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version) && boot.schemaVersion === 2,
    '应用版本号是三段式版本号，顶栏同步显示；工程数据版本仍为 2');
  check(JSON.stringify(boot.pools) === JSON.stringify([
    { id: 'shield', label: '护盾', field: 'shieldCurrent', resField: 'shieldResistances' },
    { id: 'armor', label: '装甲', field: 'armorCurrent', resField: 'armorResistances' }
  ]), '护盾、装甲是两个独立的池定义，顺序为先护盾后装甲');
  check(boot.fresh.shieldCurrent === 0 && boot.fresh.armorCurrent === 0
    && Object.values(boot.fresh.shieldResistances).length === 9 && Object.values(boot.fresh.armorResistances).length === 9
    && Object.values(boot.fresh.shieldResistances).every(v => v === 0) && Object.values(boot.fresh.armorResistances).every(v => v === 0) && boot.independent,
    '新棋子两个余额默认为 0，各有独立的九项全零附带抗性，不存在共享引用');
  check(boot.fields.map(f => f.id + '/' + f.label + '/' + f.short + '/' + f.int + '/' + f.def).join('|') === 'shieldCurrent/护盾值/盾/true/0|armorCurrent/装甲值/装/true/0'
    && boot.fields.every(f => f.group === 'data'),
    '数据表内置“护盾值 / 装甲值”两列，均为默认为 0 的整数字段，无最大值字段');
  check(!boot.hasAllRes && Object.values(boot.effective).every(v => v === 0), '没有“全抗”字段或输入；没有任何有效池时有效抗性全部为 0');

  const normalized = await ev(id => {
    const A = __tmw, S = A.Schema, raw = JSON.parse(JSON.stringify(A.project()));
    const t = raw.scenes[0].tokens.find(x => x.id === id);
    t.data.shieldCurrent = 7.4;
    t.data.shieldResistances = { fire: -2.6, cold: 3.4, physical: '坏值', magic: null };
    t.data.armorCurrent = -5;
    t.data.armorResistances = { fire: 99 };
    const p = S.normalize(raw), q = p.scenes[0].tokens.find(x => x.id === id);
    const legacy = JSON.parse(JSON.stringify(A.project()));
    const lt = legacy.scenes[0].tokens.find(x => x.id === id);
    S.POOL_TYPES.forEach(x => { delete lt.data[x.field]; delete lt.data[x.resField]; });
    const old = S.normalize(legacy).scenes[0].tokens.find(x => x.id === id);
    return { shield: q.data.shieldCurrent, armor: q.data.armorCurrent, sr: q.data.shieldResistances, ar: q.data.armorResistances,
      oldShield: old.data.shieldCurrent, oldArmor: old.data.armorCurrent, oldSr: old.data.shieldResistances, oldAr: old.data.armorResistances };
  }, firstId);
  check(normalized.shield === 7 && normalized.sr.fire === -3 && normalized.sr.cold === 3 && normalized.sr.physical === 0 && normalized.sr.magic === 0 && Object.keys(normalized.sr).length === 9,
    '归一化：正余额小数四舍五入，附带抗性的正负小数四舍五入，缺失或非法项按 0，九项始终补齐');
  check(normalized.armor === 0 && Object.values(normalized.ar).every(v => v === 0),
    '归一化：负余额按 0，余额为 0 的池不保留任何旧附带抗性数据');
  check(normalized.oldShield === 0 && normalized.oldArmor === 0 && Object.values(normalized.oldSr).every(v => v === 0) && Object.values(normalized.oldAr).every(v => v === 0),
    '缺少新字段的旧棋子归一化后得到两个空池，原有效果等同于“都没有”');

  // ---------------------------------------------------------------
  step('余额与附带抗性的获取、修改、归零清除生命周期');
  await newProject();
  const lifeId = await addOne({ name: '生命周期', hpCurrent: 20, hpMax: 20 });
  const beforeInactive = await historyInfo();
  let r = await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 2), lifeId);
  check(r.ok === false && r.reason === 'inactive' && r.changed === false && JSON.stringify(await historyInfo()) === JSON.stringify(beforeInactive),
    '余额为 0 时不存在可提前配置的休眠抗性：直接写入被拒绝、不新增历史');
  r = await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 10), lifeId);
  let s = await tokenState(lifeId);
  check(r.ok && r.changed && r.acquired && !r.depleted && r.value === 10 && s.shield === 10 && Object.values(s.shieldRes).every(v => v === 0) && (await historyInfo()).label === '修改护盾值',
    '首次把护盾值从 0 提交为 10：获得有效池，附带抗性为空白，记为“修改护盾值”');
  r = await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 2.6), lifeId);
  let r2 = await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'physical', -3), lifeId);
  s = await tokenState(lifeId);
  check(r.ok && r.changed && r.value === 3 && r2.ok && s.shieldRes.fire === 3 && s.shieldRes.physical === -3 && s.effective.fire === 3 && s.effective.physical === -3
    && (await historyInfo()).label === '修改护盾物理抗性',
    '有效池可逐项设置附带抗性：2.6 四舍五入为 3，允许负数 −3，有效抗性按类型得到对应值');
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'cold', -1), lifeId);
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'cold', -1), lifeId);
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'cold', 0), lifeId);
  s = await tokenState(lifeId);
  check(s.shieldRes.cold === 0 && s.shield === 10, '附带抗性允许为 0 或负数；把它改成 0 只取消这一项，不会清空池或整组抗性');
  const histBeforeIncrease = await historyInfo();
  r = await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 17.4), lifeId);
  s = await tokenState(lifeId);
  check(r.ok && r.changed && !r.acquired && !r.depleted && r.value === 17 && s.shield === 17 && s.shieldRes.fire === 3 && s.shieldRes.physical === -3,
    '正余额之间从 10 改到 17.4：四舍五入为 17，保留全部附带抗性，不视为重新获得');
  await ev(id => __tmw.actions.setPoolBalance(id, 'armor', 15), lifeId);
  await ev(id => __tmw.actions.setPoolResistance(id, 'armor', 'fire', 4), lifeId);
  s = await tokenState(lifeId);
  check(s.shield === 17 && s.armor === 15 && s.shieldRes.fire === 3 && s.armorRes.fire === 4 && s.effective.fire === 7,
    '两池并存时各自保有独立抗性，同类有效值直接相加（3＋4＝7）');
  r = await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), lifeId);
  s = await tokenState(lifeId);
  check(r.ok && r.depleted && r.clearedResistances && s.shield === 0 && Object.values(s.shieldRes).every(v => v === 0) && s.armor === 15 && s.armorRes.fire === 4 && s.effective.fire === 4,
    '护盾手动提交为 0：九项附带抗性全部清除（包括负数），装甲及其中抗性完全不受影响');
  r = await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 5), lifeId);
  s = await tokenState(lifeId);
  check(r.acquired && s.shield === 5 && Object.values(s.shieldRes).every(v => v === 0) && s.effective.fire === 4,
    '从 0 重新加到 5 是重新获得：旧护盾抗性不会复活，当前只算装甲的火焰 +4');
  const beforeBad = await historyInfo();
  r = await ev(id => __tmw.actions.setPoolBalance(id, 'armor', -1), lifeId);
  const n1 = await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 3.5), lifeId);
  const badRes = await ev(id => __tmw.actions.setPoolResistance(id, 'armor', 'fire', -1e30), lifeId);
  s = await tokenState(lifeId);
  check(!r.ok && r.reason === 'invalid-balance' && n1.value === 4 && !badRes.ok && s.armor === 15 && s.armorRes.fire === 4,
    '负余额被拒绝且不清除原有抗性；非法超大抗性被拒绝；有限小数余额按整数四舍五入');
  const unknown = await ev(() => __tmw.actions.setPoolBalance('missing', 'shield', 3));
  check(!unknown.ok && unknown.reason === 'not-found', '未知棋子或未知池只返回失败，不抛异常、不写数据');

  // ---------------------------------------------------------------
  step('有效抗性公式：本体＋两个池、有符号相加、双类型先求和再取小');
  await newProject();
  const efId = await addOne({ name: '公式', resPhysical: 1, resFire: 0, resCold: 3, shield: 10, shieldRes: { fire: 2 }, armor: 15, armorRes: { physical: 3 } });
  await ev(id => {
    const A = __tmw, t = A.findToken(id), d = t.data, S = A.Schema;
    d.shieldResistances = Object.assign(S.defaultPoolResistances(), { fire: 2, cold: 4, lightning: -2, acid: 3 });
    d.armorResistances = Object.assign(S.defaultPoolResistances(), { physical: 3, cold: 5, lightning: -1, acid: -5 });
    A.refresh();
  }, efId);
  let eff = (await tokenState(efId)).effective;
  check(eff.physical === 4 && eff.fire === 2 && eff.cold === 12 && eff.lightning === -3 && eff.acid === -2 && eff.poison === 0,
    '九项逐项相加：物理 1＋3＝4，火焰 0＋2＝2，寒冷 3＋4＋5＝12，雷电 −2−1＝−3，酸 3−5＝−2，其余 0');
  await judge(efId, 10, ['physical']);
  let fs = await tokenState(efId);
  check(fs.mark === 6 && fs.shield === 10 && fs.armor === 15 && fs.hp === null,
    '物理 10 对有效抗性 4 得待处理 6；装甲的物理抗性参与整次计算，即使护盾仍会先吸收');
  await clearMarks();   // 下面每一段都要重新写首条：已有首条时新语义改为入队
  await judge(efId, 10, ['acid']);
  fs = await tokenState(efId);
  check(fs.mark === 12, '负正混合按有符号总和：酸有效抗性 3−5＝−2，原伤害 10 增为待处理 12');
  await clearMarks();
  await judge(efId, 10, ['lightning', 'cold']);
  fs = await tokenState(efId);
  check(fs.mark === 13, '双类型先分别求总值：雷电 −3、寒冷 12，取 −3，10 → 待处理 13（不是低估负抗性）');
  await ev(id => { const d = __tmw.findToken(id).data; d.resFire = 5; d.shieldResistances = __tmw.Schema.defaultPoolResistances(); d.shieldResistances.fire = 2; d.armorResistances = __tmw.Schema.defaultPoolResistances(); d.resCold = 0; __tmw.refresh(); }, efId);
  eff = (await tokenState(efId)).effective;
  await clearMarks();
  await judge(efId, 10, ['fire', 'cold']);
  fs = await tokenState(efId);
  check(eff.fire === 7 && eff.cold === 0 && fs.mark === 10,
    '双类型必须先加完再取小：本体火 5＋护盾火 2＝7、寒冷 0，应取 0 得 10；不能先在本体取 0 再加 2 得 8');
  await ev(id => { const d = __tmw.findToken(id).data; d.resFire = -3; d.shieldResistances.fire = 2; d.armorResistances = __tmw.Schema.defaultPoolResistances(); d.resCold = 0; __tmw.refresh(); }, efId);
  await clearMarks();
  await judge(efId, 10, ['fire']);
  fs = await tokenState(efId);
  check(fs.effective.fire === -1 && fs.mark === 11, '本体火焰 −3 与护盾火焰 +2 有符号相加为 −1，仍为弱点：10 → 11');
  await ev(id => { const d = __tmw.findToken(id).data; d.resFire = -1; d.shieldResistances.fire = 2; d.armorResistances = __tmw.Schema.defaultPoolResistances(); __tmw.refresh(); }, efId);
  await clearMarks();
  await judge(efId, 10, ['fire']);
  fs = await tokenState(efId);
  check(fs.effective.fire === 1 && fs.mark === 9, '本体火焰 −1 与护盾火焰 +2 抵消后为 +1，转为减免 1 点：10 → 9');
  await ev(id => { const d = __tmw.findToken(id).data; d.resFire = 0; d.shieldResistances.fire = -4; d.armorResistances.cold = -3; __tmw.refresh(); }, efId);
  await clearMarks();
  await judge(efId, 10, ['fire', 'cold']);
  fs = await tokenState(efId);
  check(fs.effective.fire === -4 && fs.effective.cold === -3 && fs.mark === 14, '两个池的负抗性先在各自类型内汇总：火 −4、冷 −3，取较小者 −4，10 → 14');

  await ev(id => { const d = __tmw.findToken(id).data; d.resCold = 4; d.shieldResistances = __tmw.Schema.defaultPoolResistances(); d.armorResistances = __tmw.Schema.defaultPoolResistances(); __tmw.refresh(); }, efId);
  await clearMarks();
  await judge(efId, 0, ['fire', 'cold']);
  fs = await tokenState(efId);
  check(fs.mark === 0, '伤害值 0 且有效抗性均非负时待处理为 0（ZERO），判定不会扣池');
  await ev(id => { __tmw.findToken(id).data.resFire = -2; __tmw.findToken(id).data.shieldResistances.fire = -3; __tmw.refresh(); }, efId);
  await clearMarks();
  await judge(efId, 0, ['fire', 'cold']);
  fs = await tokenState(efId);
  check(fs.effective.fire === -5 && fs.effective.cold === 4 && fs.mark === 5, '即使原伤害为 0，负抗性仍按公式使待处理值增至 5；说明 ZERO 只看最终待处理值');
  await ev(id => { const d = __tmw.findToken(id).data; d.resFire = 0; d.resCold = 0; d.shieldResistances = Object.assign(__tmw.Schema.defaultPoolResistances(), { fire: 99 }); d.shieldCurrent = 0; __tmw.refresh(); }, efId);
  eff = (await tokenState(efId)).effective;
  check(eff.fire === 0, '防御性计算：余额为 0 时即使运行时残留了非零抗性对象，也不会计入有效抗性');

  // ---------------------------------------------------------------
  step('判定冻结与伤害队列：首条只写 damageMark；再次判定改为入队，队列项到处理时才读抗性');
  await newProject();
  const frzId = await addOne({ name: '冻结', hpCurrent: 10, hpMax: 20, shield: 10, shieldRes: { fire: 2 }, armor: 6, armorRes: { fire: 3, cold: 5 } });
  const histBeforeJudge = await historyInfo();
  const frozenDataBefore = await tokenState(frzId);
  let jr = await judge(frzId, 9, ['fire']);
  s = await tokenState(frzId);
  check(jr.ok && jr.total === 1 && jr.damaged === 1 && jr.totalDamage === 4 && s.mark === 4 && s.shield === 10 && s.armor === 6 && s.hp === 10
    && Object.values(s.shieldRes).some(v => v !== 0) && Object.values(s.armorRes).some(v => v !== 0)
    && (await historyInfo()).undo === histBeforeJudge.undo + 1 && (await historyInfo()).label === '伤害判定',
    '火焰 9 对本体 0＋护盾 2＋装甲 3＝5 得冻结待处理 4；判定只记一条历史并只写标记，池、抗性、HP 都未改变');
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', -10), frzId);
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 25), frzId);
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), frzId);
  await ev(id => __tmw.actions.setTokenField(id, 'resFire', 100), frzId);
  s = await tokenState(frzId);
  check(s.mark === 4 && s.shield === 0 && s.armor === 6 && s.effective.fire === 103,
    '判定后把护盾抗性改为 −10、余额加到 25 再归零、本体火焰改为 100：已挂起的 4 完全不变；当前实际有效火焰为本体 100＋装甲 3＝103');
  const proc = await ev(() => __tmw.actions.processDamage());
  s = await tokenState(frzId);
  check(s.mark === null && s.hp === 10 && s.armor === 2 && s.armorRes.fire === 3 && s.armorRes.cold === 5
    && proc.totalDamage === 4 && proc.hpDamage === 0 && proc.armorAbsorbed === 4 && proc.shieldAbsorbed === 0 && proc.depletedPools.length === 0,
    '处理时只扣冻结的 4：护盾已为 0，装甲 6→2；只按余额承受，不重新用当前抗性计算，也不清除未归零装甲的抗性');

  const oldId = await addOne({ name: '本体抗性变化', shield: 5, shieldRes: { fire: 2 }, armor: 0 });
  await judge(oldId, 9, ['fire']);
  await ev(id => __tmw.actions.setTokenField(id, 'resFire', 50), oldId);
  s = await tokenState(oldId);
  check(s.mark === 7 && s.effective.fire === 52,
    '本体抗性本来就有的快照规则保持：判定后从 0 改到 50，旧标记仍是 7，有效抗性当前显示 52');

  // 已有首条（含净值为 0 的 ZERO）再次判定：不再覆盖也不累加，只把“原始伤害值＋类型＋本次忽视抗性”追加到队尾；
  // 队列项的抗性留到“处理伤害”时逐条重算，前一条结算后的余额与被清空的池附带抗性立即对下一条生效。
  await clearMarks();   // “处理伤害”作用于当前场景全部待处理棋子：先清掉上一段留下的标记，下面每步只结算当前这枚
  const qId = await addOne({ name: '队列', hpCurrent: 10, hpMax: 20, shield: 5, shieldRes: { fire: 3 } });
  await judge(qId, 10, ['fire']);
  const qr = await judge(qId, 4, ['fire']);
  s = await tokenState(qId);
  check(qr.ok && qr.total === 1 && qr.marked === 1 && qr.head === 0 && qr.queued === 1 && qr.queuedDamage === 4 && qr.totalDamage === 0
    && s.mark === 7 && s.queue.length === 1 && s.queue[0].value === 4 && s.queue[0].types.join() === 'fire' && s.queue[0].ignore === 0 && s.shield === 5,
    '已有首条时再次判定不覆盖也不累加：4 点火焰按原始值入队，首条仍是 7，入队时不算抗性、不预扣余额');
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 1), qId);   // 入队之后才改抗性
  const qpr = await ev(() => __tmw.actions.processDamage());
  s = await tokenState(qId);
  check(qpr.queued === 1 && qpr.totalDamage === 11 && qpr.shieldAbsorbed === 5 && qpr.hpDamage === 6 && qpr.depletedPools.length === 1 && qpr.depletedPools[0].pool === 'shield'
    && s.mark === null && s.queue.length === 0 && s.shield === 0 && s.hp === 4 && Object.values(s.shieldRes).every(v => v === 0),
    '处理时先扣冻结的首条 7（护盾 5→0 耗尽并清除附带抗性、余 2 扣 HP），队列项再按此刻的抗性重算：护盾抗性已清空，4 点全额结算');

  const q2Id = await addOne({ name: '队列抗性', hpCurrent: 10, hpMax: 20, shield: 20, shieldRes: { fire: 3 } });
  await judge(q2Id, 10, ['fire']);
  await judge(q2Id, 5, ['fire']);
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 1), q2Id);   // 入队时火 +3，结算时只剩 +1
  const q2 = await ev(() => __tmw.actions.processDamage());
  s = await tokenState(q2Id);
  check(q2.queued === 1 && q2.totalDamage === 11 && q2.shieldAbsorbed === 11 && q2.hpDamage === 0 && s.shield === 9 && s.hp === 10 && s.shieldRes.fire === 1
    && q2.details.length === 1 && q2.details[0].rows.length === 2 && q2.details[0].rows[0].kind === 'head' && q2.details[0].rows[0].net === 7
    && q2.details[0].rows[1].kind === 'queue' && q2.details[0].rows[1].index === 1 && q2.details[0].rows[1].resist === 1 && q2.details[0].rows[1].net === 4,
    '队列项的净值按“处理那一刻”的抗性计算：入队后把护盾火改为 +1，5 点只减 1 得 4；明细逐条给出首条与队列项的抗性、净值与扣层');

  const zeroQId = await addOne({ name: 'ZERO入队', hpCurrent: 10, hpMax: 20, shield: 5, shieldRes: { fire: 10 } });
  await judge(zeroQId, 5, ['fire']);
  const zq = await judge(zeroQId, 5, ['fire']);
  s = await tokenState(zeroQId);
  check(zq.queued === 1 && zq.head === 0 && s.mark === 0 && s.queue.length === 1 && s.shield === 5,
    '净值为 0 的 ZERO 首条同样算“已有首条”：再次判定改为入队，不覆盖成别的值');
  const zc = await clearMarks();
  s = await tokenState(zeroQId);
  check(zc.ok && zc.cleared === 1 && zc.clearedQueue === 1 && s.mark === null && s.queue.length === 0 && s.hp === 10 && s.shield === 5 && s.shieldRes.fire === 10,
    '清除伤害标记清空当前场景全部棋子的首条与队列（clearedQueue 计数），不扣生命值、护盾，也不触发归零清除');

  // ---------------------------------------------------------------
  step('处理伤害：依次护盾→装甲→生命值，只有本次新归零的池清除抗性');
  await newProject();
  const orderId = await addOne({ name: '顺序', hpCurrent: 10, hpMax: 20, shield: 10, shieldRes: { fire: 2 }, armor: 15, armorRes: { fire: 3 } });
  await judge(orderId, 18, ['fire']);
  s = await tokenState(orderId);
  check(s.mark === 13 && s.shield === 10 && s.armor === 15 && s.hp === 10,
    '两池火焰加成合计 5：18 点火焰冻结为 13，挂起时两个池余额和生命值均不变');
  let hBefore = await historyInfo();
  let pr = await ev(() => __tmw.actions.processDamage());
  s = await tokenState(orderId);
  check(s.shield === 0 && s.armor === 12 && s.hp === 10 && Object.values(s.shieldRes).every(v => v === 0) && s.armorRes.fire === 3 && s.armorRes.cold === 0
    && pr.shieldAbsorbed === 10 && pr.armorAbsorbed === 3 && pr.hpDamage === 0 && pr.totalDamage === 13 && pr.depletedPools.length === 1 && pr.depletedPools[0].pool === 'shield',
    '13 点全部由两层吸收：护盾 10→0、装甲 15→12、HP 10 不变；只有归零的护盾清除火焰抗性，残血装甲抗性完整');
  check((await historyInfo()).undo === hBefore.undo + 1 && (await historyInfo()).label === '处理伤害' && s.mark === null,
    '整批处理伤害只记一条历史并清除标记');
  await judge(orderId, 18, ['fire']);
  s = await tokenState(orderId);
  check(s.mark === 15 && s.effective.fire === 3,
    '下一次判定只算仍有效的装甲火焰 +3：18 → 15；已耗尽护盾的 +2 不再生效');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(orderId);
  check(s.armor === 0 && s.hp === 7 && s.armorRes.fire === 0 && s.armorRes.cold === 0 && s.mark === null,
    '本次 15 点：装甲 12→0，剩余 3 点HP 10→7；装甲归零后全部抗性清除');
  await judge(orderId, 18, ['fire']);
  s = await tokenState(orderId);
  check(s.mark === 18 && s.effective.fire === 0, '两池都耗尽后无附带抗性：18 点火焰冻结为 18');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(orderId);
  check(s.hp === -11, '无池可挡时 18 点全部从生命值扣除，允许到负生命值并沿用死亡规则');

  const bothId = await addOne({ name: '同时耗尽', hpCurrent: 10, hpMax: 20, shield: 3, shieldRes: { fire: 2, cold: 7 }, armor: 5, armorRes: { fire: 1, cold: -2 } });
  await judge(bothId, 20, ['fire']);
  s = await tokenState(bothId);
  check(s.mark === 17, '同次火焰 20：两池抗性合计 3，冻结 17；即使两层都将耗尽也先完整计入');
  pr = await ev(() => __tmw.actions.processDamage());
  s = await tokenState(bothId);
  check(s.shield === 0 && s.armor === 0 && s.hp === 1 && s.mark === null && Object.values(s.shieldRes).every(v => v === 0) && Object.values(s.armorRes).every(v => v === 0)
    && pr.shieldAbsorbed === 3 && pr.armorAbsorbed === 5 && pr.hpDamage === 9 && pr.depletedPools.length === 2,
    '17 点：护盾 3→0，余 14；装甲 5→0，余 9；HP 10→1；两池一起清除全部抗性，整批仍一条历史');
  await judge(bothId, 20, ['cold']);
  s = await tokenState(bothId);
  check(s.mark === 20 && s.hp === 1, '下一次寒冷不再获得已清除的护盾 +7 或装甲 −2；20 点全额待处理');

  // 全吸收不等于 ZERO；ZERO 处理不碰池、不触发清除。
  await newProject();
  const zeroId = await addOne({ name: '全吸收', hpCurrent: 7, hpMax: 10, shield: 10, shieldRes: { fire: 2 }, armor: 4, armorRes: { physical: 3 } });
  await judge(zeroId, 9, ['fire']);
  s = await tokenState(zeroId);
  check(s.mark === 7, '火焰 9 被抗性减为 7：正数标记表示待处理伤害，不因将全部由护盾承受而显示 ZERO');
  await page.mouse.move(20, 20);
  await frames();
  let logs = await ev(() => { window.__poolTexts.length = 0; __tmw.Render.draw(); return window.__poolTexts.filter(x => x.canvas === 'map-canvas'); });
  check(logs.some(x => x.text === '-7') && logs.some(x => x.text === '10') && logs.some(x => x.text === '4'),
    '画布同时显示待处理 −7 与处理前实际余额 10 / 4；挂起阶段没有提前减少余额');
  await page.click('#tool-buttons .tool-btn[data-tool="damage"]');
  await frames();
  await clearToasts();
  await page.locator('#btn-apply-damage').click();
  await frames();
  s = await tokenState(zeroId);
  check(s.shield === 3 && s.armor === 4 && s.hp === 7 && s.shieldRes.fire === 2 && s.mark === null
    && (await toastText()).includes('护盾吸收 7 点') && (await toastText()).includes('生命值未扣除'),
    '处理 7：护盾 10→3，HP 仍 7，未耗尽所以火焰 +2 保留；提示明确“护盾吸收 7 点，生命值未扣除”');

  const immuneId = await addOne({ name: '抗性免伤', hpCurrent: 7, hpMax: 10, shield: 5, shieldRes: { fire: 10 }, armor: 4, armorRes: { fire: -3 } });
  await judge(immuneId, 5, ['fire']);
  s = await tokenState(immuneId);
  check(s.mark === 0, '护盾火 +10 与装甲火 −3 相加为 7，对 5 点火焰仍足以免伤，冻结 0（ZERO）');
  pr = await ev(id => { const r = __tmw.actions.processDamage(); const t = __tmw.findToken(id); return { r: r, shield: t.data.shieldCurrent, armor: t.data.armorCurrent, sr: t.data.shieldResistances.fire, ar: t.data.armorResistances.fire, mark: t.data.damageMark }; }, immuneId);
  check(pr.r.hpDamage === 0 && pr.r.shieldAbsorbed === 0 && pr.r.armorAbsorbed === 0 && pr.shield === 5 && pr.armor === 4 && pr.sr === 10 && pr.ar === -3 && pr.mark === null,
    '处理 ZERO 仅清标记：HP、两个池余额及正负抗性全部原样保留，不把免伤当作耗尽');
  await judge(immuneId, 10, ['fire']);
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(immuneId);
  check(s.shield === 2 && s.armor === 4 && s.hp === 7 && s.shieldRes.fire === 10 && s.armorRes.fire === -3,
    '只有真正从余额扣除才会减少池：火焰有效 7，10 点得 3，护盾 5→2，两层抗性均保留');

  // ---------------------------------------------------------------
  step('负数池、纯缓冲池、空 HP、全类型吸收、入队与清除');
  await newProject();
  const curseId = await addOne({ name: '负面护盾', hpCurrent: 10, hpMax: 20, shield: 5, shieldRes: { fire: -3 }, armor: 0 });
  await judge(curseId, 5, ['fire']);
  s = await tokenState(curseId);
  check(s.effective.fire === -3 && s.mark === 8, '带火焰 −3 的护盾把 5 点火焰增为待处理 8');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(curseId);
  check(s.shield === 0 && s.hp === 7 && Object.values(s.shieldRes).every(v => v === 0) && s.armor === 0,
    '8 点先扣光 5 点护盾、余 3 扣HP 10→7；护盾的负面抗性随归零清除');
  await judge(curseId, 5, ['fire']);
  s = await tokenState(curseId);
  check(s.mark === 5 && s.effective.fire === 0, '护盾已清除，负面抗性不再增伤：下一次 5 点火焰恢复为 5');

  const pureId = await addOne({ name: '纯缓冲', hpCurrent: 6, hpMax: 10, shield: 4, shieldRes: { fire: 7 }, armor: 6 });
  await judge(pureId, 5, ['cold']);
  s = await tokenState(pureId);
  check(s.mark === 5 && s.effective.cold === 0, '火抗不能挡寒冷：纯缓冲装甲无抗性，5 点寒冷仍为 5；任何池都吸收所有类型');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(pureId);
  check(s.armor === 5 && s.hp === 6 && s.shield === 0 && Object.values(s.shieldRes).every(v => v === 0),
    '5 点寒冷先由护盾吸收 4，装甲 6→5；火焰 +7 不减少寒冷伤害，但护盾照样被寒冷耗尽，其火焰抗性随后清除');
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), pureId);
  const emptyHpId = await addOne({ name: '空HP', hpCurrent: null, hpMax: null, shield: 2, armor: 1 });
  await judge(emptyHpId, 6, ['physical']);
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(emptyHpId);
  check(s.shield === 0 && s.armor === 0 && s.hp === -3, '生命值为空时只有余数从 0 起扣：2＋1 吸收后 HP 为 −3，不是先把全部伤害都扣到HP');

  await ev(id => { const A = __tmw; A.actions.updateToken(id, 'data', { shieldCurrent: 10, armorCurrent: 0, shieldResistances: Object.assign(A.Schema.defaultPoolResistances(), { fire: 2, ice: 5, cold: 3 }) }, '测试准备'); }, pureId);
  await judge(pureId, 9, ['fire']);
  s = await tokenState(pureId);
  check(s.mark === 7 && s.queue.length === 0, '准备连续判定：满护盾 10、火 +2，9 点火焰待处理 7（首条）');
  const queued = await judge(pureId, 3, ['fire']);
  s = await tokenState(pureId);
  check(queued.head === 0 && queued.queued === 1 && queued.queuedDamage === 3 && s.mark === 7 && s.queue.length === 1 && s.queue[0].value === 3 && s.shield === 10,
    '第二次判定不再覆盖：3 点火焰按原始值入队，首条仍是 7，不累加、不预扣余额');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(pureId);
  check(s.mark === null && s.queue.length === 0 && s.shield === 2 && s.hp === 6 && s.shieldRes.fire === 2,
    '处理时先扣首条 7（护盾 10→3），再结算队列里的 3：此刻护盾火 +2 仍有效，3−2＝1，护盾 3→2；两条都结算，首条不重复扣');
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 9), pureId);   // 恢复余额，让下面“清除 / 隐藏棋子”两段沿用原来的数值
  await judge(pureId, 4, ['fire']);
  const clearHist = await historyInfo();
  const cleared = await ev(() => __tmw.actions.clearDamageMarks());
  s = await tokenState(pureId);
  check(cleared.cleared === 1 && cleared.clearedQueue === 0 && s.mark === null && s.shield === 9 && s.shieldRes.fire === 2 && s.hp === 6 && (await historyInfo()).label === '清除伤害标记' && (await historyInfo()).undo === clearHist.undo + 1,
    '清除伤害标记只丢弃待处理结果，不扣护盾 / 装甲 / HP，不触发归零清除');

  await judge(pureId, 15, ['fire']);
  await ev(() => __tmw.actions.clearDamageMarks());
  await ev(id => __tmw.actions.updateToken(id, 'base', { visible: false }, '隐藏准备'), pureId);
  await judge(pureId, 2, ['physical']);
  // 隐藏棋子不参与新判定；改用可见时留下的残留标记验证隐藏 / 死亡处理仍照常消耗池。
  await ev(id => __tmw.actions.updateToken(id, 'base', { visible: true }, '恢复准备'), pureId);
  await judge(pureId, 2, ['physical']);
  await ev(id => __tmw.actions.updateToken(id, 'base', { visible: false }, '再次隐藏'), pureId);
  s = await tokenState(pureId);
  check(s.mark === 2 && s.shield === 9, '隐藏前留下 2 点物理待处理，隐藏本身不扣池');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(pureId);
  check(s.mark === null && s.shield === 7 && s.hp === 6 && s.shieldRes.fire === 2,
    '处理伤害包括隐藏棋子上的残留：护盾 9→7 并清除标记，抗性仅在未归零时保留');

  // ---------------------------------------------------------------
  step('撤销 / 重做：余额、清除的抗性与标记作为完整快照');
  await newProject();
  const undoId = await addOne({ name: '撤销', hpCurrent: 10, hpMax: 20 });
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 5), undoId);
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 2), undoId);
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'cold', -4), undoId);
  await judge(undoId, 9, ['fire']);
  s = await tokenState(undoId);
  check(s.mark === 7 && s.shield === 5 && s.shieldRes.fire === 2 && s.shieldRes.cold === -4, '准备：护盾 5（火 +2、冰 −4），挂起火焰 9→7');
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(undoId);
  check(s.shield === 0 && s.hp === 8 && Object.values(s.shieldRes).every(v => v === 0) && s.mark === null,
    '处理 7：护盾 5→0，余 2 扣 HP 10→8，护盾全部附带抗性清除');
  await page.locator('#btn-undo').click();
  await frames();
  s = await tokenState(undoId);
  check(s.shield === 5 && s.hp === 10 && s.shieldRes.fire === 2 && s.shieldRes.cold === -4 && s.mark === 7,
    '一次撤销恢复处理前的全部内容：护盾余额 5、火焰 +2、寒冷 −4、HP 10、待处理 7 同时回来');
  await page.locator('#btn-redo').click();
  await frames();
  s = await tokenState(undoId);
  check(s.shield === 0 && s.hp === 8 && Object.values(s.shieldRes).every(v => v === 0) && s.mark === null,
    '一次重做再次得到护盾耗尽清空抗性、HP 8、无标记的结算结果');
  await page.locator('#btn-undo').click();
  await frames();

  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), undoId);
  s = await tokenState(undoId);
  check(s.shield === 0 && Object.values(s.shieldRes).every(v => v === 0) && s.mark === 7, '手动提交 0 同样清除抗性，已挂起的 7 不变');
  await page.locator('#btn-undo').click();
  await frames();
  s = await tokenState(undoId);
  check(s.shield === 5 && s.shieldRes.fire === 2 && s.shieldRes.cold === -4 && s.mark === 7,
    '撤销手动归零同时恢复余额与整组正负抗性，不留下“有护盾但无原有抗性”的半恢复状态');
  await page.locator('#btn-redo').click();
  await frames();
  check((await tokenState(undoId)).shieldRes.fire === 0 && (await tokenState(undoId)).shield === 0, '重做手动归零再次清除余额与抗性');
  await page.locator('#btn-undo').click();
  await frames();

  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', 99), undoId);
  await page.locator('#btn-undo').click();
  await frames();
  s = await tokenState(undoId);
  check(s.shield === 5 && s.shieldRes.fire === 2 && s.mark === 7, '撤销单独修改附带抗性只回退那一项，不扰动余额、其他抗性与旧标记');

  await newProject();
  const bothUndoId = await addOne({ name: '双池撤销', hpCurrent: 3, hpMax: 10, shield: 4, shieldRes: { fire: 2, poison: -1 }, armor: 3, armorRes: { fire: 5, cold: 6 } });
  await judge(bothUndoId, 12, ['fire']);
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(bothUndoId);
  check(s.shield === 0 && s.armor === 2 && s.hp === 3 && Object.values(s.shieldRes).every(v => v === 0) && s.armorRes.fire === 5 && s.armorRes.cold === 6,
    '双池撤销准备：有效火抗 7，12→5；护盾 4→0 清除其抗性，余 1 只扣装甲 3→2，HP 仍 3，装甲的火焰 +5、寒冷 +6 保留');
  // 上一步装甲未归零；补一次只耗尽装甲的伤害，形成两池均被清除的结算。
  await judge(bothUndoId, 4, ['physical']);
  await ev(() => __tmw.actions.processDamage());
  s = await tokenState(bothUndoId);
  check(s.shield === 0 && s.armor === 0 && s.hp === 1 && Object.values(s.armorRes).every(v => v === 0),
    '再受 4 点物理：装甲 2→0，余 2 扣 HP 3→1，装甲抗性清除；此时两池均无抗性');
  await page.locator('#btn-undo').click();
  await frames();
  s = await tokenState(bothUndoId);
  check(s.armor === 2 && s.armorRes.fire === 5 && s.armorRes.cold === 6 && s.hp === 3 && s.mark === 4,
    '撤销装甲耗尽：装甲余额 2 与火焰 +5、寒冷 +6 同时恢复，HP 3 和待处理 4 一起回到原值');
  await page.locator('#btn-redo').click();
  await frames();
  s = await tokenState(bothUndoId);
  check(s.armor === 0 && s.armorRes.fire === 0 && s.armorRes.cold === 0 && s.hp === 1, '重做后装甲再次归零并清空全部抗性，HP 再扣至 1');

  // ---------------------------------------------------------------
  step('数据表余额编辑：只在提交时保存，临时清空不会清除抗性');
  await newProject();
  const uiId = await addOne({ name: '界面棋子', hpCurrent: 12, hpMax: 20 });
  await ev(id => __tmw.select('token', id), uiId);
  await ev(() => __tmw.refresh());
  await frames();
  const initialUI = await ev(() => ({
    heads: Array.from(document.querySelectorAll('#bottom-body thead th')).map(x => x.textContent),
    shield: document.querySelector('#bottom-body input[data-field="shieldCurrent"]').value,
    armor: document.querySelector('#bottom-body input[data-field="armorCurrent"]').value,
    shieldMin: document.querySelector('#bottom-body input[data-field="shieldCurrent"]').getAttribute('min'),
    shieldStep: document.querySelector('#bottom-body input[data-field="shieldCurrent"]').getAttribute('step'),
    poolRes: document.querySelectorAll('#right [data-pool-res]').length,
    balance: Array.from(document.querySelectorAll('#right [data-pool-balance]')).map(x => x.value),
    rightText: document.getElementById('right').innerText,
    allResLabels: Array.from(document.querySelectorAll('#right label, #right th')).map(x => x.textContent).filter(t => /全抗/.test(t)).length
  }));
  check(initialUI.heads.join('|') === '#|名称|先攻|HP|MHP|盾|装|回避|状态/备注|排序|操作' && initialUI.shield === '0' && initialUI.armor === '0' && initialUI.shieldMin === '0' && initialUI.shieldStep === '1',
    '默认数据表在 MHP 后显示“盾”“装”余额列，初值为 0，只接受非负整数步进，没有最大值或“/”分母');
  check(initialUI.poolRes === 0 && initialUI.balance.join('/') === '0/0' && initialUI.rightText.includes('护盾未获得或已耗尽，附带抗性为空') && initialUI.rightText.includes('装甲未获得或已耗尽，附带抗性为空') && initialUI.allResLabels === 0,
    '右侧有护盾值、装甲值入口；空池不显示旧的抗性输入，只说明重新设置；没有“全抗”标签或控件');

  await tableInput(uiId, 'shieldCurrent').click();
  await tableInput(uiId, 'shieldCurrent').fill('10');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 0, '在表格输入 10 但尚未提交时不会提前生效');
  const beforeCommit = await historyInfo();
  await tableInput(uiId, 'shieldCurrent').press('Enter');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 10 && s.shieldRes.fire === 0 && (await historyInfo()).undo === beforeCommit.undo + 1 && (await historyInfo()).label === '修改护盾值'
    && (await rightPoolRes('shield', 'fire').count()) === 1 && (await rightPoolRes('shield', 'fire').inputValue()) === '0'
    && (await rightPoolRes('armor', 'fire').count()) === 0 && (await toastText()).includes('已获得 10 点护盾') && (await toastText()).includes('右侧面板'),
    '提交 10 后护盾生效，右侧立即出现九项空白抗性输入并提示手动设置；装甲仍为空池，提示不误用“全抗”概念');

  await rightPoolRes('shield', 'fire').fill('2');
  await rightPoolRes('shield', 'fire').press('Tab');
  await frames();
  await rightPoolRes('shield', 'physical').fill('-3');
  await rightPoolRes('shield', 'physical').press('Tab');
  await frames();
  s = await tokenState(uiId);
  check(s.shieldRes.fire === 2 && s.shieldRes.physical === -3 && (await tableInput(uiId, 'shieldCurrent').inputValue()) === '10'
    && (await historyInfo()).label === '修改护盾物理抗性' && (await ev(() => document.querySelectorAll('#right [data-pool-res]').length)) === 9,
    '右侧逐项设置护盾火焰 +2、物理 −3：负数可保存，表格余额同步不变，九项输入仍只属于护盾');
  check((await ev(() => Array.from(document.querySelectorAll('#right .pool-shield .pool-res-field > span')).map(x => x.textContent).join('、'))) === '物理抗性、法术抗性、火焰抗性、寒冷抗性、雷电抗性、光耀抗性、暗蚀抗性、酸抗性、毒抗性',
    '九项标签与本体抗性一致，逐项手填，没有额外的全抗字段');
  await rightPoolRes('shield', 'magic').fill('2.6');
  await rightPoolRes('shield', 'magic').press('Tab');
  await frames();
  await rightPoolRes('shield', 'radiant').fill('');
  await rightPoolRes('shield', 'radiant').press('Tab');
  await frames();
  s = await tokenState(uiId);
  check(s.shieldRes.magic === 3 && s.shieldRes.radiant === 0 && s.shield === 10,
    '右侧抗性的小数按整数四舍五入为 3，清空单项按 0，不影响余额和其他项');

  // 真实键盘编辑出中间空值，再输入新值；不得因 input 事件而清除池或抗性。
  const inp = tableInput(uiId, 'shieldCurrent');
  await inp.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 10 && s.shieldRes.fire === 2 && s.shieldRes.physical === -3 && (await inp.inputValue()) === '',
    '表格把余额删空但还没提交：模型仍是护盾 10，火焰 +2、物理 −3 全部完整，输入框暂时为空');
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 20 && s.shieldRes.fire === 2 && s.shieldRes.physical === -3 && s.shieldRes.magic === 3,
    '继续输入 20 并提交：只把正余额 10 改成 20，三项附带抗性一项不少（中间空值没有触发清除）');
  check((await rightPoolRes('shield', 'fire').inputValue()) === '2', '余额修改后右侧抗性输入原地刷新仍显示火焰 2');

  await tableInput(uiId, 'shieldCurrent').fill('-5');
  await tableInput(uiId, 'shieldCurrent').press('Enter');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 20 && s.shieldRes.fire === 2 && s.shieldRes.physical === -3 && (await tableInput(uiId, 'shieldCurrent').inputValue()) === '20'
    && (await toastText()).includes('非负整数'),
    '提交负数被拒绝：护盾仍 20、抗性保持，输入框回显 20 并提示必须是非负整数');

  await page.waitForTimeout(1600);   // 同一字段 1.5 秒内的连续编辑会合并为一步；这里让“改为 20”和“归零”成为独立历史
  await clearToasts();
  await tableInput(uiId, 'shieldCurrent').fill('0');
  await tableInput(uiId, 'shieldCurrent').press('Enter');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 0 && Object.values(s.shieldRes).every(v => v === 0) && (await rightPoolRes('shield', 'fire').count()) === 0
    && (await toastText()).includes('护盾已耗尽') && (await toastText()).includes('全部附带抗性已清除') && (await historyInfo()).label === '修改护盾值',
    '真正提交 0：护盾耗尽，右侧九项旧抗性全部消失并提示已清除，可撤销');
  await page.locator('#btn-undo').click();
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 20 && s.shieldRes.fire === 2 && s.shieldRes.physical === -3 && s.shieldRes.magic === 3 && (await rightPoolRes('shield', 'fire').inputValue()) === '2',
    '撤销表格归零后，余额 20 和全部附带抗性及右侧输入一起恢复');

  // 装甲同样在表格提交，两池并存时右侧共有 18 个可编辑抗性输入。
  await tableInput(uiId, 'armorCurrent').fill('15');
  await tableInput(uiId, 'armorCurrent').press('Enter');
  await frames();
  await rightPoolRes('armor', 'fire').fill('5');
  await rightPoolRes('armor', 'fire').press('Tab');
  await frames();
  s = await tokenState(uiId);
  check(s.armor === 15 && s.shield === 20 && s.armorRes.fire === 5 && s.shieldRes.fire === 2 && s.effective.fire === 7
    && (await ev(() => document.querySelectorAll('#right [data-pool-res]').length)) === 18,
    '装甲也在数据表提交 15；右侧装甲火焰 +5，与护盾火焰 +2、本体 0 合计有效火焰 7，两池共 18 个输入');
  await rightPoolBalance('shield').fill('0');
  await rightPoolBalance('shield').press('Tab');
  await frames();
  s = await tokenState(uiId);
  check(s.shield === 0 && Object.values(s.shieldRes).every(v => v === 0) && s.armor === 15 && s.armorRes.fire === 5 && (await tableInput(uiId, 'armorCurrent').inputValue()) === '15',
    '从右侧余额输入提交护盾 0 也走同一规则：护盾及抗性清除，装甲余额与火焰 +5 不动，表格同步');

  // ---------------------------------------------------------------
  step('角色卡与两个池：卡上没写池时保持原样，写了池就按卡文写入余额与附带抗性');
  await newProject();
  const cardId = await addOne({ name: '卡牌', hpCurrent: 3, hpMax: 3, shield: 7, shieldRes: { fire: 2, cold: -1 }, armor: 5, armorRes: { physical: -2, poison: 4 } });
  const beforeCard = await tokenState(cardId);
  const cardText = '盾甲测试角色\n最大生命值：30\n护甲：4\n火焰抗性：1\n全抗：1\n护盾点数：99\n装甲点数：15';
  const bound = await ev(({ id, text }) => { const A = __tmw, r = A.actions.bindCard(id, text); const t = A.findToken(id); return { r: !!r, cid: t.cardId, info: A.Schema.cardInfo(text) }; }, { id: cardId, text: cardText });
  s = await tokenState(cardId);
  check(bound.r && bound.cid && s.shield === 7 && s.armor === 5 && JSON.stringify(s.shieldRes) === JSON.stringify(beforeCard.shieldRes) && JSON.stringify(s.armorRes) === JSON.stringify(beforeCard.armorRes)
    && s.hp === 30 && bound.info.shield === null && bound.info.armor === null,
    '卡上只有“护盾点数 / 装甲点数”这类不是池标签的写法时，绑定只提供本体数值与抗性（HP→30、护甲计物理）；两池余额、正负附带抗性原封不动');
  const reset = await ev(id => __tmw.actions.resetTokenByCard(id), cardId);
  s = await tokenState(cardId);
  check(reset && s.shield === 7 && s.armor === 5 && JSON.stringify(s.shieldRes) === JSON.stringify(beforeCard.shieldRes) && JSON.stringify(s.armorRes) === JSON.stringify(beforeCard.armorRes),
    '按角色卡重设：卡上没写池，仍不补满、不清空、不重写两个池及附带抗性');
  const cardEdit = await ev(({ id, oldText, newText }) => {
    const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t), r = A.actions.updateCard(c.id, newText);
    return { ok: !!r, cid: c.id, oldText: oldText };
  }, { id: cardId, oldText: cardText, newText: '改过的角色\n最大生命值：11\n火焰抗性：9\n全抗：2' });
  s = await tokenState(cardId);
  check(cardEdit.ok && s.hp === 11 && s.effective.fire === s.shieldRes.fire + s.armorRes.fire + 11 && s.shield === 7 && s.armor === 5
    && JSON.stringify(s.shieldRes) === JSON.stringify(beforeCard.shieldRes) && JSON.stringify(s.armorRes) === JSON.stringify(beforeCard.armorRes),
    '编辑共享卡同步本体抗性和 HP、卡上仍没写池时，两池及附带抗性完全不变；有效火焰只是本体新值 11 加上原有池加成');
  const unbound = await ev(id => { const A = __tmw; A.actions.unbindCard(id); A.actions.bindCard(id, '重新绑定\n火焰抗性：0'); const t = A.findToken(id); return { s: t.data.shieldCurrent, a: t.data.armorCurrent, sr: t.data.shieldResistances, ar: t.data.armorResistances }; }, cardId);
  check(unbound.s === 7 && unbound.a === 5 && JSON.stringify(unbound.sr) === JSON.stringify(beforeCard.shieldRes) && JSON.stringify(unbound.ar) === JSON.stringify(beforeCard.armorRes),
    '解绑、换绑另一张没写池的卡同样不触碰两个池');

  // 卡上写了护盾 / 装甲：余额和附带抗性都按卡文写入，“装甲耗尽后…”之前的差额是装甲池的附带抗性
  const poolCard = '池甲测试角色\nHP 60 装甲30\n护甲：8（装甲耗尽后下降到5）\n护盾 20（护盾存在时全抗2）';
  const poolBound = await ev(({ id, text }) => {
    const A = __tmw, r = A.actions.bindCard(id, text), t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t);
    return { ok: !!r, info: A.Schema.cardInfo(text), shield: t.data.shieldCurrent, armor: t.data.armorCurrent, sr: t.data.shieldResistances, ar: t.data.armorResistances,
      phys: t.data.resPhysical, eff: A.Schema.effectiveResistances(t), card: { armor: c.armor, shield: c.shield, ar: c.armorResistances.physical, sr: c.shieldResistances.fire } };
  }, { id: cardId, text: poolCard });
  check(poolBound.ok && poolBound.info.armor === 30 && poolBound.info.shield === 20 && poolBound.armor === 30 && poolBound.shield === 20
    && poolBound.phys === 5 && poolBound.ar.physical === 3 && poolBound.ar.poison === 0 && poolBound.sr.fire === 2 && poolBound.sr.cold === 2 && poolBound.sr.poison === 2
    && poolBound.eff.physical === 10 && poolBound.eff.fire === 2 && poolBound.card.armor === 30 && poolBound.card.shield === 20 && poolBound.card.ar === 3 && poolBound.card.sr === 2,
    '换绑写了“HP 60 装甲30 / 护盾 20”的卡：两池余额按卡文写入并缓存，手动附带抗性被卡文覆盖；护甲 8（耗尽后 5）拆成本体 5 + 装甲附带 3，护盾存在时全抗 2 记为护盾附带');
  const depleted = await ev(id => {
    const A = __tmw; A.actions.setPoolBalance(id, 'armor', 0); A.actions.setPoolBalance(id, 'shield', 5); A.actions.setPoolResistance(id, 'shield', 'fire', 9);
    const t = A.findToken(id); return { eff: A.Schema.effectiveResistances(t), ar: t.data.armorResistances, shield: t.data.shieldCurrent, sr: t.data.shieldResistances };
  }, cardId);
  check(depleted.eff.physical === 7 && depleted.eff.fire === 9 && depleted.ar.physical === 0 && depleted.shield === 5 && depleted.sr.fire === 9,
    '装甲耗尽后护甲从 8 降到 5（装甲附带抗性随池归零而清除，护盾的全抗 2 仍在，所以有效物理为 7）；护盾改成 5、火焰附带手动改 9 后有效火焰为 9');
  const poolReset = await ev(id => { const A = __tmw; A.actions.resetTokenByCard(id); const t = A.findToken(id); return { armor: t.data.armorCurrent, shield: t.data.shieldCurrent, phys: t.data.resPhysical, ar: t.data.armorResistances.physical, sr: t.data.shieldResistances.fire }; }, cardId);
  check(poolReset.armor === 30 && poolReset.shield === 20 && poolReset.phys === 5 && poolReset.ar === 3 && poolReset.sr === 2,
    '按角色卡重设：装甲补回 30、护盾补回 20，附带抗性回到卡文（装甲物理 3、护盾火焰 2），手动改的 9 不保留');
  const poolEdit = await ev(({ id, text }) => {
    const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t), r = A.actions.updateCard(c.id, text), t2 = A.findToken(id);
    return { ok: !!(r && r.ok), synced: r && r.synced, armor: t2.data.armorCurrent, shield: t2.data.shieldCurrent, phys: t2.data.resPhysical, ar: t2.data.armorResistances.physical, sr: t2.data.shieldResistances.fire };
  }, { id: cardId, text: '池甲测试角色\nHP 60 装甲12\n护甲：6\n护盾 15' });
  check(poolEdit.ok && poolEdit.synced === 1 && poolEdit.armor === 12 && poolEdit.shield === 15 && poolEdit.phys === 6 && poolEdit.ar === 0 && poolEdit.sr === 0,
    '编辑共享卡把装甲改成 12、护甲改成 6（不再写耗尽后）、护盾改成 15：引用它的棋子两池余额、本体护甲与附带抗性一起同步');
  const descEdit = await ev(({ id, text }) => {
    const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t), r = A.actions.updateCard(c.id, text), t2 = A.findToken(id);
    return { ok: !!(r && r.ok), synced: r && r.synced, armor: t2.data.armorCurrent, shield: t2.data.shieldCurrent };
  }, { id: cardId, text: '池甲测试角色\nHP 60 装甲12\n护甲：6\n护盾 15\n只补充一段描述文字。' });
  check(descEdit.ok && descEdit.synced === 0 && descEdit.armor === 12 && descEdit.shield === 15,
    '只改描述文字、识别结果不变时不同步棋子，两池保持 12 / 15');
  await page.click('#btn-undo');
  await frames();
  s = await tokenState(cardId);
  check(s.armor === 12 && s.shield === 15 && (await ev(id => __tmw.findToken(id).data.resPhysical, cardId)) === 6,
    '撤销“只改描述”后回到上一条历史：装甲 12、护盾 15、本体护甲 6');

  // ---------------------------------------------------------------
  step('序列化、刷新恢复、创建副本与剪贴板的独立状态');
  await newProject();
  const saveId = await addOne({ name: '持久化', hpCurrent: 10, hpMax: 20, shield: 9, shieldRes: { fire: 3, cold: -2 }, armor: 6, armorRes: { acid: 4, poison: -1 } });
  await judge(saveId, 10, ['fire']);
  await judge(saveId, 4, ['cold']);   // 已有首条：再判一次寒冷 4，入队（结算时才算抗性）
  const expectedSaved = await tokenState(saveId);
  const round = await ev(id => {
    const A = __tmw, S = A.Schema, q = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    const t = q.scenes.find(s => s.id === q.activeSceneId).tokens.find(x => x.id === id);
    return { shield: t.data.shieldCurrent, armor: t.data.armorCurrent, sr: t.data.shieldResistances, ar: t.data.armorResistances, mark: t.data.damageMark, queue: t.data.damageQueue };
  }, saveId);
  check(round.shield === 9 && round.armor === 6 && round.sr.fire === 3 && round.sr.cold === -2 && round.ar.acid === 4 && round.ar.poison === -1 && round.mark === 7
    && round.queue.length === 1 && round.queue[0].value === 4 && round.queue[0].types.join() === 'cold' && round.queue[0].ignore === 0,
    '工程序列化 → 反序列化 → 归一化完整保留两池余额、正负抗性、冻结的首条与队列里的原始值 / 类型');
  await ev(() => __tmw.flushSave());
  await page.reload();
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await frames();
  s = await tokenState(saveId);
  check(s.shield === expectedSaved.shield && s.armor === expectedSaved.armor && JSON.stringify(s.shieldRes) === JSON.stringify(expectedSaved.shieldRes)
    && JSON.stringify(s.armorRes) === JSON.stringify(expectedSaved.armorRes) && s.mark === expectedSaved.mark
    && JSON.stringify(s.queue) === JSON.stringify(expectedSaved.queue),
    '自动保存并刷新后，护盾 9、装甲 6、四项正负附带抗性、挂起的 7 和队列里的 1 条全部保留');
  await ev(id => { __tmw.select('token', id); __tmw.refresh(); }, saveId);
  await frames();
  check((await tableInput(saveId, 'shieldCurrent').inputValue()) === '9' && (await tableInput(saveId, 'armorCurrent').inputValue()) === '6' && (await rightPoolRes('shield', 'cold').inputValue()) === '-2' && (await rightPoolRes('armor', 'poison').inputValue()) === '-1',
    '刷新后表格仍显示余额 9 / 6，右侧恢复护盾寒冷 −2 与装甲毒 −1');

  const dup = await ev(id => {
    const A = __tmw, before = A.scene().tokens.length;
    A.actions.duplicateToken(id);
    const copy = A.scene().tokens[before], orig = A.findToken(id);
    return { copyId: copy.id, origId: orig.id, same: JSON.stringify([copy.data.shieldCurrent, copy.data.armorCurrent, copy.data.shieldResistances, copy.data.armorResistances]),
      mark: copy.data.damageMark, queue: copy.data.damageQueue.length };
  }, saveId);
  check(dup.same === JSON.stringify([9, 6, expectedSaved.shieldRes, expectedSaved.armorRes]) && dup.mark === null && dup.queue === 0 && dup.copyId !== dup.origId,
    '创建副本携带余额与九项抗性（含负数）的独立深拷贝，但不带待结算的首条与队列');
  await ev(id => __tmw.actions.setPoolResistance(id, 'shield', 'fire', -99), dup.copyId);
  await ev(id => __tmw.actions.setPoolBalance(id, 'armor', 0), dup.copyId);
  let origAfter = await tokenState(dup.origId), copyAfter = await tokenState(dup.copyId);
  check(origAfter.shieldRes.fire === 3 && origAfter.armor === 6 && origAfter.armorRes.acid === 4 && copyAfter.shieldRes.fire === -99 && copyAfter.armor === 0 && Object.values(copyAfter.armorRes).every(v => v === 0),
    '修改副本的护盾火焰与归零副本装甲，不影响原棋子的抗性 / 余额；副本归零只清副本自己的装甲抗性');

  const clip = await ev(id => {
    const A = __tmw; A.select('token', id); A.Clipboard.copySelection(); A.Clipboard.paste();
    const pasted = A.findToken(A.state.selection.id); return { id: pasted.id, origId: id, shield: pasted.data.shieldCurrent, armor: pasted.data.armorCurrent, fire: pasted.data.shieldResistances.fire, poison: pasted.data.armorResistances.poison,
      mark: pasted.data.damageMark, queue: pasted.data.damageQueue.length };
  }, saveId);
  check(clip.id !== clip.origId && clip.shield === 9 && clip.armor === 6 && clip.fire === 3 && clip.poison === -1 && clip.mark === null && clip.queue === 0,
    '应用内剪贴板复制后粘贴得到同样余额和正负抗性的新棋子，但不带待结算的首条与队列');
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), clip.id);
  origAfter = await tokenState(saveId);
  check(origAfter.shield === 9 && origAfter.shieldRes.fire === 3 && origAfter.armor === 6 && origAfter.armorRes.poison === -1,
    '粘贴后清空新棋子的护盾，原棋子余额与抗性完全不受影响（无共享嵌套对象）');

  // 剪切后的第一次粘贴视为移动同一枚棋子：首条与队列保留；之后的粘贴按复制处理，不再带。
  const cut = await ev(id => {
    const A = __tmw; A.select('token', id); A.Clipboard.cutSelection(); A.Clipboard.paste();
    const moved = A.findToken(A.state.selection.id);
    return { id: moved.id, gone: !A.findToken(id), mark: moved.data.damageMark, queue: moved.data.damageQueue.map(e => e.value + ':' + e.types.join('+')),
      shield: moved.data.shieldCurrent, fire: moved.data.shieldResistances.fire };
  }, saveId);
  check(cut.id !== saveId && cut.gone && cut.mark === 7 && cut.queue.join('|') === '4:cold' && cut.shield === 9 && cut.fire === 3,
    '剪切后的第一次粘贴视为移动同一枚棋子：首条 7 与队列里的寒冷 4 原样保留');
  const cutAgain = await ev(() => {
    const A = __tmw; A.Clipboard.paste();
    const again = A.findToken(A.state.selection.id);
    return { mark: again.data.damageMark, queue: again.data.damageQueue.length, shield: again.data.shieldCurrent };
  });
  check(cutAgain.mark === null && cutAgain.queue === 0 && cutAgain.shield === 9,
    '剪切后的第二次粘贴按复制处理：余额与抗性照带，首条与队列不再带');

  // ---------------------------------------------------------------
  step('画布：有效池才显示独立图标＋余额数字，不依赖血条开关，进入截图且受显隐 / 迷雾约束');
  await newProject();
  const drawId = await addOne({ name: '画布', color: '#7f8c8d', hpCurrent: 17, hpMax: 44, shield: 10, armor: 15 });
  await ev(id => { const A = __tmw; A.select('token', id); A.Render.resetZoom(); const t = A.findToken(id); A.Render.centerOn(t.base.x, t.base.y); }, drawId);
  await page.mouse.move(20, 20);
  await frames();
  const capture = () => ev(() => {
    window.__poolTexts.length = 0; __tmw.Render.draw();
    return window.__poolTexts.filter(x => x.canvas === 'map-canvas').map(x => Object.assign({}, x));
  });
  const styles = await ev(() => __tmw.Render.POOL_STYLES);
  let texts = await capture();
  let sh = texts.find(x => x.text === '10' && x.fill === styles.shield.ink);
  let ar = texts.find(x => x.text === '15' && x.fill === styles.armor.ink);
  check(sh && ar && sh.font.includes('800') && ar.font.includes('800') && sh.align === 'left' && ar.align === 'left' && sh.x < ar.x,
    '护盾 10、装甲 15 分别画成“图标＋数字”两枚独立徽标，字重加粗，按先护盾后装甲从左到右排布');
  check(styles.shield.fill !== styles.armor.fill && styles.shield.ink !== styles.armor.ink && styles.shield.label === '护盾' && styles.armor.label === '装甲',
    '两池使用不同底色与深色字：护盾青绿、装甲蓝紫，靠图标轮廓和配色共同区分');
  check((await colorCount(drawId, styles.shield.fill, false)) > 0 && (await colorCount(drawId, styles.armor.fill, false)) > 0,
    '主画布实测出现护盾与装甲的两种独立底色像素');
  check(!texts.some(x => x.text === '10/10' || x.text === '15/15' || x.text === '护盾 10'), '数字只写当前余额本身，不写分母、百分比或比例格式');
  check(texts.some(x => x.text === '17/44'), '原有生命值数字仍显示 17/44，棋盘未受池标记排版破坏');

  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 0), drawId);
  texts = await capture();
  check(!texts.some(x => x.fill === styles.shield.ink && x.font.includes('800')) && texts.some(x => x.text === '15' && x.fill === styles.armor.ink)
    && (await colorCount(drawId, styles.shield.fill, false)) === 0 && (await colorCount(drawId, styles.armor.fill, false)) > 0,
    '只有护盾归零后只消失护盾徽标（连同底色），装甲徽标仍在，两者互相独立');
  await ev(id => { const A = __tmw; A.actions.setPoolBalance(id, 'shield', 7); A.actions.setPoolBalance(id, 'armor', 0); }, drawId);
  texts = await capture();
  check(texts.some(x => x.text === '7' && x.fill === styles.shield.ink) && !texts.some(x => x.fill === styles.armor.ink && x.font.includes('800'))
    && texts.some(x => x.text === '7') && !texts.some(x => x.text === '15' && x.fill === styles.armor.ink),
    '改成只有装甲归零：装甲徽标消失，护盾以新的余额 7 单独显示');
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 123456), drawId);
  texts = await capture();
  const longSh = texts.find(x => x.text === '123456' && x.fill === styles.shield.ink);
  check(!!longSh && / ([0-9.]+)px/.test(longSh.font) && parseFloat(RegExp.$1) < 11.5, '大余额不封顶、不四舍五入成短格式；长数字缩小字号后完整显示 123456');
  await ev(id => __tmw.actions.setPoolBalance(id, 'shield', 10), drawId);
  await ev(id => __tmw.actions.setPoolBalance(id, 'armor', 15), drawId);   // 上面的单池场景曾把装甲归零；这里重新获得一个空白装甲

  await ev(id => { const A = __tmw; A.actions.updateToken(id, 'display', { hpBar: false }, '测试'); A.scene().view.bars = false; A.scene().view.labels = false; A.refresh(); }, drawId);
  await frames();
  texts = await capture();
  check(texts.some(x => x.text === '10' && x.fill === styles.shield.ink) && texts.some(x => x.text === '15' && x.fill === styles.armor.ink) && !texts.some(x => x.text === '17/44'),
    '护盾 / 装甲不是比例条，也不隶属生命值条：关闭血条与名称标签后两枚图标数字仍显示，生命值数字按原规则隐藏');
  await ev(id => { const A = __tmw; A.actions.updateToken(id, 'base', { visible: false }, '测试'); }, drawId);
  await frames();
  texts = await capture();
  check(!texts.some(x => x.fill === styles.shield.ink && x.font.includes('800')) && (await colorCount(drawId, styles.shield.fill, false)) === 0,
    '隐藏棋子时护盾 / 装甲徽标随覆盖层一起隐藏，数据仍在');
  await ev(id => { const A = __tmw; A.actions.updateToken(id, 'base', { visible: true }, '测试'); A.scene().view.tokens = false; A.refresh(); }, drawId);
  await frames();
  texts = await capture();
  check(!texts.some(x => x.fill === styles.shield.ink && x.font.includes('800')) && (await colorCount(drawId, styles.shield.fill, false)) === 0,
    '关闭“棋子”整层时资源徽标随棋子覆盖层隐藏');
  await ev(id => { const A = __tmw; A.scene().view.tokens = true; A.scene().view.bars = true; A.scene().view.labels = true; A.actions.updateToken(id, 'display', { hpBar: true }, '测试'); A.refresh(); }, drawId);
  await frames();
  const shot = await ev(async () => {
    const A = __tmw; window.__poolTexts.length = 0;
    const plan = A.Render.capturePlan(), r = await A.Render.renderCapture(plan);
    A._lastCaptureCanvas = r.canvas; A._lastCapturePlan = r.plan;
    return window.__poolTexts.filter(x => x.canvas === 'offscreen').map(x => ({ text: x.text, fill: x.fill }));
  });
  const shotShield = await colorCount(drawId, styles.shield.fill, true), shotArmor = await colorCount(drawId, styles.armor.fill, true);
  check(shot.some(x => x.text === '10' && x.fill === styles.shield.ink) && shot.some(x => x.text === '15' && x.fill === styles.armor.ink) && shotShield > 0 && shotArmor > 0,
    '整场截图的离屏重绘同样保留两枚徽标的文字、底色与实际像素；它们是持久显示层而非编辑辅助');
  await ev(() => { const A = __tmw; A.actions.setFogEnabled(true); A.actions.fogAll(true); });
  await frames();
  check((await colorCount(drawId, styles.shield.fill, false)) === 0 && (await colorCount(drawId, styles.armor.fill, false)) === 0,
    '战争迷雾在所有棋子覆盖层之后绘制，全遮盖时两枚池徽标被盖住（数据保留，揭示后恢复）');
  await ev(id => {
    const A = __tmw;
    A.actions.fogAll(false); A.actions.setFogEnabled(false);
    A.actions.setPoolBalance(id, 'shield', 0);
    A.actions.setPoolBalance(id, 'armor', 0);
  }, drawId);
  await frames();
  texts = await capture();
  check(!texts.some(x => x.fill === styles.shield.ink && x.font.includes('800')) && !texts.some(x => x.fill === styles.armor.ink && x.font.includes('800')),
    '两个余额都为 0 时画布上不留下空条、零值或占位徽标，完全回到无池外观');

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
