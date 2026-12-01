// SPDX-License-Identifier: AGPL-3.0-or-later
// Лёгкая отрисовка сетки (1.7.0): меньше операций холста при той же картинке.
// 1) текст без clip, если помещается: картинка та же, что с clip на каждую ячейку (grid.lightText = false);
// 2) границы без save/restore: после кадра прозрачность, штрих и толщина линии возвращены;
// 3) число save/clip/setLineDash на кадр мало (на demo-heavy было ≈11 тыс. save, ≈2 тыс. clip, ≈9 тыс. setLineDash).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/light-draw.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const FILE = process.env.ENS_DEMO ?? fileURLToPath(new globalThis.URL('../../text/tests/fixtures/windows/demo-heavy.xlsx', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5 })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.setInputFiles('#file-input', FILE);
await page.waitForSelector('canvas', { timeout: 120000 });
await page.waitForTimeout(5000);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(() => {
  const g = window.__ens.grid, cv = document.querySelector('canvas'), ctx = cv.getContext('2d');
  const P = CanvasRenderingContext2D.prototype, cnt = {};
  const orig = {};
  for (const n of ['save', 'clip', 'setLineDash']) { orig[n] = P[n]; P[n] = function (...a) { cnt[n] = (cnt[n] || 0) + 1; return orig[n].apply(this, a); }; }
  const frame = (light) => { g.lightText = light; for (const k of Object.keys(cnt)) cnt[k] = 0; g.draw(); return { url: cv.toDataURL('image/png'), cnt: { ...cnt } }; };
  for (let i = 0; i < 4; i++) frame(false); // первые кадры после загрузки ещё меняются (шрифты, кэши): сравниваем установившийся кадр
  const heavy = frame(false), light = frame(true);
  for (const n of Object.keys(orig)) P[n] = orig[n];
  return { same: heavy.url === light.url, heavy: heavy.cnt, light: light.cnt, state: { alpha: ctx.globalAlpha, dash: ctx.getLineDash().length, lw: ctx.lineWidth } };
});
ok(r.same, 'картинка с лёгким текстом совпадает с картинкой с clip на каждую ячейку');
ok(r.light.clip < r.heavy.clip / 2, `clip на кадр: ${r.heavy.clip} → ${r.light.clip}`);
ok(r.light.save < 1500, `save на кадр: ${r.heavy.save} → ${r.light.save} (границы без save/restore)`);
ok((r.light.setLineDash ?? 0) < 50, `setLineDash на кадр: ${r.light.setLineDash ?? 0}`);
ok(r.state.alpha === 1 && r.state.dash === 0 && r.state.lw >= 1, `состояние холста после кадра в порядке: прозрачность ${r.state.alpha}, штрих ${r.state.dash}, линия ${r.state.lw}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
