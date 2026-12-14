// SPDX-License-Identifier: AGPL-3.0-or-later
// «Вставить скопированные ячейки» (2.0.1): скопировали целые строки или столбцы, правый щелчок по заголовку в месте вставки,
// «Вставить скопированные … выше/ниже (слева/справа)»: содержимое встаёт МЕЖДУ существующими, раздвигая их; буфер остаётся.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/insert-copied.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const box = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y }; });
const val = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getFormattedCellValue(0, r, c), [r, c]);
await page.evaluate(() => {
  const m = window.__ens.model();
  const set = (r, c, t) => m.setUserInput(0, r, c, t);
  set(1, 1, '10'); set(1, 2, '=A1*2');
  set(2, 1, '20'); set(2, 2, '=A2*2');
  set(3, 1, '30'); set(3, 2, '=A3*2');
  set(4, 1, 'нижняя');
  window.__ens.grid.invalidateLayout(); window.__ens.grid.draw();
});
const geo = () => page.evaluate(() => { const g = window.__ens.grid; return { hw: g.headerW, r: [1, 2, 3, 4, 5, 6].map((i) => g.lrect(i, 1)), c: [1, 2, 3, 4].map((i) => g.lrect(1, i)), hh: g.headerH }; });
let G = await geo();
// строки 2-3: щелчок по заголовку строки 2, Shift+щелчок по 3, копирование
await page.evaluate(() => window.__ens.grid.selectLines('row', 2, 3));
await page.locator('#editor, textarea.cell-editor').first().focus().catch(() => {});
await page.keyboard.press('Control+c');
await page.waitForTimeout(200);
// правый щелчок по заголовку строки 4
await page.mouse.click(box.x + 20, box.y + G.r[3].y + G.r[3].h / 2, { button: 'right' });
const item = page.locator('#context-menu button', { hasText: 'Вставить скопированные строки (2) выше' });
ok(await item.count() === 1, 'в меню заголовка строки есть «Вставить скопированные строки (2) выше»');
await item.click();
await page.waitForTimeout(300);
const col1 = await page.evaluate(() => [1, 2, 3, 4, 5, 6, 7].map((r) => window.__ens.model().getFormattedCellValue(0, r, 1)));
ok(JSON.stringify(col1) === JSON.stringify(['10', '20', '30', '20', '30', 'нижняя', '']), `строки вставлены между: ${col1}`);
const col2 = await page.evaluate(() => [4, 5].map((r) => window.__ens.model().getFormattedCellValue(0, r, 2)));
ok(JSON.stringify(col2) === JSON.stringify(['40', '60']), `формулы в копиях пересчитаны по месту: ${col2}`);
ok(await val(6, 1) === 'нижняя', 'строка ниже раздвинута');
// отмена одним шагом: строки и значения возвращаются к исходным
await page.evaluate(() => { window.__ens.model().undo(); window.__ens.grid.invalidateLayout(); });
const afterUndo = await page.evaluate(() => [1, 2, 3, 4, 5].map((r) => window.__ens.model().getFormattedCellValue(0, r, 1)));
ok(JSON.stringify(afterUndo) === JSON.stringify(['10', '20', '30', 'нижняя', '']), `один Ctrl+Z вернул исходное: ${afterUndo}`);
await page.evaluate(() => { window.__ens.model().redo(); window.__ens.grid.invalidateLayout(); });
const afterRedo = await val(6, 1);
ok(afterRedo === 'нижняя', `повтор снова вставил строки: ${afterRedo}`);
// столбцы: копируем A (заголовок столбца A), вставляем справа от B
G = await geo();
await page.mouse.click(box.x + G.c[0].x + G.c[0].w / 2, box.y + G.hh - 8);
await page.keyboard.press('Control+c');
await page.waitForTimeout(200);
await page.mouse.click(box.x + G.c[1].x + G.c[1].w / 2, box.y + G.hh - 8, { button: 'right' });
const citem = page.locator('#context-menu button', { hasText: 'Вставить скопированный столбец справа' });
ok(await citem.count() === 1, 'в меню заголовка столбца есть «Вставить скопированный столбец справа»');
await citem.click();
await page.waitForTimeout(300);
const row1 = await page.evaluate(() => [1, 2, 3].map((c) => window.__ens.model().getFormattedCellValue(0, 1, c)));
ok(JSON.stringify(row1) === JSON.stringify(['10', '20', '10']), `столбец вставлен справа от B: ${row1}`);
// у обычной ячейки пункт тоже есть (как у «вырезанных»), у строкового заголовка при копии столбца его нет
await page.mouse.click(box.x + G.hw + 200, box.y + G.hh + 100, { button: 'right' });
ok(await page.locator('#context-menu button', { hasText: 'Вставить скопированный столбец слева' }).count() === 1, 'у обычной ячейки есть «Вставить скопированный столбец слева»');
await page.keyboard.press('Escape');
await page.mouse.click(box.x + 20, box.y + G.r[2].y + G.r[2].h / 2, { button: 'right' });
ok(await page.locator('#context-menu button', { hasText: 'Вставить скопированн' }).count() === 0, 'у заголовка строки при скопированном столбце пункта нет');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
