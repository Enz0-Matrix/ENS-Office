// SPDX-License-Identifier: AGPL-3.0-or-later
// ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ: значения и итоги нашей сводной, отказ для того, чего в ней не видно,
// обновление, открытие файла заново.
// Запуск: npm run engine, npx vite --port 5173; node tests/getpivotdata.mjs
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const same = (a, b, what) => { const good = JSON.stringify(a) === JSON.stringify(b); console.log(`${good ? 'OK  ' : 'FAIL'} ${what}: ${JSON.stringify(a)}`); if (!good) fails++; };
const dialog = page.locator('#recovery .modal');
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(250); };

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Город', 'Товар', 'Дата', 'Сумма'], ['Тула', 'Чай', '15.01.2025', '10'], ['Москва', 'Кофе', '20.02.2026', '20'], ['Москва', 'Чай', '03.02.2026', '5'], ['Пермь', 'Кофе', '01.03.2025', '7']]
    .forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
  window.__ens.grid.render();
  window.__ens.grid.select(2, 1);
});
const make = async (fields, group) => {
  await run('data.pivot');
  for (const [name, where] of fields) await dialog.getByLabel(`Поле «${name}»`, { exact: true }).selectOption(where);
  if (group) await dialog.getByLabel('Группировка поля «Дата»').selectOption(group);
};
await make([['Город', 'row'], ['Товар', 'col'], ['Сумма', 'v:sum']]);
await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
await page.waitForTimeout(400);

/** Значения формул в столбце G листа сводной. */
const ask = (formulas) => page.evaluate((formulas) => {
  const m = window.__ens.model();
  formulas.forEach((f, i) => m.setUserInput(1, i + 1, 8, f));
  m.evaluate();
  return formulas.map((_, i) => m.getFormattedCellValue(1, i + 1, 8));
}, formulas);
const G = '=ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ(';
same(await ask([
  `${G}"Сумма";A3)`,
  `${G}"Сумма по полю Сумма";A3;"Город";"Москва")`,
  `${G}"Сумма";A3;"Город";"москва";"Товар";"Чай")`,
  `${G}"Сумма";B5;"Товар";"Кофе")`,
  '=GETPIVOTDATA("Сумма";$A$3;"Город";"Тула")',
]), ['42', '25', '5', '27', '10'], 'итоги и ячейки');
same(await ask([
  `${G}"Сумма";A3;"Город";"Казань")`,
  `${G}"Цена";A3)`,
  `${G}"Сумма";A3;"Дата";"15.01.2025")`,
  `${G}"Сумма";F20)`,
  `${G}"Сумма";A3;"Город";"Тула";"Товар";"Кофе")`,
]), ['#ССЫЛКА!', '#ССЫЛКА!', '#ССЫЛКА!', '#ССЫЛКА!', '#ССЫЛКА!'], 'чего не видно — #ССЫЛКА!');
same(await page.evaluate(() => window.__ens.model().getCellContent(1, 1, 8).startsWith('=ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ(')), true, 'имя функции в ячейке');

// Источник изменился и сводную обновили.
await ask([`${G}"Сумма";A3;"Город";"Тула")`, '', '', '', '']);
await page.evaluate(() => { window.__ens.model().setUserInput(0, 2, 4, '110'); window.__ens.grid.select(5, 1); });
await run('data.pivotRefresh');
same(await page.evaluate(() => window.__ens.model().getFormattedCellValue(1, 1, 8)), '110', 'после «Обновить»');

// Годы в строках, фильтр отчёта, два значения.
await page.evaluate(() => window.__ens.grid.select(5, 1));
await make([['Город', 'page'], ['Товар', ''], ['Дата', 'row'], ['Сумма', 'v:sum']], 'years');
await dialog.getByLabel('Значение фильтра «Город»').selectOption({ label: 'Москва' });
await dialog.getByRole('button', { name: 'Изменить', exact: true }).click();
await page.waitForTimeout(500);
same(await ask([`${G}"Сумма";A3)`, `${G}"Сумма";A3;"Дата";2026)`, `${G}"Сумма";A3;"Город";"Москва")`, `${G}"Сумма";A3;"Город";"Тула")`, '']),
  ['25', '25', '25', '#ССЫЛКА!', ''], 'годы и фильтр отчёта');

const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, Buffer.from(bytes));
const back = await page.evaluate(async (bytes) => {
  const e = await import('/src/engine.ts');
  const m = e.openXlsx(new Uint8Array(bytes), 'x.xlsx', 'ru');
  m.evaluate();
  return [1, 2, 3].map((r) => m.getFormattedCellValue(1, r, 8));
}, bytes);
same(back, ['25', '25', '25'], 'после открытия файла');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
