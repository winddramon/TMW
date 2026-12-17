// 通用工具：ID、深拷贝、DOM 构造、颜色与编码。
const App = {};
const U = App.util = {};

U.uid = function (prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
};

U.clone = function (v) {
  if (v === null || typeof v !== 'object') return v;
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
};

U.isNum = function (v) { return typeof v === 'number' && Number.isFinite(v); };
U.num = function (v, def) { return U.isNum(v) ? v : def; };
U.clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
U.int = function (v, lo, hi, def) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return U.clamp(n, lo, hi);
};
U.parseNum = function (str) {
  const s = String(str).trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
// 数字显示：整数不带小数点，小数最多保留一位
U.fmt = function (n) { return U.isNum(n) ? String(Math.round(n * 10) / 10) : ''; };
U.makeAbbr = function (name) {
  const s = String(name || '').trim();
  return s ? s.slice(0, 2) : '?';
};

U.deepEqual = function (a, b) {
  if (a === b) return true;
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
  }
  return false;
};

U.hexToRgb = function (hex) {
  let s = String(hex || '#000000').replace('#', '');
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return { r: 0, g: 0, b: 0 };
  return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
};
U.rgba = function (hex, a) {
  const c = U.hexToRgb(hex);
  return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + a + ')';
};
U.contrast = function (hex) {
  const c = U.hexToRgb(hex);
  return (c.r * 0.299 + c.g * 0.587 + c.b * 0.114) > 150 ? '#111418' : '#ffffff';
};
U.shade = function (hex, amt) {
  const c = U.hexToRgb(hex);
  const f = function (v) { return Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt); };
  return '#' + [f(c.r), f(c.g), f(c.b)].map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
};

U.u8ToB64 = function (u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};
U.b64ToU8 = function (b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
};

U.pad2 = function (n) { return String(n).padStart(2, '0'); };
U.timeStr = function (ts) {
  const d = new Date(ts);
  return U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + ':' + U.pad2(d.getSeconds());
};
U.fileStamp = function () {
  const d = new Date();
  return d.getFullYear() + U.pad2(d.getMonth() + 1) + U.pad2(d.getDate()) + '-' + U.pad2(d.getHours()) + U.pad2(d.getMinutes());
};
U.safeFileName = function (name) {
  return String(name || 'project').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'project';
};

// DOM 构造：h('div', {class:'x', onclick:fn}, child, [children])
U.h = function (tag, attrs) {
  const el = document.createElement(tag);
  if (attrs) {
    if (attrs.type) el.setAttribute('type', attrs.type);
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (let i = 2; i < arguments.length; i++) appendChild(el, arguments[i]);
  return el;
};
function appendChild(el, kid) {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(function (k) { appendChild(el, k); }); return; }
  el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
}
