// SPDX-License-Identifier: AGPL-3.0-or-later
// Вкладка «Данные»: «Удалить дубликаты», «Текст по столбцам», «Подбор параметра», каждое отменяется одним Ctrl+Z.
// Запуск: npx vite --port 5173; node tests/data-tools.mjs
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
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const pure = await page.evaluate(async () => {
  const t = await import('/src/data-tools.ts');
  return {
    split: t.splitText('a;"b;""c""";;d', ';', false),
    merged: t.splitText('Иванов  Иван   Петрович', ' ', true),
    cell: t.parseCell('$AB$12'), bad: t.parseCell('A0'),
    square: t.solve((x) => x * x, 1, 16),
    none: t.solve((x) => x * x, 1, -4),
    flat: t.solve((x) => (x > 100 ? 1 : 0), 0, 1),
    step: t.solve((x) => Math.floor(x), 0, 2.5),
  };
});
ok(JSON.stringify(pure.split) === JSON.stringify(['a', 'b;"c"', '', 'd']), 'разбиение: кавычки и пустые части');
ok(JSON.stringify(pure.merged) === JSON.stringify(['Иванов', 'Иван', 'Петрович']), 'разбиение: пробелы подряд');
ok(pure.cell.row === 12 && pure.cell.column === 28 && pure.bad === null, 'разбор адреса');
ok(Math.abs(Math.abs(pure.square) - 4) < 1e-6, `подбор: x² = 16 → ${pure.square}`);
ok(pure.none === null, 'подбор: нет решения у x² = -4');
ok(pure.flat !== null && pure.flat > 100, 'подбор: выход с ровного участка');
ok(pure.step === null, 'подбор: разрыв не выдаётся за решение');

const fill = (rows, at = 1) => page.evaluate(({ rows, at }) => {
  const m = window.__ens.model();
  rows.forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, at + r, 1 + c, v)));
  window.__ens.grid.render();
}, { rows, at });
const cells = (r1, c1, r2, c2) => page.evaluate(([r1, c1, r2, c2]) => {
  const m = window.__ens.model(), out = [];
  for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(m.getFormattedCellValue(0, r, c)); out.push(row.join('|')); }
  return out;
}, [r1, c1, r2, c2]);
const select = (r1, c1, r2 = r1, c2 = c1) => page.evaluate(([a, b, c, d]) => window.__ens.grid.selectRange(a, b, c, d), [r1, c1, r2, c2]);
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(150); };
const press = async (name) => { await page.locator('#recovery .modal').getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(250); };
const undo = async () => { await page.evaluate(() => window.__ens.model().undo()); };

// Дубликаты: соседний столбец не трогается, формула переезжает вместе со строкой.
await fill([['Город', 'Штук'], ['Омск', '1'], ['омск', '1'], ['Тула', '2'], ['Омск', '1'], ['Уфа', '=B4*10']]);
await page.evaluate(() => window.__ens.model().setUserInput(0, 3, 4, 'рядом'));
await select(2, 1);
await run('data.duplicates');
ok((await page.locator('[data-f="count"]').textContent()).includes('2'), 'дубликаты: посчитано 2');
await press('Удалить');
ok(JSON.stringify(await cells(1, 1, 6, 2)) === JSON.stringify(['Город|Штук', 'Омск|1', 'Тула|2', 'Уфа|20', '|', '|']), `дубликаты удалены: ${await cells(1, 1, 6, 2)}`);
ok((await cells(3, 4, 3, 4))[0] === 'рядом', 'соседний столбец на месте');
await undo();
ok(JSON.stringify(await cells(3, 1, 6, 2)) === JSON.stringify(['омск|1', 'Тула|2', 'Омск|1', 'Уфа|20']), 'дубликаты: отмена одним шагом');

// Текст по столбцам.
await page.evaluate(() => window.__ens.run('sheet.new'));
await page.evaluate(() => window.__ens.model().setSelectedSheet(0));
await page.locator('.sheet-tab').nth(0).click();
await page.evaluate(() => { const m = window.__ens.model(); for (let r = 1; r <= 8; r++) for (let c = 1; c <= 4; c++) m.setUserInput(0, r, c, ''); });
await fill([['Иванов;007;=1+1'], ['Петров;12;x']]);
await select(1, 1);
await run('data.textToColumns');
await page.locator('[data-f="astext"]').check();
await press('Разделить');
ok(JSON.stringify(await cells(1, 1, 2, 3)) === JSON.stringify(['Иванов|007|=1+1', 'Петров|12|x']), `текст по столбцам: ${await cells(1, 1, 2, 3)}`);
await undo();
ok((await cells(1, 1, 1, 2))[0] === 'Иванов;007;=1+1|', 'текст по столбцам: отмена одним шагом');
await page.evaluate(() => window.__ens.model().setUserInput(0, 1, 2, 'занято'));
await select(1, 1, 2, 1);
await page.evaluate(() => { window.confirm = async () => false; });
await run('data.textToColumns');
await press('Разделить');
ok((await cells(1, 1, 1, 2))[0] === 'Иванов;007;=1+1|занято', 'отказ заменять данные справа ничего не меняет');

// Подбор параметра: платёж по сумме.
await fill([['1000', '=A10*1,2+50']], 10);
await select(10, 2);
await run('data.goalSeek');
await page.locator('[data-f="value"]').fill('2450');
await page.locator('[data-f="by"]').fill('A10');
await press('Подобрать');
ok(JSON.stringify(await cells(10, 1, 10, 2)) === JSON.stringify(['2000|2450']), `подбор: ${await cells(10, 1, 10, 2)}`);
await undo();
ok((await cells(10, 1, 10, 1))[0] === '1000', 'подбор: отмена одним шагом');
await fill([['5', '=1+1']], 12);
await select(12, 2);
await run('data.goalSeek');
await page.locator('[data-f="value"]').fill('7');
await page.locator('[data-f="by"]').fill('A12');
await press('Подобрать');
ok((await page.locator('[data-f="note"]').textContent()).includes('не найдено') && (await cells(12, 1, 12, 1))[0] === '5', 'подбор без решения: ячейка не изменена');
await press('Отмена');

await page.locator('#tabs .tab', { hasText: 'Данные' }).click();
ok(await page.getByText('Удалить дубликаты').isVisible(), 'кнопки на вкладке «Данные»');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });
ok(!errors.length, `без ошибок страницы${errors.length ? ': ' + errors.join('; ') : ''}`);
await browser.close();
process.exit(fails ? 1 : 0);
