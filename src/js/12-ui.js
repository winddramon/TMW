// 界面：工具栏、左右面板、棋子数据表、弹窗、右键菜单、自定义形状编辑器。
const UI = App.UI = {};
const $ = function (id) { return document.getElementById(id); };
const h = U.h;

function section(title, actions) {
  const els = [h('div', {class:'section-title'}, h('span', null, title), h('span', {class:'section-actions'}, actions || null))];
  for (let i = 2; i < arguments.length; i++) els.push(arguments[i]);
  return h('div', {class:'section'}, els);
}
function btn(label, onclick, opts) {
  opts = opts || {};
  const attrs = Object.assign({type:'button', id: opts.id, class:'btn' + (opts.cls ? ' ' + opts.cls : ''), title: opts.title, disabled: opts.disabled, 'aria-label': opts.ariaLabel, onclick: onclick}, opts.attrs || {});
  return h('button', attrs, label);
}
function iconBtn(label, title, onclick, cls, disabled) {
  return h('button', {type:'button', class:'icon-btn' + (cls ? ' ' + cls : ''), title: title, disabled: disabled, onclick: onclick}, label);
}
function row() { return h('div', {class:'row'}, Array.prototype.slice.call(arguments)); }
function labeled(label, control, cls) {
  const span = h('span', {class:'field-label'}, label);
  const el = h('label', {class:'field' + (cls ? ' ' + cls : '')}, span, control);
  el.setLabel = function (t) { span.textContent = t; };
  return el;
}
function textInput(value, oninput, onchange, opts) {
  opts = opts || {};
  return h('input', {type:'text', value: value === null || value === undefined ? '' : value, maxlength: opts.maxlength, placeholder: opts.placeholder, oninput: oninput, onchange: onchange});
}
function numInput(value, onchange, opts) {
  opts = opts || {};
  return h('input', {type:'number', id: opts.id, value: value === null || value === undefined ? '' : value, min: opts.min, max: opts.max, step: opts.step === undefined ? 'any' : opts.step, disabled: opts.disabled, onchange: onchange});
}
function colorInput(value, oninput) { return h('input', {type:'color', value: value, oninput: oninput}); }
// “无色”切换按钮：按下时把填充设为透明或隐藏边框，再点一次恢复；与颜色输入并排显示
function colorNoneBtn(kind, active, title, onclick) {
  return h('button', {type:'button', 'data-none': kind, class:'btn small color-none-btn' + (active ? ' active' : ''),
    'aria-pressed': active ? 'true' : 'false', title: title, onclick: onclick}, '无色');
}
function rangeInput(value, min, max, step, oninput, onchange) {
  return h('input', {type:'range', min: min, max: max, step: step, value: value, oninput: function (ev) { oninput(Number(ev.target.value)); }, onchange: onchange});
}
function checkbox(label, checked, onchange) {
  return h('label', {class:'check'}, h('input', {type:'checkbox', checked: checked, onchange: function (ev) { onchange(ev.target.checked); }}), h('span', null, label));
}
function selectInput(value, options, onchange) {
  const el = h('select', {onchange: function (ev) { onchange(ev.target.value); }},
    options.map(function (o) { return h('option', {value: o.id, selected: o.id === value}, o.label); }));
  el.value = value;
  return el;
}

// ---------- DOCX 角色卡读取 ----------
// 旧版 .doc 是 OLE2 复合文档，不是 DOCX 使用的 ZIP，无法走下面的读取路线。
const OLD_WORD_CARD_MESSAGE = '不支持旧版 Word（.doc）。请在 Word 或 WPS 中另存为 .docx 后再读取，或直接粘贴文字。';
function isOldWordCard(bytes) {
  return bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
    && bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;
}
// 只读取 DOCX 的 word/document.xml：ZIP 目录与本地文件头由这里定位，
// DEFLATE 解压交给浏览器原生 DecompressionStream，不加载其他 Word 部件。
async function readWordCard(file) {
  if (file.size > 60 * 1024 * 1024) throw Error('Word 文件过大（超过 60 MB），请将角色卡文字复制后粘贴。');
  const bytes = new Uint8Array(await file.arrayBuffer()), v = new DataView(bytes.buffer), u = function (i) { return v.getUint16(i, true); },
    l = function (i) { return v.getUint32(i, true); }, utf = new TextDecoder();
  if (isOldWordCard(bytes)) throw Error('这个文件是旧版 .doc 或受保护的 DOCX。请在 Word 或 WPS 中另存为未加密的 .docx 后再读取，或直接粘贴文字。');
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 65557 && l(end) !== 0x06054b50) end--;
  if (end < 0 || l(end) !== 0x06054b50) throw Error('不是有效的 DOCX 文件。请另存为 .docx 后重试，或直接粘贴文字。');
  let xmlBytes = null;
  try {
    for (let i = 0, p = l(end + 16); i < u(end + 10) && l(p) === 0x02014b50; i++) {
      const n = u(p + 28), next = p + 46 + n + u(p + 30) + u(p + 32), name = utf.decode(bytes.subarray(p + 46, p + 46 + n));
      if (name === 'word/document.xml') {
        const q = l(p + 42), at = q + 30 + u(q + 26) + u(q + 28), len = l(p + 20), size = l(p + 24), method = u(p + 10);
        if (size > 16000000 || at + len > bytes.length || l(q) !== 0x04034b50 || (u(p + 8) & 1)) {
          throw Error('DOCX 正文过大、已加密或已损坏。请去掉保护后重试，或把角色卡文字粘贴到输入框。');
        }
        const data = bytes.slice(at, at + len);
        if (method === 0) xmlBytes = data;
        else if (method === 8) {
          let stream;
          try { stream = new DecompressionStream('deflate-raw'); }
          catch (err) { throw Error('当前浏览器不支持 DOCX 解压，请把角色卡文字复制后粘贴到输入框。'); }
          const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
          let pos = 0;
          xmlBytes = new Uint8Array(size);
          try {
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              if (pos + chunk.value.length > size) {
                reader.cancel().catch(function () {});
                throw Error('DOCX 正文解压后的大小异常，请另存为 .docx 后重试，或直接粘贴文字。');
              }
              xmlBytes.set(chunk.value, pos);
              pos += chunk.value.length;
            }
          } catch (err) {
            if (err && /^DOCX /.test(err.message || '')) throw err;
            throw Error('DOCX 正文解压失败，文件可能已损坏或受保护。请另存为 .docx 后重试，或直接粘贴文字。');
          }
          if (pos !== size) throw Error('DOCX 正文不完整，请另存为 .docx 后重试，或直接粘贴文字。');
        } else throw Error('DOCX 正文使用了不支持的压缩方式，请另存为 .docx 后重试，或直接粘贴文字。');
        break;
      }
      p = next;
    }
  } catch (err) {
    if (err && err.name === 'RangeError') throw Error('DOCX 文件结构不完整或已损坏。请另存为 .docx 后重试，或直接粘贴文字。');
    throw err;
  }
  if (!xmlBytes) throw Error('没有找到 DOCX 正文。请确认文件未加密，或把角色卡文字粘贴到输入框。');
  const xml = utf.decode(xmlBytes);
  const list = [];
  for (const m of xml.matchAll(/<w:(?:t(?=\s|>)[^>]*>([\s\S]*?)<\/w:t>|(tab|br|cr)(?=[\s/>])[^>]*>)|<\/w:p>/g)) {
    if (m[1] != null) {
      list.push(m[1].replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, function (_, s) {
        if (s[0] === '#') return String.fromCodePoint(s[1] === 'x' ? parseInt(s.slice(2), 16) : Number(s.slice(1)));
        return {amp:'&', lt:'<', gt:'>', quot:'"', apos:"'"}[s.toLowerCase()];
      }));
    } else list.push(m[2] === 'tab' ? '\t' : '\n');
  }
  const txt = list.join('').trim();
  if (!txt) throw Error('没有从 DOCX 中读到正文。请把角色卡文字复制后粘贴到输入框。');
  return txt;
}
UI.readWordCard = readWordCard;

// ---------- 初始化与工具栏 ----------
UI.init = function () {
  $('tool-buttons').addEventListener('click', function (ev) {   // 事件委托：后登记的工具按钮同样生效
    const m = ev.target.closest('.tool-menu-btn');
    if (m) { UI.toggleToolMenu(m.getAttribute('data-menu')); return; }
    const b = ev.target.closest('.tool-btn');
    if (!b) return;
    const id = b.getAttribute('data-tool');
    if (!id) return;
    UI.closeToolMenu();
    Tools.set(Tools.currentId === id ? 'select' : id);   // 再次点击当前工具即退出
  });
  $('btn-undo').addEventListener('click', function () { App.undo(); });
  $('btn-redo').addEventListener('click', function () { App.redo(); });
  $('btn-keys').addEventListener('click', function () { UI.openKeysHelp(); });
  $('btn-zoom-in').addEventListener('click', function () { Render.zoomAt(Render.width / 2, Render.height / 2, 1.25); UI.updateStatus(); });
  $('btn-zoom-out').addEventListener('click', function () { Render.zoomAt(Render.width / 2, Render.height / 2, 0.8); UI.updateStatus(); });
  $('btn-fit').addEventListener('click', function () { Render.fit(); UI.updateStatus(); });
  $('btn-reset-zoom').addEventListener('click', function () { Render.resetZoom(); UI.updateStatus(); });
  $('btn-screenshot').addEventListener('click', function () { UI.copyScreenshot(); });
  $('btn-version').addEventListener('click', function () { UI.openChangelog(); });
  $('file-map').addEventListener('change', function (ev) { const f = ev.target.files[0]; ev.target.value = ''; if (f) Actions.setMap(f); });
  $('file-token').addEventListener('change', function (ev) {
    const f = ev.target.files[0]; ev.target.value = '';
    if (f) Actions.importTokenAsset(f).then(function (asset) { if (asset) UI.refreshAssetLibrary(); });
  });
  $('file-token-image').addEventListener('change', function (ev) {
    const f = ev.target.files[0]; ev.target.value = '';
    const id = App.state.ui.tokenImageTarget; App.state.ui.tokenImageTarget = null;
    if (f && id) Actions.setTokenImage(id, f);
  });
  $('file-shape-image').addEventListener('change', function (ev) {
    const f = ev.target.files[0]; ev.target.value = '';
    const id = App.state.ui.shapeImageTarget; App.state.ui.shapeImageTarget = null;
    if (f && id) Actions.setShapeImage(id, f);
  });
  $('file-project').addEventListener('change', function (ev) { const f = ev.target.files[0]; ev.target.value = ''; if (f) Actions.importProject(f); });
  $('file-card').addEventListener('change', async function (ev) {
    const f = ev.target.files[0]; ev.target.value = '';
    if (!f) return;
    const docx = /\.docx$/i.test(f.name || '');
    if (/\.doc$/i.test(f.name || '')) { UI.toast(OLD_WORD_CARD_MESSAGE, 'warn', 6500); return; }
    if (!docx && f.size > 1024 * 1024) { UI.toast('角色卡文件过大（超过 1 MB）', 'error'); return; }
    try {
      const txt = docx ? await readWordCard(f) : await f.text();
      if (!txt.trim()) { UI.toast('没有从角色卡文件中读到文字', 'warn'); return; }
      const ta = document.querySelector('#modal-root .card-bind-text');
      if (!ta) { UI.toast('请先打开“绑定角色卡”或“编辑角色卡”对话框', 'warn'); return; }
      ta.value = txt;
      ta.dispatchEvent(new Event('input'));
    } catch (err) {
      UI.toast(err && err.message ? err.message : '读取角色卡文件失败，请复制文字后粘贴。', 'error', 6500);
    }
  });
  document.addEventListener('pointerdown', function (ev) {
    const t = ev.target, inSide = t.closest && (t.closest('.shape-submenu') || t.closest('.shape-menu-btn'));
    const inToolMenu = t.closest && (t.closest('.tool-submenu') || t.closest('.tool-menu-btn'));
    if (!(t.closest && t.closest('.ctx-menu'))) UI.hideMenu();
    if (UI.shapeMenu.open && !inSide) UI.closeShapeMenu();   // 点到二级菜单和它的一级按钮之外时收起
    if (UI.toolMenu.open && !inToolMenu) UI.closeToolMenu();   // 点到工具子菜单和它的入口之外时收起
  }, true);
  window.addEventListener('blur', function () { UI.hideMenu(); UI.closeShapeMenu(); UI.closeToolMenu(); });
  window.addEventListener('resize', function () { if (UI.shapeMenu.open) UI.renderShapeMenu(); if (UI.toolMenu.open) UI.renderToolMenu(); });
  UI.initTableResizer();
  UI.initTip();
};

UI.renderToolbar = function () {
  document.querySelectorAll('#tool-buttons .tool-btn[data-tool]').forEach(function (b) {
    const def = Tools.defs[b.getAttribute('data-tool')];
    const on = b.getAttribute('data-tool') === Tools.currentId;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (def) { b.setAttribute('data-tip-title', def.label); setTipText(b, def.hint || ''); }   // 悬停气泡：工具名做标题、hint 做正文
  });
  // 工具子菜单入口：组内任一工具激活时高亮入口，菜单展开状态另由 aria-expanded 表示
  document.querySelectorAll('#tool-buttons .tool-menu-btn').forEach(function (b) {
    const g = Tools.menus[b.getAttribute('data-menu')];
    const on = !!(g && g.tools.indexOf(Tools.currentId) >= 0);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (g) {   // 子菜单入口的悬停气泡：组内各工具的“名称：说明”逐行列出
      b.setAttribute('data-tip-title', g.label);
      setTipText(b, g.tools.map(function (id) { const d = Tools.defs[id]; return d ? d.label + '：' + (d.hint || '') : ''; }).filter(Boolean).join('\n'));
    }
  });
  UI.syncToolMenuButtons();
  if (UI.toolMenu.open) UI.renderToolMenu();
  const u = $('btn-undo'), r = $('btn-redo');
  u.disabled = !History.canUndo();
  r.disabled = !History.canRedo();
  setTipText(u, History.canUndo() ? '撤销：' + History.undoLabel() : '没有可撤销的操作');
  setTipText(r, History.canRedo() ? '重做：' + History.redoLabel() : '没有可重做的操作');
  UI.updateZoom();
  UI.renderToolOptions(false);
  UI.updateSaveStatus();
};

UI._optTool = null;
UI._optSig = null;
// 命中 / 伤害工具条里的阵营与发起者下拉要跟着当前阵营表和当前场景的棋子走：
// 阵营或棋子新增、改名、删除，或者切换场景后，即使工具没切换也重画一次。
function factionSignature() {
  return Schema.factionList(App.project()).map(function (f) { return f.id + '\u0001' + f.name; }).join('\u0002');
}
function toolOptionsSignature(id) {
  if (id !== 'hit' && id !== 'damage') return '';
  const scene = App.scene();
  const tokenSig = scene ? scene.tokens.map(function (t) { return t.id + '\u0001' + (t.base.name || ''); }).join('\u0002') : '';
  return factionSignature() + '\u0003' + (scene ? scene.id : '') + '\u0003' + tokenSig;
}
// 发起者只是本次页面会话的标识：选项是当前场景的全部棋子（含隐藏、死亡与地图范围外），
// 不按阵营 / 过滤条件筛除；第一项“不指定”为空字符串。失效的选择在重画时清回“不指定”。
function initiatorGroup(prefix) {
  const ui = App.state.ui, key = prefix + 'Initiator';
  const tokens = App.scene() ? App.scene().tokens : [];
  if (ui[key] && !tokens.some(function (t) { return t.id === ui[key]; })) ui[key] = '';
  const counts = new Map(), seen = new Map();
  tokens.forEach(function (t) { const name = t.base.name || '未命名棋子'; counts.set(name, (counts.get(name) || 0) + 1); });
  const options = [{ id: '', label: '不指定' }].concat(tokens.map(function (t) {
    const name = t.base.name || '未命名棋子';
    let label = name;
    if (counts.get(name) > 1) { const n = (seen.get(name) || 0) + 1; seen.set(name, n); label += '（' + n + '）'; }
    return { id: t.id, label: label };
  }));
  const select = selectInput(ui[key] || '', options, function (v) { ui[key] = v; });
  select.id = prefix + '-initiator'; select.setAttribute('aria-label', '发起者');
  return h('label', {class:'hit-option initiator-group', for: select.id,
    title:'仅作本次工具会话的发起者标识；不参与判定，不写入标记、历史或工程'}, h('span', null, '发起者'), select);
}
// 阵营目标过滤器：“目标阵营”下拉框 + “反转”复选框。选项来自工程级阵营表，第一项“全部阵营”表示不过滤；
// 不勾选反转时只对所选阵营生效，勾选后避开所选阵营。命中与伤害都默认“敌人”（App.state.ui 的初始值）。
// 只是工具临时参数：切换工具保留，刷新页面才回到默认；不写工程、历史和剪贴板。
function factionFilterGroup(prefix) {
  const ui = App.state.ui;
  const list = Schema.factionList(App.project());
  const current = ui[prefix + 'Faction'] || '';
  const options = [{ id: '', label: '全部阵营' }].concat(list.map(function (f) { return { id: f.id, label: f.name }; }));
  if (current && !list.some(function (f) { return f.id === current; })) options.push({ id: current, label: '（已失效的阵营）' });
  const select = selectInput(current, options, function (v) { ui[prefix + 'Faction'] = v; });
  select.id = prefix + '-faction'; select.setAttribute('aria-label', '目标阵营');
  const invert = h('input', {type:'checkbox', id: prefix + '-faction-invert', checked: !!ui[prefix + 'FactionInvert'],
    onchange: function (ev) { ui[prefix + 'FactionInvert'] = ev.target.checked; }});
  return h('span', {class:'faction-filter-group'},
    h('label', {class:'hit-option', for: select.id}, h('span', null, '目标阵营'), select),
    h('label', {class:'hit-option', for: invert.id, title:'不勾选：只对所选阵营生效；勾选：避开所选阵营'}, invert, h('span', null, '反转')));
}
// 伤害倍率：默认 ×1（原值），常用倍率直接选，自定义时才出现数字框。
// 两个倍率都只是本次伤害工具会话的临时参数；攻击在抗性前，防御在抗性后，都只作用于伤害值。
const DAMAGE_MULTIPLIER_OPTIONS = [
  { id:'1', label:'×1（原值）' },
  { id:'0.5', label:'×0.5' },
  { id:'2', label:'×2' },
  { id:'10', label:'×10' },
  { id:'custom', label:'自定义…' }
];
function damageMultiplierGroup(prefix, valueKey, label, title, note) {
  const ui = App.state.ui, modeKey = prefix + 'Preset';
  const mode = DAMAGE_MULTIPLIER_OPTIONS.some(function (o) { return o.id === ui[modeKey]; }) ? ui[modeKey] : '1';
  const select = selectInput(mode, DAMAGE_MULTIPLIER_OPTIONS, function (v) {
    ui[modeKey] = v;
    if (v !== 'custom') ui[valueKey] = Number(v);
    UI.renderToolOptions(true);
  });
  select.id = prefix.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }) + '-multiplier';
  select.setAttribute('aria-label', title);
  const out = [h('label', {class:'hit-option', for:select.id, title:note}, h('span', null, label), select)];
  if (mode === 'custom') {
    const input = h('input', {type:'number', id:select.id.replace(/-multiplier$/, '-custom'), class:'damage-multiplier-custom',
      min:'0.01', step:'0.01', value:ui[valueKey] === null ? '' : ui[valueKey], placeholder:'倍率', autocomplete:'off',
      'aria-label':title + '自定义值', title:'大于 0，最多两位小数',
      oninput:function (ev) { ui[valueKey] = U.parseNum(ev.target.value); syncDamageRoundingControl(); }});
    out.push(input);
  }
  return out;
}
function damageHasFraction() {
  const ui = App.state.ui;
  return [ui.damageAttackMultiplier, ui.damageDefenseMultiplier].some(function (v) { return U.isNum(v) && Math.round(v) !== v; });
}
function damageRoundingControl() {
  if (!damageHasFraction()) return [];
  const select = selectInput(App.state.ui.damageRounding, [{id:'floor', label:'向下取整'}, {id:'ceil', label:'向上取整'}], function (v) {
    App.state.ui.damageRounding = v === 'ceil' ? 'ceil' : 'floor';
  });
  select.id = 'damage-rounding';
  select.setAttribute('aria-label', '小数取整方式');
  return [h('label', {class:'hit-option', for:select.id,
    title:'任一倍率乘出小数时按此规则取整；攻击与防御两次乘法各取整一次，两侧共用同一规则'}, h('span', null, '取整'), select)];
}
// 自定义数字框只改 value 时不重建整条工具条（避免丢焦点），在这里原地补上 / 收起取整选项。
function syncDamageRoundingControl() {
  const slot = document.getElementById('damage-rounding-slot');
  if (!slot) return;
  const current = document.getElementById('damage-rounding');
  const group = current && current.closest('label');
  if (!damageHasFraction()) { if (group) group.remove(); }
  else if (!current) slot.replaceChildren.apply(slot, damageRoundingControl());
}
UI.renderToolOptions = function (force) {
  const box = $('tool-options'), id = Tools.currentId, tool = Tools.current();
  const sig = toolOptionsSignature(id);
  if (!tool || (!force && UI._optTool === id && UI._optSig === sig)) return;
  UI._optTool = id; UI._optSig = sig;
  const ui = App.state.ui;
  const kids = [];
  // 工具说明不常驻选项条：改由顶栏工具按钮的悬停气泡给出（见 UI.initTip）。
  if (id === 'select') {
    kids.push(h('span', {class:'muted'}, '框选类型：'));
    [['token', '棋子'], ['area', '形状'], ['terrain', '地形']].forEach(function (entry) {
      kids.push(h('label', {class:'check'}, h('input', {type:'checkbox', 'data-marquee-kind': entry[0], checked: !!ui.marqueeFilter[entry[0]],
        onchange: function (ev) { ui.marqueeFilter[entry[0]] = ev.target.checked; }}), h('span', null, entry[1])));
    });
    kids.push(h('span', {class:'muted', style:{marginLeft:'4px'}}, '距离图：'));
    [['off', '关闭'], ['manhattan', '直角距离'], ['chebyshev', '棋盘距离']].forEach(function (entry) {
      kids.push(h('label', {class:'check'}, h('input', {type:'radio', name:'distance-map-mode', 'data-distance-map': entry[0],
        checked: ui.distanceMap === entry[0],
        onchange: function (ev) {
          if (!ev.target.checked) return;
          ui.distanceMap = entry[0]; Render.requestDraw();
          if (entry[0] !== 'off' && !Render.distanceMapSpec(App.scene())) UI.toast('距离图需要单选一枚可见棋子，点选棋子后会自动显示', 'warn');
        }}), h('span', null, entry[1])));
    });
  } else if (id === 'fog') {
    const brushLabel = h('span', {class:'muted'}, '笔刷 ' + ui.fogBrush + ' 格');
    kids.push(
      btn('笔刷揭示', function () { ui.fogMode = 'reveal'; UI.renderToolOptions(true); }, {cls:'small' + (ui.fogMode === 'reveal' ? ' active' : '')}),
      btn('笔刷遮盖', function () { ui.fogMode = 'cover'; UI.renderToolOptions(true); }, {cls:'small' + (ui.fogMode === 'cover' ? ' active' : '')}),
      h('input', {type:'range', min:1, max:11, step:2, value: ui.fogBrush, oninput: function (ev) { ui.fogBrush = Number(ev.target.value); brushLabel.textContent = '笔刷 ' + ui.fogBrush + ' 格'; Render.requestDraw(); }}),
      brushLabel,
      btn('全部遮盖', function () { Actions.fogAll(true); }, {cls:'small'}),
      btn('全部揭示', function () { Actions.fogAll(false); }, {cls:'small'})
    );
  } else if (id === 'shape') {
    const ps = App.pendingShape();
    let desc = '未选择（请在左侧“形状库”菜单中点击“放置”）';
    if (ps) {
      const geo = Shapes.resolve(App.project(), { templateId: ps.tpl.id, params: ps.params, rotation: ps.rotation });
      desc = ps.tpl.name + (geo ? '（' + geo.cols + '×' + geo.rows + '）' : '') + (ps.rotation ? ' · 旋转 ' + ps.rotation * 90 + '°' : '');
    }
    kids.push(h('span', {class:'muted'}, '当前模板：' + desc));
  } else if (id === 'line') {
    // 线条工具：当前预设（左侧“形状库 → 线条”切换）与新线条的吸附设置
    const preset = Schema.LINE_PRESETS[ui.linePreset] || Schema.LINE_PRESETS.none;
    const snapSel = selectInput(ui.lineSnap, Grid.SNAP_MODES, function (v) { ui.lineSnap = v; });
    snapSel.id = 'line-snap'; snapSel.setAttribute('aria-label', '新线条的吸附设置');
    kids.push(h('span', {class:'muted'}, '当前预设：' + preset.label),
      h('label', {class:'hit-option', for:'line-snap'}, h('span', null, '吸附'), snapSel));
  } else if (id === 'measure') {
    kids.push(btn('清除测量线', function () { Tools.state.m = null; Render.requestDraw(); }, {cls:'small'}));
  } else if (id === 'terrain') {
    const pt = App.pendingTerrain();
    kids.push(h('span', {class:'muted'}, '当前纹理：' + (pt.def ? pt.def.name : '纯色（无纹理）') + ' · 在左侧“形状库 → 地形”里切换'));
  } else if (id === 'hit') {
    const hitValue = h('input', {type:'number', id:'hit-value', class:'hit-value', step:'1', value: ui.hitValue === null ? '' : ui.hitValue,
      placeholder:'d20＋加值后的最终结果', 'aria-label':'命中值', autocomplete:'off',
      oninput: function (ev) { ui.hitValue = U.parseNum(ev.target.value); }});
    const hitRange = h('select', {id:'hit-range', 'aria-label':'命中范围',
      onchange: function (ev) { ui.hitRange = U.clamp(Math.round(Number(ev.target.value) || 1), 1, 5); Render.requestDraw(); }},
      [1, 2, 3, 4, 5].map(function (n) { return h('option', {value:String(n)}, n + ' 格'); }));
    hitRange.value = String(ui.hitRange);
    // 命中工具条与伤害工具条一样固定两行：第一行是发起者与判定参数，第二行是阵营过滤器与操作按钮。
    kids.push(
      h('div', {class:'tool-options-row'},
        initiatorGroup('hit'),
        h('label', {class:'hit-option', for:'hit-value'}, h('span', null, '命中值'), hitValue),
        h('label', {class:'hit-option', for:'hit-range'}, h('span', null, '命中范围'), hitRange)),
      h('div', {class:'tool-options-row'},
        factionFilterGroup('hit'),
        btn('清除命中标记', function () { UI.clearHitMarks(); }, {id:'btn-clear-hit-marks', cls:'small', title:'清除当前场景全部棋子的 HIT! / MISS 标记（可撤销；不修改任何数值）'}),
        h('span', {class:'spacer'}),
        btn('退出命中工具', function () { Tools.set('select'); }, {cls:'small'}))
    );
  } else if (id === 'damage') {
    const damageValue = h('input', {type:'number', id:'damage-value', class:'damage-value', min:'0', step:'1', value: ui.damageValue === null ? '' : ui.damageValue,
      placeholder:'减免前的伤害值', 'aria-label':'伤害值', autocomplete:'off',
      oninput: function (ev) { ui.damageValue = U.parseNum(ev.target.value); }});
    // 类型下拉没有“请选择”：默认“物理（甲）”，状态里出现空值 / 非法值时也回到它；只有第二类型可以为空。
    const typeOptions = Schema.RESISTANCE_TYPES.map(function (t) { return { id: t.id, label: t.label + '（' + t.short + '）' }; });
    const typeOptions2 = [{ id: '', label: '无（单属性）' }].concat(typeOptions);
    if (!Schema.RESISTANCE_TYPE_MAP[ui.damageType]) ui.damageType = Schema.DEFAULT_DAMAGE_TYPE;
    const damageType = selectInput(ui.damageType, typeOptions, function (v) {
      ui.damageType = v;
      if (ui.damageType2 === v) ui.damageType2 = '';
      UI.renderToolOptions(true);
    });
    damageType.id = 'damage-type'; damageType.setAttribute('aria-label', '伤害类型');
    const damageType2 = selectInput(ui.damageType2, typeOptions2, function (v) { ui.damageType2 = v; });
    damageType2.id = 'damage-type2'; damageType2.setAttribute('aria-label', '第二伤害类型（可选）');
    const damageRange = h('select', {id:'damage-range', 'aria-label':'伤害范围',
      onchange: function (ev) { ui.damageRange = U.clamp(Math.round(Number(ev.target.value) || 1), 1, 5); Render.requestDraw(); }},
      [1, 2, 3, 4, 5].map(function (n) { return h('option', {value:String(n)}, n + ' 格'); }));
    damageRange.value = String(ui.damageRange);
    // “忽视抗性”是本次伤害判定的可选参数：勾选后按数值把对应类型的有效抗性调低（最低 0）。
    const damageIgnore = h('input', {type:'checkbox', id:'damage-ignore', checked: ui.damageIgnore,
      onchange: function (ev) { ui.damageIgnore = ev.target.checked; }});
    const damageIgnoreValue = h('input', {type:'number', id:'damage-ignore-value', class:'damage-ignore-value', min:'0', step:'1',
      value: ui.damageIgnoreValue === null ? '' : ui.damageIgnoreValue, placeholder:'点数', 'aria-label':'忽视抗性值', autocomplete:'off',
      title:'勾选后填写非负整数：对应伤害类型的正抗性先减去此值，最低为 0；没有抗性或负抗性（弱点）不会被降成更负',
      oninput: function (ev) { ui.damageIgnoreValue = U.parseNum(ev.target.value); }});
    // 伤害工具条固定两行：第一行是判定参数，第二行是阵营过滤器、忽视抗性与操作按钮。
    const scaleGroup = h('span', {class:'damage-scale-group'},
      h('span', {class:'muted'}, '倍率：'),
      ...damageMultiplierGroup('damageAttack', 'damageAttackMultiplier', '攻击（抗性前）',
        '攻击倍率（抗性前）', '在计算抗性前乘基础伤害，只乘伤害值，不乘抗性'),
      ...damageMultiplierGroup('damageDefense', 'damageDefenseMultiplier', '防御（抗性后）',
        '防御倍率（抗性后）', '在抗性之后、扣护盾 / 装甲之前乘伤害；只乘伤害值，不乘抗性或护盾 / 装甲余额'),
      h('span', {id:'damage-rounding-slot'}, ...damageRoundingControl()));
    kids.push(
      h('div', {class:'tool-options-row'},
        initiatorGroup('damage'),
        h('label', {class:'hit-option', for:'damage-value'}, h('span', null, '伤害值'), damageValue),
        h('label', {class:'hit-option', for:'damage-type'}, h('span', null, '类型'), damageType),
        h('label', {class:'hit-option', for:'damage-type2'}, h('span', null, '第二类型'), damageType2),
        h('label', {class:'hit-option', for:'damage-range'}, h('span', null, '范围'), damageRange)),
      h('div', {class:'tool-options-row'},
        factionFilterGroup('damage'),
        scaleGroup,
        h('span', {class:'damage-ignore-group'},
          h('label', {class:'hit-option', for:'damage-ignore', title:'勾选并填写非负整数后，对应伤害类型的正抗性先减去该值（最低为 0，不会变成负抗性；负抗性弱点原样保留）'}, damageIgnore, h('span', null, '忽视抗性')),
          damageIgnoreValue),
        btn('处理伤害', function () { UI.processDamage(); }, {id:'btn-apply-damage', cls:'small primary', title:'结算当前场景全部待处理伤害：先扣首条（冻结净值），再按当时抗性逐条结算队列，依次扣护盾、装甲和生命值；耗尽的池清除附带抗性（可撤销）'}),
        btn('清除伤害标记', function () { UI.clearDamageMarks(); }, {id:'btn-clear-damage-marks', cls:'small', title:'只清除当前场景全部棋子的首条与队列，不扣生命值、护盾或装甲（可撤销）'}),
        btn('处理明细', function () { UI.openDamageDetail(); }, {id:'btn-damage-detail', cls:'small', title:'查看上次“处理伤害”的逐条明细，以及当前场景各棋子的待处理首条与队列（只读）'}),
        h('span', {class:'spacer'}),
        btn('退出伤害工具', function () { Tools.set('select'); }, {cls:'small'}))
    );
  }
  if (id !== 'select' && id !== 'hit' && id !== 'damage') kids.push(h('span', {class:'spacer'}), btn('退出' + tool.label + '工具', function () { Tools.set('select'); }, {cls:'small'}));
  box.classList.toggle('two-rows', id === 'hit' || id === 'damage');
  box.replaceChildren.apply(box, kids);
};

// ---------- 顶栏工具子菜单：如“指示”入口展开后可选“测量 / 指示” ----------
UI.toolMenu = { open: null };   // open: 菜单 ID（'indicate'）或 null

UI.syncToolMenuButtons = function () {
  document.querySelectorAll('#tool-buttons .tool-menu-btn').forEach(function (b) {
    const on = UI.toolMenu.open === b.getAttribute('data-menu');
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
  });
};
UI.toggleToolMenu = function (menuId) {
  if (!Tools.menus[menuId]) return;
  if (UI.toolMenu.open === menuId) { UI.closeToolMenu(); return; }
  UI.closeShapeMenu();
  UI.hideMenu();
  UI.toolMenu.open = menuId;
  UI.renderToolMenu();
};
UI.renderToolMenu = function () {
  const root = $('tool-menu-root'), id = UI.toolMenu.open, group = id && Tools.menus[id];
  const anchor = id && document.querySelector('#tool-buttons .tool-menu-btn[data-menu="' + id + '"]');
  if (!group || !anchor) { UI.toolMenu.open = null; root.replaceChildren(); UI.syncToolMenuButtons(); return; }
  const box = h('div', {class:'tool-submenu', id:'tool-submenu', role:'menu', 'aria-label': group.label},
    group.tools.map(function (toolId) {
      const def = Tools.defs[toolId];
      if (!def) return null;
      const on = Tools.currentId === toolId;
      return h('button', {type:'button', class:'tool-subitem' + (on ? ' active' : ''), role:'menuitem', 'data-tool': toolId,
        'aria-current': on ? 'true' : null, title: def.hint || '',
        onclick: function () {
          UI.closeToolMenu();
          Tools.set(Tools.currentId === toolId ? 'select' : toolId);   // 再次选择当前子工具即回到选择工具
        }}, def.label);
    }));
  root.replaceChildren(box);
  // 定位在入口按钮正下方并保持完整可见；下方放不下时翻到按钮上方。
  const r = anchor.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight;
  let top = r.bottom + 4;
  if (top + hgt > window.innerHeight - 6) top = Math.max(6, r.top - hgt - 4);
  box.style.left = Math.max(6, Math.min(r.left, window.innerWidth - w - 6)) + 'px';
  box.style.top = top + 'px';
  UI.syncToolMenuButtons();
};
UI.closeToolMenu = function () {
  if (!UI.toolMenu.open) return;
  UI.toolMenu.open = null;
  $('tool-menu-root').replaceChildren();
  UI.syncToolMenuButtons();
};

// ---------- 顶栏悬停气泡：把顶栏元素的 title 升级成即时、深色、可键盘聚焦的提示 ----------
// 只接管 #topbar 里的 title（工具按钮的工具说明、撤销 / 重做的当前操作等），其余位置的 title 保持浏览器默认。
// 显示期间把 title 临时摘下，避免系统气泡稍后再弹一次；收起时原样放回。
UI.tip = { anchor: null, text: '', pending: null, timer: 0 };
const TIP_DELAY = 220;   // 鼠标扫过顶栏时的停顿阈值（毫秒）；键盘聚焦不延迟

function tipAnchorAt(target) {
  if (!target || !target.closest) return null;
  if (UI.tip.anchor && UI.tip.anchor.contains(target)) return UI.tip.anchor;
  return target.closest('#topbar [title]');
}
function clearTipTimer() {
  const t = UI.tip;
  if (t.timer) { clearTimeout(t.timer); t.timer = 0; }
  t.pending = null;
}
// 设置一个顶栏元素的说明文字；气泡正显示着它时只记下新值，收起时放回（不覆盖成旧值）。
function setTipText(el, text) {
  if (UI.tip.anchor === el) { UI.tip.text = text; return; }
  el.title = text;
}
UI.hideTip = function () {
  const t = UI.tip, a = t.anchor;
  clearTipTimer();
  if (!a) return;
  if (!a.hasAttribute('title')) a.setAttribute('title', t.text);
  a.removeAttribute('aria-describedby');
  t.anchor = null; t.text = '';
  $('tip-root').replaceChildren();
};
function showTip(anchor) {
  const text = anchor.getAttribute('title');
  if (!text) return;
  UI.hideTip();
  const t = UI.tip;
  t.anchor = anchor; t.text = text;
  anchor.removeAttribute('title');
  const box = h('div', {class:'tip', id:'ui-tip', role:'tooltip'});
  const title = anchor.getAttribute('data-tip-title');
  if (title) box.appendChild(h('div', {class:'tip-title'}, title));
  text.split('\n').forEach(function (line) { if (line) box.appendChild(h('div', {class:'tip-line'}, line)); });
  $('tip-root').appendChild(box);
  anchor.setAttribute('aria-describedby', 'ui-tip');
  // 定位在按钮正下方并保持完整可见；下方放不下时翻到按钮上方。
  const r = anchor.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight;
  let top = r.bottom + 6;
  if (top + hgt > window.innerHeight - 6) top = Math.max(6, r.top - hgt - 6);
  box.style.left = Math.max(6, Math.min(r.left, window.innerWidth - w - 6)) + 'px';
  box.style.top = top + 'px';
}
function scheduleTip(anchor) {
  const t = UI.tip;
  if (t.anchor && t.anchor !== anchor) UI.hideTip();
  clearTipTimer();
  t.pending = anchor;
  t.timer = setTimeout(function () {
    t.timer = 0; t.pending = null;
    if (anchor.isConnected && anchor.hasAttribute('title')) showTip(anchor);
  }, TIP_DELAY);
}
UI.initTip = function () {
  const bar = $('topbar');
  bar.addEventListener('pointerover', function (ev) {
    const a = tipAnchorAt(ev.target);
    if (a && a !== UI.tip.anchor) scheduleTip(a);
  });
  bar.addEventListener('pointerout', function (ev) {
    const a = tipAnchorAt(ev.target);
    if (!a || (ev.relatedTarget && a.contains(ev.relatedTarget))) return;
    if (a === UI.tip.anchor || a === UI.tip.pending) UI.hideTip();
  });
  bar.addEventListener('focusin', function (ev) {
    const a = tipAnchorAt(ev.target);
    if (a && a !== UI.tip.anchor) showTip(a);
  });
  bar.addEventListener('focusout', function (ev) {
    const a = tipAnchorAt(ev.target);
    if (a && a === UI.tip.anchor) UI.hideTip();
  });
  bar.addEventListener('click', function (ev) {
    const a = tipAnchorAt(ev.target);
    if (a && !a.hasAttribute('data-tool')) UI.hideTip();   // 会打开弹窗 / 子菜单或改变自身说明的按钮：先收起
  });
  document.addEventListener('pointerdown', function (ev) {
    const a = UI.tip.anchor;
    if (a && !a.contains(ev.target)) UI.hideTip();
  }, true);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') UI.hideTip(); });
  window.addEventListener('blur', UI.hideTip);
  window.addEventListener('resize', UI.hideTip);
};

// 单选棋子右键的“发起命中 / 发起伤害”：只切换工具并填写发起者，不掷骰、不判定、不写历史。
// 工具参数在切换工具后本来就保留，这里只更换发起者。
UI.startFromToken = function (toolId, tokenId) {
  if (toolId !== 'hit' && toolId !== 'damage') return false;
  if (!App.findToken(tokenId)) return false;
  if (Tools.currentId !== toolId) Tools.set(toolId);
  if (Tools.currentId !== toolId || !App.findToken(tokenId)) return false;
  App.state.ui[toolId + 'Initiator'] = tokenId;
  UI.renderToolOptions(true);
  Render.requestDraw();
  return true;
};

UI.judgeHit = function (square) {
  const ui = App.state.ui;
  const r = Actions.judgeHit(ui.hitValue, square, { factionId: ui.hitFaction, invert: ui.hitFactionInvert });
  if (!r.ok) {
    if (r.reason === 'invalid-hit') UI.toast('请先填写整数命中值（d20＋全部加值后的最终结果）', 'warn');
    else if (r.reason === 'invalid-faction') UI.toast('所选阵营已不存在，请重新选择目标阵营', 'warn');
    return r;
  }
  let msg;
  if (!r.total) msg = '命中范围内没有可判定的棋子';
  else if (!r.judged) msg = '命中范围内的棋子都没有填写回避值，未作判定';
  else msg = '命中判定：HIT! ' + r.hit + ' 枚，MISS ' + r.miss + ' 枚';
  if (r.missing.length) msg += '；' + r.missing.join('、') + ' 的回避值为空，不参与比较、原标记保持不变';
  if (r.filtered) msg += '；已按阵营过滤 ' + r.filtered + ' 枚，原标记保持不变';
  UI.toast(msg, r.missing.length || !r.judged ? 'warn' : 'ok');
  return r;
};
UI.clearHitMarks = function () {
  const r = Actions.clearHitMarks();
  if (!r.ok) return r;
  if (!r.cleared) { UI.toast('当前场景没有命中标记', 'warn'); return r; }
  UI.toast('已清除当前场景 ' + r.cleared + ' 枚棋子的命中 / 未命中标记（可撤销）', 'ok');
  return r;
};
// 数据表与右侧面板都走这里：只有提交值才调用，输入框里的临时空串不会直接清除池抗性。
UI.setPoolBalance = function (id, poolId, value, flags) {
  const pool = Schema.POOL_TYPE_MAP[poolId];
  const label = pool ? pool.label : '池';
  const r = Actions.setPoolBalance(id, poolId, value, flags);
  if (!r.ok) {
    if (r.reason === 'invalid-balance') UI.toast(label + '值必须是非负整数', 'warn');
    App.refresh({ left: false });   // 把输入框恢复为尚未改变的原值
    return r;
  }
  if (r.depleted) UI.toast(r.label + '已耗尽，全部附带抗性已清除（可撤销）', 'warn');
  else if (r.acquired) UI.toast('已获得 ' + r.value + ' 点' + r.label + '，附带抗性为空白，请在右侧面板手动设置', 'ok');
  return r;
};
UI.setPoolResistance = function (id, poolId, typeId, value) {
  const r = Actions.setPoolResistance(id, poolId, typeId, value, { left: false });
  if (!r.ok) {
    if (r.reason === 'invalid-resistance') UI.toast('附带抗性必须是整数（可为负数）', 'warn');
    UI.renderRight();
  }
  return r;
};
UI.judgeDamage = function (square) {
  const ui = App.state.ui;
  const types = ui.damageType ? [ui.damageType].concat(ui.damageType2 ? [ui.damageType2] : []) : [];
  // 未勾选“忽视抗性”时无论数值框里有什么都不参与计算；勾选后交给动作层校验非负整数。
  const ignore = ui.damageIgnore ? ui.damageIgnoreValue : 0;
  const scale = { attack: ui.damageAttackMultiplier, defense: ui.damageDefenseMultiplier, rounding: ui.damageRounding };
  const r = Actions.judgeDamage(ui.damageValue, types, square, ignore, { factionId: ui.damageFaction, invert: ui.damageFactionInvert }, scale);
  if (!r.ok) {
    if (r.reason === 'invalid-damage') UI.toast('请先填写非负整数伤害值（抗性应用前的数值）', 'warn');
    else if (r.reason === 'duplicate-type') UI.toast('两种伤害类型不能相同', 'warn');
    else if (r.reason === 'invalid-type') UI.toast('伤害类型无效，请重新选择类型；双属性需选择第二种不同的类型', 'warn');
    else if (r.reason === 'invalid-ignore') UI.toast('忽视抗性值必须填写非负整数（0 或留空表示不忽视）', 'warn');
    else if (r.reason === 'invalid-attack') UI.toast('攻击倍率必须填写大于 0、最多两位小数的数值', 'warn');
    else if (r.reason === 'invalid-defense') UI.toast('防御倍率必须填写大于 0、最多两位小数的数值', 'warn');
    else if (r.reason === 'invalid-rounding') UI.toast('取整方式无效，请选择向下取整或向上取整', 'warn');
    else if (r.reason === 'damage-overflow') UI.toast('倍率折算后的伤害超出可表示范围，请降低伤害值或倍率', 'warn');
    else if (r.reason === 'invalid-scale') UI.toast('伤害倍率参数无效，请检查两个倍率与取整选项', 'warn');
    else if (r.reason === 'invalid-faction') UI.toast('所选阵营已不存在，请重新选择目标阵营', 'warn');
    else if (r.reason === 'queue-full') UI.toast('有 ' + r.queueFull + ' 枚棋子的伤害队列已满（上限 ' + Schema.DAMAGE_QUEUE_MAX + ' 条），请先处理伤害；本次没有写入任何伤害', 'warn');
    return r;
  }
  let msg;
  if (!r.total) msg = '伤害范围内没有可判定的棋子';
  else {
    const parts = [];
    if (r.head) {
      let head = '新增首条 ' + r.head + ' 枚';
      if (r.damaged) head += '，' + r.damaged + ' 枚共 ' + r.totalDamage + ' 点待处理伤害';
      if (r.zero) head += '，' + r.zero + ' 枚 ZERO（抗性后无伤害）';
      parts.push(head);
    }
    if (r.queued) parts.push('入队 ' + r.queued + ' 枚（原始伤害合计 ' + r.queuedDamage + '，处理时才算抗性）');
    msg = '伤害判定：' + parts.join('；');
    if (r.ignoreResistance > 0) msg += '；本次忽视抗性 ' + r.ignoreResistance;
    if (r.filtered) msg += '；已按阵营过滤 ' + r.filtered + ' 枚，原标记保持不变';
  }
  UI.toast(msg, r.total ? 'ok' : 'warn');
  return r;
};
UI.processDamage = function () {
  const r = Actions.processDamage();
  if (!r.ok) return r;
  if (!r.processed) { UI.toast('当前场景没有待处理的伤害标记', 'warn'); return r; }
  const scene = App.scene();
  UI.lastDamageReport = { sceneName: scene ? scene.name : '', at: U.timeStr(Date.now()), result: r };
  const parts = [];
  if (r.shieldAbsorbed) parts.push('护盾吸收 ' + r.shieldAbsorbed + ' 点');
  if (r.armorAbsorbed) parts.push('装甲吸收 ' + r.armorAbsorbed + ' 点');
  parts.push(r.hpDamage ? '生命值扣除 ' + r.hpDamage + ' 点' : '生命值未扣除');
  let msg = '已处理 ' + r.processed + ' 枚棋子：' + parts.join('，') + '，并清除伤害标记（可撤销）';
  if (r.queued) msg += '；队列结算 ' + r.queued + ' 条';
  if (r.depletedPools && r.depletedPools.length) {
    const labels = ['护盾', '装甲'].map(function (label) {
      const n = r.depletedPools.filter(function (x) { return x.label === label; }).length;
      return n ? label + '耗尽 ' + n + ' 个' : '';
    }).filter(Boolean);
    msg += '；' + labels.join('、') + '，附带抗性已清除';
  }
  msg += '；逐条明细见“处理明细”';
  UI.toast(msg, 'ok');
  return r;
};
UI.clearDamageMarks = function () {
  const r = Actions.clearDamageMarks();
  if (!r.ok) return r;
  if (!r.cleared) { UI.toast('当前场景没有伤害标记', 'warn'); return r; }
  UI.toast('已清除当前场景 ' + r.cleared + ' 枚棋子的伤害标记' + (r.clearedQueue ? '（含队列 ' + r.clearedQueue + ' 条）' : '') + '，生命值、护盾与装甲均未改动（可撤销）', 'ok');
  return r;
};

// ---------- 处理明细 ----------
// 只保留最近一次“处理伤害”的结果：存在内存里，不进工程、历史和导出；撤销或重做那条历史后清空。
UI.lastDamageReport = null;
function damageTypeNames(types) {
  return (types || []).map(function (id) { return Schema.RESISTANCE_TYPE_MAP[id] ? Schema.RESISTANCE_TYPE_MAP[id].label : String(id); }).join('＋');
}
function damageMultiplierText(value) {
  return String(Math.round(value * 100) / 100);
}
// 队列项 / 明细行在忽略抗性之外还可能带提交时的攻击、防御倍率与取整方式。
// 默认 ×1 与向下取整不写进字符串，旧明细文案保持不变。
function damageQueueSuffix(entry) {
  const parts = [];
  const factors = [];
  const a = entry.attackMultiplier === undefined ? 1 : entry.attackMultiplier;
  const d = entry.defenseMultiplier === undefined ? 1 : entry.defenseMultiplier;
  if (a !== 1) factors.push('攻击 ×' + damageMultiplierText(a));
  if (d !== 1) factors.push('防御 ×' + damageMultiplierText(d));
  if (factors.length) {
    parts.push(factors.join('、'));
    const aHundredths = Schema.damageMultiplierHundredths(a);
    const dHundredths = Schema.damageMultiplierHundredths(d);
    if ((aHundredths !== null && aHundredths % 100 !== 0) || (dHundredths !== null && dHundredths % 100 !== 0)) {
      parts.push(entry.rounding === 'ceil' ? '向上取整' : '向下取整');
    }
  }
  if (entry.ignore > 0) parts.push('忽视抗性 ' + entry.ignore);
  return parts.length ? '（' + parts.join('；') + '）' : '';
}
function damageLayersText(row) {
  const parts = [];
  if (row.shield) parts.push('护盾 ' + row.shield);
  if (row.armor) parts.push('装甲 ' + row.armor);
  if (row.hp) parts.push('生命值 ' + row.hp);
  return parts.length ? parts.join(' / ') : '未扣任何层';
}
function damageRowCells(row) {
  const note = [];
  (row.depleted || []).forEach(function (id) { note.push(Schema.POOL_TYPE_MAP[id].label + '耗尽，附带抗性已清除'); });
  if (row.kind === 'head') {
    return ['首条', '判定时已计抗性、倍率（冻结）', '—', row.net === 0 ? 'ZERO' : '-' + row.net, damageLayersText(row), note.join('；')];
  }
  if (row.net === 0) note.push('完全抵消');
  return ['队列 ' + row.index, damageTypeNames(row.types) + ' ' + row.value + damageQueueSuffix(row),
    String(row.resist), String(row.net), damageLayersText(row), note.join('；')];
}
function damageReportTable(rows) {
  return h('table', {class:'damage-report'},
    h('thead', null, h('tr', null, ['来源', '伤害', '有效抗性', '净值', '扣层', '备注'].map(function (title) { return h('th', null, title); }))),
    h('tbody', null, rows.map(function (row) {
      return h('tr', null, damageRowCells(row).map(function (cell, i) { return h('td', {class: i >= 2 && i <= 4 ? 'num' : null}, cell); }));
    })));
}
// “处理明细”弹窗：上次处理的逐条结算过程 + 当前场景各棋子的待处理首条与队列（只读，不提供单条删除）。
UI.openDamageDetail = function () {
  const scene = App.scene();
  const report = UI.lastDamageReport;
  const lastSection = h('div', {class:'damage-detail-section'},
    h('div', {class:'damage-detail-title'}, '上次处理明细'),
    report
      ? h('div', null,
          h('div', {class:'damage-detail-note'}, '场景“' + report.sceneName + '” · ' + report.at + '：处理 ' + report.result.processed + ' 枚棋子，护盾吸收 '
            + report.result.shieldAbsorbed + '、装甲吸收 ' + report.result.armorAbsorbed + '、生命值扣除 ' + report.result.hpDamage + '，队列结算 ' + report.result.queued + ' 条。'),
          h('div', {class:'damage-detail-box'}, report.result.details.map(function (d) {
            return h('div', {class:'damage-token'}, h('div', {class:'damage-token-name'}, d.name), damageReportTable(d.rows));
          })))
      : h('div', {class:'muted small-text'}, '还没有处理记录。点“处理伤害”后，这里会列出每枚棋子每一条伤害的结算过程。'));
  const hasHead = function (t) { return Number.isSafeInteger(t.data.damageMark) && t.data.damageMark >= 0; };
  const pending = scene ? scene.tokens.filter(function (t) { return hasHead(t) || Schema.damageQueueOf(t).length > 0; }) : [];
  const pendingSection = h('div', {class:'damage-detail-section'},
    h('div', {class:'damage-detail-title'}, '当前待处理（只读）'),
    h('div', {class:'damage-detail-note'}, '处理时先扣首条（已计抗性与倍率的冻结净值），再按队列顺序逐条用当时的抗性重算，并套用各项提交时记录的倍率与取整方式。这里不提供单条删除，误点请用撤销。'),
    pending.length
      ? h('div', {class:'damage-detail-box'}, pending.map(function (t) {
          const lines = [];
          if (hasHead(t)) lines.push('首条：' + (t.data.damageMark === 0 ? 'ZERO' : '-' + t.data.damageMark) + '（已计抗性、倍率，冻结）');
          Schema.damageQueueOf(t).forEach(function (entry, i) {
            lines.push('队列 ' + (i + 1) + '：' + damageTypeNames(entry.types) + ' ' + entry.value + damageQueueSuffix(entry) + '（处理时才算抗性）');
          });
          return h('div', {class:'damage-token'}, h('div', {class:'damage-token-name'}, t.base.name),
            h('div', {class:'damage-pending-lines'}, lines.map(function (line) { return h('div', null, line); })));
        }))
      : h('div', {class:'muted small-text'}, '当前场景没有待处理的伤害。'));
  UI.modal({ title: '处理明细', width: '760px', content: h('div', {class:'damage-detail'}, lastSection, pendingSection), actions: [{label:'关闭', kind:'primary'}] });
};

UI.updateZoom = function () {
  $('zoom-label').textContent = Math.round(Render.cam.scale * 100) + '%';
};
UI.updateSaveStatus = function () {
  const el = $('save-status'), s = App.save;
  let text = '尚未保存', cls = '';
  if (s.state === 'saving') { text = '保存中…'; cls = 'saving'; }
  else if (s.state === 'saved') { text = '已保存 ' + U.timeStr(s.lastAt); cls = 'saved'; }
  else if (s.state === 'failed') { text = '保存失败'; cls = 'failed'; }
  el.textContent = text;
  el.className = 'save-status ' + cls;
  setTipText(el, s.state === 'failed' ? '浏览器本地存储空间不足或不可用，请使用“导出工程”备份' : '工程自动保存在当前浏览器中，不上传任何服务');
};
UI.updateStatus = function (p) {
  const scene = App.scene(), tool = Tools.current();
  $('status-tool').textContent = tool ? '工具：' + tool.label : '';
  if (p && scene) {
    const c = Grid.cellAt(scene.grid, p.mx, p.my);
    $('status-pos').textContent = 'X ' + Math.round(p.mx) + '  Y ' + Math.round(p.my) + '  ·  格 (' + c.cx + ', ' + c.cy + ')';
  }
  if (scene) {
    const nT = scene.shapes.filter(function (s) { return s.kind === 'terrain'; }).length;
    const nL = scene.shapes.filter(function (s) { return s.kind === 'line'; }).length;
    $('status-info').textContent = scene.name + ' · 棋子 ' + scene.tokens.length + ' · 形状 ' + (scene.shapes.length - nT - nL) + (nL ? ' · 线条 ' + nL : '') + (nT ? ' · 地形 ' + nT : '') + ' · 缩放 ' + Math.round(Render.cam.scale * 100) + '%';
  }
};

// 每个形状上次的非零填充透明度：点“无色”后可恢复到这个值（只用于界面记忆，不写入工程数据）
UI.fillOpacityMemo = {};

// ---------- 形状库：一级菜单（内置 / 自定义），点击后在其右侧弹出二级菜单 ----------
UI.shapeMenu = { open: null };   // open: 'builtin' | 'custom' | null

function shapeMenuBtn(group, label, count) {
  const open = UI.shapeMenu.open === group;
  return h('button', {type:'button', class:'shape-menu-btn' + (open ? ' active' : ''), 'data-group': group,
    'aria-haspopup': 'true', 'aria-expanded': open ? 'true' : 'false',
    onclick: function () {
      UI.closeToolMenu();
      UI.shapeMenu.open = open ? null : group;
      UI.renderShapeMenu();
      UI.syncShapeMenuButtons();
    }},
    h('span', {class:'name'}, label), h('span', {class:'meta'}, count + ' 个'), h('span', {class:'arrow'}, open ? '▾' : '▸'));
}

function builtinTplItem(tpl) {
  const p = App.project(), ui = App.state.ui, gen = Shapes.GENERATORS[tpl.generator];
  const params = ui.shapeParams[tpl.id] || (ui.shapeParams[tpl.id] = gen.clamp({}));
  const sizeLabel = h('span', {class:'meta'});
  const updateLabel = function () {
    const g = Shapes.resolve(p, { templateId: tpl.id, params: params, rotation: ui.shapeRotation[tpl.id] || 0 });
    sizeLabel.textContent = g.cols + '×' + g.rows + ' · ' + (g.cells.length / 2) + ' 格';
  };
  const inputs = gen.params.map(function (pd) {
    return numInput(params[pd.key], function (ev) {
      params[pd.key] = U.int(ev.target.value, pd.min, pd.max, pd.def);
      ev.target.value = params[pd.key];
      updateLabel();
      UI.renderToolOptions(true);
      Render.requestDraw();
    }, {min: pd.min, max: pd.max, step: 1});
  });
  const item = h('div', {class:'tpl-item'},
    h('div', {class:'tpl-head'},
      h('span', {class:'name'}, tpl.name), sizeLabel,
      btn('放置', function () { UI.closeShapeMenu(); App.placeTemplate(tpl.id); }, {cls:'small primary'}),
      btn('旋转', function () { UI.rotateBuiltin(tpl.id); }, {cls:'small', title:'顺时针旋转 90°（只影响之后放置的形状）'}),
      iconBtn('复制', '复制为自定义形状后修改', function () { UI.openShapeEditor({templateId: tpl.id, mode:'new'}); })),
    h('div', {class:'tpl-params'}, gen.params.map(function (pd, i) { return labeled(pd.label, inputs[i]); })));
  updateLabel();
  return item;
}

function customTplItem(tpl) {
  return h('div', {class:'tpl-item'},
    h('div', {class:'tpl-head'},
      h('span', {class:'name', title: tpl.name + '（' + tpl.cols + '×' + tpl.rows + ' · ' + (tpl.cells.length / 2) + ' 格）'}, tpl.name),
      h('span', {class:'meta'}, tpl.cols + '×' + tpl.rows),
      btn('放置', function () { UI.closeShapeMenu(); App.placeTemplate(tpl.id); }, {cls:'small primary'}),
      btn('旋转', function () { Actions.rotateTemplate(tpl.id); }, {cls:'small', title:'顺时针旋转 90°（所有使用该形状的地方一起旋转）'}),
      iconBtn('编辑', '编辑该形状', function () { UI.openShapeEditor({templateId: tpl.id, mode:'edit'}); }),
      iconBtn('复制', '复制该形状', function () { Actions.duplicateTemplate(tpl.id); }),
      iconBtn('删除', '删除该形状', function () { Actions.deleteTemplate(tpl.id); }, 'danger')));
}

function shapeGroupItems(group) {
  const p = App.project();
  if (group === 'builtin') return Shapes.BUILTIN.filter(function (t) { return !t.hidden; }).map(builtinTplItem);
  if (group === 'terrain') return terrainSwatches();
  if (group === 'line') return linePresetItems();
  if (!p.shapeLibrary.length) return [h('div', {class:'empty-note'}, '还没有自定义形状。点击“新建自定义形状”创建，保存后可在所有场景里重复使用。')];
  return p.shapeLibrary.map(customTplItem);
}

// 线条预设：点一下进入线条工具并预设两端箭头（直线 / 单向箭头 / 双向箭头）
function linePresetItems() {
  const cur = App.state.ui.linePreset;
  return Object.keys(Schema.LINE_PRESETS).map(function (key) {
    const p = Schema.LINE_PRESETS[key];
    return h('button', {type:'button', class:'tex-swatch' + (key === cur ? ' active' : ''), 'data-line-preset': key,
      title: p.label + '：进入线条工具并预设两端箭头', onclick: function () { UI.pickLinePreset(key); }}, h('span', {class:'name'}, p.label));
  });
}
UI.pickLinePreset = function (key) {
  if (!Schema.LINE_PRESETS[key]) key = 'none';
  App.state.ui.linePreset = key;
  UI.closeShapeMenu();
  if (Tools.currentId !== 'line') Tools.set('line');
  else { UI.renderToolOptions(true); UI.updateStatus(); }
  Render.requestDraw();
};

// 地形库：按类别列出色板，点一下就选中这种纹理并进入地形工具
function terrainSwatches() {
  const cur = App.state.ui.pendingTerrain.texture;
  const sw = function (id, name) {
    const def = Textures.get(id);
    return h('button', {type:'button', class:'tex-swatch' + (id === cur ? ' active' : ''), title: def ? def.group + ' · ' + name : name, 'data-texture': id || '',
      onclick: function () { UI.pickTerrainTexture(id); }}, Textures.swatch(id, 32), h('span', {class:'name'}, name));
  };
  const els = [h('div', {class:'tex-grid'}, sw(null, '纯色'))];
  Textures.groups().forEach(function (g) {
    els.push(h('div', {class:'tex-group'}, g.group), h('div', {class:'tex-grid'}, g.items.map(function (d) { return sw(d.id, d.name); })));
  });
  return els;
}
UI.pickTerrainTexture = function (id) {
  App.state.ui.pendingTerrain.texture = id || null;
  UI.closeShapeMenu();
  if (Tools.currentId !== 'terrain') Tools.set('terrain');
  else { UI.renderToolOptions(true); UI.updateStatus(); }
  Render.requestDraw();
};

// 内置形状在形状库里的旋转属于放置设置：只影响之后放置的形状，不修改内置模板本身
UI.rotateBuiltin = function (templateId) {
  const ui = App.state.ui;
  ui.shapeRotation[templateId] = Shapes.normRotation((ui.shapeRotation[templateId] || 0) + 1);
  UI.renderShapeMenu();
  UI.renderToolOptions(true);
  Render.requestDraw();
};

UI.renderShapeMenu = function () {
  const root = $('submenu-root'), open = UI.shapeMenu.open;
  const anchor = open && App.project() ? document.querySelector('#left .shape-menu-btn[data-group="' + open + '"]') : null;
  if (!anchor) { UI.shapeMenu.open = null; root.replaceChildren(); return; }
  const box = h('div', {class:'shape-submenu', role:'menu'},
    h('div', {class:'shape-submenu-title'}, open === 'builtin' ? '内置形状' : open === 'custom' ? '自定义形状' : open === 'line' ? '线条' : '地形'),
    shapeGroupItems(open));
  root.replaceChildren(box);
  // 定位：贴着左侧栏右缘、与一级按钮顶部对齐；超出窗口时收回窗口内
  const r = anchor.getBoundingClientRect(), side = $('left').getBoundingClientRect();
  const w = box.offsetWidth, hgt = box.offsetHeight;
  let x = side.right + 4;
  if (x + w > window.innerWidth - 6) x = Math.max(6, Math.min(r.left, window.innerWidth - w - 6));
  box.style.left = x + 'px';
  box.style.top = Math.max(6, Math.min(r.top, window.innerHeight - hgt - 6)) + 'px';
};
UI.syncShapeMenuButtons = function () {
  document.querySelectorAll('#left .shape-menu-btn').forEach(function (b) {
    const on = b.getAttribute('data-group') === UI.shapeMenu.open;
    b.classList.toggle('active', on);
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
    b.querySelector('.arrow').textContent = on ? '▾' : '▸';
  });
};
UI.closeShapeMenu = function () {
  if (!UI.shapeMenu.open) return;
  UI.shapeMenu.open = null;
  $('submenu-root').replaceChildren();
  UI.syncShapeMenuButtons();
};

// ---------- 左侧面板：工程、场景、形状库、素材、显示 ----------
UI.renderLeft = function () {
  const root = $('left'), p = App.project(), scene = App.scene();
  if (!p || !scene) { root.replaceChildren(); UI.renderShapeMenu(); return; }
  const els = [];

  const index = App.state.index.some(function (e) { return e.id === p.id; })
    ? App.state.index
    : [{ id: p.id, name: p.name, sceneCount: p.scenes.length }].concat(App.state.index);
  els.push(section('工程', null,
    row(labeled('当前工程', h('select', {onchange: function (ev) { Actions.switchProject(ev.target.value); }},
      index.map(function (e) { return h('option', {value: e.id, selected: e.id === p.id}, e.name + '（' + e.sceneCount + ' 个场景）'); })))),
    row(labeled('工程名称', textInput(p.name, null, function (ev) { Actions.renameProject(ev.target.value); }))),
    row(btn('新建工程', function () { Actions.newProject(); }), btn('删除工程', function () { Actions.deleteProject(); }, {cls:'danger'})),
    row(btn('导出工程', function () { Actions.exportProject(); }, {cls:'primary'}), btn('导入工程', function () { $('file-project').click(); }))
  ));

  els.push(section('场景', [btn('新建', function () { Actions.addScene(); }, {cls:'small'})],
    h('ul', {class:'list'}, p.scenes.map(function (s) {
      return h('li', {class:'list-item' + (s.id === scene.id ? ' active' : '')},
        h('span', {class:'name', title:'切换到该场景', onclick: function () { App.switchScene(s.id); }}, s.name),
        h('span', {class:'meta'}, s.tokens.length + ' 棋子'),
        h('span', {class:'actions'},
          iconBtn('复制', '复制场景', function () { Actions.duplicateScene(s.id); }),
          iconBtn('改名', '重命名场景', function () { UI.prompt('场景名称', s.name, {title:'重命名场景'}).then(function (name) { if (name !== null) Actions.renameScene(s.id, name); }); }),
          iconBtn('删除', '删除场景', function () { Actions.deleteScene(s.id); }, 'danger')));
    }))
  ));

  els.push(section('形状库', [btn('新建自定义形状', function () { UI.openShapeEditor({mode:'new'}); }, {cls:'small'})],
    h('div', {class:'shape-menu'},
      shapeMenuBtn('builtin', '内置形状', Shapes.BUILTIN.filter(function (t) { return !t.hidden; }).length),
      shapeMenuBtn('custom', '自定义形状', p.shapeLibrary.length),
      shapeMenuBtn('terrain', '地形', Textures.defs.length),
      shapeMenuBtn('line', '线条', Object.keys(Schema.LINE_PRESETS).length))));

  const tokenAssets = Object.keys(p.assets).map(function (k) { return p.assets[k]; }).filter(function (a) { return a.kind === 'token'; });
  // 素材库不直接铺在侧栏里：侧栏只保留高频快捷按钮与“素材库（N）”入口，
  // 图片素材的缩略图、筛选、创建棋子、改名、删除都在弹出式素材库中完成。
  els.push(section('棋子与素材', [
    btn('素材库（' + tokenAssets.length + '）', function () { UI.openAssetLibrary(); }, {id:'btn-open-assets', cls:'small', title:'打开素材库：查看缩略图、创建棋子、改名或删除', attrs:{'aria-haspopup':'dialog'}})
  ],
    row(btn('纯色指示物', function () { Actions.addPlainToken(); }, {cls:'primary'}), btn('导入棋子图片', function () { $('file-token').click(); })),
    tokenAssets.length
      ? null
      : h('div', {class:'empty-note'}, '还没有棋子图片。导入后可重复创建带图片的棋子。')
  ));

  const cardCount = p.cards ? Object.keys(p.cards).length : 0;
  els.push(section('角色卡', [
    btn('角色卡库（' + cardCount + '）', function () { UI.openCardLibrary(); }, {id:'btn-open-cards', cls:'small', title:'打开角色卡库：查看原文、使用情况和编辑共享角色卡', attrs:{'aria-haspopup':'dialog'}})
  ]));

  // 阵营只在弹窗里管理：改名、新增阵营；棋子上的阵营在右侧面板切换。
  els.push(section('阵营', [
    btn('阵营设置（' + Schema.factionList(p).length + '）', function () { UI.openFactionSettings(); }, {id:'btn-open-factions', cls:'small', title:'打开阵营设置：修改阵营名称或新增阵营', attrs:{'aria-haspopup':'dialog'}})
  ]));

  const v = scene.view;
  els.push(section('显示', null, h('div', null,
    checkbox('网格', scene.grid.visible, function (val) { Actions.updateGrid({ visible: val }); }),
    checkbox('地形', v.terrain !== false, function (val) { Actions.setView('terrain', val); }),
    checkbox('形状', v.shapes, function (val) { Actions.setView('shapes', val); }),
    checkbox('棋子', v.tokens, function (val) { Actions.setView('tokens', val); }),
    checkbox('迷雾', v.fog, function (val) { Actions.setView('fog', val); }),
    checkbox('名称标签', v.labels, function (val) { Actions.setView('labels', val); }),
    checkbox('生命值条', v.bars, function (val) { Actions.setView('bars', val); })
  )));

  root.replaceChildren.apply(root, els);
  UI.renderShapeMenu();
};

// ---------- 素材库弹窗 ----------
// 当前工程的所有棋子图片素材（kind === 'token'）集中在这里：缩略图、名称 / 尺寸、按名称筛选。
// 每条素材可创建棋子、改名、删除，全部复用 Actions，数据、历史和撤销规则不变；
// 改名 / 删除 / 导入后原地刷新弹窗列表，不关闭弹窗。素材库只是界面，不写工程。
UI._assetLib = null;
UI.assetLibraryOpen = function () { return !!(UI._assetLib && UI._assetLib.root.isConnected); };
UI.refreshAssetLibrary = function () { if (UI.assetLibraryOpen()) UI._assetLib.refresh(); };
UI.openAssetLibrary = function () {
  if (UI.assetLibraryOpen()) {
    const input = $('asset-filter');
    if (input) input.focus();
    return UI._assetLib.handle;
  }
  let query = '';
  const tokenAssets = function () {
    const p = App.project();
    if (!p) return [];
    return Object.keys(p.assets).map(function (k) { return p.assets[k]; }).filter(function (a) { return a && a.kind === 'token'; });
  };
  const filter = h('input', {type:'text', id:'asset-filter', class:'asset-filter', placeholder:'按名称筛选素材…', 'aria-label':'按名称筛选素材', autocomplete:'off'});
  const count = h('span', {class:'muted small-text asset-count', 'aria-live':'polite'});
  const listBox = h('div', {class:'asset-list-box'});
  const root = h('div', {class:'asset-library', id:'asset-library'},
    h('div', {class:'asset-toolbar'},
      filter,
      btn('导入图片', function () { $('file-token').click(); }, {id:'btn-asset-import', cls:'small', title:'导入一张新的棋子图片素材'}),
      btn('清理未使用素材', function () { Actions.cleanupUnusedAssets(); }, {id:'btn-clean-unused-assets', cls:'small', title:'清理未使用素材：删除当前工程中没有被任何棋子使用的图片素材（可撤销）'})
    ),
    count,
    listBox
  );
  const refresh = function () {
    if (!root.isConnected) return;
    const all = tokenAssets();
    const q = query.trim().toLowerCase();
    const shown = q ? all.filter(function (a) { return String(a.name || '').toLowerCase().indexOf(q) >= 0; }) : all;
    count.textContent = q ? ('筛选：显示 ' + shown.length + ' / ' + all.length + ' 个素材') : ('共 ' + all.length + ' 个素材');
    if (!all.length) {
      listBox.replaceChildren(h('div', {class:'asset-empty empty-note'}, '还没有棋子图片素材。点上方“导入图片”添加一张，导入后可以反复创建棋子。'));
      return;
    }
    if (!shown.length) {
      listBox.replaceChildren(h('div', {class:'asset-empty empty-note'}, '没有名称包含“' + query.trim() + '”的素材。'));
      return;
    }
    const p = App.project();
    listBox.replaceChildren(h('ul', {class:'list asset-list'}, shown.map(function (a) {
      // 列表行只加载缩略图：已缓存的同步赋 src，其余先显示占位再按需生成（不赋完整素材 dataUrl）
      const thumb = p ? Thumbs.peek(p.id, a.id) : null;
      return h('li', {class:'list-item asset-row', 'data-asset-id': a.id},
        h('img', Object.assign({class:'asset-thumb', alt: a.name + ' 的缩略图', draggable:'false', 'data-asset-id': a.id}, thumb ? {src: thumb} : null)),
        h('div', {class:'asset-info'},
          h('div', {class:'name', title: a.name + '（' + a.w + '×' + a.h + ' 像素）'}, a.name),
          h('div', {class:'asset-meta'}, a.w + '×' + a.h + ' 像素')),
        h('div', {class:'asset-actions'},
          btn('创建棋子', function () { Actions.addImageToken(a.id); }, {cls:'small primary', title:'在当前场景用这张素材创建一枚图片棋子'}),
          btn('改名', function () { UI.renameAsset(a.id); }, {cls:'small', title:'重命名素材'}),
          btn('删除', function () { Actions.deleteAsset(a.id).then(function () { UI.refreshAssetLibrary(); }); }, {cls:'small asset-delete', title:'删除素材（可撤销）'})
        ));
    })));
    if (p) {
      const missing = shown.filter(function (a) { return !Thumbs.peek(p.id, a.id); }).map(function (a) { return a.id; });
      if (missing.length) {
        Thumbs.prioritize(p.id, missing);   // 当前可见行优先
        missing.forEach(function (id) {
          const img = listBox.querySelector('img.asset-thumb[data-asset-id="' + CSS.escape(id) + '"]');
          Thumbs.request(p.id, id, function (url) {
            if (!img || !img.isConnected) return;
            if (url) img.src = url; else img.setAttribute('data-thumb', 'failed');   // 失败只显示占位，不退回原图
          });
        });
      }
    }
  };
  filter.addEventListener('input', function () { query = filter.value; refresh(); });
  const handle = UI.modal({
    title: '素材库', width: '640px', content: root,
    actions: [{label:'关闭', kind:'primary'}],
    onClose: function () { if (UI._assetLib && UI._assetLib.handle === handle) UI._assetLib = null; }
  });
  handle.box.classList.add('asset-library-modal');
  handle.box.setAttribute('data-modal', 'assets');
  UI._assetLib = { handle: handle, root: root, refresh: refresh, getQuery: function () { return query; } };
  refresh();
  setTimeout(function () { if (filter.isConnected) filter.focus(); }, 0);
  return handle;
};

// ---------- 阵营设置弹窗 ----------
// 阵营名称和新增阵营都在这里改：改名直接改输入框（失焦或按 Enter 提交），新增在底部填名称后点“新增阵营”。
// 弹窗只是界面，阵营表本身通过 Actions 写入工程和撤销历史；弹窗开着时由 App.refresh 原地刷新。
UI._factionSettings = null;
UI.factionSettingsOpen = function () { return !!(UI._factionSettings && UI._factionSettings.root.isConnected); };
UI.refreshFactionSettings = function () { if (UI.factionSettingsOpen()) UI._factionSettings.refresh(); };
UI.factionNameError = function (reason) {
  if (reason === 'empty') return '阵营名称不能为空';
  if (reason === 'too-long') return '阵营名称最多 ' + Schema.FACTION_NAME_MAX + ' 个字';
  if (reason === 'duplicate') return '已经有同名的阵营';
  return '阵营不存在';
};
UI.renameFaction = function (id, name) {
  const r = Actions.renameFaction(id, name);
  if (!r.ok) { UI.toast(UI.factionNameError(r.reason), 'warn'); UI.refreshFactionSettings(); return r; }   // 失败时把输入框恢复成原名
  if (r.changed) UI.toast('已改名为“' + r.faction.name + '”（可撤销）', 'ok');
  return r;
};
UI.addFaction = function (name) {
  const r = Actions.addFaction(name);
  if (!r.ok) { UI.toast(UI.factionNameError(r.reason), 'warn'); return r; }
  const input = $('faction-new-name');
  if (input) input.value = '';
  UI.toast('已新增阵营“' + r.faction.name + '”（可撤销）', 'ok');
  return r;
};
UI.openFactionSettings = function () {
  if (UI.factionSettingsOpen()) {
    const input = $('faction-new-name');
    if (input) input.focus();
    return UI._factionSettings.handle;
  }
  const count = h('span', {class:'muted small-text faction-count', 'aria-live':'polite'});
  const listBox = h('div', {class:'faction-list-box'});
  const newName = h('input', {type:'text', id:'faction-new-name', class:'faction-new-name', maxlength: Schema.FACTION_NAME_MAX,
    placeholder:'新阵营名称', 'aria-label':'新阵营名称', autocomplete:'off',
    onkeydown: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); UI.addFaction(newName.value); } }});
  const root = h('div', {class:'faction-settings', id:'faction-settings'},
    count,
    listBox,
    h('div', {class:'faction-add-row'},
      newName,
      btn('新增阵营', function () { UI.addFaction(newName.value); }, {id:'btn-add-faction', cls:'small primary'})),
    h('div', {class:'muted small-text faction-note'},
      '内置阵营不能删除，只能改名；新增阵营的外形和边缘颜色与“无”相同。改名称不会改动任何棋子。'));
  const shapeLabel = function (shape) {
    const def = Schema.TOKEN_SHAPES.find(function (sh) { return sh.id === shape; });
    return def ? def.label : shape;
  };
  const refresh = function () {
    if (!root.isConnected) return;
    const p = App.project(), list = Schema.factionList(p);
    count.textContent = '共 ' + list.length + ' 个阵营';
    listBox.replaceChildren(h('ul', {class:'list faction-list'}, list.map(function (f) {
      const uses = Schema.factionUseCount(p, f.id);
      const nameInput = h('input', {type:'text', value: f.name, maxlength: Schema.FACTION_NAME_MAX, 'data-faction-name': f.id,
        'aria-label': '阵营名称', autocomplete:'off',
        onkeydown: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } },   // Enter 提交：失焦触发 change
        onchange: function (ev) { UI.renameFaction(f.id, ev.target.value); }});
      return h('li', {class:'list-item faction-row', 'data-faction-id': f.id},
        h('span', {class:'faction-swatch', 'data-shape': f.shape, style:{borderColor: f.borderColor},
          title: shapeLabel(f.shape) + ' · 边缘 ' + f.borderColor, 'aria-hidden':'true'}),
        h('div', {class:'faction-info'},
          nameInput,
          h('div', {class:'faction-meta muted small-text'},
            (f.builtin ? '内置 · ' : '') + shapeLabel(f.shape) + ' · ' + (uses ? '使用 ' + uses + ' 枚棋子' : '未被使用'))));
    })));
  };
  const handle = UI.modal({
    title: '阵营设置', width: '520px', content: root,
    actions: [{label:'关闭', kind:'primary'}],
    onClose: function () { if (UI._factionSettings && UI._factionSettings.handle === handle) UI._factionSettings = null; }
  });
  handle.box.classList.add('faction-settings-modal');
  handle.box.setAttribute('data-modal', 'factions');
  UI._factionSettings = { handle: handle, root: root, refresh: refresh };
  refresh();
  setTimeout(function () { if (newName.isConnected) newName.focus(); }, 0);
  return handle;
};

// ---------- 右侧面板：选中对象属性 / 场景设置 ----------
UI.renderRight = function () {
  const root = $('right'), scene = App.scene(), selected = App.selectedItems();
  if (!scene) { root.replaceChildren(); return; }
  let els;
  if (selected.length > 1) els = renderMultiSelection(selected);
  else if (selected.length === 1 && selected[0].type === 'token') els = renderTokenPanel(scene, selected[0].item);
  else if (selected.length === 1 && selected[0].type === 'shape') els = selected[0].item.kind === 'line' ? renderLinePanel(scene, selected[0].item) : renderShapePanel(scene, selected[0].item);
  else els = renderScenePanel(scene);
  root.replaceChildren.apply(root, els);
};

function renderMultiSelection(selected) {
  let tokens = 0, areas = 0, terrains = 0, lines = 0;
  selected.forEach(function (x) {
    if (x.type === 'token') tokens++;
    else if (x.item.kind === 'terrain') terrains++;
    else if (x.item.kind === 'line') lines++;
    else areas++;
  });
  const parts = [];
  if (tokens) parts.push('棋子 ' + tokens);
  if (areas) parts.push('形状 ' + areas);
  if (lines) parts.push('线条 ' + lines);
  if (terrains) parts.push('地形 ' + terrains);
  const lockedCount = selected.filter(function (x) { return App.itemLocked(x.type, x.item); }).length;
  const unlockedCount = selected.length - lockedCount;
  const actions = [
    btn('复制', function () { Clipboard.copySelection(); }, {cls:'small', title:'复制所选对象到应用内剪贴板（Ctrl+C）'}),
    btn('剪切', function () { Clipboard.cutSelection(); }, {cls:'small', title:'把所选对象放入剪贴板并移除原对象（Ctrl+X）'}),
    btn('创建副本', function () { Actions.createCopies(); }, {cls:'small', title:'立即向右下创建一批独立副本（Ctrl+D）'}),
    btn('锁定', function () { UI.setSelectionLocked(true); }, {cls:'small', disabled: unlockedCount === 0, title:'锁定选区内尚未锁定的对象（可撤销）'}),
    btn('解锁', function () { UI.setSelectionLocked(false); }, {cls:'small', disabled: lockedCount === 0, title:'解除选区内已锁定对象的锁定（可撤销）'}),
    btn('删除', function () { Actions.deleteSelection(); }, {cls:'small danger', title:'删除所有所选对象（Delete，可撤销）'})
  ];
  if (Clipboard.hasData()) actions.push(btn('粘贴', function () { Clipboard.paste(); }, {cls:'small', title:'粘贴剪贴板中的对象（Ctrl+V）'}));
  return [
    section('选区', actions,
      h('div', {id:'multi-selection-summary', style:{marginBottom:'8px'}}, '已选 ' + selected.length + ' 个对象：' + parts.join('、')),
      h('div', {class:'muted small-text'}, '整组移动时以鼠标抓住的对象为吸附基准；只要组内有锁定的对象或任意旋转的形状，整组不会移动。')),
    section('剪贴板与快捷键', null,
      h('div', {class:'muted small-text', style:{lineHeight:'1.8'}}, 'Ctrl+C 复制、Ctrl+X 剪切、Ctrl+V 粘贴、Ctrl+D 创建副本。'),
      h('div', {class:'muted small-text', style:{lineHeight:'1.8'}}, 'Ctrl+Z 撤销、Ctrl+Y 或 Ctrl+Shift+Z 重做。'),
      h('div', {class:'muted small-text', style:{lineHeight:'1.8'}}, '剪贴板只保留在当前工程和本次页面会话中，不写入工程文件。'))
  ];
}

// 多选批量锁定 / 解锁的界面入口：动作与历史都走 Actions，这里只负责提示。
UI.setSelectionLocked = function (locked) {
  const result = Actions.setSelectionLocked(locked);
  if (!result.changed) {
    UI.toast(locked ? '所选对象已全部锁定' : '选区内没有已锁定的对象');
    return;
  }
  UI.toast((locked ? '已锁定 ' : '已解锁 ') + result.changed + ' 个对象（可撤销）');
};

function renderScenePanel(scene) {
  const p = App.project(), g = scene.grid, sid = scene.id;
  const mapAsset = scene.map ? p.assets[scene.map.assetId] : null;
  const z = scene.size, ext = App.worldExtent(scene);
  const quiet = { left: false, right: false };
  const els = [];

  els.push(section('场景', null,
    row(labeled('场景名称', textInput(scene.name, null, function (ev) { Actions.renameScene(sid, ev.target.value); }))),
    row(labeled('背景颜色', colorInput(scene.background, function (ev) { Actions.setSceneProp('background', ev.target.value, '修改背景颜色', quiet); }))),
    h('div', {class:'muted small-text', style:{marginBottom:'6px'}},
      scene.map ? ('地图：' + (mapAsset ? mapAsset.name : '（图片缺失）') + '，' + scene.map.w + '×' + scene.map.h + ' 像素') : '尚未导入地图图片。'),
    row(btn(scene.map ? '替换地图' : '导入地图', function () { $('file-map').click(); }, {cls:'primary'}),
      scene.map ? btn('移除地图', function () { Actions.removeMap(); }) : null),
    row(labeled('宽（格）', numInput(z.cols, function (ev) {
        const v = U.parseNum(ev.target.value);
        if (v === null) { UI.renderRight(); return; }
        Actions.setMapSize(v, z.rows);
      }, {min: Schema.MAP_MIN, max: Schema.MAP_MAX, step: 1})),
        labeled('高（格）', numInput(z.rows, function (ev) {
        const v = U.parseNum(ev.target.value);
        if (v === null) { UI.renderRight(); return; }
        Actions.setMapSize(z.cols, v);
      }, {min: Schema.MAP_MIN, max: Schema.MAP_MAX, step: 1}))),
    h('div', {class:'muted small-text'},
      '地图范围 ' + ext.w + '×' + ext.h + ' 像素' + (z.auto ? ' · 尺寸跟随图片大小' : ' · 尺寸为手动指定')),
    scene.map && (scene.map.w > ext.w + 0.5 || scene.map.h > ext.h + 0.5)
      ? h('div', {class:'muted small-text'}, '图片超出地图范围的部分不显示。') : null,
    scene.map && !z.auto
      ? h('div', {style:{marginTop:'6px'}}, btn('按图片大小', function () { Actions.fitMapSize(); }, {cls:'small'})) : null
  ));

  const opLabel = labeled('透明度', rangeInput(g.opacity, 0, 1, 0.05, function (v) {
    opLabel.setLabel('透明度 ' + Math.round(v * 100) + '%');
    Actions.updateGrid({ opacity: v }, quiet);
  }, function () { UI.renderRight(); }));
  opLabel.setLabel('透明度 ' + Math.round(g.opacity * 100) + '%');
  els.push(section('网格', null,
    h('div', {style:{marginBottom:'8px'}}, checkbox('显示网格', g.visible, function (v) { Actions.updateGrid({ visible: v }); })),
    row(labeled('格子尺寸（像素）', numInput(g.size, function (ev) { Actions.updateGrid({ size: U.parseNum(ev.target.value) }); }, {min:4, max:4000, step:1})),
        labeled('网格颜色', colorInput(g.color, function (ev) { Actions.updateGrid({ color: ev.target.value }, quiet); }))),
    row(labeled('横向偏移', numInput(g.offsetX, function (ev) { Actions.updateGrid({ offsetX: U.parseNum(ev.target.value) }); })),
        labeled('纵向偏移', numInput(g.offsetY, function (ev) { Actions.updateGrid({ offsetY: U.parseNum(ev.target.value) }); }))),
    row(opLabel),
    // 每格距离和单位只影响测量，不常用，放在最后
    row(labeled('每格距离', numInput(g.distance, function (ev) { Actions.updateGrid({ distance: U.parseNum(ev.target.value) }); }, {min:0})),
        labeled('单位', textInput(g.unit, function (ev) { Actions.updateGrid({ unit: ev.target.value }, quiet); })))
  ));

  const f = scene.fog;
  els.push(section('战争迷雾', null,
    h('div', {style:{marginBottom:'8px'}}, checkbox('显示迷雾', f.enabled, function (v) { Actions.setFogEnabled(v); })),
    row(btn('全部遮盖', function () { Actions.fogAll(true); }), btn('全部揭示', function () { Actions.fogAll(false); })),
    h('div', {class:'muted small-text'},
      f.cols ? ('已遮盖 ' + Math.round(Fog.coveredRatio(f) * 100) + '%（迷雾格 ' + f.cols + '×' + f.rows + '）') : '尚未生成迷雾数据。使用迷雾工具或上方按钮时自动生成。'),
    h('div', {class:'muted small-text', style:{marginTop:'4px'}}, '迷雾只用于画面遮盖。笔刷模式与大小在顶部“迷雾”工具中调整。')
  ));
  return els;
}

// 右侧“护盾与装甲”：余额可在此或数据表修改；九项附带抗性只对余额为正的池显示并可编辑。
// 归零后旧抗性已真实清除，因此不保留禁用 / 灰显的旧输入框；重新获得后从这组空白输入开始。
function renderPoolEditor(t, pool) {
  const active = Schema.poolActive(t, pool.id);
  const value = t.data[pool.field];
  const balance = numInput(value, function (ev) {
    UI.setPoolBalance(t.id, pool.id, U.parseNum(ev.target.value), { left: false });
  }, { min: 0, step: 1 });
  balance.setAttribute('data-pool-balance', pool.id);
  balance.setAttribute('aria-label', pool.label + '值');
  const children = [
    row(labeled(pool.label + '值', balance)),
    h('div', {class:'pool-status' + (active ? ' active' : '')},
      active ? '附带抗性生效中 · 九项均可填写，可为负数，空白按 0'
        : pool.label + '未获得或已耗尽，附带抗性为空。把' + pool.label + '值提交为大于 0 的整数后，可在此重新设置。')
  ];
  if (active) {
    const bonus = Schema.normalizePoolResistances(t.data[pool.resField]);
    children.push(h('div', {class:'pool-res-grid'},
      Schema.RESISTANCE_TYPES.map(function (type) {
        const input = h('input', {type: 'number', step: '1', value: bonus[type.id],
          'data-pool-res': pool.id + ':' + type.id, 'aria-label': pool.label + '·' + type.label + '抗性',
          onchange: function (ev) { UI.setPoolResistance(t.id, pool.id, type.id, U.parseNum(ev.target.value)); }});
        return h('label', {class:'pool-res-field'}, h('span', null, type.label + '抗性'), input);
      })));
  }
  return h('div', {class:'pool-editor pool-' + pool.id + (active ? ' active' : ' inactive'), 'data-pool': pool.id}, children);
}

// 右侧面板改阵营：成功后重建右侧面板（外形、边缘颜色两个控件要显示新值）；阵营已失效时提示并恢复下拉框。
UI.setTokenFaction = function (id, factionId) {
  const r = Actions.setTokenFaction(id, factionId, { left: false });
  if (!r.ok) { UI.toast('所选阵营已不存在，请重新选择', 'warn'); UI.renderRight(); }
  return r;
};

function renderTokenPanel(scene, t) {
  const b = t.base, id = t.id;
  const live = { left: false, right: false };     // 实时编辑时不重建面板，避免输入框失去焦点
  const set = function (group, patch, label, flags) { Actions.updateToken(id, group, patch, label, flags || live); };
  const asset = b.assetId ? App.project().assets[b.assetId] : null;
  // 阵营下拉：改阵营会重设外形和边缘颜色（不改填充），所以提交后要重建面板，让下面两个控件显示新值。
  const factionSelect = selectInput(Schema.tokenFactionId(App.project(), t), Schema.factionList(App.project()).map(function (f) { return { id: f.id, label: f.name }; }),
    function (v) { UI.setTokenFaction(id, v); });
  factionSelect.id = 'token-faction';
  const els = [];

  els.push(section('棋子',
    [btn('创建副本', function () { Actions.duplicateToken(id); }, {cls:'small', title:'立即向右下创建一个独立副本（Ctrl+D）'}),
      btn('复制', function () { Clipboard.copySelection(); }, {cls:'small', title:'复制到应用内剪贴板（Ctrl+C）'}),
      btn('剪切', function () { Clipboard.cutSelection(); }, {cls:'small', title:'剪切到剪贴板并移除原对象（Ctrl+X）'}),
      btn('删除', function () { Actions.deleteToken(id); }, {cls:'small danger'})],
    row(labeled('名称', textInput(b.name, function (ev) { set('base', { name: ev.target.value }, '修改棋子名称'); })),
        labeled('缩写', textInput(b.abbr, function (ev) { set('base', { abbr: ev.target.value.slice(0, 3) }, '修改棋子缩写'); }, null, {maxlength: 3}), 'narrow')),
    row(labeled('尺寸（格）', numInput(b.sizeCells, function (ev) {
      const v = U.parseNum(ev.target.value);
      if (v === null) { UI.renderRight(); return; }
      set('base', { sizeCells: U.clamp(Math.round(v), Schema.TOKEN_SIZE_MIN, Schema.TOKEN_SIZE_MAX) }, '修改棋子尺寸', { left: false });
    }, {min: Schema.TOKEN_SIZE_MIN, max: Schema.TOKEN_SIZE_MAX, step: 1})),
        labeled('外形', selectInput(b.shape, Schema.TOKEN_SHAPES, function (v) { set('base', { shape: v }, '修改棋子外形', { left: false }); }))),
    row(labeled('阵营', factionSelect)),
    h('div', {class:'muted small-text', style:{marginBottom:'6px'}}, '改阵营会重设外形和边缘颜色，不改填充颜色。'),
    row(labeled('填充颜色', colorInput(b.color, function (ev) { set('base', { color: ev.target.value }, '修改棋子填充颜色'); })),
        labeled('边缘颜色', colorInput(b.borderColor, function (ev) { set('base', { borderColor: ev.target.value }, '修改棋子边缘颜色'); }))),
    row(tokenOpacityControl(id, b, 'fill', '填充透明度'), tokenOpacityControl(id, b, 'border', '边框透明度')),
    h('div', {class:'muted small-text', style:{marginBottom:'6px'}}, asset ? ('图片：' + asset.name + '（图片随填充透明度显示，填充颜色保留）') : '纯色指示物（未设置图片）'),
    row(btn(asset ? '更换图片' : '设置图片', function () { App.state.ui.tokenImageTarget = id; $('file-token-image').click(); }, {cls:'small'}),
      asset ? btn('移除图片', function () { set('base', { assetId: null }, '移除棋子图片', { left: false }); }, {cls:'small'}) : null),
    row(labeled('吸附', selectInput(b.snap, Grid.TOKEN_SNAP_MODES, function (v) { set('base', { snap: v }, '修改吸附', { left: false }); }))),
    h('div', {class:'muted small-text', style:{marginBottom:'8px'}},
      b.snap === 'off' ? '拖到哪停在哪' : b.snap === 'edge' ? '以棋子外接正方形的左上角对齐网格线，边缘落在网格线上' : '以棋子中心对齐所选位置'),
    h('div', {style:{margin:'0 0 6px'}},
      checkbox('锁定', b.locked, function (v) { set('base', { locked: v }, v ? '锁定棋子' : '解除锁定', { left: false }); }),
      checkbox('显示', b.visible, function (v) { set('base', { visible: v }, v ? '显示棋子' : '隐藏棋子', { left: false }); })),
    row(btn('置顶', function () { Actions.reorder('token', id, 'front'); }, {cls:'small'}),
        btn('上移', function () { Actions.reorder('token', id, 'up'); }, {cls:'small'}),
        btn('下移', function () { Actions.reorder('token', id, 'down'); }, {cls:'small'}),
        btn('置底', function () { Actions.reorder('token', id, 'back'); }, {cls:'small'})),
    labeled('备注', h('textarea', {rows:2, oninput: function (ev) { set('base', { note: ev.target.value }, '修改棋子备注'); }}, b.note))
  ));

  els.push(section('护盾与装甲', null, Schema.POOL_TYPES.map(function (pool) { return renderPoolEditor(t, pool); })));

  // 角色卡：未绑定时给入口，已绑定时显示卡名和识别到的生命值 / 法力值 / 精神值
  const card = Schema.cardOfToken(App.project(), t);
  els.push(section('角色卡', null,
    card
      ? h('div', null,
          h('div', {class:'card-name', title: card.name}, card.name || '（没有名字）'),
          h('div', {class:'muted small-text card-shared', title:'与使用同一张角色卡的其他棋子共享原文；可在左侧“角色卡库”里查看和编辑'}, '共享角色卡 · ' + Schema.cardUseCount(App.project(), card.id) + ' 枚棋子使用'),
          h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, UI.cardStatSummary(card)),
          row(btn('查看', function () { UI.openCardViewer(id); }, {cls:'small primary'}),
              btn('更换', function () { UI.openCardBind(id); }, {cls:'small'}),
              btn('解除绑定', function () { Actions.unbindCard(id); }, {cls:'small danger'})))
      : h('div', null,
          h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, '未绑定角色卡。'),
          btn('粘贴或导入角色卡', function () { UI.openCardBind(id); }))));

  els.push(section('显示', null, h('div', null,
    checkbox('名称标签', t.display.label, function (v) { set('display', { label: v }, '修改标签显示', { left: false }); }),
    checkbox('生命值条', t.display.hpBar, function (v) { set('display', { hpBar: v }, '修改血条显示', { left: false }); })
  )));

  // 护盾值和装甲值在上面的专用区域编辑，不再在下方“数据”里重复显示。
  const dataFields = Schema.FIELDS.filter(function (f) { return f.group === 'data' && !f.poolId; });
  const dataRows = [], usedDataFields = {};
  let deathRowsAdded = false, resGridAdded = false;
  const dataControl = function (f) {
    const v = Schema.getField(t, f.id);
    const input = f.type === 'number'
      ? numInput(v, function (ev) { Actions.setTokenField(id, f.id, U.parseNum(ev.target.value), { left: false }); }, {step: f.integer ? 1 : 'any'})
      : textInput(v, function (ev) { Actions.setTokenField(id, f.id, ev.target.value, live); });
    return labeled(f.label, input);
  };
  const addDeathRows = function () {
    if (deathRowsAdded) return;
    deathRowsAdded = true;
    // 死阈：留空时取最大生命值的一半；下方小字说明当前死阈和角色状态
    const th = App.deathThreshold(t), max = t.data.hpMax;
    const hasMax = U.isNum(max) && max > 0;
    let hint = hasMax
      ? (U.isNum(t.data.deathThreshold) ? (th === 0 ? '生命值降到 0 时死亡（没有死阈）。' : '生命值降到 -' + U.fmt(th) + ' 时死亡。') : '留空：取最大生命值的一半（当前 ' + U.fmt(th) + '），生命值降到 -' + U.fmt(th) + ' 时死亡。')
      : '没有最大生命值时不显示死阈条。';
    if (hasMax && U.isNum(t.data.hpCurrent) && t.data.hpCurrent <= 0) {
      hint += App.isDead(t) ? '已死亡。' : '已进入死阈，还差 ' + U.fmt(th + t.data.hpCurrent) + ' 点。';
    }
    dataRows.push(
      row(labeled('死阈', numInput(t.data.deathThreshold, function (ev) {
        const v = U.parseNum(ev.target.value);
        set('data', { deathThreshold: v === null ? null : U.clamp(Math.round(v), 0, 9999) }, '修改死阈', { left: false });
      }, {min: 0, max: 9999, step: 1}))),
      h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, hint));
  };
  // 当前 / 最大值配对的字段（hpCurrent + hpMax、mpCurrent + mpMax、spCurrent + spMax 以及扩展字段）
  // 放在同一行，右侧面板不用为每个数字单独占一行；死阈仍然紧跟在生命值下面。
  dataFields.forEach(function (f) {
    if (usedDataFields[f.id]) return;
    // 九项本体抗性不再各占一整行：集中放进一块 3 列网格（一行三个框），紧跟回避、在状态之前。
    if (f.tableGroup === 'resistance') {
      if (resGridAdded) return;
      resGridAdded = true;
      const resFields = dataFields.filter(function (x) { return x.tableGroup === 'resistance'; });
      resFields.forEach(function (x) { usedDataFields[x.id] = true; });
      dataRows.push(h('div', {class:'data-res-grid', 'data-res-grid':'body', role:'group', 'aria-label':'本体抗性'},
        resFields.map(function (x) { return dataControl(x); })));
      return;
    }
    usedDataFields[f.id] = true;
    const pair = f.id.slice(-7) === 'Current' ? dataFields.find(function (x) { return x.id === f.id.slice(0, -7) + 'Max'; }) : null;
    if (pair && !usedDataFields[pair.id]) {
      usedDataFields[pair.id] = true;
      dataRows.push(row(dataControl(f), dataControl(pair)));
    } else {
      dataRows.push(row(dataControl(f)));
    }
    if (usedDataFields.hpMax) addDeathRows();
  });
  els.push(section('数据', null, dataRows));
  return els;
}

// 棋子填充 / 边框透明度：拖动时实时预览，提交后刷新控件；单位与形状一致，100% 为完全不透明。
function tokenOpacityControl(id, b, kind, label) {
  const field = kind === 'fill' ? 'fillOpacity' : 'borderOpacity';
  const input = rangeInput(b[field], 0, 1, 0.05, function (v) {
    rowLabel.setLabel(label + ' ' + Math.round(v * 100) + '%');
    const patch = {};
    patch[field] = v;
    Actions.updateToken(id, 'base', patch, '修改棋子' + label, { left: false, right: false });
  }, function () { UI.renderRight(); });
  input.id = 'token-' + kind + '-opacity';
  input.setAttribute('data-token-opacity', kind);
  const rowLabel = labeled(label + ' ' + Math.round(b[field] * 100) + '%', input);
  return rowLabel;
}

// 把九项抗性压缩成非零项摘要；全抗已在解析时计入各类型，这里只展示最终抗性。
UI.resistanceBits = function (res) {
  const bits = [];
  Schema.RESISTANCE_TYPES.forEach(function (t) {
    const value = res && U.isNum(res[t.id]) ? Math.round(res[t.id]) : 0;
    if (value !== 0) bits.push(t.label + ' ' + value);
  });
  return bits;
};
UI.cardResistanceSourceLines = function (info) {
  const lines = [];
  if (!info || !info.resistanceLines) return lines;
  Schema.RESISTANCE_TYPES.forEach(function (t) { if (info.resistanceLines[t.id]) lines.push(info.resistanceLines[t.id]); });
  if (info.resistanceLines.all) lines.push(info.resistanceLines.all);
  return lines;
};
// 角色卡面板上的识别结果摘要（沿用“卡片生命值：…”的写法，后面补上法力值、精神值、回避和抗性）
UI.cardStatSummary = function (card) {
  const bits = [];
  if (card.vehicle) bits.push('载具卡');
  if (card.maxHp !== null && card.maxHp !== undefined) bits.push('卡片生命值：' + card.maxHp);
  if (card.maxMp !== null && card.maxMp !== undefined) bits.push('卡片法力值：' + card.maxMp);
  if (card.maxSp !== null && card.maxSp !== undefined) bits.push('卡片精神值：' + card.maxSp);
  if (card.evasion !== null && card.evasion !== undefined) bits.push('卡片回避值：' + card.evasion);
  if (card.shield !== null && card.shield !== undefined) bits.push('卡片护盾值：' + card.shield);
  if (card.armor !== null && card.armor !== undefined) bits.push('卡片装甲值：' + card.armor);
  const res = UI.resistanceBits(card.resistances);
  if (res.length) bits.push('卡片抗性：' + res.join('、'));
  const armorBits = UI.resistanceBits(card.armorResistances);
  if (armorBits.length) bits.push('装甲附带抗性：' + armorBits.join('、'));
  const shieldBits = UI.resistanceBits(card.shieldResistances);
  if (shieldBits.length) bits.push('护盾附带抗性：' + shieldBits.join('、'));
  return bits.length ? bits.join(' · ') : '没有从卡片识别到生命值、法力值、精神值、回避值、抗性、护盾值或装甲值';
};
// 角色卡识别结果的文字说明：绑定对话框（verb = '绑定'）与编辑共享卡对话框（verb = '保存'）共用。
// 载具卡（“分类：…载具…”）额外说明法力 / 精神清空、死阈为 0、回避取基础值和尺寸；带护盾 / 装甲的卡说明会写入池。
UI.cardInfoHint = function (r, verb) {
  const bind = verb !== '保存';
  const resBits = UI.resistanceBits(r.resistances);
  const hasResLines = Object.keys(r.resistanceLines).length > 0;
  const hasPools = r.shield !== null || r.armor !== null;
  const nothing = r.maxHp === null && r.maxMp === null && r.maxSp === null && r.evasion === null && !hasResLines && !hasPools && !r.vehicle;
  const found = [];
  if (r.maxHp !== null) found.push('最大生命值 ' + r.maxHp);
  if (r.maxMp !== null) found.push('最大法力值 ' + r.maxMp);
  if (r.maxSp !== null) found.push('最大精神值 ' + r.maxSp);
  if (r.evasion !== null) found.push('回避值 ' + r.evasion);
  if (hasResLines) found.push('抗性 ' + (resBits.length ? resBits.join('、') : '均为 0'));
  if (r.shield !== null) found.push('护盾值 ' + r.shield);
  if (r.armor !== null) found.push('装甲值 ' + r.armor);
  const hasVitals = r.maxHp !== null || r.maxMp !== null || r.maxSp !== null;
  const resetNote = verb + '后棋子的九项抗性会按角色卡重设（全抗已计入；未写的类型为 0）。';
  let text = (r.name ? '名字：' + r.name + '。' : (bind ? '没有读到名字，棋子名称保持不变。' : '没有读到名字。')) +
    (r.vehicle ? '识别为载具卡。' : '') +
    (found.length ? '识别到' + found.join('、') + '。' + (bind
      ? (hasVitals ? '绑定后对应的当前生命值 / 法力值 / 精神值会重置为最大值；' : '') + (r.evasion !== null ? '棋子的回避值会更新为识别值。' : '')
      : '保存后若卡名或数值有变化，会同步引用它的棋子。')
      : (bind ? '未识别到生命值、法力值、精神值或回避值：可以绑定，棋子的生命值、法力值和精神值保持不变，回避值会清空。' : '未识别到生命值、法力值、精神值或回避值：只更新卡文。')) +
    resetNote;
  const armorBits = UI.resistanceBits(r.armorResistances), shieldBits = UI.resistanceBits(r.shieldResistances);
  if (hasPools) {
    text += '卡上的护盾值 / 装甲值会写入棋子的护盾 / 装甲池' +
      (armorBits.length ? '（装甲池附带抗性：' + armorBits.join('、') + '）' : '') +
      (shieldBits.length ? '（护盾池附带抗性：' + shieldBits.join('、') + '）' : '') + '；卡上没写的池保持原样。';
  }
  if (r.vehicle) {
    text += '载具没有法力 / 精神：这两项会清空；装甲值写入装甲池（卡上没写按 0）；死阈为 0（生命值降到 0 即击毁）；' +
      (r.evasion === null ? '卡上的回避取决于驾驶员、没有基础值：回避留空；' : '回避按基础值写入，驾驶员加成请手动调整；') +
      (r.size !== null ? '尺寸按最大边长 ' + r.size + ' 格。' : '');
  }
  const sources = [];
  [r.vehicleLine, r.line, r.mpLine, r.spLine, r.evasionLine, r.shieldLine, r.armorLine, r.sizeLine].concat(UI.cardResistanceSourceLines(r)).forEach(function (s) { if (s && sources.indexOf(s) < 0) sources.push(s); });
  return { text: text, nothing: nothing, sources: sources.length ? '来源：' + sources.join(' / ') : '' };
};
// 角色卡：查看窗口（只读纯文本）
UI.showCardText = function (title, text) {
  UI.modal({
    title: title || '角色卡', width: '720px',
    content: h('pre', {class:'card-text'}, text),
    actions: [{label:'关闭', kind:'primary'}]
  });
};
UI.openCardViewer = function (tokenId) {
  const t = App.findToken(tokenId);
  const card = t && Schema.cardOfToken(App.project(), t);
  if (!card) return;
  UI.showCardText(card.name || '角色卡', card.text);
};
// 版本号及更新履历：版本号与履历正文由构建脚本从 src/version.txt、src/更新履历.txt 内置
UI.appInfo = function () {
  const el = document.getElementById('app-info-data');
  try { return JSON.parse(el ? el.textContent : '{}') || {}; }
  catch (err) { return { version: '', changelog: el ? el.textContent : '' }; }
};
UI.openChangelog = function () {
  const info = UI.appInfo();
  UI.modal({
    title: '版本号及更新履历', width: '680px',
    content: h('div', null,
      h('div', {class:'changelog-version'}, '当前版本：v' + (info.version || '未知')),
      h('pre', {class:'changelog-text'}, info.changelog || '暂无更新履历')),
    actions: [{label:'关闭', kind:'primary'}]
  });
};
// 绑定角色卡：粘贴全文或从文件读取；实时显示识别到的名字和生命值
UI.openCardBind = function (tokenId) {
  if (!App.findToken(tokenId)) return;
  const ta = h('textarea', {class:'card-bind-text', rows: 14, placeholder: '把角色卡全文粘贴到这里，或点“从文件读取”（支持 DOCX / TXT / MD）', oninput: refresh});
  const hint = h('div', {class:'muted small-text', style:{marginTop:'8px'}});
  const src = h('div', {class:'muted small-text'});
  function refresh() {
    if (!ta.value.trim()) { hint.textContent = ''; hint.className = 'muted small-text'; src.textContent = ''; return; }
    const info = UI.cardInfoHint(Schema.cardInfo(ta.value), '绑定');
    hint.className = 'small-text' + (info.nothing ? ' muted' : '');
    hint.textContent = info.text;
    src.textContent = info.sources;
  }
  UI.modal({
    title: '绑定角色卡', width: '720px',
    content: h('div', null, ta, hint, src),
    actions: [
      {label:'从文件读取', onClick: function () { $('file-card').click(); return false; }},
      {label:'取消'},
      {label:'绑定', kind:'primary', onClick: function () {
        if (!ta.value.trim()) { UI.toast('请先粘贴角色卡内容，或从文件读取', 'warn'); return false; }
        const r = Actions.bindCard(tokenId, ta.value);
        if (r) {
          const got = [];
          if (r.maxHp !== null) got.push('最大生命值 ' + r.maxHp);
          if (r.maxMp !== null) got.push('最大法力值 ' + r.maxMp);
          if (r.maxSp !== null) got.push('最大精神值 ' + r.maxSp);
          if (r.evasion !== null) got.push('回避值 ' + r.evasion);
          const resBits = UI.resistanceBits(r.resistances);
          if (resBits.length) got.push('抗性 ' + resBits.join('、'));
          if (r.shield !== null) got.push('护盾值 ' + r.shield);
          if (r.armor !== null) got.push('装甲值 ' + r.armor);
          const label = r.vehicle ? '已绑定载具卡' : '已绑定角色卡';
          UI.toast(got.length ? label + '，识别到' + got.join('、') : label + '（未识别到生命值、法力值、精神值或回避值；生命等数值未改动，回避值已清空）', 'ok');
        }
      }}
    ]
  });
  refresh();
};

// ---------- 角色卡库弹窗 ----------
// 工程级卡库 project.cards 的管理界面：按卡名筛选、查看全文和编辑共享角色卡。
// 卡库条目只存一份原文；复制 / 粘贴棋子只复制 cardId 引用。编辑共享卡会同步引用它的棋子（一条可撤销历史）。
UI._cardLib = null;
UI.cardLibraryOpen = function () { return !!(UI._cardLib && UI._cardLib.root.isConnected); };
UI.refreshCardLibrary = function () { if (UI.cardLibraryOpen()) UI._cardLib.refresh(); };
UI.openCardLibrary = function () {
  if (UI.cardLibraryOpen()) {
    const input = $('card-filter');
    if (input) input.focus();
    return UI._cardLib.handle;
  }
  let query = '';
  const filter = h('input', {type:'text', id:'card-filter', class:'card-filter', placeholder:'按名称筛选角色卡…', 'aria-label':'按名称筛选角色卡', autocomplete:'off'});
  const count = h('span', {class:'muted small-text card-count', 'aria-live':'polite'});
  const listBox = h('div', {class:'card-library-list-box'});
  const root = h('div', {class:'card-library', id:'card-library'},
    h('div', {class:'card-library-toolbar'}, filter),
    count,
    listBox
  );
  const allCards = function () {
    const p = App.project();
    if (!p || !p.cards) return [];
    return Object.keys(p.cards).map(function (k) { return p.cards[k]; }).filter(Boolean);
  };
  const previewOf = function (text) {
    const flat = String(text || '').replace(/\s+/g, ' ').trim();
    return flat.length > 140 ? flat.slice(0, 140) + '…' : flat;
  };
  const refresh = function () {
    if (!root.isConnected) return;
    const p = App.project();
    const all = allCards();
    const q = query.trim().toLowerCase();
    const shown = q ? all.filter(function (c) { return String(c.name || '').toLowerCase().indexOf(q) >= 0; }) : all;
    count.textContent = q ? ('筛选：显示 ' + shown.length + ' / ' + all.length + ' 张角色卡') : ('共 ' + all.length + ' 张角色卡');
    if (!all.length) {
      listBox.replaceChildren(h('div', {class:'card-library-empty empty-note'}, '还没有角色卡。给棋子绑定角色卡后，原文会收进这里共享。'));
      return;
    }
    if (!shown.length) {
      listBox.replaceChildren(h('div', {class:'card-library-empty empty-note'}, '没有名称包含“' + query.trim() + '”的角色卡。'));
      return;
    }
    listBox.replaceChildren(h('ul', {class:'list card-library-list'}, shown.map(function (c) {
      const uses = Schema.cardUseCount(p, c.id);
      const usage = Schema.cardUsage(p, c.id);
      const lines = Math.max(1, String(c.text).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length);
      const chars = Array.from(String(c.text)).length;
      const bytes = new TextEncoder().encode(String(c.text)).length;
      const sizeText = bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KB' : bytes + ' B';
      const usageText = uses ? '使用 ' + uses + ' 枚棋子' : '未被使用';
      return h('li', {class:'list-item card-row', 'data-card-id': c.id},
        h('div', {class:'card-mark', 'aria-hidden':'true'}, Array.from(c.name || '卡')[0] || '卡'),
        h('div', {class:'card-info'},
          h('div', {class:'card-row-head'},
            h('span', {class:'name card-row-name', title: c.name || '（没有名字）'}, c.name || '（没有名字）'),
            c.vehicle ? h('span', {class:'card-row-tag'}, '载具') : null,
            h('span', {class:'card-row-usage' + (uses ? '' : ' unused'), title: usage.map(function (u) { return u.sceneName + '：' + u.count + ' 枚'; }).join('\n') || '没有棋子绑定这张卡'}, usageText)),
          h('div', {class:'card-row-preview'}, previewOf(c.text)),
          h('div', {class:'card-row-meta muted small-text'}, lines + ' 行 · ' + chars + ' 字符 · ' + sizeText)
        ),
        h('div', {class:'card-actions'},
          btn('查看', function () { UI.showCardText(c.name || '角色卡', c.text); }, {cls:'small', title:'查看角色卡全文'}),
          btn('编辑', function () { UI.openCardEditor(c.id); }, {cls:'small primary', title:'编辑共享角色卡原文（会影响所有引用它的棋子）'})
        ));
    })));
  };
  filter.addEventListener('input', function () { query = filter.value; refresh(); });
  const handle = UI.modal({
    title: '角色卡库', width: '760px', content: root,
    actions: [{label:'关闭', kind:'primary'}],
    onClose: function () { if (UI._cardLib && UI._cardLib.handle === handle) UI._cardLib = null; }
  });
  handle.box.classList.add('card-library-modal');
  handle.box.setAttribute('data-modal', 'cards');
  UI._cardLib = { handle: handle, root: root, refresh: refresh, getQuery: function () { return query; } };
  refresh();
  setTimeout(function () { if (filter.isConnected) filter.focus(); }, 0);
  return handle;
};
// 编辑共享角色卡：实时识别提示 + 明确告知会影响多少枚棋子；保存后卡文与识别结果更新，
// 卡名或数值变化时同步所有引用者（名字 / 缩写 / 对应当前和最大值 / 死阈），只改描述文字不会重置棋子当前状态。
UI.openCardEditor = function (cardId) {
  const p = App.project(), card = p && p.cards && p.cards[cardId];
  if (!card) { UI.toast('角色卡不存在', 'warn'); return; }
  const usage = Schema.cardUsage(p, cardId), users = Schema.cardUseCount(p, cardId);
  const ta = h('textarea', {class:'card-bind-text card-edit-text', rows: 16, value: card.text, placeholder:'角色卡原文', oninput: refresh});
  const hint = h('div', {class:'muted small-text', style:{marginTop:'8px'}});
  const src = h('div', {class:'muted small-text'});
  function refresh() {
    const info = UI.cardInfoHint(Schema.cardInfo(ta.value), '保存');
    hint.className = 'small-text' + (info.nothing ? ' muted' : '');
    hint.textContent = info.text;
    src.textContent = info.sources;
  }
  const warning = h('div', {class:'card-share-warning'},
    users
      ? '这是共享角色卡，当前被 ' + users + ' 枚棋子使用（' + usage.map(function (u) { return u.sceneName + '：' + u.count + ' 枚'; }).join('、') + '）。保存后所有引用它的棋子都会读到新原文；如果卡名或识别到的数值有变化，这些棋子的名字、对应数值和死阈会一起同步，修改可整体撤销。'
      : '这张角色卡目前没有棋子使用。保存后只更新角色卡库。');
  UI.modal({
    title: '编辑角色卡', width: '720px',
    content: h('div', null, warning, ta, hint, src),
    actions: [
      {label:'从文件读取', onClick: function () { $('file-card').click(); return false; }},
      {label:'取消'},
      {label:'保存', kind:'primary', onClick: function () {
        if (!ta.value.trim()) { UI.toast('请先填写角色卡内容，或从文件读取', 'warn'); return false; }
        const r = Actions.updateCard(cardId, ta.value);
        if (!r || !r.ok) { UI.toast('保存失败：角色卡不存在或内容为空', 'error'); return false; }
        if (!r.changed) { UI.toast('角色卡内容没有变化'); return; }
        if (r.synced) UI.toast('已更新共享角色卡并同步 ' + r.synced + ' 枚棋子（可撤销）', 'ok');
        else UI.toast('已更新共享角色卡“' + r.name + '”（可撤销）', 'ok');
        UI.refreshCardLibrary();
      }}
    ]
  });
  refresh();
};

function renderShapePanel(scene, s) {
  const id = s.id, st = s.style, terrain = s.kind === 'terrain', word = terrain ? '地形' : '形状';
  const tpl = terrain ? null : Shapes.getTemplate(App.project(), s.templateId);
  const gen = tpl && Shapes.GENERATORS[tpl.generator];
  const free = !terrain && Shapes.isFreeAngle(s);   // 任意旋转（非轴对齐）：吸附不可用
  const total = Shapes.totalAngle(s);
  const live = { left: false, right: false };
  const set = function (patch, label, flags) { Actions.updateShape(id, patch, label, flags || live); };
  const els = [];

  els.push(section(word,
    [btn('旋转', function () { Actions.rotateShape(id); }, {cls:'small', title: free ? '总角度加 90°（外接框中心不动，不重新对齐）' : '顺时针旋转 90°'}),
     btn('创建副本', function () { Actions.duplicateShape(id); }, {cls:'small', title:'立即向右下创建一个独立副本（Ctrl+D）'}),
     btn('复制', function () { Clipboard.copySelection(); }, {cls:'small', title:'复制到应用内剪贴板（Ctrl+C）'}),
     btn('剪切', function () { Clipboard.cutSelection(); }, {cls:'small', title:'剪切到剪贴板并移除原对象（Ctrl+X）'}),
     btn('删除', function () { Actions.deleteShape(id); }, {cls:'small danger'})],
    row(labeled('名称', textInput(s.name, function (ev) { set({ name: ev.target.value }, '修改' + word + '名称'); }))),
    h('div', {class:'muted small-text', style:{marginBottom: tpl && !tpl.builtIn ? '6px' : '0'}},
      (terrain ? '地形 · ' + (Textures.get(st.texture) || { name: '纯色' }).name + ' · ' + s.cols + '×' + s.rows + ' 格'
        : '模板：' + (tpl ? tpl.name + (tpl.builtIn ? '（内置）' : '（自定义）') : '（缺失）')) + ' · 旋转 ' + (Shapes.normRotation(s.rotation) * 90) + '°'
        + (terrain ? Textures.modeLabel(Textures.get(st.texture)) : free ? ' + 任意 ' + Shapes.normAngle(s.angle) + '°（总角度 ' + total + '°）' : '')),
    // 任意角度：数字框（0–360°）与“取消任意旋转”（回到最近的整 90°）。锁定只阻止把手拖动，这里照常可用。
    terrain ? null : row(labeled('角度（°）', numInput(total, function (ev) {
        const v = U.parseNum(ev.target.value);
        if (v === null || !Number.isInteger(v) || v < 0 || v > 360) { UI.renderRight(); return; }
        Actions.setShapeAngle(id, v);
      }, {min:0, max:360, step:1, id:'shape-angle'})),
      btn('取消任意旋转', function () { Actions.clearShapeAngle(id); }, {id:'btn-clear-angle', cls:'small', disabled: !free, title:'回到最近的整 90°（恢复与网格对齐）'})),
    tpl && !tpl.builtIn ? row(btn('编辑模板', function () { UI.openShapeEditor({templateId: tpl.id, mode:'edit'}); }, {cls:'small'})) : null
  ));

  if (terrain) {
    const full = Shapes.isRect(s.cells, s.cols, s.rows);
    els.push(section('尺寸', null,
      row(labeled('宽（格）', numInput(s.cols, function (ev) {
        const v = U.parseNum(ev.target.value);
        if (v === null) { UI.renderRight(); return; }
        Actions.resizeTerrain(id, v, s.rows);
      }, {min:1, max:100, step:1, disabled: !full})),
          labeled('高（格）', numInput(s.rows, function (ev) {
        const v = U.parseNum(ev.target.value);
        if (v === null) { UI.renderRight(); return; }
        Actions.resizeTerrain(id, s.cols, v);
      }, {min:1, max:100, step:1, disabled: !full}))),
      full ? null : h('div', {class:'muted small-text'}, '这块地形不是完整的矩形，不能直接改尺寸。')
    ));
    const texBtn = function (id, name) {
      return h('button', {type:'button', class:'tex-swatch' + (id === st.texture ? ' active' : ''), title: id ? Textures.get(id).group + ' · ' + name : '纯色（无纹理）',
        onclick: function () { set({ style: { texture: id } }, '修改地形纹理', { left: false }); }}, Textures.swatch(id, 32), h('span', {class:'name'}, name));
    };
    els.push(section('纹理', null,
      h('div', {class:'tex-grid'}, [texBtn(null, '纯色')]),
      Textures.groups().map(function (g) {
        return [h('div', {class:'tex-group'}, g.group), h('div', {class:'tex-grid'}, g.items.map(function (d) { return texBtn(d.id, d.name); }))];
      }),
      st.texture ? row(labeled('色调', colorInput(st.tint || '#ffffff', function (ev) { set({ style: { tint: ev.target.value } }, '修改地形色调'); })),
        btn('重置色调', function () { set({ style: { tint: '#ffffff' } }, '重置地形色调', { left: false }); }, {cls:'small'})) : null
    ));
  } else if (gen) {
    const params = Object.assign({}, tpl.params, s.params || {});
    els.push(section('尺寸参数', null, gen.params.map(function (pd) {
      return row(labeled(pd.label, numInput(params[pd.key], function (ev) {
        const next = Object.assign({}, params);
        next[pd.key] = U.int(ev.target.value, pd.min, pd.max, pd.def);
        set({ params: next }, '修改形状尺寸', { left: false });
      }, {min: pd.min, max: pd.max, step: 1})));
    })));
  }

  // “无色”：填充用 fillOpacity = 0，边框用 border = false（沿用原来的数据字段，旧工程无需迁移）。
  // 原颜色、边框粗细都会保留；取消“无色”时恢复颜色，填充透明度恢复到上次的非零值。
  const fillNone = !(st.fillOpacity > 0), mem = UI.fillOpacityMemo;
  if (!fillNone) mem[id] = st.fillOpacity;
  const toggleFillNone = function () {
    if (fillNone) set({ style: { fillOpacity: mem[id] || 0.35 } }, '恢复填充', { left: false });
    else { mem[id] = st.fillOpacity; set({ style: { fillOpacity: 0 } }, '填充设为无色', { left: false }); }
  };
  const borderNone = !st.border;
  const toggleBorderNone = function () {
    set({ style: { border: borderNone } }, borderNone ? '恢复边框' : '边框设为无色', { left: false });
  };
  const opLabel = labeled('填充透明度', rangeInput(st.fillOpacity, 0, 1, 0.05, function (v) {
    if (v > 0) mem[id] = v;
    opLabel.setLabel('填充透明度 ' + Math.round(v * 100) + '%');
    set({ style: { fillOpacity: v } }, '修改填充透明度');
  }, function () { UI.renderRight(); }));
  opLabel.setLabel('填充透明度 ' + Math.round(st.fillOpacity * 100) + '%');
  // 背景图（只有形状有）：图片取代填充颜色并裁剪在占格轮廓内；填充透明度与“无色”对图片同样生效。
  const imgAsset = !terrain && st.assetId ? App.project().assets[st.assetId] : null;
  const fillInput = colorInput(st.fill, function (ev) { set({ style: { fill: ev.target.value } }, '修改形状颜色'); });
  if (imgAsset) { fillInput.disabled = true; fillInput.title = '已设置背景图，填充颜色不再绘制'; }
  const fitSelect = selectInput(st.imageFit, Schema.SHAPE_IMAGE_FITS, function (v) { Actions.setShapeImageFit(id, v); });
  fitSelect.id = 'shape-image-fit'; fitSelect.setAttribute('aria-label', '背景图铺满方式');
  els.push(section('样式', null,
    row(labeled('填充颜色', fillInput),
        colorNoneBtn('fill', fillNone, fillNone ? '当前填充无色，点击恢复填充' : '填充设为无色（透明）', toggleFillNone)),
    row(labeled('边框颜色', colorInput(st.borderColor, function (ev) { set({ style: { borderColor: ev.target.value } }, '修改边框颜色'); })),
        colorNoneBtn('border', borderNone, borderNone ? '当前边框无色，点击恢复边框' : '边框设为无色（透明）', toggleBorderNone)),
    row(opLabel,
        labeled('边框粗细', numInput(st.borderWidth, function (ev) {
          const v = U.parseNum(ev.target.value);
          if (v === null) { UI.renderRight(); return; }
          set({ style: { borderWidth: U.clamp(v, 1, 12) } }, '修改边框粗细', { left: false });
        }, {min:1, max:12, step:1}))),
    terrain ? null : h('div', {class:'shape-image', style:{marginTop:'8px'}},
      h('div', {class:'muted small-text', style:{marginBottom:'6px'}},
        imgAsset ? '背景图：' + imgAsset.name + '（' + imgAsset.w + '×' + imgAsset.h + ' 像素）' : '背景图：未设置。导入后图片取代填充颜色，并裁剪在形状轮廓内。'),
      imgAsset ? h('img', {class:'asset-thumb', src: imgAsset.dataUrl, alt: '', style:{marginBottom:'6px'}}) : null,
      row(btn(imgAsset ? '更换图片' : '导入图片', function () { App.state.ui.shapeImageTarget = id; $('file-shape-image').click(); }, {id:'btn-shape-image', cls:'small'}),
          imgAsset ? btn('移除图片', function () { Actions.removeShapeImage(id); }, {id:'btn-shape-image-remove', cls:'small'}) : null),
      imgAsset ? row(labeled('铺满方式', fitSelect)) : null,
      imgAsset ? h('div', {class:'muted small-text'}, '填充透明度和“无色”对图片同样生效；文字画在图片上面。') : null)
  ));

  // 形状文字：逐个实例保存。输入时只刷新画布、不重建面板（否则会丢焦点和光标位置）；连续输入合并成一条撤销。
  if (!terrain) {
    const tx = s.text || Schema.defaultShapeText();
    const autoColor = !tx.color || tx.color === 'auto';
    const textPatch = function (patch, label, flags) { set({ text: Object.assign({}, s.text || Schema.defaultShapeText(), patch) }, label, flags); };
    const sizeSel = selectInput(tx.size ? String(tx.size) : 'auto',
      [{id:'auto', label:'自动'}].concat(Schema.SHAPE_TEXT_SIZES.map(function (n) { return {id: String(n), label: String(n)}; })),
      function (v) { textPatch({ size: v === 'auto' ? 0 : Number(v) }, '修改形状文字字号', { left: false }); });
    sizeSel.id = 'shape-text-size'; sizeSel.setAttribute('aria-label', '文字字号');
    els.push(section('文字', null,
      h('textarea', {id:'shape-text', maxlength: Schema.LIMITS.shapeTextChars, rows: 3, placeholder:'输入文字（最多 ' + Schema.LIMITS.shapeTextChars + ' 字，Enter 换行）',
        oninput: function (ev) { textPatch({ value: ev.target.value.slice(0, Schema.LIMITS.shapeTextChars) }, '修改形状文字'); }}, tx.value),
      row(labeled('字号', sizeSel),
          labeled('文字颜色', h('input', {type:'color', id:'shape-text-color', value: autoColor ? U.contrast(st.fill) : tx.color,
            oninput: function (ev) { textPatch({ color: ev.target.value }, '修改形状文字颜色'); }})),
          btn('自动', function () { textPatch({ color: 'auto' }, '文字颜色设为自动', { left: false }); },
            {id:'btn-text-color-auto', cls:'small' + (autoColor ? ' active' : ''), title:'按填充色自动取黑或白'})),
      h('div', {class:'muted small-text'}, '文字在形状内水平垂直居中，不参与点击判定；空白文本不显示。')
    ));
  }

  // 任意旋转的形状不吸附：下拉框停在“不吸附”，另外两项灰显禁用，并说明原因
  const snapSel = h('select', {id:'shape-snap', onchange: function (ev) { set({ snap: ev.target.value }, '修改吸附', { left: false }); }},
    Grid.SNAP_MODES.map(function (o) {
      return h('option', {value: o.id, disabled: free && o.id !== 'off', selected: o.id === (free ? 'off' : s.snap)}, o.label);
    }));
  snapSel.value = free ? 'off' : s.snap;
  els.push(section('图层与显示', null,
    row(labeled('吸附', snapSel)),
    h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, free ? '形状已任意旋转，吸附不可用；转回整直角后自动恢复原设置。' : '以形状左上角对齐所选位置'),
    h('div', {style:{marginBottom:'8px'}},
      checkbox('锁定', s.locked, function (v) { set({ locked: v }, v ? '锁定' + word : '解除锁定', { left: false }); }),
      checkbox('显示边框', st.border, function (v) { set({ style: { border: v } }, '修改边框显示', { left: false }); })),
    row(btn('置顶', function () { Actions.reorder('shape', id, 'front'); }, {cls:'small'}),
        btn('上移', function () { Actions.reorder('shape', id, 'up'); }, {cls:'small'}),
        btn('下移', function () { Actions.reorder('shape', id, 'down'); }, {cls:'small'}),
        btn('置底', function () { Actions.reorder('shape', id, 'back'); }, {cls:'small'}))
  ));
  return els;
}

// 线条面板：名称、只读的长度（格）与角度（°）、样式（颜色、粗细、两端箭头）、吸附 / 锁定 / 层级。
// 线条没有“旋转 90°”（二期），也没有填充和边框。
const LINE_ARROW_OPTIONS = [{ id: 'none', label: '无' }, { id: 'arrow', label: '箭头' }];
function lineArrowSelect(id, on, onchange) {
  const el = selectInput(on ? 'arrow' : 'none', LINE_ARROW_OPTIONS, onchange);
  el.id = id;
  return el;
}
function renderLinePanel(scene, s) {
  const id = s.id, st = s.style, live = { left: false, right: false };
  const set = function (patch, label, flags) { Actions.updateShape(id, patch, label, flags || live); };
  const info = Shapes.lineInfo(s, scene.grid.size);
  const els = [];
  els.push(section('线条',
    [btn('创建副本', function () { Actions.duplicateShape(id); }, {cls:'small', title:'立即向右下创建一个独立副本（Ctrl+D）'}),
     btn('复制', function () { Clipboard.copySelection(); }, {cls:'small', title:'复制到应用内剪贴板（Ctrl+C）'}),
     btn('剪切', function () { Clipboard.cutSelection(); }, {cls:'small', title:'剪切到剪贴板并移除原对象（Ctrl+X）'}),
     btn('删除', function () { Actions.deleteShape(id); }, {cls:'small danger'})],
    row(labeled('名称', textInput(s.name, function (ev) { set({ name: ev.target.value }, '修改线条名称'); }))),
    row(labeled('长度（格）', h('input', {type:'text', id:'line-length', readonly: true, value: info.cells.toFixed(2)})),
        labeled('角度（°）', h('input', {type:'text', id:'line-angle', readonly: true, value: info.deg.toFixed(1)})))
  ));
  els.push(section('样式', null,
    row(labeled('线条颜色', colorInput(st.color, function (ev) { set({ style: { color: ev.target.value } }, '修改线条颜色'); }))),
    row(labeled('线条粗细', numInput(st.width, function (ev) {
      const v = U.parseNum(ev.target.value);
      if (v === null) { UI.renderRight(); return; }
      set({ style: { width: U.clamp(v, Schema.LINE_WIDTH_MIN, Schema.LINE_WIDTH_MAX) } }, '修改线条粗细', { left: false });
    }, {min: Schema.LINE_WIDTH_MIN, max: Schema.LINE_WIDTH_MAX, step: 1, id:'line-width'}))),
    row(labeled('起点箭头', lineArrowSelect('line-arrow-start', st.arrowStart, function (v) { set({ style: { arrowStart: v === 'arrow' } }, '修改起点箭头', { left: false }); })),
        labeled('终点箭头', lineArrowSelect('line-arrow-end', st.arrowEnd, function (v) { set({ style: { arrowEnd: v === 'arrow' } }, '修改终点箭头', { left: false }); })))
  ));
  els.push(section('图层与显示', null,
    row(labeled('吸附', selectInput(s.snap, Grid.SNAP_MODES, function (v) { set({ snap: v }, '修改吸附', { left: false }); }))),
    h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, '拖线身时以起点对齐所选位置；拖端点手柄时按同一设置对齐'),
    h('div', {style:{marginBottom:'8px'}},
      checkbox('锁定', s.locked, function (v) { set({ locked: v }, v ? '锁定线条' : '解除锁定', { left: false }); })),
    row(btn('置顶', function () { Actions.reorder('shape', id, 'front'); }, {cls:'small'}),
        btn('上移', function () { Actions.reorder('shape', id, 'up'); }, {cls:'small'}),
        btn('下移', function () { Actions.reorder('shape', id, 'down'); }, {cls:'small'}),
        btn('置底', function () { Actions.reorder('shape', id, 'back'); }, {cls:'small'}))
  ));
  return els;
}

// ---------- 底部：棋子数据表 ----------
// 展开高度可以拖动调整，范围限制在“表头 + 一行数据”与“舞台高度减去最小画布高度”之间。
// 高度与法力 / 精神列的展开状态都属于页面会话内的界面状态：不写入工程、历史、剪贴板或导出文件。
UI.TABLE_DEFAULT_HEIGHT = 232;
UI.TABLE_MIN_HEIGHT = 104;
UI.TABLE_MIN_CANVAS_HEIGHT = 140;
UI.TABLE_KEY_STEP = 24;
UI.tableMaxHeight = function () {
  const bottom = $('bottom'), stage = bottom && bottom.parentElement;
  const stageH = stage ? stage.clientHeight : 0;
  if (!stageH) return 720;
  return Math.max(UI.TABLE_MIN_HEIGHT, Math.floor(stageH - UI.TABLE_MIN_CANVAS_HEIGHT));
};
UI.tableMinHeight = function () {
  const bottom = $('bottom'), head = $('bottom-head'), bar = $('turn-bar');
  let min = UI.TABLE_MIN_HEIGHT;
  // 表头按钮在窄窗口会换行：无论如何都给回合控制条、表头和至少一行数据留出空间
  if (head && head.offsetHeight) {
    const resizerH = bottom && bottom.classList.contains('expanded') ? 8 : 0;
    const barH = bar ? bar.offsetHeight : 0;
    min = Math.max(min, Math.ceil(barH + head.offsetHeight + resizerH + 62));
  }
  return min;
};
UI.clampTableHeight = function (h) {
  h = Number(h);
  if (!isFinite(h)) h = UI.TABLE_DEFAULT_HEIGHT;
  const min = UI.tableMinHeight(), max = Math.max(min, UI.tableMaxHeight());
  return Math.round(Math.min(max, Math.max(min, h)));
};
UI.applyTableHeight = function () {
  const bottom = $('bottom'), res = $('bottom-resizer');
  if (!bottom) return;
  const expanded = bottom.classList.contains('expanded');
  if (expanded) {
    App.state.ui.tableHeight = UI.clampTableHeight(App.state.ui.tableHeight);
    bottom.style.height = App.state.ui.tableHeight + 'px';
  } else {
    bottom.style.removeProperty('height');
  }
  if (res) {
    const min = UI.tableMinHeight(), max = UI.tableMaxHeight();
    const now = expanded ? App.state.ui.tableHeight : Math.min(max, Math.max(min, UI.TABLE_DEFAULT_HEIGHT));
    res.setAttribute('aria-valuemin', String(min));
    res.setAttribute('aria-valuemax', String(max));
    res.setAttribute('aria-valuenow', String(now));
  }
};
UI.setTableHeight = function (h, opts) {
  App.state.ui.tableHeight = UI.clampTableHeight(h);
  UI.applyTableHeight();
  if (!opts || opts.resize !== false) Render.resize();
  return App.state.ui.tableHeight;
};
// 数据表中当前可见的列：法力 / 精神四列与九项抗性分别默认折叠，其余字段（含扩展字段）照常显示。
UI.tableFields = function () {
  const ui = App.state.ui;
  return Schema.FIELDS.filter(function (f) {
    return !f.tableGroup
      || (f.tableGroup === 'mana' && !!ui.tableManaOpen)
      || (f.tableGroup === 'resistance' && !!ui.tableResistOpen);
  });
};
UI.toggleManaColumns = function (open) {
  const ui = App.state.ui;
  const next = typeof open === 'boolean' ? open : !ui.tableManaOpen;
  ui.tableManaOpen = next;
  if (next && !ui.tableExpanded) ui.tableExpanded = true;   // 表格已收起时点开法力 / 精神列，顺带把数据表展开
  UI.renderTable();
  Render.resize();
  return next;
};
UI.toggleResistanceColumns = function (open) {
  const ui = App.state.ui;
  const next = typeof open === 'boolean' ? open : !ui.tableResistOpen;
  ui.tableResistOpen = next;
  if (next && !ui.tableExpanded) ui.tableExpanded = true;   // 表格已收起时点开抗性列，顺带把数据表展开
  UI.renderTable();
  Render.resize();
  return next;
};
// 抗性展开后一共 24 列（含护盾 / 装甲余额两列），重新分配列宽，让 1440×900 下仍能一次看全。
UI.TABLE_RESIST_WIDTHS = {
  name: '7.6%', initiative: '3.8%', hpCurrent: '3.8%', hpMax: '3.8%', shieldCurrent: '3.6%', armorCurrent: '3.6%',
  mpCurrent: '3.6%', mpMax: '3.6%', spCurrent: '3.6%', spMax: '3.6%', evasion: '3.8%', status: '6.2%'
};
// 先攻到回避的数值输入框按四位数字显示；抗性列与扩展字段不套用这个宽度。
UI.TABLE_FOUR_DIGIT_FIELDS = ['initiative', 'hpCurrent', 'hpMax', 'shieldCurrent', 'armorCurrent',
  'mpCurrent', 'mpMax', 'spCurrent', 'spMax', 'evasion'];
// “操作”列在参考宽度下要占的像素：重设 / 进回合 / 删除三个按钮约 132px，抗性展开时按钮收紧内边距约 110px。
// 留几像素余量，百分比取整后仍放得下（窗口收窄到 1366 宽、按钮再收紧后也留有余量）。
// 参考宽度 = 1440 宽窗口下数据表的宽度（1440 − 272 − 308）。
UI.TABLE_OPS_WIDTH = 138;
UI.TABLE_OPS_WIDTH_RESIST = 122;
UI.TABLE_REFERENCE_WIDTH = 860;
// 数据表上沿的拖动条：支持鼠标 / 触控拖动、方向键微调（↑ ↓），双击或 Home 恢复默认高度
UI.initTableResizer = function () {
  const res = $('bottom-resizer'), bottom = $('bottom');
  if (!res || !bottom || res._tmwBound) return;
  res._tmwBound = true;
  let drag = null;
  res.addEventListener('pointerdown', function (ev) {
    if ((ev.button !== undefined && ev.button !== 0) || !bottom.classList.contains('expanded')) return;
    ev.preventDefault();
    drag = { id: ev.pointerId, y: ev.clientY, h: bottom.getBoundingClientRect().height };
    try { res.setPointerCapture(ev.pointerId); } catch (err) {}
    res.classList.add('dragging');
    document.body.classList.add('table-resizing');
  });
  res.addEventListener('pointermove', function (ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    ev.preventDefault();
    UI.setTableHeight(drag.h + (drag.y - ev.clientY));   // 向上拖变高，向下拖变矮
  });
  const finish = function (ev) {
    if (!drag || (ev && ev.pointerId !== undefined && ev.pointerId !== drag.id)) return;
    const id = drag.id;
    drag = null;
    res.classList.remove('dragging');
    document.body.classList.remove('table-resizing');
    try { if (res.hasPointerCapture && res.hasPointerCapture(id)) res.releasePointerCapture(id); } catch (err) {}
  };
  res.addEventListener('pointerup', finish);
  res.addEventListener('pointercancel', finish);
  res.addEventListener('lostpointercapture', function () { if (drag) finish(null); });
  res.addEventListener('dblclick', function () { UI.setTableHeight(UI.TABLE_DEFAULT_HEIGHT); });
  res.addEventListener('keydown', function (ev) {
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown' && ev.key !== 'Home') return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === 'Home') UI.setTableHeight(UI.TABLE_DEFAULT_HEIGHT);
    else UI.setTableHeight((App.state.ui.tableHeight || UI.TABLE_DEFAULT_HEIGHT) + (ev.key === 'ArrowUp' ? UI.TABLE_KEY_STEP : -UI.TABLE_KEY_STEP));
  });
};
// ---------- 回合 / 轮次控制条 ----------
// 数据表顶端的一行：未开始时配置突袭轮并开始战斗；进行中显示当前轮次、回合角色、阶段与占位提示，并提供推进按钮。
// 提示文字是固定占位符：不做判定、不掷骰、不改任何数值；轮首尾只提示“有这么一个阶段”，由 DM 自行判断后点“继续”。
// 选区与当前回合角色互不影响：这里不调用 App.select，点行或点画布也不会改变回合。
UI.TURN_PHASE_LABELS = { 'turn-start': '回合开始阶段', 'turn-process': '回合过程阶段', 'turn-end': '回合结束阶段' };
UI.TURN_PHASE_PROMPT = '请进行本阶段判定';
UI.TURN_ROUND_PROMPT = '请确认是否有专门判定';
UI._turnRevealKey = null;   // 上一次滚动到的回合角色（场景 + 轮次 + 棋子），用于只在回合角色变化时滚动
UI.turnTokenInfo = function (t) {
  const d = t.data || {}, num = function (x) { return U.isNum(x) ? U.fmt(x) : '–'; };
  const parts = ['HP ' + num(d.hpCurrent) + '/' + num(d.hpMax)];
  const status = String(d.status || '').trim();
  if (status) parts.push(status);
  return parts.join(' · ');
};
// 轮结束提示里“本轮未行动”的文字：没有可行动的棋子 / 全都行动过 / 列出名字
UI.turnPendingText = function (scene, v) {
  if (!Actions.combatParticipants(scene, v.factionId).length) return '本轮没有可行动的棋子';
  const pending = Actions.combatPending(scene, v);
  if (!pending.length) return '本轮所有角色都已行动';
  return '本轮未行动：' + pending.map(function (t) { return t.base.name; }).join('、');
};
UI.renderTurnBar = function (scene, v) {
  const bar = $('turn-bar');
  if (!bar) return;
  v = v || (scene ? Actions.combatView(scene) : null);
  if (!scene || !v) { bar.replaceChildren(); bar.setAttribute('data-step', 'idle'); bar.classList.remove('active'); return; }
  bar.setAttribute('data-step', v.step);
  bar.classList.toggle('active', v.active);
  const p = App.project(), kids = [];
  if (!v.active) {
    const factions = Schema.factionList(p);
    const cur = factions.some(function (f) { return f.id === UI._turnSurpriseFaction; }) ? UI._turnSurpriseFaction : (factions[0] ? factions[0].id : '');
    const sel = h('select', {id:'turn-surprise-faction', 'aria-label':'突袭轮阵营', onchange: function (ev) { UI._turnSurpriseFaction = ev.target.value; }},
      factions.map(function (f) { return h('option', {value: f.id, selected: f.id === cur}, f.name); }));
    kids.push(h('span', {class:'turn-round'}, '回合追踪：未开始'));
    kids.push(h('label', {class:'field turn-surprise'}, h('span', {class:'field-label'}, '突袭轮'), sel));
    kids.push(btn('添加', function () { UI.combatAddSurprise(); }, {id:'btn-turn-surprise-add', cls:'small', disabled: !factions.length,
      title:'给所选阵营加一次突袭轮：开战前可加，每个阵营最多一次，按添加先后进行'}));
    kids.push(h('span', {class:'turn-chips'}, v.surprise.length ? v.surprise.map(function (fid) {
      const f = Schema.factionOf(p, fid), name = f ? f.name : '未知阵营';
      return h('span', {class:'turn-chip'}, '突袭轮·' + name,
        h('button', {type:'button', title:'移除这次突袭轮', 'aria-label':'移除突袭轮·' + name, onclick: function () { UI.combatRemoveSurprise(fid); }}, '×'));
    }) : h('span', {class:'muted'}, '未添加突袭轮')));
    kids.push(h('span', {class:'turn-actions'},
      btn('开始战斗', function () { UI.combatStart(); }, {id:'btn-turn-start', cls:'small primary', disabled: !Actions.combatParticipants(scene, null).length,
        title:'按数据表当前顺序开始：先进行已添加的突袭轮，再进入第1轮'})));
  } else {
    const label = Actions.combatRoundLabel(v);
    const turnStep = Schema.COMBAT_TURN_STEPS.indexOf(v.step) >= 0;
    if (turnStep) {
      const info = UI.turnTokenInfo(v.token);
      kids.push(h('span', {class:'turn-round'}, label));
      kids.push(h('span', {class:'turn-token', title: v.token.base.name + '：' + info}, v.token.base.name, h('small', null, info)));
      kids.push(h('span', {class:'turn-phase'}, UI.TURN_PHASE_LABELS[v.step] + '：'));
      kids.push(h('span', {class:'turn-prompt'}, UI.TURN_PHASE_PROMPT));
      if (v.reentered) kids.push(h('span', {class:'turn-hint', role:'status'}, v.token.base.name + ' 本轮已行动过'));
    } else {
      kids.push(h('span', {class:'turn-round'}, label + (v.step === 'round-start' ? '开始' : '结束')));
      kids.push(h('span', {class:'turn-prompt'}, UI.TURN_ROUND_PROMPT));
      if (v.step === 'round-end') kids.push(h('span', {class:'turn-pending'}, UI.turnPendingText(scene, v)));
    }
    kids.push(h('span', {class:'turn-actions'},
      btn(turnStep ? '下一阶段' : '继续', function () { UI.combatAdvance(); }, {id:'btn-turn-next', cls:'small primary',
        title: turnStep ? '推进到下一阶段；在回合结束阶段点击表示完成本回合并进入下一位' : '继续'}),
      turnStep ? btn('跳过回合', function () { UI.combatSkip(); }, {id:'btn-turn-skip', cls:'small', title:'不完成本回合，直接进入下一位（不会记为已行动）'}) : null,
      btn('上一位', function () { UI.combatBack(); }, {id:'btn-turn-back', cls:'small', disabled: !Actions.combatPrevious(scene), title:'回到上一枚棋子的回合开始阶段'}),
      btn('结束战斗', function () { UI.combatEnd(); }, {id:'btn-turn-end', cls:'small', title:'结束战斗并清零轮次、回合进度和行动标记'})));
  }
  bar.replaceChildren.apply(bar, kids);
};
UI.combatStart = function () {
  const r = Actions.combatStart();
  if (!r) return;
  if (!r.ok) {
    if (r.reason === 'no-tokens') UI.toast('当前场景没有可行动的棋子，无法开始战斗', 'warn');
    else if (r.reason === 'active') UI.toast('战斗已经在进行中', 'info');
    return;
  }
  UI.toast('战斗开始：' + Actions.combatRoundLabel(Actions.combatView(App.scene())), 'ok');
};
UI.combatAdvance = function () { Actions.combatAdvance(); };
UI.combatSkip = function () { Actions.combatSkip(); };
UI.combatBack = function () { if (!Actions.combatBack()) UI.toast('没有上一位可回退', 'info'); };
// 行内“进回合”：立刻进入该棋子的回合开始阶段，并顺带选中、在地图上定位（与点行内其他按钮一致）。
UI.combatEnterToken = function (id) {
  if (App.findToken(id)) App.select('token', id, { source: 'table' });
  const r = Actions.combatEnterToken(id);
  if (!r) return;
  if (!r.ok) {
    if (r.reason === 'not-active') UI.toast('还没有开始战斗，请先点“开始战斗”', 'warn');
    else if (r.reason === 'round-prompt') UI.toast('现在停在轮次提示上，请先点“继续”', 'warn');
    else if (r.reason === 'dead') UI.toast('“' + r.token.base.name + '”已死亡，本轮自动跳过', 'warn');
    else if (r.reason === 'surprise-faction') {
      const f = Schema.factionOf(App.project(), r.factionId);
      UI.toast('当前是突袭轮·' + (f ? f.name : '未知阵营') + '，只有该阵营的角色行动', 'warn');
    }
    else if (r.reason === 'already') UI.toast('“' + r.token.base.name + '”已经在回合中', 'info');
    else if (r.reason === 'not-found') UI.toast('目标棋子已不存在', 'warn');
    return;
  }
  UI.toast('已进入“' + r.token.base.name + '”的回合（回合开始阶段）' + (r.reentered ? '；该角色本轮已行动过' : ''), 'ok');
};
UI.combatEnd = async function () {
  const ok = await UI.confirm('确定结束战斗吗？\n当前的轮次、回合进度和本轮行动标记都会清零。', { title: '结束战斗', okLabel: '结束战斗', danger: true });
  if (!ok) return;
  if (Actions.combatEnd()) UI.toast('已结束战斗，轮次与行动标记已清零', 'ok');
};
UI.combatAddSurprise = function () {
  const sel = $('turn-surprise-faction');
  const r = Actions.combatAddSurprise(sel ? sel.value : '');
  if (!r) return;
  if (!r.ok) {
    if (r.reason === 'invalid-faction') UI.toast('请先选择要加突袭轮的阵营', 'warn');
    else if (r.reason === 'duplicate') UI.toast('“' + r.faction.name + '”已经有一轮突袭轮了', 'warn');
    else if (r.reason === 'no-tokens') UI.toast('“' + r.faction.name + '”在当前场景没有可行动的棋子，未添加', 'warn');
    else if (r.reason === 'active') UI.toast('战斗开始后不能再增减突袭轮', 'warn');
    return;
  }
  UI.toast('已添加突袭轮·' + r.faction.name, 'ok');
};
UI.combatRemoveSurprise = function (factionId) { Actions.combatRemoveSurprise(factionId); };

UI.renderTable = function () {
  const bottom = $('bottom'), head = $('bottom-head'), body = $('bottom-body');
  const scene = App.scene();
  const rows = scene ? Actions.sortedTokens(scene) : [];
  const cv = scene ? Actions.combatView(scene) : null;   // 回合 / 轮次进度（只读视图）
  const expanded = App.state.ui.tableExpanded;
  const manaOpen = !!App.state.ui.tableManaOpen;
  const resistOpen = !!App.state.ui.tableResistOpen;
  bottom.classList.toggle('expanded', expanded);
  UI.renderTurnBar(scene, cv);
  head.replaceChildren(
    btn(expanded ? '▼ 收起棋子数据表' : '▲ 展开棋子数据表', function () { App.state.ui.tableExpanded = !App.state.ui.tableExpanded; UI.renderTable(); Render.resize(); }, {cls:'small'}),
    h('span', {class:'muted'}, '当前场景 ' + rows.length + ' 枚棋子'),
    btn(manaOpen ? '▲ 收起 MP / SP 列' : '▼ 展开 MP / SP 列', function () { UI.toggleManaColumns(); }, {
      id:'btn-toggle-mana', cls:'small',
      title: manaOpen ? '折叠 MP、MMP、SP、MSP 四列（折叠后数据仍保留）' : '展开 MP、MMP、SP、MSP 四列，查看和编辑当前 / 最大法力值与当前 / 最大精神值',
      attrs:{'aria-expanded': manaOpen ? 'true' : 'false', 'aria-controls':'bottom-body'}
    }),
    btn(resistOpen ? '▲ 收起抗性列' : '▼ 展开抗性列', function () { UI.toggleResistanceColumns(); }, {
      id:'btn-toggle-resistance', cls:'small',
      title: resistOpen ? '折叠九项抗性列（折叠后数据仍保留）' : '展开甲、法、火、冰、雷、光、暗、酸、毒九项抗性，查看和编辑当前棋子的抗性',
      attrs:{'aria-expanded': resistOpen ? 'true' : 'false', 'aria-controls':'bottom-body'}
    }),
    btn('按先攻值排序', function () { Actions.sortByInitiative(); }, {cls:'small', disabled: rows.length < 2}),
    btn('清空先攻值', function () { Actions.clearInitiatives(); }, {id:'btn-clear-initiative', cls:'small', disabled: rows.length === 0, title:'清空当前场景所有棋子的先攻值（可撤销）'}),
    btn('导出先攻', function () { UI.exportInitiative(); }, {id:'btn-export-init', cls:'small', disabled: rows.length === 0, title:'把当前场景的棋子名称和先攻值复制到剪贴板（不含其他数值）'}),
    btn('按角色卡全部重设', function () { UI.resetAllTokensByCard(); }, {id:'btn-reset-all-cards', cls:'small', disabled: rows.length === 0, title:'重新读取当前场景所有已绑定棋子的角色卡，重设名字、生命值、法力值、精神值、回避值和死阈（可撤销）'})
  );
  UI.applyTableHeight();
  if (!expanded) { body.replaceChildren(); return; }
  const fields = UI.tableFields();
  const widthOf = function (f) {
    if (!resistOpen) return f.tableWidth || ((f.width || 120) + 'px');
    if (f.tableGroup === 'resistance') return '3.4%';
    return UI.TABLE_RESIST_WIDTHS[f.id] || f.tableWidth || ((f.width || 120) + 'px');
  };
  // “操作”列要放下“重设 / 进回合 / 删除”三个按钮（约 132px；抗性展开时按钮收紧内边距，约 110px）。
  // 表格按百分比分配列宽、不足 100% 时等比放大，所以这里按 1440 宽窗口下数据表 860px 的参考宽度
  // 反推出“操作”列在当前布局里应占的百分比：默认布局与原来一致，展开 MP / SP 或抗性列时也不会被挤到放不下。
  const opsPx = resistOpen ? UI.TABLE_OPS_WIDTH_RESIST : UI.TABLE_OPS_WIDTH;
  const idxW = resistOpen ? '2.8%' : '4.2%', sortW = resistOpen ? '5.6%' : '7%';
  const pctOf = function (w) { const m = /^([\d.]+)%$/.exec(String(w)); return m ? parseFloat(m[1]) : 0; };
  const pctSum = pctOf(idxW) + pctOf(sortW) + fields.reduce(function (n, f) { return n + pctOf(widthOf(f)); }, 0);
  const k = opsPx / UI.TABLE_REFERENCE_WIDTH;
  const opsW = pctSum > 0 && k < 1 ? (Math.ceil(k * pctSum / (1 - k) * 10) / 10) + '%' : 'auto';
  const thead = h('thead', null, h('tr', null,
    h('th', {style:{width:idxW}}, '#'),
    fields.map(function (f) {
      // 内置数值列用 short 缩写成 HP / MHP、MP / MMP、SP / MSP 节省表头宽度，悬浮时显示完整名称
      return h('th', {style:{width:widthOf(f)}, title:f.short ? f.label : null, 'data-field':f.id}, f.short || f.label);
    }),
    h('th', {class:'sort', style:{width:sortW}}, '排序'),
    h('th', {class:'ops', style:{width:opsW}}, '操作')));
  const tbody = h('tbody', null, rows.map(function (t, i) { return renderTableRow(t, i, App.isSelected('token', t.id), cv); }));
  body.replaceChildren(h('table', {class:'data' + (resistOpen ? ' with-resist' : '')}, thead, tbody));
  // 回合角色变化时把当前回合行滚动到可见：只在变化时滚，不打断正在编辑的行；选区不受影响
  if (cv && cv.active && cv.tokenId) {
    const key = scene.id + '|' + cv.round + '|' + cv.surpriseIndex + '|' + cv.tokenId;
    if (key !== UI._turnRevealKey) {
      UI._turnRevealKey = key;
      const tr = Array.prototype.find.call(body.querySelectorAll('tr[data-id]'), function (el) { return el.getAttribute('data-id') === cv.tokenId; });
      UI.revealTableRow(tr || null);
    }
  } else if (!cv || !cv.active) UI._turnRevealKey = null;
};

// 行内行动标记：已死亡显示“—”；突袭轮里其他阵营的棋子不参战、不显示；其余按本轮是否行动过显示“已 / 未”
function turnMarkOf(t, cv) {
  if (App.isDead(t)) return { kind: 'dead', text: '—', title: '已死亡，本轮自动跳过' };
  if (cv.factionId && Schema.tokenFactionId(App.project(), t) !== cv.factionId) return null;
  return cv.acted.indexOf(t.id) >= 0 ? { kind: 'acted', text: '已', title: '本轮已行动' } : { kind: 'pending', text: '未', title: '本轮未行动' };
}

function renderTableRow(t, i, selected, cv) {
  const current = !!(cv && cv.active && cv.tokenId === t.id);
  const tr = h('tr', {'data-id': t.id, class: [selected ? 'selected' : '', current ? 'current-turn' : ''].filter(Boolean).join(' ')});
  tr.addEventListener('click', function (ev) {
    if (ev.target.closest && ev.target.closest('button')) return;
    App.select('token', t.id, {source:'table'});
  });
  tr.addEventListener('focusin', function () {
    const s = App.state.selection;
    if (!s || s.type !== 'token' || s.id !== t.id) App.select('token', t.id, {source:'table'});
  });
  // “#”格：行号 + 回合标记（战斗进行中才出现）。当前回合角色另加“▶”和整行左侧的强调色边，与选中高亮互不借用。
  const box = h('span', {class:'idx-box'}, current ? h('span', {class:'turn-now', title:'当前回合角色'}, '▶') : null, h('span', {class:'idx-num'}, String(i + 1)));
  if (cv && cv.active) {
    const mark = turnMarkOf(t, cv);
    if (mark) box.appendChild(h('span', {class:'turn-mark ' + mark.kind, title: mark.title}, mark.text));
  }
  tr.appendChild(h('td', {class:'idx', title:'点击选中并在地图中定位'}, box));
  UI.tableFields().forEach(function (f) {
    const v = Schema.getField(t, f.id);
    const input = f.type === 'number'
      ? h('input', {type:'number', step: f.integer ? '1' : 'any', value: v === null || v === undefined ? '' : v, 'data-field': f.id, 'aria-label': f.label})
      : h('input', {type:'text', value: v === null || v === undefined ? '' : v, 'data-field': f.id, 'aria-label': f.label});
    if (UI.TABLE_FOUR_DIGIT_FIELDS.indexOf(f.id) >= 0) {
      input.setAttribute('size', '4');
      input.classList.add('table-four-digits');
    }
    if (f.poolId) {
      // 护盾 / 装甲余额只在提交时保存：输入中间的清空、删到 0 不会立刻清除抗性；提交为 0 时由动作层清除。
      input.setAttribute('min', '0');
      input.addEventListener('change', function () {
        UI.setPoolBalance(t.id, f.poolId, U.parseNum(input.value), { left: false });
      });
      tr.appendChild(h('td', null, input));
      return;
    }
    input.addEventListener('input', function () {
      const val = f.type === 'number' ? U.parseNum(input.value) : input.value;
      // 表格编辑与画布共用同一份棋子数据；不重建表格以保持输入焦点
      Actions.setTokenField(t.id, f.id, val, {left:false, right:true, table:false});
    });
    input.addEventListener('change', function () { UI.renderTable(); });
    tr.appendChild(h('td', null, input));
  });
  tr.appendChild(h('td', {class:'sort'},
    iconBtn('↑', '上移一位', function () { Actions.moveOrder(t.id, -1); }),
    iconBtn('↓', '下移一位', function () { Actions.moveOrder(t.id, 1); })));
  // “操作”列：重设（重新读取该棋子绑定的角色卡并重设数据）、进回合（立刻进入该棋子的回合开始阶段）、删除
  const enter = turnEnterState(t, cv);
  tr.appendChild(h('td', {class:'ops'},
    iconBtn('重设', t.cardId ? '重新读取该棋子的角色卡并重设数据' : '该棋子未绑定角色卡', function () { UI.resetTokenByCard(t.id); }, 'reset'),
    iconBtn('进回合', enter.title, function () { UI.combatEnterToken(t.id); }, 'enter', enter.disabled),
    iconBtn('删除', '删除棋子', function () { Actions.deleteToken(t.id); }, 'danger')));
  return tr;
}

// 行内“进回合”能不能点：未开战、停在轮首尾提示、已死亡、突袭轮里其他阵营的棋子都置灰；当前回合角色可以点（只提示已在回合中）。
function turnEnterState(t, cv) {
  if (!cv || !cv.active) return { disabled: true, title: '开始战斗后才能进回合' };
  if (Schema.COMBAT_TURN_STEPS.indexOf(cv.step) < 0) return { disabled: true, title: '现在停在轮次提示上，先点“继续”' };
  if (App.isDead(t)) return { disabled: true, title: '已死亡，本轮自动跳过' };
  if (cv.factionId && Schema.tokenFactionId(App.project(), t) !== cv.factionId) return { disabled: true, title: '当前是突袭轮，只有该阵营的角色行动' };
  if (cv.tokenId === t.id) return { disabled: false, title: '已经在回合中' };
  return { disabled: false, title: '立刻进入该角色的回合（回合开始阶段），不记已行动、不改轮次' };
}

// 按角色卡重设：单枚棋子（行内“重设”）与当前场景全部已绑定角色卡的棋子（表头第一行“按角色卡全部重设”）
UI.resetTokenByCard = function (id) {
  const r = Actions.resetTokenByCard(id);
  if (!r) return;
  if (!r.ok) { UI.toast('该棋子未绑定角色卡，无法重设', 'warn'); return; }
  if (!r.changed) { UI.toast('“' + r.name + '”的数据已经与角色卡一致，无需重设'); return; }
  UI.toast('已按角色卡重设“' + r.name + '”的数据（可撤销）', 'ok');
};
UI.resetAllTokensByCard = function () {
  const r = Actions.resetAllTokensByCard();
  if (!r) return;
  if (!r.ok) { UI.toast('当前场景没有已绑定角色卡的棋子，无法重设', 'warn'); return; }
  if (!r.changed) { UI.toast('已绑定角色卡的 ' + r.bound + ' 枚棋子数据本来就和角色卡一致，无需重设'); return; }
  UI.toast('已按角色卡重设 ' + r.bound + ' 枚棋子' + (r.skipped ? '，跳过 ' + r.skipped + ' 枚未绑定角色卡的棋子' : '') + '（可撤销）', 'ok');
};

// ---------- 剪贴板导出：先攻文本 / 整场截图 ----------
UI.copyText = async function (text) {
  text = String(text);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch (err) { console.warn('[copy] Clipboard API 失败，尝试降级：', err); }
  // 本地 file:// 或旧浏览器可能不允许异步剪贴板，退回同一次点击内的 execCommand
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) { console.warn('[copy] 降级复制失败：', err); return false; }
};
// 先攻列表文本：按当前表格顺序（内部先攻顺序）每行“棋子名称：先攻值”，没填先攻值写“未填”，不带生命值等其他数值
UI.initiativeText = function (scene) {
  scene = scene || App.scene();
  if (!scene) return '';
  return Actions.sortedTokens(scene).map(function (t) {
    const v = t.data.initiative;
    return t.base.name + '：' + (U.isNum(v) ? String(v) : '未填');
  }).join('\n');
};
UI.exportInitiative = async function () {
  const scene = App.scene();
  if (!scene) return false;
  const rows = Actions.sortedTokens(scene);
  if (!rows.length) { UI.toast('当前场景没有棋子可导出', 'warn'); return false; }
  const ok = await UI.copyText(UI.initiativeText(scene));
  if (ok) UI.toast('已导出先攻列表（' + rows.length + ' 枚棋子）到剪贴板', 'ok');
  else UI.toast('复制失败：浏览器不允许写入剪贴板，请检查剪贴板权限', 'error', 5000);
  return ok;
};
UI.renameAsset = function (assetId) {
  const asset = App.project() && App.project().assets[assetId];
  if (!asset || asset.kind !== 'token') return Promise.resolve(false);
  return UI.prompt('素材名称', asset.name, {title:'重命名素材'}).then(function (name) {
    if (name === null) return false;
    const changed = Actions.renameAsset(assetId, name);
    UI.refreshAssetLibrary();
    return changed;
  });
};
UI.copyPngToClipboard = async function (blob) {
  if (!navigator.clipboard || !navigator.clipboard.write || typeof window.ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持把图片写入剪贴板');
  }
  await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
};
// 整场截图：用离屏 canvas 按当前缩放比例重绘战场范围内的内容，再以 PNG 写入剪贴板。战场外对象不进入画面。
// 不依赖系统截图，因此不受侧栏/数据表遮挡和窗口视口大小影响。
UI.copyScreenshot = async function () {
  if (UI._shooting) { UI.toast('正在生成截图，请稍候…'); return null; }
  const scene = App.scene();
  if (!scene) { UI.toast('没有可截图的场景', 'warn'); return null; }
  let plan;
  try { plan = Render.capturePlan(scene); }
  catch (err) { UI.toast('无法截图：' + (err && err.message ? err.message : err), 'error', 6500); return null; }
  UI._shooting = true;
  const shotBtn = $('btn-screenshot');
  if (shotBtn) { shotBtn.disabled = true; shotBtn.textContent = '截图中…'; }
  try {
    let result;
    try { result = await Render.renderCapture(plan); }
    catch (err) {
      console.error('[screenshot] 渲染失败：', err);
      UI.toast('截图失败：' + (err && err.message ? err.message : err), 'error', 6500);
      return null;
    }
    UI.lastShot = result;
    try {
      await UI.copyPngToClipboard(result.blob);
      UI.toast('已复制整场战斗截图到剪贴板（仅战场范围，' + plan.outW + '×' + plan.outH + ' 像素，缩放 ' + Math.round(plan.scale * 100) + '%）', 'ok', 4500);
    } catch (err) {
      console.warn('[screenshot] 写入剪贴板失败：', err);
      UI.showShotFallback(result, err);
    }
    return result;
  } finally {
    UI._shooting = false;
    if (shotBtn) { shotBtn.disabled = false; shotBtn.textContent = '截图'; }
  }
};
// 剪贴板被浏览器拒绝时：展示已生成的图片，允许重试复制或下载，不让截图白费
UI.showShotFallback = function (result, err) {
  const url = URL.createObjectURL(result.blob), plan = result.plan;
  let closed = false;
  const release = function () { if (closed) return; closed = true; URL.revokeObjectURL(url); };
  const retry = function () {
    UI.copyPngToClipboard(result.blob).then(function () { UI.toast('已复制整场战斗截图到剪贴板', 'ok'); })
      .catch(function (e) { UI.toast('仍无法复制：' + (e && e.message ? e.message : e), 'error', 5000); });
    return false;
  };
  const download = function () {
    const a = document.createElement('a');
    a.href = url; a.download = '战场截图-' + U.fileStamp() + '.png';
    document.body.appendChild(a); a.click(); a.remove();
    return false;
  };
  UI.modal({
    title: '截图已生成，但未能自动复制', width: '760px',
    content: h('div', null,
      h('div', {class:'muted small-text'}, '已按当前缩放生成 ' + plan.outW + '×' + plan.outH + ' 像素的战场范围截图。浏览器未允许写入剪贴板：' + (err && err.message ? err.message : err) + '。可以右键或长按下方图片复制，或点击“重试复制”/“下载 PNG”。'),
      h('img', {class:'shot-preview', src:url, alt:'整场战斗截图'})),
    actions: [{label:'关闭'}, {label:'重试复制', onClick:retry}, {label:'下载 PNG', kind:'primary', onClick:download}],
    onClose: release
  });
};

// 把表格行滚动到完全可见。数据表的表头是 sticky 的（吸顶），会盖住滚动到视口顶部的行，
// 所以不能直接用 scrollIntoView({block:'nearest'})（它只按滚动容器边界对齐，不管表头），
// 这里给表头让出实际高度：行在表头下方部分被遮住就向上滚，行在底部露不出来就向下滚。
UI.revealTableRow = function (tr) {
  if (!tr) return;
  const body = tr.closest ? tr.closest('.bottom-body') : null;
  if (!body || !body.clientHeight) return;
  const headCell = body.querySelector('thead th');
  const headerH = headCell ? headCell.getBoundingClientRect().height : 0;
  const bodyRect = body.getBoundingClientRect(), rowRect = tr.getBoundingClientRect();
  const pad = 1;
  const visibleTop = bodyRect.top + headerH + pad;
  const visibleBottom = bodyRect.top + body.clientHeight - pad;   // clientHeight 不含可能出现的横向滚动条
  if (rowRect.top < visibleTop) body.scrollTop -= visibleTop - rowRect.top;
  else if (rowRect.bottom > visibleBottom) body.scrollTop += rowRect.bottom - visibleBottom;
};
// 地图与表格之间的选中联动
UI.syncSelection = function (opts) {
  const primary = App.state.selection;
  const revealId = primary && primary.type === 'token' ? primary.id : null;
  document.querySelectorAll('#bottom-body tr[data-id]').forEach(function (tr) {
    const rid = tr.getAttribute('data-id'), on = App.isSelected('token', rid);
    tr.classList.toggle('selected', on);
    if (on && opts && opts.source === 'canvas' && rid === revealId) UI.revealTableRow(tr);
  });
  if (!opts || opts.right !== false) UI.renderRight();
};

// ---------- 弹窗、提示、右键菜单 ----------
UI.modals = [];   // 打开着的弹窗，最后一个是最上层
UI.topModal = function () { return UI.modals.length ? UI.modals[UI.modals.length - 1] : null; };
UI.modal = function (o) {
  const root = $('modal-root');
  const foot = h('div', {class:'modal-foot'}, (o.actions || [{label:'关闭'}]).map(function (a) {
    return h('button', {type:'button', class:'btn ' + (a.kind || ''), onclick: function () { if (a.onClick && a.onClick() === false) return; close(); }}, a.label);
  }));
  const box = h('div', {class:'modal', style: o.width ? {width: o.width} : null},
    h('div', {class:'modal-head'}, h('span', null, o.title || ''), h('button', {type:'button', class:'modal-close', title:'关闭', onclick: function () { close(); }}, '×')),
    h('div', {class:'modal-body'}, o.content),
    foot);
  const backdrop = h('div', {class:'modal-backdrop'}, box);
  backdrop.addEventListener('pointerdown', function (ev) { if (ev.target === backdrop) close(); });
  const handle = { close: close, box: box };
  function close() {
    if (!backdrop.parentNode) return;
    backdrop.remove();
    const i = UI.modals.indexOf(handle);
    if (i >= 0) UI.modals.splice(i, 1);
    if (o.onClose) o.onClose();
  }
  root.appendChild(backdrop);
  UI.modals.push(handle);
  return handle;
};
UI.menuOpen = function () { return !!$('menu-root').firstChild || !!$('submenu-root').firstChild || !!$('tool-menu-root').firstChild; };

// 快捷键说明：内容直接取自登记项，新增快捷键后自动出现
UI.openKeysHelp = function () {
  const groups = Keys.list();
  UI.modal({
    title: '快捷键', width: '420px',
    content: h('div', {class:'keys-help'}, groups.length ? groups.map(function (g) {
      return h('div', {class:'keys-group'},
        h('div', {class:'keys-group-title'}, g.group),
        h('table', {class:'keys-table'}, h('tbody', null, g.items.map(function (it) {
          return h('tr', null, h('td', null, it.keys.map(function (k) { return h('kbd', null, k); })), h('td', null, it.label));
        }))));
    }) : h('div', {class:'muted'}, '还没有登记快捷键。')),
    actions: [{label:'关闭', kind:'primary'}]
  });
};

UI.confirm = function (message, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    let done = false;
    const finish = function (v) { if (!done) { done = true; resolve(v); } };
    UI.modal({
      title: opts.title || '请确认',
      content: h('div', {class:'confirm-text'}, message),
      actions: [
        {label: opts.cancelLabel || '取消', onClick: function () { finish(false); }},
        {label: opts.okLabel || '确定', kind: opts.danger ? 'danger' : 'primary', onClick: function () { finish(true); }}
      ],
      onClose: function () { finish(false); }
    });
  });
};

UI.prompt = function (label, value, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    let done = false;
    const finish = function (v) { if (!done) { done = true; resolve(v); } };
    const input = h('input', {type:'text', value: value || '', maxlength: 60});
    UI.modal({
      title: opts.title || '输入',
      content: h('div', null, labeled(label, input)),
      actions: [
        {label:'取消', onClick: function () { finish(null); }},
        {label:'确定', kind:'primary', onClick: function () { finish(input.value.trim() || null); }}
      ],
      onClose: function () { finish(null); }
    });
    setTimeout(function () { input.focus(); input.select(); }, 0);
  });
};

UI.toast = function (msg, kind, ms) {
  const el = h('div', {class:'toast ' + (kind || 'info')}, msg);
  $('toast-root').appendChild(el);
  const life = ms || 3200;
  setTimeout(function () { el.classList.add('hide'); }, life);
  setTimeout(function () { el.remove(); }, life + 300);
};

// 存储升级被其他标签页阻塞：不能静默降级，也不能靠点遮罩或右上角关闭（此时还没有任何工程可导出）
UI.showStorageBlocked = function (reason) {
  const handle = UI.modal({
    title: '需要关闭其他标签页', width: '480px',
    content: h('div', {class:'confirm-text'},
      h('p', null, '本页需要把本地数据库升级到新版本，但另一个标签页还开着旧版页面，占用了数据库。'),
      h('p', null, '请先关闭其他标签页，然后点“刷新页面”重试。'),
      h('p', null, '为避免看不到已有工程、或把数据另存到另一处，这里不会降级到其他存储。' + (reason ? '（' + reason + '）' : ''))),
    actions: [{label:'刷新页面', kind:'primary', onClick: function () { location.reload(); }}]
  });
  const backdrop = handle.box.parentNode;
  backdrop.style.pointerEvents = 'none';
  handle.box.style.pointerEvents = 'auto';
  const x = handle.box.querySelector('.modal-close');
  if (x) x.remove();
  $('save-status').textContent = '需要刷新页面';
  return handle;
};
// 连接被新版本标签页关闭：保存会明确失败并提示刷新；弹窗可关闭，方便先“导出工程”备份
UI.showStorageStale = function () {
  return UI.modal({
    title: '需要刷新页面', width: '480px',
    content: h('div', {class:'confirm-text'},
      h('p', null, '另一个标签页打开了更新版本的页面，本页的数据库连接已关闭。'),
      h('p', null, '本页的修改暂时无法保存。请先关闭那个标签页，在这里“导出工程”备份，然后刷新页面。')),
    actions: [{label:'先导出备份'}, {label:'刷新页面', kind:'primary', onClick: function () { location.reload(); }}]
  });
};

UI.showMenu = function (x, y, items) {
  UI.hideMenu();
  const menu = h('div', {class:'ctx-menu'}, items.map(function (it) {
    if (it.sep) return h('div', {class:'ctx-sep'});
    return h('button', {type:'button', class:'ctx-item' + (it.danger ? ' danger' : ''), disabled: it.disabled,
      onclick: it.disabled ? null : function () { UI.hideMenu(); it.action(); }}, it.label);
  }));
  $('menu-root').appendChild(menu);
  const w = menu.offsetWidth, hgt = menu.offsetHeight;
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - hgt - 4)) + 'px';
};
UI.hideMenu = function () { $('menu-root').replaceChildren(); };

function selectionMenuItems() {
  const n = App.state.selected.length;
  const selected = App.selectedItems();
  const locked = selected.filter(function (x) { return App.itemLocked(x.type, x.item); }).length;
  const items = [
    {label:'创建副本', action: function () { Actions.createCopies(); }},
    {label:'复制', action: function () { Clipboard.copySelection(); }},
    {label:'剪切', action: function () { Clipboard.cutSelection(); }},
    {sep: true},
    {label:'锁定', disabled: locked === selected.length, action: function () { UI.setSelectionLocked(true); }},
    {label:'解锁', disabled: locked === 0, action: function () { UI.setSelectionLocked(false); }},
    {sep: true},
    {label:'删除所选对象（' + n + '）', danger: true, action: function () { Actions.deleteSelection(); }}
  ];
  if (Clipboard.hasData()) items.push({sep: true}, {label:'粘贴', action: function () { Clipboard.paste(); }});
  return items;
}
UI.buildMenu = function (hit) {
  if (hit && App.isSelected(hit.type, hit.id) && App.state.selected.length > 1) return selectionMenuItems();
  if (hit && hit.type === 'token') {
    const t = App.findToken(hit.id);
    if (!t) return [];
    return [
      {label:'创建副本', action: function () { Actions.duplicateToken(t.id); }},
      {label:'复制', action: function () { Clipboard.copySelection(); }},
      {label:'剪切', action: function () { Clipboard.cutSelection(); }},
      {sep: true},
      {label:'发起命中', action: function () { UI.startFromToken('hit', t.id); }},
      {label:'发起伤害', action: function () { UI.startFromToken('damage', t.id); }},
      {sep: true},
      {label: t.base.locked ? '解除锁定' : '锁定棋子', action: function () { Actions.updateToken(t.id, 'base', {locked: !t.base.locked}, t.base.locked ? '解除锁定' : '锁定棋子'); }},
      {label: t.base.visible ? '隐藏棋子' : '显示棋子', action: function () { Actions.updateToken(t.id, 'base', {visible: !t.base.visible}, t.base.visible ? '隐藏棋子' : '显示棋子'); }},
      {sep: true},
      {label:'置于顶层', action: function () { Actions.reorder('token', t.id, 'front'); }},
      {label:'上移一层', action: function () { Actions.reorder('token', t.id, 'up'); }},
      {label:'下移一层', action: function () { Actions.reorder('token', t.id, 'down'); }},
      {label:'置于底层', action: function () { Actions.reorder('token', t.id, 'back'); }},
      {sep: true},
      {label:'删除棋子', danger: true, action: function () { Actions.deleteToken(t.id); }}
    ];
  }
  if (hit && hit.type === 'shape') {
    const s = App.findShape(hit.id);
    if (!s) return [];
    const line = s.kind === 'line';
    const word = line ? '线条' : s.kind === 'terrain' ? '地形' : '形状';
    const tpl = line ? null : Shapes.getTemplate(App.project(), s.templateId);
    const items = [
      {label:'创建副本', action: function () { Actions.duplicateShape(s.id); }},
      {label:'复制', action: function () { Clipboard.copySelection(); }},
      {label:'剪切', action: function () { Clipboard.cutSelection(); }},
      {sep: true}
    ];
    // 线条没有“旋转 90°”（二期）；任意旋转的形状多一条“取消任意旋转”
    if (!line) items.push({label:'旋转' + word, action: function () { Actions.rotateShape(s.id); }});
    if (!line && s.kind === 'area' && Shapes.isFreeAngle(s)) items.push({label:'取消任意旋转', action: function () { Actions.clearShapeAngle(s.id); }});
    items.push(
      {label: s.locked ? '解除锁定' : '锁定' + word, action: function () { Actions.updateShape(s.id, {locked: !s.locked}, s.locked ? '解除锁定' : '锁定' + word); }},
      {sep: true},
      {label:'置于顶层', action: function () { Actions.reorder('shape', s.id, 'front'); }},
      {label:'上移一层', action: function () { Actions.reorder('shape', s.id, 'up'); }},
      {label:'下移一层', action: function () { Actions.reorder('shape', s.id, 'down'); }},
      {label:'置于底层', action: function () { Actions.reorder('shape', s.id, 'back'); }}
    );
    if (tpl && !tpl.builtIn) items.push({sep: true}, {label:'编辑模板', action: function () { UI.openShapeEditor({templateId: tpl.id, mode:'edit'}); }});
    items.push({sep: true}, {label:'删除' + word, danger: true, action: function () { Actions.deleteShape(s.id); }});
    return items;
  }
  const blank = [
    {label:'适应窗口', action: function () { Render.fit(); }},
    {label:'恢复默认缩放', action: function () { Render.resetZoom(); }}
  ];
  if (Clipboard.hasData()) blank.push({sep: true}, {label:'粘贴', action: function () { Clipboard.paste(); }});
  return blank;
};

// ---------- 自定义形状编辑器 ----------
UI.openShapeEditor = function (opts) {
  const p = App.project();
  const src = opts.templateId ? Shapes.getTemplate(p, opts.templateId) : null;
  const readonly = !!(src && src.builtIn);   // 内置形状不可直接覆盖
  let cols = src ? src.cols : 6, rows = src ? src.rows : 6;
  const cellSet = new Set();
  if (src) for (let i = 0; i < src.cells.length; i += 2) cellSet.add(src.cells[i] * 4096 + src.cells[i + 1]);
  let tool = 'draw', painting = false;

  const nameInput = h('input', {type:'text', value: src ? (opts.mode === 'edit' ? src.name : src.name + ' 副本') : '自定义形状 ' + (p.shapeLibrary.length + 1), maxlength: 40, disabled: readonly});
  const colsInput = h('input', {type:'number', min:1, max:40, step:1, value: cols, disabled: readonly});
  const rowsInput = h('input', {type:'number', min:1, max:40, step:1, value: rows, disabled: readonly});
  const cv = h('canvas');
  const gridBox = h('div', {class:'editor-grid'}, cv);
  const preview = h('canvas', {class:'preview-box'});
  const countText = h('div', {class:'muted small-text'});

  const countCells = function () {
    let n = 0;
    cellSet.forEach(function (k) { if (Math.floor(k / 4096) < cols && k % 4096 < rows) n++; });
    return n;
  };
  function drawEditor() {
    const cs = U.clamp(Math.floor(Math.min(540 / cols, 400 / rows)), 12, 34);
    const dpr = window.devicePixelRatio || 1;
    cv.style.width = cols * cs + 'px'; cv.style.height = rows * cs + 'px';
    cv.width = Math.round(cols * cs * dpr); cv.height = Math.round(rows * cs * dpr);
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0d0f14'; c.fillRect(0, 0, cols * cs, rows * cs);
    c.fillStyle = '#5b9dff';
    cellSet.forEach(function (k) {
      const x = Math.floor(k / 4096), y = k % 4096;
      if (x < cols && y < rows) c.fillRect(x * cs + 1, y * cs + 1, cs - 2, cs - 2);
    });
    c.strokeStyle = '#333a48'; c.lineWidth = 1; c.beginPath();
    for (let x = 0; x <= cols; x++) { c.moveTo(x * cs + 0.5, 0); c.lineTo(x * cs + 0.5, rows * cs); }
    for (let y = 0; y <= rows; y++) { c.moveTo(0, y * cs + 0.5); c.lineTo(cols * cs, y * cs + 0.5); }
    c.stroke();
    countText.textContent = '已占用 ' + countCells() + ' 格';
  }
  function drawPreview() {
    const dpr = window.devicePixelRatio || 1;
    preview.width = Math.round(150 * dpr); preview.height = Math.round(150 * dpr);
    const c = preview.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, 150, 150);
    const cs = Math.min(150 / cols, 150 / rows), ox = (150 - cols * cs) / 2, oy = (150 - rows * cs) / 2;
    c.fillStyle = 'rgba(231,76,60,0.45)';
    cellSet.forEach(function (k) {
      const x = Math.floor(k / 4096), y = k % 4096;
      if (x < cols && y < rows) c.fillRect(ox + x * cs, oy + y * cs, cs, cs);
    });
  }
  function redraw() { drawEditor(); drawPreview(); }
  function prune() {
    Array.from(cellSet).forEach(function (k) { if (Math.floor(k / 4096) >= cols || k % 4096 >= rows) cellSet.delete(k); });
  }
  function apply(ev) {
    const r = cv.getBoundingClientRect(), cs = r.width / cols;
    const x = Math.floor((ev.clientX - r.left) / cs), y = Math.floor((ev.clientY - r.top) / cs);
    if (x < 0 || y < 0 || x >= cols || y >= rows) return;
    if (tool === 'draw') cellSet.add(x * 4096 + y); else cellSet.delete(x * 4096 + y);
    redraw();
  }
  cv.addEventListener('pointerdown', function (ev) {
    if (readonly) return;
    painting = true;
    cv.setPointerCapture(ev.pointerId);
    apply(ev);
  });
  cv.addEventListener('pointermove', function (ev) { if (painting && !readonly) apply(ev); });
  cv.addEventListener('pointerup', function () { painting = false; });
  cv.addEventListener('pointercancel', function () { painting = false; });
  colsInput.addEventListener('change', function () { cols = U.int(colsInput.value, 1, 40, cols); colsInput.value = cols; prune(); redraw(); });
  rowsInput.addEventListener('change', function () { rows = U.int(rowsInput.value, 1, 40, rows); rowsInput.value = rows; prune(); redraw(); });

  function save() {
    const cells = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (cellSet.has(x * 4096 + y)) cells.push(x, y);
    if (!cells.length) { UI.toast('请至少保留一个单元格', 'warn'); return false; }
    const nm = nameInput.value.trim() || '自定义形状';
    if (opts.mode === 'edit' && src) {
      Actions.updateTemplate(src.id, {name: nm, cols: cols, rows: rows, cells: cells});
      UI.toast('已更新自定义形状“' + nm + '”', 'ok');
    } else {
      const tpl = Shapes.makeCustom({name: nm, cols: cols, rows: rows, cells: cells, origin: src ? src.id : null});
      Actions.addTemplate(tpl);
      App.placeTemplate(tpl.id);
      UI.toast('已保存到形状库：' + nm, 'ok');
    }
    return true;
  }

  const toolRow = readonly
    ? h('div', {class:'muted small-text', style:{marginBottom:'8px'}}, '内置形状不能直接修改。可以复制为自定义形状后再编辑。')
    : row(
      btn('绘制', function () { tool = 'draw'; UI.renderToolOptions(true); paintBtn(); }, {cls:'small'}),
      btn('擦除', function () { tool = 'erase'; paintBtn(); }, {cls:'small'}),
      btn('清空', function () { cellSet.clear(); redraw(); }, {cls:'small'}),
      h('span', {class:'muted small-text'}, '在网格中点击或拖动，可连续绘制或擦除单元格'));
  const drawBtn = toolRow.children[0], eraseBtn = toolRow.children[1];
  function paintBtn() {
    if (!drawBtn || !eraseBtn) return;
    drawBtn.classList.toggle('active', tool === 'draw');
    eraseBtn.classList.toggle('active', tool === 'erase');
  }

  const content = h('div', {class:'shape-editor'},
    h('div', {class:'editor-main'},
      row(labeled('名称', nameInput), labeled('宽度（格）', colsInput, 'narrow'), labeled('高度（格）', rowsInput, 'narrow')),
      toolRow,
      gridBox),
    h('div', {class:'editor-side'}, h('span', {class:'field-label'}, '预览'), preview, countText));

  const actions = readonly
    ? [{label:'关闭'}, {label:'复制为自定义形状', kind:'primary', onClick: function () { setTimeout(function () { UI.openShapeEditor({templateId: src.id, mode:'new'}); }, 0); }}]
    : [{label:'取消'}, {label: opts.mode === 'edit' ? '保存修改' : '保存到形状库', kind:'primary', onClick: save}];

  UI.modal({
    title: readonly ? '内置形状（只读）' : (opts.mode === 'edit' ? '编辑自定义形状' : '新建自定义形状'),
    width: '780px', content: content, actions: actions
  });
  redraw();
  paintBtn();
};

// 调试与自动化测试入口（只暴露本地应用对象）
window.__tmw = App;

App.init().catch(function (err) {
  console.error(err);
  UI.toast('启动失败：' + (err && err.message ? err.message : err), 'error', 10000);
});
