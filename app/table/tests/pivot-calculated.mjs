// SPDX-License-Identifier: AGPL-3.0-or-later
// Вычисляемые поля сводных: расчёт по суммам, деление на ноль, ошибки формулы, изменение, файл.
// Запуск: npm run engine, npx vite --port 5173; node tests/pivot-calculated.mjs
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
const submit = async (label) => { await dialog.getByRole('button', { name: label, exact: true }).click(); await page.waitForTimeout(400); };
const read = (r1, r2, width) => page.evaluate(([r1, r2, width]) => {
  const m = window.__ens.model();
  return Array.from({ length: r2 - r1 + 1 }, (_, r) => Array.from({ length: width }, (_, c) => m.getFormattedCellValue(1, r1 + r, c + 1)).join('|'));
}, [r1, r2, width]);
const addCalc = async (name, formula) => {
  await dialog.getByRole('button', { name: 'Добавить вычисляемое поле' }).click();
  await dialog.getByLabel('Название вычисляемого поля').last().fill(name);
  await dialog.getByLabel('Формула вычисляемого поля').last().fill(formula);
};

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Город', 'Сумма', 'Число штук'], ['Тула', '10', '2'], ['Москва', '20', '4'], ['Москва', '40', '6'], ['Пермь', '7', '0']]
    .forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
  window.__ens.grid.render();
  window.__ens.grid.select(2, 1);
});
await run('data.pivot');
await dialog.getByLabel('Поле «Город»', { exact: true }).selectOption('row');
await dialog.getByLabel('Поле «Сумма»', { exact: true }).selectOption('v:sum');
await addCalc('Цена', "сумма / 'число штук'");
await addCalc('НДС', 'Сумма*0,2+1');
await addCalc('Плохое', 'Нет*2');
await submit('Создать');
same(await dialog.getByRole('alert').textContent().then((t) => t.includes('нет поля «Нет»')), true, 'ошибка в формуле названа');
await dialog.getByRole('button', { name: 'Удалить вычисляемое поле' }).last().click();
await submit('Создать');
same(await read(3, 7, 4), [
  'Город|Сумма по полю Сумма|Сумма по полю Цена|Сумма по полю НДС',
  'Москва|60|6|13', 'Пермь|7|#ДЕЛ/0!|2,4', 'Тула|10|5|3', 'Общий итог|77|6,416666667|16,4',
], 'значения и итоги по суммам');

await page.evaluate(() => { window.__ens.model().setUserInput(0, 5, 3, '7'); window.__ens.grid.select(5, 1); });
await run('data.pivotRefresh');
same((await read(5, 5, 4))[0], 'Пермь|7|1|2,4', 'после «Обновить»');

await page.evaluate(() => window.__ens.grid.select(5, 1));
await run('data.pivot');
same(await dialog.getByLabel('Название вычисляемого поля').evaluateAll((l) => l.map((e) => e.value)), ['Цена', 'НДС'], 'окно помнит поля');
await dialog.getByRole('checkbox', { name: 'в значениях' }).last().uncheck();
await submit('Изменить');
same((await read(3, 4, 4)), ['Город|Сумма по полю Сумма|Сумма по полю Цена|', 'Москва|60|6|'], 'поле убрано из значений, но не удалено');

const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, Buffer.from(bytes));
const back = await page.evaluate(async (bytes) => {
  const e = await import('/src/engine.ts'), p = await import('/src/pivot.ts');
  const m = e.openXlsx(new Uint8Array(bytes), 'x.xlsx', 'ru');
  const list = m.getPivots(1);
  const parsed = p.parsePivot(list[0].xml, list[0].definition);
  return typeof parsed === 'string' ? parsed : [parsed.spec.calculated, parsed.spec.values.map((v) => v.field)];
}, bytes);
same(back, [[{ name: 'Цена', formula: "Сумма/'Число штук'" }, { name: 'НДС', formula: 'Сумма*0.2+1' }], [1, -1]], 'после открытия файла');
same(await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(1, 1, 8, '=ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ("Сумма по полю Цена";A3;"Город";"Москва")');
  m.evaluate();
  return m.getFormattedCellValue(1, 1, 8);
}), '6', 'ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ по вычисляемому полю');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
