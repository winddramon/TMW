// 快捷键系统：所有快捷键集中登记，由一个 keydown 监听统一分发。
// 登记项：
//   { id, keys, label, group, when, run, allowInInput, allowInModal, repeat, hidden }
//   keys           'Escape'、'Delete'、'Ctrl+Z'、'Ctrl+Shift+Z'；也可以是数组，表示多个按键等价
//   label / group  “快捷键”说明面板里的文字和分组
//   when(ctx)      可选；返回 false 表示当前场景不适用，继续匹配后面登记的快捷键
//   run(ctx)       执行操作；ctx = { ev, combo, target, editable, modal }
//   allowInInput   焦点在输入框里也生效（默认不在输入框里生效）
//   allowInModal   有弹窗时也生效（默认有弹窗时不生效）
//   repeat         按住不放时重复触发（默认只响应第一次）
//   hidden         不在说明面板里列出
// 规则：正在输入文字（输入框、文本框、下拉框）或用输入法组字时不触发；
// 多个登记项匹配同一个按键时，先登记的优先。
// 新增快捷键只需要 Keys.register({...})，说明面板和重复登记检查会自动跟着更新。
const Keys = App.Keys = { bindings: [], enabled: true };

Keys.MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
Keys.MOD_ALIAS = { ctrl: 'Ctrl', control: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift', meta: 'Meta', cmd: 'Meta', command: 'Meta', win: 'Meta' };
Keys.KEY_ALIAS = {
  esc: 'Escape', escape: 'Escape', del: 'Delete', delete: 'Delete', space: ' ', spacebar: ' ', plus: '+',
  enter: 'Enter', return: 'Enter', backspace: 'Backspace', tab: 'Tab', insert: 'Insert', home: 'Home', end: 'End',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  pgup: 'PageUp', pgdn: 'PageDown', pageup: 'PageUp', pagedown: 'PageDown'
};
Keys.DISPLAY = { Escape: 'Esc', Delete: 'Del', Backspace: 'Backspace', ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
// 只按修饰键、或浏览器/输入法占用的键，不参与匹配
const KEY_IGNORE = { Control: 1, Shift: 1, Alt: 1, Meta: 1, OS: 1, CapsLock: 1, Dead: 1, Process: 1, Unidentified: 1 };
// 这些控件没有文字编辑行为，焦点在它们上面时快捷键照常生效
const INPUT_NON_TEXT = /^(checkbox|radio|button|submit|reset)$/i;

// 把登记的按键写法规范成统一形式：'ctrl+shift+z' → 'Ctrl+Shift+Z'，'esc' → 'Escape'；无法识别时返回 null
Keys.normalize = function (spec) {
  let raw = String(spec).trim();
  if (raw.slice(-2) === '++') raw = raw.slice(0, -1) + 'Plus';   // 'Ctrl++'：加号本身作为按键
  const parts = raw.split('+').map(function (s) { return s.trim(); });
  const mods = [], keys = [];
  parts.forEach(function (p, i) {
    const low = p.toLowerCase(), mod = Keys.MOD_ALIAS[low];
    if (mod && i < parts.length - 1) { if (mods.indexOf(mod) < 0) mods.push(mod); }
    else keys.push(Keys.KEY_ALIAS[low] || (p.length === 1 ? p.toUpperCase() : p));
  });
  if (keys.length !== 1 || !keys[0]) return null;
  return Keys.MOD_ORDER.filter(function (m) { return mods.indexOf(m) >= 0; }).concat(keys).join('+');
};

// 键盘事件 → 同样的统一形式；修饰键顺序固定
Keys.comboOf = function (ev) {
  const k = ev.key;
  if (!k || KEY_IGNORE[k]) return null;
  // Esc 始终按 Esc 处理：必定框选时用户通常还按着 Ctrl（macOS 为 ⌘），
  // 不应因为修饰键仍在按住就忽略取消操作。
  if (k === 'Escape') return 'Escape';
  const parts = [];
  if (ev.ctrlKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  if (ev.metaKey) parts.push('Meta');
  parts.push(k.length === 1 ? k.toUpperCase() : k);
  return parts.join('+');
};

// 焦点是否在会接收文字输入的控件上
Keys.isEditable = function (el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  return tag === 'INPUT' && !INPUT_NON_TEXT.test(el.type || 'text');
};

// 登记一条快捷键；同一个按键被两个都没有场景条件的登记项占用时给出警告
Keys.register = function (def) {
  if (!def || !def.id || !def.keys || typeof def.run !== 'function') return null;
  const keys = Array.isArray(def.keys) ? def.keys : [def.keys];
  const combos = keys.map(Keys.normalize);
  if (combos.some(function (c) { return !c; })) { console.warn('[keys] 无法识别的按键：' + def.id); return null; }
  const b = {
    id: def.id, combos: combos, label: def.label || def.id, group: def.group || '通用',
    when: def.when || null, run: def.run,
    allowInInput: !!def.allowInInput, allowInModal: !!def.allowInModal, repeat: !!def.repeat, hidden: !!def.hidden
  };
  combos.forEach(function (c) {
    const clash = Keys.bindings.find(function (o) { return o.combos.indexOf(c) >= 0 && !o.when && !b.when; });
    if (clash) console.warn('[keys] 快捷键 ' + c + ' 重复登记：' + clash.id + ' / ' + b.id);
  });
  Keys.bindings.push(b);
  return b;
};
Keys.unregister = function (id) {
  Keys.bindings = Keys.bindings.filter(function (b) { return b.id !== id; });
};

// 找出当前事件对应的登记项（不执行）
Keys.match = function (ev) {
  if (!Keys.enabled || ev.isComposing || ev.keyCode === 229) return null;   // 输入法组字中
  const combo = Keys.comboOf(ev);
  if (!combo) return null;
  const target = ev.target;
  const ctx = { ev: ev, combo: combo, target: target, editable: Keys.isEditable(target), modal: !!(UI.topModal && UI.topModal()) };
  for (const b of Keys.bindings) {
    if (b.combos.indexOf(combo) < 0) continue;
    if (ev.repeat && !b.repeat) continue;
    if (ctx.editable && !b.allowInInput) continue;
    if (ctx.modal && !b.allowInModal) continue;
    if (b.when && !b.when(ctx)) continue;
    ctx.binding = b;
    return ctx;
  }
  return null;
};
// keydown 监听入口：处理了事件时返回 true，并阻止浏览器默认行为
Keys.handle = function (ev) {
  const ctx = Keys.match(ev);
  if (!ctx) return false;
  ctx.binding.run(ctx);
  ev.preventDefault();
  return true;
};

// 说明面板用：按登记顺序分组列出
Keys.display = function (combo) { return String(combo).split('+').map(function (p) { return Keys.DISPLAY[p] || p; }).join('+'); };
// 鼠标操作不是键盘事件，不能登记成按键绑定；作为说明项并入 Keys.list()，
// 让“快捷键”弹窗同样按“按键列 + 功能说明”两列列出。
Keys.POINTER_HINTS = [
  { id: 'mouse-middle-pan', group: '鼠标', keys: ['鼠标中键'], label: '按住拖动平移地图视角' },
  { id: 'mouse-force-marquee', group: '鼠标', keys: ['Ctrl+左键拖动'], label: '选择工具下从任意位置必定框选（macOS 用 ⌘）' }
];
Keys.list = function () {
  const groups = [];
  Keys.bindings.forEach(function (b) {
    if (b.hidden) return;
    let g = groups.find(function (x) { return x.group === b.group; });
    if (!g) { g = { group: b.group, items: [] }; groups.push(g); }
    g.items.push({ id: b.id, label: b.label, keys: b.combos.map(function (c) { return Keys.display(c); }) });
  });
  Keys.POINTER_HINTS.forEach(function (hint) {
    let g = groups.find(function (x) { return x.group === hint.group; });
    if (!g) { g = { group: hint.group, items: [] }; groups.push(g); }
    g.items.push({ id: hint.id, label: hint.label, keys: hint.keys.slice() });
  });
  return groups;
};

// 当前工具是否正处在一次未结束的交互中（拖动、平移、迷雾笔刷、测量拖动、旋转把手、线条端点、画线）
function toolBusy() {
  const st = Tools.state;
  return !!(st && (st.drag || st.pan || st.stroke || st.start || st.marquee || st.rotate || st.endpoint || st.line || (st.m && st.m.dragging)));
}

// 默认快捷键
Keys.registerDefaults = function () {
  // Esc 分层处理：有弹窗先关弹窗，有菜单先收菜单，否则取消进行中的操作并回到选择工具
  Keys.register({
    id: 'escape', keys: 'Escape', group: '通用', label: '关闭弹窗或菜单；回到选择工具',
    allowInInput: true, allowInModal: true,
    run: function () {
      if (UI.topModal()) { UI.topModal().close(); return; }
      if (UI.menuOpen()) { UI.hideMenu(); UI.closeShapeMenu(); UI.closeToolMenu(); return; }
      const tool = Tools.current();
      if (tool && tool.cancel && toolBusy()) tool.cancel();
      if (Tools.currentId !== 'select') Tools.set('select');
    }
  });
  Keys.register({
    id: 'undo', keys: 'Ctrl+Z', group: '编辑', label: '撤销上一步操作',
    when: function () { return !toolBusy() && History.canUndo(); },
    run: function () { UI.hideMenu(); App.undo(); }
  });
  Keys.register({
    id: 'redo', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], group: '编辑', label: '重做上一步撤销的操作',
    when: function () { return !toolBusy() && History.canRedo(); },
    run: function () { UI.hideMenu(); App.redo(); }
  });
  Keys.register({
    id: 'copy-selected', keys: 'Ctrl+C', group: '编辑', label: '复制所选对象到应用内剪贴板',
    when: function () { return !toolBusy() && App.state.selected.length > 0; },
    run: function () { UI.hideMenu(); Clipboard.copySelection(); }
  });
  Keys.register({
    id: 'cut-selected', keys: 'Ctrl+X', group: '编辑', label: '剪切所选对象（可撤销）',
    when: function () { return !toolBusy() && App.state.selected.length > 0; },
    run: function () { UI.hideMenu(); Clipboard.cutSelection(); }
  });
  Keys.register({
    id: 'paste-clipboard', keys: 'Ctrl+V', group: '编辑', label: '粘贴剪贴板中的对象（可撤销）',
    when: function () { return !toolBusy() && Clipboard.hasData(); },
    run: function () { UI.hideMenu(); Clipboard.paste(); }
  });
  Keys.register({
    id: 'duplicate-selected', keys: 'Ctrl+D', group: '编辑', label: '创建所选对象的副本（可撤销）',
    when: function () { return !toolBusy() && App.state.selected.length > 0; },
    run: function () { UI.hideMenu(); Actions.createCopies(); }
  });
  Keys.register({
    id: 'delete-selected', keys: 'Delete', group: '编辑', label: '删除所选对象（可撤销）',
    when: function () { return !toolBusy() && App.state.selected.length > 0; },
    run: function () {
      UI.hideMenu();
      Actions.deleteSelection();
    }
  });
};

Keys.init = function () {
  if (!Keys.bindings.length) Keys.registerDefaults();
  document.addEventListener('keydown', Keys.handle);
};
