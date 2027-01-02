// 载具卡与怪物卡池数值专项验收：解析、绑定、重设、共享编辑、撤销、持久化与界面提示。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');
const ASSETS = path.join(__dirname, 'assets');
let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const step = (msg) => console.log('\n' + msg);
const Z = [0, 0, 0, 0, 0, 0, 0, 0, 0];   // 九项抗性的零值（顺序：物理、法术、火焰、寒冷、雷电、光耀、暗蚀、酸、毒）
const J = (v) => JSON.stringify(v);
const sectionsOf = (file) => fs.readFileSync(path.join(ASSETS, file), 'utf8').split(/\r?\n(?=## )/).filter(s => /^## /.test(s));
const cardOf = (file, name) => {
  const s = sectionsOf(file).find(x => x.split(/\r?\n/)[0].replace(/^##\s*/, '').trim() === name);
  if (!s) throw new Error('夹具 ' + file + ' 里没有条目：' + name);
  return s;
};

// 载具夹具的期望值：生命值、装甲值、回避（基础值）、尺寸（最大边长）、本体抗性、装甲池附带抗性
const VEH = {
  '轮椅': { hp: 10, armor: null, ev: 15, size: 1, body: Z, att: Z },
  '鬼火飞车': { hp: 30, armor: 5, ev: 19, size: 1, body: [3, 0, 0, 0, 0, 0, 0, 0, 0], att: Z },
  '民用卡车': { hp: 50, armor: 10, ev: 15, size: 2, body: [2, 0, 0, 0, 0, 0, 0, 0, 0], att: [1, 0, 0, 0, 0, 0, 0, 0, 0] },
  '武装巴士': { hp: 75, armor: 50, ev: 15, size: 3, body: [3, 0, 0, 0, 0, 0, 0, 0, 0], att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  '风神-I.M.R.': { hp: 50, armor: 20, ev: 19, size: 2, body: Z, att: [3, 0, 0, 0, 0, 0, 0, 0, 0] },
  'A-40 “大苹果”重型步兵战车': { hp: 200, armor: 200, ev: 15, size: 4, body: [5, 0, 0, 0, 0, 0, 0, 0, 0], att: [5, 8, 8, 8, 8, 8, 8, 0, 0] },
  '16号坦克“天王”原型车': { hp: 300, armor: 300, ev: 15, size: 4, body: [5, 0, 0, 0, 0, 0, 0, 0, 0], att: [5, 3, 3, 3, 3, 3, 3, 0, 0] },
  '特种潜艇“穗积”': { hp: 400, armor: 400, ev: 17, size: 7, body: [5, 4, 4, 4, 4, 4, 4, 0, 0], att: [5, 4, 4, 4, 4, 4, 4, 0, 0] },
  '“天空马车”': { hp: 50, armor: 10, ev: null, size: 2, body: [1, 0, 0, 0, 0, 0, 0, 0, 0], att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  '坎特洛特207 ACTI型水上飞机“离岛飞剪号”（小马国联合航空UA2079号）': { hp: 300, armor: 50, ev: 17, size: 4, body: [3, 0, 0, 0, -3, 0, 0, 0, 0], att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  'X-72“精灵”式超轻型飞机': { hp: 60, armor: 20, ev: 19, size: 1, body: [2, 0, 0, 0, -3, 0, 0, 0, 0], att: [1, 0, 0, 0, 0, 0, 0, 0, 0] },
  '钢魔像坦克': { hp: 100, armor: 80, ev: 15, size: 3, body: [2, 0, 0, 0, 0, 0, 0, 0, 0], att: [4, 1, 1, 1, 1, 1, 1, 1, 1] },
  '“万年枭雄”号': { hp: 2000, armor: 1000, ev: 15, size: 10, body: [3, 6, 6, 6, 6, 6, 6, 0, 0], att: [9, 0, 0, 0, 0, 0, 0, 0, 0] },
  '狮鹫追猎者Mk.IX超轻型直升机': { hp: 40, armor: 20, ev: 17, size: 1, body: Z, att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  '精灵快艇': { hp: 30, armor: 10, ev: 19, size: 2, body: [2, 0, 0, 0, 0, 0, 0, 0, 0], att: [1, 0, 0, 0, 0, 0, 0, 0, 0] },
  '超时空传送潜艇': { hp: 100, armor: null, ev: 19, size: 3, body: [3, 0, 0, 0, 0, 0, 0, 0, 0], att: Z },
  '26式“极乐鸟”超轻型战斗机': { hp: 30, armor: 10, ev: 21, size: 1, body: [1, 0, 0, 0, 0, 0, 0, 0, 0], att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  '超级载具001号“金属蛞蝓猫”': { hp: 60, armor: 30, ev: 15, size: 2, body: [2, 0, 0, 0, 0, 0, 0, 0, 0], att: [3, 0, 0, 0, 0, 0, 0, 0, 0] }
};
// 怪物 / NPC 夹具的期望值（都不是载具卡）
const MON = {
  '小马国陆马动力甲士兵': { hp: 60, armor: 30, ev: 15, body: [8, 0, 0, 0, 0, 0, 0, 0, 0], att: Z },
  'PT-旗鱼': { hp: 200, armor: 50, ev: 19, body: [5, 3, 3, 3, 3, 3, 3, 0, 0], att: Z },
  '章鱼突击炮': { hp: 80, armor: 20, ev: 18, body: [3, 0, 0, 0, -3, 0, 0, 0, 0], att: Z },
  '装甲蟹': { hp: 180, armor: 60, ev: 16, body: [6, 0, 3, 3, -3, 3, 3, 0, 0], att: Z },
  '利维肯德拉': { hp: 450, armor: 450, ev: 18, body: [10, 5, 5, 5, 5, 5, 5, 0, 0], att: Z },
  '斑马毒素士兵': { hp: 65, armor: 10, ev: 17, body: [2, 2, 2, 2, 2, 2, 2, 2, 20], att: Z },
  '天角兽型安保魔像': { hp: 100, armor: 50, ev: 20, body: [5, 0, 0, 0, 0, 0, 0, 0, 0], att: [3, 3, 3, 3, 3, 3, 3, 0, 0] },
  '坎萨斯突袭者A-1': { hp: 60, armor: 20, ev: 18, body: [3, 0, 0, 0, -3, 0, 0, 0, 0], att: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
  '巨球魔像': { hp: 120, armor: 80, ev: 17, body: [3, 3, 3, 3, 3, 3, 3, 3, 3], att: [3, 3, 3, 3, 3, 3, 3, 3, 3] },
  '赫尾': { hp: 70, armor: null, ev: 18, body: [5, 0, 2, 0, 0, 0, 2, 0, 0], att: Z },
  '行尸': { hp: 70, armor: null, ev: 16, body: [1, 0, 0, 0, 0, -3, 0, 0, 0], att: Z },
  '普洛杰尼·月霜（真实）': { hp: 75, armor: null, ev: 20, body: [3, 1, 3, 3, 3, 3, 3, 3, 3], att: Z },
  '水精灵': { hp: 25, armor: null, ev: 17, body: [0, 0, 5, 0, 0, 0, 0, 0, 0], att: Z },
  '猎狐执行者·狐芯“镍纹石”': { hp: 120, armor: 120, ev: 17, body: [6, 0, 0, 0, 0, 0, 0, 0, 0], att: Z }
};

let browser = null;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  await page.goto(FILE);
  await page.waitForFunction(() => !!window.__tmw && !!__tmw.state.project);

  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = () => ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const toastText = () => ev(() => document.getElementById('toast-root').innerText);
  const clearToasts = () => ev(() => document.getElementById('toast-root').replaceChildren());
  const ensureTable = async () => {
    if (!(await page.locator('#bottom').evaluate(el => el.classList.contains('expanded')))) await page.locator('#bottom-head button').first().click();
  };
  const newProject = async () => {
    const old = await ev(() => __tmw.state.project.id);
    await page.locator('#left button:text-is("新建工程")').click();
    await page.waitForFunction(id => __tmw.state.project.id !== id, old, { timeout: 8000 });
    await frames();
    await ensureTable();
  };
  const addOne = (def) => ev(def => {
    const A = __tmw, S = A.Schema, g = A.scene().grid;
    // 未指定位置时按当前棋子数自动分散到不同格子，确保范围 1 的判定只命中测试目标。
    const n = A.scene().tokens.length;
    const col = def.col === undefined ? 2 + (n % 8) : def.col;
    const row = def.row === undefined ? 2 + Math.floor(n / 8) : def.row;
    const t = A.actions.addToken({ name: def.name || '棋子', x: g.offsetX + (col + 0.5) * g.size, y: g.offsetY + (row + 0.5) * g.size, sizeCells: def.sizeCells || 1 });
    const data = {};
    ['hpCurrent', 'hpMax', 'mpCurrent', 'mpMax', 'spCurrent', 'spMax', 'evasion', 'deathThreshold'].forEach(k => { if (def[k] !== undefined) data[k] = def[k]; });
    if (def.shield !== undefined) { data.shieldCurrent = def.shield; data.shieldResistances = Object.assign(S.defaultPoolResistances(), def.shieldRes || {}); }
    if (def.armor !== undefined) { data.armorCurrent = def.armor; data.armorResistances = Object.assign(S.defaultPoolResistances(), def.armorRes || {}); }
    if (Object.keys(data).length) A.actions.updateToken(t.id, 'data', data, '测试准备');
    return t.id;
  }, def);
  const snap = (id) => ev(id => {
    const A = __tmw, S = A.Schema, t = A.findToken(id), d = t.data;
    return { name: t.base.name, abbr: t.base.abbr, size: t.base.sizeCells, cardId: t.cardId,
      hp: [d.hpCurrent, d.hpMax], mp: [d.mpCurrent, d.mpMax], sp: [d.spCurrent, d.spMax], evasion: d.evasion, th: d.deathThreshold,
      shield: d.shieldCurrent, armor: d.armorCurrent,
      body: S.RESISTANCE_TYPES.map(r => d[r.field]), armorRes: S.RESISTANCE_TYPES.map(r => d.armorResistances[r.id]),
      shieldRes: S.RESISTANCE_TYPES.map(r => d.shieldResistances[r.id]), eff: S.RESISTANCE_TYPES.map(r => S.effectiveResistance(t, r.id)),
      dead: A.isDead(t), downed: A.isDowned(t) };
  }, id);
  const parseCards = (texts) => ev(texts => {
    const S = __tmw.Schema;
    return texts.map(text => {
      const r = S.cardInfo(text);
      return { name: r.name, vehicle: r.vehicle, hp: r.maxHp, mp: r.maxMp, sp: r.maxSp, ev: r.evasion, size: r.size, armor: r.armor, shield: r.shield,
        body: S.RESISTANCE_TYPES.map(t => r.resistances[t.id]), att: S.RESISTANCE_TYPES.map(t => r.armorResistances[t.id]),
        shieldRes: S.RESISTANCE_TYPES.map(t => r.shieldResistances[t.id]), line: r.line, armorLine: r.armorLine };
    });
  }, texts);
  const diffCards = (parsed, table, keys) => {
    const out = [];
    parsed.forEach((p, i) => {
      const name = Object.keys(table)[i], want = table[name];
      keys.forEach(k => { if (J(p[k]) !== J(want[k])) out.push(name + ' ' + k + ' 应为 ' + J(want[k]) + ' 实为 ' + J(p[k])); });
    });
    return out;
  };

  // ---------------------------------------------------------------
  step('版本号');
  const expectedVersion = fs.readFileSync(path.join(__dirname, '../src/version.txt'), 'utf8').replace(/^\uFEFF/, '').trim();
  const boot = await ev(() => ({ version: __tmw.UI.appInfo().version, button: document.getElementById('btn-version').innerText }));
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.version === expectedVersion && boot.button.includes(boot.version),
    '构建产物内置的版本号与 src/version.txt 一致，顶栏版本按钮同步显示：v' + boot.version);

  // ---------------------------------------------------------------
  step('载具卡解析：生命值 + 装甲值、回避基础值、尺寸、护甲衰减与元素抗性');
  const vehNames = Object.keys(VEH);
  const vehParsed = await parseCards(vehNames.map(n => cardOf('vehicle-cards.md', n)));
  check(vehParsed.every(p => p.vehicle && p.mp === null && p.sp === null && p.shield === null) && J(vehParsed.map(p => p.name)) === J(vehNames),
    vehNames.length + ' 条载具都由“分类：…载具…”判定为载具卡，名字取标题行，没有法力值、精神值和护盾值');
  const vehCore = diffCards(vehParsed, VEH, ['hp', 'armor', 'ev', 'size']);
  check(vehCore.length === 0, '生命值 / 装甲值 / 回避基础值 / 尺寸（最大边长）全部符合预期' + (vehCore.length ? '：' + vehCore.join('；') : '：' + vehParsed.map(p => p.name + ' ' + p.hp + '+' + p.armor + ' 回避' + p.ev + ' ' + p.size + '格').join('、')));
  const vehRes = diffCards(vehParsed, VEH, ['body', 'att']);
  check(vehRes.length === 0, '本体抗性取“装甲耗尽后”的值，差额记为装甲池附带抗性；元素与法术抗性覆盖法术和火 / 冰 / 雷 / 光 / 暗，弱雷为负' + (vehRes.length ? '：' + vehRes.join('；') : ''));
  const vehExtra = await ev(texts => {
    const S = __tmw.Schema, i = t => S.cardInfo(t);
    const truck = i(texts[0]), clipper = i(texts[1]), sky = i(texts[2]);
    return { truckLine: truck.line, truckArmorLine: truck.armorLine, clipperArmorLine: clipper.armorLine, skyVehicleLine: sky.vehicleLine,
      plainSplit: [i('载具\n分类：空中载具\n生命值：60+15').maxHp, i('载具\n分类：空中载具\n生命值：60+15').armor],
      noVehicle: i('分类：药物\n生命值：60+15').vehicle, charAdd: i('分类：药物\n生命值：60+15').maxHp,
      sumTruck: truck.resistances.physical + truck.armorResistances.physical, golem: i(texts[3]).resistances.physical };
  }, [cardOf('vehicle-cards.md', '民用卡车'), cardOf('vehicle-cards.md', '坎特洛特207 ACTI型水上飞机“离岛飞剪号”（小马国联合航空UA2079号）'), cardOf('vehicle-cards.md', '“天空马车”'), cardOf('vehicle-cards.md', '钢魔像坦克')]);
  check(vehExtra.truckLine.includes('生命值：50+10装甲') && vehExtra.truckArmorLine.includes('生命值：50+10装甲') && vehExtra.clipperArmorLine.includes('装甲值：50') && vehExtra.skyVehicleLine.includes('分类：空中载具')
    && J(vehExtra.plainSplit) === '[60,15]' && vehExtra.noVehicle === false && vehExtra.charAdd === 75 && vehExtra.sumTruck === 3 && vehExtra.golem === 2,
    '来源行正确；载具的“生命值：60+15”拆成 60 + 装甲 15，角色卡同样的写法仍是 75；“驾驶员回避-2”留空；护甲 5 减半按 2 记（本体 2 + 装甲附带 3）');

  // ---------------------------------------------------------------
  step('怪物 / NPC 卡解析：装甲值与护甲的各种写法，不是载具卡');
  const monNames = Object.keys(MON);
  const monParsed = await parseCards(monNames.map(n => cardOf('monster-cards.md', n)));
  check(monParsed.every(p => !p.vehicle && p.size === null && p.shield === null) && J(monParsed.map(p => p.name)) === J(monNames),
    monNames.length + ' 条怪物卡都不按载具解析，没有尺寸和护盾值');
  const monCore = diffCards(monParsed, MON, ['hp', 'armor', 'ev', 'body', 'att']);
  check(monCore.length === 0, 'HP 同行装甲、+N装甲、括号里的装甲、独立的“最大装甲值”行、弱X、X以外全抗、N点…抗性与“装甲耗尽后…”全部符合预期' + (monCore.length ? '：' + monCore.join('；') : ''));
  const keep = await ev(texts => {
    const S = __tmw.Schema, i = t => S.cardInfo('测试角色\n' + t);
    const prose = i('护甲：2\n这件装置在护盾存在时获得2点寒冷抗性');
    return { incomplete: i('回避：15+敏捷/2').evasion, plainAdd: i('HP 10+5').maxHp, proseCold: prose.resistances.cold, proseShieldCold: prose.shieldResistances.cold,
      points: [i('护盾点数：99').shield, i('装甲点数：15').armor], cond: [i('HP 100（若穿动力甲则额外有40点装甲）').armor, i('HP 70（如果捏他PVZ，则有装甲10或者20或者30）').armor],
      itemLine: S.cardInfo(texts[0]).armorLine, standalone: S.cardInfo('测试角色\n最大装甲值：30').armor, fishItem: S.cardInfo(texts[1]).armor };
  }, [cardOf('monster-cards.md', '小马国陆马动力甲士兵'), cardOf('monster-cards.md', 'PT-旗鱼')]);
  check(keep.incomplete === null && keep.plainAdd === 15 && keep.proseCold === 0 && keep.proseShieldCold === 0 && J(keep.points) === '[null,null]' && J(keep.cond) === '[null,null]'
    && keep.itemLine.includes('HP 60 装甲30') && keep.standalone === 30 && keep.fishItem === 50,
    '角色卡规则不变：未算出结果的回避公式仍为空、HP 10+5 仍是 15、正文里的“护盾存在时…”和“护盾点数 / 装甲点数”不读取、条件说明里的装甲不计入');

  // ---------------------------------------------------------------
  step('载具卡绑定：对话框提示、棋子数据与界面');
  await newProject();
  const ghostText = cardOf('vehicle-cards.md', '鬼火飞车');
  const tokId = await addOne({ name: '旧棋子', hpCurrent: 4, hpMax: 10, mpCurrent: 12, mpMax: 12, spCurrent: 9, spMax: 9, evasion: 14, deathThreshold: 7, shield: 5, shieldRes: { fire: 1 }, armor: 3, armorRes: { poison: 2 }, sizeCells: 2 });
  await page.locator('#bottom-body tr[data-id="' + tokId + '"] td.idx').click();
  await page.locator('#right button:text-is("粘贴或导入角色卡")').click();
  await page.locator('#modal-root .card-bind-text').fill(ghostText);
  const hint = await page.locator('#modal-root .modal-body').innerText();
  check(/识别为载具卡/.test(hint) && /识别到最大生命值 30、回避值 19、抗性 物理 3、装甲值 5/.test(hint) && /这两项会清空/.test(hint) && /死阈为 0/.test(hint) && /尺寸按最大边长 1 格/.test(hint)
    && hint.includes('生命值：30+5装甲') && hint.includes('分类：地面载具，骑乘类'),
    '绑定对话框实时识别为载具卡，列出生命值 30、回避 19、抗性 物理 3、装甲值 5，说明法力 / 精神清空、死阈为 0、尺寸按最大边长，并标明来源行');
  await page.locator('#modal-root .modal-foot button:text-is("绑定")').click();
  await frames();
  let s = await snap(tokId);
  check(s.name === '鬼火飞车' && s.abbr === '鬼' && J(s.hp) === '[30,30]' && J(s.mp) === '[null,null]' && J(s.sp) === '[null,null]' && s.evasion === 19
    && s.armor === 5 && s.shield === 5 && J(s.shieldRes) === '[0,0,1,0,0,0,0,0,0]' && J(s.armorRes) === J(Z) && s.body[0] === 3 && s.th === 0 && s.size === 1 && !s.dead && !s.downed,
    '绑定后：改名、HP 30/30、法力 / 精神清空、回避 19、装甲 5、本体物理 3、死阈 0、尺寸 1 格；卡上没写护盾所以护盾 5 与手动附带抗性保持原样');
  check((await toastText()).includes('已绑定载具卡，识别到最大生命值 30、回避值 19、抗性 物理 3、装甲值 5'), '绑定后的提示写明是载具卡和识别到的各项');
  const tableArmor = await page.locator('#bottom-body tr[data-id="' + tokId + '"] input[data-field="armorCurrent"]').inputValue();
  const rightText = await page.locator('#right').innerText();
  check(tableArmor === '5' && rightText.includes('载具卡 · 卡片生命值：30 · 卡片回避值：19 · 卡片装甲值：5 · 卡片抗性：物理 3') && rightText.includes('生命值降到 0 时死亡（没有死阈）'),
    '数据表“装”列显示 5；右侧角色卡摘要标明载具卡与装甲值，死阈说明改为“生命值降到 0 时死亡（没有死阈）”');
  const destroyed = await ev(id => { const A = __tmw; A.actions.setTokenField(id, 'hpCurrent', 0); const t = A.findToken(id); return { dead: A.isDead(t), downed: A.isDowned(t), th: A.deathThreshold(t) }; }, tokId);
  check(destroyed.dead && destroyed.downed && destroyed.th === 0, '生命值降到 0 即判定为击毁（载具没有死阈）');

  // ---------------------------------------------------------------
  step('装甲耗尽后的护甲衰减：伤害流程与按角色卡重设');
  const truckText = cardOf('vehicle-cards.md', '民用卡车');
  const truckId = await addOne({ name: '卡车' });
  const truck = await ev(({ id, text }) => {
    const A = __tmw, S = A.Schema; A.actions.bindCard(id, text);
    const t = A.findToken(id);
    return { armor: t.data.armorCurrent, body: S.RESISTANCE_TYPES.map(r => t.data[r.field]), ar: S.RESISTANCE_TYPES.map(r => t.data.armorResistances[r.id]), eff: S.effectiveResistance(t, 'physical') };
  }, { id: truckId, text: truckText });
  check(truck.armor === 10 && truck.body[0] === 2 && truck.ar[0] === 1 && truck.eff === 3, '“护甲：3（装甲耗尽后下降1）”+ 装甲 10：本体物理 2、装甲附带 1，装甲存在时有效物理为 3');
  const hitTruck = (raw) => ev(({ id, raw }) => {
    const A = __tmw, t = A.findToken(id), sq = A.Tools.hitSquare(A.scene(), 1, t.base.x, t.base.y);
    A.actions.judgeDamage(raw, ['physical'], sq);
    const mark = t.data.damageMark;
    A.actions.processDamage();
    return { mark: mark, armor: t.data.armorCurrent, hp: t.data.hpCurrent, ar: t.data.armorResistances.physical, eff: A.Schema.effectiveResistance(t, 'physical') };
  }, { id: truckId, raw: raw });
  let hit = await hitTruck(12);
  check(hit.mark === 9 && hit.armor === 1 && hit.hp === 50 && hit.ar === 1 && hit.eff === 3, '12 点物理：抗性 3 后 9 点全由装甲吸收（10→1），生命值不动，护甲仍是 3');
  hit = await hitTruck(12);
  check(hit.mark === 9 && hit.armor === 0 && hit.hp === 42 && hit.ar === 0 && hit.eff === 2, '再 12 点：本次仍按护甲 3 结算（挂起 9），装甲 1 吸收 1 后被打空、余 8 扣生命 50→42，附带抗性清除，护甲降为 2');
  hit = await hitTruck(12);
  check(hit.mark === 10 && hit.armor === 0 && hit.hp === 32 && hit.eff === 2, '装甲耗尽后的 12 点只按护甲 2 结算（挂起 10），生命值 42→32');
  const truckReset = await ev(id => { const A = __tmw; A.actions.resetTokenByCard(id); const t = A.findToken(id); return { armor: t.data.armorCurrent, hp: t.data.hpCurrent, ar: t.data.armorResistances.physical, body: t.data.resPhysical }; }, truckId);
  check(truckReset.armor === 10 && truckReset.hp === 50 && truckReset.ar === 1 && truckReset.body === 2, '按角色卡重设：装甲补回 10、附带抗性回到 1、本体护甲 2、生命值回到 50');

  // ---------------------------------------------------------------
  step('按角色卡重设与全部重设：载具恢复卡文状态');
  const a40Text = cardOf('vehicle-cards.md', 'A-40 “大苹果”重型步兵战车');
  const golemText = cardOf('vehicle-cards.md', '钢魔像坦克');
  const ids = [await addOne({ name: '甲' }), await addOne({ name: '乙' })];
  await ev(({ ids, a, b }) => { const A = __tmw; A.actions.bindCard(ids[0], a); A.actions.bindCard(ids[1], b); }, { ids: ids, a: a40Text, b: golemText });
  const messUp = (list) => ev(list => {
    const A = __tmw;
    list.forEach(id => {
      A.actions.setTokenField(id, 'hpCurrent', 1); A.actions.setPoolBalance(id, 'armor', 0); A.actions.setTokenField(id, 'evasion', 30);
      A.actions.updateToken(id, 'base', { sizeCells: 1 }, '测试准备'); A.actions.setTokenField(id, 'deathThreshold', 50);
      A.actions.setTokenField(id, 'mpMax', 9); A.actions.setTokenField(id, 'mpCurrent', 9); A.actions.setTokenField(id, 'spMax', 4); A.actions.setTokenField(id, 'spCurrent', 4);
    });
  }, list);
  await messUp(ids);
  const rowReset = await ev(id => { const r = __tmw.actions.resetTokenByCard(id); return { ok: r.ok, changed: r.changed }; }, ids[0]);
  s = await snap(ids[0]);
  check(rowReset.ok && rowReset.changed && J(s.hp) === '[200,200]' && s.armor === 200 && J(s.body) === '[5,0,0,0,0,0,0,0,0]' && J(s.armorRes) === '[5,8,8,8,8,8,8,0,0]'
    && s.evasion === 15 && s.size === 4 && s.th === 0 && J(s.mp) === '[null,null]' && J(s.sp) === '[null,null]',
    '行内重设 A-40：生命 200、装甲 200、本体物理 5、装甲附带 物理 5 + 法术 / 元素 8、回避 15、尺寸 4、死阈 0、法力 / 精神清空');
  await messUp(ids);
  await clearToasts();
  await page.click('#btn-reset-all-cards');
  await frames();
  const all = [await snap(ids[0]), await snap(ids[1])];
  const allToast = await toastText();
  const boundCount = await ev(() => __tmw.scene().tokens.filter(t => !!t.cardId).length);
  check(all[0].armor === 200 && all[0].size === 4 && all[0].th === 0 && all[1].name === '钢魔像坦克' && J(all[1].hp) === '[100,100]' && all[1].armor === 80
    && J(all[1].body) === '[2,0,0,0,0,0,0,0,0]' && J(all[1].armorRes) === '[4,1,1,1,1,1,1,1,1]' && all[1].size === 3 && all[1].evasion === 15 && J(all[1].mp) === '[null,null]'
    && boundCount === 4 && allToast.includes('已按角色卡重设 4 枚棋子'),
    '按角色卡全部重设：场景里 4 枚已绑定的载具棋子都恢复卡文状态（含装甲附带抗性、尺寸、死阈），提示重设枚数');

  // ---------------------------------------------------------------
  step('共享载具卡：编辑同步、只改描述不同步、换绑角色卡');
  const clipperText = cardOf('vehicle-cards.md', '坎特洛特207 ACTI型水上飞机“离岛飞剪号”（小马国联合航空UA2079号）');
  const shared = [await addOne({ name: '飞剪一' }), await addOne({ name: '飞剪二' })];
  await ev(({ ids, text }) => { const A = __tmw; A.actions.bindCard(ids[0], text); A.actions.bindCard(ids[1], text); }, { ids: shared, text: clipperText });
  const sameCard = await ev(ids => { const A = __tmw; return A.findToken(ids[0]).cardId === A.findToken(ids[1]).cardId && !!A.findToken(ids[0]).cardId; }, shared);
  const editedText = clipperText.replace('装甲值：50', '装甲值：80').replace('护甲：5（装甲耗尽后为3）弱雷3', '护甲：6 弱雷3').replace('尺寸：4x4（体型4）', '尺寸：5x5（体型5）');
  const editRes = await ev(({ ids, text }) => {
    const A = __tmw, c = A.Schema.cardOfToken(A.project(), A.findToken(ids[0])), r = A.actions.updateCard(c.id, text);
    return { ok: !!(r && r.ok), synced: r && r.synced, text: c.text === text ? 'same' : 'changed' };
  }, { ids: shared, text: editedText });
  const afterEdit = [await snap(shared[0]), await snap(shared[1])];
  check(sameCard && editRes.ok && editRes.synced === 2 && afterEdit.every(x => x.armor === 80 && J(x.body) === '[6,0,0,0,-3,0,0,0,0]' && J(x.armorRes) === J(Z) && x.size === 5 && J(x.hp) === '[300,300]'),
    '两枚棋子共享同一张载具卡；把装甲值改成 80、护甲改成 6（不再写耗尽后）、尺寸改成 5x5 后，两枚棋子的装甲、本体护甲、附带抗性和尺寸一起同步');
  const descRes = await ev(({ ids, text }) => {
    const A = __tmw, c = A.Schema.cardOfToken(A.project(), A.findToken(ids[0])), r = A.actions.updateCard(c.id, text);
    return { ok: !!(r && r.ok), synced: r && r.synced };
  }, { ids: shared, text: editedText + '\n只补充一段描述文字。' });
  s = await snap(shared[0]);
  check(descRes.ok && descRes.synced === 0 && s.armor === 80 && s.size === 5, '只改描述文字、识别结果不变时不同步棋子');
  await ev(({ id, text }) => { __tmw.actions.bindCard(id, text); }, { id: shared[1], text: '普通人\nHP 40\nMP 6\nSP 5\n回避：16' });
  s = await snap(shared[1]);
  check(s.name === '普通人' && J(s.hp) === '[40,40]' && J(s.mp) === '[6,6]' && J(s.sp) === '[5,5]' && s.evasion === 16 && s.th === null && J(s.body) === J(Z) && s.armor === 80 && s.size === 5,
    '换绑角色卡：死阈回到默认、法力 / 精神按卡文写入、九项抗性按卡文重设；角色卡没写装甲和尺寸，所以装甲 80 与尺寸 5 保持原样');

  // ---------------------------------------------------------------
  step('撤销与重做：绑定载具卡是一条可整体撤销的历史');
  const subText = cardOf('vehicle-cards.md', '特种潜艇“穗积”');
  const undoId = await addOne({ name: '撤销测试', mpCurrent: 7, mpMax: 7, spCurrent: 3, spMax: 3, deathThreshold: 9, sizeCells: 3 });
  await ev(({ id, text }) => { __tmw.actions.bindCard(id, text); }, { id: undoId, text: subText });
  const boundSnap = await snap(undoId);
  await page.click('#btn-undo');
  await frames();
  const undone = await snap(undoId);
  check(boundSnap.armor === 400 && boundSnap.size === 7 && boundSnap.th === 0 && J(boundSnap.mp) === '[null,null]' && J(boundSnap.body) === '[5,4,4,4,4,4,4,0,0]'
    && undone.name === '撤销测试' && undone.armor === 0 && undone.size === 3 && undone.th === 9 && J(undone.mp) === '[7,7]' && J(undone.sp) === '[3,3]' && undone.cardId === null && J(undone.body) === J(Z),
    '撤销绑定：名字、生命、装甲、护甲、尺寸、死阈、法力 / 精神全部回到绑定前，卡片也从卡库移除');
  await page.click('#btn-redo');
  await frames();
  const redone = await snap(undoId);
  check(redone.name === '特种潜艇“穗积”' && redone.armor === 400 && redone.size === 7 && redone.th === 0 && J(redone.hp) === '[400,400]' && J(redone.armorRes) === '[5,4,4,4,4,4,4,0,0]',
    '重做绑定：重新套用载具卡的生命 400、装甲 400、尺寸 7、死阈 0 和装甲附带抗性');

  // ---------------------------------------------------------------
  step('持久化、旧工程归一化与角色卡库标记');
  const round = await ev(id => {
    const A = __tmw, S = A.Schema, q = S.normalize(S.deserialize(JSON.parse(JSON.stringify(S.serialize(A.project())))));
    const t = q.scenes.find(s => s.id === q.activeSceneId).tokens.find(x => x.id === id), c = q.cards[t.cardId];
    return { armor: t.data.armorCurrent, ar: t.data.armorResistances.physical, body: t.data.resPhysical, th: t.data.deathThreshold, size: t.base.sizeCells, mp: t.data.mpMax,
      card: { vehicle: c.vehicle, armor: c.armor, size: c.size, ar: c.armorResistances.physical, shield: c.shield, shieldRes: c.shieldResistances.physical } };
  }, undoId);
  check(round.armor === 400 && round.ar === 5 && round.body === 5 && round.th === 0 && round.size === 7 && round.mp === null
    && round.card.vehicle === true && round.card.armor === 400 && round.card.size === 7 && round.card.ar === 5 && round.card.shield === null && round.card.shieldRes === 0,
    '工程序列化 → 反序列化 → 归一化保留装甲余额、附带抗性、本体护甲、死阈、尺寸，以及卡库条目上的载具标记 / 装甲值 / 尺寸 / 附带抗性');
  const legacy = await ev(() => {
    const S = __tmw.Schema;
    const text = '旧载具\n分类：地面载具，驾驶类\n尺寸：2x3（体型3）\n护甲：4（装甲耗尽后下降1）\n闪避：17+需求技能溢出值/3\n生命值：40+20装甲';
    const p = S.newProject('旧工程');
    p.cards.card_old = { id: 'card_old', name: '旧载具', text: text, maxHp: 60, maxMp: null, maxSp: null, evasion: null, resistances: S.defaultResistances(), createdAt: '', updatedAt: '' };
    const t = S.newToken({ name: '旧载具', x: 64, y: 64 }); t.cardId = 'card_old'; p.scenes[0].tokens.push(t);
    const q = S.normalize(JSON.parse(JSON.stringify(p)));
    const qt = q.scenes[0].tokens[0], qc = q.cards.card_old;
    return { hp: qt.data.hpMax, armor: qt.data.armorCurrent, evasion: qt.data.evasion, th: qt.data.deathThreshold, body: qt.data.resPhysical,
      card: { vehicle: qc.vehicle, armor: qc.armor, size: qc.size, ar: qc.armorResistances.physical, hp: qc.maxHp, ev: qc.evasion } };
  });
  check(legacy.hp === null && legacy.armor === 0 && legacy.evasion === null && legacy.th === null && legacy.body === 0
    && legacy.card.vehicle === true && legacy.card.armor === 20 && legacy.card.size === 3 && legacy.card.ar === 1 && legacy.card.hp === 40 && legacy.card.ev === 17,
    '旧工程的卡库条目没有新字段时，归一化从原文补出载具标记、装甲值 20、尺寸 3、附带抗性 1，并刷新已缓存的生命 40 / 回避 17；棋子本身不被静默改写');
  await page.locator('#btn-open-cards').click();
  const libRow = page.locator('#card-library .card-row', { hasText: '鬼火飞车' });
  const plainRow = page.locator('#card-library .card-row', { hasText: '普通人' });
  const vehicleCards = await ev(() => Object.keys(__tmw.project().cards).filter(k => __tmw.project().cards[k].vehicle).length);
  check((await libRow.count()) === 1 && (await libRow.locator('.card-row-tag').innerText()) === '载具' && (await plainRow.locator('.card-row-tag').count()) === 0
    && vehicleCards === 6 && (await page.locator('#card-library .card-row-tag').count()) === 6,
    '角色卡库列表给载具卡标上“载具”，角色卡不标');
  await libRow.locator('button:text-is("编辑")').click();
  const editorHint = await ev(() => Array.from(document.querySelectorAll('#modal-root .small-text')).map(e => e.innerText).join('\n'));
  check(/识别为载具卡/.test(editorHint) && /识别到最大生命值 30、回避值 19、抗性 物理 3、装甲值 5/.test(editorHint) && /保存后若卡名或数值有变化/.test(editorHint),
    '编辑共享卡对话框同样实时提示载具卡与识别到的各项');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await frames();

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
