// SPDX-License-Identifier: AGPL-3.0-or-later
// Скопирован столбец, выделена строка из нескольких ячеек (и наоборот): вставка повёрнутая, значениями. Обычная вставка в одну ячейку не меняется.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/paste-turn.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL); await page.waitForFunction(() => window.__ens?.grid); await page.waitForTimeout(800);
let fails = 0; const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const rows = (r0, c0, h, w) => page.evaluate(([r0, c0, h, w]) => { const m = window.__ens.model(); const o = []; for (let r = r0; r < r0 + h; r++) o.push(Array.from({ length: w }, (_, i) => m.getFormattedCellValue(0, r, c0 + i))); return JSON.stringify(o); }, [r0, c0, h, w]);
const copy = async (r1, c1, r2, c2) => { await page.evaluate((a) => window.__ens.grid.selectRange(...a), [r1, c1, r2, c2]); await page.locator('textarea.cell-editor, #editor').first().focus().catch(() => {}); await page.keyboard.press('Control+c'); await page.waitForTimeout(200); };
const paste = async (r1, c1, r2, c2) => { await page.evaluate((a) => window.__ens.grid.selectRange(...a), [r1, c1, r2, c2]); await page.keyboard.press('Control+v'); await page.waitForTimeout(300); };
await page.evaluate(() => { const m = window.__ens.model(); ['a', 'b', 'c'].forEach((t, i) => m.setUserInput(0, i + 1, 1, t)); [1, 2, 3].forEach((t, i) => m.setUserInput(0, 1, i + 3, String(t * 10))); });
await copy(1, 1, 3, 1);
await paste(6, 1, 6, 3);
ok(await rows(6, 1, 1, 3) === '[["a","b","c"]]', `столбец в выделенную строку: ${await rows(6, 1, 1, 3)}`);
await paste(8, 1, 8, 1);
ok(await rows(8, 1, 3, 1) === '[["a"],["b"],["c"]]', `в одну ячейку: как раньше, столбцом: ${await rows(8, 1, 3, 1)}`);
await copy(1, 3, 1, 5);
await paste(12, 2, 14, 2);
ok(await rows(12, 2, 3, 1) === '[["10"],["20"],["30"]]', `строка в выделенный столбец: ${await rows(12, 2, 3, 1)}`);
await paste(16, 1, 16, 1);
ok(await rows(16, 1, 1, 3) === '[["10","20","30"]]', `строка в одну ячейку: как раньше: ${await rows(16, 1, 1, 3)}`);
await browser.close(); console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены'); process.exit(fails ? 1 : 0);
