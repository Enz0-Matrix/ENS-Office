// SPDX-License-Identifier: AGPL-3.0-or-later
// Срезы сводных: добавление, отбор щелчком и Ctrl+щелчком, сохранение в xlsx и повторное открытие.
// Запуск: npx vite --port 5173; node tests/slicers.mjs
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(250); };
const read = () => page.evaluate(() => {
  const m = window.__ens.model(), out = [];
  for (let r = 3; r <= 10; r++) { const line = [1, 2].map((c) => m.getFormattedCellValue(1, r, c)).join('|'); if (line !== '|') out.push(line); }
  return out;
});
const dialog = page.locator('#recovery .modal');

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Город', 'Товар', 'Сумма'], ['Тула', 'Чай', '10'], ['Москва', 'Кофе', '20'], ['Москва', 'Чай', '5'], ['Пермь', 'Кофе', '7']]
    .forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
  window.__ens.grid.render();
  window.__ens.grid.select(2, 1);
});
await run('data.pivot');
await dialog.getByLabel('Поле «Город»', { exact: true }).selectOption('row');
await dialog.getByLabel('Поле «Сумма»', { exact: true }).selectOption('v:sum');
await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
await page.waitForTimeout(400);

const addSlicer = async (name) => {
  await page.evaluate(() => window.__ens.grid.select(4, 1));
  await run('data.slicer');
  await page.locator('#context-menu >> text=' + name).click();
  await page.waitForTimeout(500);
};
await addSlicer('Товар');
const slicer = (name) => page.locator(`.slicer[aria-label="Срез «${name}»"]`);
const item = async (name, value, ctrl = false) => {
  await slicer(name).getByRole('button', { name: value, exact: true }).click(ctrl ? { modifiers: ['Control'] } : {});
  await page.waitForTimeout(500);
};
const pressed = (name) => slicer(name).locator('.slicer-items button[aria-pressed="true"]').allTextContents();
same(await pressed('Товар'), ['Кофе', 'Чай'], 'срез показывает все значения');
await item('Товар', 'Чай');
same(await read(), ['Товар|Чай', 'Город|Сумма по полю Сумма', 'Москва|5', 'Тула|10', 'Общий итог|15'], 'щелчок оставляет одно значение');
same(await pressed('Товар'), ['Чай'], 'нажата одна кнопка');
await item('Товар', 'Кофе', true);
same((await read()).at(-1), 'Общий итог|42', 'Ctrl+щелчок добавляет');
await item('Товар', 'Кофе', true);

await addSlicer('Город');
await item('Город', 'Тула');
same(await read(), ['Товар|Чай', 'Город|Сумма по полю Сумма', 'Тула|10', 'Общий итог|10'], 'два среза вместе');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });

const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
const file = join(mkdtempSync(join(tmpdir(), 'ens-')), 'slicers.xlsx');
writeFileSync(file, Buffer.from(bytes));
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, Buffer.from(bytes));
await page.reload();
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
same(await page.locator('.slicer').count(), 0, 'в новой книге панелей нет');
await page.setInputFiles('#file-input', file);
await page.waitForTimeout(3000);
await page.waitForTimeout(800);
await page.getByText('Лист2', { exact: true }).last().click();
await page.waitForTimeout(500);
same([await pressed('Товар'), await pressed('Город')], [['Чай'], ['Тула']], 'после открытия файла срезы на месте');

await slicer('Город').getByRole('button', { name: 'Снять фильтр' }).click();
await page.waitForTimeout(500);
same((await read()).at(-1), 'Общий итог|15', 'снять фильтр');
await slicer('Товар').getByRole('button', { name: 'Убрать срез' }).click();
await page.waitForTimeout(500);
same([await page.locator('.slicer').count(), (await read()).at(-1)], [1, 'Общий итог|42'], 'убранный срез не фильтрует');
await page.getByText('Лист1', { exact: true }).last().click();
await page.waitForTimeout(300);
same(await page.locator('.slicer').count(), 0, 'на другом листе панелей нет');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
