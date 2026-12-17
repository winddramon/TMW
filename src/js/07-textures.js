// 内置纹理库：像素风格的 16×16 贴图，全部用代码绘制，不依赖外部图片，所以仍是单文件离线可用。
// 每种纹理占一格、可以无缝平铺；地形对象按格平铺这些贴图，缩放时用最近邻采样保持像素感。
// 登记入口 Textures.register({ id, name, group, opacity, seed, draw(p) })：
//   p 是 16×16 的画板，提供 fill / rect / set / speckle / vary 和 rnd（固定种子的随机数）。
// 新增纹理只需要登记一项，地形库、右侧面板和渲染都会自动识别。
// 画法（mode）有四种，登记时省略即为 flat：
//   flat    平面：整块地形铺同一种无缝贴图（地面、流体、平面墙）。
//   block   立体：顶面（top）+ 正面（face）两张贴图；只有南侧外露的一排画正面，其余画顶面，外露边加描边和投影。侧面始终朝南。
//   object  物件：透明底精灵，按格重复；span = [宽, 高] 时每这么多格重复一次（长桌、床）。
//   overlay 覆盖：内部平铺，外露边按 trim 镶边（地毯、楼梯、坑）。
const Textures = App.Textures = { SIZE: 16, defs: [], tiles: new Map(), patterns: new Map(), avgs: new Map(), colors: new Map(), rims: new Map() };

function texRng(seed) {   // mulberry32：同一个种子每次画出同样的纹理
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function texRgb(hex) { const c = U.hexToRgb(hex); return [c.r, c.g, c.b]; }
function texMix(a, b, t) { return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)]; }
function texLight(c, t) { return texMix(c, [255, 255, 255], t); }
function texDark(c, t) { return texMix(c, [0, 0, 0], t); }

// 16×16 画板：坐标越界时回绕，保证贴图上下左右都能无缝衔接
// （w × h 格时是 16w × 16h；opt.wrapX / opt.wrapY 为 false 时越界坐标直接丢弃，物件精灵和立体纹理的正面用）
function texPainter(seed, opt) {
  opt = opt || {};
  const S = Textures.SIZE, W = (opt.w || 1) * S, H = (opt.h || 1) * S;
  const wrapX = opt.wrapX !== false, wrapY = opt.wrapY !== false;
  const data = new Uint8ClampedArray(W * H * 4), rnd = texRng(seed);
  let clip = null;
  const locate = function (x, y) {
    if (wrapX) x = ((x % W) + W) % W; else if (x < 0 || x >= W) return -1;
    if (wrapY) y = ((y % H) + H) % H; else if (y < 0 || y >= H) return -1;
    if (clip && (x < clip[0] || x >= clip[2] || y < clip[1] || y >= clip[3])) return -1;
    return (y * W + x) * 4;
  };
  const p = {
    W: W, H: H, rnd: rnd,
    set: function (x, y, c, a) {
      const i = locate(x, y);
      if (i < 0) return;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = a === undefined ? 255 : Math.round(a * 255);
    },
    rect: function (x, y, w, h, c, a) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) p.set(xx, yy, c, a); },
    fill: function (c) { p.rect(0, 0, W, H, c); },
    speckle: function (c, density, a) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (rnd() < density) p.set(x, y, c, a); },
    // 明暗：在已有像素上乘 k（k < 1 压暗，k > 1 提亮），透明处不动
    tone: function (x, y, k) {
      const i = locate(x, y);
      if (i < 0 || !data[i + 3]) return;
      for (let j = 0; j < 3; j++) { const v = data[i + j]; data[i + j] = k <= 1 ? v * k : v + (255 - v) * (k - 1); }
    },
    toneRect: function (x, y, w, h, k) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) p.tone(xx, yy, k); },
    // 之后只写入这个矩形（不传参数则取消限制）
    clip: function (x, y, w, h) { clip = x === undefined ? null : [x, y, x + w, y + h]; },
    vary: function (c, amount) { const k = (rnd() * 2 - 1) * amount; return k < 0 ? texDark(c, -k) : texLight(c, k); },
    int: function (lo, hi) { return lo + Math.floor(rnd() * (hi - lo + 1)); }
  };
  return { data: data, W: W, H: H, p: p };
}

// 色调：逐像素相乘，只作用于有颜色的像素，透明处保持透明
function texTint(data, tint) {
  const t = texRgb(tint);
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    data[i] = data[i] * t[0] / 255; data[i + 1] = data[i + 1] * t[1] / 255; data[i + 2] = data[i + 2] * t[2] / 255;
  }
}

// 字符画精灵：rows 是字符行数组（不足画板宽度的行右侧补透明），pal 把字符映射到 [r, g, b] 或 [r, g, b, 透明度]。
// w、y0 是画板宽度（格）和起始行，登记时就检查行宽，字符画写错会在加载时直接报错。
function texMap(rows, pal, w, y0) {
  const W = (w || 1) * Textures.SIZE, off = y0 || 0;
  rows.forEach(function (row, i) {
    if (row.length > W) throw new Error('纹理字符画第 ' + (i + 1 + off) + ' 行超出画板宽度：' + row);
  });
  return function (p) {
    rows.forEach(function (row, i) {
      for (let x = 0; x < row.length; x++) {
        const c = pal[row[x]];
        if (c) p.set(x, i + off, c, c.length > 3 ? c[3] : 1);
      }
    });
  };
}
function texPal(o) {
  const out = {};
  Object.keys(o).forEach(function (k) { const v = o[k]; out[k] = typeof v === 'string' ? texRgb(v) : v; });
  return out;
}
const TEX_SHADOW = [0, 0, 0, 0.32];

Textures.register = function (def) {
  def.mode = def.mode || 'flat';
  if (def.border === undefined) def.border = !(def.mode === 'object' || def.mode === 'overlay');   // 物件和覆盖默认不描边框
  Textures.defs.push(def);
  return def;
};
Textures.get = function (id) { return id ? Textures.defs.find(function (d) { return d.id === id; }) || null : null; };
Textures.has = function (id) { return !!Textures.get(id); };
// 地形库里的分组顺序；不在表里的分组按登记顺序排在后面
Textures.GROUP_ORDER = ['立体墙体', '墙体', '立体门窗', '门窗', '地面', '流体', '覆盖物', '家具', '陈设', '隔断'];
Textures.groups = function () {
  const out = [];
  Textures.defs.forEach(function (d) {
    let g = out.find(function (x) { return x.group === d.group; });
    if (!g) { g = { group: d.group, items: [] }; out.push(g); }
    g.items.push(d);
  });
  const rank = function (name) { const i = Textures.GROUP_ORDER.indexOf(name); return i < 0 ? Textures.GROUP_ORDER.length : i; };
  return out.sort(function (a, b) { return rank(a.group) - rank(b.group); });
};

// 立体纹理的正面：上面 cap 行是顶盖（与顶面贴图一致），下面是立面（face 指向的平面纹理，或自定义绘制），
// 再统一加明暗：顶盖与立面的交界一道高光，立面越往下越暗，最底一行是接地阴影。
function texFront(def) {
  const S = Textures.SIZE, cap = def.cap === undefined ? 6 : def.cap;
  const pt = texPainter(def.seed, { wrapY: false }), p = pt.p;
  p.clip(0, 0, S, cap);
  def.top(p);
  p.clip(0, cap, S, S - cap);
  if (typeof def.face === 'function') def.face(p);
  else { const f = Textures.get(def.face); if (f && f.draw) f.draw(p); }
  p.clip();
  p.toneRect(0, cap, S, 1, 1.2);
  for (let y = cap + 1; y < S - 1; y++) p.toneRect(0, y, S, 1, 1 - 0.02 * (y - cap));
  p.toneRect(0, S - 1, S, 1, 0.6);
  return pt;
}

function texPaint(def, variant) {
  if (def.mode === 'block') {
    if (variant === 'front') return texFront(def);
    const pt = texPainter(def.seed);
    def.top(pt.p);
    return pt;
  }
  const span = def.span || [1, 1], seamless = def.mode === 'flat' || def.mode === 'overlay';
  const pt = texPainter(def.seed, { w: span[0], h: span[1], wrapX: seamless, wrapY: seamless });
  def.draw(pt.p);
  return pt;
}

// 取贴图（带缓存）；tint 是乘在贴图上的色调，白色表示不染色；variant 是立体纹理的 'top' / 'front'
Textures.tile = function (id, tint, variant) {
  const key = id + '|' + (variant || '') + '|' + (tint || '#ffffff');
  let cv = Textures.tiles.get(key);
  if (cv) return cv;
  const def = Textures.get(id);
  if (!def) return null;
  const pt = texPaint(def, variant);
  if (tint && tint.toLowerCase() !== '#ffffff') texTint(pt.data, tint);
  cv = document.createElement('canvas');
  cv.width = pt.W; cv.height = pt.H;
  const c = cv.getContext('2d'), img = c.createImageData(pt.W, pt.H);
  img.data.set(pt.data);
  c.putImageData(img, 0, 0);
  Textures.tiles.set(key, cv);
  return cv;
};

// 平铺图案：贴图按一格的大小缩放，绕对象左上角顺时针旋转 rot 个直角，与占格单元的旋转一致。
// cols / rows 是旋转之后的外接框；返回 null 时调用方退回纯色填充。
Textures.pattern = function (ctx, id, tint, cell, rot, ox, oy, cols, rows, variant) {
  const tile = Textures.tile(id, tint, variant);
  if (!tile || typeof DOMMatrix === 'undefined') return null;
  const key = id + '|' + (variant || '') + '|' + (tint || '#ffffff');
  let pat = Textures.patterns.get(key);
  if (!pat) {
    pat = ctx.createPattern(tile, 'repeat');
    if (!pat) return null;
    Textures.patterns.set(key, pat);
  }
  if (!pat.setTransform) return null;
  const k = cell / Textures.SIZE, W = rot % 2 ? rows : cols, H = rot % 2 ? cols : rows;   // 旋转前的宽、高（格）
  let m;
  if (rot === 1) m = [0, k, -k, 0, ox + H * cell, oy];
  else if (rot === 2) m = [-k, 0, 0, -k, ox + W * cell, oy + H * cell];
  else if (rot === 3) m = [0, -k, k, 0, ox, oy + W * cell];
  else m = [k, 0, 0, k, ox, oy];
  pat.setTransform(new DOMMatrix(m));
  return pat;
};

// 贴图里不透明像素的平均颜色（立体纹理的描边颜色由它推出）
// 界面里对画法的简短说明
Textures.modeLabel = function (def) {
  if (!def) return '';
  return def.mode === 'block' ? ' · 立体，侧面朝南' : def.mode === 'object' ? ' · 物件，按格重复' : def.mode === 'overlay' ? ' · 覆盖，外露边镶边' : '';
};

Textures.avg = function (id, variant) {
  const key = id + '|' + (variant || '');
  let c = Textures.avgs.get(key);
  if (c) return c;
  const pt = texPaint(Textures.get(id), variant);
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < pt.data.length; i += 4) {
    if (!pt.data[i + 3]) continue;
    r += pt.data[i]; g += pt.data[i + 1]; b += pt.data[i + 2]; n++;
  }
  c = n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [128, 128, 128];
  Textures.avgs.set(key, c);
  return c;
};

// 1×1 的纯色小图：立体纹理的描边、投影和镶边用它拉伸绘制，最近邻采样下保持像素边缘
// 立体纹理的描边颜色：北沿提亮、东西两侧压暗，都从顶面的平均色推出
Textures.rim = function (id) {
  let r = Textures.rims.get(id);
  if (!r) {
    const avg = Textures.avg(id, 'top');
    r = { n: texLight(avg, 0.22), side: texDark(avg, 0.4) };
    Textures.rims.set(id, r);
  }
  return r;
};

Textures.colorTile = function (c) {
  const key = c[0] + ',' + c[1] + ',' + c[2];
  let cv = Textures.colors.get(key);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
    ctx.fillRect(0, 0, 1, 1);
    Textures.colors.set(key, cv);
  }
  return cv;
};

// 界面用的色板：把贴图放大到 px 像素；id 为空时返回纯色块。
// 立体纹理显示"顶盖 + 正面"；物件和覆盖垫一层地面底色，让透明处看得出来。
Textures.swatch = function (id, px, fill) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  if (id) {
    const def = Textures.get(id), mode = def ? def.mode : 'flat';
    const t = Textures.tile(id, '#ffffff', mode === 'block' ? 'front' : '');
    if (t) {
      if (mode === 'object' || mode === 'overlay') { c.fillStyle = '#5f5b55'; c.fillRect(0, 0, px, px); }
      const k = Math.min(px / t.width, px / t.height);
      c.drawImage(t, Math.floor((px - t.width * k) / 2), Math.floor((px - t.height * k) / 2), Math.round(t.width * k), Math.round(t.height * k));
    }
  } else { c.fillStyle = fill || '#8b9199'; c.fillRect(0, 0, px, px); }
  return cv;
};

// ---------- 墙体 ----------
Textures.register({ id: 'brick', name: '砖墙', group: '墙体', opacity: 1, seed: 11, draw: function (p) {
  const mortar = texRgb('#4b3a33'), brick = texRgb('#a5502f');
  p.fill(mortar);
  for (let row = 0; row < 4; row++) {
    const y0 = row * 4, off = (row % 2) * 4;
    for (let k = 0; k < 2; k++) {
      const x0 = off + k * 8, c = p.vary(brick, 0.14);
      p.rect(x0, y0, 7, 3, c);
      p.rect(x0, y0, 7, 1, texLight(c, 0.16));
      p.rect(x0, y0 + 2, 7, 1, texDark(c, 0.2));
    }
  }
  p.speckle(texDark(brick, 0.3), 0.04);
} });

Textures.register({ id: 'stone', name: '石墙', group: '墙体', opacity: 1, seed: 23, draw: function (p) {
  const mortar = texRgb('#444a52'), stone = texRgb('#8b9199');
  p.fill(mortar);
  [[0, 4, 0, [8, 8]], [5, 4, 2, [5, 11]], [10, 5, 0, [10, 6]]].forEach(function (r) {   // [行首 y, 行高, 起始 x, 各块宽度]
    let x = r[2];
    r[3].forEach(function (w) {
      const c = p.vary(stone, 0.1);
      p.rect(x, r[0], w - 1, r[1], c);
      p.rect(x, r[0], w - 1, 1, texLight(c, 0.14));
      p.rect(x, r[0] + r[1] - 1, w - 1, 1, texDark(c, 0.16));
      x += w;
    });
  });
  p.speckle(texDark(stone, 0.25), 0.05);
} });

Textures.register({ id: 'rock', name: '岩壁', group: '墙体', opacity: 1, seed: 37, draw: function (p) {
  const base = texRgb('#5c5249');
  p.fill(base);
  for (let i = 0; i < 9; i++) p.rect(p.int(0, 15), p.int(0, 15), p.int(3, 6), p.int(2, 5), p.vary(base, 0.22));
  for (let i = 0; i < 3; i++) {   // 裂纹
    let x = p.int(0, 15), y = p.int(0, 15);
    for (let k = 0; k < 7; k++) { p.set(x, y, texDark(base, 0.45)); x += 1; y += p.rnd() < 0.5 ? 1 : 0; }
  }
  p.speckle(texLight(base, 0.2), 0.05);
  p.speckle(texDark(base, 0.3), 0.06);
} });

Textures.register({ id: 'wood', name: '木墙', group: '墙体', opacity: 1, seed: 41, draw: function (p) {
  const wood = texRgb('#8a5a2e'), seam = texRgb('#47301a');
  for (let i = 0; i < 4; i++) {
    const x0 = i * 4, c = p.vary(wood, 0.1);
    p.rect(x0, 0, 3, 16, c);
    p.rect(x0 + 3, 0, 1, 16, seam);
    p.rect(x0, 0, 3, 1, texLight(c, 0.18));
    p.rect(x0, 15, 3, 1, texDark(c, 0.25));
    for (let k = 0; k < 3; k++) p.rect(x0 + p.int(0, 2), p.int(2, 12), 1, p.int(2, 4), texDark(c, 0.18));
  }
} });

Textures.register({ id: 'metal', name: '金属墙', group: '墙体', opacity: 1, seed: 53, draw: function (p) {
  const plate = texRgb('#7c8794'), seam = texRgb('#48505b'), rivet = texRgb('#b4bdc9');
  for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
    const x0 = px * 8, y0 = py * 8, c = p.vary(plate, 0.05);
    p.rect(x0, y0, 8, 8, c);
    p.rect(x0, y0, 7, 1, texLight(c, 0.2));
    p.rect(x0, y0, 1, 7, texLight(c, 0.12));
    p.rect(x0, y0 + 7, 8, 1, seam);
    p.rect(x0 + 7, y0, 1, 8, seam);
    [[1, 1], [5, 1], [1, 5], [5, 5]].forEach(function (q) {
      p.set(x0 + q[0], y0 + q[1], rivet);
      p.set(x0 + q[0] + 1, y0 + q[1] + 1, texDark(c, 0.3));
    });
  }
  p.speckle(texDark(plate, 0.15), 0.03);
} });

Textures.register({ id: 'hedge', name: '树篱', group: '墙体', opacity: 1, seed: 67, draw: function (p) {
  const leaf = texRgb('#3d7b3a');
  p.fill(leaf);
  for (let i = 0; i < 16; i++) p.rect(p.int(0, 15), p.int(0, 15), 2, 2, p.rnd() < 0.5 ? texLight(leaf, 0.22) : texDark(leaf, 0.28));
  p.speckle(texDark(leaf, 0.35), 0.08);
  p.speckle(texLight(leaf, 0.3), 0.06);
} });

// ---------- 地面 ----------
Textures.register({ id: 'flagstone', name: '石板地', group: '地面', opacity: 1, seed: 71, draw: function (p) {
  const joint = texRgb('#6c6c66'), slab = texRgb('#95958e');
  p.fill(joint);
  for (let row = 0; row < 2; row++) for (let k = 0; k < 2; k++) {
    const x0 = row * 5 + k * 8, y0 = row * 8, c = p.vary(slab, 0.07);
    p.rect(x0, y0, 7, 7, c);
    p.rect(x0, y0, 7, 1, texLight(c, 0.08));
    p.rect(x0, y0 + 6, 7, 1, texDark(c, 0.08));
  }
  p.speckle(texDark(slab, 0.12), 0.04);
} });

Textures.register({ id: 'planks', name: '木地板', group: '地面', opacity: 1, seed: 83, draw: function (p) {
  const wood = texRgb('#a67c52'), seam = texRgb('#5e4026');
  for (let row = 0; row < 4; row++) {
    const y0 = row * 4, c = p.vary(wood, 0.08);
    p.rect(0, y0, 16, 3, c);
    p.rect(0, y0 + 3, 16, 1, seam);
    p.rect((row * 5 + 3) % 16, y0, 1, 3, seam);
    for (let k = 0; k < 3; k++) p.rect(p.int(0, 15), y0 + p.int(0, 2), p.int(2, 4), 1, texDark(c, 0.14));
  }
} });

Textures.register({ id: 'dirt', name: '泥地', group: '地面', opacity: 1, seed: 97, draw: function (p) {
  const dirt = texRgb('#7b5d41');
  p.fill(dirt);
  p.speckle(texDark(dirt, 0.22), 0.12);
  p.speckle(texLight(dirt, 0.16), 0.09);
  for (let i = 0; i < 4; i++) { const x = p.int(0, 15), y = p.int(0, 15); p.set(x, y, texLight(dirt, 0.35)); p.set(x, y + 1, texDark(dirt, 0.35)); }
} });

Textures.register({ id: 'grass', name: '草地', group: '地面', opacity: 1, seed: 101, draw: function (p) {
  const grass = texRgb('#4e8f3b');
  p.fill(grass);
  p.speckle(texDark(grass, 0.2), 0.14);
  p.speckle(texLight(grass, 0.18), 0.1);
  for (let i = 0; i < 6; i++) { const x = p.int(0, 15), y = p.int(0, 15); p.set(x, y, texLight(grass, 0.38)); p.set(x - 1, y + 1, texDark(grass, 0.3)); p.set(x + 1, y + 1, texDark(grass, 0.3)); }
} });

Textures.register({ id: 'sand', name: '沙地', group: '地面', opacity: 1, seed: 113, draw: function (p) {
  const sand = texRgb('#d8c27c');
  p.fill(sand);
  p.speckle(texDark(sand, 0.14), 0.08);
  p.speckle(texLight(sand, 0.2), 0.08);
  for (let x = 0; x < 16; x++) {   // 两道起伏的沙纹，周期 8，保证首尾相接
    p.set(x, 4 + ((x >> 2) & 1), texLight(sand, 0.25));
    p.set(x, 11 + (((x + 2) >> 2) & 1), texDark(sand, 0.12));
  }
} });

Textures.register({ id: 'cobble', name: '鹅卵石', group: '地面', opacity: 1, seed: 127, draw: function (p) {
  const gap = texRgb('#57534d'), stone = texRgb('#8d877c');
  p.fill(gap);
  for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++) {
    const x0 = gx * 4 + (gy % 2) * 2, y0 = gy * 4, c = p.vary(stone, 0.16), even = (gx + gy) % 2 === 0;
    p.rect(x0, y0, 3, 3, c);
    p.set(x0 + (even ? 0 : 2), y0, gap); p.set(x0 + (even ? 2 : 0), y0 + 2, gap);   // 各切掉一对对角
    p.set(x0 + 1, y0, texLight(c, 0.2));
    p.set(x0 + 1, y0 + 2, texDark(c, 0.2));
  }
} });

// ---------- 流体 ----------
Textures.register({ id: 'water', name: '水', group: '流体', opacity: 0.7, seed: 131, draw: function (p) {
  const water = texRgb('#3a7fc2');
  p.fill(water);
  p.speckle(texDark(water, 0.18), 0.1);
  for (let row = 0; row < 4; row++) for (let x = 0; x < 16; x++) {
    if (((x + row * 3) % 8) < 4) p.set(x, row * 4 + 1 + ((x >> 2) & 1), texLight(water, 0.3));
  }
} });

Textures.register({ id: 'lava', name: '岩浆', group: '流体', opacity: 1, seed: 149, draw: function (p) {
  const lava = texRgb('#d4510f'), crust = texRgb('#7a2c08'), hot = texRgb('#ffcf40');
  p.fill(lava);
  for (let i = 0; i < 6; i++) p.rect(p.int(0, 15), p.int(0, 15), p.int(2, 5), p.int(2, 4), crust);
  for (let i = 0; i < 3; i++) {
    let x = p.int(0, 15), y = p.int(0, 15);
    for (let k = 0; k < 9; k++) { p.set(x, y, hot); x += 1; y += p.rnd() < 0.6 ? 1 : -1; }
  }
  p.speckle(texRgb('#f07a1a'), 0.1);
} });

Textures.register({ id: 'ice', name: '冰面', group: '流体', opacity: 0.85, seed: 151, draw: function (p) {
  const ice = texRgb('#bfe4f4');
  p.fill(ice);
  for (let i = 0; i < 16; i++) { p.set(i, (i * 3) % 16, texLight(ice, 0.5)); p.set(i, (i * 3 + 8) % 16, texLight(ice, 0.5)); }
  let x = 2, y = 1;
  for (let k = 0; k < 12; k++) { p.set(x, y, texDark(ice, 0.22)); x += 1; y += p.rnd() < 0.5 ? 1 : 0; }
  p.speckle(texLight(ice, 0.6), 0.04);
} });

// ---------- 门窗 ----------
Textures.register({ id: 'door', name: '木门', group: '门窗', opacity: 1, seed: 163, draw: function (p) {
  const floor = texRgb('#5f5b55'), wood = texRgb('#8a5a2e'), edge = texRgb('#3a2412'), iron = texRgb('#3d434d'), knob = texRgb('#e2c044');
  p.fill(floor);
  p.speckle(texDark(floor, 0.15), 0.06);
  p.rect(0, 5, 16, 6, edge);
  p.rect(0, 6, 16, 4, wood);
  for (let x = 3; x < 16; x += 4) p.rect(x, 6, 1, 4, texDark(wood, 0.25));
  p.rect(0, 6, 16, 1, texLight(wood, 0.15));
  p.rect(1, 5, 2, 6, iron);
  p.rect(13, 5, 2, 6, iron);
  p.set(11, 7, knob); p.set(11, 8, knob);
} });

Textures.register({ id: 'gate', name: '铁门', group: '门窗', opacity: 1, seed: 173, draw: function (p) {
  const floor = texRgb('#5f5b55'), iron = texRgb('#3d434d'), hi = texRgb('#6b7480'), rail = texRgb('#2f343b');
  p.fill(floor);
  p.speckle(texDark(floor, 0.15), 0.06);
  for (let x = 1; x < 16; x += 4) { p.rect(x, 0, 2, 16, iron); p.rect(x, 0, 1, 16, hi); }
  p.rect(0, 3, 16, 2, rail);
  p.rect(0, 11, 16, 2, rail);
  p.rect(0, 3, 16, 1, texLight(rail, 0.2));
  p.rect(0, 11, 16, 1, texLight(rail, 0.2));
} });

Textures.register({ id: 'archway', name: '门洞', group: '门窗', opacity: 1, seed: 181, draw: function (p) {
  const floor = texRgb('#77726a'), stone = texRgb('#8b9199'), joint = texRgb('#444a52');
  p.fill(floor);
  p.speckle(texDark(floor, 0.12), 0.06);
  [0, 13].forEach(function (x0) {   // 两侧门柱
    p.rect(x0, 0, 3, 16, stone);
    p.rect(x0, 0, 1, 16, texLight(stone, 0.15));
    p.rect(x0 + 2, 0, 1, 16, texDark(stone, 0.2));
    p.rect(x0, 5, 3, 1, joint);
    p.rect(x0, 10, 3, 1, joint);
  });
} });

// ---------- 立体墙体 ----------
// 立体墙：顶面 + 正面。face 指向同材质的平面纹理，正面直接复用它的图案；顶面另行绘制，比正面暗一档，让立面更跳。
const TOP = {
  brick: function (p) {
    const mortar = texRgb('#33282a'), b = texRgb('#7a3e27');
    p.fill(mortar);
    for (let row = 0; row < 4; row++) {
      const y0 = row * 4, off = (row % 2) * 4;
      for (let k = 0; k < 2; k++) {
        const c = p.vary(b, 0.08);
        p.rect(off + k * 8, y0, 7, 3, c);
        p.rect(off + k * 8, y0, 7, 1, texLight(c, 0.1));
      }
    }
  },
  stone: function (p) {
    const joint = texRgb('#3b4047'), slab = texRgb('#5d636b');
    p.fill(joint);
    [[0, 4, 0, [8, 8]], [5, 4, 2, [5, 11]], [10, 5, 0, [10, 6]]].forEach(function (r) {
      let x = r[2];
      r[3].forEach(function (w) {
        const c = p.vary(slab, 0.08);
        p.rect(x, r[0], w - 1, r[1], c);
        p.rect(x, r[0], w - 1, 1, texLight(c, 0.12));
        x += w;
      });
    });
    p.speckle(texDark(slab, 0.25), 0.05);
  },
  rock: function (p) {
    const base = texRgb('#443c36');
    p.fill(base);
    for (let i = 0; i < 9; i++) p.rect(p.int(0, 15), p.int(0, 15), p.int(3, 6), p.int(2, 5), p.vary(base, 0.2));
    p.speckle(texLight(base, 0.18), 0.05);
    p.speckle(texDark(base, 0.3), 0.06);
  },
  wood: function (p) {
    const wood = texRgb('#5e4022'), seam = texRgb('#3a2513');
    for (let row = 0; row < 4; row++) {
      const y0 = row * 4, c = p.vary(wood, 0.08);
      p.rect(0, y0, 16, 3, c);
      p.rect(0, y0, 16, 1, texLight(c, 0.1));
      p.rect(0, y0 + 3, 16, 1, seam);
      p.rect((row * 5 + 3) % 16, y0, 1, 3, seam);
    }
  },
  metal: function (p) {
    const plate = texRgb('#525b66'), seam = texRgb('#333a42'), rivet = texRgb('#8d97a4');
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
      const x0 = px * 8, y0 = py * 8, c = p.vary(plate, 0.05);
      p.rect(x0, y0, 8, 8, c);
      p.rect(x0, y0, 7, 1, texLight(c, 0.14));
      p.rect(x0, y0 + 7, 8, 1, seam);
      p.rect(x0 + 7, y0, 1, 8, seam);
      [[1, 1], [5, 1], [1, 5], [5, 5]].forEach(function (q) { p.set(x0 + q[0], y0 + q[1], rivet); });
    }
  },
  hedge: function (p) {
    const leaf = texRgb('#2f6330');
    p.fill(leaf);
    for (let i = 0; i < 16; i++) p.rect(p.int(0, 15), p.int(0, 15), 2, 2, p.rnd() < 0.5 ? texLight(leaf, 0.2) : texDark(leaf, 0.28));
    p.speckle(texDark(leaf, 0.35), 0.08);
    p.speckle(texLight(leaf, 0.28), 0.06);
  }
};
function reliefWall(id, name, group, faceId, top, opt) {
  Textures.register(Object.assign({ id: id, name: name, group: group, mode: 'block', opacity: 1, seed: Textures.get(faceId).seed, face: faceId, top: top }, opt || {}));
}
reliefWall('brick_relief', '砖墙', '立体墙体', 'brick', TOP.brick);
reliefWall('stone_relief', '石墙', '立体墙体', 'stone', TOP.stone);
reliefWall('rock_relief', '岩壁', '立体墙体', 'rock', TOP.rock);
reliefWall('wood_relief', '木墙', '立体墙体', 'wood', TOP.wood);
reliefWall('metal_relief', '金属墙', '立体墙体', 'metal', TOP.metal);
reliefWall('hedge_relief', '树篱', '立体墙体', 'hedge', TOP.hedge);

// ---------- 立体门窗与隔断 ----------
// 门和窗嵌在石墙里：顶盖较矮（cap = 4），立面两侧是石墙，中间是门扇 / 栅栏 / 门洞 / 窗。
const DOOR = texPal({ o: '#2b1a0c', w: '#8a5a2e', W: '#b07a45', d: '#5a3a1c', s: '#8b9199', S: '#aeb4bc', j: '#444a52', g: '#e2c044',
  i: '#6b7480', I: '#aab3bf', x: '#15171b', k: '#23262c', f: '#4a4742', B: '#9fd0f0', b: '#4d86b8' });
Textures.register({ id: 'door_relief', name: '木门', group: '立体门窗', mode: 'block', opacity: 1, seed: 163, cap: 4, top: TOP.stone, face: texMap([
  'dddddddddddddddd',
  'sssowWWWWWWwosss',
  'sssowwwwwwwwosss',
  'sssowwdwwdwwosss',
  'jssowwdwwdwwossj',
  'sssowwdwwdwwosss',
  'sssowwdwwdgwosss',
  'sssowwdwwdwwosss',
  'jssowwdwwdwwossj',
  'sssowwdwwdwwosss',
  'sssowwwwwwwwosss',
  'ssssssssssssssss'
], DOOR, 1, 4) });
Textures.register({ id: 'gate_relief', name: '铁门', group: '立体门窗', mode: 'block', opacity: 1, seed: 173, cap: 4, top: TOP.stone, face: texMap([
  'SSSSSSSSSSSSSSSS',
  'sssoxixixixiosss',
  'sssoxixixixiosss',
  'sssoiiiiiiiiosss',
  'sssoxixixixiosss',
  'sssoxixixixiosss',
  'sssoxixixixiosss',
  'sssoiiiiiiiiosss',
  'sssoxixixixiosss',
  'sssoxixixixiosss',
  'sssoxxxxxxxxosss',
  'ssssssssssssssss'
], DOOR, 1, 4) });
Textures.register({ id: 'archway_relief', name: '门洞', group: '立体门窗', mode: 'block', opacity: 1, seed: 181, cap: 4, top: TOP.stone, face: texMap([
  'SSSSSSSSSSSSSSSS',
  'sssoxxxxxxxxosss',
  'sssoxxxxxxxxosss',
  'sssoxxxxxxxxosss',
  'sssoxxxxxxxxosss',
  'sssoxxxxxxxxosss',
  'sssokkkkkkkkosss',
  'sssokkkkkkkkosss',
  'sssokkkkkkkkosss',
  'sssokkkkkkkkosss',
  'sssoffffffffosss',
  'ssssssssssssssss'
], DOOR, 1, 4) });
Textures.register({ id: 'window', name: '窗', group: '隔断', mode: 'block', opacity: 1, seed: 211, cap: 4, top: TOP.stone, face: texMap([
  'SSSSSSSSSSSSSSSS',
  'ssssssssssssssss',
  'sssoooooooooosss',
  'sssoBBbbbbbbosss',
  'sssoBbbbbbbbosss',
  'sssobbobbobbosss',
  'sssoBbbbbbbbosss',
  'sssobbobbobbosss',
  'sssoooooooooosss',
  'sSSSSSSSSSSSSSSs',
  'ssssssssssssssss',
  'ssssssssssssssss'
], DOOR, 1, 4) });
reliefWall('low_wall', '矮墙', '隔断', 'stone', TOP.stone, { cap: 9 });

// ---------- 覆盖物 ----------
// 内部平铺，外露边镶边。trim 的每一侧是从外往里的 [宽度, 颜色] 列表。
const trimAll = function (c) { return { n: c, s: c, w: c, e: c }; };
Textures.register({ id: 'carpet_red', name: '红地毯', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 341,
  trim: trimAll([[1, '#d9b24a'], [1, '#5e1418']]), draw: function (p) {
  const red = texRgb('#9c2a2a'), dark = texRgb('#7e1f22'), light = texRgb('#b23a36'), gold = texRgb('#c9a23f');
  p.fill(red);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const d = Math.abs((x % 8) - 4) + Math.abs((y % 8) - 4);
    if (d === 4) p.set(x, y, dark); else if (d === 0) p.set(x, y, gold);
  }
  p.speckle(light, 0.05);
} });
Textures.register({ id: 'carpet_teal', name: '花毯', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 342,
  trim: trimAll([[1, '#e8dcc0'], [1, '#1f4a4e']]), draw: function (p) {
  const teal = texRgb('#2f6f73'), dark = texRgb('#255a5e'), cream = texRgb('#e8dcc0'), rose = texRgb('#c96a6a');
  p.fill(teal);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const d = Math.abs((x % 8) - 4) + Math.abs((y % 8) - 4);
    if (d === 0) p.set(x, y, rose); else if (d === 1) p.set(x, y, cream); else if (d === 3) p.set(x, y, dark);
  }
  p.speckle(dark, 0.06);
} });
Textures.register({ id: 'tatami', name: '草席', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 343,
  trim: trimAll([[1, '#34402c']]), draw: function (p) {
  const straw = texRgb('#b9b06a'), light = texRgb('#cdc583'), dark = texRgb('#a39a58');
  p.fill(straw);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    if (y % 2 === 0) { if ((x + y * 2) % 4 === 0) p.set(x, y, light); }
    else if ((x + y) % 4 === 1) p.set(x, y, dark);
  }
} });
Textures.register({ id: 'stairs_wood', name: '楼梯', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 344,
  trim: { n: [[1, '#c79458']], s: [[1, '#3a2513']], w: [[1, '#4b2f18']], e: [[1, '#4b2f18']] }, draw: function (p) {
  const wood = texRgb('#8a5a2e'), light = texRgb('#b07a45'), dark = texRgb('#5a3a1c');
  for (let y = 0; y < 16; y++) { const k = y % 4; p.rect(0, y, 16, 1, k === 0 ? light : k === 3 ? dark : wood); }
  p.speckle(texDark(wood, 0.12), 0.06);
  p.speckle(texLight(wood, 0.08), 0.05);
} });
Textures.register({ id: 'stairs_stone', name: '石阶', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 345,
  trim: { n: [[1, '#aeb4bc']], s: [[1, '#33383f']], w: [[1, '#444a52']], e: [[1, '#444a52']] }, draw: function (p) {
  const stone = texRgb('#8b9199');
  for (let y = 0; y < 16; y++) { const k = y % 4; p.rect(0, y, 16, 1, k === 0 ? texLight(stone, 0.2) : k === 3 ? texDark(stone, 0.38) : stone); }
  p.speckle(texDark(stone, 0.14), 0.06);
} });
Textures.register({ id: 'pit', name: '深坑', group: '覆盖物', mode: 'overlay', opacity: 1, seed: 346,
  trim: { n: [[1, '#6b655c'], [2, '#3d3a36']], w: [[1, '#2a2826']], e: [[1, '#2a2826']], s: [[1, '#57524a']] }, draw: function (p) {
  p.fill(texRgb('#0e0f12'));
  p.speckle(texRgb('#17191e'), 0.12);
} });

// ---------- 家具与陈设 ----------
// 透明底精灵：顶面偏亮、正面偏暗、右下角带地面投影。字符 '.' 是透明，'~' 是半透明投影。
const WOOD = texPal({ o: '#2b1a0c', w: '#a5713c', W: '#c79458', d: '#6e4726', '~': TEX_SHADOW });
const CLOTH = texPal({ o: '#2a1014', r: '#a8363c', R: '#cf5a5c', q: '#74222a', '~': TEX_SHADOW });
const STONE = texPal({ o: '#262a30', s: '#8b9199', S: '#aeb4bc', d: '#5d636b', r: '#a8363c', f: '#f07a1a', F: '#ffd24a', c: '#e8e2d0', '~': TEX_SHADOW });

function drawTable(p, w) {   // w 是画板宽度（像素）：桌面从 x = 1 铺到 x = w - 2
  const o = WOOD.o, W = WOOD.W, base = WOOD.w, d = WOOD.d;
  p.rect(1, 1, w - 2, 9, o);                               // 桌面和围边的轮廓
  p.rect(2, 2, w - 4, 6, base);                            // 桌面
  p.rect(2, 2, w - 4, 1, W);                               // 桌面后沿高光
  p.rect(2, 3, 1, 5, W);                                   // 左侧高光
  for (let x = 6; x < w - 3; x += 4) p.rect(x, 3, 1, 5, texDark(base, 0.16));   // 木板缝
  p.rect(2, 8, w - 4, 1, d);                               // 围边正面
  p.rect(1, 10, 3, 4, o); p.rect(2, 10, 1, 3, d);          // 左前腿
  p.rect(w - 4, 10, 3, 4, o); p.rect(w - 3, 10, 1, 3, d);  // 右前腿
  p.rect(1, 14, w - 2, 1, TEX_SHADOW);                     // 地面投影
}
Textures.register({ id: 'table', name: '方桌', group: '家具', mode: 'object', opacity: 1, seed: 301, draw: function (p) { drawTable(p, 16); } });
Textures.register({ id: 'table_long', name: '长桌', group: '家具', mode: 'object', opacity: 1, seed: 302, span: [2, 1], draw: function (p) { drawTable(p, 32); } });
Textures.register({ id: 'table_round', name: '圆桌', group: '家具', mode: 'object', opacity: 1, seed: 303, draw: texMap([
  '................',
  '....oooooooo....',
  '..ooWWWWWWWWoo..',
  '.oWWwwwwwwwwWWo.',
  '.oWwwwwwwwwwwWo.',
  '.oWwwwwwwwwwwWo.',
  '.oWwwwwwwwwwwWo.',
  '.oWwwwwwwwwwwWo.',
  '..oWwwwwwwwwWo..',
  '..oddddddddddo..',
  '...oooooooooo...',
  '...odo....odo...',
  '...odo....odo...',
  '...odo....odo...',
  '...ooo....ooo...',
  '...~~~....~~~...'
], WOOD) });
Textures.register({ id: 'stool', name: '凳子', group: '家具', mode: 'object', opacity: 1, seed: 304, draw: texMap([
  '................',
  '................',
  '................',
  '.....oooooo.....',
  '....oWWWWWWo....',
  '....oWwwwwWo....',
  '....oWwwwwWo....',
  '....oooooooo....',
  '....oddddddo....',
  '....oooooooo....',
  '....odo..odo....',
  '....odo..odo....',
  '....odo..odo....',
  '....ooo..ooo....',
  '....~~~..~~~....',
  '................'
], WOOD) });
Textures.register({ id: 'chair', name: '椅子', group: '家具', mode: 'object', opacity: 1, seed: 305, draw: texMap([
  '................',
  '.....oooooo.....',
  '.....oWWWWo.....',
  '.....oWwwWo.....',
  '.....oWwwWo.....',
  '.....oWwwWo.....',
  '....oooooooo....',
  '....oWWWWWWo....',
  '....oWwwwwWo....',
  '....oWwwwwWo....',
  '....oooooooo....',
  '....oddddddo....',
  '....oooooooo....',
  '....odo..odo....',
  '....ooo..ooo....',
  '....~~~..~~~....'
], WOOD) });
Textures.register({ id: 'sofa', name: '沙发', group: '家具', mode: 'object', opacity: 1, seed: 306, draw: texMap([
  '................',
  '..oooooooooooo..',
  '.oRRRRRRRRRRRRo.',
  '.oRrrrrrrrrrrRo.',
  '.oRrrrrrrrrrrRo.',
  '.oRrrrrrrrrrrRo.',
  '.oooooooooooooo.',
  '.oRRrrrrrrrrRRo.',
  '.oRRrrrrrrrrRRo.',
  '.oRRrrrrrrrrRRo.',
  '.oRRrrrrrrrrRRo.',
  '.oooooooooooooo.',
  '.oqqqqqqqqqqqqo.',
  '.oooooooooooooo.',
  '.~~~~~~~~~~~~~~.',
  '................'
], CLOTH) });
Textures.register({ id: 'bed', name: '床', group: '家具', mode: 'object', opacity: 1, seed: 307, span: [1, 2], draw: function (p) {
  const o = WOOD.o, W = WOOD.W, w = WOOD.w, r = CLOTH.r, R = CLOTH.R, q = CLOTH.q, c = texRgb('#e8e2d0'), C = texRgb('#ffffff');
  p.rect(1, 1, 14, 5, o); p.rect(2, 2, 12, 3, w); p.rect(2, 2, 12, 1, W);                                              // 床头板
  p.rect(1, 6, 14, 5, o); p.rect(2, 6, 12, 4, c); p.rect(2, 6, 12, 1, C); p.rect(2, 9, 12, 1, texDark(c, 0.15));       // 枕头
  p.rect(1, 11, 14, 16, o); p.rect(2, 11, 12, 15, r); p.rect(2, 11, 12, 1, R); p.rect(2, 23, 12, 3, q);                 // 被子
  p.rect(1, 27, 14, 4, o); p.rect(2, 27, 12, 3, w); p.rect(2, 27, 12, 1, W);                                            // 床尾板
  p.rect(1, 31, 14, 1, TEX_SHADOW);
} });
const BOOKS = texPal({ o: '#2b1a0c', w: '#8a5a2e', W: '#b07a45', d: '#5a3a1c', k: '#2a1b0e', b: '#3a6ea5', r: '#a8363c', g: '#3d7b3a', y: '#d9b24a', '~': TEX_SHADOW });
Textures.register({ id: 'bookshelf', name: '书架', group: '家具', mode: 'object', opacity: 1, seed: 308, draw: texMap([
  '................',
  '.oooooooooooooo.',
  '.oWWWWWWWWWWWWo.',
  '.owwwwwwwwwwwwo.',
  '.oooooooooooooo.',
  '.okbbbrrggyybko.',
  '.okbbbrrggyybko.',
  '.okbbbrrggyybko.',
  '.oooooooooooooo.',
  '.okggbyybbbrrko.',
  '.okggbyybbbrrko.',
  '.okggbyybbbrrko.',
  '.oooooooooooooo.',
  '.oddddddddddddo.',
  '.oooooooooooooo.',
  '.~~~~~~~~~~~~~~.'
], BOOKS) });
Textures.register({ id: 'cabinet', name: '柜子', group: '家具', mode: 'object', opacity: 1, seed: 309, draw: texMap([
  '................',
  '.oooooooooooooo.',
  '.oWWWWWWWWWWWWo.',
  '.owwwwwwwwwwwwo.',
  '.oooooooooooooo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwgddgwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.owwwwwwdwwwwwo.',
  '.oddddddddddddo.',
  '.oooooooooooooo.',
  '.~~~~~~~~~~~~~~.'
], WOOD) });
Textures.register({ id: 'crate', name: '木箱', group: '陈设', mode: 'object', opacity: 1, seed: 311, draw: texMap([
  '................',
  '..oooooooooooo..',
  '.oWWWWWWWWWWWWo.',
  '.oWwwwwwwwwwwWo.',
  '.oWwWwwwwwwWwWo.',
  '.oWwwWwwwwWwwWo.',
  '.oWwwwWwwWwwwWo.',
  '.oWwwwwWWwwwwWo.',
  '.oooooooooooooo.',
  '.oWWWWWWWWWWWWo.',
  '.owwwwdwwwdwwwo.',
  '.owwwwdwwwdwwwo.',
  '.owwwwdwwwdwwwo.',
  '.oddddddddddddo.',
  '.oooooooooooooo.',
  '.~~~~~~~~~~~~~~.'
], WOOD) });
const BARREL = texPal({ o: '#2b1a0c', w: '#8a5a2e', W: '#b07a45', d: '#5a3a1c', i: '#6b7480', '~': TEX_SHADOW });
Textures.register({ id: 'barrel', name: '酒桶', group: '陈设', mode: 'object', opacity: 1, seed: 312, draw: texMap([
  '................',
  '.....oooooo.....',
  '...ooWWWWWWoo...',
  '..oWWwwwwwwWWo..',
  '..oWwwwwwwwwWo..',
  '..oooooooooooo..',
  '.oiiiiiiiiiiiio.',
  '.owwwwwwwwwwwwo.',
  '.owWwwwwwwwwwwo.',
  '.owWwwwwwwwwddo.',
  '.owwwwwwwwwwwwo.',
  '.oiiiiiiiiiiiio.',
  '..owwwwwwwwwwo..',
  '..owwwwwwwwddo..',
  '...oooooooooo...',
  '...~~~~~~~~~~...'
], BARREL) });
const CHEST = texPal({ o: '#2b1a0c', w: '#8a5a2e', W: '#b07a45', d: '#5a3a1c', i: '#6b7480', g: '#e2c044', '~': TEX_SHADOW });
Textures.register({ id: 'chest', name: '宝箱', group: '陈设', mode: 'object', opacity: 1, seed: 313, draw: texMap([
  '................',
  '................',
  '..oooooooooooo..',
  '.oWWWWWWWWWWWWo.',
  '.oWwwwwwwwwwwWo.',
  '.oiiiiiiiiiiiio.',
  '.oooooooooooooo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.owwwwwggwwwwwo.',
  '.owwwwwggwwwwwo.',
  '.owwwwwwwwwwwwo.',
  '.oddddddddddddo.',
  '.oooooooooooooo.',
  '.~~~~~~~~~~~~~~.',
  '................'
], CHEST) });
Textures.register({ id: 'altar', name: '祭坛', group: '陈设', mode: 'object', opacity: 1, seed: 314, draw: texMap([
  '.......fF.......',
  '.......ff.......',
  '.......cc.......',
  '..oooooooooooo..',
  '.oSSSSSSSSSSSSo.',
  '.oSssssssssssSo.',
  '.oooooooooooooo.',
  '..osrrrrrrrroso.',
  '..osrrrrrrrroso.',
  '..osrrrrrrrroso.',
  '..osrrrrrrrroso.',
  '..osssssssssso..',
  '..osssssssssso..',
  '..oddddddddddo..',
  '..oooooooooooo..',
  '..~~~~~~~~~~~~..'
], STONE) });
Textures.register({ id: 'pillar', name: '石柱', group: '陈设', mode: 'object', opacity: 1, seed: 315, draw: texMap([
  '................',
  '....oooooooo....',
  '..ooSSSSSSSSoo..',
  '.oSSssssssssSSo.',
  '.oSssssssssssSo.',
  '..oooooooooooo..',
  '...oSSsssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '..ooSSsssssdoo..',
  '..oooooooooooo..',
  '..~~~~~~~~~~~~..'
], STONE) });
Textures.register({ id: 'statue', name: '雕像', group: '陈设', mode: 'object', opacity: 1, seed: 316, draw: texMap([
  '................',
  '......oooo......',
  '.....oSSsso.....',
  '.....oSssdo.....',
  '......oooo......',
  '....ooSSssoo....',
  '...oSSsssssdo...',
  '...oSssssssdo...',
  '...oSssssssdo...',
  '....oSssssdo....',
  '....oSssssdo....',
  '....oSsssdo.....',
  '..oooooooooooo..',
  '..oSssssssssdo..',
  '..oddddddddddo..',
  '..oooooooooooo..'
], STONE) });
const FIRE = texPal({ o: '#1f2329', i: '#5a626e', I: '#9aa3b0', j: '#3a4049', s: '#8b9199', S: '#aeb4bc', d: '#5d636b', f: '#f07a1a', F: '#ffd24a', '~': TEX_SHADOW });
Textures.register({ id: 'brazier', name: '火盆', group: '陈设', mode: 'object', opacity: 1, seed: 317, draw: texMap([
  '.......F........',
  '......FfF.......',
  '.....fFFff......',
  '.....ffFff......',
  '....ofFfFfo.....',
  '...oiiiiiiiio...',
  '...oIIiiiiijo...',
  '....oiiiiiijo...',
  '.....oooooo.....',
  '......oSSo......',
  '......oSso......',
  '......oSso......',
  '.....ooSsoo.....',
  '....oSSsssdo....',
  '....oooooooo....',
  '....~~~~~~~~....'
], FIRE) });
const PLANT = texPal({ o: '#2b1a0c', l: '#3d7b3a', L: '#62a85a', m: '#28572a', R: '#c0673f', r: '#9a4a2c', '~': TEX_SHADOW });
Textures.register({ id: 'plant', name: '盆栽', group: '陈设', mode: 'object', opacity: 1, seed: 318, draw: texMap([
  '................',
  '......ll........',
  '....lLLll.l.....',
  '...lLLLllLlLLl..',
  '...llLllllLLLl..',
  '....llllmllll...',
  '.....lmmlll.....',
  '......mmmm......',
  '....oooooooo....',
  '....oRRRRRRo....',
  '....oRrrrrro....',
  '....oRrrrrro....',
  '.....oRrrro.....',
  '.....oRrrdo.....',
  '.....oooooo.....',
  '.....~~~~~~.....'
], PLANT) });
const WELL = texPal({ o: '#262a30', s: '#8b9199', S: '#aeb4bc', d: '#5d636b', x: '#14181f', a: '#2f5d8a', '~': TEX_SHADOW });
Textures.register({ id: 'well', name: '水井', group: '陈设', mode: 'object', opacity: 1, seed: 319, draw: texMap([
  '................',
  '................',
  '...oooooooooo...',
  '..oSSSSSSSSSSo..',
  '.oSSxxxxxxSSSSo.',
  '.oSxxxxxxaaxxSo.',
  '.oSxxxxxxxxxxSo.',
  '.oSxxxxxxxxxxSo.',
  '..oooooooooooo..',
  '..ossossossoso..',
  '..ossossossoso..',
  '..ssossossosss..',
  '..ossossossoso..',
  '..oddddddddddo..',
  '..oooooooooooo..',
  '..~~~~~~~~~~~~..'
], WELL) });
Textures.register({ id: 'fence_wood', name: '木栅栏', group: '隔断', mode: 'object', opacity: 1, seed: 331, draw: texMap([
  '................',
  '................',
  '................',
  '......oooo......',
  '......oWWo......',
  '......oWwo......',
  'ooooooowwooooooo',
  'WWWWWWwwwwWWWWWW',
  'wwwwwwwwoowwwwww',
  'ooooooowwooooooo',
  'WWWWWWwwwwWWWWWW',
  'wwwwwwwwoowwwwww',
  '......oWwo......',
  '......oWdo......',
  '......oooo......',
  '....~~~~~~~~....'
], WOOD) });
const IRON = texPal({ o: '#1f2329', i: '#5a626e', I: '#9aa3b0', j: '#3a4049', '~': TEX_SHADOW });
Textures.register({ id: 'railing_iron', name: '铁栏杆', group: '隔断', mode: 'object', opacity: 1, seed: 332, draw: texMap([
  '................',
  '................',
  '................',
  '................',
  'oooooooooooooooo',
  'IIIIIIIIIIIIIIII',
  'jjjjjjjjjjjjjjjj',
  '.I...I...I...I..',
  '.I...I...I...I..',
  '.I...I...I...I..',
  '.I...I...I...I..',
  '.I...I...I...I..',
  'oooooooooooooooo',
  'iiiiiiiiiiiiiiii',
  'jjjjjjjjjjjjjjjj',
  '~~~~~~~~~~~~~~~~'
], IRON) });
