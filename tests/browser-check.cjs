/* 关于死亡的三件事 — 浏览器自查（需要本机安装 playwright 和它的 Chromium）
   用本机已安装的 playwright 和它自带的 Chromium，对本地服务器上的站点做真实点击、按键和多尺寸检查。
   用法：先在仓库根目录运行 python3 -m http.server 8765，然后
   NODE_PATH=$(npm root -g) node tests/browser-check.cjs [A] [B] [C] [D] [E] [F]
不带参数 = 全部。结果写到 tests/result.json，截图写到 tests/shots/。
   结果写到 result.json，截图写到 shots/。 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const REPO = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const want = new Set(process.argv.slice(2));
const on = (k) => want.size === 0 || want.has(k);

const results = [];
const errors = [];
function check(part, name, pass, detail) { results.push({ part, name, pass: !!pass, detail: detail == null ? '' : String(detail) }); }
function eq(part, name, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  check(part, name, pass, (pass ? '' : '实际=' + JSON.stringify(actual) + ' 期望=' + JSON.stringify(expected)).slice(0, 500));
}
async function step(part, name, fn) {
  try { const d = await fn(); check(part, name, true, d || ''); }
  catch (e) { check(part, name, false, String(e && e.message || e).split('\n').slice(0, 3).join(' | ').slice(0, 500)); }
}
async function group(part, fn) {
  try { await fn(); }
  catch (e) { check(part, '（这一组中途停止）', false, String(e && e.message || e).split('\n').slice(0, 3).join(' | ').slice(0, 500)); }
}
function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push({ tag, type: m.type(), text: m.text().slice(0, 300) }); });
  page.on('pageerror', (e) => errors.push({ tag, type: 'pageerror', text: String(e && e.message || e).slice(0, 300) }));
  page.on('response', (r) => { if (r.status() >= 400) errors.push({ tag, type: 'http' + r.status(), text: r.url().slice(0, 200) }); });
  page.on('requestfailed', (r) => errors.push({ tag, type: 'requestfailed', text: r.url().slice(0, 160) + ' ' + ((r.failure() && r.failure().errorText) || '') }));
}
const shot = (page, name, opts) => page.screenshot(Object.assign({ path: path.join(OUT, name) }, opts || {}));

const PAGES = ['index', 'regret', 'dying', 'ending', 'science', 'tools', 'cards', 'ahead', 'after', 'sources', 'resources', 'support', 'about', 'stop', 'plan',
  'plan-01', 'plan-02', 'plan-03', 'plan-04', 'plan-05', 'plan-06'];
const SOURCES = JSON.parse(fs.readFileSync(path.join(REPO, 'assets', 'sources.json'), 'utf8'));
const src = (id) => SOURCES.find((s) => s.id === id);

/* 页面里的结构检查：标题层级、可访问名称、对话框的标题关联 */
const STRUCT = () => {
  const out = { order: [], names: [] };
  let last = 0, first = true;
  document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]').forEach((h) => {
    if (h.closest('dialog:not([open])')) return;
    const lv = /^H[1-6]$/.test(h.tagName) ? +h.tagName[1] : +(h.getAttribute('aria-level') || 2);
    const t = h.textContent.replace(/\s+/g, ' ').trim().slice(0, 18);
    if (first) { if (lv !== 1) out.order.push('第一个标题是 h' + lv + '：' + t); first = false; }
    else if (lv > last + 1) out.order.push('h' + last + ' → h' + lv + '：' + t);
    last = lv;
  });
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent || '').trim();
  document.querySelectorAll('button, a[href], summary, input, select, textarea').forEach((el) => {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      if (el.type !== 'hidden' && !(el.labels && el.labels.length) && !el.getAttribute('aria-label')) out.names.push(el.tagName.toLowerCase() + ' 没有标签：' + el.outerHTML.slice(0, 80));
      return;
    }
    if (!name(el) && !el.querySelector('img[alt]:not([alt=""]), svg title')) out.names.push(el.tagName.toLowerCase() + ' 没有可访问名称：' + el.outerHTML.slice(0, 100));
  });
  document.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('alt')) out.names.push('图片缺少 alt：' + img.getAttribute('src'));
    if (!img.complete || !img.naturalWidth) out.names.push('图片没有加载成功：' + img.getAttribute('src'));
  });
  document.querySelectorAll('dialog').forEach((d) => {
    const lb = d.getAttribute('aria-labelledby');
    if (lb && !document.getElementById(lb)) out.names.push('对话框 ' + d.id + ' 的 aria-labelledby 指向不存在的 id');
  });
  document.querySelectorAll('a[target="_blank"]').forEach((a) => {
    if (!/noopener/.test(a.getAttribute('rel') || '')) out.names.push('新标签页链接缺 noopener：' + a.href.slice(0, 80));
  });
  return out;
};

/* 文字与背景的对比度（只算纯色背景；渐变、图片上的文字不在范围内） */
const CONTRAST = () => {
  const parse = (c) => { const m = /^rgba?\(([^)]+)\)$/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const root = parse(getComputedStyle(document.documentElement).backgroundColor), body = parse(getComputedStyle(document.body).backgroundColor);
  const base = root && root.a >= 0.999 ? root : body && body.a >= 0.999 ? body : { r: 255, g: 255, b: 255, a: 1 };
  const seen = new Set(), fails = []; let count = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), ranges = document.createRange();
  let node;
  const label = (el) => { const p = el.parentElement; const cls = (e) => (typeof e.className === 'string' && e.className.trim()) ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''; return (p ? p.tagName.toLowerCase() + cls(p) + ' > ' : '') + el.tagName.toLowerCase() + cls(el); };
  while ((node = walker.nextNode())) {
    if (!node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || el.closest('script, style, noscript, template, [hidden], [aria-hidden="true"]')) continue;
    let p = el, hidden = false, op = 1;
    while (p && p !== document.documentElement) { if (p.tagName === 'DETAILS' && !p.open) hidden = true; if (p.tagName === 'DIALOG' && !p.open) hidden = true; op *= parseFloat(getComputedStyle(p).opacity); p = p.parentElement; }
    if (hidden || op < 0.2) continue;
    ranges.selectNodeContents(node);
    if (![...ranges.getClientRects()].some((r) => r.width > 0 && r.height > 0)) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden') continue;
    const fg0 = parse(cs.color); if (!fg0) continue;
    const stack = []; p = el; let bg = null;
    while (p) { const c = parse(getComputedStyle(p).backgroundColor); if (c && c.a > 0) { if (c.a >= 0.999) { bg = c; break; } stack.push(c); } p = p.parentElement; }
    bg = bg || base;
    for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
    const fg = fg0.a >= 0.999 ? fg0 : over(fg0, bg);
    const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const r = ratio(fg, bg); count++;
    if (r < need) {
      const key = label(el) + '|' + cs.color + '|' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + '|' + size.toFixed(1);
      if (!seen.has(key)) { seen.add(key); fails.push({ el: label(el), text: node.nodeValue.trim().slice(0, 16), ratio: +r.toFixed(2), need, size: +size.toFixed(1), color: cs.color, bg: 'rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')' }); }
    }
  }
  fails.sort((a, b) => a.ratio - b.ratio);
  return { count, fails: fails.slice(0, 30), total: fails.length };
};

async function newPage(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ baseURL: BASE, locale: 'zh-CN' }, opts || {}));
  const page = await ctx.newPage();
  return { ctx, page };
}

/* ---------- A：桌面宽度下逐页打开 ---------- */
async function partA(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  watch(page, 'A');
  const heights = {};
  for (const p of PAGES) {
    await group('A', async () => {
      const before = errors.length;
      await page.goto(p + '.html', { waitUntil: 'load' });
      await page.waitForTimeout(150);
      const info = await page.evaluate(() => ({ title: document.title, h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length,
        sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, skip: !!document.querySelector('a.skip[href="#main"]') }));
      heights[p] = info.sh;
      check('A', p + '：标题', info.title.length > 6, info.title);
      eq('A', p + '：h1 数量', info.h1, 1);
      eq('A', p + '：main 数量', info.main, 1);
      eq('A', p + '：没有横向溢出（' + info.sw + '/' + info.cw + '）', info.sw <= info.cw, true);
      eq('A', p + '：没有控制台错误和失败请求', errors.slice(before).filter((e) => e.type !== 'warning'), []);
      eq('A', p + '：有“跳到主内容”链接', info.skip, true);
      const st = await page.evaluate(STRUCT);
      eq('A', p + '：标题层级不跳级', st.order, []);
      eq('A', p + '：控件都有可访问名称', st.names, []);
      const n = Math.min(8, Math.ceil(info.sh / 1700));
      for (let i = 0; i < n; i++) await shot(page, 'd-' + p + '-' + (i + 1) + '.png', { fullPage: true, clip: { x: 0, y: i * 1700, width: 1280, height: Math.min(1700, info.sh - i * 1700) } });
    });
  }
  await ctx.close();
  return heights;
}

/* ---------- B：桌面宽度下的交互 ---------- */
async function partB(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light', acceptDownloads: true });
  watch(page, 'B');
  const attr = (a) => page.evaluate((x) => document.documentElement.getAttribute(x), a);
  const ls = (k) => page.evaluate((x) => localStorage.getItem(x), k);

  await group('B1 来源卡', async () => {
    await page.goto('dying.html', { waitUntil: 'load' });
    const btn = page.locator('.answer .src[data-ev="D-02"]');
    eq('B1 来源卡', '正文里的 D-02 按钮只有一个', await btn.count(), 1);
    await btn.click();
    await page.locator('#source[open]').waitFor({ timeout: 3000 });
    eq('B1 来源卡', '打开后标题', await page.locator('#source-title').innerText(), '来源 D-02');
    eq('B1 来源卡', '五个部分', await page.locator('#source .sheet-inner h3').allInnerTexts(), ['这是什么，出自哪里', '关于谁', '限制与反例', '原文', '核对与审阅']);
    eq('B1 来源卡', '卡片里没有“同上”', (await page.locator('#source .sheet-inner').innerText()).includes('同上'), false);
    check('B1 来源卡', '焦点在关闭按钮上', await page.evaluate(() => document.activeElement === document.querySelector('#source .sheet-close')));
    const link = page.locator('#source .sheet-inner a[target="_blank"]').first();
    eq('B1 来源卡', '原文链接', await link.getAttribute('href'), src('D-02').url);
    eq('B1 来源卡', '原文链接带 noopener', /noopener/.test(await link.getAttribute('rel')), true);
    await shot(page, 'b1-source-card.png');
    await page.locator('#source details.think > summary').click();
    check('B1 来源卡', '“支持的表述”能展开', await page.evaluate(() => document.querySelector('#source details.think').open));
    await shot(page, 'b1-source-card-open.png');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('source').open, null, { timeout: 3000 });
    check('B1 来源卡', 'Esc 关闭', true);
    check('B1 来源卡', '关闭后焦点回到原来的按钮', await btn.evaluate((b) => document.activeElement === b));
    await btn.click(); await page.locator('#source[open]').waitFor();
    await page.locator('#source .sheet-close').click();
    await page.waitForFunction(() => !document.getElementById('source').open, null, { timeout: 3000 });
    check('B1 来源卡', '点关闭按钮后焦点回到原来的按钮', await btn.evaluate((b) => document.activeElement === b));
    await btn.click(); await page.locator('#source[open]').waitFor();
    await page.mouse.click(12, 12);
    await page.waitForFunction(() => !document.getElementById('source').open, null, { timeout: 3000 });
    check('B1 来源卡', '点卡片外面关闭', true);
    eq('B1 来源卡', '已记下“看过的来源”', JSON.parse(await ls('d3.viewed')), ['D-02']);
    // 手机宽度下由设置面板直接打开时，对话框标题关联是完整的
    await page.locator('.nav-settings-btn').click(); await page.locator('#settings[open]').waitFor();
    check('B1 来源卡', '设置面板打开时焦点在关闭按钮上', await page.evaluate(() => document.activeElement === document.querySelector('#settings .sheet-close')));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    check('B1 来源卡', '设置面板关闭后焦点回到“设置”按钮', await page.evaluate(() => document.activeElement.classList.contains('nav-settings-btn')));
  });

  await group('B2 设置', async () => {
    await page.goto('index.html', { waitUntil: 'load' });
    await page.locator('.nav-settings-btn').click();
    await page.locator('#settings[open]').waitFor();
    check('B2 设置', '默认“跟随系统”', await page.locator('#settings input[name="d3-theme"][value="system"]').isChecked());
    await page.locator('#settings label:has(input[name="d3-theme"][value="dark"])').click();
    eq('B2 设置', '选深色 → data-theme', await attr('data-theme'), 'dark');
    eq('B2 设置', '写进本机存储', JSON.parse(await ls('d3.settings')).theme, 'dark');
    await shot(page, 'b2-settings-dark.png');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    await page.evaluate(() => scrollTo(0, 0));
    await shot(page, 'b2-index-dark.png');
    await page.reload({ waitUntil: 'load' });
    eq('B2 设置', '刷新后仍是深色', await attr('data-theme'), 'dark');
    await page.locator('.nav-settings-btn').click(); await page.locator('#settings[open]').waitFor();
    await page.locator('#settings label:has(input[name="d3-motion"][value="reduce"])').click();
    eq('B2 设置', '减少动态 → data-motion', await attr('data-motion'), 'reduce');
    const moving = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => {
      const cs = getComputedStyle(el);
      return cs.transitionDuration.split(',').some((t) => parseFloat(t) > 0.02) || cs.animationDuration.split(',').some((t) => parseFloat(t) > 0.02);
    }).map((el) => el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]));
    eq('B2 设置', '减少动态后页面上没有过渡和动画', moving.slice(0, 8), []);
    await page.locator('#settings label:has(input[data-set="plain"])').click();
    eq('B2 设置', '纯文字模式 → data-plain', await attr('data-plain'), '1');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    await shot(page, 'b2-index-plain.png');
    await page.locator('.nav-settings-btn').click(); await page.locator('#settings[open]').waitFor();
    await page.locator('#settings label:has(input[name="d3-font"][value="larger"])').click();
    eq('B2 设置', '特大字号 → data-font', await attr('data-font'), 'larger');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    const size = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('main p')).fontSize));
    check('B2 设置', '特大字号生效（正文 ' + size.toFixed(1) + 'px）', size >= 19, size);
    await shot(page, 'b2-index-plain-large.png');
    eq('B2 设置', '特大字号下没有横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await page.locator('.nav-settings-btn').click(); await page.locator('#settings[open]').waitFor();
    await page.locator('#settings label:has(input[name="d3-theme"][value="system"])').click();
    await page.locator('#settings label:has(input[name="d3-motion"][value="system"])').click();
    await page.locator('#settings label:has(input[data-set="plain"])').click();
    eq('B2 设置', '关掉纯文字模式', await attr('data-plain'), null);
    await page.locator('#settings label:has(input[name="d3-font"][value="system"])').click();
    eq('B2 设置', '全部改回默认后 html 上没有设置属性', await page.evaluate(() => [...document.documentElement.attributes].map((a) => a.name).filter((n) => n.startsWith('data-'))), []);
    eq('B2 设置', '存储里的设置已清空', JSON.parse(await ls('d3.settings')), {});
  });

  await group('B3 展开状态记忆', async () => {
    await page.goto('dying.html', { waitUntil: 'load' });
    const first = page.locator('details.chg[data-remember]').first();
    const id = await first.getAttribute('data-remember');
    await first.locator(':scope > summary').click();
    check('B3', '点击标题展开', await first.evaluate((d) => d.open));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('d3.open') || '[]').length === 1, null, { timeout: 3000 });
    eq('B3', '写进本机存储', JSON.parse(await ls('d3.open')), [id]);
    await page.reload({ waitUntil: 'load' });
    check('B3', '刷新后仍然展开', await page.locator('details.chg[data-remember="' + id + '"]').evaluate((d) => d.open));
    await page.locator('details.chg[data-remember="' + id + '"] > summary').click();
    await page.waitForTimeout(300);   // toggle 事件是异步派发的，等它写完再刷新
    await page.reload({ waitUntil: 'load' });
    eq('B3', '收起后刷新是收起的', await page.evaluate(() => JSON.parse(localStorage.getItem('d3.open'))), []);
  });

  await group('B4 写给自己（笔记）', async () => {
    const box = page.locator('[data-note="dying-1"]');
    await page.locator('details.think:has([data-note="dying-1"])').evaluate((d) => { d.open = true; });
    await box.locator('.note-open').click();
    check('B4 笔记', '第一次打开先看到提醒', await box.locator('.note-gate').isVisible() && !(await box.locator('textarea').isVisible()));
    await shot(page, 'b4-note-gate.png');
    await box.locator('.note-continue').click();
    check('B4 笔记', '点继续后出现输入框并获得焦点', (await box.locator('textarea').isVisible()) && (await box.locator('textarea').evaluate((t) => document.activeElement === t)));
    const text = '测试笔记：<script>alert(1)</script> & "引号"';
    await box.locator('textarea').fill(text);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('d3.notes') || '{}')['dying-1'] === '测试笔记：<script>alert(1)</script> & "引号"', null, { timeout: 3000 });
    eq('B4 笔记', '输入后自动保存', JSON.parse(await ls('d3.notes'))['dying-1'], text);
    check('B4 笔记', '显示“已保存在这台设备上。”', /已保存/.test(await box.locator('.note-saved').innerText()));
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), box.locator('[data-note-export]').click()]);
    const file = fs.readFileSync(await dl.path(), 'utf8');
    check('B4 笔记', '导出文件名：' + dl.suggestedFilename(), /笔记-dying-1\.txt$/.test(dl.suggestedFilename()));
    check('B4 笔记', '导出内容包含笔记原文', file.includes(text), file.slice(0, 60));
    await page.reload({ waitUntil: 'load' });
    await page.locator('details.think:has([data-note="dying-1"])').evaluate((d) => { d.open = true; });
    await box.locator('.note-open').click();
    check('B4 笔记', '刷新后不再显示提醒，文字还在', !(await box.locator('.note-gate').isVisible()) && (await box.locator('textarea').inputValue()) === text);
    const del = box.locator('[data-note-delete]');
    await del.click();
    check('B4 笔记', '第一次点删除只是提示确认', /再点一次/.test(await del.innerText()) && (await box.locator('textarea').inputValue()) === text);
    await del.click();
    eq('B4 笔记', '第二次点删除后清空并从本机存储移除', [(await box.locator('textarea').inputValue()), JSON.parse(await ls('d3.notes'))], ['', {}]);
  });

  await group('B5 阅读位置 / B6 结束页', async () => {
    await page.locator('.localnav a[href="#s3"]').click();
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('d3.pos') || '{}').hash || '') === '#s3', null, { timeout: 4000 });
    const pos = JSON.parse(await ls('d3.pos'));
    eq('B5 阅读位置', '记录页面和章节', [pos.page, pos.hash, !!pos.title], ['dying.html', '#s3', true]);
    check('B5 阅读位置', '章节标题：' + pos.title, pos.title.length > 0);
    await page.goto('stop.html', { waitUntil: 'load' });
    const res = page.locator('[data-resume]');
    check('B5 阅读位置', '结束页出现“接着上次看”', await res.isVisible());
    eq('B5 阅读位置', '链接地址', await res.locator('a').getAttribute('href'), 'dying.html#s3');
    const viewed = await page.locator('[data-viewed] li').allInnerTexts();
    check('B6 结束页', '列出看过的来源（' + viewed.length + ' 条）', viewed.length === 1 && viewed[0].includes('D-02'), viewed.join(' / ').slice(0, 120));
    check('B6 结束页', '导出按钮可见', await page.locator('[data-viewed-export]').isVisible());
    await shot(page, 'b6-stop.png');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.locator('[data-viewed-export]').click()]);
    const file = fs.readFileSync(await dl.path(), 'utf8');
    check('B6 结束页', '导出的来源含编号、主张和“未经专业审阅”', file.includes('[D-02]') && file.includes('未经专业审阅') && file.includes(src('D-02').url));
    const clear = page.locator('section#data [data-clear]');
    await clear.click();
    check('B6 结束页', '第一次点清除只是提示确认', /再点一次/.test(await clear.innerText()) && (await ls('d3.pos')) !== null);
    await clear.click();
    eq('B6 结束页', '确认后本机记录全部删除', await page.evaluate(() => Object.keys(localStorage)), []);
    check('B6 结束页', '“接着上次看”消失', !(await res.isVisible()));
    eq('B6 结束页', '看过的来源清空', await page.locator('[data-viewed] li').count(), 0);
  });

  await group('B7 归类互动', async () => {
    await page.goto('ending.html', { waitUntil: 'load' });
    const cards = page.locator('.sort-card');
    const n = await cards.count();
    check('B7', '有归类卡片（' + n + ' 张）', n >= 3);
    for (let i = 0; i < n; i++) {
      const card = cards.nth(i), answer = await card.getAttribute('data-answer');
      const opts = card.locator('.sort-opt');
      const wrong = await opts.evaluateAll((els, a) => { const e = els.find((x) => x.getAttribute('data-v') !== a); return e ? e.getAttribute('data-v') : null; }, answer);
      await card.locator('.sort-opt[data-v="' + wrong + '"]').click();
      eq('B7', '卡片' + (i + 1) + '：选错后给出参考归类', [(await card.locator('.sort-result').isVisible()), (await card.locator('.sort-verdict').innerText()).slice(0, 8), (await opts.evaluateAll((els) => els.every((e) => e.disabled)))], [true, '和参考归类不一样', true]);
      if (i === 0) await shot(page, 'b7-sort-wrong.png');
      await card.locator('.sort-reset').click();
      eq('B7', '卡片' + (i + 1) + '：重置后可以再选', [(await card.locator('.sort-result').isVisible()), (await opts.first().isEnabled())], [false, true]);
      await card.locator('.sort-opt[data-v="' + answer + '"]').click();
      eq('B7', '卡片' + (i + 1) + '：选对', (await card.locator('.sort-verdict').innerText()).replace(/。$/, ''), '和参考归类一样');
    }
  });

  await group('B8 来源中心筛选', async () => {
    await page.goto('sources.html', { waitUntil: 'load' });
    const visible = () => page.locator('.ev:not([hidden])').count();
    eq('B8 筛选', '默认显示全部', await visible(), 51);
    await page.locator('.chip[data-k="theme"][data-v="表现"]').click();
    eq('B8 筛选', '主题“死亡的表现”', [await visible(), await page.locator('.filter-status').innerText()], [SOURCES.filter((s) => s.theme === '表现').length, '显示 ' + SOURCES.filter((s) => s.theme === '表现').length + ' 条，共 51 条']);
    await page.locator('.chip[data-k="level"][data-v="T3"]').click();
    eq('B8 筛选', '再加 T3', await visible(), SOURCES.filter((s) => s.theme === '表现' && /^T3/.test(s.level)).length);
    eq('B8 筛选', '两个筛选组各有一个按下状态', await page.evaluate(() => ['theme', 'level'].map((k) => document.querySelectorAll('.chip[data-k="' + k + '"][aria-pressed="true"]').length)), [1, 1]);
    await shot(page, 'b8-filter-t3.png');
    await page.locator('.chip[data-k="theme"][data-v="all"]').click();
    await page.locator('.chip[data-k="level"][data-v="all"]').click();
    eq('B8 筛选', '恢复全部', await visible(), 51);
    await page.locator('.ev > details > summary').first().click();
    check('B8 筛选', '条目详情可以展开', await page.locator('.ev > details').first().evaluate((d) => d.open));
    await shot(page, 'b8-ev-open.png');
  });

  await group('B9 键盘与导航', async () => {
    await page.goto('index.html', { waitUntil: 'load' });
    await page.keyboard.press('Tab');
    check('B9', '第一个焦点是“跳到主内容”', await page.evaluate(() => document.activeElement.classList.contains('skip')));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#main', null, { timeout: 3000 });
    check('B9', '回车后到达主内容', await page.evaluate(() => document.activeElement.id === 'main' || document.querySelector('main').contains(document.activeElement)));
    await page.goto('index.html', { waitUntil: 'load' });
    await page.locator('.nav-links a[href="dying.html"]').click();
    await page.waitForURL('**/dying.html');
    eq('B9', '主导航跳转后当前项有 aria-current', await page.locator('.nav-links a[aria-current="page"]').innerText(), '表现');
  });

  await group('B10 全站链接', async () => {
    const all = new Set();
    for (const p of PAGES) {
      await page.goto(p + '.html', { waitUntil: 'load' });
      (await page.locator('a[href]').evaluateAll((els) => els.map((a) => a.getAttribute('href')))).forEach((h) => all.add(p + '|' + h));
    }
    const bad = []; let n = 0;
    for (const item of all) {
      const [p, h] = item.split('|');
      if (/^(https?:|mailto:)/.test(h)) continue;
      n++;
      const [file, hash] = h.split('#');
      const target = file || p + '.html';
      const r = await page.request.get(BASE + target);
      if (r.status() !== 200) { bad.push(p + ' → ' + h + '（' + r.status() + '）'); continue; }
      if (hash) {
        const html = await r.text();
        if (!new RegExp('id="' + hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"').test(html)) bad.push(p + ' → ' + h + '（目标页没有这个 id）');
      }
    }
    eq('B10', n + ' 个站内链接和锚点全部有效', bad, []);
  });
  await ctx.close();
}

/* ---------- C：手机宽度 ---------- */
async function partC(browser) {
  for (const [w, h] of [[390, 844], [320, 568]]) {
    const tag = 'C' + w;
    const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
    watch(page, tag);
    for (const p of ['index', 'regret', 'dying', 'ending', 'science', 'tools', 'cards', 'ahead', 'after', 'sources', 'resources', 'support', 'about', 'stop', 'plan', 'plan-04']) {
      await group(tag, async () => {
        await page.goto(p + '.html', { waitUntil: 'load' });
        await page.waitForTimeout(120);
        const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight }));
        eq(tag, p + '：没有横向溢出（' + info.sw + '/' + info.cw + '）', info.sw <= info.cw, true);
        if (w === 390) {
          await page.evaluate(() => scrollTo(0, 0));
          await shot(page, 'm390-' + p + '-top.png');
          await page.evaluate(() => scrollTo(0, Math.round(innerHeight * 0.95)));
          await page.waitForTimeout(120);
          await shot(page, 'm390-' + p + '-2.png');
        }
      });
    }
    await group(tag, async () => {
      await page.goto('index.html', { waitUntil: 'load' });
      const ui = await page.evaluate(() => {
        const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
        return { links: vis('.nav-links'), menu: vis('.nav-menu-btn'), bar: vis('.bar'), barBox: box('.bar'),
          barItems: [...document.querySelectorAll('.bar .bar-item')].map((el) => { const r = el.getBoundingClientRect(); return el.textContent.trim() + ' ' + Math.round(r.width) + '×' + Math.round(r.height); }),
          brand: vis('.nav-brand'), support: vis('.nav-support-btn'), settings: vis('.nav-settings-btn'), pause: vis('.nav .nav-btn--accent') };
      });
      eq(tag, '导航布局', { links: ui.links, menu: ui.menu, bar: ui.bar }, { links: false, menu: true, bar: true });
      check(tag, '底部栏贴住屏幕底部：' + JSON.stringify(ui.barBox), ui.barBox[1] + ui.barBox[3] === h, ui.barBox);
      check(tag, '底部栏三个入口：' + ui.barItems.join('，'), ui.barItems.every((t) => +t.split('×')[1] >= 44), ui.barItems);
      await shot(page, tag + '-nav.png', { clip: { x: 0, y: 0, width: w, height: 120 } });
      await page.locator('.nav-menu-btn').tap();
      await page.locator('#menu[open]').waitFor({ timeout: 3000 });
      check(tag, '目录打开后焦点在关闭按钮上', await page.evaluate(() => document.activeElement === document.querySelector('#menu .sheet-close')));
      await shot(page, tag + '-menu.png');
      await page.locator('#menu a[href="sources.html"]').tap();
      await page.waitForURL('**/sources.html');
      check(tag, '在目录里点“来源中心”能跳转', true);
      await page.locator('.bar [data-open="settings"]').tap();
      await page.locator('#settings[open]').waitFor({ timeout: 3000 });
      await shot(page, tag + '-settings.png');
      await page.locator('#settings label:has(input[name="d3-theme"][value="dark"])').tap();
      eq(tag, '手机上选深色', await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
      await page.locator('#settings .sheet-close').tap();
      await page.waitForFunction(() => !document.getElementById('settings').open, null, { timeout: 3000 });
      check(tag, '手机上点关闭按钮后焦点回到“设置”', await page.evaluate(() => document.activeElement.hasAttribute('data-open')));
      await shot(page, tag + '-dark.png');
      // 来源卡在手机上
      await page.goto('dying.html', { waitUntil: 'load' });
      await page.locator('.answer .src[data-ev="D-01"]').tap();
      await page.locator('#source[open]').waitFor({ timeout: 3000 });
      await page.waitForTimeout(450);   // 等底部面板的入场动画结束再量位置
      const box = await page.locator('#source').boundingBox();
      check(tag, '来源卡片在屏幕内：' + JSON.stringify([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]), box.x >= -0.5 && box.x + box.width <= w + 0.5 && box.y >= -0.5 && box.y + box.height <= h + 0.5, box);
      const scrollable = await page.evaluate(() => { const d = document.getElementById('source'); return { sh: d.scrollHeight, ch: d.clientHeight, oy: getComputedStyle(d).overflowY }; });
      check(tag, '卡片内容比卡片高时可以内部滚动：' + JSON.stringify(scrollable), scrollable.sh > scrollable.ch ? scrollable.oy === 'auto' || scrollable.oy === 'scroll' : true, scrollable);
      await shot(page, tag + '-source.png');
      await page.locator('#source .sheet-inner').evaluate((el) => el.closest('dialog').scrollTo(0, 99999));
      await shot(page, tag + '-source-bottom.png');
    });
    await group(tag + ' 小目标', async () => {
      await page.goto('dying.html', { waitUntil: 'load' });
      await page.locator('[data-note="dying-1"] .note-open').scrollIntoViewIfNeeded();
      const small = await page.evaluate(() => {
        const out = [];
        document.querySelectorAll('.bar-item, .nav-btn, .btn, .chip, .sort-opt, .note-open, .note-actions button, .sheet-close, .ev > details > summary, input[type="radio"], input[type="checkbox"]').forEach((el) => {
          const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
          if (el.tagName === 'INPUT') { const l = el.closest('label'); const lr = l.getBoundingClientRect(); if (lr.height >= 40) return; }
          if (r.height < 24 || r.width < 24) out.push(el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\s+/).join('.') + ' ' + Math.round(r.width) + '×' + Math.round(r.height));
        });
        return [...new Set(out)];
      });
      eq(tag, '按钮类的可点区域不小于 24×24', small, []);
    });
    await ctx.close();
  }
}

/* ---------- D：深色、纯文字、特大字号的外观 ---------- */
async function partD(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  await page.addInitScript(() => localStorage.setItem('d3.settings', JSON.stringify({ theme: 'dark', plain: true, font: 'larger', motion: 'reduce' })));
  for (const p of ['index', 'dying', 'ending', 'tools', 'cards', 'ahead', 'after', 'sources', 'support']) {
    await page.goto(p + '.html', { waitUntil: 'load' });
    await page.evaluate(() => scrollTo(0, 0));
    await shot(page, 'x-plain-large-' + p + '.png');
    eq('D', p + '：深色+纯文字+特大字号下没有横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  }
  await ctx.close();
  const c2 = await browser.newContext({ baseURL: BASE, locale: 'zh-CN', viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  const p2 = await c2.newPage();
  for (const p of ['index', 'dying', 'ending', 'science', 'tools', 'cards', 'ahead', 'after', 'sources', 'resources', 'support', 'about', 'stop']) {
    await p2.goto(p + '.html', { waitUntil: 'load' });
    await p2.evaluate(() => scrollTo(0, 0));
    await shot(p2, 'dark-' + p + '.png');
    await p2.evaluate(() => scrollTo(0, Math.round(innerHeight * 1.6)));
    await shot(p2, 'dark-' + p + '-2.png');
  }
  await c2.close();
  // 跟随系统的深色模式下，打开设置选“浅色”
  const c3 = await browser.newContext({ baseURL: BASE, locale: 'zh-CN', viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  const p3 = await c3.newPage();
  await p3.goto('index.html', { waitUntil: 'load' });
  const darkBg = await p3.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  await p3.locator('.nav-settings-btn').click();
  await p3.locator('#settings[open]').waitFor();
  await p3.locator('#settings label:has(input[name="d3-theme"][value="light"])').click();
  const lightBg = await p3.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  check('D', '系统深色时是深色（' + darkBg + '），手动选浅色后变浅色（' + lightBg + '）', darkBg !== lightBg, lightBg);
  await shot(p3, 'x-system-dark-override-light.png');
  await c3.close();
}

/* ---------- F：图片与无声动画 ---------- */
async function partF(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  watch(page, 'F');

  await group('F1 图片', async () => {
    await page.goto('index.html', { waitUntil: 'load' });
    await page.locator('.hero-fig img').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => { const i = document.querySelector('.hero-fig img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 });
    const img = await page.locator('.hero-fig img').evaluate((i) => ({ w: i.naturalWidth, h: i.naturalHeight, alt: i.alt, src: i.getAttribute('src'), shown: Math.round(i.getBoundingClientRect().width) }));
    check('F1 图片', '首页照片加载成功 ' + img.w + '×' + img.h + '，显示宽度 ' + img.shown, img.w >= 900 && img.alt.length > 6, JSON.stringify(img));
    eq('F1 图片', '照片是仓库内的文件，不请求外部服务器', /^assets\//.test(img.src), true);
    const cap = await page.locator('.hero-fig figcaption').innerText();
    check('F1 图片', '说明写明是占位照片并标注 CC0：' + cap.slice(0, 40), /占位照片/.test(cap) && /CC0/.test(cap));
    await shot(page, 'f1-hero-photo.png');

    await page.goto('dying.html', { waitUntil: 'load' });
    const figs = await page.locator('figure.fig').count();
    eq('F1 图片', '临终页有 2 张数据图', figs, 2);
    const svgInfo = await page.locator('figure.fig > svg').evaluateAll((els) => els.map((s) => ({ role: s.getAttribute('role'), title: !!s.querySelector('title'), w: Math.round(s.getBoundingClientRect().width) })));
    check('F1 图片', '数据图有角色和标题：' + JSON.stringify(svgInfo), svgInfo.every((s) => s.role === 'img' && s.title && s.w > 300), svgInfo);
    const fig1 = page.locator('figure.fig').first();
    await fig1.scrollIntoViewIfNeeded();
    await shot(page, 'f1-figure-range.png');
    await page.locator('figure.fig').nth(1).scrollIntoViewIfNeeded();
    await shot(page, 'f1-figure-prediction.png');
    await page.goto('resources.html', { waitUntil: 'load' });
    eq('F1 图片', '资源页有影像小节', await page.locator('#video').count(), 1);
    eq('F1 图片', '影像三条都有站外链接', await page.locator('#video .res li h3 a[target="_blank"]').count(), 3);
    eq('F1 图片', '资源页没有被嵌入的播放器或 iframe', await page.locator('#video iframe, #video video, #video audio').count(), 0);
  });

  await group('F2 无声动画', async () => {
    await page.goto('dying.html', { waitUntil: 'load' });
    const film = page.locator('[data-film]');
    eq('F2 动画', '动画已初始化', await film.getAttribute('data-ready'), '1');
    eq('F2 动画', '页面里没有视频或音频元素', await page.locator('video, audio, iframe').count(), 0);
    const state = () => page.evaluate(() => {
      const f = document.querySelector('[data-film]');
      const on = [...f.querySelectorAll('.film-scene')].findIndex((s) => s.classList.contains('is-on'));
      return { on, caption: f.querySelector('[data-film-caption]').textContent, count: f.querySelector('[data-film-count]').textContent,
        btn: f.querySelector('[data-film-play]').textContent, pressed: f.querySelector('[data-film-play]').getAttribute('aria-pressed'),
        bar: f.querySelector('[data-film-bar]').style.width, storyboard: getComputedStyle(f.querySelector('.film-storyboard')).display };
    });
    await film.scrollIntoViewIfNeeded();
    await shot(page, 'f2-film-start.png');
    eq('F2 动画', '初始停在第 1 幕，按钮是“播放”', [await state().then((s) => s.on), await state().then((s) => s.btn)], [0, '播放']);
    await page.waitForTimeout(1600);
    eq('F2 动画', '不会自动播放（1.6 秒后仍在第 1 幕）', (await state()).on, 0);
    await page.locator('[data-film-play]').click();
    eq('F2 动画', '点播放后按钮变“暂停”', [(await state()).btn, (await state()).pressed], ['暂停', 'true']);
    await page.waitForFunction(() => [...document.querySelectorAll('.film-scene')].findIndex((s) => s.classList.contains('is-on')) === 1, null, { timeout: 9000 });
    await page.waitForTimeout(650);
    await shot(page, 'f2-film-scene2.png');
    const s2 = await state();
    check('F2 动画', '6 秒后进入第 2 幕，字幕和计数同步：' + s2.count, s2.on === 1 && /42 天/.test(s2.caption) && /第 2 幕/.test(s2.count), s2);
    await page.locator('[data-film-play]').click();
    eq('F2 动画', '暂停后按钮变“继续”', (await state()).btn, '继续');
    const paused = (await state()).on;
    await page.waitForTimeout(1500);
    eq('F2 动画', '暂停期间画面不动', (await state()).on, paused);
    await page.locator('[data-film-play]').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.film-scene')].findIndex((s) => s.classList.contains('is-on')) === 2, null, { timeout: 10000 });
    await page.waitForTimeout(650);
    await shot(page, 'f2-film-scene3.png');
    check('F2 动画', '继续播放到第 3 幕', (await state()).on === 2);
    await page.locator('[data-film-restart]').click();
    eq('F2 动画', '“从头播放”回到第 1 幕', (await state()).on, 0);
    await page.locator('[data-film-play]').click();
    await page.locator('[data-film]').evaluate((f) => f.scrollIntoView());
    const sb = await page.locator('.film-storyboard').evaluate((s) => getComputedStyle(s).display);
    eq('F2 动画', '正常模式下文字分镜默认收起（由播放器替代）', sb, 'none');
  });

  await group('F3 减少动态与纯文字', async () => {
    const ctxR = await browser.newContext({ baseURL: BASE, locale: 'zh-CN', viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
    const pR = await ctxR.newPage();
    await pR.goto('dying.html', { waitUntil: 'load' });
    const r = await pR.evaluate(() => {
      const f = document.querySelector('[data-film]');
      return { player: getComputedStyle(f.querySelector('.film-player')).display, story: getComputedStyle(f.querySelector('.film-storyboard')).display,
        items: f.querySelectorAll('.film-storyboard li').length };
    });
    eq('F3 减少动态', '系统减少动态时只显示文字分镜', [r.player, r.story, r.items], ['none', 'block', 5]);
    await pR.locator('[data-film]').scrollIntoViewIfNeeded();
    await shot(pR, 'f3-reduced-motion-storyboard.png');
    await ctxR.close();

    const ctxP = await browser.newContext({ baseURL: BASE, locale: 'zh-CN', viewport: { width: 1280, height: 860 } });
    const pP = await ctxP.newPage();
    await pP.addInitScript(() => localStorage.setItem('d3.settings', JSON.stringify({ plain: true })));
    await pP.goto('dying.html', { waitUntil: 'load' });
    const p = await pP.evaluate(() => {
      const f = document.querySelector('[data-film]');
      return { player: getComputedStyle(f.querySelector('.film-player')).display, story: getComputedStyle(f.querySelector('.film-storyboard')).display,
        imgFilter: getComputedStyle(document.querySelector('.hero-fig img') || document.body).filter };
    });
    eq('F3 纯文字', '纯文字模式下只显示文字分镜', [p.player, p.story], ['none', 'block']);
    await pP.locator('[data-film]').scrollIntoViewIfNeeded();
    await shot(pP, 'f3-plain-storyboard.png');
    await ctxP.close();
  });
  await ctx.close();
}

/* ---------- G：工具箱 ---------- */
async function partG(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light', acceptDownloads: true });
  watch(page, 'G');

  await group('G1 工具箱', async () => {
    await page.goto('tools.html', { waitUntil: 'load' });
    eq('G1', '四件工具', await page.locator('.tool-card').count(), 4);
    eq('G1', '词表十个词', await page.locator('.word').count(), 10);
    const tags = await page.locator('.word-tag').allInnerTexts();
    check('G1', '每个词都标了“有出处/本站用法”：' + tags.join('、'), tags.length === 10 && tags.every((t) => /有出处|本站用法/.test(t)));
    eq('G1', '导航高亮“工具”', await page.locator('.nav-links a[aria-current="page"]').innerText(), '工具');
    await shot(page, 'g1-tools.png');
    await page.locator('#words').scrollIntoViewIfNeeded();
    await shot(page, 'g1-words.png');
  });

  await group('G2 谈话卡', async () => {
    await page.goto('cards.html', { waitUntil: 'load' });
    const q = () => page.locator('[data-card-q]').innerText();
    const before = await q();
    await page.locator('[data-card-draw]').click();
    const first = await q();
    check('G2', '抽卡后问题变化', before !== first, first);
    eq('G2', '计数', await page.locator('[data-card-count]').innerText(), '第 1 张 / 共 24 张');
    check('G2', '显示类别', ['记忆', '关系', '愿望', '想象'].includes(await page.locator('[data-card-cat]').innerText()));
    const seen = new Set([first]);
    for (let i = 0; i < 23; i++) { await page.locator('[data-card-draw]').click(); seen.add(await q()); }
    eq('G2', '24 张抽完不重复', seen.size, 24);
    await page.locator('[data-card-draw]').click();
    eq('G2', '抽完后提示，按钮变“重新洗牌”', [await page.locator('[data-card-count]').innerText(), await page.locator('[data-card-draw]').innerText()], ['二十四张都抽过了。点“重新洗牌”从头开始。', '重新洗牌']);
    await page.locator('[data-card-draw]').click();
    eq('G2', '再点一次从头开始', await page.locator('[data-card-count]').innerText(), '第 1 张 / 共 24 张');
    await shot(page, 'g2-cards.png');
    await page.locator('[data-card-shuffle]').click();
    eq('G2', '重新洗牌回到未抽状态', await page.locator('[data-card-count]').innerText(), '重新洗过了，从第一张开始。');
    await page.evaluate(() => { window.__printed = 0; window.__openAtPrint = false; window.print = () => { window.__printed++; window.__openAtPrint = document.querySelector('.deck-all').open; }; });
    await page.locator('[data-card-print]').click();
    await page.waitForTimeout(250);
    eq('G2', '打印时会展开整副卡并调用打印', [await page.evaluate(() => window.__printed), await page.evaluate(() => window.__openAtPrint)], [1, true]);
    eq('G2', '整副卡一共 24 张', await page.locator('.print-card').count(), 24);
    await page.locator('.deck-all').evaluate((d) => d.scrollIntoView());
    await shot(page, 'g2-cards-all.png');
  });

  await group('G3 照护愿望', async () => {
    await page.goto('ahead.html', { waitUntil: 'load' });
    eq('G3', '六个问题', await page.locator('[data-wish]').count(), 6);
    const ta = page.locator('#wish-1');
    await ta.fill('早上能自己走到窗边');
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('d3.wishes') || '{}').w1 || '') === '早上能自己走到窗边', null, { timeout: 3000 });
    eq('G3', '自动保存到本机', await page.locator('[data-wishes-saved]').innerText(), '已保存在这台设备上。');
    await page.reload({ waitUntil: 'load' });
    eq('G3', '刷新后还在', await page.locator('#wish-1').inputValue(), '早上能自己走到窗边');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.locator('[data-wishes-export]').click()]);
    const file = fs.readFileSync(await dl.path(), 'utf8');
    check('G3', '导出的文本含问题、答案和“不是法律文件”', file.includes('一个好的日子') && file.includes('早上能自己走到窗边') && file.includes('不是法律文件'), file.slice(0, 80));
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.locator('[data-wishes-print]').click();
    await page.waitForTimeout(150);
    const pv = await page.locator('[data-wishes-printout]').innerText();
    check('G3', '打印稿包含答案并调用打印', (await page.evaluate(() => window.__printed)) === 1 && pv.includes('早上能自己走到窗边'), pv.slice(0, 80));
    await shot(page, 'g3-wishes.png');
    const clear = page.locator('[data-wishes-clear]');
    await clear.click();
    check('G3', '第一次点删除只是确认', (await page.locator('#wish-1').inputValue()) === '早上能自己走到窗边');
    await clear.click();
    eq('G3', '确认后清空并删除存储', [await page.locator('#wish-1').inputValue(), await page.evaluate(() => localStorage.getItem('d3.wishes'))], ['', null]);
  });

  await group('G4 身后清单', async () => {
    await page.goto('after.html', { waitUntil: 'load' });
    eq('G4', '20 项', await page.locator('input[data-check]').count(), 20);
    eq('G4', '初始进度', await page.locator('[data-check-count]').innerText(), '已勾选 0 / 20');
    for (const k of ['a1', 'b2', 'd3']) await page.locator('input[data-check="' + k + '"]').check();
    eq('G4', '勾选三项', await page.locator('[data-check-count]').innerText(), '已勾选 3 / 20');
    eq('G4', '写入本机存储', JSON.parse(await page.evaluate(() => localStorage.getItem('d3.after'))), ['a1', 'b2', 'd3']);
    await page.reload({ waitUntil: 'load' });
    eq('G4', '刷新后恢复勾选', [await page.locator('input[data-check="a1"]').isChecked(), await page.locator('[data-check-count]').innerText()], [true, '已勾选 3 / 20']);
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.locator('[data-check-print]').click();
    eq('G4', '打印按钮调用打印', await page.evaluate(() => window.__printed), 1);
    await shot(page, 'g4-after.png');
    const clear = page.locator('[data-check-clear]');
    await clear.click();
    await clear.click();
    eq('G4', '清空勾选', [await page.locator('[data-check-count]').innerText(), await page.evaluate(() => localStorage.getItem('d3.after'))], ['已勾选 0 / 20', null]);
    await page.goto('ahead.html', { waitUntil: 'load' });
    await page.locator('#wish-2').fill('让妹妹替我说话');
    await page.waitForFunction(() => !!localStorage.getItem('d3.wishes'));
    await page.goto('after.html', { waitUntil: 'load' });
    await page.locator('input[data-check="c1"]').check();
    await page.goto('stop.html', { waitUntil: 'load' });
    const sc = page.locator('section#data [data-clear]');
    await sc.click(); await sc.click();
    eq('G4', '“清除本机数据”也清掉照护愿望和清单', await page.evaluate(() => [localStorage.getItem('d3.wishes'), localStorage.getItem('d3.after')]), [null, null]);
  });

  await group('G5 手机上的工具', async () => {
    const ctxM = await browser.newContext({ baseURL: BASE, locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const pM = await ctxM.newPage();
    for (const p of ['tools', 'cards', 'ahead', 'after']) {
      await pM.goto(p + '.html', { waitUntil: 'load' });
      eq('G5', p + '：没有横向溢出', await pM.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
      await shot(pM, 'g5-m390-' + p + '.png');
    }
    await pM.goto('cards.html', { waitUntil: 'load' });
    await pM.locator('[data-card-draw]').tap();
    check('G5', '手机上可以抽卡', (await pM.locator('[data-card-count]').innerText()).includes('第 1 张'));
    await ctxM.close();
  });
  await ctx.close();
}

/* ---------- E：文字对比度（浅色和深色） ---------- */
async function partE(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  const summary = {};
  for (const mode of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: mode });
    for (const p of PAGES) {
      await page.goto(p + '.html', { waitUntil: 'load' });
      // 把所有 details / 弹层内容展开后再量一次，这样折起来的文字也算进去
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      const r = await page.evaluate(CONTRAST);
      summary[mode + '/' + p] = r;
    }
  }
  await ctx.close();
  return summary;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const heights = {}, contrast = {};
  const t0 = Date.now();
  if (on('A')) Object.assign(heights, await partA(browser));
  if (on('B')) await partB(browser);
  if (on('C')) await partC(browser);
  if (on('D')) await partD(browser);
  if (on('F')) await partF(browser);
  if (on('G')) await partG(browser);
  if (on('E')) Object.assign(contrast, await partE(browser));
  await browser.close();
  fs.writeFileSync(path.join(__dirname, 'result.json'), JSON.stringify({ results, errors, heights, contrast }, null, 1));
  const failed = results.filter((r) => !r.pass);
  console.log('检查项：' + results.length + '，通过：' + (results.length - failed.length) + '，未通过：' + failed.length + '，用时 ' + Math.round((Date.now() - t0) / 1000) + ' 秒');
  for (const r of failed) console.log('  ✗ [' + r.part + '] ' + r.name + (r.detail ? '\n      ' + r.detail : ''));
  const byPart = {};
  results.forEach((r) => { byPart[r.part] = byPart[r.part] || [0, 0]; byPart[r.part][r.pass ? 0 : 1]++; });
  console.log('分组：' + Object.keys(byPart).map((k) => k + ' ' + byPart[k][0] + '✓/' + byPart[k][1] + '✗').join('  '));
  if (errors.length) console.log('控制台与网络记录：\n' + errors.slice(0, 20).map((e) => '  ' + e.tag + ' ' + e.type + ' ' + e.text).join('\n'));
  console.log('页面高度：' + JSON.stringify(heights));
})();
