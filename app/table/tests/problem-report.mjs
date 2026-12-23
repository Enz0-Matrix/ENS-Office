// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-041, «Что-то не так»: запись, пометка, снимок, файл без текста пользователя. Для ENS-Text тот же тест с
// ENS_APP=text. Запуск: npx vite --port 5173; node tests/problem-report.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const URL_ = process.env.ENS_URL ?? 'http://localhost:5173/';
const text = process.env.ENS_APP === 'text';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => { for (const k of ['ens-table.settings', 'ens-text.settings']) localStorage.setItem(k, JSON.stringify({ startupSplash: false })); });
await page.goto(URL_);
await page.waitForSelector('.ens-report-button');
await page.waitForTimeout(1500);
for (const t of ['Понятно', 'Закрыть']) await page.click(`.overlay button:has-text("${t}")`, { timeout: 400 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

ok(await page.locator('.ens-report-bar').count() === 0, 'пока не включено, записи нет');
await page.click('.ens-report-button');
ok(await page.locator('.ens-report-bar').count() === 1, 'запись включена');
// Набранный текст и имена не должны попасть в файл.
if (text) await page.click('.ProseMirror'); else await page.evaluate(() => window.__ens.grid.selectRange(2, 2, 2, 2));
await page.keyboard.type('Секретный текст пользователя');
await page.keyboard.press('Enter');
await page.click('[data-command="format.bold"]');
await page.keyboard.press('Control+KeyI');
await page.evaluate(() => { console.error('Не открыт «Зарплата Иванова.xlsx» по пути /home/ivan/docs/zp.xlsx'); });
await page.click('.ens-report-bar button:has-text("Отметить проблему")');
await page.fill('.ens-report-panel textarea >> nth=0', 'значок на месте');
await page.fill('.ens-report-panel textarea >> nth=1', 'значок сполз');
await page.evaluate(() => {
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkHwAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const data = new DataTransfer();
  data.items.add(new File([png], 'снимок.png', { type: 'image/png' }));
  document.querySelector('.ens-report-panel textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
});
await page.waitForSelector('.ens-report-panel img');
await page.click('.ens-report-panel button:has-text("Добавить пометку")');
await page.click('.ens-report-bar button:has-text("Готово")');
const shown = await page.inputValue('.ens-report-preview textarea');
ok(shown.includes('значок сполз') && !shown.includes('data:image'), 'предпросмотр показывает отчёт');
if (process.env.ENS_SHOT) await page.screenshot({ path: `${process.env.ENS_SHOT}/report-preview-${text ? 'text' : 'table'}.png` });
const download = page.waitForEvent('download');
await page.click('.ens-report-preview button:has-text("Сохранить файл")');
const file = readFileSync(await (await download).path(), 'utf8');
const r = JSON.parse(file);
ok(r.format === 'ens-office-problem/1' && r.app.version && /Chrome/.test(r.environment.userAgent) && r.environment.window === '1300x800', 'сведения об окне');
const bold = r.steps.find((s) => s.kind === 'command' && s.id === 'format.bold');
ok(bold && typeof bold.ms === 'number' && r.steps.some((s) => s.kind === 'click' && s.el.includes('format.bold')) && r.steps.some((s) => s.kind === 'key' && s.key === 'Ctrl+KeyI'), 'команды, нажатия и сочетания');
ok(!/Секретный|Зарплата|Иванов|\/home\/ivan|zp\.xlsx/.test(file) && !r.steps.some((s) => s.kind === 'key' && /^Key|Shift\+Key/.test(s.key)), 'текста, имён и путей нет');
ok(r.steps.some((s) => s.kind === 'error'), 'ошибка записана');
ok(r.marks.length === 1 && r.marks[0].expected === 'значок на месте' && r.marks[0].screenshots.length === 1 && r.marks[0].layout.elements.length > 50, 'пометка со снимком и расположением');
console.log('замечания расположения:', r.marks[0].layout.problems.length, r.marks[0].layout.problems.slice(0, 12));
await page.click('.ens-report-preview button:has-text("Закрыть")');
ok(await page.locator('.ens-report-bar').count() === 0 && !(await page.evaluate(() => String(console.error).includes('scrub'))), 'после сохранения всё выключено');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
