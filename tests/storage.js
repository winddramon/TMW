// 阶段 1 验收：素材分表、增量保存、旧存档迁移、多标签页与失败回滚（需求文档 7.2 的 S1-01～S1-15）。
// 运行：node tests/storage.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FILE = pathToFileURL(path.resolve(ROOT, 'dist/tabletop-map-workbench.html')).href;
const ASSETS = path.resolve(__dirname, 'assets');
const TMP = path.resolve(__dirname, 'tmp');
fs.mkdirSync(TMP, { recursive: true });

let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const step = (n, msg) => console.log('\n步骤 ' + n + '：' + msg);

// 1×1 透明 / 红色 PNG，用作旧存档里的内联素材
const PNG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// 版本 1 的旧工程记录：素材内联在 projects 记录里（没有 projectAssets 表）
function oldProject(id, name) {
  const scene = {
    id: 'sc_old_1', name: '旧场景', background: '#20242e',
    map: { assetId: 'as_old_map', x: 0, y: 0, w: 64, h: 64 },
    grid: { type: 'square', size: 64, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.35, visible: true, distance: 5, unit: 'ft' },
    size: { cols: 4, rows: 4, auto: false }, shapes: [],
    fog: { enabled: false, cellSize: 64, cols: 0, rows: 0, cells: '' },
    tokens: [{ id: 'tk_old_1', base: { name: '旧棋子', x: 64, y: 64, assetId: 'as_old_token' }, data: {} }]
  };
  return {
    id: id, name: name, version: 2, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    assets: {
      as_old_map: { id: 'as_old_map', name: '旧地图', mime: 'image/png', w: 64, h: 64, dataUrl: PNG_A, kind: 'map' },
      as_old_token: { id: 'as_old_token', name: '旧棋子图', mime: 'image/png', w: 64, h: 64, dataUrl: PNG_A, kind: 'token' }
    },
    cards: {}, shapeLibrary: [], scenes: [scene], activeSceneId: scene.id
  };
}
// 在应用脚本执行前预置版本 1 数据库与旧工程记录（记录写在升级事务里，连接随即关闭）
function seedV1(records) {
  const req = indexedDB.open('tabletop-map-workbench', 1);
  req.onupgradeneeded = function () {
    const db = req.result, tx = req.transaction;
    if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    records.forEach(function (record) { tx.objectStore('projects').put(record); });
    tx.objectStore('meta').put({ key: 'index', value: records.map(function (record) { return { id: record.id, name: record.name, updatedAt: record.updatedAt, sceneCount: 1 }; }) });
    tx.objectStore('meta').put({ key: 'lastProjectId', value: records[0].id });
  };
  req.onsuccess = function () { req.result.close(); };
  req.onerror = function () { /* 重新加载时数据库已是版本 2：以版本 1 打开会报 VersionError，忽略即可 */ };
}

async function openPage(context, file) {
  const page = await context.newPage();
  page.__errors = [];
  page.on('console', m => { if (m.type() === 'error') page.__errors.push(m.text()); });
  page.on('pageerror', e => page.__errors.push('PAGEERROR: ' + e.message));
  await page.goto(file || FILE);
  return page;
}
const waitProject = (page) => page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 15000 });
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const flush = (page) => ev(page, () => __tmw.flushSave());
const pid = (page) => ev(page, () => __tmw.state.project.id);

async function importToken(page, file) {
  const before = await ev(page, () => Object.keys(__tmw.state.project.assets));
  await page.setInputFiles('#file-token', path.join(ASSETS, file || 'token.png'));
  await page.waitForFunction(n => Object.keys(__tmw.state.project.assets).length > n, before.length, { timeout: 10000 });
  return ev(page, b => Object.keys(__tmw.state.project.assets).find(k => b.indexOf(k) < 0), before);
}
// 直接读 IndexedDB 里的工程记录、素材行与缩略图行
const dbState = (page, id) => ev(page, async (id) => {
  const S = __tmw.Store;
  if (S.mode !== 'idb') return { mode: S.mode };
  const tx = S.db.transaction(['projects', 'projectAssets', 'projectAssetThumbs'], 'readonly');
  const rec = await S._req(tx.objectStore('projects').get(id));
  const rows = await S._req(tx.objectStore('projectAssets').getAll(S._range(id)));
  const thumbs = await S._req(tx.objectStore('projectAssetThumbs').getAll(S._range(id)));
  const assets = (rec && rec.assets) || {};
  return {
    rec: rec ? { id: rec.id, name: rec.name, hasDataUrl: Object.keys(assets).some(k => assets[k] && typeof assets[k] === 'object' && 'dataUrl' in assets[k]), assetIds: Object.keys(assets).sort(), seq: rec.assetSeq, revs: rec.assetRevs || {} } : null,
    rows: rows.map(r => ({ id: r.assetId, len: r.dataUrl.length })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    thumbs: thumbs.map(t => t.assetId).sort()
  };
}, id);
const rowData = (page, id, aid) => ev(page, async ([id, aid]) => {
  const S = __tmw.Store, tx = S.db.transaction('projectAssets', 'readonly');
  const row = await S._req(tx.objectStore('projectAssets').get([id, aid]));
  return row ? row.dataUrl : null;
}, [id, aid]);
const waitThumbRow = (page, id, aid) => page.waitForFunction(async ([id, aid]) => {
  const S = __tmw.Store, tx = S.db.transaction('projectAssetThumbs', 'readonly');
  return (await S._req(tx.objectStore('projectAssetThumbs').getKey([id, aid]))) !== undefined;
}, [id, aid], { timeout: 8000 });
// 观察 IndexedDB 写入：按表计数，并记录每条 put 的工程 / 素材 ID
const trackWrites = (page) => ev(page, () => {
  const w = window.__writes = { put: {}, del: {}, items: [] };
  const op = IDBObjectStore.prototype.put, od = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.put = function (v) {
    w.put[this.name] = (w.put[this.name] || 0) + 1;
    w.items.push({ op: 'put', store: this.name, pid: (v && (v.projectId || v.id)) || null, aid: (v && v.assetId) || null });
    return op.apply(this, arguments);
  };
  IDBObjectStore.prototype.delete = function (k) {
    w.del[this.name] = (w.del[this.name] || 0) + 1;
    w.items.push({ op: 'del', store: this.name, key: Array.isArray(k) ? k.join('|') : (k && typeof k === 'object' ? '[range]' : String(k)) });
    return od.apply(this, arguments);
  };
});
const resetWrites = (page) => ev(page, () => { const w = window.__writes; w.put = {}; w.del = {}; w.items = []; });
const takeWrites = (page) => ev(page, () => JSON.parse(JSON.stringify(window.__writes)));
// 观察对“整包工程 / 素材对象”的克隆与字符串化
const trackClones = (page) => ev(page, () => {
  const w = window.__clones = { sc: 0, u: 0, json: 0, asset: 0 };
  const like = (v) => v && typeof v === 'object' && ((v.assets && v.scenes) || (typeof v.dataUrl === 'string' && v.kind));
  const sc = window.structuredClone;
  window.structuredClone = function (v) { if (like(v)) w.sc++; return sc(v); };
  const uc = __tmw.util.clone;
  __tmw.util.clone = function (v) { if (like(v)) w.u++; return uc(v); };
  const js = JSON.stringify;
  JSON.stringify = function (v) { if (like(v)) w.json++; return js.apply(this, arguments); };
});
const takeClones = (page) => ev(page, () => JSON.parse(JSON.stringify(window.__clones)));
async function confirmModal(page, title, okLabel) {
  const modal = page.locator('#modal-root .modal').filter({ has: page.locator('.modal-head > span:text-is("' + title + '")') }).last();
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await modal.locator('.modal-foot button:text-is("' + okLabel + '")').click();
}
const noErrors = (page, label) => check(page.__errors.length === 0, (label || '无控制台错误') + (page.__errors.length ? '：' + page.__errors.join(' | ').slice(0, 400) : ''));
let browser = null;
(async () => {
  browser = await chromium.launch();
  const ctxOf = () => browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });

  // ---------------------------------------------------------------
  step('S1-01', '全新浏览器首次打开应用');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const info = await ev(page, () => ({ mode: __tmw.Store.mode, version: __tmw.Store.db.version, stores: Array.from(__tmw.Store.db.objectStoreNames).sort() }));
    check(info.mode === 'idb' && info.version === 2 && info.stores.join(',') === 'meta,projectAssetThumbs,projectAssets,projects',
      '创建 DB 版本 2 的 projects / meta / projectAssets / projectAssetThumbs：' + info.stores.join(', '));
    const id = await pid(page);
    check((await flush(page)) === true, '新工程可正常保存');
    await page.reload();
    await waitProject(page);
    check((await pid(page)) === id, '刷新后恢复同一个工程');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-02 / S1-03', '预置版本 1 数据库与旧工程记录（内联 dataUrl）→ 读取、首次保存拆分、往返一致');
  {
    const ctx = await ctxOf();
    const rec = oldProject('proj_old_1', '旧格式工程');
    const rec2 = oldProject('proj_old_2', '内联优先测试');
    await ctx.addInitScript(seedV1, [rec, rec2]);
    const page = await openPage(ctx);
    await waitProject(page);
    const loaded = await ev(page, async (rec) => {
      const d = await __tmw.Store.loadProject(rec.id), p = __tmw.state.project;
      return {
        same: p.id === rec.id && p.name === rec.name, scene: p.scenes[0].name, tokens: p.scenes[0].tokens.length, tokenName: p.scenes[0].tokens[0].base.name,
        map: p.scenes[0].map && p.scenes[0].map.assetId, fog: p.scenes[0].fog.cells instanceof Uint8Array,
        assetsFull: Object.keys(rec.assets).every(k => d.assets[k].dataUrl === rec.assets[k].dataUrl), internal: 'assetSeq' in d || 'assetRevs' in d,
        version: __tmw.Store.db.version
      };
    }, rec);
    check(loaded.version === 2 && loaded.same && loaded.scene === '旧场景' && loaded.tokens === 1 && loaded.tokenName === '旧棋子' && loaded.map === 'as_old_map' && loaded.fog,
      '旧数据库升级到版本 2，不丢数据：场景、棋子、地图引用与迷雾都恢复');
    check(loaded.assetsFull && !loaded.internal, 'Store.loadProject 返回与旧版相同的完整工程（素材带 dataUrl，不含内部存储字段）');
    // 归一化会给场景和棋子补默认字段，这里只比较旧记录里实际写了的字段
    const exported = await ev(page, () => {
      const s = __tmw.Schema.serialize(__tmw.state.project), sc = s.scenes[0], t = sc.tokens[0];
      return {
        scene: { id: sc.id, name: sc.name, background: sc.background, map: sc.map, grid: [sc.grid.type, sc.grid.size, sc.grid.offsetX, sc.grid.offsetY],
          size: [sc.size.cols, sc.size.rows, sc.size.auto], fog: [sc.fog.enabled, sc.fog.cellSize, sc.fog.cols, sc.fog.rows, sc.fog.cells],
          token: [t.id, t.base.name, t.base.assetId, t.base.x, t.base.y] },
        assets: s.assets
      };
    });
    const recScene = rec.scenes[0], recTok = recScene.tokens[0];
    const sameScene = JSON.stringify(exported.scene) === JSON.stringify({ id: recScene.id, name: recScene.name, background: recScene.background, map: recScene.map,
      grid: [recScene.grid.type, recScene.grid.size, recScene.grid.offsetX, recScene.grid.offsetY], size: [recScene.size.cols, recScene.size.rows, recScene.size.auto],
      fog: [recScene.fog.enabled, recScene.fog.cellSize, recScene.fog.cols, recScene.fog.rows, recScene.fog.cells], token: [recTok.id, recTok.base.name, recTok.base.assetId, recTok.base.x, recTok.base.y] });
    check(sameScene && JSON.stringify(exported.assets) === JSON.stringify(rec.assets), '导出内容（场景、棋子与素材）与旧记录一致');
    const st = await dbState(page, rec.id);
    check(st.rec && !st.rec.hasDataUrl && st.rows.length === 2 && st.rows.every(r => r.len === PNG_A.length) && st.rec.seq === 1 && st.rec.revs.as_old_map === 1 && st.rec.revs.as_old_token === 1,
      '启动时的首次保存完成拆分：projects 记录不含 dataUrl、带写入序号与修订号表；projectAssets 每个素材一行');
    const rowsMatch = await ev(page, async ([id, rec]) => {
      const S = __tmw.Store, rows = await S._req(S.db.transaction('projectAssets', 'readonly').objectStore('projectAssets').getAll(S._range(id)));
      return rows.length === 2 && rows.every(r => rec.assets[r.assetId].dataUrl === r.dataUrl);
    }, [rec.id, rec]);
    check(rowsMatch, '素材行与内联数据一致');
    // 旧记录内联优先：同 ID 同时有内联记录与素材行时以内联为准（用第二个旧工程，不影响当前工程）
    const inline = await ev(page, async ([id, other]) => {
      const S = __tmw.Store, tx = S.db.transaction(['projects', 'projectAssets'], 'readwrite');
      const r = await S._req(tx.objectStore('projects').get(id));
      r.assets.as_old_token.dataUrl = 'data:image/png;base64,INLINE';
      tx.objectStore('projects').put(r);
      tx.objectStore('projectAssets').put({ projectId: id, assetId: 'as_old_token', dataUrl: other });
      await S._done(tx);
      const d = await S.loadProject(id);
      return d.assets.as_old_token.dataUrl;
    }, [rec2.id, PNG_B]);
    check(inline === 'data:image/png;base64,INLINE', '同 ID 同时有内联记录与素材行时以内联为准（防旧版回退写入的陈旧行覆盖新数据）');
    await page.reload();
    await waitProject(page);
    const rt = await ev(page, (rec) => {
      const p = __tmw.state.project, s = __tmw.Schema.serialize(p);
      return { id: p.id, token: p.scenes[0].tokens[0].base.name, dataOk: Object.keys(rec.assets).every(k => s.assets[k].dataUrl === rec.assets[k].dataUrl), names: Object.keys(s.assets).sort().join(',') };
    }, rec);
    check(rt.id === rec.id && rt.token === '旧棋子' && rt.dataOk && rt.names === 'as_old_map,as_old_token', '再 loadProject / 刷新 / 导出往返一致');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-04', '只改棋子名称 / HP / 位置后自动保存');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page);
    const tok = await ev(page, aid => __tmw.actions.addImageToken(aid).id, a);
    await flush(page);
    await trackWrites(page);
    await trackClones(page);
    await ev(page, ([tok]) => {
      const A = __tmw;
      A.actions.updateToken(tok, 'base', { name: '只改元数据' }, '改名');
      A.actions.updateToken(tok, 'data', { hpCurrent: 7, hpMax: 10 }, '改生命');
      A.actions.updateToken(tok, 'base', { x: 128, y: 128 }, '移动棋子');
    }, [tok]);
    await page.waitForFunction(() => __tmw.save.state === 'saved' && !__tmw.isDirty(), null, { timeout: 5000 });   // 等自动保存自己触发
    const w = await takeWrites(page), c = await takeClones(page);
    const st = await dbState(page, id);
    check((w.put.projectAssets || 0) === 0 && (w.del.projectAssets || 0) === 0 && (w.put.projects || 0) === 1, '对 projectAssets 的写入 0 次，只写了一次 projects 元数据');
    check(c.sc === 0 && c.u === 0 && c.json === 0, 'structuredClone / U.clone / JSON.stringify 均未对整包工程或素材对象调用');
    check(!st.rec.hasDataUrl && st.rows.length === 1 && st.rec.seq === 1 && st.rec.revs[a] === 1, 'projects 记录不含 dataUrl；素材行与修订号未变');
    const saved = await ev(page, ([id, tok]) => { const d = __tmw.state.project; return d.id === id && d.scenes[0].tokens[0].id === tok && d.scenes[0].tokens[0].base.name === '只改元数据'; }, [id, tok]);
    check(saved, '状态“已保存”，修改仍在');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-05', '导入素材、替换棋子图片、改素材名、删除素材、清理未使用素材、撤销 / 重做');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page, 'token.png');
    await flush(page);
    await trackWrites(page);
    await ev(page, aid => __tmw.actions.renameAsset(aid, '改名后的素材'), a);
    await flush(page);
    let w = await takeWrites(page), st = await dbState(page, id);
    check((w.put.projectAssets || 0) === 0 && (w.del.projectAssets || 0) === 0 && (w.put.projects || 0) >= 1 && st.rows.length === 1 && st.rec.revs[a] === 1, '改素材名只写元数据：素材行 0 次写入，修订号不变');

    const tok = await ev(page, aid => __tmw.actions.addImageToken(aid).id, a);
    await resetWrites(page);
    await ev(page, t => { __tmw.state.ui.tokenImageTarget = t; }, tok);
    await page.setInputFiles('#file-token-image', path.join(ASSETS, 'token-200x100.png'));
    await page.waitForFunction(n => Object.keys(__tmw.state.project.assets).length === n, 2);
    const b = await ev(page, a => Object.keys(__tmw.state.project.assets).find(k => k !== a), a);
    await flush(page);
    await waitThumbRow(page, id, b);
    w = await takeWrites(page); st = await dbState(page, id);
    check((w.put.projectAssets || 0) === 1 && w.items.some(i => i.op === 'put' && i.store === 'projectAssets' && i.aid === b) && st.rows.length === 2 && st.rec.revs[a] === 1 && st.rec.revs[b] === 2,
      '替换棋子图片只新增新素材的一行；旧素材行与修订号不变');

    await resetWrites(page);
    await ev(page, aid => { window.__p = __tmw.actions.deleteAsset(aid); }, b);
    await confirmModal(page, '删除素材', '删除');
    await ev(page, () => window.__p);
    await flush(page);
    st = await dbState(page, id);
    check(st.rows.length === 1 && st.rows[0].id === a && st.thumbs.indexOf(b) < 0 && st.rec.assetIds.indexOf(b) < 0, '删除素材后对应素材行与缩略图行一起删除');

    await resetWrites(page);
    await page.click('#btn-undo');
    await flush(page);
    w = await takeWrites(page); st = await dbState(page, id);
    check((w.put.projectAssets || 0) === 1 && w.items.some(i => i.aid === b) && st.rows.length === 2 && st.rec.revs[b] === 3, '撤销恢复的素材在下次保存写回行（修订号继续递增）');

    await page.click('#btn-redo');
    await flush(page);
    st = await dbState(page, id);
    check(st.rows.length === 1 && st.rows[0].id === a && st.rec.assetIds.indexOf(b) < 0, '重做“删除素材”后素材行再次删除');

    await page.click('#btn-undo');   // 再次恢复 B（B 的行已删，下一次保存写回），随后清理未使用的 A
    await flush(page);
    await resetWrites(page);
    await ev(page, () => { window.__p = __tmw.actions.cleanupUnusedAssets(); });
    await confirmModal(page, '清理未使用素材', '清理');
    const cleaned = await ev(page, () => window.__p);
    await flush(page);
    w = await takeWrites(page); st = await dbState(page, id);
    check(cleaned === 1 && st.rows.length === 1 && st.rows[0].id === b && st.thumbs.indexOf(a) < 0 && st.rec.assetIds.join(',') === b && (w.del.projectAssets || 0) === 1 && (w.put.projectAssets || 0) === 0,
      '清理未使用素材：只删除被清理素材的行与缩略图，没有孤儿');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-06', '删除一个工程（含多个素材）');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const p1 = await pid(page);
    await importToken(page, 'token.png');
    await flush(page);
    await waitThumbRow(page, p1, await ev(page, () => Object.keys(__tmw.state.project.assets)[0]));
    await ev(page, () => __tmw.actions.newProject());
    await page.waitForFunction(id => __tmw.state.project.id !== id, p1, { timeout: 8000 });
    const p2 = await pid(page);
    await importToken(page, 'token-64x32.png');
    await flush(page);
    await waitThumbRow(page, p2, await ev(page, () => Object.keys(__tmw.state.project.assets)[0]));
    await ev(page, () => { window.__p = __tmw.actions.deleteProject(); });
    await confirmModal(page, '删除工程', '删除工程');
    await ev(page, () => window.__p);
    const s1 = await dbState(page, p1), s2 = await dbState(page, p2);
    check(s2.rec === null && s2.rows.length === 0 && s2.thumbs.length === 0, '被删除工程的工程记录、素材行、缩略图行都被删除');
    check(s1.rec !== null && s1.rows.length === 1 && s1.thumbs.length === 1, '其他工程不受影响');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-07', '人工删除某个素材行后加载');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a1 = await importToken(page, 'token.png');
    const a2 = await importToken(page, 'token-64x32.png');
    await flush(page);
    await ev(page, async ([id, a2, orphanUrl]) => {
      const S = __tmw.Store, tx = S.db.transaction('projectAssets', 'readwrite');
      tx.objectStore('projectAssets').delete([id, a2]);
      tx.objectStore('projectAssets').put({ projectId: id, assetId: 'as_orphan', dataUrl: orphanUrl });
      await S._done(tx);
    }, [id, a2, PNG_A]);
    const r = await ev(page, async ([id, a2]) => {
      const d = await __tmw.Store.loadProject(id);
      const errs = __tmw.Schema.validate(__tmw.Schema.migrate(d));
      return { has: a2 in d.assets, type: typeof d.assets[a2].dataUrl, orphan: 'as_orphan' in d.assets, errs: errs };
    }, [id, a2]);
    check(r.has && r.type === 'undefined' && r.errs.some(e => e.indexOf('缺少图片数据') >= 0), '不得静默把素材当空图：缺行的素材没有 dataUrl，现有校验报“缺少图片数据”');
    check(!r.orphan, '多余的孤儿素材行被忽略、不合并');
    await page.reload();
    await waitProject(page);
    const toast = await page.locator('#toast-root').innerText();
    const st = await dbState(page, id);
    check(/无法恢复/.test(toast) && /缺少图片数据/.test(toast), '刷新后走既有“无法恢复”提示路径：' + toast.replace(/\s+/g, ' ').slice(0, 80));
    check(st.rec !== null && st.rows.length === 2 && (await pid(page)) !== id, '原数据未删除（缺的行与孤儿行都还在），并已打开其他工程');
    check(page.__errors.every(e => e.indexOf('[restore] 失败') === 0), '只有预期的恢复失败日志');
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-08', '模拟素材写入失败（put 抛错 / 中止事务）');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page, 'token.png');
    await flush(page);
    const before = await dbState(page, id);
    const b = await importToken(page, 'token-64x32.png');   // 新素材：下一次保存必须写它的行
    await ev(page, () => {
      window.__origPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function () { if (this.name === 'projectAssets') throw new Error('模拟素材写入失败'); return window.__origPut.apply(this, arguments); };
    });
    const okA = await flush(page);
    const stA = await dbState(page, id), stateA = await ev(page, () => __tmw.save.state);
    check(okA === false && stateA === 'failed' && JSON.stringify(stA) === JSON.stringify(before), '素材表 put 抛错：保存失败，工程记录与素材行保持保存前一致');
    await ev(page, () => {
      IDBObjectStore.prototype.put = function () { const r = window.__origPut.apply(this, arguments); if (this.name === 'projectAssets') this.transaction.abort(); return r; };
    });
    const okB = await flush(page);
    const stB = await dbState(page, id);
    check(okB === false && JSON.stringify(stB) === JSON.stringify(before), '写入后中止事务：整体回滚，不出现半保存');
    await ev(page, () => { IDBObjectStore.prototype.put = window.__origPut; });
    const okC = await flush(page);
    const stC = await dbState(page, id), stateC = await ev(page, () => __tmw.save.state);
    check(okC === true && stateC === 'saved' && stC.rows.length === 2 && stC.rec.seq === 2 && stC.rec.revs[a] === 1 && stC.rec.revs[b] === 2 && stC.rec.assetIds.indexOf(b) >= 0,
      '恢复后下一次重试成功：未落盘的素材行写入，修订号继续递增');
    check(page.__errors.every(e => e.indexOf('[save] 失败') === 0), '只有预期的保存失败日志');
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-09 / S1-13', '多标签页：缺失行补写与同 ID 改写');
  {
    const ctx = await ctxOf();
    const pageA = await openPage(ctx);
    await waitProject(pageA);
    const id = await pid(pageA);
    const tok = await ev(pageA, () => __tmw.actions.addToken({ name: '共享棋子', x: 64, y: 64 }).id);
    await flush(pageA);
    const pageB = await openPage(ctx);
    await waitProject(pageB);
    check((await pid(pageB)) === id, '两个标签页同时打开同一工程');
    await ev(pageB, () => __tmw.actions.addToken({ name: 'B 的棋子', x: 128, y: 128 }));
    await flush(pageB);
    const y = await importToken(pageA, 'token.png');
    await flush(pageA);
    let st = await dbState(pageA, id);
    check(st.rows.length === 1 && st.rows[0].id === y && st.rec.assetIds.indexOf(y) >= 0, 'A 新增素材并保存：Y 行写入，元数据包含 Y');
    await ev(pageB, t => __tmw.actions.updateToken(t, 'base', { name: 'B 改名' }, '改名'), tok);
    await flush(pageB);
    st = await dbState(pageA, id);
    check(st.rows.length === 0 && st.rec.assetIds.indexOf(y) < 0, 'B 用旧元数据保存：按最后保存者语义删除 Y 行');
    await ev(pageA, t => __tmw.actions.updateToken(t, 'base', { name: 'A 改名' }, '改名'), tok);
    await flush(pageA);
    st = await dbState(pageA, id);
    check(st.rows.length === 1 && st.rows[0].id === y && st.rec.assetIds.indexOf(y) >= 0, 'A 再保存：补写被 B 清理的素材行');
    await pageA.reload();
    await waitProject(pageA);
    const ok = await ev(pageA, ([id, y]) => { const p = __tmw.state.project; return p.id === id && !!p.assets[y] && typeof p.assets[y].dataUrl === 'string' && p.assets[y].dataUrl.length > 1000; }, [id, y]);
    check(ok, '刷新后元数据引用的素材全部存在');

    // 同 ID 不同内容：B 改写已有素材的 dataUrl，A 不改它、随后保存别的改动
    await pageB.reload();   // B 重新读回 A 保存的版本，内存里有了素材 Y
    await waitProject(pageB);
    const full = await ev(pageA, y => __tmw.state.project.assets[y].dataUrl, y);
    await ev(pageB, ([y, url]) => { __tmw.state.project.assets[y].dataUrl = url; __tmw.markDirty(); }, [y, PNG_B]);
    await flush(pageB);
    check((await rowData(pageA, id, y)) === PNG_B, 'B 改写同一 assetId 的内容并保存：存储里是 B 的内容');
    await ev(pageA, t => __tmw.actions.updateToken(t, 'base', { name: 'A 再改名' }, '改名'), tok);
    await flush(pageA);
    const row = await rowData(pageA, id, y);
    st = await dbState(pageA, id);
    check(row === full && st.rec.revs[y] > 2, 'A 按修订号发现该行被改写并以 A 的内容重写');
    await pageA.reload();
    await waitProject(pageA);
    check((await ev(pageA, y => __tmw.state.project.assets[y].dataUrl, y)) === full, '重新加载后该素材内容与 A 的元数据一致');
    noErrors(pageA, '标签页 A 无控制台错误');
    noErrors(pageB, '标签页 B 无控制台错误');
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-10', '导出 → 导入');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    await page.setInputFiles('#file-map', path.join(ASSETS, 'map.png'));
    await page.waitForFunction(() => !!__tmw.scene().map);
    const a = await importToken(page, 'token.png');
    await ev(page, aid => __tmw.actions.addImageToken(aid), a);
    await flush(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#left button:text-is("导出工程")').click()]);
    const exportPath = path.join(TMP, 'storage-export.json');
    await download.saveAs(exportPath);
    const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    const assets = Object.values(exported.project.assets);
    check(exported.format === 'tabletop-map-workbench' && exported.version === 2 && exported.project.version === 2 && assets.length === 2 && assets.every(x => typeof x.dataUrl === 'string' && x.dataUrl.indexOf('data:image/') === 0),
      '导出结构、version 与完整 dataUrl 不变');
    check(!('assetSeq' in exported.project) && !('assetRevs' in exported.project) && assets.every(x => !('thumb' in x) && 'dataUrl' in x), '导出不含内部存储字段与缩略图');
    await page.setInputFiles('#file-project', exportPath);
    await page.waitForFunction(id => __tmw.state.project.id !== id, id, { timeout: 10000 });
    const id2 = await pid(page);
    const st = await dbState(page, id2);
    const mem = await ev(page, () => { const p = __tmw.state.project; return { n: Object.keys(p.assets).length, ver: __tmw.Schema.VERSION, map: !!p.scenes[0].map, tokens: p.scenes[0].tokens.length }; });
    check(st.rec && !st.rec.hasDataUrl && st.rows.length === 2 && mem.n === 2 && mem.map && mem.tokens === 1 && mem.ver === 2, '导入后按新存储方式拆分保存，图文完整；Schema.VERSION 仍为 2');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-11', '禁用 IndexedDB（localStorage 降级）');
  {
    const ctx = await ctxOf();
    await ctx.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }); });
    const page = await openPage(ctx);
    await waitProject(page);
    const mode = await ev(page, () => __tmw.Store.mode);
    const toast = await page.locator('#toast-root').innerText();
    check(mode === 'localstorage' && /降级为本地存储/.test(toast), '仍走原整包 localStorage 读写路径并给出原提示');
    const id = await pid(page);
    const a = await importToken(page, 'token.png');
    await flush(page);
    const ls = await ev(page, id => { const raw = localStorage.getItem('tmw:project:' + id); const d = raw && JSON.parse(raw); return d ? Object.values(d.assets).some(x => typeof x.dataUrl === 'string') : false; }, id);
    check(ls, 'localStorage 里仍是带 dataUrl 的整包 JSON');
    await page.click('#btn-open-assets');
    await page.waitForFunction(() => { const i = document.querySelector('#asset-library .asset-row img.asset-thumb'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 });
    const thumb = await ev(page, aid => { const i = document.querySelector('#asset-library .asset-row img.asset-thumb'); return { w: i.naturalWidth, same: i.src === __tmw.state.project.assets[aid].dataUrl, rows: document.querySelectorAll('#asset-library .asset-row').length }; }, a);
    check(thumb.rows === 1 && thumb.w === 128 && !thumb.same, '缩略图回退可用（只放内存，不持久化）');
    await page.reload();
    await waitProject(page);
    const after = await ev(page, ([id, a]) => __tmw.state.project.id === id && typeof __tmw.state.project.assets[a].dataUrl === 'string', [id, a]);
    check(after && (await ev(page, () => __tmw.Store.mode)) === 'localstorage', '刷新后工程与素材完整恢复，不因新代码访问不存在的 projectAssets 而崩溃');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-12 / S1-14', '慢保存竞态、多标签页索引与切换工程不重写目标工程');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const pA = await pid(page);
    await importToken(page, 'token.png');
    await flush(page);
    await ev(page, () => __tmw.actions.newProject());
    await page.waitForFunction(id => __tmw.state.project.id !== id, pA, { timeout: 8000 });
    const pB = await pid(page);
    await importToken(page, 'token-64x32.png');
    await flush(page);
    // 慢保存：把工程乙的第一次保存挂起，保存进行中切到甲，放行后“最近工程”仍是甲
    await ev(page, id => {
      const S = __tmw.Store, orig = window.__origSave = S.saveProject, g = window.__gate = { armed: true, release: null, late: null };
      S.saveProject = function (p) {
        if (g.armed && p.id === id) { g.armed = false; return new Promise(function (resolve, reject) { g.release = function () { g.late = __tmw.state.project.id; orig.call(S, p).then(resolve, reject); }; }); }
        return orig.call(S, p);
      };
    }, pB);
    await ev(page, () => { const t = __tmw.actions.addToken({ name: '乙的棋子', x: 64, y: 64 }); window.__t = t.id; __tmw.actions.updateToken(t.id, 'base', { name: '乙慢保存' }, '改名'); });
    await page.waitForFunction(() => __tmw.save.timer === null && window.__gate.release !== null, null, { timeout: 5000 });
    await ev(page, id => { __tmw.actions.switchProject(id); }, pA);
    await page.waitForFunction(id => __tmw.state.project.id === id, pA, { timeout: 8000 });
    await ev(page, () => window.__gate.release());
    await page.waitForFunction(() => window.__gate.late !== null, null, { timeout: 5000 });
    await page.waitForTimeout(300);
    const race = await ev(page, async () => ({ late: window.__gate.late, last: await __tmw.Store.getMeta('lastProjectId', null), dirty: __tmw.isDirty(), state: __tmw.save.state }));
    await ev(page, () => { __tmw.Store.saveProject = window.__origSave; });
    check(race.late === pA && race.last === pA && race.state === 'saved' && !race.dirty, '迟到的旧工程保存不改当前工程的保存状态与“最近工程”');
    // 切换到已有工程：目标工程不触发保存，切换前当前工程先落盘
    await ev(page, () => { const t = __tmw.actions.addToken({ name: '甲的棋子', x: 96, y: 96 }); __tmw.actions.updateToken(t.id, 'base', { name: '甲未落盘' }, '改名'); });
    await trackWrites(page);
    await ev(page, id => { __tmw.actions.switchProject(id); }, pB);
    await page.waitForFunction(id => __tmw.state.project.id === id, pB, { timeout: 8000 });
    const w = await takeWrites(page);
    const pBputs = w.items.filter(i => i.op === 'put' && i.pid === pB);
    check(pBputs.length === 0 && (w.items.filter(i => i.op === 'put' && i.store === 'projects' && i.pid === pA).length === 1), '切换到已有工程：目标工程的 projects 记录与素材行都没有写入；切换前当前工程先落盘');
    // 多标签页索引：两个页面各自新建工程，索引同时包含两个
    const page2 = await openPage(ctx);
    await waitProject(page2);
    const b1 = await pid(page2);
    await ev(page2, () => __tmw.actions.newProject());
    await page2.waitForFunction(id => __tmw.state.project.id !== id, b1, { timeout: 8000 });
    const b2 = await pid(page2);
    const cur1 = await pid(page);
    await ev(page, () => __tmw.actions.newProject());
    await page.waitForFunction(id => __tmw.state.project.id !== id, cur1, { timeout: 8000 });
    const a2 = await pid(page);
    const idx = await ev(page, async ([a2, b2]) => { const list = await __tmw.Store.getMeta('index', []); return [a2, b2].every(id => list.some(e => e.id === id)); }, [a2, b2]);
    check(a2 !== b2 && idx, '两个标签页各自新建工程后，存储里的工程索引同时包含两个新工程');
    noErrors(page);
    noErrors(page2, '标签页 2 无控制台错误');
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S1-15', '旧标签页占用版本 1 连接时打开新标签页');
  {
    const oldFile = path.join(TMP, 'old-1.5.4.html');
    let html = null;
    try { html = execFileSync('git', ['-C', ROOT, 'show', 'f7a8943:dist/tabletop-map-workbench.html'], { maxBuffer: 64 * 1024 * 1024 }); }
    catch (err) { throw new Error('无法从仓库历史取出 v1.5.4 的 dist（git show f7a8943:dist/tabletop-map-workbench.html）：' + err.message); }
    fs.writeFileSync(oldFile, html);
    const ctx = await ctxOf();
    const rec = oldProject('proj_blocked', '被阻塞的工程');
    await ctx.addInitScript(seedV1, [rec]);
    const oldPage = await openPage(ctx, pathToFileURL(oldFile).href);
    await waitProject(oldPage);
    const page = await openPage(ctx);
    await page.waitForFunction(() => window.__tmw && __tmw.Store.mode === 'blocked', null, { timeout: 10000 });
    const info = await ev(page, () => ({
      mode: __tmw.Store.mode, project: __tmw.state.project,
      ls: Object.keys(localStorage).filter(k => k.indexOf('tmw:project:') === 0).length,
      modal: (document.querySelector('#modal-root .modal-head span') || {}).textContent || '',
      body: (document.querySelector('#modal-root .modal-body') || {}).textContent || '',
      hasClose: !!document.querySelector('#modal-root .modal-close')
    }));
    check(info.mode === 'blocked' && info.project === null && info.ls === 0, '不降级到 localStorage、不新建工程');
    check(/关闭其他标签页/.test(info.modal) && /刷新页面/.test(info.body) && !info.hasClose, '给出“关闭其他标签页后刷新”的阻塞提示，且不能误关');
    await oldPage.close();
    await page.reload();
    await waitProject(page);
    const after = await ev(page, () => ({ mode: __tmw.Store.mode, version: __tmw.Store.db.version, id: __tmw.state.project.id }));
    check(after.mode === 'idb' && after.version === 2 && after.id === rec.id, '旧标签页关闭并刷新后恢复正常：数据库升到版本 2，旧工程可读');
    noErrors(page);
    await ctx.close();
  }

  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
})().catch(async (err) => {
  console.error(err);
  if (browser) await browser.close();
  process.exit(1);
});
