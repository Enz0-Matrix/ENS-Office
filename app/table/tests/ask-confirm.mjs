// SPDX-License-Identifier: AGPL-3.0-or-later
// Вопросы ждут ответа и там, где confirm() подменён асинхронным (как в оболочке Tauri): отказ ничего не удаляет.
// Запуск: npx vite --port 5173; node tests/ask-confirm.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
await page.evaluate(() => {
  const m = window.__ens.model();
  window.__ens.run('sheet.new');
  m.setUserInput(0, 1, 1, 'раз');
  m.setUserInput(0, 1, 2, 'два');
  window.__answer = false;
  window.__asked = [];
  window.confirm = async (text) => { window.__asked.push(text); return window.__answer; };
});
const state = () => page.evaluate(() => { const m = window.__ens.model(); return { sheets: m.getWorksheetsProperties().length, b1: m.getCellContent(0, 1, 2), asked: window.__asked.length }; });
const removeSheet = async () => {
  await page.locator('.sheet-tab').nth(1).click({ button: 'right' });
  await page.getByText('Удалить', { exact: true }).click();
  await page.waitForTimeout(300);
};
await page.locator('.sheet-tab').nth(0).click();
await removeSheet();
let s = await state();
ok(s.sheets === 2 && s.asked === 1, `отказ: лист не удалён (${s.sheets}, спрошено ${s.asked})`);
// Объединение с потерей значения: отказ не трогает ячейки, согласие объединяет.
await page.locator('.sheet-tab').nth(0).click();
await page.evaluate(() => { window.__ens.grid.selectRange(1, 1, 1, 2); window.__ens.run('format.merge'); });
await page.waitForTimeout(300);
s = await state();
ok(s.b1 === 'два' && s.asked === 2, `отказ: значение цело (${s.b1})`);
await page.evaluate(() => { window.__answer = true; window.__ens.grid.selectRange(1, 1, 1, 2); window.__ens.run('format.merge'); });
await page.waitForTimeout(300);
s = await state();
ok(s.b1 === '' && s.asked === 3, `согласие: объединено (${s.b1})`);
await removeSheet();
s = await state();
ok(s.sheets === 1, `согласие: лист удалён (${s.sheets})`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
