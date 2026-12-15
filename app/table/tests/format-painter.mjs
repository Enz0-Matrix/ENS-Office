// SPDX-License-Identifier: AGPL-3.0-or-later
// «Формат по образцу» (кисть): кнопка на ленте (Главная, «Буфер обмена»); один щелчок — один раз, двойной — до Esc.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/format-painter.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL); await page.waitForFunction(() => window.__ens?.grid); await page.waitForTimeout(800);
let fails = 0; const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const box = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x, y: r.y }; });
const bold = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getCellStyle(0, r, c).style.font.b, [r, c]);
const fill = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getCellStyle(0, r, c).style.fill.fg_color ?? '', [r, c]);
const drag = async (r1, c1, r2, c2) => { const a = await page.evaluate(([r, c]) => window.__ens.grid.lrect(r, c), [r1, c1]); const z = await page.evaluate(([r, c]) => window.__ens.grid.lrect(r, c), [r2, c2]);
  await page.mouse.move(box.x + a.x + 12, box.y + a.y + 6); await page.mouse.down(); await page.mouse.move(box.x + z.x + 12, box.y + z.y + 6, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(250); };
await page.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 1, 1, 'образец'); m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, 'font.b', 'true'); m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, 'fill.bg_color', '#ffd966'); window.__ens.grid.selectRange(1, 1, 1, 1); });
ok(await bold(1, 1) === true, 'образец: полужирный');
const btn = page.locator('[data-command="format.painter"], button[title*="Формат по образцу"]').first();
ok(await btn.count() === 1, 'кнопка «Формат по образцу» на ленте');
// один раз
await btn.click(); await page.waitForTimeout(600);
ok(await page.evaluate(() => document.body.classList.contains('painter-on')), 'режим включён после щелчка по кнопке');
await drag(4, 3, 5, 4);
ok(await bold(4, 3) === true && await bold(5, 4) === true, 'формат применён к C4:D5');
ok(!(await page.evaluate(() => document.body.classList.contains('painter-on'))), 'после одного применения режим выключен');
await drag(8, 3, 8, 3);
ok(!(await bold(8, 3)), 'второе выделение уже без кисти: формат не применяется');
// закрепить (двойной щелчок)
await page.evaluate(() => window.__ens.grid.selectRange(1, 1, 1, 1));
await btn.dblclick(); await page.waitForTimeout(500);
await drag(10, 3, 10, 3); await drag(12, 3, 12, 3);
ok(await bold(10, 3) === true && await bold(12, 3) === true, 'двойной щелчок: режим закреплён, формат применён дважды');
await page.keyboard.press('Escape'); await page.waitForTimeout(200);
ok(!(await page.evaluate(() => document.body.classList.contains('painter-on'))), 'Esc выключает режим');
await drag(14, 3, 14, 3);
ok(!(await bold(14, 3)), 'после Esc формат не применяется');
await page.evaluate(() => window.__ens.model().undo());
await browser.close(); console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены'); process.exit(fails ? 1 : 0);
