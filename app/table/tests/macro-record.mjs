// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: «Запись макроса» в окне. Запуск: npm run engine, npx vite --port 5173; node tests/macro-record.mjs
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const value = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getFormattedCellValue(0, r, c), [r, c]);
const type = async (r, c, text) => {
  await page.evaluate(([r, c]) => window.__ens.grid.select(r, c), [r, c]);
  await page.locator('#cell-editor').focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const dev = () => page.locator('#tabs >> text=Разработчик').click();

await dev();
await page.locator('#ribbon >> text=Запись макроса').first().click();
ok(await page.inputValue('#macro-record-name') === 'Макрос1', 'имя по умолчанию');
await page.fill('#macro-record-name', '1 плохое');
await page.click('#macro-record-ok');
ok(/начинается с буквы/.test(await page.textContent('.macro-record-error')), 'плохое имя не принимается');
await page.fill('#macro-record-name', 'Заполнить');
await page.fill('#macro-record-key', 'j');
await page.click('#macro-record-ok');
ok(await page.locator('#macro-recording').count() === 1, 'идёт запись');
if (process.env.ENS_SHOT) await page.screenshot({ path: `${process.env.ENS_SHOT}/macro-recording.png` });
await type(1, 1, '7');
await type(2, 1, '=A1*6');
await page.evaluate(() => window.__ens.grid.select(1, 1));
await page.keyboard.press('Control+b');
await page.click('#macro-record-stop');
ok(await page.locator('#macro-recording').count() === 0, 'запись остановлена');
await page.evaluate(() => { const m = window.__ens.model(); m.rangeClearContents(0, 1, 1, 2, 1); m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, 'font.b', 'false'); window.__ens.grid.render(); });
await page.evaluate(() => window.__ens.grid.select(5, 5));
await page.locator('#cell-editor').focus();
await page.keyboard.press('Control+j');
await page.waitForTimeout(800);
ok(await value(1, 1) === '7' && await value(2, 1) === '42', `Ctrl+J повторяет запись: ${await value(1, 1)} ${await value(2, 1)}`);
ok(await page.evaluate(() => !!window.__ens.model().getCellStyle(0, 1, 1).style.font.b), 'жирный тоже записан');
await dev();
await page.locator('#ribbon >> text=Макросы').first().click();
ok(/записан/.test(await page.textContent('.macro-viewer-list')), 'в списке помечен «записан»');
ok(/Range\("A2"\)\.Formula = "=A1\*6"/.test(await page.textContent('.macro-viewer-code')), 'код записи');
ok(!(await page.locator('#macro-run-button').isDisabled()), 'свой макрос можно выполнить без «Включить содержимое»');
const download = page.waitForEvent('download');
await page.click('#macro-save-bas');
// Имя файла с кириллицей безголовый Chromium заменяет на «download»: проверяем содержимое.
const { readFileSync } = await import('node:fs');
const text = readFileSync(await (await download).path(), 'utf8');
ok(/Attribute VB_Name = "Запись1"/.test(text) && /Sub Заполнить\(\)/.test(text), 'скачивается .bas с кодом');
await page.click('#macro-viewer-close');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
