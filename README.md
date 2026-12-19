# 跑团地图工作台

一个单文件、纯前端、离线可用的跑团地图工具，面向主持人单人使用，适合投屏、截图或直播展示。

无需安装或联网：用桌面版 Chrome / Edge 打开 [`dist/tabletop-map-workbench.html`](dist/tabletop-map-workbench.html) 即可使用。

## 功能

- **地图与场景**：导入 / 替换地图、调整网格和场景范围、多场景管理、缩放与平移。
- **形状与地形**：内置形状、自定义形状和 90° 旋转；55 种像素纹理地形与纯色地形，含立体墙体、门窗、家具、陈设和地毯等；可锁定防止误拖动。
- **棋子与角色卡**：纯色 / 图片棋子、吸附与层级；绑定纯文本角色卡，自动识别名字及最大 HP / MP / SP，支持血条、死阈和按角色卡重设。名字贴近棋子内上缘；血条与当前/最大值小字在下缘内侧，条比格子窄、左右和底部留有内缩，数字贴住条上沿。名字低于 50% 隐藏、数字低于 75% 隐藏，棋子内的名字缩写始终显示并自适应中间空档。
- **棋子图片素材库**：左侧"棋子与素材"只保留"纯色指示物""导入棋子图片"快捷按钮和"素材库（N）"入口；素材库弹窗集中展示每条素材的缩略图、名称、尺寸，可按名称筛选、创建棋子、改名或删除，素材再多也不撑高侧栏。
- **棋子数据表与先攻**：数据表高度可上下拖动；直接编辑名称、先攻、生命 / 法力 / 精神的当前与最大值、状态备注；MP / MMP / SP / MSP 四列默认折叠，需要时点"展开 MP / SP 列"查看和编辑；按先攻排序、手动调整顺序、清空先攻值、导出先攻。
- **框选与整组编辑**：选择工具下拖动空白处框选，类型复选框可分别控制是否框选棋子、形状、地形；支持整组移动、创建副本、复制、剪切与粘贴，并支持 Ctrl+Z / Ctrl+Y 撤销重做。
- **测距与距离图**：测距同时显示直线、直角距离和棋盘距离；距离图以当前单选棋子的覆盖格为 0，向外显示至 10 格。直角距离由近到远逐环渐淡、每格标数字；棋盘距离明暗交替、沿中心行列标成十字；画在所有棋子之下，可切换并进入截图。
- **战斗辅助**：战争迷雾、测量、位置指示、名称标签、只截取战场范围的整场截图到剪贴板。
- **其它**：撤销 / 重做、本地自动保存、工程导入 / 导出、快捷键。

## 使用

1. 用浏览器打开 [`dist/tabletop-map-workbench.html`](dist/tabletop-map-workbench.html)。
2. 在左侧新建工程并导入一张地图（PNG / JPG / WebP）。
3. 调整网格，放置形状、地形和棋子，在底部数据表里编辑数据。
4. 用左侧"导出工程"随时备份；刷新页面会自动恢复最近打开的工程。

更完整的使用说明见 [交接文档.md](交接文档.md)。

## 开发

需要 Node.js，无运行时依赖。

```bash
# 修改 src/ 后重新生成单文件产物
node build.mjs
```

修改 `src/version.txt` 或 `src/更新履历.txt` 后同样重新运行 `node build.mjs`，顶栏版本号与更新履历弹窗会一起更新。

### 测试

验收测试使用 Playwright 驱动 Chromium。`tests/acceptance.js` 覆盖完整使用流程和既有功能（含数据表拖动调高、MP / MMP / SP / MSP 四列默认折叠与手动展开、带缩略图和名称筛选的素材库弹窗），`tests/selection.js` 覆盖框选、整组编辑、剪贴板、形状 / 地形锁定和截图裁剪，`tests/distance.js` 覆盖两种棋盘测距与距离图，`tests/token-text.js` 覆盖棋子内移文字布局、名字 / 数字两档阈值、缩写始终显示、血条内缩与截图同规则：

```bash
npm install
npx playwright install chromium

# 全量 753 项
npm run test:all

# 按 git 改动只跑相关套件（没有改动或无法判断时回退全量）
npm run test:changed

# 同时生成可选视觉快照（输出到 tests/tmp/visual/）
npm run test:changed -- --render
```

也可以单独运行某个套件：`npm run test:acceptance`、`npm run test:selection`、`npm run test:distance`、`npm run test:token-text`；`npm test` 等同 `npm run test:all`。测试通过操作真实页面覆盖主要功能，当前四个套件共 753 项断言（528 + 121 + 53 + 51）。

`npm run test:changed` 基于工作区相对 `HEAD` 的改动（含未跟踪文件）选择套件：例如只改 `07-fog.js` 只跑 `acceptance`，改 `tests/visual/` 只跑视觉快照，共享核心 / 构建 / 依赖改动回退全量。更细的映射与用法见 `tests/run-selective.mjs` 顶部注释；也可以用 `node tests/run-selective.mjs --changed --base <ref>` 比较某个提交，或 `--dry-run` 只查看执行计划。测试读取的是构建好的 `dist/`，若 `src/` 比 `dist/` 新，执行器会提示先运行 `npm run build`。运行产生的截图与临时文件都在 `tests/tmp/`（已被 git 忽略）。

可选视觉回归素材在 `tests/visual/`：`fixtures.mjs` 提供相邻棋子与边界状态的固定场景数据，`render-scenarios.mjs` 用当前 `dist/` 输出各缩放比例的战场快照和布局 `metrics.json`，适合改渲染后做像素 / 数值回归或生成演示图。它不属于默认断言套件，用法见[交接文档](交接文档.md)第 7.2 节。

## 目录结构

```text
.
├── dist/tabletop-map-workbench.html   单文件成品
├── src/                               源码（index.html、styles.css、js/、版本与履历）
├── tests/                             验收测试、测试素材与可选视觉快照工具（产物在 tests/tmp/）
├── package.json                       Playwright 版本与测试脚本
├── build.mjs                          构建脚本
├── 交接文档.md                        完整使用与维护说明
└── README.md
```

## 数据与隐私

地图、棋子和工程数据只保存在当前浏览器的 IndexedDB 中（不可用时降级为 localStorage），不会上传到任何服务器。换浏览器、换电脑或清理浏览器数据前，请先使用"导出工程"备份。
