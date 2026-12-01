// SPDX-License-Identifier: AGPL-3.0-or-later
// Обезличивание книги с ВПР и ПРОСМОТРX: после записи и повторного открытия значения формул те же, а не устаревшие (#Н/Д).
// buildAnonymized пересчитывает копию перед записью (evaluate), поэтому в файле лежат свежие значения.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/anonymize-lookup.mjs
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
  const A = await import('/src/anonymize-book.ts');
  const E = await import('/src/engine.ts');
  const m = window.__ens.model();
  const set = (s, r, c, v) => m.setUserInput(s, r, c, v);
  m.renameSheet(0, 'Список');
  m.newSheet(); m.renameSheet(1, 'Справочник');
  const people = ['Петров Пётр Петрович', 'Сидорова Анна Ивановна', 'Козлов Кирилл Андреевич'];
  const phones = ['8 912 345-67-89', '8 913 555-11-22', '8 914 000-33-44'];
  people.forEach((p, i) => { set(1, i + 1, 1, p); set(1, i + 1, 2, phones[i]); });
  people.forEach((p, i) => {
    set(0, i + 1, 1, p);
    set(0, i + 1, 2, `=ВПР(A${i + 1};Справочник!A1:B3;2;0)`);
    set(0, i + 1, 3, `=ПРОСМОТРX(A${i + 1};Справочник!A1:A3;Справочник!B1:B3)`);
  });
  m.evaluate();
  const orig = [1, 2, 3].map((r) => [m.getFormattedCellValue(0, r, 2), m.getFormattedCellValue(0, r, 3)]);
  const items = A.collectItems(m, { mode: { by: 'values' } });
  // Пробный набор правил: ФИО и телефон заменяются одним псевдонимом везде, где встретились (как у настоящего движка).
  const alias = new Map();
  const nameOf = (t, kind) => { const k = kind + t; if (!alias.has(k)) alias.set(k, `${kind}${alias.size + 1}`); return alias.get(k); };
  const rules = [['Лицо ', /(?:Петров Пётр Петрович|Сидорова Анна Ивановна|Козлов Кирилл Андреевич)/g], ['Тел ', /8 \d{3} \d{3}-\d{2}-\d{2}/g]];
  const findings = items.filter((it) => !it.text.startsWith('=')).flatMap((it) => rules.flatMap(([kind, re]) => [...it.text.matchAll(re)].map((x) => ({
    key: `${it.id}#${x.index}`, itemId: it.id, category: 'x', label: kind, start: x.index, end: x.index + x[0].length, original: x[0], alias: nameOf(x[0], kind), inFormula: false,
  }))));
  const res = A.buildAnonymized(m, items, findings, new Set(findings.map((f) => f.key)));
  const back = E.openXlsx(res.xlsx, 'x.xlsx', 'ru');
  const out = [1, 2, 3].map((r) => [back.getFormattedCellValue(0, r, 2), back.getFormattedCellValue(0, r, 3), back.getFormattedCellValue(0, r, 1)]);
  const book = m.toBytes().length; // исходная книга не изменилась
  return { orig, out, replaced: res.stats.replaced, same: JSON.stringify(orig) === JSON.stringify([1, 2, 3].map((r) => [m.getFormattedCellValue(0, r, 2), m.getFormattedCellValue(0, r, 3)])), book };
});
ok(r.replaced >= 6, `заменено находок: ${r.replaced}`);
ok(r.same, 'исходная книга не изменилась');
ok(r.out.every((row) => /^Тел \d+$/.test(row[0]) && row[0] === row[1]), `ВПР и ПРОСМОТРX после обезличивания и повторного открытия находят строки (${r.out.map((x) => x[0]).join(', ')}), а не #Н/Д`);
ok(r.out.every((row) => /^Лицо \d+$/.test(row[2])), `имена заменены: ${r.out.map((x) => x[2]).join(', ')}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
