// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, UDF в окне: функции работают только при разрешённых макросах.
// Запуск: npm run engine, npx vite --port 5173; node tests/macro-udf.mjs
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const samples = fileURLToPath(new globalThis.URL('./macros/samples.xlsm', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const value = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getFormattedCellValue(0, r, c), [r, c]);

const f = join(tmp, 'samples.xlsm');
copyFileSync(samples, f);
await page.setInputFiles('#file-input', f);
await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
await page.waitForSelector('#macro-bar-enable');
// Образец содержит модуль Udf: =Склей(A1:A3;", ").
await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, 'а'); m.setUserInput(0, 2, 1, 'б'); m.setUserInput(0, 1, 2, '=Склей(A1:A3;", ")');
});
ok(/NAME|ИМЯ/.test(await value(1, 2)), `до согласия функция не выполняется: ${await value(1, 2)}`);
await page.click('#macro-bar-enable');
await page.waitForTimeout(800);
ok(await value(1, 2) === 'а, б', `после «Включить содержимое»: ${await value(1, 2)}`);
await page.evaluate(() => window.__ens.model().setUserInput(0, 3, 1, 'в'));
ok(await value(1, 2) === 'а, б, в', `пересчёт после правки: ${await value(1, 2)}`);
// Отключили в настройках: функция отключается, значение остаётся (книга с макросами).
await page.evaluate(async () => (await import('/src/macro-security.ts')).saveSecurity({ level: 'disableAll', trustedLocations: [] }));
await page.locator('#tabs >> text=Разработчик').click();
await page.locator('#ribbon >> text=Безопасность макросов').first().click();
await page.click('#macro-sec-ok');
await page.waitForTimeout(800);
await page.evaluate(() => window.__ens.model().setUserInput(0, 4, 1, 'г'));
ok(await value(1, 2) === 'а, б, в', `при отключении остаётся прежнее значение: ${await value(1, 2)}`);
await page.evaluate(() => localStorage.removeItem('ens-table.macroSecurity'));
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
