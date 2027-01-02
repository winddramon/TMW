// 数据模型与版本：工程 / 场景 / 形状 / 棋子 / 迷雾。
// 所有对象都有稳定 ID；扩展数据统一放在各对象的 ext 字段中。
// 棋子数据分为 base（基础与位置）、data（规则无关的字段值）、display（显示开关）三部分。
const Schema = App.Schema = {};

Schema.FORMAT = 'tabletop-map-workbench';
Schema.VERSION = 2;   // v2：角色卡从棋子内嵌改为工程级 cards 卡库 + 棋子 cardId 引用

// 导入 / 恢复时的资源上限：超出即在 Schema.validate 里拒绝（导入和恢复都会报明确原因）。
// 集中放在这里便于调整；测试里可以临时改小再恢复。只约束文件里带来的数据，
// 界面上改地图尺寸 / 网格 / 迷雾格尺寸时的运行时尺寸仍不设上限（见交接文档“已知限制”）。
Schema.LIMITS = {
  fogCells: 64000000,             // 迷雾 cols × rows 上限（8192 × 8192）；base64 迷雾数据按换算后的字节数同限
  assetChars: 110 * 1024 * 1024,  // 素材 dataUrl 字符数上限（对应 80 MB 图片上限）
  templateCells: 1600,            // 自定义模板占格数上限（40 × 40）
  templateDim: 40,                // 自定义模板 cols / rows 上限
  cardChars: 1024 * 1024,         // 角色卡原文字符数上限（1 MB）
  imageDim: 32767,                // 地图与素材的 w / h 上限
  sceneCells: 100000,             // 场景 size.cols / size.rows 上限
  shapeTextChars: 200             // 形状文字（text.value）字符数上限
};

// 形状文字：逐个实例保存，不写进模板。
//   value  文本（最多 200 字，Enter 换行）
//   size   字号上限（100% 缩放下的像素）：0 = 自动（按文本框尽量放大），其余是固定档位
//   color  'auto' = 按填充色取黑或白；也可以是 #rrggbb
Schema.SHAPE_TEXT_SIZES = [10, 12, 14, 16, 20, 24, 32, 48];
Schema.defaultShapeText = function () { return { value: '', size: 0, color: 'auto' }; };
// 线条样式：颜色、粗细（1–12，与形状边框同范围）、两端箭头。默认与形状边框一致（红色、2 像素）。
Schema.LINE_WIDTH_MIN = 1;
Schema.LINE_WIDTH_MAX = 12;
Schema.defaultLineStyle = function () { return { color: '#e74c3c', width: 2, arrowStart: false, arrowEnd: false }; };
// 形状库“线条”分组的三个预设：只决定新画线条的两端箭头
Schema.LINE_PRESETS = {
  none: { label: '直线', arrowStart: false, arrowEnd: false },
  end: { label: '单向箭头', arrowStart: false, arrowEnd: true },
  both: { label: '双向箭头', arrowStart: true, arrowEnd: true }
};

// 九种伤害类型与抗性字段：顺序就是数据表抗性组、右侧面板和伤害类型选项的顺序。
// short 用于窄表头，id 用于伤害判定时取对应抗性，field 是棋子 data 上的稳定字段名。
Schema.RESISTANCE_TYPES = [
  { id: 'physical', label: '物理', short: '甲', field: 'resPhysical' },
  { id: 'magic', label: '法术', short: '法', field: 'resMagic' },
  { id: 'fire', label: '火焰', short: '火', field: 'resFire' },
  { id: 'cold', label: '寒冷', short: '冰', field: 'resCold' },
  { id: 'lightning', label: '雷电', short: '雷', field: 'resLightning' },
  { id: 'radiant', label: '光耀', short: '光', field: 'resRadiant' },
  { id: 'necrotic', label: '暗蚀', short: '暗', field: 'resNecrotic' },
  { id: 'acid', label: '酸', short: '酸', field: 'resAcid' },
  { id: 'poison', label: '毒', short: '毒', field: 'resPoison' }
];
Schema.RESISTANCE_TYPE_MAP = {};
Schema.RESISTANCE_TYPES.forEach(function (t) { Schema.RESISTANCE_TYPE_MAP[t.id] = t; });
// 伤害工具“类型”的默认选项（物理 / 甲）。类型下拉没有空项，状态里出现空值或非法值时也回到这一项。
Schema.DEFAULT_DAMAGE_TYPE = 'physical';
Schema.defaultResistances = function () {
  const out = {};
  Schema.RESISTANCE_TYPES.forEach(function (t) { out[t.id] = 0; });
  return out;
};
Schema.sameResistances = function (a, b) {
  return Schema.RESISTANCE_TYPES.every(function (t) {
    return (a && U.isNum(a[t.id]) ? a[t.id] : 0) === (b && U.isNum(b[t.id]) ? b[t.id] : 0);
  });
};

// 护盾 / 装甲：没有最大值的独立伤害缓冲池。余额为正时提供手动设置的九项附带抗性；
// 余额归零即清除全部附带抗性，重新获得时从空白开始。顺序也是伤害抵扣顺序：先护盾，再装甲。
Schema.POOL_TYPES = [
  { id: 'shield', label: '护盾', field: 'shieldCurrent', resField: 'shieldResistances' },
  { id: 'armor', label: '装甲', field: 'armorCurrent', resField: 'armorResistances' }
];
Schema.POOL_TYPE_MAP = {};
Schema.POOL_TYPES.forEach(function (p) { Schema.POOL_TYPE_MAP[p.id] = p; });
Schema.defaultPoolResistances = function () { return Schema.defaultResistances(); };
// 缺失 / 非数字的类型按 0；有限小数四舍五入，超出安全整数范围或非有限值归 0。
Schema.normalizePoolResistanceValue = function (v) {
  if (!U.isNum(v)) return 0;
  const n = Math.round(v);
  return Number.isSafeInteger(n) ? n : 0;
};
Schema.normalizePoolResistances = function (v) {
  const out = Schema.defaultPoolResistances();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  Schema.RESISTANCE_TYPES.forEach(function (t) { out[t.id] = Schema.normalizePoolResistanceValue(v[t.id]); });
  return out;
};
Schema.poolActive = function (token, poolId) {
  const def = Schema.POOL_TYPE_MAP[poolId];
  const value = token && token.data && def ? token.data[def.field] : 0;
  return Number.isSafeInteger(value) && value > 0;
};
// 有效抗性 = 本体抗性 + 所有有效池的附带抗性，按有符号整数相加。
// 附带抗性只加进伤害类型对应的项，不会改变本体字段，也不在归零之外的时候自动消失。
Schema.effectiveResistances = function (token) {
  const out = Schema.defaultResistances();
  const data = token && token.data || {};
  Schema.RESISTANCE_TYPES.forEach(function (t) {
    const base = U.isNum(data[t.field]) ? Math.round(data[t.field]) : 0;
    out[t.id] = Number.isSafeInteger(base) ? base : 0;
  });
  Schema.POOL_TYPES.forEach(function (p) {
    if (!Schema.poolActive(token, p.id)) return;
    const bonus = Schema.normalizePoolResistances(data[p.resField]);
    Schema.RESISTANCE_TYPES.forEach(function (t) { out[t.id] += bonus[t.id]; });
  });
  return out;
};
Schema.effectiveResistance = function (token, typeId) {
  const value = Schema.effectiveResistances(token)[typeId];
  return U.isNum(value) ? value : 0;
};
// 伤害工具的“忽视抗性”：只在本次判定的减法里削减对应类型的正抗性，不改棋子数据。
// 结果最低为 0：原本没有抗性、抗性已被降到 0 时不会继续减成负数；负抗性（弱点）原样保留，
// 不会因为“忽视抗性”反而被减得更负（未填忽视值时也原样返回，保持既有的有符号抗性规则）。
Schema.resistanceAfterIgnore = function (resistance, ignoreResistance) {
  const base = U.isNum(resistance) ? resistance : 0;
  const ignore = U.isNum(ignoreResistance) && ignoreResistance > 0 ? ignoreResistance : 0;
  if (ignore <= 0 || base <= 0) return base;
  return Math.max(0, base - ignore);
};

// ---------- 伤害倍率（v1.3.2） ----------
// 倍率是正数、最多两位小数，按百分之一为单位的整数校验和保存，避免浮点误差。
// 一次伤害可以同时有攻击倍率（抗性前）和防御倍率（抗性后）；两者都只乘伤害值，不乘抗性或护盾 / 装甲余额。
// 小数每次乘法后取整：floor 向下、ceil 向上。倍率本身只留在伤害工具会话和未结算的队列快照里，不是棋子的常驻属性。
Schema.DAMAGE_MULTIPLIER_DEFAULT_HUNDREDTHS = 100;
Schema.DAMAGE_ROUNDING_DEFAULT = 'floor';
Schema.damageMultiplierHundredths = function (value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const scaled = value * 100;
  const hundredths = Math.round(scaled);
  if (!Number.isSafeInteger(hundredths) || hundredths <= 0) return null;
  if (Math.abs(scaled - hundredths) > 1e-7 * Math.max(1, Math.abs(scaled))) return null;
  return hundredths;
};
// 伤害加成参数归一化：省略整个 scale 视为 ×1 / ×1 / 向下（兼容旧调用）；
// 但对象里显式传入的 null、0、负数、超过两位小数等非法值必须拒绝，不能悄悄回退成 ×1。
// 返回 { attackHundredths, defenseHundredths, rounding }；非法返回 null。
Schema.normalizeDamageScale = function (scale) {
  if (scale === undefined || scale === null) {
    return { attackHundredths: 100, defenseHundredths: 100, rounding: 'floor' };
  }
  if (!scale || typeof scale !== 'object' || Array.isArray(scale)) return null;
  const attack = scale.attack === undefined ? 1 : scale.attack;
  const defense = scale.defense === undefined ? 1 : scale.defense;
  const rounding = scale.rounding === undefined ? 'floor' : scale.rounding;
  if (rounding !== 'floor' && rounding !== 'ceil') return null;
  const attackHundredths = Schema.damageMultiplierHundredths(attack);
  const defenseHundredths = Schema.damageMultiplierHundredths(defense);
  if (attackHundredths === null || defenseHundredths === null) return null;
  return { attackHundredths: attackHundredths, defenseHundredths: defenseHundredths, rounding: rounding };
};
// 整数伤害乘以用百分数表示的倍率，并按固定方向取整；结果不是安全整数时返回 null。
// 使用 BigInt 完成整数乘除，避免 0.29 × 100 之类的二进制浮点误差导致向下 / 向上取整差 1。
Schema.scaleDamageAmount = function (amount, hundredths, rounding) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(hundredths) || hundredths <= 0) return null;
  if (rounding === undefined || rounding === null) rounding = 'floor';
  if (rounding !== 'floor' && rounding !== 'ceil') return null;
  const product = BigInt(amount) * BigInt(hundredths);
  const rounded = rounding === 'ceil' ? (product + 99n) / 100n : product / 100n;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(rounded);
};
// 对一枚棋子按既定顺序算出一次伤害的完整结果：
// 攻击倍率 → 取整 → 有效抗性（含忽视）→ 下限 0 → 防御倍率 → 取整。
Schema.damageWithScale = function (token, damageValue, damageTypes, ignoreResistance, scale) {
  if (!scale) return null;
  const attackDamage = Schema.scaleDamageAmount(damageValue, scale.attackHundredths, scale.rounding);
  if (attackDamage === null) return null;
  const resist = Schema.damageResistance(token, damageTypes, ignoreResistance);
  const afterResistance = Math.max(0, attackDamage - resist);
  const net = Schema.scaleDamageAmount(afterResistance, scale.defenseHundredths, scale.rounding);
  if (net === null) return null;
  return { attackDamage: attackDamage, resist: resist, afterResistance: afterResistance, net: net };
};
// 队列项里只把非默认倍率 / 取整保存为可选字段，旧版 { value, types, ignore } 保持原样可读。
Schema.damageQueueEntryScale = function (entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  return Schema.normalizeDamageScale({
    attack: entry.attackMultiplier === undefined ? 1 : entry.attackMultiplier,
    defense: entry.defenseMultiplier === undefined ? 1 : entry.defenseMultiplier,
    rounding: entry.rounding === undefined ? 'floor' : entry.rounding
  });
};

// ---------- 伤害队列（v1.3.0；v1.3.2 加入倍率快照） ----------
// 首条伤害沿用 data.damageMark：点击判定时就按当时抗性算好净值并冻结，处理时不再应用抗性。
// 之后的伤害不覆盖首条，而是把“原始伤害值 + 伤害类型 + 本次忽视抗性”追加进 data.damageQueue，
// 抗性留到“处理伤害”时逐条重算：前一条结算后池余额与附带抗性可能已经变化。
// v1.3.2 起队列项还带上本次提交时的非默认攻击 / 防御倍率与取整方式，处理前改工具条参数不影响已入队伤害。
Schema.DAMAGE_QUEUE_MAX = 10;
// 一条队列项归一化为 { value, types, ignore }，倍率非默认时再带
// attackMultiplier / defenseMultiplier / rounding；任一项非法则整条丢弃（返回 null）。
Schema.normalizeDamageQueueEntry = function (v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (!Number.isSafeInteger(v.value) || v.value < 0) return null;
  const types = Array.isArray(v.types) ? v.types.filter(function (id) { return typeof id === 'string' && !!Schema.RESISTANCE_TYPE_MAP[id]; }) : [];
  if (types.length < 1 || types.length > 2 || new Set(types).size !== types.length) return null;
  const ignore = v.ignore === undefined || v.ignore === null ? 0 : v.ignore;
  if (!Number.isSafeInteger(ignore) || ignore < 0) return null;
  const scale = Schema.damageQueueEntryScale(v);
  if (!scale) return null;
  const out = { value: v.value, types: types, ignore: ignore };
  const attack = v.attackMultiplier === undefined ? 100 : scale.attackHundredths;
  const defense = v.defenseMultiplier === undefined ? 100 : scale.defenseHundredths;
  if (attack !== 100) out.attackMultiplier = attack / 100;
  if (defense !== 100) out.defenseMultiplier = defense / 100;
  // 只有带小数的倍率才有取整动作；两侧都是整数倍率时丢弃无意义的取整标记，保持旧队列形状。
  if (scale.rounding !== 'floor' && (attack % 100 !== 0 || defense % 100 !== 0)) out.rounding = scale.rounding;
  return out;
};
// 队列归一化：丢弃非法项；超过上限时只保留最早的 DAMAGE_QUEUE_MAX 条（数组顺序就是结算顺序）。
Schema.normalizeDamageQueue = function (v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  v.forEach(function (item) {
    if (out.length >= Schema.DAMAGE_QUEUE_MAX) return;
    const entry = Schema.normalizeDamageQueueEntry(item);
    if (entry) out.push(entry);
  });
  return out;
};
Schema.damageQueueOf = function (token) {
  const queue = token && token.data ? token.data.damageQueue : null;
  return Array.isArray(queue) ? queue : [];
};
// 一次伤害的有效抗性：每种类型先取“本体 + 有效池附带”的总和并应用本次忽视抗性，再取较小者（对受击者更不利）。
// 判定写首条与结算队列项共用这一条公式，只是读取抗性的时机不同。
Schema.damageResistance = function (token, damageTypes, ignoreResistance) {
  const ignore = U.isNum(ignoreResistance) && ignoreResistance > 0 ? ignoreResistance : 0;
  let resist = Infinity;
  (Array.isArray(damageTypes) ? damageTypes : []).forEach(function (id) {
    const value = Schema.resistanceAfterIgnore(Schema.effectiveResistance(token, id), ignore);
    if (value < resist) resist = value;
  });
  return Number.isFinite(resist) ? resist : 0;
};
// 抗性之后的待处理总伤害：最低为 0；负抗性（弱点）会把净值抬到高于原始伤害。
Schema.netDamage = function (token, damageValue, damageTypes, ignoreResistance) {
  return Math.max(0, damageValue - Schema.damageResistance(token, damageTypes, ignoreResistance));
};

// 棋子字段注册表：字段有稳定 ID，界面名称只是显示用。
// 后续规则模块可以在这里登记新字段，表格和右侧面板会自动出现对应控件。
Schema.FIELDS = [
  // width 是扩展字段通用的像素宽度；tableWidth 是数据表里可伸缩的列宽（百分比）。
  // short 是数据表表头的缩写：右侧面板仍显示完整中文名称，表头用 HP / MHP、MP / MMP、SP / MSP 节省宽度。
  // tableGroup: 'mana' 的四列在数据表里默认折叠，由第一行的“展开 MP / SP 列”按钮手动展开；
  // 字段本身、右侧面板、角色卡识别、工程存储与导出都不受影响。
  { id: 'name', label: '名称', type: 'text', group: 'base', width: 150, tableWidth: '11.2%' },
  { id: 'initiative', label: '先攻值', short: '先攻', type: 'number', group: 'data', width: 80, tableWidth: '4.7%' },
  { id: 'hpCurrent', label: '当前生命值', short: 'HP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%' },
  { id: 'hpMax', label: '最大生命值', short: 'MHP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%' },
  // 护盾 / 装甲默认始终可见：只显示当前余额，没有最大值。附带抗性在右侧面板的独立区域设置。
  { id: 'shieldCurrent', label: '护盾值', short: '盾', type: 'number', group: 'data', width: 76, tableWidth: '4.7%', integer: true, defaultValue: 0, poolId: 'shield' },
  { id: 'armorCurrent', label: '装甲值', short: '装', type: 'number', group: 'data', width: 76, tableWidth: '4.7%', integer: true, defaultValue: 0, poolId: 'armor' },
  { id: 'mpCurrent', label: '当前法力值', short: 'MP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%', tableGroup: 'mana' },
  { id: 'mpMax', label: '最大法力值', short: 'MMP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%', tableGroup: 'mana' },
  { id: 'spCurrent', label: '当前精神值', short: 'SP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%', tableGroup: 'mana' },
  { id: 'spMax', label: '最大精神值', short: 'MSP', type: 'number', group: 'data', width: 88, tableWidth: '4.7%', tableGroup: 'mana' },
  // 回避是每枚棋子当前使用的值：绑定 / 重设角色卡时读取，之后可单独手动覆盖。integer 表示只保存整数。
  { id: 'evasion', label: '回避', type: 'number', group: 'data', width: 88, tableWidth: '4.7%', integer: true },
  // 抗性组默认在数据表里折叠，由第一行“展开抗性列”按钮手动展开；右侧面板、存储和导出始终包含。
  // defaultValue: 0 表示空白 / 缺失都归一化为无修正，负整数按原值保存（弱点）。
  { id: 'resPhysical', label: '物理抗性', short: '甲', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resMagic', label: '法术抗性', short: '法', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resFire', label: '火焰抗性', short: '火', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resCold', label: '寒冷抗性', short: '冰', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resLightning', label: '雷电抗性', short: '雷', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resRadiant', label: '光耀抗性', short: '光', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resNecrotic', label: '暗蚀抗性', short: '暗', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resAcid', label: '酸抗性', short: '酸', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'resPoison', label: '毒抗性', short: '毒', type: 'number', group: 'data', width: 76, tableWidth: '3.4%', integer: true, tableGroup: 'resistance', defaultValue: 0 },
  { id: 'status', label: '状态/备注', type: 'text', group: 'data', width: 180, tableWidth: '14.5%' }
];
// 先攻顺序（token.data.initiativeOrder）是程序内部的排序结果：由“按先攻值排序”和上下移按钮维护，
// 依赖它决定表格顺序，但不再作为可编辑字段出现在字段注册表、数据表列和右侧面板里。
Schema.FIELD_MAP = {};
Schema.registerField = function (def) {
  if (!def || !def.id || Schema.FIELD_MAP[def.id]) return;
  Schema.FIELDS.push(def);
  Schema.FIELD_MAP[def.id] = def;
  // 给当前工程里已有的棋子补上默认值；这只是结构补齐，不进入编辑历史
  const p = App.state && App.state.project;
  if (!p) return;
  const group = def.group === 'base' ? 'base' : 'data';
  p.scenes.forEach(function (s) {
    s.tokens.forEach(function (t) {
      if (t[group] && t[group][def.id] === undefined) t[group][def.id] = def.type === 'number' ? null : '';
    });
  });
};
Schema.FIELDS.forEach(function (f) { Schema.FIELD_MAP[f.id] = f; });

Schema.getField = function (token, id) {
  const f = Schema.FIELD_MAP[id];
  if (!f) return undefined;
  return f.group === 'base' ? token.base[id] : token.data[id];
};
Schema.setField = function (token, id, value) {
  const f = Schema.FIELD_MAP[id];
  if (!f) return;
  if (f.group === 'base') token.base[id] = value; else token.data[id] = value;
};
Schema.fieldPath = function (sceneId, tokenId, fieldId) {
  const f = Schema.FIELD_MAP[fieldId];
  return ['scene:' + sceneId, 'token:' + tokenId, f.group === 'base' ? 'base' : 'data', fieldId];
};

Schema.TOKEN_COLORS = ['#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#9b59b6', '#e84393', '#7f8c8d', '#16a085'];

// 地图尺寸（单位：格）与棋子尺寸的范围。地图尺寸上限暂定 50×50，改这两个常量即可。
Schema.MAP_MIN = 3; Schema.MAP_MAX = 50;
Schema.TOKEN_SIZE_MIN = 1; Schema.TOKEN_SIZE_MAX = 5;
// 棋子外形：圆形、方形、切角方形
Schema.TOKEN_SHAPES = [
  { id: 'circle', label: '圆形' },
  { id: 'square', label: '方形' },
  { id: 'cut', label: '切角方形' }
];
Schema.defaultSize = function () { return { cols: 25, rows: 19, auto: true }; };
// 按图片像素尺寸折算成格数（向上取整，不裁掉图片内容）
Schema.sizeForImage = function (w, h, gridSize) {
  return { cols: Math.max(Schema.MAP_MIN, Math.ceil(w / gridSize)), rows: Math.max(Schema.MAP_MIN, Math.ceil(h / gridSize)) };
};
Schema.normalizeSize = function (size, map, gridSize) {
  if (!size || typeof size !== 'object' || !U.isNum(size.cols) || !U.isNum(size.rows)) {
    if (map) { const fit = Schema.sizeForImage(map.w, map.h, gridSize); return { cols: fit.cols, rows: fit.rows, auto: true }; }
    return Schema.defaultSize();
  }
  return { cols: Math.max(1, Math.round(size.cols)), rows: Math.max(1, Math.round(size.rows)), auto: !!size.auto };
};
// 棋子边缘颜色的默认值：纯色棋子取填充色的深色，图片棋子取白色
Schema.defaultTokenEdge = function (base) { return base.assetId ? '#ffffff' : U.shade(base.color, -0.35); };

// ---------- 阵营 ----------
// 阵营表存在工程级 project.factions 里，棋子只保存阵营 id（token.data.faction），不保存名称，
// 所以改阵营名不需要碰任何棋子。四个内置阵营用固定 id、不能删除，只能改名；
// 新增阵营的外形和边缘颜色固定与“无”相同。shape / borderColor 是该阵营的默认外观：
// 修改棋子阵营时一起写入 base.shape / base.borderColor，填充颜色 base.color 永远不动。
Schema.FACTION_BUILTINS = [
  { id: 'fac_none', name: '无', shape: 'square', borderColor: '#7f8c8d' },
  { id: 'fac_ally', name: '盟友', shape: 'circle', borderColor: '#3498db' },
  { id: 'fac_enemy', name: '敌人', shape: 'cut', borderColor: '#e74c3c' },
  { id: 'fac_third', name: '第三方', shape: 'cut', borderColor: '#f1c40f' }
];
Schema.DEFAULT_FACTION_ID = 'fac_none';   // 新棋子和旧工程缺字段时使用的默认阵营
Schema.ENEMY_FACTION_ID = 'fac_enemy';    // 伤害工具“目标阵营”的默认选择：内置阵营，固定 id、不能删除
Schema.FACTION_NAME_MAX = 20;             // 阵营名称最多字数
Schema.NEW_FACTION_APPEARANCE = { shape: 'square', borderColor: '#7f8c8d' };
Schema.isFactionShape = function (shape) {
  return Schema.TOKEN_SHAPES.some(function (sh) { return sh.id === shape; });
};
// 新棋子没有工程上下文时的外观：内置阵营取自己的预设，其余按新增阵营的预设。
Schema.factionLookOf = function (factionId) {
  const b = Schema.FACTION_BUILTINS.find(function (f) { return f.id === factionId; });
  return b ? { shape: b.shape, borderColor: b.borderColor }
    : { shape: Schema.NEW_FACTION_APPEARANCE.shape, borderColor: Schema.NEW_FACTION_APPEARANCE.borderColor };
};
Schema.defaultFactions = function () {
  const out = {};
  Schema.FACTION_BUILTINS.forEach(function (f) {
    out[f.id] = { id: f.id, name: f.name, shape: f.shape, borderColor: f.borderColor, builtin: true };
  });
  return out;
};
Schema.factionOf = function (p, id) {
  if (!p || !p.factions || typeof id !== 'string' || !id || !Object.prototype.hasOwnProperty.call(p.factions, id)) return null;
  return p.factions[id] || null;
};
// 棋子当前生效的阵营 id：字段缺失或指向已不存在的阵营（例如撤销了“新增阵营”）时按默认阵营“无”处理。
Schema.tokenFactionId = function (p, token) {
  const id = token && token.data ? token.data.faction : null;
  return Schema.factionOf(p, id) ? id : Schema.DEFAULT_FACTION_ID;
};
// 展示顺序：内置阵营按固定顺序在前，其余按加入顺序。
Schema.factionList = function (p) {
  const table = p && p.factions && typeof p.factions === 'object' ? p.factions : {};
  const out = [], seen = new Set();
  Schema.FACTION_BUILTINS.forEach(function (b) { if (table[b.id]) { out.push(table[b.id]); seen.add(b.id); } });
  Object.keys(table).forEach(function (k) { if (!seen.has(k) && table[k]) { out.push(table[k]); seen.add(k); } });
  return out;
};
// 名称校验：去首尾空白后不能为空、不能超过 FACTION_NAME_MAX 个字、不能和别的阵营重名（英文不区分大小写）。
Schema.checkFactionName = function (p, name, exceptId) {
  const s = String(name === null || name === undefined ? '' : name).trim();
  if (!s) return { ok: false, reason: 'empty', name: '' };
  if (Array.from(s).length > Schema.FACTION_NAME_MAX) return { ok: false, reason: 'too-long', name: s };
  const lower = s.toLowerCase();
  if (Schema.factionList(p).some(function (f) { return f.id !== exceptId && String(f.name).toLowerCase() === lower; })) {
    return { ok: false, reason: 'duplicate', name: s };
  }
  return { ok: true, name: s };
};
// 归一化阵营表：四个内置阵营始终存在（不能删除），其余条目结构损坏时丢弃；名称、形状、颜色非法时回退。
Schema.normalizeFactions = function (p) {
  const src = p.factions && typeof p.factions === 'object' && !Array.isArray(p.factions) ? p.factions : {};
  const out = {}, used = new Set();
  const uniqueName = function (name) {
    let n = name, i = 2;
    while (used.has(n.toLowerCase())) { n = name + ' ' + i; i++; }
    used.add(n.toLowerCase());
    return n;
  };
  const put = function (id, fallback) {
    const raw = src[id];
    const base = fallback || Schema.NEW_FACTION_APPEARANCE;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (fallback) out[id] = { id: id, name: uniqueName(fallback.name), shape: fallback.shape, borderColor: fallback.borderColor, builtin: true };
      return;
    }
    let name = String(raw.name === null || raw.name === undefined ? '' : raw.name).trim().replace(/\s+/g, ' ');
    if (!name) name = fallback ? fallback.name : '新阵营';
    name = Array.from(name).slice(0, Schema.FACTION_NAME_MAX).join('');
    out[id] = {
      id: id, name: uniqueName(name),
      shape: Schema.isFactionShape(raw.shape) ? raw.shape : base.shape,
      borderColor: /^#[0-9a-f]{6}$/i.test(raw.borderColor) ? raw.borderColor : base.borderColor,
      builtin: !!fallback
    };
  };
  Schema.FACTION_BUILTINS.forEach(function (b) { put(b.id, b); });
  Object.keys(src).forEach(function (k) { if (k && !out[k]) put(k, null); });
  p.factions = out;
  return out;
};
// 某阵营在各场景的使用情况：[{ sceneId, sceneName, count }]
Schema.factionUsage = function (p, factionId) {
  const list = [];
  if (!p || !Array.isArray(p.scenes)) return list;
  p.scenes.forEach(function (s) {
    const n = (s.tokens || []).filter(function (t) { return t && Schema.tokenFactionId(p, t) === factionId; }).length;
    if (n) list.push({ sceneId: s.id, sceneName: s.name, count: n });
  });
  return list;
};
Schema.factionUseCount = function (p, factionId) {
  return Schema.factionUsage(p, factionId).reduce(function (n, u) { return n + u.count; }, 0);
};

// ---------- 回合 / 轮次追踪（战斗进度） ----------
// 战斗进度存在场景级 scene.combat 里：随工程保存、导出、导入，但不进入撤销历史，也不改动任何棋子数据。
// 轮（round）：第 1 轮、第 2 轮……所有参战棋子按先攻顺序各走完一次回合算一轮；
// 突袭轮（surprise）：开战前给某个阵营额外加的一轮，不占用轮次编号，按添加先后排列，每个阵营最多一次；
// 回合（turn）：某枚棋子的回合，分 turn-start / turn-process / turn-end 三个阶段；
// 每一轮（突袭轮同样）以 round-start 提示开始、以 round-end 提示结束。
// rounds 是每一轮的标记栈：最后一项是当前轮的 acted（本轮已经行动过的棋子 id）和
// entered（本轮已经进入过回合的棋子 id），前面各项是前几轮的快照，只在用“上一位”跨轮回退时弹回，
// 让回退后看到的标记和轮次保持一致。
Schema.COMBAT_STEPS = ['round-start', 'turn-start', 'turn-process', 'turn-end', 'round-end'];
Schema.COMBAT_TURN_STEPS = ['turn-start', 'turn-process', 'turn-end'];
Schema.COMBAT_ROUND_MAX = 9999;   // 轮次编号上限
Schema.COMBAT_LIST_MAX = 5000;    // acted / entered / surprise 列表的长度上限（防御异常数据）
Schema.COMBAT_ROUNDS_MAX = 50;    // 标记栈最多保留多少轮（供“上一位”跨轮回退）
Schema.newCombat = function () {
  return { active: false, round: 0, surpriseIndex: -1, step: 'idle', tokenId: null,
    rounds: [{ acted: [], entered: [] }], surprise: [] };
};
// 归一化战斗进度：结构损坏或未开始时回到初始值；突袭轮只保留工程阵营表里存在的阵营 id；
// 进行中但轮次 / 阶段 / 突袭轮下标不自洽时修正为可继续的状态。
Schema.normalizeCombat = function (raw, p) {
  const out = Schema.newCombat();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const idList = function (v, keep) {
    const seen = new Set(), list = [];
    if (Array.isArray(v)) v.forEach(function (id) {
      if (typeof id !== 'string' || !id || seen.has(id) || list.length >= Schema.COMBAT_LIST_MAX) return;
      if (keep && !keep(id)) return;
      seen.add(id); list.push(id);
    });
    return list;
  };
  out.surprise = idList(raw.surprise, function (id) { return !!Schema.factionOf(p, id); });
  const rounds = [];
  if (Array.isArray(raw.rounds)) raw.rounds.forEach(function (r) {
    if (rounds.length >= Schema.COMBAT_ROUNDS_MAX) return;
    rounds.push({ acted: idList(r && r.acted), entered: idList(r && r.entered) });
  });
  out.rounds = rounds.length ? rounds : [{ acted: [], entered: [] }];
  out.active = raw.active === true;
  if (!out.active) return out;   // 未开始：其余字段保持初始值
  out.step = Schema.COMBAT_STEPS.indexOf(raw.step) >= 0 ? raw.step : 'round-start';
  out.round = U.int(raw.round, 0, Schema.COMBAT_ROUND_MAX, 0);
  const si = Number.isInteger(raw.surpriseIndex) ? raw.surpriseIndex : -1;
  out.surpriseIndex = si >= 0 && si < out.surprise.length ? si : -1;
  if (out.surpriseIndex < 0 && out.round < 1) out.round = 1;
  if (Schema.COMBAT_TURN_STEPS.indexOf(out.step) >= 0 && typeof raw.tokenId === 'string' && raw.tokenId) out.tokenId = raw.tokenId;
  return out;
};

// ---------- 角色卡 ----------
// 角色卡是纯文本，统一存在工程级卡库 project.cards 里；棋子只保存 cardId 引用和各自的绑定时间，
// 复制 / 粘贴 / 复制场景只复制引用，共享同一张卡（修改其一需要显式编辑共享卡或给该棋子更换新卡）。
// cardInfo 从文本里读出名字（第一行非空文字，去掉 Markdown 标记）、最大生命值 / 最大法力值 / 最大精神值、回避、
// 九项本体抗性，以及护盾 / 装甲两个池的数值与附带抗性；格式不统一时尽量识别。
// HP 可写生命值 / 生命 / 体力，MP 可写法力值 / 法力，SP 可写精神值 / 精神。
// 卡文里有“分类：…载具…”行时按载具卡解析：生命值行里的“A+B装甲”拆成生命 A、装甲值 B，回避取公式里的基础值，
// 法力 / 精神不适用，死阈为 0（生命值降到 0 即击毁），尺寸取最大边长。
Schema.cardNameOf = function (lines) {
  for (const raw of lines) {
    let s = raw.replace(/[\u00a0\u3000\t]/g, ' ').trim();
    if (!s || /^[-*_]{3,}$/.test(s.replace(/\s/g, ''))) continue;                                   // 空行、水平线
    s = s.replace(/^#{1,6}\s*/, '').replace(/\s*#+\s*$/, '');                                      // 标题
    s = s.replace(/^(?:>\s*)+/, '');                                                                // 引用
    s = s.replace(/^(?:[-*+]|\d+[.)])\s+/, '');                                                     // 列表
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');        // 图片、链接
    s = s.replace(/(\*\*|__|~~|`+|\*|_)(.+?)\1/g, '$2');                                           // 成对的强调、行内代码
    s = s.replace(/<\/?[A-Za-z][^>]*>/g, '');                                                      // HTML 标签
    s = s.trim();
    if (s) return s.slice(0, 60);
  }
  return '';
};
// 角色卡上的三类数值标签。既可以单独成行（HP 45 / 法力值 20），也可以写在同一行（HP45 MP10 SP5）。
// “最大”前缀可省略；法力值、法力（以及魔力的常见写法）视为 MP，精神值 / 精神视为 SP。
const CARD_STAT_SOURCE = '(?:最大)?(?:HP|MP|SP|生命值|生命|体力|法力值|法力|魔力值|魔力|精神值|精神力|精神)(?![A-Za-z])';
// 回避的别称“闪避”只在明确的属性位置识别，不能把技能 / 装备说明里的“闪避+1”当作常驻值。
const CARD_EVASION_SOURCE = '(?:回避|闪避)(?:值)?';
// 角色卡抗性标签：护甲就是物理抗性；各类型抗性接受全称、伤害抗性和常见简称。
// “全抗”是加到九种抗性上的修正值，不单独成为棋子字段。只在属性行 / 属性同行中识别，
// 不解析“护盾存在时获得 2 点寒冷抗性”“免疫火伤”这类条件描述或免疫叙述。
const CARD_RESIST_ALIASES = [
  ['all', ['全抗性', '全抗']],
  ['physical', ['物理伤害抗性', '物理抗性', '护甲', '甲抗']],
  ['magic', ['法术伤害抗性', '魔法伤害抗性', '法术抗性', '魔法抗性', '法抗', '魔抗', '抗法', '抗魔']],
  ['fire', ['火焰伤害抗性', '火焰抗性', '火抗', '抗火']],
  ['cold', ['寒冷伤害抗性', '寒冷抗性', '冰冻抗性', '冰抗', '抗冰']],
  ['lightning', ['雷电伤害抗性', '雷电抗性', '闪电抗性', '雷抗', '抗雷']],
  ['radiant', ['光耀伤害抗性', '光耀抗性', '光抗', '抗光']],
  ['necrotic', ['暗蚀伤害抗性', '暗蚀抗性', '暗抗', '抗暗']],
  ['acid', ['酸蚀伤害抗性', '酸蚀抗性', '酸性抗性', '酸伤害抗性', '酸抗性', '酸抗', '抗酸']],
  ['poison', ['毒素伤害抗性', '毒素抗性', '毒伤害抗性', '毒抗性', '毒抗', '抗毒']]
];
const CARD_RESIST_LOOKUP = new Map();
CARD_RESIST_ALIASES.forEach(function (entry) { entry[1].forEach(function (name) { CARD_RESIST_LOOKUP.set(name, entry[0]); }); });
const CARD_RESIST_SOURCE = '(?:' + Array.from(CARD_RESIST_LOOKUP.keys()).sort(function (a, b) { return b.length - a.length; }).join('|') + ')';
// 护盾 / 装甲池在卡上的标签：独立成行（“装甲值：50”“最大装甲值：30”“护盾 20”），
// 或写在 HP 等属性行的同行（“HP 60 装甲30”“HP 120（装甲120）”“HP 200+50装甲”）。
const CARD_POOL_SOURCE = '(?:最大)?(?:护盾值|护盾|装甲值|装甲)';
// 伤害类型的短名：用于“弱雷3”“除雷电之外元素抗性3”“毒以外全抗2”“法术弱点2”“2点暗蚀和火焰抗性”这些写法。
const CARD_TYPE_SOURCE = '法术|魔法|火焰|寒冷|冰冻|雷电|闪电|光耀|暗蚀|酸蚀|毒素|物理|法|魔|火|冰|寒|雷|光|暗|酸|毒';
const CARD_TYPE_LOOKUP = {
  '法术': 'magic', '魔法': 'magic', '法': 'magic', '魔': 'magic',
  '火焰': 'fire', '火': 'fire',
  '寒冷': 'cold', '冰冻': 'cold', '冰': 'cold', '寒': 'cold',
  '雷电': 'lightning', '闪电': 'lightning', '雷': 'lightning',
  '光耀': 'radiant', '光': 'radiant',
  '暗蚀': 'necrotic', '暗': 'necrotic',
  '酸蚀': 'acid', '酸': 'acid',
  '毒素': 'poison', '毒': 'poison',
  '物理': 'physical'
};
// “元素”指火、冰、雷、光、暗五项（不含酸、毒）；“元素与法术抗性”再加法术。
const CARD_ELEMENT_TYPES = ['fire', 'cold', 'lightning', 'radiant', 'necrotic'];
// 一行里可以出现的抗性写法（按优先级排列；位置重叠时取靠前、优先级高的）。
// 第 1–3、5 种既可以把数值写在标签后面，也可以写在标签前面（“3点元素与法术抗性”）；第 4 种只接受数值在前。
// 数值在前的写法里捕获组 1 是数值，其余捕获组是标签里的类型名 / 组合：
//   1 除X之外 / 除X以外的（元素和法术抗性 | 元素抗性）→ 元素组去掉 X（带“法术”的再加法术）
//   2 X以外全抗                                  → 除 X 外的八项
//   3 弱X、X弱点                                 → X 的弱点（负修正）
//   4 N点X和Y抗性                                → 数值在前的单项组合
//   5 元素与 / 及 / 和法术抗性、元素抗性           → 元素组（+法术）
//   6 CARD_RESIST_ALIASES 里的单项与全抗           → 原有写法
const CARD_RESIST_FORMS = [
  { kind: 'group-except', re: new RegExp('(?:(\\d+)点)?除(' + CARD_TYPE_SOURCE + ')(?:之外|以外)的?(元素(?:和|与|及)法术抗性|元素抗性)') },
  { kind: 'all-except', re: new RegExp('(?:(\\d+)点)?(' + CARD_TYPE_SOURCE + ')以外全抗性?') },
  { kind: 'weak', re: new RegExp('(?:(\\d+)点)?弱(' + CARD_TYPE_SOURCE + ')') },
  { kind: 'weak', re: new RegExp('(?:(\\d+)点)?(' + CARD_TYPE_SOURCE + ')弱点') },
  { kind: 'types', re: new RegExp('(\\d+)点((?:' + CARD_TYPE_SOURCE + ')(?:(?:和|与|及|、)(?:' + CARD_TYPE_SOURCE + '))*)抗性') },
  { kind: 'group', re: /(?:(\d+)点)?(?:元素(?:与|及|和)法术抗性|元素抗性)/ },
  { kind: 'alias', re: new RegExp(CARD_RESIST_SOURCE) }
];
// 只有“以数值标签开头”的行才当作属性行。角色卡正文里常出现“5HP（0/7）1MP（0/7）1SP（0/7）”
// 这类升级点数说明、“5HP/1SP/1MP 为 1 点”这类消耗说明，以及“失去 1 点精神”这类叙述；
// 这些行里的数字不是棋子的属性，不能因为同一行出现了 HP / MP / SP 字样就拿来当最大值。
// 允许 Markdown 的引用、列表、标题和强调符号开头，例如 `- HP 45`、`**MP** 10`。
Schema.cardNormalizedLine = function (line) {
  let text = String(line || '');
  try { text = text.normalize('NFKC'); } catch (err) { /* 旧环境没有 normalize 时按原样解析 */ }
  text = text.replace(/＝/g, '=');
  return text;
};
// 去掉一行开头允许的 Markdown 引用 / 列表 / 标题 / 强调符号，供属性标签判断使用。
Schema.cardAttrText = function (line) {
  let s = Schema.cardNormalizedLine(line).replace(/^[\s\uFEFF\u200B]+/, '');
  for (let i = 0; i < 4; i++) {
    const before = s;
    s = s.replace(/^>\s*/, '')
      .replace(/^(?:[-*+]\s+|\d+[.)、]\s*)/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(?:\*\*|__)(?=\S)/, '');
    if (s === before) break;
  }
  return s;
};
Schema.cardStatLine = function (line) {
  const text = Schema.cardNormalizedLine(line);
  const s = Schema.cardAttrText(line);
  const m = new RegExp('^' + CARD_STAT_SOURCE, 'i').exec(s);
  if (!m) return null;
  const label = m[0], next = s.charAt(label.length);
  // 中文标签后面应紧跟数值或分隔符，避免把“精神崩溃”“法力通道”这类词当成属性标签
  if (/^[\u4e00-\u9fff]/.test(label) && next && !/[\s:：=＝\d+\-＋－（(【\[上最总数为是]/.test(next)) return null;
  return text;
};
Schema.cardStatKind = function (label) {
  if (/HP|生命|体力/i.test(label)) return 'hp';
  if (/MP|法力|魔力/i.test(label)) return 'mp';
  return 'sp';
};
// 只计算纯数字算式的前缀（支持 + - * / x × ÷ 与括号），不执行任意脚本。
// 例如 "19+4" → 23；"50+10" → 60；"20(飞行时额外+1)" 只读算式前缀 20，忽略括号说明。
Schema.cardArithmetic = function (str) {
  const s = String(str || '');
  let i = 0, bad = false;
  const ws = function () { while (i < s.length && /\s/.test(s.charAt(i))) i++; };
  function number() {
    ws();
    const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  }
  function factor() {
    ws();
    let sign = 1;
    while (s.charAt(i) === '+' || s.charAt(i) === '-') {
      if (s.charAt(i) === '-') sign = -sign;
      i++; ws();
    }
    let v;
    if (s.charAt(i) === '(') {
      i++;
      v = expr();
      ws();
      if (v === null || s.charAt(i) !== ')') { bad = true; return null; }
      i++;
    } else v = number();
    if (v === null) { bad = true; return null; }
    return sign * v;
  }
  function term() {
    let v = factor();
    if (v === null) return null;
    while (true) {
      ws();
      const op = s.charAt(i);
      if (op !== '*' && op !== '/' && op !== 'x' && op !== 'X' && op !== '×' && op !== '÷') break;
      i++;
      const r = factor();
      if (r === null) { bad = true; return null; }
      if ((op === '/' || op === '÷') && r === 0) { bad = true; return null; }
      if (op === '*' || op === 'x' || op === 'X' || op === '×') v *= r;
      else v /= r;
    }
    return v;
  }
  function expr() {
    let v = term();
    if (v === null) return null;
    while (true) {
      ws();
      const op = s.charAt(i);
      if (op !== '+' && op !== '-') break;
      i++;
      const r = term();
      if (r === null) { bad = true; return null; }
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const value = expr();
  if (bad || value === null || !Number.isFinite(value)) return null;
  return value;
};
// 从某个标签后面的片段里取值：
// 先截掉片段后面出现的其他字段（字母/中文标签 + 冒号、等号或数字，例如 AC: 15、等级3、速度 6）；
// 算式里 "10+魅力=12" 的“魅力=12”不算新字段（前面是运算符），这样 MP智力+魅力=10 也能取到 10；
// 有“=”取最后一个“=”后的最终算式结果（兼容 19+4、50+10 这类没有再次写出总和的卡）；
// 没有“=”时保留“当前/最大”取后者的语义；纯数字算式也计算到最终值，遇到属性名等无法计算的式子则不猜。
Schema.cardStatValue = function (seg, min) {
  let s = String(seg || '');
  const boundary = /[A-Za-z]{2,8}\s*(?:[:：=]|\d)|[\u4e00-\u9fff]{1,8}\s*(?:[:：=]|\d)/g;
  let cut = -1, m;
  while ((m = boundary.exec(s))) {
    if (m.index <= 0) continue;   // 片段开头就是标签：留给后面的数字规则处理，不当成下一个字段
    let j = m.index - 1;
    while (j >= 0 && /\s/.test(s[j])) j--;
    if (j >= 0 && '+＋-－*＊×xX/÷('.indexOf(s[j]) >= 0) continue;   // 算式中的一项，不是下一个字段
    cut = m.index; break;
  }
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(/^[\s:：=*_`]+/, '');   // 标签和数值之间的冒号、等号、强调符号或空白不属于算式
  const eq = s.lastIndexOf('=');
  let raw = null;
  if (eq >= 0) {
    raw = Schema.cardArithmetic(s.slice(eq + 1));
  } else {
    const frac = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(s);
    if (frac) raw = Number(frac[2]);
    else {
      raw = Schema.cardArithmetic(s);
      // “法力值上限 6”“生命约为 45”这类数值前带说明文字的简单写法仍取第一个数；
      // 以数字开头的算式若含属性名而无法求值（如“15+敏捷/2”），上面的算术解析返回空后不猜数字。
      if (raw === null && !/^[+\-＋－(.\d]/.test(s)) {
        const plain = /(\d+(?:\.\d+)?)/.exec(s);
        if (plain) raw = Number(plain[1]);
      }
    }
  }
  if (raw === null) return null;
  const n = Math.round(raw);
  return Number.isFinite(n) && n >= min ? Math.min(n, 9999) : null;
};
// 只解析通过 Schema.cardStatLine 判定的属性行：从一行里找出三类数值标签（同一行可以出现多个），
// 分别返回识别到的最大生命值 / 最大法力值 / 最大精神值；不是属性行时三项都是 null。
// 识别不到的那一项是 null。HP 最低为 1；MP / SP 的 0 是合法上限（例如不会施法的角色 MP 0），所以最低为 0。
// opts.vehicle 为真时按载具卡解析（“生命值：A+B” 拆成生命 A + 装甲 B）。
Schema.cardStatsOf = function (line, opts) {
  const text = Schema.cardStatLine(line);
  if (text === null) return { hp: null, mp: null, sp: null };
  const re = new RegExp(CARD_STAT_SOURCE, 'gi');
  const marks = [];
  let m;
  while ((m = re.exec(text))) {
    if (/^(?:HP|MP|SP)/i.test(m[0]) && m.index > 0 && /[A-Za-z]/.test(text[m.index - 1])) continue;   // 不把 IMP、DSP 之类的单词当成标签
    marks.push({ index: m.index, end: m.index + m[0].length, kind: Schema.cardStatKind(m[0]) });
  }
  const out = { hp: null, mp: null, sp: null };
  marks.forEach(function (mk, i) {
    if (out[mk.kind] !== null) return;
    let seg = text.slice(mk.end, i + 1 < marks.length ? marks[i + 1].index : text.length);
    if (mk.kind === 'hp') {
      // “HP 200+50装甲”“HP 80生命值+20装甲”：+N装甲 是装甲值，不计入生命值
      seg = seg.replace(/\+\s*\d+\s*装甲(?:值)?/g, '');
      if (opts && opts.vehicle) {
        const vm = /^\s*[:：=]?\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(seg);
        if (vm) seg = vm[1];
      }
    }
    const val = Schema.cardStatValue(seg, mk.kind === 'hp' ? 1 : 0);
    if (val !== null) out[mk.kind] = val;
  });
  return out;
};
// 兼容旧接口：分别取一行里的最大生命值 / 最大法力值 / 最大精神值
Schema.cardHpOf = function (line) { return Schema.cardStatsOf(line).hp; };
Schema.cardMpOf = function (line) { return Schema.cardStatsOf(line).mp; };
Schema.cardSpOf = function (line) { return Schema.cardStatsOf(line).sp; };
// 从一行里读取回避：只接受独立的属性行，或已经以 HP / MP / SP 等属性开头的同行数据。
// 支持“回避：18”“回避18”“**闪避** 18”“SP 11  回避18”；不读取说明文字中的闪避加成。
// opts.vehicle 为真时，公式没有最终结果就取开头的常数作基础值（“15+需求技能溢出值/4”→ 15）；“驾驶员回避-2”没有基础值。
Schema.cardEvasionOfLine = function (line, opts) {
  const s = Schema.cardAttrText(line);
  if (!s) return null;
  const attrStat = Schema.cardStatLine(line) !== null;
  const re = new RegExp(CARD_EVASION_SOURCE, 'g'), marks = [];
  let m;
  while ((m = re.exec(s))) marks.push({ index: m.index, end: m.index + m[0].length });
  marks.forEach(function (mk, idx) {
    if (mk.index !== 0 && !attrStat) return;
    const rest = s.slice(mk.end);
    // 标签后必须是数值、正负号或分隔符；“回避能力”“闪避和命中”等叙述不会命中。
    const valueStart = rest.replace(/^[\s*_`]+/, '');
    if (valueStart !== '' && !/^(?:[:：=]|[+\-＋－]?\s*\d|[为是])/.test(valueStart)) return;
    const next = marks[idx + 1];
    const seg = rest.slice(0, next ? next.index - mk.end : rest.length);
    let val = Schema.cardStatValue(seg, 0);
    if (val === null && opts && opts.vehicle) {
      const base = /^\s*[:：=]?\s*(\d+)\s*\+/.exec(seg);
      if (base) val = Number(base[1]);
    }
    if (val !== null) mk.value = val;
  });
  const hit = marks.find(function (mk) { return mk.value !== undefined; });
  return hit ? hit.value : null;
};
// 独立成行的护盾 / 装甲属性行：“装甲值：50”“最大装甲值：30”“护盾 20”。标签后必须是数值或分隔符，
// “装甲存在时…”“装甲耗尽后…”这类叙述不算。
Schema.cardPoolLine = function (line) {
  const s = Schema.cardAttrText(line);
  const m = new RegExp('^' + CARD_POOL_SOURCE).exec(s);
  if (!m) return null;
  const rest = s.slice(m[0].length).replace(/^[\s*_`]+/, '');
  if (rest !== '' && !/^(?:[:：=]|[+\-＋－]?\s*\d|[为是])/.test(rest)) return null;
  return { pool: /护盾/.test(m[0]) ? 'shield' : 'armor', end: m[0].length };
};
// 括号里带条件词（若 / 如果 / 当 / 则 / 或者 / 或）的描述是条件说明：夹在里面的护盾 / 装甲数值不计入。
function cardConditionalAround(s, index) {
  const before = s.slice(0, index);
  const open = before.lastIndexOf('('), close = before.lastIndexOf(')');
  if (open <= close) return false;
  const end = s.indexOf(')', index);
  return /若|如果|假如|当|则|或者|或/.test(s.slice(open, end < 0 ? s.length : end + 1));
}
// 一行里的护盾 / 装甲数值。独立成行时取该行的数值；HP / MP / SP 等属性行则找同行的“装甲30”“护盾 10”“+50装甲”。
// opts.vehicle 为真时，生命值行里的“A+B”（没写“装甲”二字）按 生命 A + 装甲 B 解释。
Schema.cardPoolsOf = function (line, opts) {
  const out = { shield: null, armor: null };
  const s = Schema.cardAttrText(line);
  if (!s) return out;
  const poolLine = Schema.cardPoolLine(line);
  if (poolLine) {
    const val = Schema.cardStatValue(s.slice(poolLine.end), 0);
    if (val !== null) out[poolLine.pool] = val;
    return out;
  }
  if (Schema.cardStatLine(line) === null) return out;
  const re = /(?:(护盾|装甲)(?:值)?\s*[:：=]?\s*(\d+))|(?:\+\s*(\d+)\s*(护盾|装甲)(?:值)?)/g;
  let m;
  while ((m = re.exec(s))) {
    if (cardConditionalAround(s, m.index)) continue;
    const key = (m[1] || m[4]) === '护盾' ? 'shield' : 'armor';
    if (out[key] === null) out[key] = Number(m[2] !== undefined ? m[2] : m[3]);
  }
  if (opts && opts.vehicle && out.armor === null) {
    const vm = /^(?:最大)?(?:HP|生命值|生命|体力)(?![A-Za-z])\s*[:：=]?\s*(\d+)\s*\+\s*(\d+)\s*$/i.exec(s);
    if (vm) out.armor = Number(vm[2]);
  }
  return out;
};
// 载具判定：卡文里有“分类：…载具…”行（地面 / 水面 / 空中 / 特殊载具等）就按载具卡解析。
Schema.cardVehicleLine = function (line) {
  return /^分类\s*[:：].*载具/.test(Schema.cardAttrText(line));
};
// 载具尺寸：“尺寸：2x3（体型3）”“体型：2x2”→ 取最大边长（棋子是正方形）。
Schema.cardSizeOf = function (line) {
  const m = /^(?:尺寸|体型)\s*[:：]\s*(\d+)\s*[xX×*]\s*(\d+)/.exec(Schema.cardAttrText(line));
  return m ? Math.max(Number(m[1]), Number(m[2])) : null;
};
// “（装甲耗尽后…）”说明：装甲值耗尽后这一项变成多少。
// 下降为 N / 下降到 N / 下降至 N / 降至 N / 降为 N / 为 N → N；下降 N → 原值减 N；减半 → 向下取整；失去 → 0。
function cardDepleteAfter(seg, value) {
  const m = /\(\s*装甲耗尽后([^)]*)\)/.exec(seg);
  if (!m) return null;
  const body = m[1];
  if (/失去/.test(body)) return 0;
  if (/减半/.test(body)) return Math.floor(value / 2);
  let n = /(?:下降|降)(?:为|到|至)\s*(\d+)/.exec(body);
  if (n) return Number(n[1]);
  n = /(?:下降|降)\s*(\d+)/.exec(body);
  if (n) return Math.max(0, value - Number(n[1]));
  n = /为\s*(\d+)/.exec(body);
  return n ? Number(n[1]) : null;
}
// 从一行属性里读取抗性，返回 { fields, found }（没有可解析的字段时为 null）。
// fields 是按出现顺序排列的字段：{ types, value, after, weak, pool }——types 是覆盖的伤害类型（'all' 表示全抗），
// after 是“装甲耗尽后”的值（没写为 null），weak 表示弱点（负修正），pool 表示这是“护盾存在时 / 装甲存在时”的池附带抗性。
// found 是兼容旧接口的“单项原始值 / 全抗”映射（只含单项与全抗，各取本行第一个可解析的结果）。
// 只有独立抗性属性行，或已经以 HP / MP / SP / 护盾 / 装甲等属性开头的同行才参与识别；后面的叙述和条件说明不进入数值。
Schema.cardResistanceOfLine = function (line) {
  const s = Schema.cardAttrText(line);
  if (!s) return null;
  const attrStat = Schema.cardStatLine(line) !== null || Schema.cardPoolLine(line) !== null;
  // “护盾存在时…”“装甲存在时…”之后的抗性字段算作对应池的附带抗性
  const zones = [];
  const zoneRe = /(护盾|装甲)存在时/g;
  let zm;
  while ((zm = zoneRe.exec(s))) zones.push({ pool: zm[1] === '护盾' ? 'shield' : 'armor', end: zm.index + zm[0].length });
  const marks = [];
  CARD_RESIST_FORMS.forEach(function (form, order) {
    const re = new RegExp(form.re.source, 'g');
    let m;
    while ((m = re.exec(s))) marks.push({ index: m.index, end: m.index + m[0].length, order: order, form: form, m: m });
  });
  if (!marks.length) return null;
  marks.sort(function (a, b) { return a.index - b.index || a.order - b.order; });
  const picked = [];
  let lastEnd = -1;
  marks.forEach(function (mk) { if (mk.index >= lastEnd) { picked.push(mk); lastEnd = mk.end; } });
  if (picked[0].index !== 0 && !attrStat) return null;   // 说明文字里顺带提到的抗性不是属性
  const fields = [], found = {};
  picked.forEach(function (mk, idx) {
    const form = mk.form, m = mk.m;
    const lead = form.kind === 'alias' ? undefined : m[1];   // 数值在前的写法：捕获组 1 是数值
    let types, weak = false, value = null, after = null;
    if (form.kind === 'group-except') {
      const skip = CARD_TYPE_LOOKUP[m[2]];
      types = CARD_ELEMENT_TYPES.filter(function (t) { return t !== skip; });
      if (/法术/.test(m[3])) types = ['magic'].concat(types);
    } else if (form.kind === 'all-except') {
      const skip = CARD_TYPE_LOOKUP[m[2]];
      types = Schema.RESISTANCE_TYPES.map(function (t) { return t.id; }).filter(function (t) { return t !== skip; });
    } else if (form.kind === 'weak') {
      types = [CARD_TYPE_LOOKUP[m[2]]]; weak = true;
    } else if (form.kind === 'types') {
      types = m[2].split(/和|与|及|、/).map(function (n) { return CARD_TYPE_LOOKUP[n]; }).filter(Boolean);
    } else if (form.kind === 'group') {
      types = /法术/.test(m[0]) ? ['magic'].concat(CARD_ELEMENT_TYPES) : CARD_ELEMENT_TYPES.slice();
    } else {
      types = [CARD_RESIST_LOOKUP.get(m[0])];
    }
    const next = picked[idx + 1];
    const seg = s.slice(mk.end, next ? next.index : s.length);
    if (lead !== undefined) {
      value = Number(lead);
    } else {
      // 标签后必须是分隔符、正负号或数字（或紧跟下一个字段的空白）；“抗性说明”“护甲附魔”不算。“护甲 防护6”里的“防护”只是数值前的说明词。
      const valueStart = seg.replace(/^[\s*_`]+/, '');
      const guardWord = form.kind === 'alias' && m[0] === '护甲' && /^防护\s*\d/.test(valueStart);
      if (valueStart !== '' && !guardWord && !/^(?:[:：=]|[+\-＋－]?\s*\d|[为是])/.test(valueStart)) return;
      value = Schema.cardStatValue(guardWord ? seg.replace(/^[\s*_`]*防护\s*/, '') : seg, -9999);
      if (value === null) return;
    }
    after = cardDepleteAfter(seg, value);
    let pool = null;
    zones.forEach(function (z) { if (z.end <= mk.index) pool = z.pool; });
    fields.push({ types: types, value: value, after: after, weak: weak, pool: pool });
    if (form.kind === 'alias' && !pool && found[types[0]] === undefined) found[types[0]] = value;
  });
  return fields.length ? { fields: fields, found: found } : null;
};
// 返回 { name, maxHp, maxMp, maxSp, evasion, resistances, ... }；对应的 max 值为 null 表示没有识别到该项，
// line / mpLine / spLine / evasionLine / armorLine / shieldLine 是用到的那一行（同一行可能同时提供多项数据）。
// vehicle 为真表示这是载具卡；armor / shield 是装甲值 / 护盾值；armorResistances / shieldResistances 是两个池的附带抗性。
Schema.cardInfo = function (text) {
  const lines = String(text || '').split(/\r\n|\r|\n/);
  const out = { name: Schema.cardNameOf(lines), maxHp: null, maxMp: null, maxSp: null, evasion: null,
    line: null, mpLine: null, spLine: null, evasionLine: null,
    resistances: Schema.defaultResistances(), allResist: null, resistanceLines: {},
    vehicle: false, vehicleLine: null, size: null, sizeLine: null,
    shield: null, shieldLine: null, armor: null, armorLine: null,
    shieldResistances: Schema.defaultPoolResistances(), armorResistances: Schema.defaultPoolResistances() };
  for (const raw of lines) {
    if (Schema.cardVehicleLine(raw)) { out.vehicle = true; out.vehicleLine = String(raw).trim(); break; }
  }
  const opts = { vehicle: out.vehicle };
  const own = {}, weak = {}, poolRes = { shield: {}, armor: {} };
  let allField = null;
  for (const raw of lines) {
    const line = raw.replace(/[\u00a0\u3000\t]/g, ' ').replace(/＝/g, '=').trim();
    if (!line) continue;
    const found = Schema.cardStatsOf(line, opts);
    if (out.maxHp === null && found.hp !== null) { out.maxHp = found.hp; out.line = line; }
    if (out.maxMp === null && found.mp !== null) { out.maxMp = found.mp; out.mpLine = line; }
    if (out.maxSp === null && found.sp !== null) { out.maxSp = found.sp; out.spLine = line; }
    const pools = Schema.cardPoolsOf(raw, opts);
    if (out.shield === null && pools.shield !== null) { out.shield = pools.shield; out.shieldLine = line; }
    if (out.armor === null && pools.armor !== null) { out.armor = pools.armor; out.armorLine = line; }
    if (out.evasion === null) {
      const ev = Schema.cardEvasionOfLine(raw, opts);
      if (ev !== null) { out.evasion = ev; out.evasionLine = line; }
    }
    const res = Schema.cardResistanceOfLine(raw);
    if (res) {
      res.fields.forEach(function (f) {
        if (f.pool) {
          const types = f.types.length === 1 && f.types[0] === 'all' ? Schema.RESISTANCE_TYPES.map(function (t) { return t.id; }) : f.types;
          types.forEach(function (type) { if (poolRes[f.pool][type] === undefined) poolRes[f.pool][type] = f.value; });
          return;
        }
        if (f.weak) {
          f.types.forEach(function (type) { if (weak[type] === undefined) weak[type] = f.value; });
          return;
        }
        if (f.types.length === 1 && f.types[0] === 'all') {
          if (!allField) { allField = { value: f.value, after: f.after }; out.allResist = f.value; out.resistanceLines.all = line; }
          return;
        }
        f.types.forEach(function (type) {
          if (own[type] === undefined) { own[type] = { value: f.value, after: f.after }; out.resistanceLines[type] = line; }
        });
      });
    }
    if (out.vehicle && out.size === null) {
      const size = Schema.cardSizeOf(raw);
      if (size !== null) { out.size = size; out.sizeLine = line; }
    }
  }
  // 卡上有装甲值时，“装甲耗尽后…”之前的差额记为装甲池的附带抗性，本体抗性取耗尽后的值；否则全部记入本体。
  const hasArmor = U.isNum(out.armor) && out.armor > 0;
  const allFull = allField ? allField.value : 0, allAfter = allField && allField.after !== null ? allField.after : allFull;
  const clamp = function (v) { return Math.max(-9999, Math.min(9999, v)); };
  Schema.RESISTANCE_TYPES.forEach(function (t) {
    const o = own[t.id], w = weak[t.id] || 0;
    const full = (o ? o.value : 0) + allFull - w;
    const after = (o && o.after !== null ? o.after : (o ? o.value : 0)) + allAfter - w;
    const body = hasArmor ? after : full;
    out.resistances[t.id] = clamp(body);
    out.armorResistances[t.id] = clamp((hasArmor ? full - body : 0) + (poolRes.armor[t.id] || 0));
    out.shieldResistances[t.id] = clamp(poolRes.shield[t.id] || 0);
  });
  return out;
};
// 卡库条目上随识别结果缓存的载具 / 池字段（绑定、重设、编辑共享卡时都从这里取）。
Schema.cardPoolMeta = function (info) {
  return {
    vehicle: !!(info && info.vehicle), size: info && U.isNum(info.size) ? info.size : null,
    shield: info && U.isNum(info.shield) ? info.shield : null, armor: info && U.isNum(info.armor) ? info.armor : null,
    shieldResistances: Object.assign(Schema.defaultPoolResistances(), info && info.shieldResistances),
    armorResistances: Object.assign(Schema.defaultPoolResistances(), info && info.armorResistances)
  };
};
// 卡库条目缓存的识别结果是否与重新解析的结果一致（只改描述文字时不应重设引用它的棋子）。
Schema.sameCardMeta = function (card, info) {
  if (!card || !info) return false;
  const num = function (v) { return U.isNum(v) ? v : null; };
  return card.name === info.name && card.maxHp === info.maxHp && card.maxMp === info.maxMp && card.maxSp === info.maxSp
    && num(card.evasion) === info.evasion && !!card.vehicle === !!info.vehicle && num(card.size) === info.size
    && num(card.shield) === info.shield && num(card.armor) === info.armor
    && Schema.sameResistances(card.resistances, info.resistances)
    && Schema.sameResistances(card.shieldResistances, info.shieldResistances)
    && Schema.sameResistances(card.armorResistances, info.armorResistances);
};
Schema.normalizeCard = function (c) {
  if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !c.text) return null;
  const info = Schema.cardInfo(c.text);
  return Object.assign({
    name: typeof c.name === 'string' ? c.name : '', text: c.text,
    maxHp: U.isNum(c.maxHp) ? c.maxHp : null, maxMp: U.isNum(c.maxMp) ? c.maxMp : null, maxSp: U.isNum(c.maxSp) ? c.maxSp : null,
    evasion: U.isNum(c.evasion) ? Math.round(c.evasion) : null,
    resistances: info.resistances,
    boundAt: typeof c.boundAt === 'string' ? c.boundAt : ''
  }, Schema.cardPoolMeta(info));
};
// 角色卡库条目（project.cards[id]）：原文、识别结果和创建 / 更新时间都只存一份。
Schema.normalizeCardEntry = function (c, id) {
  if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !c.text) return null;
  const info = Schema.cardInfo(c.text);
  return Object.assign({
    id: typeof c.id === 'string' && c.id ? c.id : (id || ''),
    name: typeof c.name === 'string' ? c.name : info.name,
    text: c.text,
    // 旧工程原本带有缓存项时用新版解析刷新缓存的最终值；原本缺失的缓存项仍保持 null，不擅自填入旧数据。
    maxHp: U.isNum(c.maxHp) ? info.maxHp : null, maxMp: U.isNum(c.maxMp) ? info.maxMp : null, maxSp: U.isNum(c.maxSp) ? info.maxSp : null,
    evasion: info.evasion,
    resistances: Object.assign(Schema.defaultResistances(), info.resistances),
    createdAt: typeof c.createdAt === 'string' ? c.createdAt : '', updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : ''
  }, Schema.cardPoolMeta(info));
};
Schema.cardOfToken = function (p, t) {
  if (!p || !t || typeof t.cardId !== 'string' || !t.cardId || !p.cards) return null;
  return p.cards[t.cardId] || null;
};
// 某张卡在各场景的使用情况：[{ sceneId, sceneName, count }]（只统计有效引用）
Schema.cardUsage = function (p, cardId) {
  const list = [];
  if (!p || !Array.isArray(p.scenes)) return list;
  p.scenes.forEach(function (s) {
    const n = (s.tokens || []).filter(function (t) { return t && t.cardId === cardId; }).length;
    if (n) list.push({ sceneId: s.id, sceneName: s.name, count: n });
  });
  return list;
};
Schema.cardUseCount = function (p, cardId) {
  return Schema.cardUsage(p, cardId).reduce(function (n, u) { return n + u.count; }, 0);
};

// 形状背景图（v1.5.2）：style.assetId 引用工程素材表里 kind 为 'shape' 的图片（没有图片时为 null），
// style.imageFit 决定图片如何适配形状的外接框。图片取代填充颜色并裁剪在占格轮廓内；地形与线条不使用这两个字段。
Schema.SHAPE_IMAGE_FITS = [
  { id: 'contain', label: '等比居中' },
  { id: 'stretch', label: '拉伸铺满' },
  { id: 'cover', label: '等比裁剪铺满' }
];
Schema.DEFAULT_SHAPE_IMAGE_FIT = 'contain';
Schema.isShapeImageFit = function (v) { return Schema.SHAPE_IMAGE_FITS.some(function (f) { return f.id === v; }); };
Schema.defaultStyle = function () {
  return { fill: '#e74c3c', fillOpacity: 0.35, border: true, borderColor: '#e74c3c', borderWidth: 2, assetId: null, imageFit: Schema.DEFAULT_SHAPE_IMAGE_FIT };
};
// 地形的默认样式：不透明、深色描边；texture 为空时是纯色块
Schema.defaultTerrainStyle = function () {
  return { fill: '#8b9199', fillOpacity: 1, border: true, borderColor: '#1f2329', borderWidth: 2, texture: null, tint: '#ffffff' };
};

// 视觉绑定：字段 → 视觉组件。首版内置“生命值 → 血条”。
// 后续可增加文字、颜色、边框、状态图标等绑定类型，渲染层按 type 分发。
Schema.defaultBindings = function () {
  return [{
    id: 'hp-bar', type: 'bar', source: 'hpCurrent', max: 'hpMax', target: 'hpBar', label: '生命值',
    colorStops: [{ min: 0.5, color: '#3fb950' }, { min: 0.25, color: '#e3b341' }, { min: 0, color: '#f85149' }]
  }];
};

Schema.newProject = function (name) {
  const now = new Date().toISOString();
  const scene = Schema.newScene('场景 1');
  return {
    id: U.uid('proj'), name: name || '未命名工程', version: Schema.VERSION, createdAt: now, updatedAt: now,
    assets: {}, cards: {}, factions: Schema.defaultFactions(), shapeLibrary: [], scenes: [scene], activeSceneId: scene.id,
    visualBindings: Schema.defaultBindings(), ext: {}
  };
};

Schema.newScene = function (name) {
  return {
    id: U.uid('sc'), name: name || '新场景', background: '#20242e', map: null,
    grid: Grid.create(), size: Schema.defaultSize(), shapes: [], tokens: [], fog: Fog.create(),
    combat: Schema.newCombat(),
    view: { shapes: true, tokens: true, fog: true, labels: true, bars: true, terrain: true }, ext: {}
  };
};

Schema.newToken = function (o) {
  o = o || {};
  const name = o.name || '棋子';
  const color = o.color || Schema.TOKEN_COLORS[0];
  // 阵营默认是“无”；阵营决定新棋子的默认外形和边缘颜色，显式传入的 shape / borderColor 优先。
  const factionId = typeof o.faction === 'string' && o.faction ? o.faction : Schema.DEFAULT_FACTION_ID;
  const look = Schema.factionLookOf(factionId);
  return {
    id: U.uid('tk'),
    base: {
      name: name, abbr: o.abbr || U.makeAbbr(name), assetId: o.assetId || null,
      color: color, borderColor: o.borderColor || look.borderColor,
      fillOpacity: U.clamp(U.num(o.fillOpacity, 1), 0, 1), borderOpacity: U.clamp(U.num(o.borderOpacity, 1), 0, 1),
      shape: o.shape || look.shape,
      x: U.num(o.x, 0), y: U.num(o.y, 0), sizeCells: U.clamp(U.num(o.sizeCells, 1), Schema.TOKEN_SIZE_MIN, Schema.TOKEN_SIZE_MAX),
      snap: Grid.normalizeSnap(o.snap, Grid.DEFAULT_TOKEN_SNAP), visible: true, locked: false, z: 0, note: ''
    },
    data: { initiative: null, initiativeOrder: null, hpCurrent: null, hpMax: null, shieldCurrent: 0, armorCurrent: 0, mpCurrent: null, mpMax: null, spCurrent: null, spMax: null,
      evasion: null, resPhysical: 0, resMagic: 0, resFire: 0, resCold: 0, resLightning: 0, resRadiant: 0, resNecrotic: 0, resAcid: 0, resPoison: 0,
      shieldResistances: Schema.defaultPoolResistances(), armorResistances: Schema.defaultPoolResistances(),
      deathThreshold: null, status: '', hitMark: null, damageMark: null, damageQueue: [], faction: factionId },
    display: { label: true, hpBar: true },
    cardId: null, cardBoundAt: null,
    ext: {}
  };
};

Schema.newShape = function (tpl, x, y, params, rotation) {
  return {
    id: U.uid('sh'), kind: 'area', templateId: tpl.id, name: tpl.name, x: x, y: y,
    style: Schema.defaultStyle(), locked: false, snap: Grid.DEFAULT_SHAPE_SNAP, z: 0,
    rotation: Shapes.normRotation(rotation), angle: 0, params: params ? U.clone(params) : null,
    text: Schema.defaultShapeText(), ext: {}
  };
};
// 线条对象：和形状、地形存放在同一个集合里（kind = 'line'）。没有模板、没有面积、不占格。
// 起点 (x, y)，终点 = (x + dx, y + dy)；dx / dy 是终点相对起点的偏移。
Schema.newLine = function (o) {
  o = o || {};
  return {
    id: U.uid('sh'), kind: 'line', templateId: null, name: o.name || '线条', x: U.num(o.x, 0), y: U.num(o.y, 0),
    dx: U.num(o.dx, 0), dy: U.num(o.dy, 0),
    style: Object.assign(Schema.defaultLineStyle(), { arrowStart: !!o.arrowStart, arrowEnd: !!o.arrowEnd }),
    locked: false, snap: Grid.normalizeSnap(o.snap, Grid.DEFAULT_SHAPE_SNAP), z: 0, rotation: 0, params: null, ext: {}
  };
};
// 地形对象：和形状存放在同一个集合里（kind = 'terrain'），自带占格单元、不引用模板。
// 几何以实例的 cells 为准，矩形只是其中一种；以后逐格绘制、合并、挖洞都只是改 cells。
Schema.newTerrain = function (o) {
  return {
    id: U.uid('sh'), kind: 'terrain', templateId: null, name: o.name || '地形', x: o.x, y: o.y,
    style: Object.assign(Schema.defaultTerrainStyle(), { texture: o.texture || null, tint: o.tint || '#ffffff', fill: o.fill || '#8b9199' },
      o.fillOpacity === undefined ? null : { fillOpacity: o.fillOpacity }, o.border === undefined ? null : { border: o.border }),
    locked: false, snap: Grid.DEFAULT_SHAPE_SNAP, z: 0, rotation: 0, params: null,
    cells: o.cells.slice(), cols: o.cols, rows: o.rows, ext: {}
  };
};

// 校验导入或恢复的工程数据；返回问题列表，空数组表示通过。
// 超出 Schema.LIMITS 的资源（迷雾、素材、模板、角色卡、地图尺寸）在导入和恢复时都会被拒绝。
Schema.validate = function (p) {
  const errs = [];
  const bad = function (m) { errs.push(m); };
  const L = Schema.LIMITS;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['文件内容不是有效的工程对象'];
  if (typeof p.id !== 'string' || !p.id) bad('缺少工程 ID');
  if (typeof p.name !== 'string') bad('缺少工程名称');
  if (!U.isNum(p.version) || p.version < 1) bad('缺少有效的数据版本号');
  if (!p.assets || typeof p.assets !== 'object' || Array.isArray(p.assets)) bad('素材表（assets）格式不正确');
  else Object.keys(p.assets).forEach(function (k) {
    const a = p.assets[k];
    if (!a || typeof a.dataUrl !== 'string' || a.dataUrl.indexOf('data:image/') !== 0 || !U.isNum(a.w) || !U.isNum(a.h)) { bad('素材 ' + k + ' 缺少图片数据或尺寸'); return; }
    if (a.dataUrl.length > L.assetChars) bad('素材 ' + k + ' 的图片数据超过上限（' + L.assetChars + ' 字符）');
    if (a.w < 0 || a.w > L.imageDim || a.h < 0 || a.h > L.imageDim) bad('素材 ' + k + ' 的尺寸超出上限（' + L.imageDim + ' 像素）');
  });
  if (!p.cards || typeof p.cards !== 'object' || Array.isArray(p.cards)) bad('角色卡库（cards）格式不正确');
  else Object.keys(p.cards).forEach(function (k) {
    const c = p.cards[k];
    if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !c.text) bad('角色卡库第 ' + (k || '?') + ' 项缺少原文');
    else if (c.text.length > L.cardChars) bad('角色卡库第 ' + (k || '?') + ' 项的原文超过上限（' + L.cardChars + ' 字符）');
  });
  if (!Array.isArray(p.shapeLibrary)) bad('形状库（shapeLibrary）格式不正确');
  else p.shapeLibrary.forEach(function (t, i) {
    if (!t || typeof t.id !== 'string' || typeof t.name !== 'string' || !Array.isArray(t.cells) || t.cells.length % 2 !== 0 || !U.isNum(t.cols) || !U.isNum(t.rows)) { bad('形状库第 ' + (i + 1) + ' 项格式不正确'); return; }
    if (t.cells.length / 2 > L.templateCells || t.cols > L.templateDim || t.rows > L.templateDim) {
      bad('形状库第 ' + (i + 1) + ' 项超出上限（最多 ' + L.templateDim + '×' + L.templateDim + '、' + L.templateCells + ' 格）');
    }
  });
  if (!Array.isArray(p.scenes)) bad('场景列表（scenes）格式不正确');
  else if (!p.scenes.length) bad('工程至少需要一个场景');
  else p.scenes.forEach(function (s, i) {
    const at = '场景 ' + (i + 1);
    if (!s || typeof s.id !== 'string' || typeof s.name !== 'string') { bad(at + ' 缺少 ID 或名称'); return; }
    if (!s.grid || !Grid.TYPES[s.grid.type] || !Grid.TYPES[s.grid.type].valid(s.grid)) bad(at + ' 的网格设置无效');
    if (s.map !== null && s.map !== undefined) {
      if (typeof s.map !== 'object' || !p.assets || !p.assets[s.map.assetId]) bad(at + ' 引用了不存在的地图图片');
      else if (s.map.w > L.imageDim || s.map.h > L.imageDim) bad(at + ' 的地图尺寸超出上限（' + L.imageDim + ' 像素）');
    }
    if (s.size !== null && s.size !== undefined) {
      if (typeof s.size !== 'object' || !U.isNum(s.size.cols) || !U.isNum(s.size.rows)) bad(at + ' 的地图尺寸无效');
      else if (s.size.cols > L.sceneCells || s.size.rows > L.sceneCells) bad(at + ' 的地图尺寸超出上限（' + L.sceneCells + ' 格）');
    }
    if (!Array.isArray(s.shapes) || !Array.isArray(s.tokens)) { bad(at + ' 的形状或棋子列表格式不正确'); return; }
    s.shapes.forEach(function (sh) {
      if (!sh || typeof sh.id !== 'string' || !U.isNum(sh.x) || !U.isNum(sh.y)) { bad(at + ' 中有形状对象格式不正确'); return; }
      if (sh.kind === 'line') {
        // 线条：两个端点坐标必须是有限数字；箭头样式只能是布尔值
        if (!U.isNum(sh.dx) || !U.isNum(sh.dy)) bad(at + ' 中有线条对象的坐标格式不正确');
        if (sh.style !== undefined && sh.style !== null) {
          if (sh.style.arrowStart !== undefined && typeof sh.style.arrowStart !== 'boolean') bad(at + ' 中有线条的起点箭头样式不正确');
          if (sh.style.arrowEnd !== undefined && typeof sh.style.arrowEnd !== 'boolean') bad(at + ' 中有线条的终点箭头样式不正确');
        }
      } else if (sh.kind === 'terrain') {
        if (!Array.isArray(sh.cells) || !sh.cells.length || sh.cells.length % 2 !== 0 || !U.isNum(sh.cols) || !U.isNum(sh.rows)) bad(at + ' 中有地形对象格式不正确');
      } else {
        if (typeof sh.templateId !== 'string') bad(at + ' 中有形状对象格式不正确');
        else if (!Shapes.getTemplate(p, sh.templateId)) bad(at + ' 中的形状引用了不存在的模板 ' + sh.templateId);
        // 任意角度：0–359 的整数度；文字：最多 200 字，字号与颜色必须是合法取值
        if (sh.angle !== undefined && sh.angle !== null && !(Number.isInteger(sh.angle) && sh.angle >= 0 && sh.angle < 360)) bad(at + ' 中有形状的旋转角度不正确');
        if (sh.text !== undefined && sh.text !== null) {
          const t = sh.text;
          if (typeof t !== 'object' || Array.isArray(t)) bad(at + ' 中有形状的文字格式不正确');
          else {
            if (t.value !== undefined && (typeof t.value !== 'string' || t.value.length > L.shapeTextChars)) bad(at + ' 中有形状的文字格式不正确或超过上限（' + L.shapeTextChars + ' 字）');
            if (t.size !== undefined && t.size !== 0 && Schema.SHAPE_TEXT_SIZES.indexOf(t.size) < 0) bad(at + ' 中有形状的文字字号不正确');
            if (t.color !== undefined && t.color !== 'auto' && !/^#[0-9a-f]{6}$/i.test(t.color)) bad(at + ' 中有形状的文字颜色不正确');
          }
        }
        // 背景图：引用只能是字符串或空，铺满方式必须是登记过的取值。
        // 引用是否指向存在的素材不在这里拒绝（不因为一张图失效而拒绝整个工程），由 normalize 丢弃并计数。
        if (sh.style !== undefined && sh.style !== null) {
          if (typeof sh.style !== 'object' || Array.isArray(sh.style)) bad(at + ' 中有形状的样式格式不正确');
          else {
            if (sh.style.assetId !== undefined && sh.style.assetId !== null && typeof sh.style.assetId !== 'string') bad(at + ' 中有形状的背景图引用格式不正确');
            if (sh.style.imageFit !== undefined && sh.style.imageFit !== null && !Schema.isShapeImageFit(sh.style.imageFit)) bad(at + ' 中有形状的背景图铺满方式不正确');
          }
        }
      }
    });
    s.tokens.forEach(function (t) {
      if (!t || typeof t.id !== 'string' || !t.base || !U.isNum(t.base.x) || !U.isNum(t.base.y) || typeof t.data !== 'object') bad(at + ' 中有棋子对象格式不正确');
      else if (t.cardId !== null && t.cardId !== undefined && (typeof t.cardId !== 'string' || !p.cards || !Object.prototype.hasOwnProperty.call(p.cards, t.cardId))) bad(at + ' 中有棋子引用了不存在的角色卡');
    });
    if (!s.fog || typeof s.fog !== 'object') bad(at + ' 的迷雾数据格式不正确');
    else {
      const f = s.fog;
      if (!U.isNum(f.cols) || !U.isNum(f.rows)) bad(at + ' 的迷雾尺寸无效');
      else if (f.cols * f.rows > L.fogCells) bad(at + ' 的迷雾尺寸过大（' + f.cols + '×' + f.rows + '，上限 ' + L.fogCells + ' 格）');
      // 迷雾位图：文件里是 base64 字符串（按 3/4 换算成字节数），恢复路径上可能已经是 Uint8Array
      if (typeof f.cells === 'string' && Math.floor(f.cells.length * 3 / 4) > L.fogCells) bad(at + ' 的迷雾数据过大（上限 ' + L.fogCells + ' 格）');
      else if (f.cells instanceof Uint8Array && f.cells.length > L.fogCells) bad(at + ' 的迷雾数据过大（上限 ' + L.fogCells + ' 格）');
    }
  });
  return errs;
};

// 版本迁移：v1 为首个版本。以后升级数据结构时在这里按版本号逐步迁移，
// 而不是把旧工程直接判定为不兼容。
Schema.migrate = function (p) {
  if (!p || typeof p !== 'object') throw new Error('工程数据为空');
  if (U.isNum(p.version) && p.version > Schema.VERSION) {
    throw new Error('工程数据版本为 ' + p.version + '，高于当前应用支持的版本 ' + Schema.VERSION);
  }
  // v1 → v2：旧工程把整张角色卡嵌在每枚棋子上（token.card）。按原文分组提升到工程级 cards 卡库，
  // 棋子改成 cardId 引用 + 各自的 boundAt；原文完全相同（含复制副本、跨场景重复）只保留一份。
  if (U.isNum(p.version) && p.version < 2) {
    if (!p.cards || typeof p.cards !== 'object' || Array.isArray(p.cards)) p.cards = {};
    const byText = new Map();
    Object.keys(p.cards).forEach(function (k) { const c = p.cards[k]; if (c && typeof c.text === 'string' && c.text) byText.set(c.text, k); });
    const now = new Date().toISOString();
    if (Array.isArray(p.scenes)) p.scenes.forEach(function (s) {
      if (!s || !Array.isArray(s.tokens)) return;
      s.tokens.forEach(function (t) {
        if (!t || typeof t !== 'object') return;
        const legacy = t.card;
        if (legacy && typeof legacy === 'object' && typeof legacy.text === 'string' && legacy.text) {
          let id = byText.get(legacy.text);
          if (!id) {
            id = U.uid('card');
            while (p.cards[id]) id = U.uid('card');
            const c = Schema.normalizeCard(legacy) || { name: '', text: legacy.text, maxHp: null, maxMp: null, maxSp: null, boundAt: '' };
            p.cards[id] = Object.assign({ id: id, name: c.name, text: c.text, maxHp: c.maxHp, maxMp: c.maxMp, maxSp: c.maxSp, evasion: c.evasion, resistances: c.resistances,
              createdAt: c.boundAt || now, updatedAt: c.boundAt || now }, Schema.cardPoolMeta(Schema.cardInfo(c.text)));
            byText.set(legacy.text, id);
          }
          t.cardId = id;
          t.cardBoundAt = typeof legacy.boundAt === 'string' ? legacy.boundAt : '';
        } else if (typeof t.cardId !== 'string' || !p.cards[t.cardId]) {
          t.cardId = null; t.cardBoundAt = null;
        }
        delete t.card;
      });
    });
    p.version = 2;
  }
  return p;
};

// 补齐可选字段的默认值（只在结构校验通过后调用）。
// report 可选，形如 { renamedIds: 0, droppedBindings: 0 }：记录自动修复的数量（导入时用于提示），不传时照常修复。
Schema.normalize = function (p, report) {
  if (U.isNum(p.version) && p.version < Schema.VERSION) Schema.migrate(p);   // 防御：直接 normalize 旧数据时也先升级
  p.ext = p.ext || {};
  // 重复 ID 自动修复：场景、棋子、形状、模板共用一个集合，重复者换新 ID 并计数。
  // 只改 ID、不改引用：activeSceneId 指向重复的场景 ID 时仍指向第一个（第一个保留原 ID）。
  const seen = new Set();
  const uniqueId = function (obj, prefix) {
    if (!obj || typeof obj.id !== 'string') return;
    if (seen.has(obj.id)) {
      let id = U.uid(prefix);
      while (seen.has(id)) id = U.uid(prefix);
      obj.id = id;
      if (report) report.renamedIds++;
    }
    seen.add(obj.id);
  };
  p.scenes.forEach(function (s) { uniqueId(s, 'sc'); });
  p.scenes.forEach(function (s) {
    s.tokens.forEach(function (t) { uniqueId(t, 'tk'); });
    s.shapes.forEach(function (sh) { uniqueId(sh, 'sh'); });
  });
  p.shapeLibrary.forEach(function (t) { uniqueId(t, 'tpl'); });
  // 视觉绑定：丢弃结构损坏的条目并计数；一条都不剩时回到默认绑定，避免每帧渲染报错。
  const bindings = Array.isArray(p.visualBindings) ? p.visualBindings : [];
  const kept = bindings.filter(function (b) {
    if (!b || typeof b !== 'object' || typeof b.type !== 'string') return false;
    if (b.type !== 'bar') return true;
    if (typeof b.source !== 'string' || typeof b.max !== 'string' || typeof b.target !== 'string') return false;
    if (b.colorStops === undefined) return true;   // 缺省：没有色阶，按默认颜色画
    if (!Array.isArray(b.colorStops)) return false;
    return b.colorStops.every(function (st) { return !!st && typeof st === 'object' && U.isNum(st.min) && typeof st.color === 'string'; });
  });
  if (report) report.droppedBindings += bindings.length - kept.length;
  p.visualBindings = kept.length ? kept : Schema.defaultBindings();
  Schema.normalizeFactions(p);   // 阵营表：旧工程没有这张表时补上四个内置阵营
  if (!p.cards || typeof p.cards !== 'object' || Array.isArray(p.cards)) p.cards = {};
  Object.keys(p.cards).forEach(function (k) {
    const c = Schema.normalizeCardEntry(p.cards[k], k);
    if (!c) { delete p.cards[k]; return; }
    c.id = k;
    p.cards[k] = c;
  });
  p.scenes.forEach(function (s) {
    s.ext = s.ext || {};
    s.combat = Schema.normalizeCombat(s.combat, p);   // 战斗进度：旧工程没有这个字段，补成未开始
    s.view = Object.assign({ shapes: true, tokens: true, fog: true, labels: true, bars: true, terrain: true }, s.view || {});
    delete s.view.barNumberPos;   // 1.1.2 起血条数字固定在棋子内、血条上方，旧的“上方 / 下方”位置字段不再使用
    s.grid = Grid.normalize(s.grid);
    s.fog = Fog.normalize(s.fog);
    if (s.map === undefined) s.map = null;
    // 旧工程没有地图尺寸：按图片折算并跟随图片；没有图片时用默认尺寸
    s.size = Schema.normalizeSize(s.size, s.map, s.grid.size);
    s.tokens.forEach(function (t) {
      t.ext = t.ext || {};
      const hadEvasion = Object.prototype.hasOwnProperty.call(t.data || {}, 'evasion');
      const hadResistance = Schema.RESISTANCE_TYPES.some(function (r) {
        return Object.prototype.hasOwnProperty.call(t.data || {}, r.field);
      });
      t.base = Object.assign({ name: '棋子', abbr: '', assetId: null, color: Schema.TOKEN_COLORS[0], borderColor: null,
        fillOpacity: 1, borderOpacity: 1, shape: 'circle', x: 0, y: 0, sizeCells: 1, snap: Grid.DEFAULT_TOKEN_SNAP, visible: true, locked: false, z: 0, note: '' }, t.base);
      t.base.name = String(t.base.name || '棋子');
      t.base.abbr = String(t.base.abbr || U.makeAbbr(t.base.name)).slice(0, 3);
      t.base.borderColor = /^#[0-9a-f]{6}$/i.test(t.base.borderColor) ? t.base.borderColor : Schema.defaultTokenEdge(t.base);
      // 棋子样式透明度：缺失或非法按完全不透明，数值收敛到 0～1；不改旧棋子的默认外观。
      t.base.fillOpacity = U.clamp(U.num(t.base.fillOpacity, 1), 0, 1);
      t.base.borderOpacity = U.clamp(U.num(t.base.borderOpacity, 1), 0, 1);
      t.base.shape = Schema.TOKEN_SHAPES.some(function (sh) { return sh.id === t.base.shape; }) ? t.base.shape : 'circle';
      // 旧工程里超出 1～5 格的尺寸保持原样，直到用户在面板里重新设置
      t.base.sizeCells = U.clamp(U.num(t.base.sizeCells, 1), 0.5, 20);
      t.base.visible = t.base.visible !== false;
      t.base.locked = !!t.base.locked;
      t.base.snap = Grid.normalizeSnap(t.base.snap, Grid.DEFAULT_TOKEN_SNAP);
      t.base.note = String(t.base.note || '');
      t.data = Object.assign({}, t.data);
      // 阵营：旧工程没有这个字段，指向不存在阵营的引用也按默认阵营“无”处理；只补字段，不改旧棋子的外形和边缘色。
      if (typeof t.data.faction !== 'string' || !p.factions[t.data.faction]) t.data.faction = Schema.DEFAULT_FACTION_ID;
      if (!U.isNum(t.data.initiativeOrder)) t.data.initiativeOrder = null;   // 内部先攻顺序标记：不给用户直接编辑，旧工程缺失时补 null
      if (!U.isNum(t.data.deathThreshold) || t.data.deathThreshold < 0) t.data.deathThreshold = null;   // 死阈：留空表示取最大生命值的一半
      Schema.FIELDS.forEach(function (f) {
        if (f.group !== 'data') return;
        if (f.type === 'number') {
          if (!U.isNum(t.data[f.id])) t.data[f.id] = f.defaultValue !== undefined ? f.defaultValue : null;
          else if (f.integer) t.data[f.id] = Math.round(t.data[f.id]);
        }
        else if (typeof t.data[f.id] !== 'string') t.data[f.id] = '';
      });
      if (U.isNum(t.data.evasion)) t.data.evasion = Math.round(t.data.evasion);
      // 护盾 / 装甲：余额必须是非负安全整数，非法值按 0；附带抗性始终补齐九项整数。
      // 0 是已耗尽的空池，不保留旧抗性；只有正数余额的池才保有可生效的手动抗性。
      Schema.POOL_TYPES.forEach(function (pool) {
        const value = t.data[pool.field];
        t.data[pool.field] = Number.isSafeInteger(value) && value >= 0 ? value : 0;
        t.data[pool.resField] = Schema.normalizePoolResistances(t.data[pool.resField]);
        if (t.data[pool.field] === 0) t.data[pool.resField] = Schema.defaultPoolResistances();
      });
      // 标记只有有效状态；未知值按未标记处理。伤害标记是抗性之后尚待处理的总伤害，0 显示为 ZERO。
      // 挂起后它已冻结：修改抗性、护盾或装甲余额都不会重算它，处理时才按余额依次抵扣。
      // 伤害队列只存原始值（v1.3.0）：抗性到“处理伤害”时才逐条重算；旧工程没有这个字段，补空队列。
      if (t.data.hitMark !== 'hit' && t.data.hitMark !== 'miss') t.data.hitMark = null;
      if (!Number.isSafeInteger(t.data.damageMark) || t.data.damageMark < 0) t.data.damageMark = null;
      t.data.damageQueue = Schema.normalizeDamageQueue(t.data.damageQueue);
      t.display = Object.assign({ label: true, hpBar: true }, t.display || {});
      // 角色卡改为工程级卡库引用：没有 / 指向不存在的卡都按未绑定处理，并移除 v1 的内嵌副本
      t.cardId = (typeof t.cardId === 'string' && p.cards[t.cardId]) ? t.cardId : null;
      t.cardBoundAt = t.cardId ? (typeof t.cardBoundAt === 'string' ? t.cardBoundAt : '') : null;
      // 旧工程没有回避字段：首次归一化时按绑定卡补读；之后 null 是一个有意义的结果（未设置 / 手动清空），不再自动覆盖。
      if (!hadEvasion) t.data.evasion = t.cardId && p.cards[t.cardId] && U.isNum(p.cards[t.cardId].evasion) ? p.cards[t.cardId].evasion : null;
      // 旧工程首次升级出抗性字段时，按已绑定角色卡补齐九项；之后即使手动改成 0 也不再从卡文自动覆盖。
      if (!hadResistance) {
        const fromCard = t.cardId && p.cards[t.cardId] && p.cards[t.cardId].resistances;
        Schema.RESISTANCE_TYPES.forEach(function (r) {
          t.data[r.field] = fromCard && U.isNum(fromCard[r.id]) ? Math.round(fromCard[r.id]) : 0;
        });
      }
      delete t.card;
    });
    s.shapes.forEach(function (sh) {
      sh.ext = sh.ext || {};
      if (sh.kind === 'terrain' && Array.isArray(sh.cells)) {
        sh.templateId = null;
        sh.params = null;
        sh.cols = Math.max(1, U.int(sh.cols, 1, 1000, 1));
        sh.rows = Math.max(1, U.int(sh.rows, 1, 1000, 1));
        sh.cells = sh.cells.filter(function (v, i) { return Number.isInteger(v) && (i % 2 === 0 ? (v >= 0 && v < sh.cols) : (v >= 0 && v < sh.rows)); });
        if (!sh.cells.length) { sh.cells = [0, 0]; sh.cols = 1; sh.rows = 1; }
        sh.style = Object.assign(Schema.defaultTerrainStyle(), sh.style || {});
        if (typeof sh.style.texture !== 'string' || !Textures.has(sh.style.texture)) sh.style.texture = null;
        if (!/^#[0-9a-f]{6}$/i.test(sh.style.tint)) sh.style.tint = '#ffffff';
        delete sh.style.assetId;   // 地形没有背景图
        delete sh.style.imageFit;
        delete sh.angle;   // 地形不参与任意旋转，也不带文字
        delete sh.text;
      } else if (sh.kind === 'line') {
        // 线条：没有模板和占格；终点偏移、样式与箭头都补默认值
        sh.templateId = null;
        sh.params = null;
        sh.rotation = 0;
        sh.name = String(sh.name || '线条');
        sh.dx = U.num(sh.dx, 0);
        sh.dy = U.num(sh.dy, 0);
        const ls = Object.assign(Schema.defaultLineStyle(), sh.style || {});
        delete ls.assetId;   // 线条没有背景图
        delete ls.imageFit;
        ls.width = U.clamp(U.num(ls.width, 2), Schema.LINE_WIDTH_MIN, Schema.LINE_WIDTH_MAX);
        ls.arrowStart = !!ls.arrowStart;
        ls.arrowEnd = !!ls.arrowEnd;
        if (!/^#[0-9a-f]{6}$/i.test(ls.color)) ls.color = Schema.defaultLineStyle().color;
        sh.style = ls;
      } else {
        sh.kind = 'area';   // 旧工程没有 kind，按形状处理
        sh.style = Object.assign(Schema.defaultStyle(), sh.style || {});
        // 背景图：引用必须指向素材表里存在的图片，否则丢弃引用（回到纯色填充）并计数；铺满方式非法时回到默认。
        const imgId = sh.style.assetId;
        if (imgId !== null && imgId !== undefined && (typeof imgId !== 'string' || !p.assets || !p.assets[imgId])) {
          sh.style.assetId = null;
          if (report) report.droppedShapeImages = (report.droppedShapeImages || 0) + 1;
        }
        if (!Schema.isShapeImageFit(sh.style.imageFit)) sh.style.imageFit = Schema.DEFAULT_SHAPE_IMAGE_FIT;
        if (sh.params === undefined) sh.params = null;
        // 形状文字：旧工程没有这个字段，补空文本、自动字号与自动颜色
        const tx = Object.assign(Schema.defaultShapeText(), sh.text && typeof sh.text === 'object' && !Array.isArray(sh.text) ? sh.text : {});
        tx.value = String(tx.value || '').slice(0, Schema.LIMITS.shapeTextChars);
        tx.size = Schema.SHAPE_TEXT_SIZES.indexOf(tx.size) >= 0 ? tx.size : 0;
        tx.color = tx.color === 'auto' || /^#[0-9a-f]{6}$/i.test(tx.color) ? tx.color : 'auto';
        sh.text = tx;
        // 任意角度：整 90° 的部分折回 rotation（外接框中心不动），余角 1–89 留在 angle
        const total = Shapes.normRotation(sh.rotation) * 90 + Shapes.normAngle(sh.angle);
        sh.rotation = Shapes.normRotation(sh.rotation);
        sh.angle = 0;
        const patch = Shapes.anglePatch(p, s, sh, total);
        if (patch) { sh.rotation = patch.rotation; sh.angle = patch.angle; sh.x = patch.x; sh.y = patch.y; }
      }
      sh.rotation = Shapes.normRotation(sh.rotation);   // 旧工程没有这个字段，按 0 处理
      delete sh.visible;   // 形状和地形不支持对象级隐藏；旧工程遗留的 visible 字段在归一化时移除
      sh.locked = !!sh.locked;   // 旧工程没有锁定字段：默认不锁定
      if (sh.snap === 'edge') sh.snap = 'vertex';   // “格子边缘”只对棋子有意义；形状以左上角为基准，等同于网格交点
      sh.snap = Grid.normalizeSnap(sh.snap, Grid.DEFAULT_SHAPE_SNAP);
      if (sh.kind === 'area' && Shapes.isFreeAngle(sh)) sh.snap = 'off';   // 任意旋转的形状不吸附
      if (!U.isNum(sh.z)) sh.z = 0;
    });
  });
  if (!p.scenes.some(function (s) { return s.id === p.activeSceneId; })) p.activeSceneId = p.scenes[0].id;
  return p;
};

// 序列化：迷雾位图转成 base64 字符串，便于写入 JSON。
Schema.serialize = function (p) {
  const out = U.clone(p);
  out.scenes.forEach(function (s) {
    const f = s.fog;
    if (f && f.cells instanceof Uint8Array) f.cells = U.u8ToB64(f.cells);
  });
  return out;
};
// 保存到 IndexedDB 的工程元数据：浅拷贝工程，素材去掉 dataUrl，迷雾位图转成 base64 字符串。
// 不克隆素材大字符串（IndexedDB 写入时会自行结构化克隆）；完整内联版本仍用 Schema.serialize（导出、localStorage 降级）。
Schema.serializeMeta = function (p) {
  const out = Object.assign({}, p);
  const assets = {};
  Object.keys(p.assets || {}).forEach(function (id) {
    const a = p.assets[id];
    if (!a || typeof a !== 'object') { assets[id] = a; return; }
    const m = Object.assign({}, a);
    delete m.dataUrl;
    assets[id] = m;
  });
  out.assets = assets;
  out.scenes = (p.scenes || []).map(function (s) {
    if (!s || typeof s !== 'object') return s;
    const c = Object.assign({}, s);
    const f = s.fog;
    if (f && typeof f === 'object') {
      c.fog = Object.assign({}, f);
      if (f.cells instanceof Uint8Array) c.fog.cells = U.u8ToB64(f.cells);
    }
    return c;
  });
  return out;
};
Schema.deserialize = function (o) {
  const p = U.clone(o);
  p.scenes.forEach(function (s) {
    const f = s.fog;
    if (f && typeof f.cells === 'string') f.cells = U.b64ToU8(f.cells);
    else if (!(f && f.cells instanceof Uint8Array)) f.cells = new Uint8Array(0);
  });
  return p;
};
