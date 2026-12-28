// SPDX-License-Identifier: AGPL-3.0-or-later
// Контраст текста и фона во всех встроенных темах и во всех редакторах (WCAG AA: 4,5:1, для крупного текста 3:1).
// Фон берётся с настоящего снимка окна: текст прячется, снимок читается на холсте, поэтому градиенты, картинки и
// полупрозрачные слои учитываются. Проверяются надписи, значения и подсказки в полях ввода; сцены: вкладки ленты,
// меню и окна, которые открывают кнопки ленты, меню по правой кнопке, разделы окна «Файл».
// Запуск из корня: у нужных редакторов запущен vite (порты ниже; для Table сначала npm run engine), затем
//   node app/shared/tests/theme-contrast.mjs [--app=table,text] [id темы ...]
// Выход 1, если есть пары хуже порога. ENS_CHROMIUM=путь к Chromium (например 128).
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../table/package.json', import.meta.url));
const { chromium } = require('playwright');
const PORTS = { table: 5173, text: 5174, slides: 5176, dialog: 5178, pdf: 5179 };
const args = process.argv.slice(2);
const apps = args.find((a) => a.startsWith('--app='))?.slice(6).split(',') ?? Object.keys(PORTS);
let ids = args.filter((a) => !a.startsWith('--'));
const ROOT = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const HIDE = '*,*::placeholder{color:transparent!important;text-shadow:none!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important}';

/** Надписи, значения и подсказки полей, видимые сейчас (не закрытые другими окнами). */
function collect() {
  const out = [];
  const pen = document.createElement('canvas').getContext('2d');
  const seen = (el) => !el.closest('canvas, script, style, [hidden], :disabled, [aria-disabled="true"], .disabled');
  const opacity = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
  const add = (el, txt, b, color, extra = 1) => {
    // Не оформление программы: образцы значков условного форматирования, линейка и текст самого документа;
    // всплывающее сообщение гаснет за время снимка.
    if (el.closest('.cf-menu b, .cf-icons, [class*=ruler], .ProseMirror, .toast')) return;
    if (getComputedStyle(el).overflowX !== 'visible') { // обрезанный многоточием текст меряем по видимой части
      const c = el.getBoundingClientRect(), w = Math.min(b.right, c.right) - Math.max(b.left, c.left);
      if (w > 0) b = new DOMRect(Math.max(b.left, c.left), b.top, w, b.height);
    }
    if (b.width < 3 || b.height < 3 || b.bottom < 0 || b.right < 0 || b.top > innerHeight || b.left > innerWidth) return;
    const cs = getComputedStyle(el);
    const op = opacity(el) * extra;
    if (cs.visibility !== 'visible' || cs.display === 'none' || op < 0.05) return;
    for (const dx of [Math.min(b.width / 2, 6), b.width / 2, b.width - Math.min(b.width / 2, 3)]) { // начало, середина, конец
      const top = document.elementFromPoint(Math.min(innerWidth - 1, b.left + dx), Math.min(innerHeight - 1, b.top + b.height / 2));
      // Копия строки формул с цветными ссылками лежит под прозрачным полем: оно ей не помеха.
      if (top?.id === 'formula' && el.closest('.formula-mirror')) continue;
      if (top && top !== el && !el.contains(top) && !(cs.pointerEvents === 'none' && top.contains(el))) return; // закрыто меню или окном, обрезано прокруткой
    }
    out.push({ txt: txt.slice(0, 30), color, op, size: parseFloat(cs.fontSize), bold: +cs.fontWeight >= 700, x: b.left, y: b.top, w: b.width, h: b.height, cls: (el.getAttribute('class') || el.tagName).slice(0, 40) });
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const txt = n.textContent.trim(), el = n.parentElement;
    if (!txt || !el || !seen(el) || el.closest('option')) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    add(el, txt, r.getBoundingClientRect(), el instanceof SVGElement ? getComputedStyle(el).fill : getComputedStyle(el).color);
  }
  for (const el of document.querySelectorAll('input, textarea, select')) {
    if (!seen(el) || /^(checkbox|radio|color|range|file|hidden|image)$/.test(el.type)) continue;
    const value = el.tagName === 'SELECT' ? el.selectedOptions[0]?.text ?? '' : el.value;
    const txt = value || el.placeholder || '';
    if (!txt.trim()) continue;
    const cs = getComputedStyle(el), ph = value ? null : getComputedStyle(el, '::placeholder');
    // Буквы рисуются цветом -webkit-text-fill-color (он может не совпадать с color); прозрачное поле строки формул — не в счёт.
    const ink = cs.webkitTextFillColor || cs.color;
    if (value && ink === 'rgba(0, 0, 0, 0)') continue;
    pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const b = el.getBoundingClientRect(), left = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const width = Math.min(pen.measureText(txt).width, b.right - left - 4), height = Math.min(b.height - 6, parseFloat(cs.fontSize));
    add(el, (value ? '' : 'подсказка: ') + txt, new DOMRect(left, b.top + (b.height - height) / 2, width, height), ph ? ph.color : ink, ph ? +ph.opacity : 1);
  }
  return out;
}

let shot = 0;
async function measure(page, found, scene) {
  // Без наведения и рамки фокуса на нажатой кнопке: меряем обычный вид.
  await page.mouse.move(1399, 799);
  await page.evaluate(() => { if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur(); });
  await page.waitForTimeout(120);
  const items = await page.evaluate(collect);
  if (!items.length) return;
  const style = await page.addStyleTag({ content: HIDE });
  const png = (await page.screenshot()).toString('base64');
  await style.evaluate((s) => s.remove());
  const res = await page.evaluate(async ({ items, png }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
    const pix = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (color) => { pix.clearRect(0, 0, 1, 1); pix.fillStyle = color; pix.fillRect(0, 0, 1, 1); const d = pix.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    return items.map((it) => {
      const m = rgba(it.color), a = m[3] * it.op;
      const x = Math.max(0, Math.floor(it.x)), y = Math.max(0, Math.floor(it.y));
      const w = Math.max(1, Math.min(Math.ceil(it.w), c.width - x)), h = Math.max(1, Math.min(Math.ceil(it.h), c.height - y));
      const d = g.getImageData(x, y, w, h).data;
      const ratios = [];
      const step = Math.max(1, Math.floor(d.length / 4 / 200)) * 4;
      for (let i = 0; i < d.length; i += step) {
        const l1 = lum(m[0] * a + d[i] * (1 - a), m[1] * a + d[i + 1] * (1 - a), m[2] * a + d[i + 2] * (1 - a)), l2 = lum(d[i], d[i + 1], d[i + 2]);
        ratios.push([(Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`]);
      }
      ratios.sort((p, q) => p[0] - q[0]);
      const [ratio, bg] = ratios[Math.floor(ratios.length * 0.03)]; // единичные точки (линия, снежинка) не в счёт
      return { ...it, ratio, bg };
    });
  }, { items, png });
  if (process.env.ENS_SHOTS && res.some((r) => r.ratio < 3 && !r.cls.match(/palette-none|^text$/) && new RegExp(process.env.ENS_RE ?? ".").test(r.cls))) await page.screenshot({ path: `${process.env.ENS_SHOTS}/${shot++}-${scene.replace(/[^\p{L}\p{N}]+/gu, '_')}.png` });
  for (const r of res) {
    if (r.cls.includes('app-mark')) continue; // логотип с обводкой, текст белый по замыслу
    const large = r.size >= 24 || (r.size >= 18.66 && r.bold);
    const key = `${r.cls}|${r.txt}`;
    if (r.ratio < (large ? 3 : 4.5) && !(found.get(key)?.ratio < r.ratio)) found.set(key, { ...r, scene });
  }
}

/** ENS-Table: набор в ячейке и в строке формул (с цветными ссылками) читается в любой теме. */
async function typing(page, found) {
  await closeAll(page);
  await page.locator('#cell-editor').focus();
  await page.keyboard.type('Проверка ввода 123');
  await measure(page, found, 'ввод в ячейке');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await page.locator('#formula').click();
  await page.keyboard.type('=СУММ(B2:B4)+C3*D5+E6 & "текст"');
  await measure(page, found, 'строка формул и ячейка');
  await page.keyboard.press('Escape');
}

const popup = () => !!document.querySelector('.context-menu, .cf-menu, .palette, .modal, .overlay:not([hidden]), dialog[open]');
async function closeAll(page) {
  for (let i = 0; i < 3 && await page.evaluate(popup); i++) {
    await page.keyboard.press('Escape');
    await page.mouse.click(1395, 500);
  }
}

async function open(url, theme) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 800 }, acceptDownloads: false });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  page.on('filechooser', () => {});
  await page.addInitScript((t) => { window.print = () => {}; localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, themeMotion: false, theme: t })); }, theme);
  await page.goto(url);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.waitForTimeout(1800);
  return { ctx, page };
}

// Разобранные случаи, не считающиеся ошибкой: мгновенная подсветка группы и лепесток рисунка темы на краю надписи.
const KNOWN = [['text', 'spring', 'Стиль применяется'], ['text', 'teacher', 'Отмена']];
let bad = 0;
function report(app, id, found) {
  for (const [a, t, text] of KNOWN) if (a === app && t === id) for (const [key, r] of found) if (r.txt.startsWith(text) && r.ratio >= 4) found.delete(key);
  console.log(`${found.size ? 'FAIL' : 'OK  '} ${app}, тема «${id}»: пар хуже порога ${found.size}`);
  for (const r of [...found.values()].sort((a, b) => a.ratio - b.ratio).slice(0, Number(process.env.ENS_TOP ?? 12))) {
    console.log(`      ${r.ratio.toFixed(2)}  «${r.txt}» ${r.color} на ${r.bg}  [${r.cls}] (${r.scene})`);
  }
  bad += found.size;
}
for (const app of apps) {
  const url = `http://localhost:${PORTS[app]}/`;
  if (!ids.length) {
    const { ctx, page } = await open(url, 'classic');
    ids = await page.evaluate(async (root) => (await import(`/@fs${root}/app/shared/src/themes.ts`)).allThemes().map((t) => t.id), ROOT);
    await ctx.close();
  }
  for (const id of ids) {
    const { ctx, page } = await open(url, id);
    const found = new Map();
    // ENS_ONLY=typing — только поля ввода (быстро, по всем темам).
    if (process.env.ENS_ONLY === 'typing') {
      if (app === 'table') await typing(page, found);
      report(app, id, found);
      await ctx.close();
      continue;
    }
    if (app === 'table') await typing(page, found);
    await measure(page, found, 'окно');
    const tabs = page.locator('.tabs .tab:not(.file)');
    for (let t = 0, n = await tabs.count(); t < n; t++) {
      await closeAll(page);
      await tabs.nth(t).click({ timeout: 1000 }).catch(() => {});
      const name = (await tabs.nth(t).textContent().catch(() => ''))?.trim();
      await measure(page, found, name);
      // Окна и меню, которые открывают кнопки этой вкладки.
      const buttons = page.locator('.ribbon button:visible:not(:disabled)');
      for (let i = 0, k = Math.min(await buttons.count(), 40); i < k; i++) {
        await buttons.nth(i).click({ timeout: 500 }).catch(() => {});
        if (await page.evaluate(popup)) { await measure(page, found, `${name}: кнопка ${i + 1}`); await closeAll(page); }
      }
    }
    await closeAll(page);
    await page.mouse.click(500, 450, { button: 'right' });
    await measure(page, found, 'меню по правой кнопке');
    await closeAll(page);
    const file = page.locator('.tab.file').first();
    if (await file.count()) {
      await file.click({ timeout: 1000 }).catch(() => {});
      await measure(page, found, 'Файл');
      const nav = page.locator('.bs-nav button:visible');
      for (let i = 0, k = await nav.count(); i < k; i++) {
        const text = (await nav.nth(i).textContent().catch(() => ''))?.trim() ?? '';
        if (!/Сведения|Создать|Открыть|Параметры|Справка|О программе|Печать/.test(text)) continue;
        await nav.nth(i).click({ timeout: 800 }).catch(() => {});
        await measure(page, found, `Файл: ${text}`);
        await closeAll(page);
        if (!(await page.locator('.bs-nav:visible').count())) await file.click({ timeout: 800 }).catch(() => {});
      }
    }
    report(app, id, found);
    await ctx.close();
  }
}
await browser.close();
process.exit(bad ? 1 : 0);
