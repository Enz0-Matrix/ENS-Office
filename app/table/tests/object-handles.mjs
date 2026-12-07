// SPDX-License-Identifier: AGPL-3.0-or-later
// Восемь ручек размера у фигур, картинок и диаграмм: каждая ручка тянет свою сторону или угол, противоположная остаётся на месте, в том числе
// у повёрнутой фигуры; размер сохраняется в книге и после «сохранить и открыть». Запуск: в app/table — npm run engine, npx vite --port 5173;
// затем node tests/object-handles.mjs  (ENS_CHROMIUM=путь — другой Chromium, например 128)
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
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

const rect = () => page.evaluate(() => { const g = window.__ens.grid; const r = g.imageRect(g.selObj); const c = g.canvas.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.w, h: r.h, ox: c.left, oy: c.top }; });
const rotate = (deg) => page.evaluate((deg) => { const g = window.__ens.grid; const o = g.objAt(g.selObj); const m = window.__ens.model(); const l = [...m.getShapes(g.sheet)]; l[o.index] = { ...l[o.index], rotation: deg }; m.setShapes(g.sheet, l); g.render(); }, deg);
const handleXY = (r, h, rot) => {
  const lx = h.includes('w') ? -r.w / 2 : h.includes('e') ? r.w / 2 : 0, ly = h.includes('n') ? -r.h / 2 : h.includes('s') ? r.h / 2 : 0;
  const a = rot * Math.PI / 180, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: r.ox + cx + lx * Math.cos(a) - ly * Math.sin(a), y: r.oy + cy + lx * Math.sin(a) + ly * Math.cos(a) };
};
const drag = async (from, dx, dy) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx / 2, from.y + dy / 2); await page.mouse.move(from.x + dx, from.y + dy); await page.mouse.up(); await page.waitForTimeout(120); };

await page.evaluate(() => { window.__ens.grid.select(4, 3); window.__ens.insertShape(0); });
await page.waitForTimeout(200);
const start = await rect();
console.log('исходная фигура:', Math.round(start.w), 'x', Math.round(start.h));

// Без поворота: каждая ручка двигает свою сторону, противоположная на месте.
const expected = { n: [0, -30, 0, 30], s: [0, 0, 0, 30], w: [-40, 0, 40, 0], e: [0, 0, 40, 0], nw: [-40, -30, 40, 30], ne: [0, -30, 40, 30], sw: [-40, 0, 40, 30], se: [0, 0, 40, 30] };
const delta = { n: [0, -30], s: [0, 30], w: [-40, 0], e: [40, 0], nw: [-40, -30], ne: [40, -30], sw: [-40, 30], se: [40, 30] };
for (const h of Object.keys(expected)) {
  const before = await rect();
  await drag(handleXY(before, h, 0), ...delta[h]);
  const after = await rect();
  const [ex, ey, ew, eh] = expected[h];
  ok(near(after.x - before.x, ex) && near(after.y - before.y, ey) && near(after.w - before.w, ew) && near(after.h - before.h, eh),
    `ручка ${h}: x${(after.x - before.x).toFixed(0)} y${(after.y - before.y).toFixed(0)} ширина${(after.w - before.w).toFixed(0)} высота${(after.h - before.h).toFixed(0)}`);
}

// Повёрнутая на 90°: ручка e (она «смотрит» вниз) тянется вниз и увеличивает ширину; западная сторона (вверху) остаётся на месте.
await rotate(90);
const rb = await rect();
const westBefore = handleXY(rb, 'w', 90);
await drag(handleXY(rb, 'e', 90), 0, 30);
const ra = await rect();
const westAfter = handleXY(ra, 'w', 90);
ok(near(ra.w - rb.w, 30) && near(ra.h, rb.h), `повёрнута на 90°: ручка e тянет вниз, ширина +${(ra.w - rb.w).toFixed(0)}, высота та же`);
ok(near(westAfter.x, westBefore.x) && near(westAfter.y, westBefore.y), 'повёрнута на 90°: противоположная сторона не сдвинулась');

// Размер записан в книгу и переживает «сохранить и открыть».
const kept = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const m = window.__ens.model(), g = window.__ens.grid;
  const before = m.getShapes(g.sheet)[0];
  const m2 = E.openXlsx(m.toXlsx(), 'rt', 'ru');
  const after = m2.getShapes(0)[0];
  return { w: [before.width, after.width], h: [before.height, after.height], rot: [before.rotation, after.rotation] };
});
ok(near(kept.w[0], kept.w[1], 1) && near(kept.h[0], kept.h[1], 1) && kept.rot[0] === kept.rot[1], `после «сохранить и открыть»: ширина ${kept.w}, высота ${kept.h}, поворот ${kept.rot}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
