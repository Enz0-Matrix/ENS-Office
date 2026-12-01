// SPDX-License-Identifier: AGPL-3.0-or-later
// Отчёт о скорости (perfreport.ts): запись, остановка, файл .json без содержимого ячеек.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/perf-report.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const COMMANDS = '/@fs' + fileURLToPath(new globalThis.URL('../../shared/src/commands.ts', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// Книга с секретными значениями: их в отчёте быть не должно.
await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, 'СЕКРЕТ-Иванов-123'); m.setUserInput(0, 2, 1, '=СЕГОДНЯ()'); m.setUserInput(0, 3, 1, '=A2+1');
  for (let r = 4; r < 300; r++) m.setUserInput(0, r, 2, String(r * 7));
  m.evaluate();
});
const protoBefore = await page.evaluate(() => Object.getPrototypeOf(window.__ens.model()).setUserInput.toString().length);
await page.evaluate(async (c) => { const C = await import(/* @vite-ignore */ c); C.run('view.perfReport'); }, COMMANDS);
await page.waitForSelector('text=Запись скорости');
ok(true, 'баннер записи показан');
// Действия во время записи.
await page.mouse.click(300, 320); await page.keyboard.press('ArrowDown'); await page.keyboard.type('5'); await page.keyboard.press('Enter');
await page.mouse.move(600, 400); await page.mouse.wheel(0, 800);
await page.waitForTimeout(500);
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Остановить и сохранить' }).click()]);
const path = await download.path();
const text = readFileSync(path, 'utf8');
const r = JSON.parse(text);
ok(r.format === 'ens-table-perf/1' && /^\d+\.\d+\.\d+/.test(r.app.version), `формат и версия: ${r.format} ${r.app.version}`);
ok(!text.includes('СЕКРЕТ') && !text.includes('Иванов'), 'содержимого ячеек в отчёте нет');
ok(!text.includes('Лист1') && !text.includes('Книга1'), 'имён листов и книги в отчёте нет');
ok(r.book?.sheets?.[0]?.formulas === 2 && r.book.sheets[0].volatile_formulas === 1, `параметры книги: формул ${r.book?.sheets?.[0]?.formulas}, летучих ${r.book?.sheets?.[0]?.volatile_formulas}`);
ok(r.book.sheets[0].cells >= 300, `ячеек ${r.book.sheets[0].cells}`);
ok(Object.keys(r.engineCalls).length > 3, `вызовы движка: ${Object.keys(r.engineCalls).slice(0, 4).join(', ')}…`);
ok(r.grid.draw?.calls > 0, `отрисовок сетки: ${r.grid.draw?.calls}`);
ok(r.drawCells && r.drawCells.frames > 0 && r.drawCells.maxPerFrame > 0, `ячеек за кадр в отчёте: ${JSON.stringify(r.drawCells)}`);
ok(r.frames.count > 0 && typeof r.environment.userAgent === 'string', 'кадры и окружение записаны');
ok(r.environment.shell === 'browser', `оболочка: ${r.environment.shell}`);
const protoAfter = await page.evaluate(() => Object.getPrototypeOf(window.__ens.model()).setUserInput.toString().length);
ok(protoBefore === protoAfter, 'после записи методы движка восстановлены');
ok(await page.evaluate(() => !Object.prototype.hasOwnProperty.call(window.__ens.grid, 'draw')), 'после записи отрисовка восстановлена');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
