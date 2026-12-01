// SPDX-License-Identifier: AGPL-3.0-or-later
// Применение фильтра (скрытие строк) на большой книге: «Сверка ТС-2» — 138 листов, ≈215 тыс. ячеек, ≈32 тыс. формул (1.7.0).
// Раньше setRowsHiddenRuns занимал 3–4 с: ссылка на лист с кириллическим именем читалась как набор байтов, не находила лист и
// перебирала с upper-case все 138 листов на каждое чтение ячейки с ошибкой; размер листа считался обходом всех ячеек.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/hide-rows-book.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const SRC = process.env.ENS_BOOK ?? fileURLToPath(new globalThis.URL('../../text/tests/fixtures/red-os7/Сверка ТС-2 (обезличено).xlsx', import.meta.url));
// Имя без кириллицы: Playwright не всегда отдаёт файл с таким именем в поле выбора.
const FILE = join(mkdtempSync(join(tmpdir(), 'ens-')), 'sverka.xlsx');
copyFileSync(SRC, FILE);
const LIMIT_MS = Number(process.env.ENS_LIMIT_MS ?? 2500);
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1745, height: 908 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.setInputFiles('#file-input', FILE);
await page.waitForFunction(() => window.__ens?.model().getWorksheetsProperties().length > 100, null, { timeout: 120000 });
await page.waitForTimeout(3000);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(() => {
  const m = window.__ens.model(), sheet = 2;
  const dim = m.getSheetDimension(sheet);
  const snap = () => { const out = []; for (let row = 1; row <= dim[2]; row++) for (let c = 1; c <= dim[3]; c++) out.push(m.getFormattedCellValue(sheet, row, c)); return out.join('\u0001'); };
  // В файле лежат сохранённые значения формул (часть из них устарела: #Н/Д у ПРОСМОТРX), а часть строк уже скрыта фильтром:
  // начинаем с полного пересчёта и полностью открытого листа.
  m.evaluate();
  m.setRowsHiddenRuns(sheet, [1, dim[2], 0]);
  const before = snap();
  const runs = [];
  for (let row = 20; row <= 1840; row += 3) runs.push(row, row, 1);
  const t = performance.now(); m.setRowsHiddenRuns(sheet, runs); const hideMs = performance.now() - t;
  const shown = runs.map((v, i) => (i % 3 === 2 ? 0 : v));
  const t2 = performance.now(); m.setRowsHiddenRuns(sheet, shown); const showMs = performance.now() - t2;
  const after = snap();
  return { hideMs: Math.round(hideMs), showMs: Math.round(showMs), same: before === after, n: runs.length / 3 };
});
ok(r.hideMs < LIMIT_MS, `скрытие ${r.n} строк: ${r.hideMs} мс (предел ${LIMIT_MS}; без исправления ≈4300)`);
ok(r.showMs < LIMIT_MS, `показ тех же строк: ${r.showMs} мс`);
ok(r.same, 'после скрытия и показа значения листа те же (формулы пересчитаны верно)');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
