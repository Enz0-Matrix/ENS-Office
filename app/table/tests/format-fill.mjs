// SPDX-License-Identifier: AGPL-3.0-or-later
// Заполнитель «*x» в числовом формате: части числа расходятся по краям ячейки.
// Запуск: npx vite --port 5173; node tests/format-fill.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 900, height: 500 }, deviceScaleFactor: 2 })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.evaluate(() => {
  const m = window.__ens.model();
  const acc = '_-* # ##0 "₽"_-;-* # ##0 "₽"_-;_-* "-" "₽"_-';
  [['1234', acc], ['-56', acc], ['0', acc], ['7', '0*.']].forEach(([v, f], i) => {
    m.setUserInput(0, i + 1, 2, v);
    m.updateRangeStyle({ sheet: 0, row: i + 1, column: 2, width: 1, height: 1 }, 'num_fmt', f);
  });
  m.setColumnsWidth(0, 2, 2, 160);
});
/** Что написано на холсте: текст и куда. */
const drawn = await page.evaluate(() => new Promise((done) => {
  const out = [], proto = CanvasRenderingContext2D.prototype, real = proto.fillText;
  proto.fillText = function (t, x, y) { out.push({ t: String(t), align: this.textAlign }); return real.call(this, t, x, y); };
  window.__ens.grid.render();
  requestAnimationFrame(() => requestAnimationFrame(() => { proto.fillText = real; done(out); }));
}));
ok(drawn.some((d) => d.align === 'right' && /1\s234 ₽/.test(d.t)), 'число прижато вправо');
ok(drawn.some((d) => d.align === 'left' && d.t.trim() === '-'), 'минус — у левого края');
ok(drawn.some((d) => d.t.trim() === '- ₽'), 'ноль — прочерк без кавычек');
ok(drawn.some((d) => /^7\.{10,}$/.test(d.t)), 'знак повторяется до края ячейки');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT, clip: { x: 0, y: 190, width: 420, height: 170 } });
ok(!errors.length, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
