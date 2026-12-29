// SPDX-License-Identifier: AGPL-3.0-or-later
// Собирает docs/test-files/ENS-Table-сводная.xlsx самим ENS-Table (данные вымышленные).
// Запуск: в app/table — npm run engine && npx vite --port 5173; из корня —
// PLAYWRIGHT=$(npm root -g)/playwright/index.mjs node tools/test-files/make_pivot_book.mjs
import { writeFileSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
const dialog = page.locator('#recovery .modal');
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(250); };

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Город', 'Товар', 'Дата', 'Сумма', 'Штук'], ['Муром', 'болт', '15.01.2026', '120', '40'], ['Выкса', 'гайка', '03.02.2026', '80', '20'],
    ['Муром', 'шайба', '10.02.2026', '45', '15'], ['Владимир', 'болт', '01.03.2026', '200', '50'], ['Муром', 'гайка', '12.03.2026', '60', '12'],
    ['Выкса', 'болт', '20.04.2026', '150', '30'], ['Владимир', 'шайба', '05.05.2026', '611', '47']]
    .forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
  m.renameSheet(0, 'Данные');
  window.__ens.grid.render();
});
const pivot = async (fields, calc) => {
  await page.evaluate(() => { window.__ens.run('nav.sheetFirst'); window.__ens.grid.select(2, 1); });
  await run('data.pivot');
  await dialog.getByLabel('Источник').fill('Данные!A1:E8');
  await dialog.getByLabel('Источник').dispatchEvent('change');
  for (const [name, where] of fields) await dialog.getByLabel(`Поле «${name}»`, { exact: true }).selectOption(where);
  if (calc) {
    await dialog.getByRole('button', { name: 'Добавить вычисляемое поле' }).click();
    await dialog.getByLabel('Название вычисляемого поля').fill(calc[0]);
    await dialog.getByLabel('Формула вычисляемого поля').fill(calc[1]);
  }
  await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
  await page.waitForTimeout(500);
};
/** Переключает на лист с данными щелчком по ярлыку. */
const toData = async () => { await page.getByText('Данные', { exact: true }).last().click(); await page.waitForTimeout(200); };
await pivot([['Город', 'row'], ['Товар', 'col'], ['Сумма', 'v:sum']]);
await page.evaluate(() => window.__ens.model().renameSheet(1, 'Свод'));
await toData();
await pivot([['Город', 'row'], ['Сумма', 'v:sum'], ['Штук', 'v:sum']], ['Цена', 'Сумма/Штук']);
const bytes = await page.evaluate(() => {
  const m = window.__ens.model();
  m.renameSheet(2, 'Расчёт');
  m.newSheet();
  m.renameSheet(3, 'Проверка');
  const G = '=ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ(';
  const rows = [['Что проверяем', 'Получено', 'Должно быть', 'Совпало?'],
    ['Общий итог', `${G}"Сумма";Свод!A3)`, '1266'], ['Город', `${G}"Сумма";Свод!A3;"Город";"Муром")`, '225'],
    ['Город и товар', `${G}"Сумма";Свод!A3;"Город";"Муром";"Товар";"болт")`, '120'], ['Товар', `${G}"Сумма";Свод!A3;"Товар";"болт")`, '470'],
    ['Вычисляемое поле', `${G}"Сумма по полю Цена";Расчёт!A3;"Город";"Выкса")`, '4,6']];
  rows.forEach((row, r) => row.forEach((v, c) => m.setUserInput(3, r + 1, c + 1, v)));
  for (let r = 2; r <= rows.length; r++) m.setUserInput(3, r, 4, `=ЕСЛИ(B${r}=C${r};"да";"НЕТ")`);
  m.setColumnsWidth(3, 1, 1, 180);
  m.evaluate();
  const got = rows.slice(1).map((_, i) => m.getFormattedCellValue(3, i + 2, 4));
  if (got.some((v) => v !== 'да')) throw new Error(`не совпало: ${got}`);
  return Array.from(m.toXlsx());
});
writeFileSync('docs/test-files/ENS-Table-сводная.xlsx', Buffer.from(bytes));
console.log('готово');
await browser.close();
