// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.9: все образцы макросов выполняются на подготовленной книге. Ожидание для каждого:
// работает, запрещено политикой безопасности или пока не поддерживается. Изменение любого из них видно.
// Запуск: в app/table — npm run engine; node tests/vba-corpus.mjs (отчёт: добавить --report).
import { readFileSync, readdirSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
const dir = new URL('./macros/samples/', import.meta.url);
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

/** Ожидаемый исход: 'ok', 'security' (отказ намеренный) или 'todo' (ещё не поддерживается). */
const EXPECT = {
  '01': 'ok', '02': 'ok', '03': 'ok', '04': 'todo', '05': 'ok', '06': 'ok', '07': 'todo', '08': 'ok', '09': 'ok',
  10: 'ok', 11: 'ok', 12: 'ok', 13: 'ok', 14: 'ok', 15: 'security', 17: 'ok', 18: 'ok', 19: 'ok', 20: 'ok',
  21: 'ok', 22: 'ok', 23: 'ok', 24: 'security', 25: 'todo', 26: 'ok', 27: 'security', 28: 'ok',
};

function book(rows, withReport) {
  const m = new Model('Книга', 'ru', 'Europe/Moscow', 'ru');
  m.renameSheet(0, 'Данные');
  if (withReport) { m.newSheet(); m.renameSheet(1, 'Отчёт'); }
  rows.forEach((row, i) => row.forEach((v, j) => v !== '' && m.setUserInput(0, i + 1, j + 1, v)));
  return m;
}
const TEXT = [['Товар', 'Город', 'Кол-во', 'Цена', 'Дата'], ['Болт', 'Москва', '10', '5', '01.02.2026'], ['Гайка', 'Казань', '20', '2', '05.03.2026'], ['Болт', 'Москва', '10', '5', '11.04.2026'], ['Шайба', 'Омск', '3', '1', '20.05.2026']];
const NUMBERS = [['Товар', 'Цена', 'Кол-во', 'Сумма'], ['Болт', '5', '10', ''], ['Гайка', '2', '20', '']];
const BOOKS = { 13: NUMBERS, 17: NUMBERS };
const INPUT = { '06': (q) => (q.prompt.includes('диапазон') ? 'B2:B3' : 'Иванов') };

function run(module, proc, id) {
  const m = book(BOOKS[id] ?? TEXT, id === '09');
  // Другие книги: пустая и «прочитанная из файла».
  const other = () => new Model('Книга', 'ru', 'Europe/Moscow', 'ru');
  const ctx = new ExcelContext(m, { newBook: other, loadBook: other });
  const it = new Interpreter([module], excelHost(ctx), { maxMs: 5000 });
  ctx.begin();
  try {
    const gen = it.run(`${module.name}.${proc}`);
    let step = gen.next();
    for (let i = 0; !step.done && i < 1000; i++) {
      const q = step.value;
      ctx.fresh();
      // Папка с одним файлом: перечень не должен быть пустым, иначе цикл по файлам не проверяется.
      if (q.type === 'file' && q.op === 'list') q.entries?.([{ name: 'a.xlsx', dir: false, size: 1, modified_ms: 0 }]);
      if (q.type === 'file' && q.op === 'load') q.deliver(new Uint8Array());
      const answer = q.type === 'msgbox' ? 6 : q.type === 'inputbox' ? (INPUT[id]?.(q) ?? (q.value || '1')) : q.type === 'file' ? (q.op === 'read' ? 'a;b\n' : 0) : q.type === 'save' ? 0 : undefined;
      step = gen.next(answer);
    }
    return { outcome: 'ok', m };
  } catch (e) {
    return { outcome: e.number === 429 ? 'security' : 'todo', message: e.message, m };
  } finally {
    ctx.end();
  }
}

const report = process.argv.includes('--report');
const results = {};
for (const file of readdirSync(dir).sort()) {
  const id = file.slice(0, 2);
  const module = parseModule(readFileSync(new URL(file, dir), 'utf8'), file.replace(/\..*/, ''));
  const subs = module.procedures.filter((p) => p.kind === 'sub' && !p.params.length);
  if (!subs.length) continue;
  const runs = subs.map((p) => run(module, p.name, id));
  const worst = runs.find((r) => r.outcome !== 'ok') ?? runs[0];
  results[id] = worst;
  ok(worst.outcome === EXPECT[id], `${file}: ${worst.outcome} (ожидалось ${EXPECT[id]}) ${worst.message ?? ''}`);
  if (report) console.log(`${file}: ${worst.outcome} ${worst.message ?? ''}`);
}

// Результаты, а не только отсутствие ошибок.
const cell = (id, r, c) => results[id].m.getFormattedCellValue(0, r, c);
ok(cell('06', 2, 2) === 'ИВАНОВ' && cell('06', 3, 2) === 'ИВАНОВ' && cell('06', 4, 2) === 'Москва', `06: выбранный диапазон ${cell('06', 2, 2)} ${cell('06', 4, 2)}`);
ok(cell(13, 2, 5) !== '' && results[13].m.getCellContent(0, 3, 5) === '=D3*2', `13: AutoFill ${results[13].m.getCellContent(0, 3, 5)}`);
ok(cell(17, 2, 4) === '50' && cell(17, 1, 6) === '90', `17: итоги ${cell(17, 2, 4)} ${cell(17, 1, 6)}`);

const total = Object.values(results);
console.log(`Корпус: ${total.length} модулей, работают ${total.filter((r) => r.outcome === 'ok').length}, запрещены ${total.filter((r) => r.outcome === 'security').length}, пока не поддерживаются ${total.filter((r) => r.outcome === 'todo').length}`);
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
