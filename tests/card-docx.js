// 1.3.3 专项验收：DOCX 角色卡读取、旧版 DOC 另存提示与错误分支。
const { chromium } = require('playwright');
const path = require('path');
const zlib = require('zlib');

const FILE = 'file://' + path.resolve(__dirname, '../dist/tabletop-map-workbench.html');

let passed = 0;
const check = (cond, msg) => {
  if (!cond) throw new Error('断言失败：' + msg);
  passed++;
  console.log('  ✓ ' + msg);
};
const step = (msg) => console.log('\n' + msg);

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}
// 生成最小合法 ZIP；entries 的 method 省略时用 deflate（8），0 表示存储。
function zip(entries, comment) {
  const locals = [], centrals = [];
  let offset = 0;
  const commentBytes = Buffer.from(comment || '', 'utf8');
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.method === 0 ? 0 : 8;
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const checksum = crc32(raw);
    const flags = 0x0800 | (entry.encrypted ? 1 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(commentBytes.length, 20);
  return Buffer.concat(locals.concat([directory, eocd, commentBytes]));
}
function documentXml(body) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + body + '</w:body></w:document>';
}
function docx(body, opts) {
  const o = opts || {};
  const entries = [
    {name: '[Content_Types].xml', data: '<Types/>'},
    {name: 'word/document.xml.bak', data: documentXml('<w:p><w:r><w:t>不应读取的备份</w:t></w:r></w:p>')},
    {name: 'word/styles.xml', data: '<w:styles><w:t>不应读取的样式</w:t></w:styles>'},
    {name: 'word/document.xml', data: documentXml(body), method: o.method, encrypted: o.encrypted},
  ];
  if (o.noBody) entries.pop();
  return zip(entries, o.comment);
}

let browser = null;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const btn = (scope, text) => page.locator(scope + ' button:text-is("' + text + '")');
  const cardText = () => page.locator('#modal-root .card-bind-text').inputValue();
  const clearToasts = () => ev(() => { document.getElementById('toast-root').replaceChildren(); });
  const waitToast = (part) => page.waitForFunction(part => {
    const root = document.getElementById('toast-root');
    return !!root && root.innerText.includes(part);
  }, part);
  const readWord = (buffer, name) => ev(async o => {
    const bin = atob(o.b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    try { return {ok: true, text: await __tmw.UI.readWordCard(new File([bytes], o.name))}; }
    catch (err) { return {ok: false, message: err && err.message}; }
  }, {b64: buffer.toString('base64'), name: name || 'card.docx'});

  await page.goto(FILE);
  await page.waitForFunction(() => window.__tmw && window.__tmw.state.project, null, { timeout: 10000 });
  await ev(() => localStorage.clear());

  // ---------------------------------------------------------------
  step('版本、文件选择器与浏览器能力');
  const boot = await ev(() => {
    const A = __tmw;
    return {version: A.UI.appInfo().version, button: document.getElementById('btn-version').innerText,
      hasReader: typeof A.UI.readWordCard === 'function', accept: document.getElementById('file-card').accept,
      stream: (() => { try { return !!new DecompressionStream('deflate-raw'); } catch (err) { return false; } })()};
  });
  check(/^\d+\.\d+\.\d+$/.test(boot.version) && boot.button.includes(boot.version) && boot.hasReader,
    '应用版本号是三段式版本号，顶栏同步显示，DOCX 读取函数已接入界面');
  const accepts = boot.accept.split(',').map(s => s.trim());
  check(['.docx', '.doc', '.txt', '.md', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'text/plain', 'text/markdown'].every(s => accepts.includes(s)),
    '角色卡文件选择器接受 DOCX / DOC / TXT / MD；保留旧版 DOC 以便选中后给出另存提示');
  check(boot.stream, '当前测试浏览器支持原生 DecompressionStream("deflate-raw")，无需引入解压库');

  const token = await ev(() => {
    const A = __tmw, t = A.actions.addToken({name: 'DOCX 测试棋子', x: 120, y: 120});
    A.select('token', t.id); A.History.clear(); A.changed();
    return t.id;
  });
  await btn('#right', '粘贴或导入角色卡').click();
  const dialog = await ev(() => ({
    title: document.querySelector('#modal-root .modal-head > span').innerText,
    placeholder: document.querySelector('#modal-root .card-bind-text').placeholder,
    accept: document.getElementById('file-card').getAttribute('accept'),
  }));
  check(dialog.title === '绑定角色卡' && dialog.placeholder.includes('DOCX / TXT / MD'),
    '绑定角色卡对话框可直接从文件读取，并标明支持 DOCX / TXT / MD');

  // ---------------------------------------------------------------
  step('核心读取：段落、制表符、换行、实体与条目名称');
  const richBody = ''
    + '<w:p><w:r><w:t>艾</w:t></w:r><w:r><w:t>琳</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>HP 24</w:t><w:tab/><w:t>MP 12</w:t><w:br/><w:t>SP 6</w:t><w:cr/><w:t>回避 15</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>护甲：2</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>火焰抗性：-3</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>符号：&amp; &lt; &gt; &#x201C;测试&#x201D; &#25991;&#23383; &quot;A&quot; &apos;B&apos;</w:t></w:r></w:p>';
  const richDocx = docx(richBody, {comment: 'ZIP 注释不应影响目录查找'});
  const richExpected = '艾琳\nHP 24\tMP 12\nSP 6\n回避 15\n护甲：2\n火焰抗性：-3\n符号：& < > “测试” 文字 "A" \'B\'';
  const richResult = await readWord(richDocx);
  check(richResult.ok && richResult.text === richExpected,
    'DEFLATE 压缩的 DOCX 只读取 word/document.xml：合并多个 w:t 串、识别段落换行 / 制表符 / 换行符并解码 XML 实体');
  check(!richResult.text.includes('不应读取'), '同包内的 styles.xml 和 document.xml.bak 不参与正文提取');

  const storedResult = await readWord(docx('<w:p><w:r><w:t>存储方式\nHP 9</w:t></w:r></w:p>', {method: 0}), 'stored.docx');
  check(storedResult.ok && storedResult.text === '存储方式\nHP 9', '不压缩（method 0）的 word/document.xml 也能直接读取');

  // ---------------------------------------------------------------
  step('错误分支与旧版 Word 引导');
  const notDocx = await readWord(Buffer.from('这只是文本，不是 DOCX'), '假文档.docx');
  check(!notDocx.ok && /不是有效的 DOCX/.test(notDocx.message), '非 ZIP 的 .docx 返回明确错误，不把乱码填进角色卡');
  const noBody = await readWord(docx('', {noBody: true}), '缺正文.docx');
  check(!noBody.ok && /没有找到 DOCX 正文/.test(noBody.message), '缺少 word/document.xml 时明确提示没有正文');
  const noText = await readWord(docx('<w:p><w:r><w:instrText>只有域代码</w:instrText></w:r></w:p>'), '无正文.docx');
  check(!noText.ok && /没有从 DOCX 中读到正文/.test(noText.message), '正文中只有非 w:t 内容时提示没有可读文字，不静默填入空串');
  const encrypted = await readWord(docx('<w:p><w:r><w:t>加密字</w:t></w:r></w:p>', {encrypted: true}), '加密.docx');
  check(!encrypted.ok && /已加密或已损坏/.test(encrypted.message), 'ZIP 加密标记被拒绝并给出可操作的提示');
  const legacyBytes = Buffer.concat([Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]), Buffer.alloc(32)]);
  const legacyAsDocx = await readWord(legacyBytes, '旧版改名.docx');
  check(!legacyAsDocx.ok && /旧版 \.doc 或受保护的 DOCX/.test(legacyAsDocx.message) && /另存为未加密的 \.docx/.test(legacyAsDocx.message),
    'OLE2 旧版 .doc（即使改成 .docx 扩展名）也会被识别并提示另存为未加密的 .docx');
  const tooLarge = await ev(async () => {
    try {
      await __tmw.UI.readWordCard({size: 60 * 1024 * 1024 + 1, arrayBuffer: async () => new ArrayBuffer(0)});
      return {ok: true};
    } catch (err) { return {ok: false, message: err.message}; }
  });
  check(!tooLarge.ok && /超过 60 MB/.test(tooLarge.message), '超过 60 MB 的 Word 文件在读取前被拒绝');

  // ---------------------------------------------------------------
  step('界面集成：绑定对话框、文本识别与保存');
  await clearToasts();
  await page.setInputFiles('#file-card', {name: '角色卡.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: richDocx});
  await page.waitForFunction(() => document.querySelector('#modal-root .card-bind-text').value.includes('艾琳'));
  check(await cardText() === richExpected, '文件选择事件将 DOCX 正文原样填入当前绑定角色卡输入框');
  const preview = await page.locator('#modal-root .modal-body').innerText();
  check(/识别到最大生命值 24/.test(preview) && /最大法力值 12/.test(preview) && /最大精神值 6/.test(preview) && /回避值 15/.test(preview) && /火焰抗性/.test(preview),
    '填入后立即沿用原有角色卡识别，实时显示 HP / MP / SP / 回避与抗性');

  await btn('.modal', '绑定').click();
  const bound = await ev(id => {
    const A = __tmw, t = A.findToken(id), c = A.Schema.cardOfToken(A.project(), t);
    return {name: t.base.name, hp: t.data.hpMax, hpCur: t.data.hpCurrent, mp: t.data.mpMax, sp: t.data.spMax,
      evasion: t.data.evasion, fireRes: t.data.resFire, text: c && c.text, cardName: c && c.name};
  }, token);
  check(bound.name === '艾琳' && bound.hp === 24 && bound.hpCur === 24 && bound.mp === 12 && bound.sp === 6
    && bound.evasion === 15 && bound.fireRes === -3 && bound.cardName === '艾琳' && bound.text === richExpected,
    'DOCX 导入的角色卡可直接绑定，名字、六项数值、回避、火焰抗性与卡库原文全部按原解析链路生效');

  // 编辑角色卡也能读取：存储式 DOCX 覆盖编辑框但不保存，取消后卡文不变。
  const cardId = await ev(id => __tmw.findToken(id).cardId, token);
  await ev(cardId => __tmw.UI.openCardEditor(cardId), cardId);
  await page.waitForFunction(() => !!document.querySelector('#modal-root .card-edit-text'));
  const beforeEdit = await cardText();
  await clearToasts();
  await page.setInputFiles('#file-card', {name: '编辑卡.DOCX', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx('<w:p><w:r><w:t>编辑卡\nHP 31</w:t></w:r></w:p>', {method: 0})});
  await page.waitForFunction(() => document.querySelector('#modal-root .card-edit-text').value.includes('编辑卡'));
  check(beforeEdit === richExpected && await cardText() === '编辑卡\nHP 31', '编辑共享角色卡时也能从 DOCX 覆盖编辑框，原卡文只在点击保存前保持未改');
  await btn('.modal', '取消').click();
  const afterCancel = await ev(id => __tmw.Schema.cardOfToken(__tmw.project(), __tmw.findToken(id)).text, token);
  check(afterCancel === richExpected, '在编辑对话框取消后，DOCX 正文不会误保存到角色卡库');

  // 再次打开绑定对话框，测试旧版 DOC、TXT 与错误提示。
  await btn('#right', '更换').click();
  await page.waitForFunction(() => !!document.querySelector('#modal-root .card-bind-text'));
  const originalText = await cardText();
  await clearToasts();
  await page.setInputFiles('#file-card', {name: '旧版角色卡.doc', mimeType: 'application/msword', buffer: Buffer.from('忽略的文件内容')});
  await waitToast('旧版 Word');
  const docToast = await page.locator('#toast-root').innerText();
  check(/旧版 Word/.test(docToast) && /另存为 \.docx/.test(docToast) && await cardText() === originalText,
    '选择旧版 .doc 时只提示在 Word / WPS 中另存为 .docx，不改当前角色卡输入框');

  await clearToasts();
  await page.setInputFiles('#file-card', {name: '坏文件.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('not a zip')});
  await waitToast('不是有效的 DOCX');
  check(await cardText() === originalText && /不是有效的 DOCX/.test(await page.locator('#toast-root').innerText()),
    '错误 DOCX 的提示显示在界面中，当前输入框内容不被破坏');

  await clearToasts();
  await page.setInputFiles('#file-card', {name: '仍是文本.txt', mimeType: 'text/plain', buffer: Buffer.from('文本卡\nHP 18', 'utf8')});
  await page.waitForFunction(() => document.querySelector('#modal-root .card-bind-text').value.includes('文本卡'));
  check(await cardText() === '文本卡\nHP 18' && /最大生命值 18/.test(await page.locator('#modal-root .modal-body').innerText()),
    '原有 TXT 读取与实时识别保持不变');

  await btn('.modal', '取消').click();
  check(errors.length === 0, '全程无控制台错误' + (errors.length ? '：' + errors.join(' | ') : ''));
  console.log('\n全部通过：' + passed + ' 项断言');
  await browser.close();
  browser = null;
})().catch(async e => {
  console.error('\n测试失败：' + e.message);
  console.error(e.stack);
  if (browser) {
    try { await Promise.race([browser.close(), new Promise(r => setTimeout(r, 3000))]); } catch (err) {}
  }
  process.exit(1);
});
