// SPDX-License-Identifier: AGPL-3.0-or-later
// «Консолидация»: по подписям и по положению, замена данных, отмена одним Ctrl+Z.
// Запуск: npx vite --port 5173; node tests/consolidate.mjs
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

const pure = await page.evaluate(async () => {
  const { consolidate } = await import('/src/consolidate.ts');
  const a = [[null, 'Янв'], ['Чай', 2], ['Кофе', 3]], b = [[null, 'янв', 'Фев'], ['кофе', 5, 1], ['Сок', 'нет', 4]];
  return {
    sum: consolidate([a, b], { func: 'sum', top: true, left: true }),
    count: consolidate([a, b], { func: 'count', top: true, left: true }),
    position: consolidate([[[1, 2]], [[10, 20]]], { func: 'average', top: false, left: false }),
  };
});
same(pure.sum, [[null, 'Янв', 'Фев'], ['Чай', 2, null], ['Кофе', 8, 1], ['Сок', null, 4]], 'сумма по подписям');
same(pure.count, [[null, 'Янв', 'Фев'], ['Чай', 1, null], ['Кофе', 2, 1], ['Сок', 1, 1]], 'количество считает и текст');
same(pure.position, [[5.5, 11]], 'по положению');

const cells = (r1, c1, r2, c2) => page.evaluate(([r1, c1, r2, c2]) => {
  const m = window.__ens.model(), out = [];
  for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(m.getFormattedCellValue(0, r, c)); out.push(row.join('|')); }
  return out;
}, [r1, c1, r2, c2]);
const dialog = page.locator('#recovery .modal');
const open = async () => { await page.evaluate(() => { window.__ens.grid.select(1, 7); window.__ens.run('data.consolidate'); }); await page.waitForTimeout(150); };
const press = async (name) => { await dialog.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(250); };

await page.evaluate(() => {
  const m = window.__ens.model();
  [['', 'Янв'], ['Чай', '2'], ['Кофе', '3,5']].forEach((row, r) => row.forEach((v, c) => { if (v) m.setUserInput(0, r + 1, c + 1, v); }));
  [['', 'Янв'], ['Кофе', '5'], ['Сок', '7']].forEach((row, r) => row.forEach((v, c) => { if (v) m.setUserInput(0, r + 1, c + 4, v); }));
  window.__ens.grid.render();
});
await open();
await dialog.getByLabel('Диапазоны').fill('A1:B3\nЛист1!D1:E3');
await press('Свести');
same(await cells(1, 7, 4, 8), ['|Янв', 'Чай|2', 'Кофе|8,5', 'Сок|7'], 'результат на листе');
await page.evaluate(() => window.__ens.model().undo());
same(await cells(1, 7, 4, 8), ['|', '|', '|', '|'], 'отмена одним Ctrl+Z');

await open();
await dialog.getByLabel('Диапазоны').fill('A1:B3');
await dialog.getByLabel('Куда поместить').fill('B2');
await press('Свести');
same((await dialog.locator('[data-f="note"]').innerText()).includes('источник'), true, 'поверх источника не пишется');
await press('Отмена');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
