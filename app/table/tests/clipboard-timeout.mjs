// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение буфера обмена не зависает (app/shared/src/platform.ts readText + timeout.ts).
// Chromium 128 (РЕД ОС 7): navigator.clipboard.readText()/read() без разрешения не завершаются; в новых версиях — мгновенный отказ.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/clipboard-timeout.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const PLATFORM = '/@fs' + fileURLToPath(new globalThis.URL('../../shared/src/platform.ts', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
console.log(`Chromium ${browser.version()}`);
const page = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.click('body');
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(async (platform) => {
  const P = await import(/* @vite-ignore */ platform);
  const raw = await Promise.race([
    navigator.clipboard.readText().then(() => 'прочитано', (e) => `отказ ${e.name}`),
    new Promise((res) => setTimeout(() => res('ЗАВИСЛО'), 2500)),
  ]);
  // 1. Нет внутреннего буфера: читаем — должен прийти отказ «недоступен» за время порядка таймаута, не зависание.
  let t0 = performance.now(); let err1 = null;
  await Promise.race([P.readText().catch((e) => { err1 = String(e.message ?? e); }), new Promise((res) => setTimeout(res, 3000))]);
  const ms1 = Math.round(performance.now() - t0);
  // 2. Внутренний буфер программы есть (после копирования): readText возвращает его, тоже без зависания.
  await P.copyText('привет из буфера');
  t0 = performance.now(); let val = null;
  await Promise.race([P.readText().then((v) => { val = v; }, () => {}), new Promise((res) => setTimeout(res, 3000))]);
  const ms2 = Math.round(performance.now() - t0);
  // 3. withTimeout: зависшее обещание отклоняется.
  const wt = await P.withTimeout(new Promise(() => {}), 120, 'проба').then(() => 'нет', (e) => e.message);
  return { raw, err1, ms1, val, ms2, wt };
}, PLATFORM);
console.log(JSON.stringify(r));
console.log(`(сам браузерный вызов без ограничения: ${r.raw})`);
ok(r.err1 !== null && /недоступен/.test(r.err1) && r.ms1 < 1500, `без внутреннего буфера readText() отказывает: «${r.err1}» за ${r.ms1} мс (не зависает)`);
ok(r.val === 'привет из буфера' && r.ms2 < 1500, `с внутренним буфером readText() возвращает его: «${r.val}» за ${r.ms2} мс`);
ok(/проба: нет ответа/.test(r.wt), `withTimeout отклоняет зависший вызов: ${r.wt}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
