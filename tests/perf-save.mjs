#!/usr/bin/env node
// 性能对比脚本（不属于默认断言套件，不参与 build）：
// 合成 10.8 / 24.2 / 44.2 / 68.7 / 106.5 MiB 的工程，测量“只改棋子名称 / 数值”后的保存耗时，
// 以及实际写入 projectAssets 的次数；加 --old 时用仓库历史里的 v1.5.4 dist/ 做同机改造前后对比。
//
// 用法：
//   node tests/perf-save.mjs            只测当前 dist/
//   node tests/perf-save.mjs --old      当前 dist/ + v1.5.4 旧产物（git show f7a8943:dist/tabletop-map-workbench.html）
//   node tests/perf-save.mjs --old --ref <commit>   指定旧产物所在的提交
// 浏览器依赖与 tests/visual 相同：Playwright 的 Chromium，或用 TMW_BROWSER 指定本机 Chromium 内核浏览器、
// TMW_PLAYWRIGHT 指定 playwright 模块路径。结果写到 tests/tmp/perf-save.json。
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TMW_PLAYWRIGHT || 'playwright');
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = resolve(root, 'dist/tabletop-map-workbench.html');
const tmp = resolve(root, 'tests/tmp');
mkdirSync(tmp, { recursive: true });

const argv = process.argv.slice(2);
const withOld = argv.includes('--old');
const refIdx = argv.indexOf('--ref');
const oldRef = refIdx >= 0 ? argv[refIdx + 1] : 'f7a8943';
const SIZES = [10.8, 24.2, 44.2, 68.7, 106.5];
const ASSET_COUNT = 30;   // 与真实工程一致：30 个内嵌图片素材约占 97%
const RUNS = 5;

const browser = await chromium.launch(Object.assign({ headless: true }, process.env.TMW_BROWSER ? { executablePath: process.env.TMW_BROWSER } : {}));

async function measure(file, sizeMiB) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(file).href);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 20000 });
  const res = await page.evaluate(async ([sizeMiB, ASSET_COUNT, RUNS]) => {
    const A = __tmw, S = A.Schema, Store = A.Store;
    const total = Math.round(sizeMiB * 1024 * 1024);
    const filler = 'A'.repeat(Math.round(total * 0.97 / ASSET_COUNT));
    const p = S.newProject('性能 ' + sizeMiB + ' MiB');
    for (let i = 0; i < ASSET_COUNT; i++) {
      const id = 'as_perf_' + i;
      p.assets[id] = { id: id, name: '素材' + i, mime: 'image/png', w: 1024, h: 1024, dataUrl: 'data:image/png;base64,' + filler, kind: 'token' };
    }
    await A.openProject(p, { saveLoaded: false });
    const tokens = [];
    for (let i = 0; i < 5; i++) tokens.push(A.actions.addToken({ name: '棋子' + i, x: 64 * (i + 1), y: 64 }));
    const quiet = () => { clearTimeout(A.save.timer); A.save.timer = null; };
    quiet();
    let puts = 0;
    const op = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v) { if (this.name === 'projectAssets') puts++; return op.apply(this, arguments); };
    // 首次保存：旧格式 / 刚合成的工程要把全部素材写进存储
    puts = 0;
    let t0 = performance.now();
    await Store.saveProject(A.project());
    const first = performance.now() - t0;
    const firstPuts = puts;
    // 后续保存：只改棋子名称 / 数值
    const runs = [];
    let full = null;
    for (let i = 0; i < RUNS; i++) {
      A.actions.updateToken(tokens[0].id, 'base', { name: '改名' + i }, '改名');
      A.actions.updateToken(tokens[1].id, 'data', { hpCurrent: i, hpMax: 10 }, '改生命');
      quiet();
      puts = 0;
      t0 = performance.now();
      if (i === RUNS - 1) { await A.flushSave(); full = performance.now() - t0; }   // 含索引更新与状态机的整次自动保存
      else await Store.saveProject(A.project());
      runs.push({ ms: performance.now() - t0, puts: puts });
    }
    IDBObjectStore.prototype.put = op;
    const sorted = runs.map(r => r.ms).sort((a, b) => a - b);
    let rows = null;
    if (Store.mode === 'idb' && Store.db.objectStoreNames.contains('projectAssets')) {
      const tx = Store.db.transaction('projectAssets', 'readonly');
      rows = (await Store._req(tx.objectStore('projectAssets').getAllKeys(Store._range ? Store._range(p.id) : IDBKeyRange.bound([p.id], [p.id, []])))).length;
    }
    return { sizeMiB: sizeMiB, firstSaveMs: first, firstSaveAssetPuts: firstPuts, runs: runs.map(r => +r.ms.toFixed(1)), medianMs: +sorted[Math.floor(sorted.length / 2)].toFixed(1),
      fullFlushMs: full === null ? null : +full.toFixed(1), assetPuts: runs.reduce((n, r) => n + r.puts, 0), assetRows: rows, mode: Store.mode };
  }, [sizeMiB, ASSET_COUNT, RUNS]);
  await context.close();
  if (errors.length) throw new Error('页面错误：' + errors.join(' | '));
  return res;
}

const results = { when: new Date().toISOString(), browser: await browser.version(), current: [], old: [] };
for (const size of SIZES) results.current.push(await measure(dist, size));
console.log('\n== 当前 dist/（只改棋子名称 / 数值后保存） ==');
for (const r of results.current) {
  console.log(`${String(r.sizeMiB).padStart(5)} MiB  首次保存 ${r.firstSaveMs.toFixed(0).padStart(6)} ms（写 ${r.firstSaveAssetPuts} 行）  后续保存中位数 ${String(r.medianMs).padStart(6)} ms  整次自动保存 ${String(r.fullFlushMs).padStart(6)} ms  素材行写入 ${r.assetPuts} 次  素材行数 ${r.assetRows}`);
}
if (withOld) {
  const oldFile = resolve(tmp, 'perf-old.html');
  writeFileSync(oldFile, execFileSync('git', ['-C', root, 'show', oldRef + ':dist/tabletop-map-workbench.html'], { maxBuffer: 64 * 1024 * 1024 }));
  for (const size of SIZES) results.old.push(await measure(oldFile, size));
  console.log(`\n== 改造前（${oldRef} 的 dist/，同机同夹具） ==`);
  for (const r of results.old) console.log(`${String(r.sizeMiB).padStart(5)} MiB  保存中位数 ${String(r.medianMs).padStart(6)} ms  整次自动保存 ${String(r.fullFlushMs).padStart(6)} ms`);
  console.log('\n== 对比（后续保存中位数） ==');
  results.current.forEach((r, i) => {
    const o = results.old[i];
    console.log(`${String(r.sizeMiB).padStart(5)} MiB  ${String(o.medianMs).padStart(6)} ms → ${String(r.medianMs).padStart(6)} ms  （${(o.medianMs / r.medianMs).toFixed(1)} 倍）`);
  });
}
writeFileSync(resolve(tmp, 'perf-save.json'), JSON.stringify(results, null, 2));
console.log('\n结果已写入 tests/tmp/perf-save.json');
await browser.close();
