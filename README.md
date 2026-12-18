# 跑团地图工作台

一个单文件、纯前端、离线可用的跑团地图工具，面向主持人单人使用，适合投屏、截图或直播展示。

无需安装或联网：用桌面版 Chrome / Edge 打开 [`dist/tabletop-map-workbench.html`](dist/tabletop-map-workbench.html) 即可使用。

## 功能

- **地图与场景**：导入 / 替换地图、调整网格和场景范围、多场景管理、缩放与平移。
- **形状与地形**：内置形状、自定义形状和 90° 旋转；55 种像素纹理地形与纯色地形，含立体墙体、门窗、家具、陈设和地毯等；可锁定防止误拖动。
- **棋子与角色卡**：纯色 / 图片棋子、吸附与层级；绑定纯文本角色卡，自动识别名字及最大 HP / MP / SP，支持血条、死阈和按角色卡重设。血条旁用小字显示当前/最大值，可选放在血条上方或下方；数字在缩放低于 50% 时隐藏，名字标签和缩写低于 30% 时隐藏。
- **棋子数据表与先攻**：直接编辑名称、先攻、生命 / 法力 / 精神的当前与最大值、状态备注；按先攻排序、手动调整顺序、清空先攻值、导出先攻。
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

验收测试使用 Playwright 驱动 Chromium。`tests/acceptance.js` 覆盖完整使用流程和既有功能，`tests/selection.js` 覆盖框选、整组编辑、剪贴板、形状 / 地形锁定和截图裁剪，`tests/distance.js` 覆盖两种棋盘测距与距离图，`tests/token-text.js` 覆盖血条数字、位置选项和低缩放文字隐藏：

```bash
npm install --no-save playwright
npx playwright install chromium
node tests/acceptance.js
node tests/selection.js
node tests/distance.js
node tests/token-text.js
```

测试通过操作真实页面覆盖主要功能，当前四个套件共 691 项断言（488 + 121 + 53 + 29）。

## 目录结构

```text
.
├── dist/tabletop-map-workbench.html   单文件成品
├── src/                               源码（index.html、styles.css、js/、版本与履历）
├── tests/                             验收测试、测试素材与截图
├── build.mjs                          构建脚本
├── 交接文档.md                        完整使用与维护说明
└── README.md
```

## 数据与隐私

地图、棋子和工程数据只保存在当前浏览器的 IndexedDB 中（不可用时降级为 localStorage），不会上传到任何服务器。换浏览器、换电脑或清理浏览器数据前，请先使用"导出工程"备份。
