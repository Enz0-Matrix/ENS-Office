// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.3: запуск макроса из окна: согласие, MsgBox и InputBox, «Остановить», одна отмена.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/macro-run.mjs
// (нужен playwright; ENS_CHROMIUM=путь; ENS_SHOT=папка — снимок).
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
await page.waitForTimeout(1000);
const openViewer = async () => {
  await page.locator('#tabs >> text=Разработчик').click();
  await page.locator('#ribbon >> text=Макросы').first().click();
  await page.waitForSelector('.macro-viewer');
};
await openViewer();
ok(await page.locator('#macro-run-button').isDisabled(), 'без согласия «Выполнить» недоступно');
ok(/Включить содержимое/.test(await page.textContent('.macro-run-hint')), 'подсказано, как включить');
await page.click('#macro-viewer-close');
await page.click('#macro-bar-enable');
await openViewer();
ok(!(await page.locator('#macro-run-button').isDisabled()), 'после согласия «Выполнить» доступно');
const options = await page.locator('#macro-pick option').allTextContents();
ok(options.includes('ErrorHandling.Safe') && !options.includes('Udf.Склей'), `список макросов: ${options.length}`);
await page.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 1, 1, '4'); });
await page.selectOption('#macro-pick', { label: 'ErrorHandling.Safe' });
ok(/Sub Safe/.test(await page.textContent('.macro-viewer-code')), 'выбор макроса показывает его код');
await page.click('#macro-run-button');
await page.waitForFunction(() => !document.getElementById('macro-run'));
ok(await value(1, 2) === '0,25', `макрос выполнен: B1 = ${await value(1, 2)}`);
await page.keyboard.press('Control+z');
await page.waitForTimeout(300);
ok(await value(1, 2) === '' && await value(1, 1) === '4', `один Ctrl+Z отменил весь макрос: B1 = «${await value(1, 2)}»`);

// Диалоги и остановка: свой модуль через runMacro.
const start = (source, name) => page.evaluate(async ([source, name]) => {
  const { runMacro } = await import('/src/macro-run.ts');
  const m = window.__ens.model();
  window.__done = false;
  void runMacro({ model: () => m, position: () => ({ sheet: 0, row: 1, column: 1 }), workbookName: () => 't', decimal: () => ',', refresh: () => {}, toast: (t) => { window.__toast = t; }, focus: () => {} },
    [{ name: 'T', source }], { module: 'T', name }).then(() => { window.__done = true; });
}, [source, name]);
await start('Sub D()\nDim s\ns = InputBox("Как вас зовут?", "Имя", "Мир")\nIf MsgBox("Записать " & s & "?", vbYesNo + vbQuestion) = vbYes Then Range("C1") = "Привет, " & s\nEnd Sub', 'D');
await page.waitForSelector('.macro-dialog .macro-input');
ok(await page.locator('.macro-input').inputValue() === 'Мир', 'InputBox: значение по умолчанию');
await page.fill('.macro-input', 'ENS');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-macro-button="Да"]');
ok(/❓ Записать ENS\?/.test(await page.textContent('.macro-msg')), 'MsgBox: текст и значок');
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-msgbox.png') });
await page.click('[data-macro-button="Да"]');
await page.waitForFunction(() => window.__done);
ok(await value(1, 3) === 'Привет, ENS', 'ответы дошли до макроса');
await start('Sub L()\nRange("D1") = 1\nDo\nLoop\nEnd Sub', 'L');
await page.waitForSelector('#macro-stop');
await page.waitForTimeout(400);
await page.click('#macro-stop');
await page.waitForFunction(() => window.__done, null, { timeout: 10000 });
ok(/остановлен/i.test(await page.evaluate(() => window.__toast)), `«Остановить»: ${await page.evaluate(() => window.__toast)}`);
ok(!(await page.locator('#macro-run').count()), 'окно выполнения убрано');
await start('Sub S()\nShell "calc"\nEnd Sub', 'S');
await page.waitForFunction(() => window.__done);
ok(/429/.test(await page.evaluate(() => window.__toast)), 'Shell запрещён с сообщением');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
