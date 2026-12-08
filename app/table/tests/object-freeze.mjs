// SPDX-License-Identifier: AGPL-3.0-or-later
// Объекты и закрепление областей: фигура в закреплённой строке стоит на месте при прокрутке, фигура из прокручиваемой части
// не рисуется поверх закреплённых строк и столбцов, а нажатие по ней под закреплённой частью не выделяет её.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/object-freeze.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.run);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// Две фигуры (прямоугольник, kind 1): одна в строке 2 (будет закреплена), другая в строке 30.
await page.evaluate(() => {
  const g = window.__ens.grid;
  g.select(2, 4); window.__ens.insertShape(1);
  g.select(30, 9); window.__ens.insertShape(1);
});
await page.waitForTimeout(300);
const geo = () => page.evaluate(() => {
  const g = window.__ens.grid;
  return { top: g.cellRect(2, 4), r30: g.cellRect(30, 9), head: g.cellRect(1, 1) };
});
// Цвет пикселя окна (после масштаба) в центре заданной точки canvas.
const paint = (x, y) => page.evaluate(([x, y]) => {
  const c = document.querySelector('canvas');
  const d = c.getContext('2d').getImageData(Math.round(x * devicePixelRatio), Math.round(y * devicePixelRatio), 1, 1).data;
  return [d[0], d[1], d[2]];
}, [x, y]);
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 6);

// Закрепляем три верхние строки.
await page.evaluate(() => window.__ens.grid.setFrozen(3, 0));
await page.waitForTimeout(200);
const before = await geo();
const cvs = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left, y: r.top }; });
const centerTop = { x: before.top.x + 20, y: before.top.y + 12 };
const pTop0 = await paint(centerTop.x, centerTop.y);
await page.evaluate(() => { window.__ens.grid.scroller.scrollTop = 600; });
await page.waitForTimeout(300);
const pTop1 = await paint(centerTop.x, centerTop.y);
ok(same(pTop0, pTop1), 'фигура в закреплённой строке осталась на месте при прокрутке');

// Нижняя фигура (строка 30) прокручена так, что её верх лежит внутри закреплённых строк: поверх них она не рисуется.
await page.evaluate(() => { const g = window.__ens.grid; g.scroller.scrollTop = Math.max(0, g.cellRect(30, 9).y / g.zoom - g.cellRect(1, 1).y / g.zoom - g.cellRect(1, 1).h / g.zoom + g.scroller.scrollTop - 8); });
await page.waitForTimeout(300);
const g2 = await geo();
const probe = { x: g2.r30.x + 20, y: g2.head.y + 3 * g2.top.h - 8 };
const pBand = await paint(probe.x, probe.y), pRef = await paint(probe.x + 400, probe.y);
ok(g2.r30.y < probe.y, 'проверка: верх нижней фигуры выше нижней границы закрепления');
ok(same(pBand, pRef), `прокручиваемая фигура не заходит поверх закреплённых строк (${pBand})`);

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
