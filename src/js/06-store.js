// 本地持久化：默认使用 IndexedDB（可容纳图片），不可用时降级为 localStorage。
// 用户素材只保存在当前浏览器中，不上传任何服务。
const Store = App.Store = {
  db: null, mode: 'none', LS_PREFIX: 'tmw:'
};

Store.init = async function () {
  try {
    this.db = await new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('IndexedDB 不可用'));
      const req = indexedDB.open('tabletop-map-workbench', 1);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('无法打开本地数据库')); };
      req.onblocked = function () { reject(new Error('本地数据库被其他标签页占用')); };
    });
    this.mode = 'idb';
  } catch (err) {
    this.db = null;
    this.mode = 'localstorage';
    console.warn('[storage] IndexedDB 不可用，降级为 localStorage：', err);
  }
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

Store.getMeta = async function (key, def) {
  try {
    if (this.mode === 'idb') {
      const tx = this.db.transaction('meta', 'readonly');
      const row = await this._req(tx.objectStore('meta').get(key));
      return row ? row.value : def;
    }
    const raw = localStorage.getItem(this.LS_PREFIX + 'meta:' + key);
    return raw === null ? def : JSON.parse(raw);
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
  localStorage.setItem(this.LS_PREFIX + 'meta:' + key, JSON.stringify(value));
};

Store.saveProject = async function (project) {
  const data = Schema.serialize(project);
  if (this.mode === 'idb') {
    const tx = this.db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put(data);
    await this._done(tx);
    return;
  }
  localStorage.setItem(this.LS_PREFIX + 'project:' + project.id, JSON.stringify(data));
};
Store.loadProject = async function (id) {
  if (this.mode === 'idb') {
    const tx = this.db.transaction('projects', 'readonly');
    return (await this._req(tx.objectStore('projects').get(id))) || null;
  }
  const raw = localStorage.getItem(this.LS_PREFIX + 'project:' + id);
  return raw === null ? null : JSON.parse(raw);
};
Store.deleteProject = async function (id) {
  if (this.mode === 'idb') {
    const tx = this.db.transaction('projects', 'readwrite');
    tx.objectStore('projects').delete(id);
    await this._done(tx);
    return;
  }
  localStorage.removeItem(this.LS_PREFIX + 'project:' + id);
};
