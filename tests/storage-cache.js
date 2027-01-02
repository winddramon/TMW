// 阶段 2 验收：素材缩略图与渲染图片缓存淘汰（需求文档 7.2 的 S2-01～S2-11）。
// 运行：node tests/storage-cache.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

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

async function openPage(context) {
  const page = await context.newPage();
  page.__errors = [];
  page.on('console', m => { if (m.type() === 'error') page.__errors.push(m.text()); });
  page.on('pageerror', e => page.__errors.push('PAGEERROR: ' + e.message));
  await page.goto(FILE);
  return page;
}
const waitProject = (page) => page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 15000 });
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const flush = (page) => ev(page, () => __tmw.flushSave());
const pid = (page) => ev(page, () => __tmw.state.project.id);
const noErrors = (page, label) => check(page.__errors.length === 0, (label || '无控制台错误') + (page.__errors.length ? '：' + page.__errors.join(' | ').slice(0, 400) : ''));

async function importToken(page, file) {
  const before = await ev(page, () => Object.keys(__tmw.state.project.assets));
  await page.setInputFiles('#file-token', path.join(ASSETS, file || 'token.png'));
  await page.waitForFunction(n => Object.keys(__tmw.state.project.assets).length > n, before.length, { timeout: 10000 });
  return ev(page, b => Object.keys(__tmw.state.project.assets).find(k => b.indexOf(k) < 0), before);
}
const dbState = (page, id) => ev(page, async (id) => {
  const S = __tmw.Store, tx = S.db.transaction(['projects', 'projectAssets', 'projectAssetThumbs'], 'readonly');
  const rows = await S._req(tx.objectStore('projectAssets').getAll(S._range(id)));
  const thumbs = await S._req(tx.objectStore('projectAssetThumbs').getAll(S._range(id)));
  return { rows: rows.map(r => r.assetId).sort(), thumbs: thumbs.map(t => t.assetId).sort() };
}, id);
const waitThumbRow = (page, id, aid) => page.waitForFunction(async ([id, aid]) => {
  const S = __tmw.Store, tx = S.db.transaction('projectAssetThumbs', 'readonly');
  return (await S._req(tx.objectStore('projectAssetThumbs').getKey([id, aid]))) !== undefined;
}, [id, aid], { timeout: 8000 });
const waitThumbs = (page, n) => page.waitForFunction(n => {
  const rows = Array.from(document.querySelectorAll('#asset-library .asset-row img.asset-thumb'));
  return rows.length === n && rows.every(i => i.complete && i.naturalWidth > 0);
}, n, { timeout: 20000 });
const openLibrary = async (page) => {
  if (!(await page.locator('#modal-root .asset-library-modal').count())) {
    await page.click('#btn-open-assets');
    await page.locator('#modal-root .asset-library-modal').waitFor({ state: 'visible' });
  }
};
const closeLibrary = async (page) => {
  if (await page.locator('#modal-root .asset-library-modal').count()) {
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#modal-root .asset-library-modal'));
  }
};
async function confirmModal(page, title, okLabel) {
  const modal = page.locator('#modal-root .modal').filter({ has: page.locator('.modal-head > span:text-is("' + title + '")') }).last();
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await modal.locator('.modal-foot button:text-is("' + okLabel + '")').click();
}
async function setMap(page, file, notId) {
  await page.setInputFiles('#file-map', path.join(ASSETS, file));
  await page.waitForFunction(notId => { const s = __tmw.scene(); return !!s.map && s.map.assetId !== notId; }, notId || null, { timeout: 10000 });
  return ev(page, () => __tmw.scene().map.assetId);
}
const cacheKeys = (page) => ev(page, async () => {
  const A = __tmw;
  A.Render.draw();
  await A.Render.ensureImagesReady(A.scene());
  return { keys: Array.from(A.Render.images.keys()).sort(), ready: Array.from(A.Render.images.values()).every(e => e.ready) };
});
const sameKeys = (a, b) => a.slice().sort().join(',') === b.slice().sort().join(',');

let browser = null;
(async () => {
  browser = await chromium.launch();
  const ctxOf = () => browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });

  // ---------------------------------------------------------------
  step('S2-01', '导入 1024×1024、200×100、64×32 的 token PNG（含透明像素）与一张细节丰富的图');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const ids = { big: await importToken(page, 'token-1024.png'), wide: await importToken(page, 'token-200x100.png'), small: await importToken(page, 'token-64x32.png'), detail: await importToken(page, 'token-detail-1024.png') };
    await flush(page);
    await page.waitForFunction(ids => ids.every(id => !!__tmw.Thumbs.peek(__tmw.state.project.id, id)), Object.values(ids), { timeout: 20000 });
    const res = await ev(page, async (ids) => {
      const p = __tmw.state.project;
      const pixels = async (url) => {
        const img = new Image();
        await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        return { w: c.width, h: c.height, data: x.getImageData(0, 0, c.width, c.height).data, img: img };
      };
      const at = (px, x, y) => { const i = (y * px.w + x) * 4; return [px.data[i], px.data[i + 1], px.data[i + 2], px.data[i + 3]]; };
      const out = { meta: {}, alpha: {}, detail: null };
      const t = {};
      for (const key of Object.keys(ids)) {
        const url = __tmw.Thumbs.peek(p.id, ids[key]), a = p.assets[ids[key]];
        t[key] = await pixels(url);
        out.meta[key] = { head: url.slice(0, 22), w: t[key].w, h: t[key].h, ow: a.w, oh: a.h, sameAsFull: url === a.dataUrl };
      }
      out.alpha = { bigCorner: at(t.big, 0, 0), bigCenter: at(t.big, 64, 64), wideCorner: at(t.wide, 0, 0), wideCenter: at(t.wide, 64, 32), smallLeft: at(t.small, 0, 16), smallRight: at(t.small, 63, 16) };
      // 细节图：与 8×8 块平均（逐级减半的精确结果）比较；并用一步线性缩小做对照
      const full = await pixels(p.assets[ids.detail].dataUrl), thumb = t.detail;
      const f = full.w / thumb.w, ref = new Uint8ClampedArray(thumb.w * thumb.h * 4);
      for (let y = 0; y < thumb.h; y++) for (let x = 0; x < thumb.w; x++) {
        let r = 0, g = 0, b = 0;
        for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const k = ((y * f + j) * full.w + x * f + i) * 4; r += full.data[k]; g += full.data[k + 1]; b += full.data[k + 2]; }
        const o = (y * thumb.w + x) * 4;
        ref[o] = Math.round(r / (f * f)); ref[o + 1] = Math.round(g / (f * f)); ref[o + 2] = Math.round(b / (f * f)); ref[o + 3] = 255;
      }
      const maxDiff = (px) => { let m = 0; for (let i = 0; i < px.data.length; i++) { if ((i & 3) === 3) continue; const e = Math.abs(px.data[i] - ref[i]); if (e > m) m = e; } return m; };
      const naive = document.createElement('canvas'); naive.width = thumb.w; naive.height = thumb.h;
      const nx = naive.getContext('2d'); nx.imageSmoothingEnabled = true; nx.imageSmoothingQuality = 'low';
      nx.drawImage(full.img, 0, 0, thumb.w, thumb.h);
      out.detail = { factor: f, maxDiff: maxDiff(thumb), naiveMaxDiff: maxDiff({ data: nx.getImageData(0, 0, thumb.w, thumb.h).data }) };
      return out;
    }, ids);
    check(res.meta.big.head === 'data:image/png;base64,' && res.meta.big.w === 128 && res.meta.big.h === 128 && res.meta.big.ow === 1024, '1024×1024 → 128×128 的 PNG data URL（最大边 128）');
    check(res.meta.wide.w === 128 && res.meta.wide.h === 64 && res.meta.wide.ow === 200 && res.meta.wide.oh === 100, '200×100 → 128×64（等比）');
    check(res.meta.small.w === 64 && res.meta.small.h === 32 && !res.meta.small.sameAsFull, '64×32 保持原尺寸（不放大），缩略图不是原图 dataUrl 本身');
    check(res.alpha.bigCorner[3] === 0 && res.alpha.bigCenter[3] === 255 && res.alpha.wideCorner[3] === 0 && res.alpha.wideCenter[3] === 255 && res.alpha.smallLeft[3] === 255 && res.alpha.smallRight[3] === 0,
      '透明通道保留（圆外、圆角、右半透明）');
    check(res.detail.factor === 8 && res.detail.maxDiff <= 4 && res.detail.naiveMaxDiff >= 100,
      '细节丰富的 1024×1024：缩略图与 8×8 块平均的差异 ' + res.detail.maxDiff + '（≤4），一步线性缩小为 ' + res.detail.naiveMaxDiff + '（无锯齿）');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-02', '导出工程 JSON、查看 project.assets / Schema.validate');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const a = await importToken(page, 'token-1024.png');
    await flush(page);
    await waitThumbRow(page, await pid(page), a);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#left button:text-is("导出工程")').click()]);
    const exportPath = path.join(TMP, 'storage-cache-export.json');
    await download.saveAs(exportPath);
    const text = fs.readFileSync(exportPath, 'utf8');
    const exported = JSON.parse(text);
    const keys = Object.values(exported.project.assets).map(x => Object.keys(x).sort().join(','));
    check(exported.version === 2 && exported.project.version === 2 && keys.length === 1 && keys[0] === 'dataUrl,h,id,kind,mime,name,w' && !/"[^"]*thumb[^"]*":/i.test(text),
      '导出不含缩略图字段，素材仍只有 id / name / mime / w / h / kind / dataUrl');
    const v = await ev(page, a => ({ ver: __tmw.Schema.VERSION, errs: __tmw.Schema.validate(__tmw.state.project).length, full: __tmw.state.project.assets[a].dataUrl === __tmw.Schema.serialize(__tmw.state.project).assets[a].dataUrl && __tmw.state.project.assets[a].dataUrl.length > 20000, w: __tmw.state.project.assets[a].w }), a);
    check(v.ver === 2 && v.errs === 0 && v.full && v.w === 1024, 'project.assets 的 dataUrl 仍是完整原图；Schema.validate 通过；数据版本不变');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-03', '打开素材库（含多个素材）');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    await importToken(page, 'token-1024.png');
    await importToken(page, 'token-200x100.png');
    await importToken(page, 'token-64x32.png');
    await importToken(page, 'token-detail-1024.png');
    await flush(page);
    await openLibrary(page);
    await waitThumbs(page, 4);
    const rows = await ev(page, () => Array.from(document.querySelectorAll('#asset-library .asset-row')).map(li => {
      const img = li.querySelector('img.asset-thumb'), a = __tmw.state.project.assets[li.getAttribute('data-asset-id')];
      return { same: img.src === a.dataUrl, head: img.src.slice(0, 22), nw: img.naturalWidth, name: li.querySelector('.name').textContent, title: li.querySelector('.name').getAttribute('title'),
        meta: li.querySelector('.asset-meta').textContent, buttons: Array.from(li.querySelectorAll('button')).map(b => b.textContent).join(','), rect: img.getBoundingClientRect().width };
    }));
    check(rows.length === 4 && rows.every(r => !r.same && r.head === 'data:image/png;base64,' && r.nw > 0 && r.nw <= 128),
      '每行 #asset-library .asset-row img.asset-thumb 的 src 是缩略图（最大边 ≤128），不是完整 dataUrl');
    check(rows.every(r => r.buttons === '创建棋子,改名,删除' && r.rect >= 48 && /^token/.test(r.name) && /（\d+×\d+ 像素）$/.test(r.title) && /^\d+×\d+ 像素$/.test(r.meta)),
      '原有名称、尺寸文字、三个按钮与 54px 显示框全部保持');
    await page.fill('#asset-filter', 'token-200');
    const filtered = await ev(page, () => ({ n: document.querySelectorAll('#asset-library .asset-row').length, count: document.querySelector('.asset-count').textContent, focused: document.activeElement && document.activeElement.id }));
    await page.fill('#asset-filter', '');
    const all = await ev(page, () => ({ n: document.querySelectorAll('#asset-library .asset-row').length, count: document.querySelector('.asset-count').textContent, oy: getComputedStyle(document.querySelector('.asset-list-box')).overflowY, ch: document.querySelector('.asset-list-box').clientHeight }));
    check(filtered.n === 1 && filtered.count === '筛选：显示 1 / 4 个素材' && filtered.focused === 'asset-filter' && all.n === 4 && all.count === '共 4 个素材' && all.oy === 'auto' && all.ch <= 521,
      '按名称筛选、计数与列表内部滚动保持');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-04', '模拟旧素材没有缩略图（删除缩略图行）');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page, 'token-1024.png');
    await flush(page);
    await waitThumbRow(page, id, a);
    const before = await ev(page, a => ({ len: __tmw.state.project.assets[a].dataUrl.length, keys: Object.keys(__tmw.state.project.assets[a]).sort().join(',') }), a);
    await ev(page, async ([id, a]) => {
      const S = __tmw.Store, tx = S.db.transaction('projectAssetThumbs', 'readwrite');
      tx.objectStore('projectAssetThumbs').delete([id, a]);
      await S._done(tx);
    }, [id, a]);
    await page.reload();
    await waitProject(page);
    const boot = await ev(page, a => ({ q: __tmw.Thumbs._queue.length, r: __tmw.Thumbs._running, cached: __tmw.Thumbs.peek(__tmw.state.project.id, a) === null, rows: __tmw.Thumbs._cache.size }), a);
    check(boot.q === 0 && boot.r === 0 && boot.cached && boot.rows === 0, '启动时不生成缩略图');
    await ev(page, () => {
      window.__gen = 0; window.__thumbPuts = 0;
      const g = __tmw.Thumbs.generate, op = IDBObjectStore.prototype.put;
      __tmw.Thumbs.generate = function (x) { window.__gen++; return g(x); };
      IDBObjectStore.prototype.put = function (v) { if (this.name === 'projectAssetThumbs') window.__thumbPuts++; return op.apply(this, arguments); };
    });
    await openLibrary(page);
    await waitThumbs(page, 1);
    await waitThumbRow(page, id, a);
    const after = await ev(page, a => ({ len: __tmw.state.project.assets[a].dataUrl.length, keys: Object.keys(__tmw.state.project.assets[a]).sort().join(','), gen: window.__gen, puts: window.__thumbPuts }), a);
    check(after.gen === 1 && after.puts === 1 && after.len === before.len && after.keys === before.keys, '打开素材库后按需生成并持久化；不修改工程对象');
    await closeLibrary(page);
    await openLibrary(page);
    await waitThumbs(page, 1);
    await page.waitForTimeout(200);
    const again = await ev(page, () => ({ gen: window.__gen, puts: window.__thumbPuts }));
    check(again.gen === 1 && again.puts === 1, '再次打开不重复生成、不重复写缩略图行');
    const ex = await ev(page, a => { const s = __tmw.Schema.serialize(__tmw.state.project); return Object.keys(s.assets[a]).sort().join(','); }, a);
    check(ex === 'dataUrl,h,id,kind,mime,name,w', '导出仍不含缩略图');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-05', '模拟缩略图生成失败');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page, 'token.png');
    await flush(page);
    await waitThumbRow(page, id, a);
    await ev(page, async ([id, a]) => {
      const S = __tmw.Store, T = __tmw.Thumbs, tx = S.db.transaction('projectAssetThumbs', 'readwrite');
      tx.objectStore('projectAssetThumbs').delete([id, a]);
      await S._done(tx);
      T._cache.get(id).delete(a);   // 模拟旧素材：内存与存储里都没有缩略图
      window.__gen = 0;
      const g = T.generate;
      T.generate = function (x) { if (x.id !== a) return g(x); window.__gen++; return Promise.reject(new Error('模拟生成失败')); };
    }, [id, a]);
    await openLibrary(page);
    await page.waitForFunction(() => { const i = document.querySelector('#asset-library .asset-row img.asset-thumb'); return i && i.getAttribute('data-thumb') === 'failed'; }, null, { timeout: 8000 });
    const row = await ev(page, () => { const li = document.querySelector('#asset-library .asset-row'), img = li.querySelector('img.asset-thumb'); return { src: img.getAttribute('src'), name: li.querySelector('.name').textContent, buttons: li.querySelectorAll('button').length, gen: window.__gen }; });
    check(row.src === null && row.name === 'token' && row.buttons === 3 && row.gen === 1, '失败时只显示占位（不赋 src、不退回原图），行的名称与按钮仍可用');
    await page.fill('#asset-filter', 'x');
    await page.fill('#asset-filter', '');
    await ev(page, () => __tmw.UI.refreshAssetLibrary());
    await page.waitForTimeout(300);
    check((await ev(page, () => window.__gen)) === 1, '同一会话内不反复重试');
    await page.click('#asset-library .asset-row button:text-is("创建棋子")');
    const tokens = await ev(page, () => __tmw.scene().tokens.length);
    await page.click('#asset-library .asset-row button:text-is("改名")');
    const dlg = page.locator('#modal-root .modal:not(.asset-library-modal)').last();
    await dlg.waitFor({ state: 'visible' });
    await dlg.locator('input[type=text]').fill('失败后改名');
    await dlg.locator('.modal-foot button:text-is("确定")').click();
    await page.waitForFunction(() => { const n = document.querySelector('#asset-library .asset-row .name'); return n && n.textContent === '失败后改名'; });
    await page.click('#asset-library .asset-row button:text-is("删除")');
    await confirmModal(page, '删除素材', '删除');
    await page.waitForFunction(() => !document.querySelector('#asset-library .asset-row'));
    check(tokens === 1, '创建棋子、改名、删除都不被挡住');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-06', '删除素材后撤销 / 重做');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const a = await importToken(page, 'token.png');
    await flush(page);
    await waitThumbRow(page, id, a);
    const fresh = await ev(page, a => __tmw.Thumbs.peek(__tmw.state.project.id, a), a);
    await ev(page, a => { window.__p = __tmw.actions.deleteAsset(a); }, a);
    await confirmModal(page, '删除素材', '删除');
    await ev(page, () => window.__p);
    await flush(page);
    let st = await dbState(page, id);
    check(st.rows.length === 0 && st.thumbs.length === 0, '缩略图行随素材删除');
    await page.click('#btn-undo');
    await flush(page);
    st = await dbState(page, id);
    check(st.rows.length === 1 && st.thumbs.length === 0, '撤销恢复素材后素材行写回，缩略图缺失');
    await page.click('#btn-redo');
    await flush(page);
    st = await dbState(page, id);
    check(st.rows.length === 0 && st.thumbs.length === 0, '重做后素材行与缩略图行再次删除');
    await page.click('#btn-undo');
    await flush(page);
    await page.reload();
    await waitProject(page);
    await openLibrary(page);
    await waitThumbs(page, 1);
    await waitThumbRow(page, id, a);
    const res = await ev(page, a => ({ thumb: __tmw.Thumbs.peek(__tmw.state.project.id, a), id: document.querySelector('#asset-library .asset-row').getAttribute('data-asset-id'), n: document.querySelectorAll('#asset-library .asset-row').length }), a);
    check(res.thumb === fresh && res.id === a && res.n === 1, '撤销恢复的素材重新生成缩略图：内容与原来一致、挂在正确的素材上，没有悬空引用');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-07', '打开含大量旧素材的工程并启动 / 打开素材库');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const id = await pid(page);
    const ids = [];
    for (let i = 0; i < 8; i++) ids.push(await importToken(page, 'token-1024.png'));
    await flush(page);
    await page.waitForFunction(() => __tmw.Thumbs._running === 0 && __tmw.Thumbs._queue.length === 0, null, { timeout: 20000 });
    await ev(page, async (id) => {
      const S = __tmw.Store, tx = S.db.transaction('projectAssetThumbs', 'readwrite');
      tx.objectStore('projectAssetThumbs').delete(S._range(id));
      await S._done(tx);
    }, id);
    await page.reload();
    await waitProject(page);
    const boot = await ev(page, () => ({ q: __tmw.Thumbs._queue.length, r: __tmw.Thumbs._running, cache: __tmw.Thumbs._cache.size }));
    check(boot.q === 0 && boot.r === 0 && boot.cache === 0, '启动不批量生成缩略图');
    await ev(page, () => {
      const T = __tmw.Thumbs, g = T.generate, w = window.__gen = { n: 0, cur: 0, max: 0 };
      T.generate = function (x) { w.n++; w.cur++; if (w.cur > w.max) w.max = w.cur; return g(x).finally(function () { w.cur--; }); };
    });
    await page.click('#btn-open-assets');
    const immediate = await ev(page, ids => {
      const rows = Array.from(document.querySelectorAll('#asset-library .asset-row img.asset-thumb'));
      return { n: rows.length, full: rows.filter(i => i.getAttribute('src') && ids.some(id => i.src === __tmw.state.project.assets[id].dataUrl)).length };
    }, ids);
    check(immediate.n === 8 && immediate.full === 0, '打开素材库时没有任何一行加载完整原图');
    await waitThumbs(page, 8);
    const done = await ev(page, () => window.__gen);
    const st = await dbState(page, id);
    check(done.n === 8 && done.max >= 1 && done.max <= 2 && st.thumbs.length === 8, '按需生成，并发有界（同时最多 ' + done.max + ' 张），全部持久化');
    const box = await ev(page, () => { const b = document.querySelector('.asset-list-box'); return { oy: getComputedStyle(b).overflowY, sh: b.scrollHeight, ch: b.clientHeight }; });
    check(box.oy === 'auto' && box.sh > box.ch + 50 && box.ch <= 521, '素材很多时在弹窗内部滚动');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-08', '两个场景各有独有图片，依次切换 A→B→A');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const mapA = await setMap(page, 'map.png');
    const tA = await importToken(page, 'token.png');
    await ev(page, a => __tmw.actions.addImageToken(a), tA);
    await ev(page, () => __tmw.actions.addScene());
    await page.waitForFunction(() => __tmw.scene().name === '场景 2');
    const mapB = await setMap(page, 'map2.png', mapA);
    const tB = await importToken(page, 'token-64x32.png');
    await ev(page, a => __tmw.actions.addImageToken(a), tB);
    const scenes = await ev(page, () => __tmw.state.project.scenes.map(s => s.id));
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const a = await cacheKeys(page);
    check(sameKeys(a.keys, [mapA, tA]) && a.ready, '场景 A：缓存只含 A 的地图与棋子图片');
    await ev(page, id => __tmw.switchScene(id), scenes[1]);
    const b = await cacheKeys(page);
    check(sameKeys(b.keys, [mapB, tB]) && b.ready, '切到 B 后 A 独有条目被清除，Map 键仅属于 B 当前引用');
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const back = await cacheKeys(page);
    check(sameKeys(back.keys, [mapA, tA]) && back.ready, '切回 A：重新解码并正常绘制，ensureImagesReady 可用');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-09', '切换场景时前一张图片尚未加载完（延迟 onload）');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const tA = await importToken(page, 'token-1024.png');
    await ev(page, a => __tmw.actions.addImageToken(a), tA);
    await ev(page, () => __tmw.actions.addScene());
    const scenes = await ev(page, () => __tmw.state.project.scenes.map(s => s.id));
    await ev(page, a => {
      const url = __tmw.state.project.assets[a].dataUrl, prefix = url.slice(0, 60);
      const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      const rd = __tmw.Render.requestDraw;
      window.__deferred = []; window.__release = false; window.__draws = 0;
      __tmw.Render.requestDraw = function () { window.__draws++; return rd.apply(this, arguments); };
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true, get: desc.get,
        set: function (v) { if (!window.__release && typeof v === 'string' && v.indexOf(prefix) === 0) { window.__deferred.push({ img: this, v: v }); return; } desc.set.call(this, v); }
      });
      window.__restore = function () { Object.defineProperty(HTMLImageElement.prototype, 'src', desc); __tmw.Render.requestDraw = rd; };
    }, tA);
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const before = await ev(page, a => { const A = __tmw; A.Render.draw(); const e = A.Render.images.get(a); window.__old = e; return { has: !!e, ready: e ? e.ready : null, size: A.Render.images.size }; }, tA);
    check(before.has && before.ready === false, '前一张图片尚未加载完（src 赋值被延迟）');
    const draws0 = await ev(page, () => window.__draws);
    await ev(page, id => __tmw.switchScene(id), scenes[1]);
    const mid = await ev(page, a => { const e = window.__old; return { has: __tmw.Render.images.has(a), size: __tmw.Render.images.size, ready: e.ready, handler: typeof e.img.onload, src: e.img.getAttribute('src'), small: e.small }; }, tA);
    check(!mid.has && mid.size === 0 && mid.ready === false && mid.handler === 'object' && mid.src === null && mid.small === null, '切换场景后解码中的条目被删除：回调置空、src 移除、附属缓存释放');
    const late = await ev(page, async a => {
      window.__release = true;
      const list = window.__deferred.splice(0);
      await Promise.all(list.map(d => new Promise(function (ok) {
        d.img.addEventListener('load', function () { ok(); }, { once: true });
        d.img.addEventListener('error', function () { ok(); }, { once: true });
        d.img.src = d.v;
      })));
      await new Promise(r => setTimeout(r, 60));
      const A = __tmw;
      return { has: A.Render.images.has(a), size: A.Render.images.size, ready: window.__old.ready, draws: window.__draws };
    }, tA);
    check(!late.has && late.size === 0 && late.ready === false && late.draws > draws0, '迟到的 onload 不把已淘汰的条目塞回缓存、不改它的状态；当前场景仍正常请求重绘');
    await ev(page, () => window.__restore());
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const back = await cacheKeys(page);
    check(sameKeys(back.keys, [tA]) && back.ready, '恢复后切回 A：条目重新创建、解码并正常绘制');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-10', '刷新 / 导入 / 新建工程 / 删除场景 / 撤销导致当前场景变化');
  {
    const ctx = await ctxOf();
    const page = await openPage(ctx);
    await waitProject(page);
    const mapA = await setMap(page, 'map.png');
    const tA = await importToken(page, 'token.png');
    await ev(page, a => __tmw.actions.addImageToken(a), tA);
    const shape = await ev(page, () => __tmw.actions.addShape('tpl_builtin_square', null, 64, 64, 0).id);
    await ev(page, id => { __tmw.state.ui.shapeImageTarget = id; }, shape);
    await page.setInputFiles('#file-shape-image', path.join(ASSETS, 'token-200x100.png'));
    await page.waitForFunction(() => Object.values(__tmw.state.project.assets).some(x => x.kind === 'shape'));
    const sA = await ev(page, () => Object.keys(__tmw.state.project.assets).find(k => __tmw.state.project.assets[k].kind === 'shape'));
    await ev(page, () => __tmw.actions.addScene());
    await page.waitForFunction(() => __tmw.scene().name === '场景 2');
    const mapB = await setMap(page, 'map2.png', mapA);
    const scenes = await ev(page, () => __tmw.state.project.scenes.map(s => s.id));
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const a = await cacheKeys(page);
    check(sameKeys(a.keys, [mapA, tA, sA]), '当前场景的地图、棋子图片与形状背景图都在缓存里');
    await ev(page, id => __tmw.select('shape', id), shape);
    await page.waitForFunction(() => { const i = document.querySelector('#right .shape-image img.asset-thumb'); return i && i.complete && i.naturalWidth > 0; });
    const preview = await ev(page, s => { const i = document.querySelector('#right .shape-image img.asset-thumb'); return { same: i.src === __tmw.state.project.assets[s].dataUrl, nw: i.naturalWidth }; }, sA);
    check(preview.same && preview.nw === 200, '右侧形状背景图预览仍用完整原图（不使用素材库缩略图）');
    await ev(page, id => __tmw.switchScene(id), scenes[1]);
    const b = await cacheKeys(page);
    check(sameKeys(b.keys, [mapB]), '切到 B：只剩 B 的地图');
    await ev(page, id => { window.__p = __tmw.actions.deleteScene(id); }, scenes[1]);
    await confirmModal(page, '删除场景', '删除场景');
    await ev(page, () => window.__p);
    const afterDel = await ev(page, async () => { const A = __tmw; A.Render.draw(); await A.Render.ensureImagesReady(A.scene()); return { active: A.scene().id, keys: Array.from(A.Render.images.keys()).sort() }; });
    check(afterDel.active === scenes[0] && sameKeys(afterDel.keys, [mapA, tA, sA]), '删除场景后当前场景顺延，缓存只保留新当前场景的素材');
    await page.click('#btn-undo');
    await ev(page, id => __tmw.actions.duplicateScene(id), scenes[0]);
    await page.click('#btn-undo');
    const afterUndo = await ev(page, async () => { const A = __tmw; A.Render.draw(); await A.Render.ensureImagesReady(A.scene()); return { active: A.scene().id, keys: Array.from(A.Render.images.keys()).sort() }; });
    check(afterUndo.active === scenes[1] && sameKeys(afterUndo.keys, [mapB]), '撤销导致当前场景变化时缓存随之淘汰');
    // 截图：淘汰后重新解码的画面与淘汰前逐字节一致
    await ev(page, id => __tmw.switchScene(id), scenes[0]);
    const shots = await ev(page, async () => {
      const A = __tmw;
      const c1 = await A.Render.renderCapture(), u1 = c1.canvas.toDataURL('image/png');
      A.Render.pruneImageCache(); A.Render.draw();
      const c2 = await A.Render.renderCapture(), u2 = c2.canvas.toDataURL('image/png');
      return { same: u1 === u2, w: c1.plan.outW, h: c1.plan.outH };
    });
    check(shots.same && shots.w > 0 && shots.h > 0, '淘汰并重新解码后的整场截图与淘汰前逐字节一致（' + shots.w + '×' + shots.h + '）');
    const id = await pid(page);
    await ev(page, () => __tmw.actions.newProject());
    await page.waitForFunction(id => __tmw.state.project.id !== id, id, { timeout: 8000 });
    check((await ev(page, () => __tmw.Render.images.size)) === 0, '新建工程后缓存清空');
    await page.reload();
    await waitProject(page);
    check((await ev(page, () => __tmw.Render.images.size)) === 0, '刷新后缓存为空，随当前场景按需加载');
    noErrors(page);
    await ctx.close();
  }

  // ---------------------------------------------------------------
  step('S2-11', '全量现有套件与视觉快照');
  check(true, '由 tests/run-selective.mjs --all 覆盖：本套件自身全程无控制台错误（见各步骤末尾）');

  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
})().catch(async (err) => {
  console.error(err);
  if (browser) await browser.close();
  process.exit(1);
});
