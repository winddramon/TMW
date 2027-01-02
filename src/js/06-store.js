// 本地持久化：默认使用 IndexedDB（可容纳图片），不可用时降级为 localStorage。
// 用户素材只保存在当前浏览器中，不上传任何服务。
//
// 数据库版本 2 的结构：
//   projects            id                    工程元数据（不含素材 dataUrl）+ 内部字段 assetSeq / assetRevs
//   projectAssets       [projectId, assetId]  { projectId, assetId, dataUrl }：一个完整素材一行
//   projectAssetThumbs  [projectId, assetId]  { projectId, assetId, dataUrl }：缩略图派生记录（见 11-thumbs.js）
//   meta                key                   工程索引、最近工程 ID
//
// 增量保存：每次保存只写元数据；素材行只在缺失、基线缺失、内容变化、被其他标签页改写时重写，
// 元数据里没有的行删除。基线（每个工程一份）记着上次成功持久化的 dataUrl 字符串引用与修订号。
// 版本 1 的旧记录（素材内联在 projects 里）照常读取，首次保存时拆分。
const Store = App.Store = {
  db: null, mode: 'none', LS_PREFIX: 'tmw:',
  DB_NAME: 'tabletop-map-workbench', DB_VERSION: 2,
  blockedReason: '',
  onStale: null,          // 连接被新版本标签页关闭时的回调（提示刷新页面）
  _baselines: new Map(),  // projectId -> Map(assetId -> { dataUrl, rev })
  _saving: new Map(),     // projectId -> 在途保存计数
  _forget: new Set()      // 有在途保存、等保存结束后再淘汰基线的工程
};

Store._blockedError = function (reason) {
  const err = new Error('本地数据库' + reason + '，无法升级到版本 ' + Store.DB_VERSION);
  err.storeBlocked = true;
  return err;
};

Store.init = async function () {
  this._baselines.clear(); this._saving.clear(); this._forget.clear();
  this.blockedReason = '';
  try {
    const db = await new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('IndexedDB 不可用'));
      let settled = false;
      const req = indexedDB.open(Store.DB_NAME, Store.DB_VERSION);
      req.onupgradeneeded = function () {
        const d = req.result;
        // 全新数据库建齐全部表；版本 1 → 2 保留现有 projects / meta 及数据，只新增两张表
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('projectAssets')) d.createObjectStore('projectAssets', { keyPath: ['projectId', 'assetId'] });
        if (!d.objectStoreNames.contains('projectAssetThumbs')) d.createObjectStore('projectAssetThumbs', { keyPath: ['projectId', 'assetId'] });
      };
      req.onsuccess = function () {
        // 已经因为 onblocked 提示过刷新：不再保留这个连接，免得反过来阻塞升级
        if (settled) { try { req.result.close(); } catch (e) { /* 忽略 */ } return; }
        settled = true; resolve(req.result);
      };
      req.onerror = function () {
        if (settled) return;
        settled = true;
        const err = req.error;
        if (err && err.name === 'VersionError') return reject(Store._blockedError('版本高于本页面支持的范围'));
        reject(err || new Error('无法打开本地数据库'));
      };
      req.onblocked = function () {
        if (settled) return;
        settled = true;
        reject(Store._blockedError('被其他标签页占用'));
      };
    });
    this.db = db;
    this.mode = 'idb';
    const self = this;
    db.onversionchange = function () { self._goStale(); };
  } catch (err) {
    this.db = null;
    if (err && err.storeBlocked) {
      // 升级被旧标签页阻塞或版本冲突：不能降级到 localStorage（会看不到旧工程并另存一份），提示关闭其他标签页后刷新
      this.mode = 'blocked';
      this.blockedReason = err.message;
      console.warn('[storage] ' + err.message);
      return;
    }
    this.mode = 'localstorage';
    console.warn('[storage] IndexedDB 不可用，降级为 localStorage：', err);
  }
};

// 新版本标签页要升级数据库：本连接自动关闭，之后的保存明确失败并提示刷新，不静默降级
Store._goStale = function () {
  const db = this.db;
  this.db = null; this.mode = 'stale';
  this._baselines.clear(); this._saving.clear(); this._forget.clear();
  try { if (db) db.close(); } catch (e) { /* 忽略 */ }
  if (typeof this.onStale === 'function') { try { this.onStale(); } catch (e) { console.error(e); } }
};
Store._unavailable = function () {
  return this.mode === 'stale' ? new Error('本地数据库已被新版本页面关闭，请刷新页面后再操作') : new Error('本地数据库不可用');
};

Store._req = function (r) {
  return new Promise(function (resolve, reject) {
    r.onsuccess = function () { resolve(r.result); };
    r.onerror = function () { reject(r.error); };
  });
};
Store._done = function (tx) {
  return new Promise(function (resolve, reject) {
    tx.oncomplete = function () { resolve(); };
    tx.onerror = function () { reject(tx.error); };
    tx.onabort = function () { reject(tx.error || new Error('存储事务中止')); };
  });
};

// 某个工程在两张素材表里的键范围：[projectId] 到 [projectId, []]（数组键排在字符串之后）
Store._range = function (projectId) {
  return IDBKeyRange.bound([projectId], [projectId, []]);
};
Store._seqOf = function (rec) {
  return rec && Number.isInteger(rec.assetSeq) && rec.assetSeq >= 0 ? rec.assetSeq : 0;
};
Store._revsOf = function (rec) {
  return rec && rec.assetRevs && typeof rec.assetRevs === 'object' && !Array.isArray(rec.assetRevs) ? rec.assetRevs : {};
};

Store.getMeta = async function (key, def) {
  try {
    if (this.mode === 'idb') {
      const tx = this.db.transaction('meta', 'readonly');
      const row = await this._req(tx.objectStore('meta').get(key));
      return row ? row.value : def;
    }
    if (this.mode === 'localstorage') {
      const raw = localStorage.getItem(this.LS_PREFIX + 'meta:' + key);
      return raw === null ? def : JSON.parse(raw);
    }
    return def;
  } catch (err) {
    console.warn('[storage] 读取元数据失败：', key, err);
    return def;
  }
};
Store.setMeta = async function (key, value) {
  if (this.mode === 'idb') {
    const tx = this.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key: key, value: value });
    await this._done(tx);
    return;
  }
  if (this.mode === 'localstorage') {
    localStorage.setItem(this.LS_PREFIX + 'meta:' + key, JSON.stringify(value));
    return;
  }
  throw this._unavailable();
};

// ---------- 基线 ----------
// 基线只保存字符串引用，不复制字符串；工程装好后对齐到内存工程里的同一引用（Schema.deserialize 会整包克隆）。
Store.adoptProject = function (project) {
  if (this.mode !== 'idb' || !project || !project.assets) return;
  const base = this._baselines.get(project.id);
  if (!base) return;
  Object.keys(project.assets).forEach(function (id) {
    const b = base.get(id);
    if (!b) return;
    const cur = project.assets[id] && typeof project.assets[id] === 'object' ? project.assets[id].dataUrl : undefined;
    if (cur === b.dataUrl) b.dataUrl = cur;   // 内容相等（含同一引用）：改持内存工程里的引用
    else base.delete(id);                     // 对不上：按基线缺失处理，下次保存重写
  });
};
// 切换工程时淘汰其他工程的基线；有在途保存的等保存结束再淘汰
Store.keepOnly = function (id) {
  const self = this;
  Array.from(this._baselines.keys()).forEach(function (pid) { if (pid !== id) self.forgetProject(pid); });
};
Store.forgetProject = function (id) {
  if ((this._saving.get(id) || 0) > 0) { this._forget.add(id); return; }
  this._baselines.delete(id);
  this._forget.delete(id);
};

// ---------- 工程 ----------
Store.saveProject = async function (project) {
  if (this.mode === 'idb') return this._saveSplit(project);
  if (this.mode === 'localstorage') {
    localStorage.setItem(this.LS_PREFIX + 'project:' + project.id, JSON.stringify(Schema.serialize(project)));
    return;
  }
  throw this._unavailable();
};

// 分表增量保存：元数据与素材行在同一个读写事务里提交；事务成功后才推进基线。
Store._saveSplit = async function (project) {
  const pid = project.id;
  // 元数据在开事务前构造好：浅拷贝工程，素材去掉 dataUrl，迷雾转 base64；不对素材字符串做任何克隆
  const meta = Schema.serializeMeta(project);
  const ids = Object.keys(meta.assets);
  const dataUrls = ids.map(function (id) {
    const a = project.assets[id];
    return a && typeof a === 'object' ? a.dataUrl : undefined;
  });
  const base = this._baselines.get(pid) || null;
  this._saving.set(pid, (this._saving.get(pid) || 0) + 1);
  try {
    let revs = {};   // 素材 ID → 修订号；提交成功后据此推进基线
    const tx = this.db.transaction(['projects', 'projectAssets', 'projectAssetThumbs'], 'readwrite');
    try {
      const projects = tx.objectStore('projects'), assets = tx.objectStore('projectAssets'), thumbs = tx.objectStore('projectAssetThumbs');
      const stored = await this._req(projects.get(pid));
      const storedSeq = Store._seqOf(stored), storedRevs = Store._revsOf(stored);
      const rowKeys = await this._req(assets.getAllKeys(Store._range(pid)));
      const thumbKeys = await this._req(thumbs.getAllKeys(Store._range(pid)));
      const extra = new Set(rowKeys.map(function (k) { return k[1]; }));   // 表里现有的素材 ID
      revs = {};
      const writes = [];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i], dataUrl = dataUrls[i];
        const b = base ? base.get(id) : undefined;
        // 缺失行 / 基线缺失 / 内容变化 / 被其他标签页改写（修订号对不上）
        const need = !extra.has(id) || !b || b.dataUrl !== dataUrl || storedRevs[id] !== b.rev;
        extra.delete(id);
        if (!need) { revs[id] = b.rev; continue; }
        if (typeof dataUrl === 'string') writes.push({ id: id, dataUrl: dataUrl });
        else if (typeof storedRevs[id] === 'number') revs[id] = storedRevs[id];   // 没有可写的数据：保留旧行与旧修订号
      }
      const seq = writes.length ? storedSeq + 1 : storedSeq;
      const idSet = new Set(ids), written = new Set();
      writes.forEach(function (w) {
        assets.put({ projectId: pid, assetId: w.id, dataUrl: w.dataUrl });
        revs[w.id] = seq; written.add(w.id);
      });
      extra.forEach(function (id) { assets.delete([pid, id]); });   // 多余行
      thumbKeys.forEach(function (k) {
        const aid = k[1];
        if (!idSet.has(aid) || written.has(aid)) thumbs.delete([pid, aid]);   // 孤儿缩略图 / 内容变化后作废的缩略图
      });
      meta.assetSeq = seq; meta.assetRevs = revs;
      projects.put(meta);
      await this._done(tx);
    } catch (err) {
      // 同步抛错（数据无法克隆、事务已失活、测试包装等）时主动中止，保证元数据与素材行整体回滚
      try { tx.abort(); } catch (e) { /* 事务已结束或已在中止 */ }
      throw err;
    }
    // 提交成功后才推进基线；失败时基线不动，下一次保存仍会重试未落盘的素材
    const next = new Map();
    for (let i = 0; i < ids.length; i++) {
      const rev = revs[ids[i]];
      if (typeof rev === 'number' && typeof dataUrls[i] === 'string') next.set(ids[i], { dataUrl: dataUrls[i], rev: rev });
    }
    this._baselines.set(pid, next);
  } finally {
    const n = (this._saving.get(pid) || 0) - 1;
    if (n > 0) this._saving.set(pid, n); else this._saving.delete(pid);
    if (n <= 0 && this._forget.has(pid)) { this._forget.delete(pid); this._baselines.delete(pid); }
  }
};

// 读取：同一个只读事务里取工程记录和全部素材行，逐素材合并；返回前剥掉内部存储字段。
// 缺失素材行不伪造、不静默丢弃，交给 Schema.validate 报“缺少图片数据”。
Store.loadProject = async function (id) {
  if (this.mode === 'idb') {
    const tx = this.db.transaction(['projects', 'projectAssets'], 'readonly');
    const rec = await this._req(tx.objectStore('projects').get(id));
    if (!rec) { this.forgetProject(id); return null; }
    const rows = await this._req(tx.objectStore('projectAssets').getAll(Store._range(id)));
    const revs = Store._revsOf(rec);
    const byId = new Map();
    rows.forEach(function (r) { if (r && typeof r.assetId === 'string') byId.set(r.assetId, r); });
    const base = new Map();
    const assets = rec.assets && typeof rec.assets === 'object' ? rec.assets : {};
    Object.keys(assets).forEach(function (aid) {
      const a = assets[aid];
      if (!a || typeof a !== 'object' || typeof a.dataUrl === 'string') return;   // 旧记录内联优先
      const row = byId.get(aid);
      if (!row || typeof row.dataUrl !== 'string') return;                        // 缺失行
      a.dataUrl = row.dataUrl;
      if (typeof revs[aid] === 'number') base.set(aid, { dataUrl: row.dataUrl, rev: revs[aid] });
    });
    delete rec.assetSeq; delete rec.assetRevs;
    this._baselines.set(id, base);
    return rec;
  }
  if (this.mode === 'localstorage') {
    const raw = localStorage.getItem(this.LS_PREFIX + 'project:' + id);
    return raw === null ? null : JSON.parse(raw);
  }
  throw this._unavailable();
};

Store.deleteProject = async function (id) {
  if (this.mode === 'idb') {
    const tx = this.db.transaction(['projects', 'projectAssets', 'projectAssetThumbs'], 'readwrite');
    tx.objectStore('projects').delete(id);
    tx.objectStore('projectAssets').delete(Store._range(id));
    tx.objectStore('projectAssetThumbs').delete(Store._range(id));
    await this._done(tx);
    this.forgetProject(id);
    return;
  }
  if (this.mode === 'localstorage') {
    localStorage.removeItem(this.LS_PREFIX + 'project:' + id);
    return;
  }
  throw this._unavailable();
};
