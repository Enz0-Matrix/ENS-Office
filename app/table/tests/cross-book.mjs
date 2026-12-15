// SPDX-License-Identifier: AGPL-3.0-or-later
// Копирование между книгами (две вкладки: общее хранилище и буфер): «Вставить» переносит значения и оформление (формулы
// другой книги ссылались бы на чужие ячейки), специальная вставка в другой книге работает: значения, значения и форматы,
// текст формулы, форматы, транспонировать, формулы.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/cross-book.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => { if (!localStorage.getItem('ens-table.settings')) localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })); });
let fails = 0; const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const open = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); await p.goto(URL); await p.waitForFunction(() => window.__ens?.grid); await p.waitForTimeout(600); return p; };
const A = await open(), B = await open();
await A.evaluate(() => { const m = window.__ens.model(); const set = (r, c, t) => m.setUserInput(0, r, c, t);
  set(1, 1, 'Иванов'); set(1, 2, '10'); set(1, 3, '=B1*3'); set(2, 1, 'Петров'); set(2, 2, '12,5%'); set(2, 3, '=B2+B1'); window.__ens.grid.selectRange(1, 1, 2, 3); });
await A.locator('textarea.cell-editor, #editor').first().focus().catch(() => {});
await A.keyboard.press('Control+c'); await A.waitForTimeout(300);
await B.bringToFront();
const dump = (r0, c0) => B.evaluate(([r0, c0]) => { const m = window.__ens.model(); const o = []; for (let r = r0; r < r0 + 2; r++) o.push([0, 1, 2].map((i) => m.getFormattedCellValue(0, r, c0 + i))); return JSON.stringify(o).replace(/[\u00a0\u202f]/g, ' '); }, [r0, c0]);
const content = (r, c) => B.evaluate(([r, c]) => window.__ens.model().getCellContent(0, r, c), [r, c]);
const sel = (r, c) => B.evaluate(([r, c]) => window.__ens.grid.selectRange(r, c, r, c), [r, c]);
const special = async (label) => { await B.locator('textarea.cell-editor, #editor').first().focus().catch(() => {}); await B.keyboard.press('Control+Alt+v'); await B.waitForTimeout(300);
  await B.evaluate((lab) => { const b = [...document.querySelectorAll('.context-menu button')].find((x) => x.innerText.split('\n')[0].trim() === lab); if (!b) throw new Error('нет пункта ' + lab); b.click(); }, label); await B.waitForTimeout(300); };
// обычная вставка
await sel(5, 1); await B.locator('textarea.cell-editor, #editor').first().focus().catch(() => {}); await B.keyboard.press('Control+v'); await B.waitForTimeout(400);
ok(await dump(5, 1) === '[["Иванов","10","30"],["Петров","12,50%","1 012,50%"]]', `«Вставить» переносит значения: ${await dump(5, 1)}`);
ok(!(await content(5, 3)).startsWith('=') && !(await content(6, 3)).startsWith('='), 'в ячейках значения, не формулы со ссылками на чужие ячейки');
await sel(10, 1); await special('Значения');
ok(await dump(10, 1) === '[["Иванов","10","30"],["Петров","0,125","10,125"]]', `«Значения»: ${await dump(10, 1)}`);
await sel(14, 1); await special('Значения и форматы');
ok(await dump(14, 1) === '[["Иванов","10","30"],["Петров","12,50%","1 012,50%"]]', `«Значения и форматы»: ${await dump(14, 1)}`);
await sel(18, 1); await special('Текст формулы');
ok(await content(18, 3) === "'=B1*3", `«Текст формулы»: ${await content(18, 3)}`);
await sel(22, 1); await special('Транспонировать (значения)');
ok(await dump(22, 1) === '[["Иванов","Петров",""],["10","0,125",""]]', `«Транспонировать»: ${await dump(22, 1)}`);
await sel(26, 1); await special('Формулы');
ok((await content(26, 3)).startsWith('='), `«Формулы» оставляют формулы: ${await content(26, 3)}`);
await B.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 30, 2, 'x'); });
await sel(30, 1); await special('Форматы');
ok(await B.evaluate(() => window.__ens.model().getFormattedCellValue(0, 30, 2)) === 'x', '«Форматы» не трогают значения');
await browser.close(); console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены'); process.exit(fails ? 1 : 0);
