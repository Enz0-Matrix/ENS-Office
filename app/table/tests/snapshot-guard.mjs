// SPDX-License-Identifier: AGPL-3.0-or-later
// Защита памяти при сохранении больших книг (snapshot-guard.ts, ADR-026): порог числа ячеек для запасной копии xlsx, настройка, окно «Параметры».
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/snapshot-guard.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(async () => {
  const G = await import('/src/snapshot-guard.ts');
  const m = window.__ens.model();
  m.pauseEvaluation(); for (let row = 1; row <= 200; row++) for (let c = 1; c <= 5; c++) m.setUserInput(0, row, c, String(row * c)); m.resumeEvaluation();
  const cells = G.bookCells(m);
  localStorage.removeItem('ens-table.snapshotXlsxMaxCells');
  const dflt = G.snapshotXlsxMaxCells();
  const smallSkip = G.skipXlsxSnapshot(m);
  G.setSnapshotXlsxMaxCells(500);
  const bigSkip = G.skipXlsxSnapshot(m);
  G.setSnapshotXlsxMaxCells(0);
  const reset = G.snapshotXlsxMaxCells();
  return { cells, dflt, smallSkip, bigSkip, reset, huge: G.HUGE_SAVE_CELLS };
});
ok(r.cells === 1000, `число ячеек книги: ${r.cells}`);
ok(r.dflt === 3_000_000 && !r.smallSkip, 'по умолчанию порог 3 млн ячеек: обычная книга запасную копию получает');
ok(r.bigSkip, 'книга крупнее порога: запасная копия в xlsx пропускается');
ok(r.reset === 3_000_000, 'порог 0 возвращает значение по умолчанию');
ok(r.huge === 12_000_000, 'предупреждение перед ручным сохранением — от 12 млн ячеек');

// Окно «Параметры»: поле порога в млн ячеек.
await page.evaluate(() => localStorage.removeItem('ens-table.snapshotXlsxMaxCells'));
await page.getByText('Файл', { exact: true }).first().click();
await page.getByText('Параметры', { exact: true }).first().click().catch(() => {});
const field = page.locator('[data-set="snapshotXlsxMillions"]');
await field.waitFor({ timeout: 10000 }).catch(() => {});
ok(await field.count() === 1 && await field.inputValue() === '3', `в «Параметрах» поле порога: ${await field.inputValue().catch(() => '—')} млн`);
await field.fill('1.5'); await field.dispatchEvent('change');
ok(await page.evaluate(() => localStorage.getItem('ens-table.snapshotXlsxMaxCells')) === '1500000', 'введённое значение (1,5 млн) запоминается');

// Строка состояния: заметка для большой книги (через узел страницы).
const note = await page.evaluate(() => { const el = document.getElementById('status-note'); return { exists: !!el, hidden: el?.hidden }; });
ok(note.exists && note.hidden === true, 'в строке состояния есть скрытая заметка про отключённую копию');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
