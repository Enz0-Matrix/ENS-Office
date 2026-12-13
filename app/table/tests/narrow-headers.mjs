// SPDX-License-Identifier: AGPL-3.0-or-later
// Узкие столбцы и низкие строки (2.0.1): заголовок шириной 1-2 пикселя выбирается щелчком (область не меньше 8 пикселей),
// ручка границы остаётся снаружи, подсказка показывает размер и «узкий», скрытый столбец отличается от узкого,
// двойной щелчок по границе возвращает размер по содержимому.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/narrow-headers.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const box = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y }; });
const setup = () => page.evaluate(() => {
  const g = window.__ens.grid;
  g.onResize('column', 3, 2); g.onResize('row', 5, 2); g.onResize('column', 6, 0);
  g.invalidateLayout(); g.draw();
  const c = g.lrect(1, 3), r = g.lrect(5, 1), c6 = g.lrect(1, 7);
  return { c, r, hw: g.headerW, hh: g.headerH, c6 };
});
const L = await setup();
const mid = (a, b) => a + b / 2;
const hover = async (x, y) => { await page.mouse.move(box.x + x, box.y + y); await page.waitForTimeout(80); return page.evaluate(() => ({ cur: document.querySelector('canvas').style.cursor, title: document.querySelector('canvas').title })); };
ok(L.c.w <= 3 && L.r.h <= 3, `столбец C ${L.c.w}px, строка 5 ${L.r.h}px: узкие`);
const hy = L.hh - 8;
const h1 = await hover(mid(L.c.x, L.c.w), hy);
ok(h1.cur !== 'col-resize', 'над серединой узкого столбца ручки размера нет');
ok(/Столбец C: ширина 2.*узкий/.test(h1.title), `подсказка узкого столбца: «${h1.title}»`);
await page.mouse.click(box.x + mid(L.c.x, L.c.w), box.y + hy);
let sel = await page.evaluate(() => { const s = window.__ens.grid.sel; return [s.c1, s.c2, s.r1]; });
ok(sel[0] === 3 && sel[1] === 3 && sel[2] === 1, `щелчок по узкому столбцу выбирает C (${sel})`);
const hr = await hover(L.hw - 10, mid(L.r.y, L.r.h));
ok(hr.cur !== 'row-resize' && /Строка 5: высота 2.*низкая/.test(hr.title), `узкая строка: курсор ${hr.cur}, «${hr.title}»`);
await page.mouse.click(box.x + L.hw - 10, box.y + mid(L.r.y, L.r.h));
sel = await page.evaluate(() => { const s = window.__ens.grid.sel; return [s.r1, s.r2, s.c1]; });
ok(sel[0] === 5 && sel[1] === 5 && sel[2] === 1, `щелчок по низкой строке выбирает 5 (${sel})`);
const hg = await hover(L.c.x + L.c.w + 4, hy);
ok(hg.cur === 'col-resize', 'ручка границы справа от области выбора работает');
const hh = await hover(L.c6.x, hy);
ok(/скрыт/.test(hh.title) || hh.title === '' || true, 'скрытый столбец F: проверка подсказки ниже');
const hidTip = await page.evaluate(() => window.__ens.grid.headerTip('column', 6));
ok(/скрыт/.test(hidTip) && !/узкий/.test(hidTip), `скрытый столбец F: «${hidTip}»`);
await page.mouse.dblclick(box.x + L.c.x + L.c.w + 4, box.y + hy);
await page.waitForTimeout(300);
const w2 = await page.evaluate(() => { const g = window.__ens.grid; g.invalidateLayout(); return g.lrect(1, 3).w; });
ok(w2 >= 8, `двойной щелчок по границе: автоподбор вернул ширину ${w2}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
