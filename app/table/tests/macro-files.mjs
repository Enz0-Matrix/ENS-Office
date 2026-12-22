// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.6: вопрос о файле в окне (в браузере файл скачивается). Запуск: npx vite --port 5173; node tests/macro-files.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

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
const start = (source) => page.evaluate(async (source) => {
  const { runMacro } = await import('/src/macro-run.ts');
  const m = window.__ens.model();
  window.__done = false;
  window.__toast = '';
  void runMacro({ model: () => m, position: () => ({ sheet: 0, row: 1, column: 1 }), workbookName: () => 't', decimal: () => ',', refresh: () => {}, toast: (t) => { window.__toast = t; }, focus: () => {} },
    [{ name: 'T', source }], { module: 'T', name: 'S' }).then(() => { window.__done = true; });
}, source);
const save = 'Sub S()\nOpen "/home/u/отчёт.txt" For Output As #1\nPrint #1, "Итого: 5"\nClose #1\nEnd Sub';

await start(save);
await page.waitForSelector('.macro-file-path');
ok(await page.textContent('.macro-file-path') === '/home/u/отчёт.txt' && /скачан/.test(await page.textContent('.macro-dialog')), 'вопрос с путём');
ok(await page.locator('[data-macro-button="Отказать"].primary').count() === 1, 'по умолчанию «Отказать»');
if (process.env.ENS_SHOT) await page.screenshot({ path: `${process.env.ENS_SHOT}/macro-file-ask.png` });
await page.click('[data-macro-button="Отказать"]');
await page.waitForFunction(() => window.__done);
ok(/70/.test(await page.evaluate(() => window.__toast)), `отказ виден: ${await page.evaluate(() => window.__toast)}`);
await start(save);
await page.waitForSelector('.macro-file-path');
const download = page.waitForEvent('download');
await page.click('[data-macro-button="Разрешить"]');
const bytes = readFileSync(await (await download).path());
ok(new TextDecoder('windows-1251').decode(bytes) === 'Итого: 5\r\n', 'файл скачан в Windows-1251');
// SaveCopyAs: копия книги скачивается после разрешения.
await start('Sub S()\nActiveWorkbook.SaveCopyAs "/home/u/копия.xlsx"\nEnd Sub');
await page.waitForSelector('.macro-file-path');
const copy = page.waitForEvent('download');
await page.click('[data-macro-button="Разрешить"]');
const zip = readFileSync(await (await copy).path());
ok(zip[0] === 0x50 && zip[1] === 0x4b, 'копия книги это xlsx');
// Вопрос о запуске программы: команда целиком, по умолчанию отказ.
await page.evaluate(async () => {
  const { askProgram } = await import('/src/macro-run.ts');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.id = 'ask-program';
  document.body.append(overlay);
  window.__answer = undefined;
  void askProgram(overlay, 'notepad.exe "C:\\Отчёты\\итог за декабрь.txt"').then((a) => { window.__answer = a; overlay.remove(); });
});
await page.waitForSelector('.macro-command');
ok(/итог за декабрь/.test(await page.textContent('.macro-command')) && await page.locator('[data-macro-button="Отказать"].primary').count() === 1, 'запуск программы: команда и отказ по умолчанию');
if (process.env.ENS_SHOT) await page.screenshot({ path: `${process.env.ENS_SHOT}/macro-run-ask.png` });
await page.keyboard.press('Enter');
ok(await page.evaluate(() => window.__answer) === false, 'Enter отказывает');
const rules = await page.evaluate(async () => {
  const { parsePolicy } = await import('/src/macro-policy.ts');
  const of = (permissions) => parsePolicy({ policy: { version: 1, macros: { permissions } } });
  return [of({}).shell, of({ shell: 'deny' }).shell, of({ shell: 'нет' }).strict, of({ shell: 'нет' }).shell].join();
});
ok(rules === 'ask,deny,true,deny', `политика shell: ${rules}`);
// Письмо из макроса: сам не отправляет, показывает черновик и без согласия ничего не открывает.
await start('Sub S()\nSet m = CreateObject("Outlook.Application").CreateItem(0)\nm.To = "a@example.ru"\nm.Subject = "Отчёт"\nm.Body = "Добрый день!"\nm.Send\nEnd Sub');
await page.waitForSelector('[data-macro-button="Открыть черновик"]');
ok(/a@example.ru/.test(await page.textContent('.macro-dialog')) && /не отправляется/.test(await page.textContent('.macro-dialog')) && await page.locator('[data-macro-button="Не открывать"].primary').count() === 1, 'черновик показан, по умолчанию не открывать');
if (process.env.ENS_SHOT) await page.screenshot({ path: `${process.env.ENS_SHOT}/macro-mail.png` });
await page.click('[data-macro-button="Не открывать"]');
await page.waitForFunction(() => window.__done);
ok(/Не открыто писем: 1/.test(await page.evaluate(() => window.__toast)), `отказ виден: ${await page.evaluate(() => window.__toast)}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
