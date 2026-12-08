// SPDX-License-Identifier: AGPL-3.0-or-later
// Лента «Главная»: группа «Выравнивание» в два ряда (по кнопкам: сверху, снизу и т. д.), «Границы» стоят в группе «Шрифт».
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/ribbon-align.mjs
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
const info = await page.evaluate(() => {
  const groups = [...document.querySelectorAll('#ribbon .group')];
  const g = (name) => groups.find((x) => x.querySelector('.group-name')?.textContent === name);
  const al = g('Выравнивание'), font = g('Шрифт');
  const cmds = (el) => [...el.querySelectorAll('[data-command]')].map((b) => b.dataset.command);
  const rows = new Set([...al.querySelectorAll('.items > *')].map((b) => Math.round(b.getBoundingClientRect().top))).size;
  return { al: cmds(al), font: cmds(font), rows, two: al.querySelector('.items').classList.contains('rows-2') };
});
ok(info.two && info.rows === 2, `«Выравнивание» в два ряда (рядов: ${info.rows})`);
ok(info.al.length === 10 && !info.al.some((c) => c.startsWith('format.borders')), `в группе 10 кнопок без границ (${info.al.length})`);
ok(info.font.some((c) => c.startsWith('format.borders')), '«Границы» в группе «Шрифт»');
ok(['align.top', 'align.middle', 'align.bottom', 'align.left', 'align.center', 'align.right', 'align.justify', 'format.wrap', 'format.merge', 'format.rotate'].every((c) => info.al.includes(c)), 'все кнопки выравнивания на месте');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
