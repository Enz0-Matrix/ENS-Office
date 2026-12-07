// SPDX-License-Identifier: AGPL-3.0-or-later
// Отражение фигур и картинок («Отразить слева направо / сверху вниз»): флаги в модели, линия и стрелка (диагональ), диаграмма не отражается,
// отмена, запись в xlsx (flipH / flipV) и повторное открытие. Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/object-flip.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.run);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const shapes = () => page.evaluate(() => window.__ens.model().getShapes(window.__ens.grid.sheet));
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(100); };

// 1. Параллелограмм (несимметричная фигура): отразить по горизонтали, потом по вертикали, потом снова по горизонтали.
await page.evaluate(() => { window.__ens.grid.select(3, 3); window.__ens.insertShape(9); });
await page.waitForTimeout(200);
await run('object.flipH');
let s = (await shapes())[0];
ok(s.flip_h === true && !s.flip_v, 'слева направо: flip_h включён, flip_v нет');
await run('object.flipV');
s = (await shapes())[0];
ok(s.flip_h === true && s.flip_v === true, 'сверху вниз: оба флага');
await run('object.flipH');
s = (await shapes())[0];
ok(s.flip_h === false && s.flip_v === true, 'повторное отражение возвращает ось');
await page.evaluate(() => window.__ens.model().undo());
s = (await shapes())[0];
ok(s.flip_h === true && s.flip_v === true, 'отмена возвращает прежнее отражение');

// 2. Линия: отражение по любой оси меняет диагональ.
await page.evaluate(() => { window.__ens.grid.select(8, 3); window.__ens.insertShape(3); });
await page.waitForTimeout(200);
await run('object.flipH');
const line = (await shapes())[1];
ok(line.flip === true, 'линия: диагональ сменилась');

// 3. Картинка: добавить, отразить, записать, открыть.
await page.evaluate(() => {
  const m = window.__ens.model(), g = window.__ens.grid;
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  m.addImage(g.sheet, 12, 2, 60, 40, 'png', 'точка', png);
  window.__ens.grid.invalidateLayout();
});
await page.waitForTimeout(300);
await page.evaluate(() => { const g = window.__ens.grid; g.selObj = 0; g.render(); });
await run('object.flipV');
const img = await page.evaluate(() => window.__ens.model().getImages(window.__ens.grid.sheet)[0]);
ok(img.flip_v === true && !img.flip_h, 'картинка: flip_v включён');

const back = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const m = window.__ens.model();
  const m2 = E.openXlsx(m.toXlsx(), 'rt', 'ru');
  return { shapes: m2.getShapes(0).map((x) => [x.kind, !!x.flip, !!x.flip_h, !!x.flip_v]), img: m2.getImages(0).map((x) => [!!x.flip_h, !!x.flip_v]), now: m.getShapes(0).map((x) => [x.kind, !!x.flip, !!x.flip_h, !!x.flip_v]) };
});
ok(JSON.stringify(back.shapes) === JSON.stringify(back.now), `фигуры после «сохранить и открыть»: ${JSON.stringify(back.shapes)}`);
ok(JSON.stringify(back.img) === '[[false,true]]', `картинка после «сохранить и открыть»: ${JSON.stringify(back.img)}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
