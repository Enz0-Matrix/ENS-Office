// SPDX-License-Identifier: AGPL-3.0-or-later
// Запасная копия xlsx для папки восстановления собирается в рабочем потоке и не замораживает окно (desktop.ts, snapshot-xlsx.ts).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/snapshot-worker.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const FILE = process.env.ENS_DEMO ?? fileURLToPath(new globalThis.URL('../../text/tests/fixtures/windows/demo-heavy.xlsx', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.setInputFiles('#file-input', FILE);
await page.waitForSelector('canvas', { timeout: 120000 });
await page.waitForTimeout(4000);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(async () => {
  const m = window.__ens.model();
  const W = await import('/src/snapshot-xlsx.ts');
  const E = await import('/src/engine.ts');
  // Пульс кадров: самый длинный промежуток между кадрами.
  const gaps = { max: 0 };
  let last = performance.now(), stop = false;
  const tick = () => { const n = performance.now(); gaps.max = Math.max(gaps.max, n - last); last = n; if (!stop) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  await new Promise((res) => setTimeout(res, 300));
  gaps.max = 0;
  const bytes = m.toBytes();
  const t0 = performance.now();
  const xlsx = await W.xlsxInWorker(bytes);
  const workerMs = performance.now() - t0;
  const workerGap = gaps.max;
  gaps.max = 0; last = performance.now();
  const t1 = performance.now();
  const direct = m.toXlsx();
  const syncMs = performance.now() - t1;
  await new Promise((res) => setTimeout(res, 100));
  const syncGap = gaps.max;
  stop = true;
  // Что в результате: книга открывается и совпадает с исходной.
  let same = false, sheets = 0, expect = 0;
  if (xlsx) {
    const back = E.openXlsx(xlsx, 'x.xlsx', 'ru');
    sheets = back.getWorksheetsProperties().length; expect = m.getWorksheetsProperties().length;
    same = true;
    for (const [r, c] of [[1, 1], [2, 2], [5, 7], [40, 8], [100, 3]]) if (back.getFormattedCellValue(0, r, c) !== m.getFormattedCellValue(0, r, c)) same = false;
  }
  return { got: !!xlsx, size: xlsx?.length ?? 0, directSize: direct.length, workerMs: Math.round(workerMs), syncMs: Math.round(syncMs), workerGap: Math.round(workerGap), syncGap: Math.round(syncGap), same, sheets, expect };
});
ok(r.got && r.size > 1000, `xlsx получен из рабочего потока (${r.size} байт; напрямую ${r.directSize})`);
ok(r.same && r.sheets === r.expect, `книга из этого xlsx совпадает с исходной (листов ${r.sheets}, значения проверенных ячеек равны)`);
ok(r.workerGap < Math.max(100, r.syncGap / 2), `интерфейс не замирает: пауза между кадрами ${r.workerGap} мс в потоке против ${r.syncGap} мс при сборке на месте (сборка: поток ${r.workerMs} мс, на месте ${r.syncMs} мс)`);
const none = await page.evaluate(async () => {
  const W = await import('/src/snapshot-xlsx.ts');
  const saved = globalThis.__ENS_WASM_B64__; globalThis.__ENS_WASM_B64__ = 'x';
  const v = await W.xlsxInWorker(new Uint8Array(4));
  globalThis.__ENS_WASM_B64__ = saved;
  return v;
});
ok(none === null, 'версия одним файлом (движок вложен в страницу): поток не создаётся, вызывающий собирает xlsx сам');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
