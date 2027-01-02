#!/usr/bin/env node
// 条件验收执行器：按 git 改动（或显式 --files）选择要跑的套件。
//
//   node tests/run-selective.mjs --all                 全量 1855 项（十五个默认套件）
//   node tests/run-selective.mjs --changed             按工作区相对 HEAD 的改动选择套件
//   node tests/run-selective.mjs --changed --base HEAD~1   按相对某个提交的改动选择
//   node tests/run-selective.mjs --changed --render    同时生成可选视觉快照（tests/tmp/visual/）
//   node tests/run-selective.mjs --all --render        全量 + 可选视觉快照
//   node tests/run-selective.mjs --changed --dry-run   只打印计划，不执行
//   node tests/run-selective.mjs --files a.js,b.js --dry-run   按显式文件清单选择（便于查映射）
//
// 选择规则（文件级，保守）：命中独立功能模块只跑覆盖它的套件；共享核心 / 构建 / 配置
// 改动跑全量；文档改动不跑测试；没有改动、没有命中任何规则或出现不认识的改动文件时回退全量。
// 测试读取的是构建好的 dist/；若 src/ 比 dist/ 新，会提示先运行 npm run build。

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(TESTS_DIR);

const SUITES = {
  acceptance: { file: 'tests/acceptance.js', label: '验收主流程与附加验收（615 项）' },
  selection: { file: 'tests/selection.js', label: '框选 / 多选 / 剪贴板 / 锁定 / 快捷键 / 截图裁剪（175 项）' },
  distance: { file: 'tests/distance.js', label: '测距指标与距离图（53 项）' },
  'token-text': { file: 'tests/token-text.js', label: '棋子内移文字 / 血条 / 阈值 / 截图 / 透明度（57 项）' },
  hit: { file: 'tests/hit.js', label: '命中判定 / HIT! · MISS / 回避 / 角色卡最终数值 / 阵营过滤器（101 项）' },
  damage: { file: 'tests/damage.js', label: '伤害判定 / -N · ZERO / 九项抗性与全抗读取 / 忽视抗性 / 右侧三列抗性 / 阵营过滤器 / 伤害队列与处理明细 / 双阶段倍率 / 数据表紧凑列宽（213 项）' },
  pools: { file: 'tests/pools.js', label: '护盾 / 装甲余额、附带抗性、聚合减伤、首条冻结与队列逐条结算、角色卡写入池（127 项）' },
  faction: { file: 'tests/faction.js', label: '阵营 / 阵营设置 / 命中 · 伤害目标过滤器（75 项）' },
  initiator: { file: 'tests/initiator.js', label: '命中 / 伤害发起者、右键发起与命中两行工具条（40 项）' },
  'card-docx': { file: 'tests/card-docx.js', label: '角色卡 DOCX 读取 / 旧版 DOC 另存提示 / 错误分支（22 项）' },
  'card-vehicle': { file: 'tests/card-vehicle.js', label: '载具卡与怪物卡池数值：版本 / 解析 / 绑定 / 重设 / 共享编辑 / 撤销 / 持久化 / 界面提示（30 项）' },
  turns: { file: 'tests/turns.js', label: '回合 / 轮次追踪 / 突袭轮 / 本轮行动标记 / 行内进回合（71 项）' },
  'shape-enhance': { file: 'tests/shape-enhance.js', label: '形状任意旋转 / 纯线条 / 形状文字 / 形状背景图（161 项）' },
  storage: { file: 'tests/storage.js', label: '素材分表 / 增量保存 / 旧存档迁移 / 多标签页 / 失败回滚（64 项）' },
  'storage-cache': { file: 'tests/storage-cache.js', label: '素材缩略图 / 渲染图片缓存淘汰（51 项）' },
  visual: { file: 'tests/visual/render-scenarios.mjs', label: '可选视觉快照（不计入 1855 项）' },
};
const ORDER = ['acceptance', 'selection', 'distance', 'token-text', 'hit', 'damage', 'pools', 'faction', 'initiator', 'card-docx', 'card-vehicle', 'turns', 'shape-enhance', 'storage', 'storage-cache'];
const ALL = ORDER.slice();

// 规则按顺序匹配，第一个命中的生效。suites 为空数组表示已知的非测试改动（文档 / 仓库配置）。
const RULES = [
  { re: /\.md$/i, suites: [], why: '文档（不跑测试）' },
  { re: /^\.gitignore$/, suites: [], why: '仓库配置（不跑测试）' },

  // 独立功能模块：改动只触发覆盖它的套件。
  { re: /^src\/js\/07-fog\.js$/, suites: ['acceptance'], why: '迷雾（acceptance 迷雾 / 撤销段）' },
  { re: /^src\/js\/07-textures\.js$/, suites: ['acceptance'], why: '地形纹理（acceptance 纹理段）' },
  { re: /^src\/js\/03-shapes\.js$/, suites: ['acceptance', 'selection', 'shape-enhance'], why: '形状（acceptance 形状段 + selection 锁定 / 框选 + shape-enhance 旋转 / 文字 / 线条几何）' },
  { re: /^src\/js\/02-grid\.js$/, suites: ['acceptance', 'selection', 'distance', 'shape-enhance'], why: '网格 / 测距（acceptance 网格段 + selection 吸附 + distance 测距 + shape-enhance 吸附对齐）' },
  { re: /^src\/js\/09-tools\.js$/, suites: ['acceptance', 'selection', 'distance', 'hit', 'damage', 'pools', 'faction', 'initiator', 'shape-enhance'], why: '工具系统（acceptance 工具段 + selection 框选 / 整组移动 + distance 拖动测距 + hit 命中范围 + damage / pools 伤害范围与提示 + faction 过滤器默认值 + initiator 发起者保留 / 复位 + shape-enhance 把手 / 线条工具）' },
  { re: /^src\/js\/10-clipboard\.js$/, suites: ['acceptance', 'selection', 'shape-enhance'], why: '整组命令与剪贴板（selection 主体 + acceptance 副本 / 删除段 + shape-enhance 线条放行）' },
  { re: /^src\/js\/12-keys\.js$/, suites: ['acceptance', 'selection', 'shape-enhance'], why: '快捷键（acceptance 快捷键段 + selection 登记 / 弹窗 + shape-enhance 拖动中不撤销）' },
  { re: /^src\/styles\.css$/, suites: ['acceptance', 'selection', 'token-text', 'hit', 'damage', 'pools', 'faction', 'initiator', 'card-vehicle', 'turns', 'shape-enhance'], why: '样式 / 布局（属性栏布局、渲染采样与命中 / 伤害选项条、抗性表格、护盾 / 装甲编辑区、阵营设置弹窗、发起者下拉框、回合控制条与行标记、线条 / 文字面板、卡库载具标记）' },
  { re: /^src\/js\/12-ui\.js$/, suites: ['acceptance', 'selection', 'distance', 'hit', 'damage', 'pools', 'faction', 'initiator', 'card-docx', 'card-vehicle', 'turns', 'shape-enhance'], why: '界面（acceptance 主流程、selection 面板、distance 选项条 / 截图按钮、hit 选项与回避列、damage 面板与抗性列、pools 表格提交与右侧编辑、faction 面板 / 弹窗 / 过滤器、initiator 下拉与右键入口、card-docx 文件导入入口、card-vehicle 绑定 / 编辑对话框与卡库标记、turns 控制条与行标记、shape-enhance 面板与线条库）' },

  // 版本文本只影响 acceptance 的版本 / 履历段。
  { re: /^src\/(version|更新履历)\.txt$/, suites: ['acceptance', 'hit', 'damage', 'pools', 'faction', 'initiator', 'card-docx', 'card-vehicle'], why: '版本号 / 更新履历（acceptance 版本段，hit / damage / pools / faction / initiator / card-docx / card-vehicle 版本检查）' },

  // 跨模块共享核心 / 构建 / 依赖 / 产物：无法排除对其他套件的影响，一律全量。
  { re: /^(build\.mjs|src\/index\.html|package\.json|package-lock\.json)$/, suites: ALL, why: '构建 / 依赖配置（跨套件，全量）' },
  { re: /^src\/js\/(01-util|04-schema|05-history|06-store|08-render|10-actions|11-app)\.js$/, suites: ALL, why: '共享核心（跨套件，全量）' },
  { re: /^src\/js\/11-thumbs\.js$/, suites: ['acceptance', 'storage-cache'], why: '缩略图服务（acceptance 素材库 + storage-cache）' },
  { re: /^dist\//, suites: ALL, why: '构建产物（全量）' },

  // 测试自身：改哪个套件就跑哪个；视觉素材改动跑视觉快照。
  { re: /^tests\/acceptance\.js$/, suites: ['acceptance'], why: '测试脚本自身' },
  { re: /^tests\/selection\.js$/, suites: ['selection'], why: '测试脚本自身' },
  { re: /^tests\/distance\.js$/, suites: ['distance'], why: '测试脚本自身' },
  { re: /^tests\/token-text\.js$/, suites: ['token-text'], why: '测试脚本自身' },
  { re: /^tests\/hit\.js$/, suites: ['hit'], why: '测试脚本自身' },
  { re: /^tests\/damage\.js$/, suites: ['damage'], why: '测试脚本自身' },
  { re: /^tests\/pools\.js$/, suites: ['pools'], why: '测试脚本自身' },
  { re: /^tests\/faction\.js$/, suites: ['faction'], why: '测试脚本自身' },
  { re: /^tests\/initiator\.js$/, suites: ['initiator'], why: '测试脚本自身' },
  { re: /^tests\/card-docx\.js$/, suites: ['card-docx'], why: '测试脚本自身' },
  { re: /^tests\/card-vehicle\.js$/, suites: ['card-vehicle'], why: '测试脚本自身' },
  { re: /^tests\/turns\.js$/, suites: ['turns'], why: '测试脚本自身' },
  { re: /^tests\/shape-enhance\.js$/, suites: ['shape-enhance'], why: '测试脚本自身' },
  { re: /^tests\/storage\.js$/, suites: ['storage'], why: '测试脚本自身' },
  { re: /^tests\/storage-cache\.js$/, suites: ['storage-cache'], why: '测试脚本自身' },
  { re: /^tests\/assets\//, suites: ['acceptance', 'card-vehicle', 'storage', 'storage-cache'], why: '测试夹具（acceptance、card-vehicle、storage、storage-cache 使用）' },
  { re: /^tests\/visual\//, suites: ['visual'], why: '视觉快照工具 / 夹具自身' },
  { re: /^tests\/shots\//, suites: [], why: '旧截图产物（已移出跟踪）' },
  { re: /^tests\/run-selective\.mjs$/, suites: ALL, why: '条件执行器自身（全量复核）' },
];

const EST_MS = { acceptance: 61000, selection: 17000, distance: 9000, 'token-text': 7000, hit: 25000, damage: 32000, pools: 45000, faction: 40000, initiator: 18000, 'card-docx': 18000, 'card-vehicle': 30000, turns: 30000, 'shape-enhance': 25000, storage: 90000, 'storage-cache': 90000, visual: 0 };

function usage() {
  return [
    '用法：node tests/run-selective.mjs <--all | --changed> [选项]',
    '',
    '  --all                 运行十五个默认套件（1855 项）',
    '  --changed             按 git 改动选择套件；默认比较工作区与 HEAD（含未跟踪文件）',
    '  --base <ref>          与 --changed 搭配，比较工作区相对 <ref> 的改动',
    '  --files <a,b,...>     不查 git，直接按给定改动文件列表选择（隐含 --changed）',
    '  --render              追加运行可选视觉快照 tests/visual/render-scenarios.mjs',
    '  --dry-run             只打印选择结果，不实际执行',
    '  -h, --help            显示本帮助',
    '',
    '无改动、无规则命中或出现无法识别的改动文件时自动回退全量。',
  ].join('\n');
}

function failUsage(message) {
  console.error(message + '\n\n' + usage());
  process.exit(2);
}

function parseArgs(argv) {
  const args = { mode: null, base: null, files: null, render: false, dryRun: false, help: false };
  const setMode = (m) => {
    if (args.mode && args.mode !== m) failUsage('--all 与 --changed/--files/--base 不能同时使用');
    args.mode = m;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--all') setMode('all');
    else if (a === '--changed') setMode('changed');
    else if (a === '--render') args.render = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--base') {
      if (i + 1 >= argv.length) failUsage('--base 缺少提交参数');
      args.base = argv[++i]; setMode('changed');
    } else if (a.startsWith('--base=')) { args.base = a.slice(7); setMode('changed'); }
    else if (a === '--files') {
      if (i + 1 >= argv.length) failUsage('--files 缺少文件列表');
      args.files = (args.files || []).concat(argv[++i].split(',')).map(s => s.trim()).filter(Boolean);
      setMode('changed');
    } else if (a.startsWith('--files=')) {
      args.files = (args.files || []).concat(a.slice(8).split(',')).map(s => s.trim()).filter(Boolean);
      setMode('changed');
    } else failUsage('未知参数：' + a);
  }
  return args;
}

function runGit(gitArgs) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false'].concat(gitArgs), {
    cwd: ROOT, encoding: 'utf8', windowsHide: true,
  });
  if (r.error) return { ok: false, error: r.error.message, files: [] };
  if (r.status !== 0) return { ok: false, error: (r.stderr || '').trim() || ('git 退出码 ' + r.status), files: [] };
  return { ok: true, files: (r.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean) };
}

function changedFilesFromGit(base) {
  let diff;
  if (base) {
    diff = runGit(['diff', '--name-only', base]);
    if (!diff.ok) return { ok: false, error: 'git diff --name-only ' + base + ' 失败：' + diff.error };
  } else {
    // 默认：工作区（已暂存 + 未暂存）相对 HEAD。
    diff = runGit(['diff', '--name-only', 'HEAD']);
    if (!diff.ok) return { ok: false, error: 'git diff --name-only HEAD 失败（没有提交或不在 git 仓库？）：' + diff.error };
  }
  // 再加未跟踪且未忽略的文件（已改但尚未 git add 的新文件也要纳入）。
  const untracked = runGit(['ls-files', '--others', '--exclude-standard']);
  if (!untracked.ok) return { ok: false, error: 'git ls-files 失败：' + untracked.error };
  return { ok: true, files: Array.from(new Set(diff.files.concat(untracked.files))) };
}

function selectSuites(changedFiles) {
  const selected = new Set();
  const unknown = [];
  const hits = [];
  for (const file of changedFiles) {
    const rule = RULES.find(r => r.re.test(file));
    if (!rule) { unknown.push(file); continue; }
    for (const s of rule.suites) selected.add(s);
    hits.push({ file, suites: rule.suites, why: rule.why });
  }
  if (unknown.length) {
    return { fallback: '存在无法映射到测试范围的改动文件：' + unknown.join('、'), hits, selected: new Set(ALL) };
  }
  return { fallback: null, hits, selected };
}

function walkFiles(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
}

// 测试读的是 dist/，不是 src/。只提示，不擅自重建（重建由开发者确认后 npm run build）。
function distFreshnessWarning() {
  const distFile = join(ROOT, 'dist', 'tabletop-map-workbench.html');
  if (!existsSync(distFile)) return 'dist/tabletop-map-workbench.html 不存在：请先运行 npm run build';
  const distTime = statSync(distFile).mtimeMs;
  const files = [];
  if (existsSync(join(ROOT, 'src'))) walkFiles(join(ROOT, 'src'), files);
  const buildFile = join(ROOT, 'build.mjs');
  if (existsSync(buildFile)) files.push(buildFile);
  let newest = null;
  for (const f of files) {
    const t = statSync(f).mtimeMs;
    if (t > distTime && (!newest || t > newest.t)) newest = { t, file: f };
  }
  if (!newest) return null;
  return relative(ROOT, newest.file) + ' 比 dist/tabletop-map-workbench.html 新：测试读取的是旧产物，请先运行 npm run build';
}

function formatMs(ms) {
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(usage()); return 0; }
  if (!args.mode) failUsage('需要 --all 或 --changed（或 --files）');

  let changedFiles = null;
  let selection;
  let selectionNote = '';

  if (args.mode === 'all') {
    selection = { fallback: null, hits: [], selected: new Set(ALL) };
    selectionNote = '--all：运行全部十五个默认套件';
  } else {
    if (args.files) {
      changedFiles = Array.from(new Set(args.files));
    } else {
      const got = changedFilesFromGit(args.base);
      if (!got.ok) {
        selection = { fallback: got.error + '；回退全量', hits: [], selected: new Set(ALL) };
        selectionNote = selection.fallback;
      } else changedFiles = got.files;
    }
    if (!selection) {
      if (!changedFiles.length) {
        selection = { fallback: '没有检测到改动（工作区与 HEAD 一致）；回退全量', hits: [], selected: new Set(ALL) };
        selectionNote = selection.fallback;
      } else {
        selection = selectSuites(changedFiles);
        selectionNote = selection.fallback ? '回退全量：' + selection.fallback : '按改动文件选择性运行';
      }
    }
  }

  // 按固定顺序输出；tests/visual 改动会自动带上视觉快照，--render 则总是追加。
  const selectedKeys = ORDER.filter(k => selection.selected.has(k));
  const wantVisual = args.render || selection.selected.has('visual');

  console.log('\n== 条件验收计划 ==');
  if (changedFiles) {
    console.log('改动文件（' + changedFiles.length + '）：');
    for (const f of changedFiles) console.log('  - ' + f);
  }
  if (selection.hits && selection.hits.length) {
    console.log('命中规则：');
    for (const h of selection.hits) {
      console.log('  - ' + h.file + ' → ' + (h.suites.length ? h.suites.join(', ') : '不跑测试') + '（' + h.why + '）');
    }
  }
  console.log('结论：' + selectionNote);
  if (!selectedKeys.length && !wantVisual) {
    console.log('本次没有需要运行的断言套件（仅文档 / 仓库配置改动）。');
    return 0;
  }
  console.log('本次将运行：');
  for (const k of selectedKeys) console.log('  - ' + k + '：' + SUITES[k].label + '（约 ' + formatMs(EST_MS[k]) + '）');
  if (wantVisual) console.log('  - visual：' + SUITES.visual.label + '（写入 tests/tmp/visual/）');
  if (!args.render && selectedKeys.length) console.log('提示：需要生成视觉快照可加 --render。');

  const freshness = distFreshnessWarning();
  if (freshness) console.log('\n[注意] ' + freshness + '\n');

  if (args.dryRun) {
    console.log('\n--dry-run：只打印计划，未执行。');
    return 0;
  }

  const toRun = selectedKeys.concat(wantVisual ? ['visual'] : []);
  const results = [];
  for (const key of toRun) {
    const suite = SUITES[key];
    console.log('\n================ ' + key + ' · ' + suite.file + ' ================');
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [suite.file], {
      cwd: ROOT, stdio: 'inherit', env: process.env, windowsHide: true,
    });
    const ms = Date.now() - t0;
    let status = r.status;
    if (r.error) { console.error('启动失败：' + r.error.message); status = 1; }
    if (status !== 0 && status !== 1 && r.signal) console.error('异常退出：signal=' + r.signal);
    results.push({ key, ok: status === 0, ms, status: status === null ? 1 : status });
    console.log('---------------- ' + key + '：' + (status === 0 ? '通过' : '失败（退出码 ' + status + '）') + '，' + formatMs(ms) + ' ----------------');
  }

  console.log('\n== 汇总 ==');
  for (const r of results) console.log('  ' + (r.ok ? '✓' : '✗') + ' ' + r.key + '  ' + formatMs(r.ms));
  const failed = results.filter(r => !r.ok);
  console.log(failed.length
    ? '\n失败套件（' + failed.length + '）：' + failed.map(r => r.key).join('、')
    : '\n全部所选套件通过（' + results.length + ' 个）。');
  return failed.length ? 1 : 0;
}

process.exitCode = main();
