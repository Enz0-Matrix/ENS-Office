// SPDX-License-Identifier: AGPL-3.0-or-later
// «Прогрессия»: ряды чисел и дат, предел, отмена одним Ctrl+Z.
// Запуск: npx vite --port 5173; node tests/series.mjs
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
const same = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}`);

const pure = await page.evaluate(async () => {
  const { series } = await import('/src/data-tools.ts');
  const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86_400_000 + 25569;
  const show = (list) => list.map((n) => new Date((n - 25569) * 86_400_000).toISOString().slice(0, 10));
  return {
    linear: series('linear', 1, 0.1, 3, null),
    stop: series('linear', 10, -3, null, 2),
    growth: series('growth', 2, 3, null, 100),
    stuck: series('growth', 5, 1, null, 100),
    months: show(series('month', day(2026, 1, 31), 1, 3, null)),
    years: show(series('year', day(2024, 2, 29), 1, 2, null)),
    weekdays: show(series('weekday', day(2026, 12, 25), 1, 3, null)),
    wrong: series('linear', 1, -1, null, 100),
  };
});
same(pure.linear, [1.1, 1.2, 1.3], 'арифметическая без хвостов');
same(pure.stop, [7, 4], 'убывание до предела');
same(pure.growth, [6, 18, 54], 'геометрическая');
same(pure.stuck, [], 'ряд, не растущий к пределу, не бесконечен');
same(pure.months, ['2026-02-28', '2026-03-31', '2026-04-30'], 'месяцы с конца месяца');
same(pure.years, ['2025-02-28', '2026-02-28'], 'годы с 29 февраля');
same(pure.weekdays, ['2026-12-28', '2026-12-29', '2026-12-30'], 'рабочие дни');
same(pure.wrong, [], 'шаг в другую сторону от предела');

const cells = (r1, c1, r2, c2) => page.evaluate(([r1, c1, r2, c2]) => {
  const m = window.__ens.model(), out = [];
  for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(m.getFormattedCellValue(0, r, c)); out.push(row.join('|')); }
  return out;
}, [r1, c1, r2, c2]);
const dialog = page.locator('#recovery .modal');
const open = async (r1, c1, r2 = r1, c2 = c1) => {
  await page.evaluate(([a, b, c, d]) => { window.__ens.grid.selectRange(a, b, c, d); window.__ens.run('data.series'); }, [r1, c1, r2, c2]);
  await page.waitForTimeout(150);
};
const fill = async () => { await dialog.getByRole('button', { name: 'Заполнить', exact: true }).click(); await page.waitForTimeout(200); };

await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, '1'); m.setUserInput(0, 1, 2, '31.01.2026'); m.setUserInput(0, 8, 1, 'занято');
  window.__ens.grid.render();
});
await open(1, 1, 4, 1);
await dialog.getByLabel('Шаг:').fill('2,5');
await fill();
same(await cells(1, 1, 4, 1), ['1', '3,5', '6', '8,5'], 'по столбцу с дробным шагом');
await page.evaluate(() => window.__ens.model().undo());
same(await cells(1, 1, 4, 1), ['1', '', '', ''], 'отмена одним Ctrl+Z');

await open(1, 2);
await dialog.getByLabel('даты: месяцы').check();
await dialog.getByLabel('Предельное значение').fill('30.04.2026');
await fill();
same(await cells(1, 2, 5, 2), ['31.01.2026', '28.02.2026', '31.03.2026', '30.04.2026', ''], 'даты до предела из одной ячейки');

await open(1, 1);
await dialog.getByLabel('Предельное значение').fill('20');
await fill();
ok((await dialog.locator('[data-f="note"]').innerText()).includes('есть данные'), 'чужие данные за выделением не затираются');
await dialog.getByRole('button', { name: 'Отмена' }).click();
same(await cells(2, 1, 8, 1), ['', '', '', '', '', '', 'занято'], 'лист не изменён');
ok(!errors.length, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
