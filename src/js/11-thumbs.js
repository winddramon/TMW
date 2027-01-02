// 素材缩略图：素材库列表用的小图（最大边 128px 的 PNG data URL）。
// 缩略图是派生缓存：不进入工程对象、导出、撤销历史、剪贴板或数据校验；
// 持久化在 projectAssetThumbs 表（[projectId, assetId]），localStorage 降级模式只放内存。
const Thumbs = App.Thumbs = {
  MAX: 128,             // 最大边（像素）；小图不放大
  CONCURRENCY: 2,       // 同时生成的张数上限
  _cache: new Map(),    // projectId -> Map(assetId -> dataUrl)：当前工程的内存缓存
  _failed: new Set(),   // 本次会话内生成失败的 projectId + '\n' + assetId
  _pending: new Map(),  // projectId -> Map(assetId -> dataUrl)：已生成，但写入时存储里还没有这个素材；保存后再写
  _hydrated: new Set(), // 已从存储读回过缩略图的工程
  _hydrating: new Map(),
  _queued: new Set(),
  _queue: [],           // { projectId, assetId }
  _waiters: new Map(),  // key -> [回调]
  _running: 0
};

Thumbs._key = function (projectId, assetId) { return projectId + '\n' + assetId; };
Thumbs._map = function (m, projectId) {
  let x = m.get(projectId);
  if (!x) { x = new Map(); m.set(projectId, x); }
  return x;
};

// 已缓存的缩略图；没有则返回 null（行渲染时显示占位）
Thumbs.peek = function (projectId, assetId) {
  const m = this._cache.get(projectId);
  const v = m ? m.get(assetId) : undefined;
  return typeof v === 'string' ? v : null;
};
Thumbs._set = function (projectId, assetId, dataUrl) {
  const p = App.project();
  if (!p || p.id !== projectId) return;   // 只缓存当前工程
  this._map(this._cache, projectId).set(assetId, dataUrl);
};

// 项目切换：清掉其他工程的内存缓存、排队任务与等待回调（失败记录按会话保留）
Thumbs.reset = function (projectId) {
  const self = this;
  ['_cache', '_pending'].forEach(function (name) {
    Array.from(self[name].keys()).forEach(function (pid) { if (pid !== projectId) self[name].delete(pid); });
  });
  Array.from(this._hydrated).forEach(function (pid) { if (pid !== projectId) self._hydrated.delete(pid); });
  Array.from(this._hydrating.keys()).forEach(function (pid) { if (pid !== projectId) self._hydrating.delete(pid); });
  this._queue = this._queue.filter(function (t) { return t.projectId === projectId; });
  const q = new Set();
  this._queue.forEach(function (t) { q.add(self._key(t.projectId, t.assetId)); });
  this._queued = q;
  Array.from(this._waiters.keys()).forEach(function (k) { if (k.slice(0, k.indexOf('\n')) !== projectId) self._waiters.delete(k); });
};

// 某一行需要缩略图：已缓存则立刻回调；生成失败过则回调 null（显示占位，不反复重试）；否则排队生成
Thumbs.request = function (projectId, assetId, cb) {
  const hit = this.peek(projectId, assetId);
  if (hit) { if (cb) cb(hit); return; }
  const key = this._key(projectId, assetId);
  if (this._failed.has(key)) { if (cb) cb(null); return; }
  if (cb) { const w = this._waiters.get(key) || []; w.push(cb); this._waiters.set(key, w); }
  if (this._queued.has(key)) return;
  this._queued.add(key);
  this._queue.push({ projectId: projectId, assetId: assetId });
  this._pump();
};
// 筛选 / 滚动后把当前可见行排到队列前面
Thumbs.prioritize = function (projectId, assetIds) {
  if (!this._queue.length) return;
  const want = new Set(assetIds), head = [], tail = [];
  this._queue.forEach(function (t) { (t.projectId === projectId && want.has(t.assetId) ? head : tail).push(t); });
  this._queue = head.concat(tail);
};

Thumbs._pump = function () {
  while (this._running < this.CONCURRENCY && this._queue.length) this._run(this._queue.shift());
};
Thumbs._run = async function (task) {
  this._running++;
  const key = this._key(task.projectId, task.assetId);
  try {
    await this._hydrate(task.projectId);
    let url = this.peek(task.projectId, task.assetId);
    if (!url) {
      const asset = this._assetOf(task.projectId, task.assetId);
      if (!asset) { this._finish(key, null); return; }   // 工程已切换或素材已删除：丢弃
      try { url = await this.generate(asset); }
      catch (err) { this._failed.add(key); this._finish(key, null); return; }
      if (!this._assetOf(task.projectId, task.assetId)) { this._finish(key, null); return; }   // 生成期间工程切换 / 素材删除
      this._set(task.projectId, task.assetId, url);
      await this.persist(task.projectId, task.assetId, url);
    }
    this._finish(key, url);
  } catch (err) {
    console.warn('[thumbs] 生成缩略图失败：', err);
    this._finish(key, null);
  } finally {
    this._queued.delete(key);
    this._running--;
    this._pump();
  }
};
Thumbs._finish = function (key, url) {
  const w = this._waiters.get(key);
  this._waiters.delete(key);
  if (w) w.forEach(function (cb) { try { cb(url); } catch (e) { console.error(e); } });
};
Thumbs._assetOf = function (projectId, assetId) {
  const p = App.project();
  if (!p || p.id !== projectId) return null;
  const a = p.assets && p.assets[assetId];
  return a && typeof a === 'object' && typeof a.dataUrl === 'string' ? a : null;
};

// 每个工程第一次需要缩略图时，把存储里已有的缩略图读进内存缓存
Thumbs._hydrate = function (projectId) {
  if (this._hydrated.has(projectId)) return Promise.resolve();
  if (this._hydrating.has(projectId)) return this._hydrating.get(projectId);
  const self = this;
  const job = (async function () {
    if (Store.mode === 'idb') {
      try {
        const tx = Store.db.transaction('projectAssetThumbs', 'readonly');
        const rows = await Store._req(tx.objectStore('projectAssetThumbs').getAll(Store._range(projectId)));
        rows.forEach(function (r) { if (r && typeof r.dataUrl === 'string') self._set(projectId, r.assetId, r.dataUrl); });
      } catch (err) {
        console.warn('[thumbs] 读取缩略图失败：', err);
      }
    }
    self._hydrated.add(projectId);
    self._hydrating.delete(projectId);
  })();
  this._hydrating.set(projectId, job);
  return job;
};

// 缩略图不经过 Store.saveProject：自己的读写事务里写，写之前在同一事务内复核存储。
// 工程记录不存在（新建 / 导入后还没保存过）时放行；否则只有素材行仍在 projectAssets 里才写，
// 素材已被删除就丢弃（不重新创建已删除的缩略图）。返回是否真的写入。
Thumbs.persist = async function (projectId, assetId, dataUrl) {
  if (Store.mode !== 'idb') return false;
  try {
    const tx = Store.db.transaction(['projects', 'projectAssets', 'projectAssetThumbs'], 'readwrite');
    const recKey = await Store._req(tx.objectStore('projects').getKey(projectId));
    if (recKey !== undefined) {
      const rowKey = await Store._req(tx.objectStore('projectAssets').getKey([projectId, assetId]));
      if (rowKey === undefined) {
        this._map(this._pending, projectId).set(assetId, dataUrl);   // 存储里还没有这个素材：保存后再写
        return false;
      }
    }
    tx.objectStore('projectAssetThumbs').put({ projectId: projectId, assetId: assetId, dataUrl: dataUrl });
    await Store._done(tx);
    const pend = this._pending.get(projectId);
    if (pend) pend.delete(assetId);
    return true;
  } catch (err) {
    console.warn('[thumbs] 写入缩略图失败：', err);
    return false;
  }
};
// 工程保存成功后，把上次因为存储里还没有素材而没写进去的缩略图补写
Thumbs.onProjectSaved = function (projectId) {
  const pend = this._pending.get(projectId);
  if (!pend || !pend.size) return;
  const self = this;
  Array.from(pend.entries()).forEach(function (entry) {
    self.persist(projectId, entry[0], entry[1]).then(function (ok) { if (ok) pend.delete(entry[0]); });
  });
};

// 生成：解码原图 → 逐级减半到目标尺寸的 2 倍以内 → 高质量插值画到目标尺寸 → 导出 PNG；不放大
Thumbs.generate = function (asset) {
  return new Promise(function (resolve, reject) {
    const img = new Image();
    const release = function () { img.onload = null; img.onerror = null; img.removeAttribute('src'); };
    img.onload = function () {
      try {
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) throw new Error('图片尺寸无效');
        const k = Math.min(1, Thumbs.MAX / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
        const canvas = Thumbs._shrink(img, w, h, tw, th);
        const url = canvas.toDataURL('image/png');
        canvas.width = 0; canvas.height = 0;
        release();
        resolve(url);
      } catch (err) {
        release();
        reject(err);
      }
    };
    img.onerror = function () { release(); reject(new Error('无法解码该图片')); };
    img.src = asset.dataUrl;
  });
};
Thumbs._shrink = function (img, w, h, tw, th) {
  let src = img, sw = w, sh = h;
  while (sw > tw * 2 && sh > th * 2) {
    const nw = Math.max(tw, Math.round(sw / 2)), nh = Math.max(th, Math.round(sh / 2));
    const c = document.createElement('canvas');
    c.width = nw; c.height = nh;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, nw, nh);
    if (src !== img) { src.width = 0; src.height = 0; }
    src = c; sw = nw; sh = nh;
  }
  const out = document.createElement('canvas');
  out.width = tw; out.height = th;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, tw, th);
  if (src !== img) { src.width = 0; src.height = 0; }
  return out;
};
