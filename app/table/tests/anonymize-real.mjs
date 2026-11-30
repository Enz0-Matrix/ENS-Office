// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка обезличивания с настоящим движком правил (app/shared/src/anonymize) через окно ENS-Table (ADR-021, этап 3).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/anonymize-real.mjs
// Необязательно: ENS_DEMO=путь/к/demo-heavy.xlsx — замер скорости поиска на большой книге.
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.evaluate(async () => {
  const m = window.__ens.model();
  const A = await import('/src/anonymize-ui.ts');
  const E = await import('/src/anonymize-engine.ts');
  const set = (r, c, v) => m.setUserInput(0, r, c, v);
  set(1, 1, 'Клиент'); set(1, 2, 'Контакты'); set(1, 3, 'ИНН'); set(1, 5, 'Флаг');
  set(2, 1, 'Иванов Иван Иванович'); set(2, 2, "'+7 (912) 345-67-89"); set(2, 3, '7707083893'); set(2, 4, 'ivanov@example.com'); set(2, 5, '=ЕСЛИ(A2="Иванов Иван Иванович";1;0)');
  set(3, 1, 'Директор А. Б. Петров'); set(3, 3, '1234567890'); set(3, 4, 'Заказ №15 от 01.02.2026');
  m.setComment(0, 2, 1, 'Звонил Иванов Иван Иванович', 'Сидорова Анна Петровна'); m.evaluate();
  window.__saved = null;
  A.openAnonymize({ model: () => m, title: () => 'Реестр', engine: async () => new E.Anonymizer(), save: async (files) => { window.__files = files.map((f) => Array.from(f.bytes)); window.__saved = files.map((f) => f.name); return window.__saved; }, toast: (t) => { window.__toast = t; }, focus: () => {} });
});
const modal = page.locator('#recovery .modal');
await modal.getByRole('button', { name: 'Найти' }).click();
await page.waitForSelector('#recovery details');
const text = await modal.innerText();
ok(/Лицо/.test(text) && /Телефон/.test(text) && /Email/.test(text), 'найдены ФИО, телефон, email');
ok(/ИНН/.test(text) && !/1234567890 →/.test(text), 'ИНН с верной контрольной суммой найден, случайные цифры (1234567890) нет');
ok(/Петров/.test(text), 'ФИО в форме «Директор А. Б. Петров» найдено');
ok(/в формуле/.test(text), 'строка внутри формулы показана с пометкой «в формуле»');
ok(!/Заказ №15/.test(text.replace(/лист «[^»]*»/g, '')) , 'номер заказа и дата не приняты за персональные данные');
const unchecked = await modal.locator('[data-key]:not(:checked)').count();
ok(unchecked >= 1, `находки в формулах не отмечены по умолчанию (${unchecked})`);
await modal.getByRole('button', { name: 'Создать копию…' }).click();
await page.waitForFunction(() => window.__saved);
const out = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const o = E.openXlsx(new Uint8Array(window.__files[0]), 'x.xlsx', 'ru');
  const map = E.openXlsx(new Uint8Array(window.__files[1]), 'x.ensmap.xlsx', 'ru');
  const names = map.getWorksheetsProperties().map((p) => p.name);
  const rows = []; for (let r = 1; r <= 12; r++) { const t = map.getFormattedCellValue(0, r, 1); if (!t) break; rows.push([t, map.getFormattedCellValue(0, r, 2), map.getFormattedCellValue(0, r, 3), map.getFormattedCellValue(0, r, 4)]); }
  return { a2: o.getCellContent(0, 2, 1), b2: o.getFormattedCellValue(0, 2, 2), c2: o.getFormattedCellValue(0, 2, 3), d2: o.getCellContent(0, 2, 4), e2: o.getCellContent(0, 2, 5), e2v: o.getFormattedCellValue(0, 2, 5), a3: o.getCellContent(0, 3, 1), c3: o.getCellContent(0, 3, 3), d3: o.getCellContent(0, 3, 4), src: window.__ens.model().getCellContent(0, 2, 1),
    comment: o.getComments(0)[0], names, rows, creator: o.getCreator() };
});
console.log(JSON.stringify(out, null, 1));
ok(/Лицо/.test(out.a2) && !/Иванов/.test(out.a2), `ячейка заменена: ${out.a2}`);
ok(/Телефон/.test(out.b2) && /ИНН/.test(out.c2) && /Email/.test(out.d2), 'телефон, ИНН и email заменены');
ok(out.c3 === '1234567890' && /Заказ №15/.test(out.d3), 'случайные цифры и номер заказа остались как были');
// Литерал в формуле остался прежним, а ячейка A2 заменена: сравнение даёт 0, и об этом окно предупреждает пользователя.
ok(/Иванов Иван Иванович/.test(out.e2) && out.e2v === '0', `находка в формуле не заменена (не была отмечена), формула считается: ${out.e2v}`);
ok(!/Иванов|Сидорова/.test(JSON.stringify(out.comment)), `примечание и автор заменены: ${JSON.stringify(out.comment)}`);
ok(out.src === 'Иванов Иван Иванович', 'исходная книга не изменилась');
ok(out.names[0] === 'Соответствия' && out.names[1] === 'Сведения' && out.rows.length > 4, `файл соответствия (toEnsmap) открывается как книга: ${out.names}, строк ${out.rows.length}`);
ok(out.rows.some((r) => /Иванов Иван Иванович/.test(r[1]) && /Лицо/.test(r[2]) && r[3] === 'Реестр.xlsx'), 'в файле соответствия оригинал, псевдоним и документ');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);

if (process.env.ENS_DEMO) {
  await page.setInputFiles('#file-input', process.env.ENS_DEMO);
  await page.waitForSelector('canvas'); await page.waitForTimeout(4000);
  const t = await page.evaluate(async () => {
    const A = await import('/src/anonymize-book.ts'); const E = await import('/src/anonymize-engine.ts'); const m = window.__ens.model();
    let t0 = performance.now(); const items = A.collectItems(m, { mode: { by: 'values' } }); const collect = performance.now() - t0;
    const an = new E.Anonymizer(); const payload = items.map((i) => ({ id: i.id, kind: i.kind, text: i.text, hint: i.hint, inFormula: i.inFormula }));
    let longest = 0, last = performance.now(); t0 = last;
    const findings = await an.scanAsync(payload, undefined, { chunk: 2000, yieldNow: async () => { const n = performance.now(); longest = Math.max(longest, n - last); await new Promise((r) => setTimeout(r, 0)); last = performance.now(); } });
    const scan = performance.now() - t0;
    t0 = performance.now(); const sel = findings.filter((f) => !f.inFormula).map((f) => ({ ...f, alias: an.commit(f, 'demo.xlsx') })); const res = A.buildAnonymized(m, items, sel, new Set(sel.map((f) => f.key))); const build = performance.now() - t0;
    const cats = {}; for (const f of findings) cats[f.label] = (cats[f.label] ?? 0) + 1;
    return { items: items.length, findings: findings.length, cats, collect: Math.round(collect), scan: Math.round(scan), longestSlice: Math.round(longest), build: Math.round(build) };
  });
  console.log('demo-heavy:', JSON.stringify(t));
}
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
