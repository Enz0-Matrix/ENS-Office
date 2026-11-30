// SPDX-License-Identifier: AGPL-3.0-or-later
// Прокрутка листа не упирается в 1000-ю строку и не требует «подталкивать» стрелкой (1.7.0).
// Раньше высота прокручиваемого блока = max(1000, выделенная строка + 200): колесо и полоса дальше не пускали.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/scroll-extent.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const ROWS = 3500;
await page.evaluate((n) => {
  const m = window.__ens.model();
  m.pauseEvaluation?.();
  for (let r = 1; r <= n; r++) m.setUserInput(0, r, 1, String(r));
  m.resumeEvaluation?.();
  window.__ens.grid.invalidateLayout();
}, ROWS);
const metrics = () => page.evaluate(() => { const s = document.querySelector('.grid-scroller'); return { top: s.scrollTop, height: s.scrollHeight, view: s.clientHeight }; });

const m0 = await metrics();
ok(m0.height >= (ROWS + 150) * 20, `блок листа покрывает все данные (${m0.height} px при ${ROWS} строках)`);

// Колесо вниз: добираемся до конца данных без нажатия стрелок.
await page.mouse.move(600, 400);
for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(20); }
await page.waitForTimeout(200);
const m1 = await metrics();
const firstRow = await page.evaluate(() => Math.floor(document.querySelector('.grid-scroller').scrollTop / 20) + 1);
ok(firstRow > 1000, `колесо проходит 1000-ю строку (верхняя видимая ≈ ${firstRow})`);
ok(m1.top + m1.view > ROWS * 20, `колесо доходит до конца данных (${Math.round((m1.top + m1.view) / 20)} из ${ROWS})`);

// Продолжаем вниз: блок подрастает, лист не «упирается».
const before = m1.height;
for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(20); }
await page.waitForTimeout(200);
const m2 = await metrics();
ok(m2.height > before, `ниже данных блок подрастает (${before} → ${m2.height} px)`);
ok(m2.top > m1.top, 'прокрутка продолжается ниже последних данных');

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
