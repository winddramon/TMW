#!/usr/bin/env node
// 可选的视觉回归 / 渲染快照脚本（不属于默认断言套件，不参与 build）。
// 用当前 dist/ 的真实渲染器，把 fixtures.mjs 的相邻棋子和边界场景在不同缩放下渲染成干净的战场 PNG，
// 同时输出布局测量值与阈值边界，便于以后改渲染时对比是否有意外变化。
//
// 用法：
//   node tests/visual/render-scenarios.mjs [输出目录]
// 默认输出到 tests/tmp/visual/。输出目录不存在会自动创建；本脚本不会改工程源码或测试截图。
// 浏览器依赖：Playwright 的 Chromium（npm install && npx playwright install chromium）；
// 也可以通过 node tests/run-selective.mjs --all --render / --changed --render 追加运行。
// 也可以用 TMW_BROWSER 指定本机 Chromium 内核浏览器（如 Edge），用 TMW_PLAYWRIGHT 指定 playwright 模块路径。
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CELL, COLS, ROWS, MAIN_TOKENS, STATE_TOKENS } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TMW_PLAYWRIGHT || 'playwright');
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const dist = resolve(root, 'dist/tabletop-map-workbench.html');
const outDir = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : resolve(root, 'tests/tmp/visual');
const SCALES = [0.3, 0.4, 0.5, 0.6, 0.75, 1, 1.25, 1.5, 2];
const STATE_SCALES = [1, 1.25];
const pct = (s) => String(Math.round(s * 100)).padStart(3, '0');
const version = readFileSync(resolve(root, 'src/version.txt'), 'utf8').replace(/^\uFEFF/, '').trim();

const browser = await chromium.launch(Object.assign({ headless: true }, process.env.TMW_BROWSER ? { executablePath: process.env.TMW_BROWSER } : {}));
const errors = [];
const snapshots = [];
let metrics = null;
let boundaries = null;
let thresholds = null;

async function openApp() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const response = await page.goto(pathToFileURL(dist).href);
  if (!response || !response.ok()) throw new Error('无法打开 ' + dist);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 15000 });
  return page;
}

async function renderAt(page, scale) {
  const out = await page.evaluate(async (scale) => {
    const A = __tmw, R = A.Render;
    R.cam.scale = scale; R.cam.tx = 0; R.cam.ty = 0;
    const plan = R.capturePlan();
    const res = await R.renderCapture(plan);
    return { url: res.canvas.toDataURL('image/png'), w: plan.outW, h: plan.outH };
  }, scale);
  return { buf: Buffer.from(out.url.split(',')[1], 'base64'), w: out.w, h: out.h };
}

try {
  mkdirSync(resolve(outDir, 'main'), { recursive: true });
  mkdirSync(resolve(outDir, 'states'), { recursive: true });

  // 主场景：两排相邻的 1×1 与 2×2 / 3×3 大棋子
  {
    const page = await openApp();
    await page.evaluate(({ tokens, COLS, ROWS, CELL }) => {
      const A = window.__tmw;
      A.actions.setMapSize(COLS, ROWS);
      A.actions.setSceneProp('background', '#2c333e');
      A.actions.updateGrid({ size: CELL, opacity: 0.28 });
      for (const o of tokens) {
        // 显式给出边缘颜色：不跟着默认阵营“无”的灰边走，保持与旧快照可比。
        const t = A.actions.addToken({ name: o.name, abbr: o.abbr, color: o.color, shape: o.shape, borderColor: A.util.shade(o.color, -0.35), x: (o.cx + 1) * CELL, y: o.cy * CELL, sizeCells: o.size || 1 });
        A.actions.updateToken(t.id, 'data', { hpCurrent: o.hp[0], hpMax: o.hp[1] }, '设置生命值');
      }
      A.select(null); A.History.clear(); A.changed();
    }, { tokens: MAIN_TOKENS, COLS, ROWS, CELL });
    for (const s of SCALES) {
      const r = await renderAt(page, s);
      const file = 'main/main-' + pct(s) + '.png';
      writeFileSync(resolve(outDir, file), r.buf);
      snapshots.push({ scene: 'main', scale: s, file, width: r.w, height: r.h });
      console.log('main  ' + pct(s) + '% -> ' + file + ' (' + r.w + '×' + r.h + ')');
    }
    thresholds = await page.evaluate(() => {
      const R = __tmw.Render;
      return {
        TEXT_MIN_SCALE: R.TEXT_MIN_SCALE, BAR_TEXT_MIN_SCALE: R.BAR_TEXT_MIN_SCALE,
        BAR_INSET_RATIO: R.BAR_INSET_RATIO, BAR_DIGIT_GAP: R.BAR_DIGIT_GAP,
        ABBR_NAME_GAP: R.ABBR_NAME_GAP, ABBR_BOTTOM_CLEARANCE: R.ABBR_BOTTOM_CLEARANCE, ABBR_FALLBACK_RATIO: R.ABBR_FALLBACK_RATIO
      };
    });
    // 与界面无关的纯布局测量：以后修改渲染时可拿新输出与旧 metrics.json 做数值回归对比。
    metrics = await page.evaluate((scales) => {
      const A = __tmw, R = A.Render, scene = A.scene(), round = (n) => Math.round(n * 100) / 100;
      return scales.map((scale) => {
        const row = { scale, tokenDiameter: round(64 * scale), items: {} };
        for (const name of ['战士甲', '盾卫', '吟游诗人', '圣骑士', '牧师', '石巨人', '山岭巨人']) {
          const t = scene.tokens.find((x) => x.base.name === name);
          const i = R.insideLayout(scene, t, A.tokenRadius(scene, t), scale, 1 / scale);
          row.items[name] = {
            sizeCells: t.base.sizeCells, shape: t.base.shape,
            name: i.name ? { text: i.name.text, font: round(i.name.fs), top: round(i.name.cy - i.name.fs / 2), bottom: round(i.name.cy + i.name.fs / 2) } : null,
            abbr: i.abbr ? { font: round(i.abbr.fs), originalFont: round(i.abbr.origFs), centerY: round(i.abbr.cy), fallback: i.abbr.fallback } : null,
            bar: i.bar ? {
              width: round(i.bar.bwScreen), height: round(i.bar.bhScreen), inset: round(i.bar.inset),
              topY: round(i.bar.topY), bottomY: round(i.bar.bottomY), digitFont: round(i.bar.fsScreen),
              digits: i.bar.showText ? i.bar.text : null, digitBaselineY: i.bar.showText ? round(i.bar.textYpx) : null
            } : null
          };
        }
        return row;
      });
    }, SCALES);
    boundaries = await page.evaluate(() => {
      const A = __tmw, R = A.Render, scene = A.scene();
      const probe = (name, scale) => {
        const t = scene.tokens.find((x) => x.base.name === name);
        const i = R.insideLayout(scene, t, A.tokenRadius(scene, t), scale, 1 / scale);
        return { name: i.name ? i.name.text : null, abbrFont: i.abbr ? Math.round(i.abbr.fs * 100) / 100 : null, digits: i.bar && i.bar.showText ? i.bar.text : null };
      };
      const out = {};
      for (const s of [0.05, 0.2999, 0.4999, 0.5, 0.7499, 0.75]) out[s] = { small: probe('战士甲', s), downed: probe('盾卫', s), big: probe('山岭巨人', s) };
      return out;
    });
    await page.context().close();
  }

  // 边界场景：长名字、图片棋子、无血条 / 缺当前值 / 大数字 / 死亡 / 濒死
  {
    const page = await openApp();
    const tokenPng = readFileSync(resolve(root, 'tests/assets/token.png')).toString('base64');
    await page.evaluate(async ({ tokens, tokenPng, COLS, ROWS, CELL }) => {
      const A = window.__tmw;
      A.actions.setMapSize(COLS, ROWS);
      A.actions.setSceneProp('background', '#2c333e');
      A.actions.updateGrid({ size: CELL, opacity: 0.28 });
      A.project().assets['as_visual_token'] = { id: 'as_visual_token', name: '斥候', mime: 'image/png', w: 128, h: 128, dataUrl: 'data:image/png;base64,' + tokenPng, kind: 'token' };
      for (const o of tokens) {
        const sz = o.size || 1;
        const t = A.actions.addToken({ name: o.name, abbr: o.abbr, color: o.color, shape: o.shape, borderColor: o.image ? '#ffffff' : A.util.shade(o.color, -0.35), assetId: o.image ? 'as_visual_token' : null, x: (o.col + sz / 2) * CELL, y: (o.row + sz / 2) * CELL, sizeCells: sz });
        if (o.hp[0] !== null || o.hp[1] !== null) A.actions.updateToken(t.id, 'data', { hpCurrent: o.hp[0], hpMax: o.hp[1] }, '设置生命值');
      }
      A.select(null); A.History.clear(); A.changed();
      await A.Render.ensureImagesReady(A.scene());
    }, { tokens: STATE_TOKENS, tokenPng, COLS, ROWS, CELL });
    for (const s of STATE_SCALES) {
      const r = await renderAt(page, s);
      const file = 'states/states-' + pct(s) + '.png';
      writeFileSync(resolve(outDir, file), r.buf);
      snapshots.push({ scene: 'states', scale: s, file, width: r.w, height: r.h });
      console.log('states ' + pct(s) + '% -> ' + file + ' (' + r.w + '×' + r.h + ')');
    }
    await page.context().close();
  }

  const manifest = {
    generatedBy: 'tests/visual/render-scenarios.mjs',
    appVersion: version,
    note: '整场截图的干净战场输出（无界面 / 选中框 / 工具预览）；DPR=1，像素尺寸=704×384×比例四舍五入。',
    source: { cols: COLS, rows: ROWS, cell: CELL, worldWidth: COLS * CELL, worldHeight: ROWS * CELL, scales: SCALES, stateScales: STATE_SCALES },
    thresholds, snapshots, metrics, boundaries
  };
  writeFileSync(resolve(outDir, 'metrics.json'), JSON.stringify(manifest, null, 2));
  console.log('metrics -> ' + relative(root, resolve(outDir, 'metrics.json')).replace(/\\/g, '/'));
  if (errors.length) { console.error('页面错误：', errors); process.exitCode = 1; }
} catch (err) {
  console.error('渲染快照失败：', err && err.stack ? err.stack : err);
  process.exitCode = 1;
} finally {
  await browser.close();
}
