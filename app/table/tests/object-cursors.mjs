// SPDX-License-Identifier: AGPL-3.0-or-later
// Курсор мыши при работе с объектами (app/shared/src/cursors.ts, grid.ts): над ячейками крест ячейки; над фигурой рука-перемещение;
// над ручкой размера стрелка нужного направления с учётом поворота фигуры; над ручкой поворота курсор поворота (url() с запасным значением);
// во время перетаскивания курсор держится на странице. Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/object-cursors.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.insertShape);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const cursor = () => page.evaluate(() => { const g = window.__ens.grid; return getComputedStyle(g.canvas).cursor; });
const move = async (x, y) => { await page.mouse.move(x, y); await page.mouse.move(x + 1, y + 1); await page.waitForTimeout(60); };

// 1. Над ячейками листа.
const box = await page.evaluate(() => { const r = window.__ens.grid.canvas.getBoundingClientRect(); return { x: r.left, y: r.top }; });
await move(box.x + 400, box.y + 300);
ok((await cursor()) === 'cell', `над ячейками: крест ячейки (${await cursor()})`);

// 2. Фигура: вставить (выделена), навести на тело, на ручку размера и на ручку поворота.
await page.evaluate(() => { window.__ens.grid.select(3, 3); window.__ens.insertShape(0); });
await page.waitForTimeout(200);
const geo = await page.evaluate(() => { const g = window.__ens.grid; const r = g.imageRect(g.selObj); const c = g.canvas.getBoundingClientRect(); return { x: c.left + r.x, y: c.top + r.y, w: r.w, h: r.h }; });
await move(geo.x + geo.w / 2, geo.y + geo.h / 2);
ok((await cursor()) === 'move', `над фигурой: перемещение (${await cursor()})`);
await move(geo.x + geo.w, geo.y + geo.h);
ok((await cursor()) === 'nwse-resize', `ручка размера без поворота: nwse-resize (${await cursor()})`);
await move(geo.x + geo.w / 2, geo.y - 22);
const rc = await cursor();
ok(/^url\(.*svg.*\)/.test(rc) || rc === 'grab', `ручка поворота: курсор поворота (${rc.slice(0, 40)}…)`);

// 3. Повёрнутая на 90 градусов фигура: правый нижний угол стал левым нижним, стрелка nesw-resize.
await page.evaluate(() => { const g = window.__ens.grid; const o = g.objAt(g.selObj); const m = window.__ens.model(); const l = [...m.getShapes(g.sheet)]; l[o.index] = { ...l[o.index], rotation: 90 }; m.setShapes(g.sheet, l); g.render(); });
await page.waitForTimeout(150);
const corner = await page.evaluate(() => { const g = window.__ens.grid; const r = g.imageRect(g.selObj); const c = g.canvas.getBoundingClientRect(); const cx = c.left + r.x + r.w / 2, cy = c.top + r.y + r.h / 2; const dx = r.w / 2, dy = r.h / 2; /* угол (+w/2, +h/2) после поворота на 90° по часовой стрелке */ return { x: cx - dy, y: cy + dx }; });
await move(corner.x, corner.y);
ok((await cursor()) === 'nesw-resize', `фигура повёрнута на 90°: ручка размера nesw-resize (${await cursor()})`);

// 4. Перетаскивание фигуры: курсор на странице move, после отпускания снят.
const c2 = await page.evaluate(() => { const g = window.__ens.grid; const r = g.imageRect(g.selObj); const c = g.canvas.getBoundingClientRect(); return { x: c.left + r.x + r.w / 2, y: c.top + r.y + r.h / 2 }; });
await page.mouse.move(c2.x, c2.y);
await page.mouse.down();
await page.mouse.move(c2.x + 40, c2.y + 30);
ok((await page.evaluate(() => document.body.style.cursor)) === 'move', 'во время перетаскивания: курсор перемещения на странице');
await page.mouse.up();
ok((await page.evaluate(() => document.body.style.cursor)) === '', 'после отпускания курсор страницы снят');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
