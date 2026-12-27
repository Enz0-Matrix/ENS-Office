// SPDX-License-Identifier: AGPL-3.0-or-later
// «Разделить окно»: две и четыре части со своей прокруткой, щелчки и ввод в каждой.
// Запуск: npx vite --port 5173; node tests/split.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(1000);
let fails = 0;
const same = (a, b, what) => { const good = JSON.stringify(a) === JSON.stringify(b); console.log(`${good ? 'OK  ' : 'FAIL'} ${what}: ${JSON.stringify(a)}`); if (!good) fails++; };
const frame = () => page.evaluate(() => new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d))));
await page.evaluate(() => {
  const m = window.__ens.model();
  for (let r = 1; r <= 200; r++) m.setUserInput(0, r, 1, String(r));
  window.__ens.grid.invalidateLayout();
});
await frame();
const sel = () => page.evaluate(() => [window.__ens.grid.sel.row, window.__ens.grid.sel.column]);
/** Середина ячейки на экране — в той части окна, что сейчас активна. */
const rect = (row, column) => page.evaluate(([row, column]) => {
  const g = window.__ens.grid, c = document.querySelector('#grid canvas').getBoundingClientRect(), r = g.cellRect(row, column);
  return { x: c.left + r.x + r.w / 2, y: c.top + r.y + r.h / 2, h: r.h };
}, [row, column]);

await page.evaluate(() => { window.__ens.grid.select(11, 3); window.__ens.run('view.split'); });
await frame();
const sp = await page.evaluate(() => window.__ens.grid.split);
same([sp.h > 0, sp.w > 0, sp.top, sp.left], [true, true, 0, 0], 'разрез выше и левее активной ячейки');

const box = await page.locator('#grid canvas').boundingBox();
const top = { x: box.x + 100, y: box.y + 60 }, bottom = { x: box.x + 100, y: box.y + box.height - 100 };
// Нижняя левая часть крутится, верхняя стоит.
await page.mouse.move(bottom.x, bottom.y);
await page.mouse.wheel(0, 600);
await frame();
await page.mouse.click(top.x, top.y);
const topRow = (await sel())[0];
await page.mouse.click(bottom.x, bottom.y);
const bottomRow = (await sel())[0];
same([topRow <= 10, bottomRow > 30], [true, true], `части прокручены независимо (${topRow}, ${bottomRow})`);
await page.mouse.move(top.x, top.y);
await page.mouse.wheel(0, 2000);
await frame();
await page.mouse.click(top.x, top.y);
same((await sel())[0] > topRow + 50, true, 'верхняя часть прокручивается колесом');
// Ввод в верхней части пишет в ту ячейку, по которой щёлкнули.
const [row] = await sel();
await page.keyboard.type('наверху');
await page.keyboard.press('Enter');
same(await page.evaluate((r) => window.__ens.model().getFormattedCellValue(0, r, 1), row), 'наверху', 'ввод в верхней части');
// Редактор стоит над своей ячейкой.
await page.keyboard.press('F2');
const editor = await page.locator('#cell-editor').boundingBox(), cell = await rect(row + 1, 1);
same(Math.abs(editor.y + editor.height / 2 - cell.y) < cell.h, true, 'поле ввода в активной части');
await page.keyboard.press('Escape');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });

// Разделитель тянется мышью; двойной щелчок убирает.
const line = await page.evaluate(() => { const g = window.__ens.grid; return 24 * g.zoom + g.split.h * g.zoom; });
const hh = await page.evaluate(() => window.__ens.grid.split.h);
const findLine = async () => {
  for (let y = 20; y < box.height; y += 2) {
    await page.mouse.move(box.x + box.width / 2, box.y + y);
    if ((await page.locator('#grid canvas').evaluate((c) => c.style.cursor)) === 'row-resize') return box.y + y + 1;
  }
  return 0;
};
const y = await findLine();
same(y > 0 && Math.abs(y - box.y - line) < 30, true, 'над разделителем курсор изменения размера');
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2, y + 100, { steps: 5 });
await page.mouse.up();
await frame();
same(await page.evaluate((h) => window.__ens.grid.split.h > h + 60, hh), true, 'разделитель перетащен');
await page.mouse.dblclick(box.x + box.width / 2, await findLine());
await frame();
same(await page.evaluate(() => [window.__ens.grid.split?.h ?? 0, (window.__ens.grid.split?.w ?? 0) > 0]), [0, true], 'двойной щелчок убрал горизонтальный разрез');
await page.evaluate(() => window.__ens.run('view.split'));
same(await page.evaluate(() => window.__ens.grid.split), null, 'повторная команда убирает разделение');
// Закрепление и разделение не живут вместе.
await page.evaluate(() => { const g = window.__ens.grid; g.select(5, 2); g.setFrozen(2, 1); window.__ens.run('view.split'); });
same(await page.evaluate(() => [window.__ens.grid.frozen.rows, window.__ens.grid.split !== null]), [0, true], 'разделение снимает закрепление');
await page.evaluate(() => window.__ens.grid.setFrozen(1, 0));
same(await page.evaluate(() => window.__ens.grid.split), null, 'закрепление снимает разделение');
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
