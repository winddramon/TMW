#!/usr/bin/env node
// 把 src/ 下的模板、样式和脚本合并成单个可离线运行的 HTML。
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
const out = join(root, 'dist', 'tabletop-map-workbench.html');

const html = readFileSync(join(src, 'index.html'), 'utf8');
const css = readFileSync(join(src, 'styles.css'), 'utf8');
// 版本号与更新履历的文本以 src/ 下的文件为准，每次构建时原样内置进单文件 HTML
const version = readFileSync(join(src, 'version.txt'), 'utf8').replace(/^\uFEFF/, '').trim();
const changelog = readFileSync(join(src, '更新履历.txt'), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
if (!version) { console.error('版本号文件为空：src/version.txt'); process.exit(1); }
if (!changelog) { console.error('更新履历文件为空：src/更新履历.txt'); process.exit(1); }
const appInfo = JSON.stringify({ version: version, changelog: changelog })
  .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const escapeHtml = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
const jsDir = join(src, 'js');
const files = readdirSync(jsDir).filter(f => f.endsWith('.js')).sort();
const js = files
  .map(f => '// ---- ' + f + ' ----\n' + readFileSync(join(jsDir, f), 'utf8'))
  .join('\n');
const wrapped = "(function () {\n'use strict';\n" + js.replace(/<\/script/gi, '<\\/script') + '\n})();';

// 语法检查（只解析，不执行）
try { new Function(wrapped); } catch (err) {
  console.error('语法错误：' + err.message);
  process.exit(1);
}

// 一次性替换所有占位符，避免更新履历文本里恰好出现占位符时被二次替换
const parts = { CSS: css, VERSION_TEXT: escapeHtml(version), APP_INFO: appInfo, JS: wrapped };
const result = html.replace(/\/\*__(CSS|VERSION_TEXT|APP_INFO|JS)__\*\//g, function (m, key) { return parts[key]; });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, result);
console.log('built ' + out + ' (v' + version + ', ' + (result.length / 1024).toFixed(1) + ' KB, ' + files.length + ' js files)');
