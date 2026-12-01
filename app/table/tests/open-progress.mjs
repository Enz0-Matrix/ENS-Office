// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие большого xlsx: окно «Открытие файла» с процентами, отмена, понятное сообщение при нехватке памяти (open-xlsx.ts, ADR-027).
// Файл больше 3 МБ собирается тут же в странице (случайные числа и строки плохо сжимаются), поэтому CI не нужен большой файл.
// Для настоящей выгрузки из 1С: ENS_BIG_FILE=путь node tests/open-progress.mjs (открытие ≈10 с на Linux).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/open-progress.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [], alerts = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => { alerts.push(d.message()); d.dismiss(); });
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// 1. Файл: 160 тысяч строк × 3 столбца случайных чисел и строк (> 3 МБ).
const b64 = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const m = E.newWorkbook('ru');
  m.pauseEvaluation();
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let r = 1; r <= 160000; r++) {
    m.setUserInput(0, r, 1, String(Math.round(rnd() * 1e7) / 100));
    m.setUserInput(0, r, 2, 'К' + Math.floor(rnd() * 1e9));
    m.setUserInput(0, r, 3, String(Math.floor(rnd() * 1e9)));
  }
  m.resumeEvaluation();
  const x = m.toXlsx();
  let s = ''; for (let i = 0; i < x.length; i += 0x8000) s += String.fromCharCode(...x.subarray(i, i + 0x8000));
  return btoa(s);
});
const buffer = Buffer.from(b64, 'base64');
ok(buffer.length > 3 * 1048576, `файл для проверки: ${(buffer.length / 1048576).toFixed(1)} МБ (> 3 МБ — открывается с окном прогресса)`);

// 2. Открытие с процентами.
const seen = [], logo = [];
let shots = 0;
const poll = setInterval(async () => {
  try {
    const t = await page.evaluate(() => document.querySelector('[role=dialog] [data-f=text]')?.textContent ?? null);
    if (t && seen[seen.length - 1] !== t) seen.push(t);
    const a = await page.evaluate(() => { const c = document.querySelector('[role=dialog] .ens-open-logo .c'); return c ? getComputedStyle(c).animationName : null; });
    if (a) logo.push(a);
    if (a && process.env.ENS_SHOT && shots < 3) await page.screenshot({ path: `${process.env.ENS_SHOT}-${shots++}.png`, clip: { x: 400, y: 200, width: 500, height: 330 } });
  } catch { /* страница занята */ }
}, 150);
await page.setInputFiles('#file-input', { name: 'big.xlsx', mimeType: 'application/octet-stream', buffer });
await page.waitForFunction(() => window.__ens.model().getSheetDimension(0)[2] > 100000, null, { timeout: 120000 });
clearInterval(poll);
ok(seen.some((t) => /Чтение листа/.test(t)), `окно прогресса было: ${seen.slice(0, 4).join(' → ')}`);
ok(await page.evaluate(() => !document.querySelector('[role=dialog] [data-f=text]')), 'после открытия окно прогресса закрыто');
ok(logo.length > 0 && logo.every((a) => a === 'ens-open-cell'), `логотип с анимацией в окне прогресса (кадров проверено: ${logo.length})`);
const cell = await page.evaluate(() => [window.__ens.model().getFormattedCellValue(0, 160000, 2), window.__ens.model().getSheetDimension(0)[2]]);
ok(cell[1] === 160000 && /^К\d+$/.test(cell[0]), `книга открыта целиком: строк ${cell[1]}, последняя строка «${cell[0]}»`);

// 3. Отмена: открытие обрывается, прежняя книга на месте, ошибок нет.
const before = await page.evaluate(() => window.__ens.model().getSheetDimension(0)[2]);
await page.evaluate(() => { window.__ens.model().setUserInput(0, 1, 5, 'метка'); });
await page.setInputFiles('#file-input', { name: 'big2.xlsx', mimeType: 'application/octet-stream', buffer });
await page.waitForSelector('[role=dialog] [data-f=cancel]', { timeout: 20000 });
await page.click('[role=dialog] [data-f=cancel]');
await page.waitForFunction(() => !document.querySelector('[role=dialog] [data-f=cancel]'), null, { timeout: 20000 });
await page.waitForTimeout(1500);
const after = await page.evaluate(() => [window.__ens.model().getSheetDimension(0)[2], window.__ens.model().getFormattedCellValue(0, 1, 5)]);
ok(after[0] === before && after[1] === 'метка', 'отмена: прежняя книга осталась, открытие оборвано');
ok(alerts.length === 0, `отмена не показывает сообщений об ошибке (${alerts.length})`);

// 3б. «Уменьшить движение» в системе (на Windows бывает включено из-за удалённого стола или виртуальной машины): рамка не движется, ячейки мягко мерцают.
await page.emulateMedia({ reducedMotion: 'reduce' });
const still = [];
const poll2 = setInterval(async () => {
  try { const a = await page.evaluate(() => { const c = document.querySelector('[role=dialog] .ens-open-logo .c'); return c ? getComputedStyle(c).animationName : null; }); if (a) still.push(a); } catch { /* занята */ }
}, 150);
await page.setInputFiles('#file-input', { name: 'big3.xlsx', mimeType: 'application/octet-stream', buffer });
await page.waitForSelector('[role=dialog] .ens-open-logo', { timeout: 20000 });
await page.waitForTimeout(500);
await page.click('[role=dialog] [data-f=cancel]', { timeout: 1500 }).catch(() => {}); // файл мог успеть открыться
await page.waitForFunction(() => !document.querySelector('[role=dialog] [data-f=cancel]'), null, { timeout: 30000 });
clearInterval(poll2);
await page.emulateMedia({ reducedMotion: 'no-preference' });
ok(still.length > 0 && still.every((a) => a === 'ens-open-soft'), `prefers-reduced-motion: ячейки мягко мерцают, рамка не движется (проверено ${still.length}: ${[...new Set(still)].join(', ')})`);

// 4. Понятное сообщение о нехватке памяти.
const msg = await page.evaluate(async () => {
  const O = await import('/src/open-xlsx.ts');
  return { oom: O.openErrorText(new Error('RuntimeError: memory access out of bounds'), 'Большой.xlsx'), other: O.openErrorText(new Error('Invalid zip'), 'х.xlsx') };
});
ok(/Не хватило памяти/.test(msg.oom) && /файл не изменён/.test(msg.oom), 'нехватка памяти: понятное сообщение, а не «RuntimeError»');
ok(/Не удалось открыть «х.xlsx»/.test(msg.other) && /Invalid zip/.test(msg.other), 'прочие ошибки: имя файла и причина');

// 5. Настоящая выгрузка из 1С (по желанию).
if (process.env.ENS_BIG_FILE) {
  const t0 = Date.now();
  await page.setInputFiles('#file-input', process.env.ENS_BIG_FILE);
  await page.waitForFunction(() => window.__ens.model().getSheetDimension(0)[2] > 400000, null, { timeout: 600000, polling: 1000 }); // у выгрузки 404 тыс. строк (у предыдущей книги — 160 тыс.)
  ok(Date.now() - t0 < 60000, `выгрузка из 1С открылась за ${Math.round((Date.now() - t0) / 1000)} с (цель ≤ 60 с)`);
}
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
