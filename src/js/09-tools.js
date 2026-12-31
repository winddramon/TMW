// 工具系统：每个工具都有明确的进入、退出和事件处理边界。
// 新增工具只需调用 Tools.register({...})，不需要改动画布事件分发和渲染层。
const Tools = App.Tools = { defs: {}, currentId: 'select', state: {} };

// 顶栏工具子菜单：入口按钮显示菜单名；组内工具（带 menu 字段）不各自占一个顶栏按钮，只在下拉子菜单里选择。
Tools.menus = {
  indicate: { label: '指示', tools: ['measure', 'ping'] }
};

Tools.register = function (def) {
  Tools.defs[def.id] = def;
  if (def.menu) return;   // 收进子菜单的工具由子菜单渲染入口
  // 内置工具的按钮写在页面里；扩展工具在登记时自动补一个工具栏按钮
  const box = document.getElementById('tool-buttons');
  if (box && def.label && !box.querySelector('.tool-btn[data-tool="' + def.id + '"]')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tool-btn';
    b.setAttribute('data-tool', def.id);
    b.textContent = def.label;
    box.appendChild(b);
  }
};
Tools.current = function () { return Tools.defs[Tools.currentId]; };
// 命中范围：始终是 N×N 个完整格子的正方形并居中。
// N 为奇数时中心是鼠标所在格的中心；N 为偶数时中心是离鼠标最近的网格交点（落点恰在正中间时取右下交点）。
Tools.hitSquare = function (scene, n, mx, my) {
  const g = scene.grid, cells = U.clamp(Math.round(Number(n) || 1), 1, 5), side = cells * g.size;
  let col0, row0;
  if (cells % 2 === 1) {
    const half = (cells - 1) / 2;
    col0 = Math.floor((mx - g.offsetX) / g.size) - half;
    row0 = Math.floor((my - g.offsetY) / g.size) - half;
  } else {
    const half = cells / 2;
    col0 = Math.round((mx - g.offsetX) / g.size) - half;
    row0 = Math.round((my - g.offsetY) / g.size) - half;
  }
  return { cells: cells, col0: col0, row0: row0, x: g.offsetX + col0 * g.size, y: g.offsetY + row0 * g.size, w: side, h: side };
};
// 参与范围判定的棋子：当前场景中未隐藏、未明确死亡，且占格（外接正方形）与范围有正面积交集。
// 锁定、濒死、其他状态和迷雾均不影响参与；回避值是否有效由判定动作另行检查。
Tools.areaTargets = function (scene, square) {
  if (!scene || !square || !(square.w > 0) || !(square.h > 0)) return [];
  const eps = 1e-6;
  return scene.tokens.filter(function (t) {
    if (!t.base.visible || App.isDead(t)) return false;
    const r = App.tokenRadius(scene, t);
    const left = t.base.x - r, right = t.base.x + r, top = t.base.y - r, bottom = t.base.y + r;
    return right > square.x + eps && left < square.x + square.w - eps && bottom > square.y + eps && top < square.y + square.h - eps;
  });
};
Tools.hitTargets = function (scene, square) { return Tools.areaTargets(scene, square); };
// 按住 Ctrl（macOS 为 ⌘）左键拖动时，选择工具跳过对象命中，直接从任意位置框选。
function selectToolForceMarquee(ev) {
  if (!ev) return false;
  const platform = navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform) ? !!ev.metaKey : !!ev.ctrlKey;
}
// 一次普通点击的对象选择规则；返回是否移除已选对象，以及多选中单击是否需要收窄选区。
function selectToolClickHit(hit, shift) {
  const base = App.state.selected.slice();
  if (shift) {
    if (App.isSelected(hit.type, hit.id)) {
      App.setSelection(base.filter(function (it) { return !(it.type === hit.type && it.id === hit.id); }), { source: 'canvas' });
      return { removed: true, collapseOnClick: false };
    }
    App.setSelection(base.concat([hit]), { source: 'canvas' });
    return { removed: false, collapseOnClick: false };
  }
  if (App.isSelected(hit.type, hit.id)) return { removed: false, collapseOnClick: base.length > 1 };
  App.select(hit.type, hit.id, { source: 'canvas' });
  return { removed: false, collapseOnClick: false };
}
// 按在旋转把手 / 端点手柄上但没有拖动：按普通点击处理（与必定框选一致），
// 这样低缩放下把手压在相邻对象上时，也不会挡住下面的对象。
function selectToolHandleClick(p, ev) {
  const hit = p ? App.hitTest(p.mx, p.my) : null, shift = !!(ev && ev.shiftKey);
  if (!hit) { if (!shift) App.select(null, null, { source: 'canvas' }); return; }
  const click = selectToolClickHit(hit, shift);
  if (click.collapseOnClick) App.select(hit.type, hit.id, { source: 'canvas' });
}
Tools.set = function (id) {
  if (!Tools.defs[id] || id === Tools.currentId) return;
  const prev = Tools.defs[Tools.currentId];
  if (prev && prev.exit) prev.exit();
  Tools.currentId = id;
  Tools.state = {};
  const cur = Tools.defs[id];
  if (cur.enter) cur.enter();
  if (Render.canvas) Render.canvas.style.cursor = cur.cursor || 'default';
  UI.renderToolbar();
  UI.updateStatus();
  Render.requestDraw();
};

Tools.register({
  id: 'select', label: '选择', cursor: 'default',
  hint: '点击选中棋子或形状；空白处拖动框选，按住 Ctrl（macOS 为 ⌘）可从任意位置拖动必定框选，加 Shift 追加；中键拖动平移。右侧勾选框选类型。单选形状时拖上方的圆点可自由旋转，单选线条时拖端点可改方向。',
  down: function (p, ev) {
    const forceMarquee = selectToolForceMarquee(ev), shift = !!(ev && ev.shiftKey);
    const scene = App.scene();
    // 单选形状的旋转把手、单选线条的端点手柄先于对象命中判断；按住 Ctrl（必定框选）时不抢。
    // 锁定只阻止把手拖动：锁定时不显示把手，这里也不会进入拖动。
    if (!forceMarquee && scene && App.state.selected.length === 1 && App.state.selected[0].type === 'shape') {
      const sel = App.findShape(App.state.selected[0].id), px = 1 / Render.cam.scale;
      if (sel && !sel.locked && sel.kind === 'area') {
        const f = Shapes.frame(App.project(), scene, sel);
        if (f) {
          const hd = Render.rotateHandleAt(f);
          if (Math.hypot(p.mx - hd.x, p.my - hd.y) <= Render.HANDLE_HIT_R * px) {
            Tools.state = { rotate: { id: sel.id, before: U.clone(sel), cx: f.cx, cy: f.cy,
              a0: Math.atan2(p.my - f.cy, p.mx - f.cx), total0: Shapes.totalAngle(sel), sx: p.sx, sy: p.sy, moved: false } };
            return;
          }
        }
      } else if (sel && !sel.locked && sel.kind === 'line') {
        const ex = sel.x + (sel.dx || 0), ey = sel.y + (sel.dy || 0);
        const which = Math.hypot(p.mx - sel.x, p.my - sel.y) <= Render.LINE_HANDLE_HIT_R * px ? 'start'
          : Math.hypot(p.mx - ex, p.my - ey) <= Render.LINE_HANDLE_HIT_R * px ? 'end' : null;
        if (which) {
          Tools.state = { endpoint: { id: sel.id, which: which, before: U.clone(sel), ex: ex, ey: ey, sx: p.sx, sy: p.sy, moved: false } };
          return;
        }
      }
    }
    const hit = App.hitTest(p.mx, p.my);
    if (hit && !forceMarquee) {
      const click = selectToolClickHit(hit, shift);
      if (click.removed) {
        Tools.state = {};
        return;
      }
      const items = App.selectedItems().map(function (it) {
        return { type: it.type, id: it.id, before: U.clone(it.item) };
      });
      // 整组移动的拒绝规则：先检查锁定，再检查“选区里有任意旋转的形状”（只看选区，不看抓住的是谁）。
      // 单独选中一个任意旋转的形状仍可自由拖动。
      const hasLocked = items.some(function (it) { return App.itemLocked(it.type, it.before); });
      const hasFree = items.length > 1 && items.some(function (it) { return it.type === 'shape' && Shapes.isFreeAngle(it.before); });
      const blocked = hasLocked ? '所选对象中有锁定的对象，整组不能移动' : hasFree ? '选择组中包含有无法吸附的对象，整组不能移动' : null;
      Tools.state = { drag: { items: items, anchorType: hit.type, anchorId: hit.id, mx: p.mx, my: p.my, sx: p.sx, sy: p.sy,
        moved: false, blocked: blocked, notified: false, collapseOnClick: click.collapseOnClick } };
    } else {
      const prior = App.state.selected.slice();
      if (!forceMarquee && !shift) App.select(null, null, { source: 'canvas' });
      if (forceMarquee && !hit && !shift) App.select(null, null, { source: 'canvas' });
      Tools.state = { marquee: { sx: p.sx, sy: p.sy, mx: p.mx, my: p.my, curMx: p.mx, curMy: p.my, moved: false,
        base: shift ? prior : [], prior: prior, clickHit: forceMarquee ? hit : null, initialShift: shift } };
    }
  },
  move: function (p, ev) {
    const st = Tools.state, scene = App.scene();
    if (st.rotate) {
      // 旋转把手：自由旋转，1° 精度；按住 Shift 以 15° 为步进；离整直角不足 3° 时自动停在整直角上
      const r = st.rotate, s = App.findShape(r.id);
      if (!s) return;
      if (!r.moved && Math.hypot(p.sx - r.sx, p.sy - r.sy) < 3) return;
      r.moved = true;
      let T = Math.round(r.total0 + (Math.atan2(p.my - r.cy, p.mx - r.cx) - r.a0) * 180 / Math.PI);
      if (ev && ev.shiftKey) T = Math.round(T / 15) * 15;
      const near = Math.round(T / 90) * 90;
      if (Math.abs(T - near) < 3) T = near;
      const patch = Shapes.anglePatch(App.project(), scene, r.before, T);
      if (patch) { s.rotation = patch.rotation; s.angle = patch.angle; s.x = patch.x; s.y = patch.y; }
      Render.requestDraw();
    } else if (st.endpoint) {
      // 线条端点手柄：按线条的吸附设置对齐；拖起点时终点留在原地
      const e = st.endpoint, s = App.findShape(e.id);
      if (!s) return;
      if (!e.moved && Math.hypot(p.sx - e.sx, p.sy - e.sy) < 3) return;
      e.moved = true;
      const q = Grid.snapPoint(scene.grid, p.mx, p.my, s.snap);
      if (e.which === 'start') { s.x = q.x; s.y = q.y; s.dx = e.ex - q.x; s.dy = e.ey - q.y; }
      else { s.dx = q.x - s.x; s.dy = q.y - s.y; }
      Render.requestDraw();
    } else if (st.drag) {
      const d = st.drag;
      if (!d.moved && Math.hypot(p.sx - d.sx, p.sy - d.sy) < 3) return;
      d.moved = true;
      if (d.blocked) {
        if (!d.notified) { d.notified = true; UI.toast(d.blocked, 'warn'); }
        return;
      }
      // 以鼠标抓住的对象为整组基准，只吸附一次，其余对象应用同一个位移，保持组内相对布局。
      const anchor = d.items.find(function (it) { return it.type === d.anchorType && it.id === d.anchorId; });
      if (!anchor) return;
      const dx = p.mx - d.mx, dy = p.my - d.my;
      let nx = (anchor.type === 'token' ? anchor.before.base.x : anchor.before.x) + dx;
      let ny = (anchor.type === 'token' ? anchor.before.base.y : anchor.before.y) + dy;
      const snap = anchor.type === 'token' ? anchor.before.base.snap : anchor.before.snap;
      if (snap !== 'off') {
        const q = anchor.type === 'token'
          ? Grid.snapPoint(scene.grid, nx, ny, snap, anchor.before.base.sizeCells * scene.grid.size / 2)
          : Grid.snapPoint(scene.grid, nx, ny, snap);
        nx = q.x; ny = q.y;
      }
      const gx = nx - (anchor.type === 'token' ? anchor.before.base.x : anchor.before.x);
      const gy = ny - (anchor.type === 'token' ? anchor.before.base.y : anchor.before.y);
      d.items.forEach(function (saved) {
        const item = saved.type === 'token' ? App.findToken(saved.id) : App.findShape(saved.id);
        if (!item) return;
        if (saved.type === 'token') {
          item.base.x = saved.before.base.x + gx; item.base.y = saved.before.base.y + gy;
        } else {
          item.x = saved.before.x + gx; item.y = saved.before.y + gy;
        }
      });
      Render.requestDraw();
    } else if (st.marquee) {
      const mq = st.marquee;
      if (!mq.moved && Math.hypot(p.sx - mq.sx, p.sy - mq.sy) < 3) return;
      mq.moved = true;
      mq.curMx = p.mx; mq.curMy = p.my;
      Render.requestDraw();
    } else {
      const hit = App.hitTest(p.mx, p.my);
      const hitItem = hit && (hit.type === 'token' ? App.findToken(hit.id) : App.findShape(hit.id));
      Render.canvas.style.cursor = selectToolForceMarquee(ev) ? 'crosshair' : (hit ? (hitItem && App.itemLocked(hit.type, hitItem) ? 'not-allowed' : 'move') : 'default');
    }
  },
  up: function (p, ev) {
    const st = Tools.state;
    Tools.state = {};
    // 一次拖动只记为一次历史操作
    if (st.rotate) { if (st.rotate.moved) Actions.commitShapeRotate(st.rotate.id, st.rotate.before); else selectToolHandleClick(p, ev); }
    else if (st.endpoint) { if (st.endpoint.moved) Actions.commitLineEdit(st.endpoint.id, st.endpoint.before, '移动线条端点'); else selectToolHandleClick(p, ev); }
    else if (st.drag && st.drag.moved && !st.drag.blocked) App.commitSelectionMove(st.drag);
    else if (st.drag && !st.drag.moved && st.drag.collapseOnClick) App.select(st.drag.anchorType, st.drag.anchorId, { source: 'canvas' });
    else if (st.marquee && st.marquee.moved) {
      const m = st.marquee;
      const hits = App.marqueeHits({ minX: Math.min(m.mx, m.curMx), maxX: Math.max(m.mx, m.curMx), minY: Math.min(m.my, m.curMy), maxY: Math.max(m.my, m.curMy) });
      App.setSelection((m.base || []).concat(hits), { source: 'canvas' });
    } else if (st.marquee && st.marquee.clickHit) {
      const m = st.marquee, clicked = selectToolClickHit(m.clickHit, !!m.initialShift);
      if (clicked.collapseOnClick) App.select(m.clickHit.type, m.clickHit.id, { source: 'canvas' });
    }
  },
  cancel: function () {
    const st = Tools.state;
    Tools.state = {};
    if (st.rotate || st.endpoint) {
      // Esc：角度与吸附一起还原 / 端点回到原位
      const saved = st.rotate || st.endpoint, s = App.findShape(saved.id);
      if (s) Object.assign(s, U.clone(saved.before));
      Render.requestDraw();
    } else if (st.drag && st.drag.moved && !st.drag.blocked) {
      st.drag.items.forEach(function (saved) {
        const item = saved.type === 'token' ? App.findToken(saved.id) : App.findShape(saved.id);
        if (!item) return;
        if (saved.type === 'token') { item.base.x = saved.before.base.x; item.base.y = saved.before.base.y; }
        else { item.x = saved.before.x; item.y = saved.before.y; }
      });
      Render.requestDraw();
    } else if (st.marquee) {
      App.setSelection(st.marquee.prior || [], { right: true });
    }
  },
  overlay: function () {
    const mq = Tools.state.marquee;
    if (!mq || !mq.moved) return;
    const ctx = Render.ctx, px = 1 / Render.cam.scale;
    const x = Math.min(mq.mx, mq.curMx), y = Math.min(mq.my, mq.curMy);
    const w = Math.abs(mq.curMx - mq.mx), h = Math.abs(mq.curMy - mq.my);
    ctx.save();
    ctx.fillStyle = 'rgba(255,209,102,0.12)';
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
});

Tools.register({
  id: 'pan', label: '移动', cursor: 'grab',
  hint: '按住拖动平移地图；滚轮缩放。',
  down: function (p) { Tools.state = { pan: { sx: p.sx, sy: p.sy, tx: Render.cam.tx, ty: Render.cam.ty } }; Render.canvas.style.cursor = 'grabbing'; },
  move: function (p) {
    const st = Tools.state;
    if (!st.pan) return;
    Render.cam.tx = st.pan.tx + (p.sx - st.pan.sx);
    Render.cam.ty = st.pan.ty + (p.sy - st.pan.sy);
    Render.requestDraw();
  },
  up: function () { Tools.state = {}; Render.canvas.style.cursor = 'grab'; },
  cancel: function () { Tools.state = {}; }
});

Tools.register({
  id: 'shape', label: '形状', cursor: 'crosshair',
  hint: '点击地图放置形状；可连续放置。再次点击工具按钮或右侧“退出”返回选择工具。',
  enter: function () { Tools.state = { ghost: null }; },
  move: function (p) { Tools.state.ghost = App.shapeGhostAt(p.mx, p.my); Render.requestDraw(); },
  down: function (p) {
    const g = App.shapeGhostAt(p.mx, p.my);
    if (!g) { UI.toast('请先在左侧形状库中选择一个形状模板', 'warn'); return; }
    Actions.addShape(g.templateId, g.params, g.x, g.y, g.rotation);
    Tools.state.ghost = App.shapeGhostAt(p.mx, p.my);
  },
  leave: function () { Tools.state.ghost = null; Render.requestDraw(); },
  overlay: function (scene) {
    const g = Tools.state.ghost;
    if (g) Render.drawGhost(scene, g);
  }
});

// 地形：按住拖动，从起始格到松开的那一格拉出一块矩形（沿一行拖就是 1×N 的墙）
Tools.register({
  id: 'terrain', label: '地形', cursor: 'crosshair',
  hint: '按住拖动拉出一块矩形地形（沿一行拖就是 1×N 的墙）；可连续绘制。',
  enter: function () { Tools.state = { start: null, cur: null }; },
  down: function (p) {
    const c = Grid.cellAt(App.scene().grid, p.mx, p.my);
    Tools.state = { start: c, cur: c };
  },
  move: function (p) {
    const st = Tools.state;
    if (!st.start) return;
    st.cur = Grid.cellAt(App.scene().grid, p.mx, p.my);
    Render.requestDraw();
  },
  up: function (p) {
    const st = Tools.state, scene = App.scene();
    if (!st.start || !scene) return;
    const g = scene.grid, cur = Grid.cellAt(g, p.mx, p.my), pt = App.pendingTerrain();
    const cx0 = Math.min(st.start.cx, cur.cx), cy0 = Math.min(st.start.cy, cur.cy);
    Tools.state = { start: null, cur: null };
    Actions.addTerrain({
      texture: pt.texture, tint: pt.tint, fillOpacity: pt.def ? pt.def.opacity : 1,
      border: !pt.def || pt.def.border !== false,   // 物件和覆盖默认不描边框
      cols: Math.abs(cur.cx - st.start.cx) + 1, rows: Math.abs(cur.cy - st.start.cy) + 1,
      x: g.offsetX + cx0 * g.size, y: g.offsetY + cy0 * g.size
    });
  },
  cancel: function () { Tools.state = { start: null, cur: null }; Render.requestDraw(); },
  leave: function () { Tools.state.start = null; Render.requestDraw(); },
  overlay: function (scene) {
    const st = Tools.state;
    if (!st.start || !st.cur) return;
    const g = scene.grid, cx0 = Math.min(st.start.cx, st.cur.cx), cy0 = Math.min(st.start.cy, st.cur.cy);
    Render.drawTerrainGhost(scene, {
      cols: Math.abs(st.cur.cx - st.start.cx) + 1, rows: Math.abs(st.cur.cy - st.start.cy) + 1,
      x: g.offsetX + cx0 * g.size, y: g.offsetY + cy0 * g.size
    }, App.pendingTerrain());
  }
});

// 线条：按住拖动画一条直线段（起点 = 按下处，终点 = 松开处）；松手创建并选中，工具保持激活可连续画。
// 起点和终点按当前吸附设置（App.state.ui.lineSnap，默认“网格交点”）对齐；没有拖动（不足 3 屏幕像素）不创建。
Tools.register({
  id: 'line', label: '线条', cursor: 'crosshair',
  hint: '按住拖动画一条直线；松手创建并选中，可连续画。起点和终点按当前吸附设置对齐；没有拖动不会创建。',
  enter: function () { Tools.state = { line: null }; },
  down: function (p) {
    const scene = App.scene();
    if (!scene) return;
    const q = Grid.snapPoint(scene.grid, p.mx, p.my, App.state.ui.lineSnap);
    Tools.state.line = { sx: p.sx, sy: p.sy, x: q.x, y: q.y, dx: 0, dy: 0, moved: false };
  },
  move: function (p) {
    const l = Tools.state.line, scene = App.scene();
    if (!l || !scene) return;
    if (!l.moved && Math.hypot(p.sx - l.sx, p.sy - l.sy) < 3) return;
    l.moved = true;
    const q = Grid.snapPoint(scene.grid, p.mx, p.my, App.state.ui.lineSnap);
    l.dx = q.x - l.x; l.dy = q.y - l.y;
    Render.requestDraw();
  },
  up: function () {
    const l = Tools.state.line, ui = App.state.ui;
    Tools.state = { line: null };
    if (!l) return;
    if (!l.moved) { UI.toast('按住拖动才能画出线条（这次没有拖动）', 'warn'); return; }
    const preset = Schema.LINE_PRESETS[ui.linePreset] || Schema.LINE_PRESETS.none;
    Actions.addLine({ x: l.x, y: l.y, dx: l.dx, dy: l.dy, snap: ui.lineSnap, arrowStart: preset.arrowStart, arrowEnd: preset.arrowEnd });
  },
  cancel: function () { Tools.state = { line: null }; Render.requestDraw(); },
  overlay: function () {
    const l = Tools.state.line;
    if (!l || !l.moved) return;
    Render.drawLineGhost(App.scene(), l, Schema.LINE_PRESETS[App.state.ui.linePreset]);
  }
});

Tools.register({
  id: 'fog', label: '迷雾', cursor: 'crosshair',
  hint: '按住拖动，用笔刷揭示或遮盖区域；一次连续绘制记为一次可撤销操作。',
  enter: function () { Tools.state = { cursor: null, stroke: null }; Actions.ensureFog(); },
  down: function (p) {
    Tools.state.stroke = Actions.fogStrokeStart();
    Actions.fogStrokePaint(Tools.state.stroke, p.mx, p.my);
    Tools.state.cursor = { mx: p.mx, my: p.my };
  },
  move: function (p) {
    const st = Tools.state;
    st.cursor = { mx: p.mx, my: p.my };
    if (st.stroke) Actions.fogStrokePaint(st.stroke, p.mx, p.my);
    Render.requestDraw();
  },
  up: function () {
    const st = Tools.state;
    Actions.fogStrokeEnd(st.stroke);
    st.stroke = null;
  },
  cancel: function () {
    const st = Tools.state;
    Actions.fogStrokeCancel(st.stroke);
    st.stroke = null;
  },
  leave: function () { Tools.state.cursor = null; Render.requestDraw(); },
  overlay: function (scene) {
    const st = Tools.state;
    if (!st.cursor) return;
    const f = scene.fog, cs = f.cellSize, px = 1 / Render.cam.scale, ctx = Render.ctx;
    const rad = Math.round((App.state.ui.fogBrush - 1) / 2);
    const cx = (Math.floor(st.cursor.mx / cs) + 0.5) * cs, cy = (Math.floor(st.cursor.my / cs) + 0.5) * cs;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, (rad + 0.5) * cs, 0, Math.PI * 2);
    ctx.lineWidth = 3.5 * px; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.stroke();
    ctx.lineWidth = 1.5 * px; ctx.strokeStyle = App.state.ui.fogMode === 'cover' ? '#ff6b6b' : '#ffffff'; ctx.stroke();
    ctx.restore();
  }
});

// 测距标签：直线距离保留小数和单位换算；另两种距离按起止格子坐标计算整数格数。
Tools.measureText = function (m, g) {
  const r = Grid.measure(g, m.x0, m.y0, m.x1, m.y1);
  let text = '直线 ' + r.cells.toFixed(1) + ' 格';
  if (g.distance > 0) text += ' · ' + r.units.toFixed(1) + (g.unit ? ' ' + g.unit : '');
  text += ' · 直角 ' + r.manhattan + ' 格 · 棋盘 ' + r.chebyshev + ' 格';
  return text;
};

Tools.register({
  id: 'measure', label: '测量', cursor: 'crosshair', layer: 'aux', menu: 'indicate',
  hint: '按住拖动测直线距离，并按起点、终点所在格子显示直角距离与棋盘距离；测量线只是临时显示。',
  enter: function () { Tools.state = { m: null }; },
  exit: function () { Tools.state = {}; Render.requestDraw(); },
  down: function (p) { Tools.state.m = { x0: p.mx, y0: p.my, x1: p.mx, y1: p.my, dragging: true }; Render.requestDraw(); },
  move: function (p) {
    const m = Tools.state.m;
    if (m && m.dragging) { m.x1 = p.mx; m.y1 = p.my; Render.requestDraw(); }
  },
  up: function (p) {
    const m = Tools.state.m;
    if (m) { m.x1 = p.mx; m.y1 = p.my; m.dragging = false; }
    Render.requestDraw();
  },
  overlay: function (scene) {
    const m = Tools.state.m;
    if (!m) return;
    const ctx = Render.ctx, px = 1 / Render.cam.scale, g = scene.grid;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(m.x0, m.y0); ctx.lineTo(m.x1, m.y1);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 5 * px; ctx.stroke();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.5 * px; ctx.stroke();
    [[m.x0, m.y0], [m.x1, m.y1]].forEach(function (q) {
      ctx.beginPath(); ctx.arc(q[0], q[1], 5 * px, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd166'; ctx.fill();
      ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#111418'; ctx.stroke();
    });
    ctx.restore();
    Render.drawLabel(Tools.measureText(m, g), (m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2 - 18 * px);
  }
});

Tools.register({
  id: 'ping', label: '指示', cursor: 'crosshair', menu: 'indicate',
  hint: '点击地图添加短暂的位置高亮，方便直播时指示目标。',
  down: function (p) { App.addPing(p.mx, p.my); }
});

// 命中判定：仅填写 / 选择临时工具参数，左键点击地图时标记范围内的棋子。
// 重选工具时命中值恢复为空、范围恢复为 1、发起者恢复为“不指定”；不写工程、历史和剪贴板。
Tools.register({
  id: 'hit', label: '命中', cursor: 'crosshair',
  hint: '填写 d20＋加值后的命中值并选择方形范围；左键点击地图只重新判定范围内的棋子，不修改数值。',
  enter: function () {
    const ui = App.state.ui;
    ui.hitValue = null; ui.hitRange = 1; ui.hitInitiator = '';
    ui.hitFaction = ''; ui.hitFactionInvert = false;   // 阵营目标过滤器：重进工具时回到“不过滤”
    Tools.state = { cursor: null };
  },
  move: function (p) {
    Tools.state.cursor = { mx: p.mx, my: p.my };
    Render.requestDraw();
  },
  down: function (p) {
    Tools.state.cursor = { mx: p.mx, my: p.my };
    const scene = App.scene();
    if (!scene) return;
    UI.judgeHit(Tools.hitSquare(scene, App.state.ui.hitRange, p.mx, p.my));
    Render.requestDraw();
  },
  leave: function () { Tools.state.cursor = null; Render.requestDraw(); },
  exit: function () { Tools.state = {}; Render.requestDraw(); },
  overlay: function (scene) {
    const c = Tools.state.cursor;
    if (!c) return;
    const sq = Tools.hitSquare(scene, App.state.ui.hitRange, c.mx, c.my), ctx = Render.ctx, px = 1 / Render.cam.scale;
    ctx.save();
    ctx.fillStyle = 'rgba(255,184,77,0.16)';
    ctx.fillRect(sq.x, sq.y, sq.w, sq.h);
    ctx.strokeStyle = 'rgba(0,0,0,0.72)'; ctx.lineWidth = 4 * px;
    ctx.strokeRect(sq.x, sq.y, sq.w, sq.h);
    ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2 * px; ctx.setLineDash([7 * px, 4 * px]);
    ctx.strokeRect(sq.x, sq.y, sq.w, sq.h);
    ctx.restore();
  }
});

// 伤害判定：输入减免前的伤害值，选择一种或两种不同的伤害类型与方形范围。
// 与命中判定一样，浮动预览和判定参数只存在界面状态。点击时：没有首条的棋子按当前有效抗性算出净值写进 damageMark（冻结），
// 已有首条的棋子把原始值、类型、本次忽视抗性以及倍率快照追加进 damageQueue（结算时才算抗性）。
// 攻击倍率在抗性前、防御倍率在抗性后，两侧可以同时生效；自定义与取整方式都只存在本次工具会话。
// 有效抗性包含本体与余额为正的护盾 / 装甲附带抗性；这里只写标记或入队，护盾、装甲和生命值等到“处理伤害”才变化。
Tools.register({
  id: 'damage', label: '伤害', cursor: 'crosshair',
  hint: '填值选类型点地图；已有首条则入队；处理时先扣首条，再按当时抗性逐条结算。',
  enter: function () {
    const ui = App.state.ui;
    ui.damageValue = null; ui.damageType = ''; ui.damageType2 = ''; ui.damageRange = 1;
    ui.damageAttackPreset = '1'; ui.damageAttackMultiplier = 1;
    ui.damageDefensePreset = '1'; ui.damageDefenseMultiplier = 1;
    ui.damageRounding = 'floor';
    ui.damageInitiator = '';
    ui.damageIgnore = false; ui.damageIgnoreValue = null;
    ui.damageFaction = ''; ui.damageFactionInvert = false;   // 阵营目标过滤器：重进工具时回到“不过滤”
    Tools.state = { cursor: null };
  },
  move: function (p) {
    Tools.state.cursor = { mx: p.mx, my: p.my };
    Render.requestDraw();
  },
  down: function (p) {
    Tools.state.cursor = { mx: p.mx, my: p.my };
    const scene = App.scene();
    if (!scene) return;
    UI.judgeDamage(Tools.hitSquare(scene, App.state.ui.damageRange, p.mx, p.my));
    Render.requestDraw();
  },
  leave: function () { Tools.state.cursor = null; Render.requestDraw(); },
  exit: function () { Tools.state = {}; Render.requestDraw(); },
  overlay: function (scene) {
    const c = Tools.state.cursor;
    if (!c) return;
    const sq = Tools.hitSquare(scene, App.state.ui.damageRange, c.mx, c.my), ctx = Render.ctx, px = 1 / Render.cam.scale;
    ctx.save();
    ctx.fillStyle = 'rgba(255,104,96,0.16)';
    ctx.fillRect(sq.x, sq.y, sq.w, sq.h);
    ctx.strokeStyle = 'rgba(0,0,0,0.72)'; ctx.lineWidth = 4 * px;
    ctx.strokeRect(sq.x, sq.y, sq.w, sq.h);
    ctx.strokeStyle = '#ff8a80'; ctx.lineWidth = 2 * px; ctx.setLineDash([7 * px, 4 * px]);
    ctx.strokeRect(sq.x, sq.y, sq.w, sq.h);
    ctx.restore();
  }
});
