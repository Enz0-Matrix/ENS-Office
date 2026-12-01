// SPDX-License-Identifier: AGPL-3.0-or-later
// Отрисовка листа с фильтром не обходит скрытые строки (1.7.0).
// Раньше окно по высоте накрывало ВСЕ скрытые строки подряд, и каждый кадр спрашивал у движка стиль, значение и тип
// десятков тысяч невидимых ячеек (отчёт пользователя РЕД ОС 7: ≈53 тыс. вызовов getCellStyle на кадр, кадр 2–3 с).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/hidden-rows-draw.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const FILE = process.env.ENS_DEMO ?? fileURLToPath(new globalThis.URL('../../text/tests/fixtures/windows/demo-heavy.xlsx', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1745, height: 908 }, deviceScaleFactor: 1.1 })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.setInputFiles('#file-input', FILE);
await page.waitForSelector('canvas', { timeout: 120000 });
await page.waitForTimeout(4000);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(() => {
  const m = window.__ens.model(), g = window.__ens.grid, cv = document.querySelector('canvas'), ctx = cv.getContext('2d');
  const proto = Object.getPrototypeOf(m), cnt = {}, orig = {};
  for (const n of ['getCellStyle', 'getFormattedCellValue']) { orig[n] = proto[n]; proto[n] = function (...a) { cnt[n] = (cnt[n] || 0) + 1; return orig[n].apply(this, a); }; }
  const frame = () => { for (const k of Object.keys(cnt)) cnt[k] = 0; const t = performance.now(); g.draw(); ctx.getImageData(0, 0, 1, 1); return { ms: Math.round(performance.now() - t), style: cnt.getCellStyle ?? 0, value: cnt.getFormattedCellValue ?? 0 }; };
  frame();
  const open = frame();
  // Как фильтр, оставивший мало строк, далеко друг от друга: видна каждая сотая, остальные скрыты.
  // Окно по высоте накрывает тогда все 3500 строк листа, хотя на экране их ≈20.
  for (let row = 2; row <= 3500; row++) if (row % 100 !== 0) m.setRowsHidden(0, row, row, true);
  g.invalidateLayout();
  frame();
  const hidden = frame();
  const stats = { ...g.drawStats };
  for (const n of Object.keys(orig)) proto[n] = orig[n];
  return { open, hidden, stats };
});
ok(r.hidden.style < 3000, `getCellStyle на кадр при скрытых строках: ${r.hidden.style} (без исправления ≈43 000); без фильтра ${r.open.style}`);
ok(r.hidden.value < 3000, `getFormattedCellValue на кадр: ${r.hidden.value}`);
ok(r.stats.maxCells > 0 && r.stats.maxCells < 3000, `счётчик отрисовки (для отчёта о скорости): кадров ${r.stats.frames}, ячеек на кадр не больше ${r.stats.maxCells}`);
ok(r.hidden.ms < 300, `кадр при скрытых строках: ${r.hidden.ms} мс`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
