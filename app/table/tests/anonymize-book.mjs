// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка обезличивания книги (ADR-021, этап 3): сбор, замена в копии, файл соответствия.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/anonymize-book.mjs
// (нужен playwright: npm i --no-save playwright). Движок правил здесь — простой пробный (регулярные выражения):
// проверяется обход и запись в книгу, а не качество поиска.
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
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
  m.renameSheet(0, 'Иванов Иван');
  set(0, 1, 1, 'ФИО'); set(0, 1, 2, 'Телефон'); set(0, 1, 3, 'ИНН'); set(0, 1, 4, 'Флаг');
  set(0, 2, 1, 'Петров Пётр Петрович'); set(0, 2, 2, '+7 912 345-67-89'); set(0, 2, 3, '7707083893'); set(0, 2, 4, '=ЕСЛИ(A2="Петров Пётр Петрович";1;0)');
  set(0, 3, 1, 'Сидорова Анна'); set(0, 3, 2, 'a.sidorova@example.com'); set(0, 3, 3, '500100732259'); set(0, 3, 4, '=A3&" — ок"');
  set(0, 4, 1, 'Итог'); set(0, 4, 4, '=СУММ(D2:D3)'); set(0, 4, 5, "='Иванов Иван'!D2+1");
  m.setComment(0, 2, 1, 'Звонил Петров Пётр', 'Козлов Кирилл');
  m.setCreator('Козлов Кирилл'); m.setLastModifiedBy('Козлов Кирилл'); m.setChangeLog('[{"u":"Козлов Кирилл","t":1,"app":"x","ch":{"sheets":[],"notes":[]},"h":{}}]');
  m.newSheet(); m.renameSheet(1, 'Скрытый'); set(1, 1, 1, 'Мария Иванова'); m.hideSheet(1);
  m.evaluate();
  const before = m.toBytes().length;
  const beforeA2 = m.getCellContent(0, 2, 1);

  const items = A.collectItems(m, { mode: { by: 'values' } });
  // Пробный движок правил: ФИО из словаря, телефон, e-mail, число из 10–12 цифр.
  const rules = [['ФИО', /(?:Петров Пётр Петрович|Сидорова Анна|Козлов Кирилл|Мария Иванова|Иванов Иван|Петров Пётр)/g], ['Телефон', /\+7 \d{3} \d{3}-\d{2}-\d{2}/g], ['Email', /[\w.]+@[\w.]+/g], ['ИНН', /^\d{10,12}$/g]];
  const alias = new Map(); const count = {};
  const scan = (list) => list.flatMap((it) => rules.flatMap(([type, re]) => [...it.text.matchAll(re)].map((x) => {
    const k = type + '|' + x[0];
    if (!alias.has(k)) { count[type] = (count[type] ?? 0) + 1; alias.set(k, `${type === 'ФИО' ? 'Лицо' : type} ${count[type]}`); }
    return { key: `${it.id}#${x.index}`, itemId: it.id, start: x.index, end: x.index + x[0].length, category: type, label: type === 'ФИО' ? 'Лицо' : type, original: x[0], alias: alias.get(k), inFormula: it.inFormula };
  })));
  const findings = scan(items);
  const selected = new Set(findings.map((f) => f.key));
  const t0 = performance.now();
  const res = A.buildAnonymized(m, items, findings, selected, 'Тест.xlsx');
  const dt = performance.now() - t0;

  const out = E.openXlsx(res.xlsx, 'Тест (обезличено).xlsx', 'ru');
  const props = out.getWorksheetsProperties().map((p) => p.name);
  const cells = (s) => [[2, 1], [2, 2], [2, 3], [2, 4], [3, 1], [3, 2], [3, 3], [3, 4], [4, 4], [4, 5]].map(([r, c]) => [out.getCellContent(s, r, c), out.getFormattedCellValue(s, r, c)]);
  const mapBytes = A.mapBookXlsx(res.mapRows);
  const mb = E.openXlsx(mapBytes, 'Соответствия.ensmap.xlsx', 'ru');
  const mapNames = mb.getWorksheetsProperties().map((p) => p.name);
  const mapRowsCount = mb.getRowsWithData(0, 1).length;
  const mapA2 = mb.getCellContent(0, 2, 2);
  return {
    itemIds: items.map((i) => i.id), findings: findings.length, stats: res.stats, warnings: res.warnings, dt,
    props, cells: cells(0), hidden: out.getCellContent(1, 1, 1), hiddenState: out.getWorksheetsProperties()[1].state,
    comment: out.getComments(0), creator: out.getCreator(), by: out.getLastModifiedBy(), log: out.getChangeLog(),
    srcUnchanged: m.toBytes().length === before && m.getCellContent(0, 2, 1) === beforeA2 && m.getWorksheetsProperties()[0].name === 'Иванов Иван' && m.getCreator() === 'Козлов Кирилл',
    mapNames, mapRowsCount, mapA2, fileName: [A.anonymizedFileName('Отчёт.xlsx'), A.mapFileName('Отчёт.xlsx'), A.anonymizedFileName('без расширения')],
  };
});
console.log(JSON.stringify(r, null, 1));
ok(r.itemIds.some((i) => i.startsWith('f:')), 'строки внутри формул собраны отдельными элементами');
ok(r.itemIds.includes('c:0:2:3') && r.itemIds.includes('c:0:3:3'), 'длинные числа (ИНН) собраны');
ok(!r.itemIds.includes('c:0:4:4'), 'формулы без строк не собираются');
ok(r.srcUnchanged, 'исходная книга не изменилась (байты, ячейка, имя листа, автор)');
ok(r.props[0] !== 'Иванов Иван' && /Лицо/.test(r.props[0]), `имя листа заменено: ${r.props[0]}`);
ok(r.cells.every(([c]) => !/Петров|Сидорова|petrov|sidorova|7707083893|500100732259|912/.test(c)), 'в ячейках нет исходных значений');
ok(/Лицо/.test(r.cells[0][0]) && r.cells[3][1] === '1', `формула со строкой работает: ${JSON.stringify(r.cells[3])}`);
ok(r.cells[8][1] !== '#ERROR!' && r.cells[9][1] !== '#REF!' && !/#/.test(r.cells[9][1]), `формула со ссылкой на переименованный лист цела: ${JSON.stringify(r.cells[9])}`);
ok(/Лицо/.test(r.hidden) && r.hiddenState !== 'visible', `скрытый лист обработан и остался скрытым: ${r.hidden}, ${r.hiddenState}`);
ok(r.comment.length === 1 && !/Козлов|Петров/.test(r.comment[0].text + r.comment[0].author), `примечание и его автор заменены: ${JSON.stringify(r.comment)}`);
ok(!/Козлов/.test(r.creator + r.by) && r.log === '[]', `свойства файла и журнал очищены: ${r.creator} / ${r.by} / ${r.log}`);
ok(r.mapNames[0] === 'Соответствия' && r.mapNames[1] === 'Сведения' && r.mapRowsCount > 3, `файл соответствия читается как книга: ${r.mapNames}, строк ${r.mapRowsCount}`);
ok(r.fileName[0] === 'Отчёт (обезличено).xlsx' && r.fileName[1] === 'Отчёт (обезличено).ensmap.xlsx' && r.fileName[2] === 'без расширения (обезличено).xlsx', `имена файлов: ${r.fileName}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
