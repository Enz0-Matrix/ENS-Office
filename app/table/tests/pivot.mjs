// SPDX-License-Identifier: AGPL-3.0-or-later
// Сводные таблицы: построение, обновление, изменение, удаление, сохранение в xlsx.
// Запуск: npx vite --port 5173; node tests/pivot.mjs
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
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(250); };
const select = (r, c) => page.evaluate(([r, c]) => window.__ens.grid.select(r, c), [r, c]);
/** Строки листа: значения через «|». */
const read = (sheet, r1, r2, width) => page.evaluate(([sheet, r1, r2, width]) => {
  const m = window.__ens.model(), out = [];
  for (let r = r1; r <= r2; r++) out.push(Array.from({ length: width }, (_, c) => m.getFormattedCellValue(sheet, r, c + 1)).join('|'));
  return out;
}, [sheet, r1, r2, width]);
const dialog = page.locator('#recovery .modal');
const place = async (name, value) => dialog.getByLabel(`Поле «${name}»`).selectOption(value);
const submit = async (label) => { await dialog.getByRole('button', { name: label, exact: true }).click(); await page.waitForTimeout(400); };

await page.evaluate(() => {
  const m = window.__ens.model();
  [['Город', 'Товар', 'Дата', 'Сумма'], ['Тула', 'Чай', '01.02.2026', '10'], ['Москва', 'Кофе', '02.02.2026', '20'], ['Москва', 'Чай', '01.02.2026', '5'],
    ['тула', 'Кофе', '02.02.2026', '1,5'], ['Пермь', 'Чай', '01.02.2026', ''], ['Москва', 'Чай', '02.02.2026', '7']]
    .forEach((row, r) => row.forEach((v, c) => { if (v) m.setUserInput(0, r + 1, c + 1, v); }));
  window.__ens.grid.render();
});
await select(2, 2);
await run('data.pivot');
ok(await dialog.getByLabel('Источник').inputValue() === 'Лист1!A1:D7', `источник по области: ${await dialog.getByLabel('Источник').inputValue()}`);
await place('Город', 'row');
await place('Товар', 'col');
await place('Сумма', 'v:sum');
await submit('Создать');
let t = await read(1, 3, 8, 4);
ok(JSON.stringify(t) === JSON.stringify(['Сумма по полю Сумма|Товар||', 'Город|Кофе|Чай|Общий итог', 'Москва|20|12|32', 'Пермь|||', 'Тула|1,5|10|11,5', 'Общий итог|21,5|22|43,5']), `новый лист: ${t.join(' / ')}`);

// Источник изменился — «Обновить».
await page.evaluate(() => { window.__ens.model().setUserInput(0, 3, 4, '120'); });
await select(5, 2);
await run('data.pivotRefresh');
t = await read(1, 5, 8, 4);
ok(t[0] === 'Москва|120|12|132' && t[3] === 'Общий итог|121,5|22|143,5', `обновление: ${t.join(' / ')}`);
await page.evaluate(() => window.__ens.model().undo());
ok((await read(1, 5, 5, 4))[0] === 'Москва|20|12|32', 'обновление отменяется одним Ctrl+Z');
await page.evaluate(() => window.__ens.model().redo());

// Изменение: фильтр отчёта и две функции.
await select(5, 1);
await run('data.pivot');
ok(await dialog.getByLabel('Поле «Товар»').inputValue() === 'col', 'окно помнит раскладку');
await place('Товар', 'page');
await dialog.getByLabel('Значение фильтра «Товар»').selectOption({ label: 'Чай' });
await place('Дата', 'row');
await place('Сумма', 'v:average');
await submit('Изменить');
t = await read(1, 3, 10, 3);
ok(t[0] === 'Товар|Чай|' && t[2] === 'Город|Дата|Среднее по полю Сумма', `фильтр и два поля строк: ${t.join(' / ')}`);
ok(t[3] === 'Москва|01.02.2026|5' && t[4] === '|02.02.2026|7' && t[7] === 'Общий итог||7,333333333', `строки: ${t.slice(3).join(' / ')}`);

// Файл: сводная на месте и после открытия снова доступна.
const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, Buffer.from(bytes));
const back = await page.evaluate(async (bytes) => {
  const e = await import('/src/engine.ts'), p = await import('/src/pivot.ts');
  const m = e.openXlsx(new Uint8Array(bytes), 'x.xlsx', 'ru');
  const list = m.getPivots(1);
  const parsed = p.parsePivot(list[0].xml, list[0].definition);
  return { n: list.length, lost: m.lostFeatures?.() ?? [], spec: parsed.spec, own: parsed.own, area: list[0].sourceArea, sheet: list[0].sourceSheet };
}, bytes);
ok(back.n === 1 && !back.lost.length, `после открытия: сводных ${back.n}, потери ${back.lost}`);
ok(back.own && back.sheet === 0 && JSON.stringify(back.area) === '[1,1,7,4]', 'источник сохранён');
ok(back.spec.rows.length === 2 && back.spec.filters[0].item === 's:чай' && back.spec.values[0].func === 'average', `раскладка сохранена: ${JSON.stringify(back.spec)}`);

// Нельзя накрыть источник и другую сводную.
const tab = async (name) => { await page.getByText(name, { exact: true }).last().click(); await page.waitForTimeout(250); };
await tab('Лист1');
await select(2, 2);
await run('data.pivot');
await place('Город', 'row');
await dialog.getByLabel('Ячейка для сводной').fill('B2');
await submit('Создать');
ok((await dialog.locator('[data-f="note"]').innerText()).includes('источник'), 'поверх источника не строится');
await submit('Отмена');

await page.evaluate(() => window.__ens.grid.select(1, 1));
await page.getByRole('tab', { name: 'Данные' }).click().catch(() => page.getByText('Данные', { exact: true }).first().click());
ok(await page.getByText('Обновить сводную').first().isVisible(), 'кнопки на ленте');
await tab('Лист2');
await select(5, 1);
if (process.env.ENS_SHOT) { await run('data.pivot'); await page.screenshot({ path: process.env.ENS_SHOT }); await submit('Отмена'); }
await run('data.pivot');
await submit('Удалить сводную');
ok((await read(1, 3, 10, 3)).every((l) => l === '||'), 'удаление очищает место');
ok(!errors.length, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
