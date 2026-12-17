// 内置纹理库：像素风格的 16×16 贴图，全部用代码绘制，不依赖外部图片，所以仍是单文件离线可用。
// 每种纹理占一格、可以无缝平铺；地形对象按格平铺这些贴图，缩放时用最近邻采样保持像素感。
// 登记入口 Textures.register({ id, name, group, opacity, seed, draw(p) })：
//   p 是 16×16 的画板，提供 fill / rect / set / speckle / vary 和 rnd（固定种子的随机数）。
// 新增纹理只需要登记一项，地形库、右侧面板和渲染都会自动识别。
const Textures = App.Textures = { SIZE: 16, defs: [], tiles: new Map(), patterns: new Map() };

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
function texPainter(seed) {
  const N = Textures.SIZE, data = new Uint8ClampedArray(N * N * 4), rnd = texRng(seed);
  const p = {
    N: N, rnd: rnd,
    set: function (x, y, c) {
      x = ((x % N) + N) % N; y = ((y % N) + N) % N;
      const i = (y * N + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    },
    rect: function (x, y, w, h, c) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) p.set(xx, yy, c); },
    fill: function (c) { p.rect(0, 0, N, N, c); },
    speckle: function (c, density) { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (rnd() < density) p.set(x, y, c); },
    vary: function (c, amount) { const k = (rnd() * 2 - 1) * amount; return k < 0 ? texDark(c, -k) : texLight(c, k); },
    int: function (lo, hi) { return lo + Math.floor(rnd() * (hi - lo + 1)); }
  };
  return { data: data, p: p };
}

Textures.register = function (def) { Textures.defs.push(def); return def; };
Textures.get = function (id) { return id ? Textures.defs.find(function (d) { return d.id === id; }) || null : null; };
Textures.has = function (id) { return !!Textures.get(id); };
Textures.groups = function () {
  const out = [];
  Textures.defs.forEach(function (d) {
    let g = out.find(function (x) { return x.group === d.group; });
    if (!g) { g = { group: d.group, items: [] }; out.push(g); }
    g.items.push(d);
  });
  return out;
};

// 取贴图（带缓存）；tint 是乘在贴图上的色调，白色表示不染色
Textures.tile = function (id, tint) {
  const key = id + '|' + (tint || '#ffffff');
  let cv = Textures.tiles.get(key);
  if (cv) return cv;
  const def = Textures.get(id);
  if (!def) return null;
  const pt = texPainter(def.seed);
  def.draw(pt.p);
  cv = document.createElement('canvas');
  cv.width = cv.height = Textures.SIZE;
  const c = cv.getContext('2d'), img = c.createImageData(Textures.SIZE, Textures.SIZE);
  img.data.set(pt.data);
  c.putImageData(img, 0, 0);
  if (tint && tint.toLowerCase() !== '#ffffff') {
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = tint;
    c.fillRect(0, 0, Textures.SIZE, Textures.SIZE);
    c.globalCompositeOperation = 'source-over';
  }
  Textures.tiles.set(key, cv);
  return cv;
};

// 平铺图案：贴图按一格的大小缩放，绕对象左上角顺时针旋转 rot 个直角，与占格单元的旋转一致。
// cols / rows 是旋转之后的外接框；返回 null 时调用方退回纯色填充。
Textures.pattern = function (ctx, id, tint, cell, rot, ox, oy, cols, rows) {
  const tile = Textures.tile(id, tint);
  if (!tile || typeof DOMMatrix === 'undefined') return null;
  const key = id + '|' + (tint || '#ffffff');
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

// 界面用的色板：把贴图放大到 px 像素；id 为空时返回纯色块
Textures.swatch = function (id, px, fill) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  if (id) { const t = Textures.tile(id); if (t) c.drawImage(t, 0, 0, px, px); }
  else { c.fillStyle = fill || '#8b9199'; c.fillRect(0, 0, px, px); }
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
