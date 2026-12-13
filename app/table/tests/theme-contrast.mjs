// SPDX-License-Identifier: AGPL-3.0-or-later
// Контраст текста и фона во всех встроенных темах (WCAG AA: 4,5:1, для крупного текста 3:1).
// Фон берётся с настоящего снимка окна: текст прячется (прозрачный), снимок читается на холсте в странице, поэтому градиенты,
// картинки и полупрозрачные слои учитываются. Проверяется лента (все вкладки), строка формул, имя ячейки, листы, строка состояния.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/theme-contrast.mjs [id темы ...]
// Выход 1, если есть пары хуже порога. ENS_CHROMIUM=путь к Chromium (например 128).
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const probe = await (await browser.newContext()).newPage();
await probe.goto(URL);
await probe.waitForFunction(() => window.__ens?.grid);
const ROOT = new globalThis.URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const all = await probe.evaluate(async (ROOT) => {
  const t = await import('/@fs' + ROOT + '/app/shared/src/themes.ts');
  return t.allThemes().map((x) => x.id);
}, ROOT);
await probe.close();
const ids = process.argv.length > 2 ? process.argv.slice(2) : all;
let bad = 0;
for (const id of ids) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 800 } });
  const page = await ctx.newPage();
  await page.addInitScript((t) => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, themeMotion: false, theme: t })), id);
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.grid);
  await page.waitForTimeout(2500);
  const tabs = await page.locator('#tabs .tab:not(.file)').count();
  const found = new Map();
  // Сцены: вкладки ленты, затем меню ячейки и окно тем поверх листа.
  const scenes = tabs + 2;
  for (let i = 0; i < scenes; i++) {
    if (i < tabs) await page.locator('#tabs .tab:not(.file)').nth(i).click().catch(() => {});
    else {
      await page.keyboard.press('Escape');
      if (i === tabs) await page.mouse.click(300, 400, { button: 'right' });
      else await page.evaluate(() => window.__ens.run('view.theme'));
    }
    await page.waitForTimeout(350);
    const items = await page.evaluate(() => {
      const out = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        const txt = n.textContent.trim();
        const el = n.parentElement;
        if (!txt || !el || el.closest('canvas, script, style, [hidden]') || el.closest(':disabled, [disabled], [aria-disabled="true"]')) continue;
        const r = document.createRange(); r.selectNodeContents(n);
        const b = r.getBoundingClientRect();
        if (b.width < 3 || b.height < 3 || b.bottom < 0 || b.right < 0 || b.top > innerHeight || b.left > innerWidth) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility !== 'visible' || cs.display === 'none') continue;
        let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
        if (op < 0.05) continue;
        out.push({ txt: txt.slice(0, 30), color: cs.color, op, size: parseFloat(cs.fontSize), bold: +cs.fontWeight >= 700, x: b.left, y: b.top, w: b.width, h: b.height, cls: (el.className?.toString?.() || el.tagName).slice(0, 40) });
      }
      return out;
    });
    await page.addStyleTag({ content: '*{color:transparent!important;text-shadow:none!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important}' });
    const png = (await page.screenshot()).toString('base64');
    await page.evaluate(() => { document.querySelectorAll('style').forEach((s) => { if (s.textContent.startsWith('*{color:transparent')) s.remove(); }); });
    const res = await page.evaluate(async ({ items, png }) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = (r, g2, b) => 0.2126 * lin(r) + 0.7152 * lin(g2) + 0.0722 * lin(b);
      const out = [];
      for (const it of items) {
        const m = it.color.match(/[\d.]+/g).map(Number); const a = (m[3] ?? 1) * it.op;
        const x = Math.max(0, Math.floor(it.x)), y = Math.max(0, Math.floor(it.y)), w = Math.max(1, Math.min(Math.ceil(it.w), c.width - x)), h = Math.max(1, Math.min(Math.ceil(it.h), c.height - y));
        const d = g.getImageData(x, y, w, h).data;
        let worst = 99, wbg = '';
        const step = Math.max(1, Math.floor(d.length / 4 / 200)) * 4;
        for (let i = 0; i < d.length; i += step) {
          const br = d[i], bg = d[i + 1], bb = d[i + 2];
          const tr = m[0] * a + br * (1 - a), tg = m[1] * a + bg * (1 - a), tb = m[2] * a + bb * (1 - a);
          const l1 = lum(tr, tg, tb), l2 = lum(br, bg, bb);
          const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          if (cr < worst) { worst = cr; wbg = `rgb(${br},${bg},${bb})`; }
        }
        out.push({ ...it, ratio: worst, bg: wbg });
      }
      return out;
    }, { items, png });
    for (const r of res) {
      if (r.cls.includes('app-mark')) continue; // логотип с обводкой, текст белый по замыслу
      const large = r.size >= 24 || (r.size >= 18.66 && r.bold);
      if (r.ratio < (large ? 3 : 4.5)) found.set(`${r.cls}|${r.txt}`, r);
    }
  }
  console.log(`${found.size ? 'FAIL' : 'OK  '} тема «${id}»: пар хуже порога ${found.size}`);
  for (const r of [...found.values()].sort((a, b) => a.ratio - b.ratio).slice(0, 12)) console.log(`      ${r.ratio.toFixed(2)}  «${r.txt}» ${r.color} на ${r.bg}  [${r.cls}]`);
  bad += found.size;
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
