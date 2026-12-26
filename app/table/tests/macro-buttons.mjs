// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.4: кнопки на листе: назначение макроса фигуре и запуск щелчком.
// Запуск: npm run engine, npx vite --port 5173; node tests/macro-buttons.mjs (ENS_SHOT=папка — снимок)
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const samples = fileURLToPath(new globalThis.URL('./macros/samples.xlsm', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const f = join(tmp, 'samples.xlsm');
copyFileSync(samples, f);
await page.setInputFiles('#file-input', f);
await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1000);
await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, '4');
  m.setShapes(0, [{ kind: 1, text: 'Посчитать', fill: '#DDEBF7', line_color: '#2F5597', line_width: 1, text_color: '', font_size: 12, bold: false, align: 1, flip: false, rotation: 0, row: 3, column: 2, dx: 0, dy: 0, width: 150, height: 60 }]);
  window.__ens.grid.invalidateLayout();
  window.__ens.grid.render();
});
await page.click('#macro-bar-keep-off');
await page.waitForTimeout(500);
const box = await page.locator('#grid canvas').first().boundingBox();
const at = { x: box.x + 170, y: box.y + 96 };
const macroOf = () => page.evaluate(() => window.__ens.model().getShapes(0)[0].macro);
const b1 = () => page.evaluate(() => window.__ens.model().getFormattedCellValue(0, 1, 2));
await page.mouse.click(at.x, at.y, { button: 'right' });
await page.locator('#context-menu >> text=Назначить макрос').click();
await page.selectOption('#macro-assign-pick', { label: 'ErrorHandling.Safe' });
await page.click('#macro-assign-ok');
ok(await macroOf() === '[0]!Safe', `макрос назначен: ${await macroOf()}`);
await page.keyboard.press('Escape');
// Щелчок разбирает фигуры, прочитанные при последней перерисовке: ждём кадр после назначения.
await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
await page.mouse.click(box.x + 600, box.y + 400);
await page.mouse.click(at.x, at.y);
await page.waitForTimeout(500);
ok(await b1() === '' && /Макрос не запущен/.test(await page.textContent('#toast')), 'без согласия щелчок не запускает');
// Согласие: повторное открытие книги и «Включить содержимое».
await page.evaluate(async () => (await import('/src/macro-security.ts')).saveSecurity({ level: 'enableAll', trustedLocations: [] }));
await page.mouse.click(at.x, at.y);
await page.waitForTimeout(800);
ok(await b1() === '0,25', `щелчок по фигуре запускает макрос: ${await b1()}`);
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-button.png') });
await page.keyboard.down('Control');
await page.mouse.click(at.x, at.y);
await page.keyboard.up('Control');
await page.keyboard.press('Delete');
await page.waitForTimeout(300);
ok(await page.evaluate(() => window.__ens.model().getShapes(0).length) === 0, 'Ctrl+щелчок выделяет фигуру (Delete удаляет её)');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
