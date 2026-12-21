// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 0.1: жёлтая полоса о макросах при открытии .xlsm и её ответы.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/macro-bar.mjs
// (нужен playwright; ENS_CHROMIUM=путь — другой Chromium; ENS_SHOT=папка — сохранить снимки).
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const samples = fileURLToPath(new globalThis.URL('./macros/samples.xlsm', import.meta.url));
const plain = fileURLToPath(new globalThis.URL('./fixtures/demo-heavy.xlsx', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const barVisible = () => page.evaluate(() => { const b = document.getElementById('macro-bar'); return !!b && !b.hidden && b.offsetHeight > 0; });
async function open(src, name) {
  const f = join(tmp, name);
  copyFileSync(src, f);
  await page.setInputFiles('#file-input', f);
  await page.waitForFunction((n) => document.title.includes(n), name.replace(/\.xlsm?x?$/, ''), { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1200);
}

ok(!(await barVisible()), 'пустая книга: полосы нет');
await open(samples, 'samples.xlsm');
ok(await page.evaluate(() => window.__ens.model().hasMacros()), 'движок видит макросы в samples.xlsm');
ok(await barVisible(), 'после открытия .xlsm жёлтая полоса видна');
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
const text = await page.textContent('#macro-bar');
ok(/Макросы отключены/.test(text), 'в полосе сказано, что макросы отключены');
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-bar.png') });
await page.click('#macro-bar-keep-off');
ok(!(await barVisible()), '«Не включать» скрывает полосу');
await open(plain, 'demo-heavy.xlsx');
ok(!(await barVisible()), 'книга без макросов: полосы нет');
await open(samples, 'samples.xlsm');
ok(await barVisible(), 'повторное открытие: полоса снова на новой книге');
await page.click('#macro-bar-enable');
ok(!(await barVisible()), '«Включить содержимое» скрывает полосу');
ok(/исполнитель макросов ещё не готов/.test(await page.textContent('#toast')), 'честная подсказка: исполнителя ещё нет');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
