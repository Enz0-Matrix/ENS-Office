// SPDX-License-Identifier: AGPL-3.0-or-later
// Предупреждение о шрифтах книги, которых нет ни в системе, ни в программе (общий font-picker.ts).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/missing-fonts.mjs
// (нужен playwright: npm i --no-save playwright).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch();
const p = await browser.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
await p.goto(URL);
await p.waitForFunction(() => window.__ens?.model);

let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// Книга: A1 — несуществующий шрифт, A2 — вложенный Open Sans, A3 — Calibri (есть аналог Carlito).
const bytes = await p.evaluate(() => {
  const m = window.__ens.model();
  const area = (row) => ({ sheet: 0, row, column: 1, width: 1, height: 1 });
  [['ENS Шрифт Которого Нет', 1], ['Open Sans', 2], ['Calibri', 3]].forEach(([font, row]) => {
    m.setUserInput(0, row, 1, font);
    m.updateRangeStyle(area(row), 'font.name', font);
  });
  return [...m.toXlsx()];
});
ok(bytes.length > 0, 'книга сохранена в xlsx');
await p.setInputFiles('#file-input', { name: 'шрифты.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
await p.waitForFunction(() => document.querySelector('#toast:not([hidden])')?.textContent.includes('Возможно нарушение отображения'), null, { timeout: 8000 }).catch(() => {});
const toast = await p.textContent('#toast');
ok(toast.includes('«ENS Шрифт Которого Нет»') && toast.includes('показан шрифтом'), `предупреждение: ${toast}`);
ok(!toast.includes('Open Sans') && !toast.includes('Calibri'), 'вложенный шрифт и шрифт с аналогом не названы');
const fonts = await p.evaluate(() => window.__ens.model().usedFontNames());
ok(fonts.includes('ENS Шрифт Которого Нет') && fonts.includes('Open Sans'), `имена шрифтов в книге сохранены: ${fonts}`);

ok(!errors.length, `ошибок страницы нет ${errors.join('; ')}`);
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'ВСЁ ПРОШЛО');
await browser.close();
process.exit(fails ? 1 : 0);
