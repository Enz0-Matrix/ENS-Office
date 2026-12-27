// SPDX-License-Identifier: AGPL-3.0-or-later
// Сводные: группировка дат по годам, кварталам и месяцам, сохранение в xlsx и повторное открытие.
// Запуск: npx vite --port 5173; node tests/pivot-dates.mjs
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const same = (a, b, what) => { const good = JSON.stringify(a) === JSON.stringify(b); console.log(`${good ? 'OK  ' : 'FAIL'} ${what}: ${JSON.stringify(a)}`); if (!good) fails++; };
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(250); };
const read = (r1, r2, width) => page.evaluate(([r1, r2, width]) => {
  const m = window.__ens.model(), out = [];
  for (let r = r1; r <= r2; r++) out.push(Array.from({ length: width }, (_, c) => m.getFormattedCellValue(1, r, c + 1)).join('|'));
  return out;
}, [r1, r2, width]);
const dialog = page.locator('#recovery .modal');
const submit = async (name) => { await dialog.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(400); };

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Дата', 'Сумма', 'Город'], ['15.02.2025', '10', 'Тула'], ['01.11.2025', '20', 'Тула'], ['03.01.2026', '5', 'Пермь'], ['20.02.2026', '7', 'Тула'], ['28.02.2026', '1', 'Пермь']]
    .forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
  window.__ens.grid.render();
  window.__ens.grid.select(2, 1);
});
await run('data.pivot');
same(await dialog.locator('[aria-label="Группировка поля «Сумма»"]').count(), 0, 'у чисел группировки нет');
await dialog.getByLabel('Поле «Дата»', { exact: true }).selectOption('row');
await dialog.getByLabel('Поле «Сумма»', { exact: true }).selectOption('v:sum');
await dialog.getByLabel('Группировка поля «Дата»').selectOption('years,months');
await submit('Создать');
const expected = ['Годы|Дата|Сумма по полю Сумма', '2025|фев|10', '|ноя|20', '2026|янв|5', '|фев|8', 'Общий итог||43'];
same(await read(3, 8, 3), expected, 'годы и месяцы');

// Изменить: кварталы — в столбцы.
await page.evaluate(() => window.__ens.grid.select(4, 1));
await run('data.pivot');
same(await dialog.getByLabel('Группировка поля «Дата»').inputValue(), 'years,months', 'окно помнит группировку');
await dialog.getByLabel('Поле «Дата»', { exact: true }).selectOption('col');
await dialog.getByLabel('Поле «Город»', { exact: true }).selectOption('row');
await dialog.getByLabel('Группировка поля «Дата»').selectOption('quarters');
await submit('Изменить');
same(await read(4, 7, 4), ['Город|Кв-л1|Кв-л4|Общий итог', 'Пермь|6||6', 'Тула|17|20|37', 'Общий итог|23|20|43'], 'кварталы в столбцах');

// Источник изменился — обновление; затем файл.
await page.evaluate(() => { window.__ens.model().setUserInput(0, 3, 1, '01.05.2025'); window.__ens.grid.select(7, 1); });
await run('data.pivotRefresh');
same((await read(4, 4, 4))[0], 'Город|Кв-л1|Кв-л2|Общий итог', 'обновление');

await page.evaluate(() => window.__ens.grid.select(7, 1));
await run('data.pivot');
await dialog.getByLabel('Поле «Дата»', { exact: true }).selectOption('row');
await dialog.getByLabel('Поле «Город»', { exact: true }).selectOption('col');
await dialog.getByLabel('Группировка поля «Дата»').selectOption('years,quarters,months');
await submit('Изменить');
const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, Buffer.from(bytes));
const back = await page.evaluate(async (bytes) => {
  const e = await import('/src/engine.ts'), p = await import('/src/pivot.ts');
  const info = e.openXlsx(new Uint8Array(bytes), 'x.xlsx', 'ru').getPivots(1)[0];
  const parsed = p.parsePivot(info.xml, info.definition);
  return typeof parsed === 'string' ? parsed : { rows: parsed.spec.rows, cols: parsed.spec.cols, groups: parsed.spec.groups };
}, bytes);
same(back, { rows: [0], cols: [2], groups: { 0: ['years', 'quarters', 'months'] } }, 'после открытия файла');

// Пустая дата — понятный отказ.
await page.evaluate(() => { window.__ens.model().rangeClearContents(0, 4, 1, 4, 1); });
await page.evaluate(() => window.__ens.grid.select(8, 1));
await run('data.pivotRefresh');
same((await page.locator('#toast').innerText()).includes('где во всех строках даты'), true, 'пустая дата: отказ с объяснением');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
