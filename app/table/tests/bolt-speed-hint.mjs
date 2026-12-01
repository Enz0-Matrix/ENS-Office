// SPDX-License-Identifier: AGPL-3.0-or-later
// Помощник «У. Болт»: после долгого открытия (≥ 15 с) подсказывает про отчёт о скорости; быстрое открытие молчит.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/bolt-speed-hint.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ helper: true })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const bubble = () => page.evaluate(() => { const b = document.querySelector('.bolt-bubble'); return b && !b.hidden ? b.textContent : null; });
await page.evaluate(async () => { (await import('/src/bolt-table.ts')).boltSlowOpen(3000); });
await page.waitForTimeout(300);
ok(!/Открывалось/.test((await bubble()) ?? ''), 'открытие за 3 с: про долгое открытие не говорит');
await page.evaluate(async () => { (await import('/src/bolt-table.ts')).boltSlowOpen(113000); });
await page.waitForTimeout(300);
const t = await bubble();
ok(!!t && /113 с/.test(t) && /скорость/.test(t), `открытие за 113 с: подсказка про отчёт (${t})`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
