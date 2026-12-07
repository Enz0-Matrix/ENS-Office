// SPDX-License-Identifier: AGPL-3.0-or-later
// «Закрепить области» и «Закрепить верхнюю строку / первый столбец» считаются от первой видимой строки и столбца окна и от курсора, как в Excel,
// а не от строки 1 и столбца A: скрытая первая строка, прокрученный лист, запись в xlsx (sheetView/topLeftCell, ySplit) и повторное открытие.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/freeze-at-cursor.mjs
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const fill = () => page.evaluate(() => {
  const m = window.__ens.model();
  m.pauseEvaluation();
  for (let r = 1; r <= 60; r++) for (let c = 1; c <= 8; c++) m.setUserInput(0, r, c, `${r}:${c}`);
  m.resumeEvaluation();
  window.__ens.grid.invalidateLayout();
});
// Команда view.freeze открывает меню в точке указателя: пункты нажимаем по тексту.
const runFreeze = async (label) => {
  await page.evaluate(() => window.__ens.run('view.freeze'));
  await page.locator('#context-menu button', { hasText: label }).first().click();
  await page.waitForTimeout(150);
};
const state = () => page.evaluate(() => {
  const g = window.__ens.grid, m = window.__ens.model();
  return { rows: m.getFrozenRowsCount(g.sheet), cols: m.getFrozenColumnsCount(g.sheet), from: Array.from(m.getFrozenFrom(g.sheet)), frozen: g.frozen };
});

await fill();

// 1. Первая строка скрыта: «Закрепить верхнюю строку» закрепляет первую ВИДИМУЮ строку (2), а не скрытую 1.
await page.evaluate(() => { const m = window.__ens.model(); m.setRowsHidden(0, 1, 1, true); window.__ens.grid.invalidateLayout(); window.__ens.grid.select(5, 3); });
await runFreeze('Закрепить верхнюю строку');
let s = await state();
ok(s.rows === 2 && s.from[0] === 2, `скрыта строка 1: закреплена строка 2 (закреплено до ${s.rows}, начало ${s.from[0]})`);
await runFreeze('Снять закрепление');
s = await state();
ok(s.rows === 0 && s.cols === 0, 'снятие закрепления');

// 2. Прокрутка: окно начинается со строки 11 и столбца 2, курсор в D15: закрепляются строки 11..14 и столбец B..C.
await page.evaluate(() => { const m = window.__ens.model(); m.setRowsHidden(0, 1, 1, false); window.__ens.grid.invalidateLayout(); });
await page.evaluate(() => { const g = window.__ens.grid; g.scroller.scrollTop = 10 * 22; g.scroller.scrollLeft = 150; });
await page.waitForTimeout(300);
const vis = await page.evaluate(() => { const g = window.__ens.grid; return [g.firstVisibleRow(), g.firstVisibleColumn()]; });
console.log('первая видимая строка и столбец окна:', vis);
ok(vis[0] >= 1, 'первая видимая строка определяется');
await page.evaluate(([r, c]) => window.__ens.grid.select(r + 4, c + 2), vis);
await runFreeze('Закрепить области');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });
s = await state();
ok(s.rows === vis[0] + 3 && s.from[0] === vis[0], `закреплены строки от ${vis[0]} до ${vis[0] + 3} (закреплено до ${s.rows}, начало ${s.from[0]})`);
ok(s.cols === vis[1] + 1 && s.from[1] === vis[1], `закреплены столбцы от ${vis[1]} до ${vis[1] + 1} (до ${s.cols}, начало ${s.from[1]})`);

// 3. Запись в xlsx и повторное открытие: число закреплённых строк и столбцов как у Excel, начало сохранено.
const back = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const m = window.__ens.model();
  const x = m.toXlsx();
  const m2 = E.openXlsx(x, 'rt', 'ru');
  return { rows: m2.getFrozenRowsCount(0), cols: m2.getFrozenColumnsCount(0), from: Array.from(m2.getFrozenFrom(0)) };
});
ok(back.rows === s.rows && back.cols === s.cols && back.from[0] === s.from[0] && back.from[1] === s.from[1], `после «сохранить и открыть»: до строки ${back.rows}, столбца ${back.cols}, начало ${back.from}`);

// 4. Курсор не уходит выше и левее закреплённой области; после снятия закрепления всё снова доступно.
await page.evaluate(() => window.__ens.grid.select(1, 1));
const sel = await page.evaluate(() => { const g = window.__ens.grid; return [g.sel.row, g.sel.column]; });
ok(sel[0] >= s.from[0] && sel[1] >= s.from[1], `курсор выше закреплённой области не ставится (${sel})`);
await runFreeze('Снять закрепление');
await page.evaluate(() => window.__ens.grid.select(1, 1));
const sel2 = await page.evaluate(() => { const g = window.__ens.grid; return [g.sel.row, g.sel.column]; });
ok(sel2[0] === 1 && sel2[1] === 1, 'после снятия закрепления строка 1 снова доступна');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
