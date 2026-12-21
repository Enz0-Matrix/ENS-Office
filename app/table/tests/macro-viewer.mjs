// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 0.1: вкладка «Разработчик» и просмотр кода макросов (только чтение).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/macro-viewer.mjs
// (нужен playwright; ENS_CHROMIUM=путь — другой Chromium; ENS_SHOT=папка — снимки).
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
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const tab = () => page.locator('#tabs >> text=Разработчик');
const open = () => page.locator('#recovery .macro-viewer');

ok(await tab().count() === 1, 'вкладка «Разработчик» есть');
await tab().click();
await page.locator('#ribbon >> text=Макросы').first().click();
ok(await open().count() === 1, 'окно просмотра открылось на пустой книге');
ok(/нет макросов/.test(await open().textContent()), 'пустая книга: «в этой книге нет макросов»');
await page.click('#macro-viewer-close');
ok(await page.evaluate(() => document.getElementById('recovery').hidden), 'окно закрывается');

const f = join(tmp, 'samples.xlsm');
copyFileSync(samples, f);
await page.setInputFiles('#file-input', f);
await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1200);
await tab().click();
await page.locator('#ribbon >> text=Макросы').first().click();
const n = await page.locator('.macro-viewer-list li').count();
ok(n >= 20, `в списке модулей: ${n}`);
const code = () => page.textContent('.macro-viewer-code');
ok(/Sub FormatReport/.test(await code()), 'первый модуль: виден код FormatReport');
await page.locator('.macro-viewer-list li[data-module="TaskTracker"]').click();
ok(/Готово/.test(await code()), 'модуль TaskTracker: русский текст читается (кодировка 1251)');
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-viewer.png') });
ok(await page.evaluate(() => window.__ens.model().hasMacros()), 'макросы в книге на месте после просмотра');
await page.keyboard.press('Escape');
ok(await page.evaluate(() => document.getElementById('recovery').hidden), 'Esc закрывает окно');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
