// SPDX-License-Identifier: AGPL-3.0-or-later
// Своё меню полей ввода (shared/input-menu.ts): правый щелчок по input/textarea показывает «Вырезать, Копировать,
// Вставить, Выделить всё» вместо меню браузера; пункты работают; чекбокс меню не вызывает.
// Запуск: в app/text — npx vite --port 5174 (или в app/slides / app/table); затем ENS_URL=http://localhost:5174/ node ../shared/tests/input-menu.mjs
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('playwright');
const URL = process.env.ENS_URL ?? 'http://localhost:5174/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (c, w) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${w}`); if (!c) fails++; };
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(URL);
await page.waitForTimeout(1500);
await page.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend',
    '<div style="position:fixed;left:20px;top:300px;z-index:1500;background:#fff"><input id="t-in" value="" style="width:240px"><br><textarea id="t-ta"></textarea><br><input id="t-cb" type="checkbox"></div>');
  window.__prevented = [];
  // Слушатель window срабатывает после всех слушателей document: признак записан уже к концу щелчка, без таймера
  // (с setTimeout проверка могла читать пустой список раньше, чем тот сработает).
  window.addEventListener('contextmenu', (e) => window.__prevented.push(e.defaultPrevented));
});
const menuVisible = () => page.evaluate(() => { const m = document.querySelector('.ctx-input'); return !!m && !m.hidden; });
const item = (t) => page.locator('.ctx-input button', { hasText: t });
const val = (id) => page.evaluate((i) => document.getElementById(i).value, id);

await page.locator('#t-in').fill('Привет мир');
await page.locator('#t-in').click({ button: 'right' });
ok(await menuVisible(), 'меню показано у поля input');
ok(await page.evaluate(() => window.__prevented.at(-1)), 'меню браузера подавлено');
ok((await page.locator('.ctx-input button').allInnerTexts()).map((s) => s.split('\n')[0]).join(',') === 'Вырезать,Копировать,Вставить,Выделить всё', 'четыре пункта');
ok(await item('Копировать').isDisabled() && await item('Вырезать').isDisabled(), 'без выделения «Копировать» и «Вырезать» недоступны');
await item('Выделить всё').click();
ok(!(await menuVisible()), 'меню закрылось после пункта');
ok(await page.evaluate(() => { const e = document.getElementById('t-in'); return e.selectionStart === 0 && e.selectionEnd === e.value.length && document.activeElement === e; }), 'выделить всё: выделено, фокус в поле');
await page.locator('#t-in').click({ button: 'right' });
await item('Копировать').click();
ok((await page.evaluate(() => navigator.clipboard.readText())) === 'Привет мир', 'копировать: текст в буфере');
await page.locator('#t-in').click({ button: 'right' });
await item('Вырезать').click();
ok((await val('t-in')) === '', 'вырезать: поле пусто');
await page.locator('#t-in').click({ button: 'right' });
await item('Вставить').click();
await page.waitForTimeout(200);
ok((await val('t-in')) === 'Привет мир', 'вставить: текст вернулся');
await page.locator('#t-ta').click({ button: 'right' });
ok(await menuVisible(), 'меню показано у textarea');
await item('Вставить').click();
await page.waitForTimeout(200);
ok((await val('t-ta')) === 'Привет мир', 'вставить в textarea');
await page.keyboard.press('Escape');
await page.locator('#t-in').click({ button: 'right' });
await page.keyboard.press('Escape');
ok(!(await menuVisible()), 'Esc закрывает меню');
await page.locator('#t-in').click({ button: 'right' });
await page.mouse.click(700, 100);
ok(!(await menuVisible()), 'щелчок вне меню закрывает его');
await page.locator('#t-cb').click({ button: 'right' });
ok(!(await menuVisible()), 'у чекбокса своё меню не показывается');
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
