// SPDX-License-Identifier: AGPL-3.0-or-later
// Пересчёт формул после открытия файла не от Excel и не нашего (recalc-open.ts, ADR-025).
// «Сверка ТС-2» записана Р7-Офис: в файле ≈600 значений `#Н/Д` у ПРОСМОТРX, а пересчёт даёт верные значения.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/open-recalc.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const SRC = process.env.ENS_BOOK ?? fileURLToPath(new globalThis.URL('../../text/tests/fixtures/red-os7/Сверка ТС-2 (обезличено).xlsx', import.meta.url));
const FILE = join(mkdtempSync(join(tmpdir(), 'ens-')), 'sverka.xlsx');
copyFileSync(SRC, FILE);
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1745, height: 908 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// 1. Кому доверяем.
const trust = await page.evaluate(async () => {
  const R = await import('/src/recalc-open.ts');
  return Object.fromEntries(['Microsoft Excel', 'IronCalc Sheets', 'ENS-Table', 'Р7-Офис/2025.3.1.923', 'LibreOffice/7.6', '', 'Unknown application', 'openpyxl'].map((a) => [a, R.needsRecalcOnOpen(a)]));
});
ok(trust['Microsoft Excel'] === false && trust['IronCalc Sheets'] === false && trust['ENS-Table'] === false, 'Excel и наши файлы: значения из файла доверяем');
ok(trust['Р7-Офис/2025.3.1.923'] && trust['LibreOffice/7.6'] && trust[''] && trust['Unknown application'] && trust['openpyxl'], 'Р7, LibreOffice, генераторы и неизвестные: пересчитываем');

// 2. Открытие большой книги не из Excel: сразу видны значения из файла, затем (отдельной задачей) пересчёт.
await page.setInputFiles('#file-input', FILE);
await page.waitForFunction(() => window.__ens?.model().getWorksheetsProperties().length > 100, null, { timeout: 120000 });
const first = await page.evaluate(() => ({ app: window.__ens.model().getApplication?.(), v: window.__ens.model().getFormattedCellValue(2, 22, 20) }));
ok(/Р7/.test(first.app), `приложение, записавшее файл: ${first.app}`);
await page.waitForFunction(() => window.__ens.model().getFormattedCellValue(2, 22, 20) !== '#Н/Д', null, { timeout: 60000 });
const after = await page.evaluate(async () => {
  const R = await import('/src/recalc-open.ts');
  const m = window.__ens.model();
  return { v: m.getFormattedCellValue(2, 22, 20), v2: m.getFormattedCellValue(2, 100, 20), st: R.lastRecalc() };
});
ok(first.v === '#Н/Д', `сразу после открытия показаны значения из файла (${first.v}): открытие не ждёт пересчёта`);
ok(/Дата предоставления лицензии/.test(after.v) && /Дата предоставления лицензии/.test(after.v2), `после пересчёта верные значения: ${after.v}`);
ok(after.st && after.st.ms > 0, `время пересчёта записано для отчёта о скорости: ${JSON.stringify(after.st)}`);

// 3. Очень большая книга: сами не пересчитываем (окно замёрзло бы), говорим об этом; F9 пересчитывает по требованию.
const big = await page.evaluate(async () => {
  const R = await import('/src/recalc-open.ts');
  const m = window.__ens.model();
  m.setUserInput(2, 22, 20, '#Н/Д'); // как будто значение устарело снова
  const stale = '#Н/Д';
  let said = '';
  R.scheduleRecalcOnOpen(m, () => m, () => {}, (t) => { said = t; }, 1000); // предел 1000 формул: у этой книги их ≈32 тысячи
  await new Promise((res) => setTimeout(res, 600));
  return { said, st: R.lastRecalc(), stale };
});
ok(/пересчёт при открытии пропущен/.test(big.said) && /F9/.test(big.said) && big.st?.skipped > 1000, `большая книга: ${big.said.slice(0, 90)}…`);
await page.mouse.move(600, 400);
await page.keyboard.press('F9');
await page.waitForFunction(() => document.body.innerText.includes('Книга пересчитана'), null, { timeout: 30000 }).catch(() => {});
ok(await page.evaluate(() => document.body.innerText.includes('Книга пересчитана')), 'F9 пересчитывает книгу и сообщает время');

// 4. Файл, сохранённый нами, заново не пересчитывается.
const own = await page.evaluate(async () => {
  const E = await import('/src/engine.ts'), R = await import('/src/recalc-open.ts');
  const m = E.newWorkbook('ru'); m.setUserInput(0, 1, 1, '5'); m.setUserInput(0, 1, 2, '=A1*2'); m.evaluate();
  const back = E.openXlsx(m.toXlsx(), 'x.xlsx', 'ru');
  return { app: back.getApplication?.(), need: R.needsRecalcOnOpen(back.getApplication?.() ?? '') };
});
ok(own.need === false, `файл, записанный движком (${own.app}), не пересчитывается после открытия`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
