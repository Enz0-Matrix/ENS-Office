// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, запись макроса: то, что записано на одной книге, повторяется макросом на такой же пустой.
// Запуск: npm run engine; node tests/vba-recorder.mjs
import { readFileSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter, drive } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';
import { Recorder, validMacroName } from '../src/vba/recorder.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const book = () => new Model('b', 'ru', 'Europe/Moscow', 'ru');
const area = (row, column, width = 1, height = 1) => ({ sheet: 0, row, column, width, height });

function actions(m) {
  m.setUserInput(0, 1, 1, '10');
  m.setUserInput(0, 2, 1, '2,5');
  m.setUserInput(0, 3, 1, 'текст "в кавычках"');
  m.setUserInput(0, 4, 1, '=СУММ(A1:A2)');
  m.setUserInput(0, 5, 1, 'ИСТИНА');
  m.setUserInput(0, 6, 1, '05.03.2026');
  m.updateRangeStyle(area(1, 1, 1, 2), 'font.b', 'true');
  m.updateRangeStyle(area(1, 1), 'font.color', '#FF0000');
  m.updateRangeStyle(area(2, 1), 'fill.color', '#00FF00');
  m.updateRangeStyle(area(4, 1), 'num_fmt', '0.00');
  m.updateRangeStyle(area(3, 1), 'alignment.horizontal', 'center');
  m.setUserInput(0, 1, 2, 'удалить');
  m.rangeClearContents(0, 1, 2, 1, 2);
  m.insertRows(0, 2, 1);
  m.setColumnsWidth(0, 1, 1, 180);
  m.newSheet();
  m.setUserInput(1, 1, 1, 'на втором');
}

function compare(a, b, what) {
  const names = (m) => m.getWorksheetsProperties().map((p) => p.name).join();
  ok(a.getWorksheetsProperties().length === b.getWorksheetsProperties().length, `${what}: листы ${names(a)} / ${names(b)}`);
  for (let s = 0; s < Math.min(a.getWorksheetsProperties().length, b.getWorksheetsProperties().length); s++) {
    for (let r = 1; r <= 8; r++) {
      for (let c = 1; c <= 3; c++) {
        const [x, y] = [a, b].map((m) => `${m.getCellContent(s, r, c)}|${m.getFormattedCellValue(s, r, c)}`);
        ok(x === y, `${what}: лист ${s} R${r}C${c}: ${x} / ${y}`);
        const style = (m) => { const st = m.getCellStyle(s, r, c).style; return JSON.stringify([!!st.font.b, st.font.color && m.resolveColor(st.font.color), st.fill?.color && m.resolveColor(st.fill.color), st.num_fmt, st.alignment?.horizontal ?? 'general']); };
        ok(style(a) === style(b), `${what}: стиль R${r}C${c}: ${style(a)} / ${style(b)}`);
      }
    }
  }
  ok(a.getColumnWidth(0, 1) === b.getColumnWidth(0, 1), `${what}: ширина`);
}

for (const relative of [false, true]) {
  const source = book();
  const rec = new Recorder(source, { name: 'Макрос1', hotkey: 'q', relative, start: { sheet: 0, row: 1, column: 1 } });
  actions(source);
  const code = rec.stop();
  source.setUserInput(0, 8, 3, 'после остановки');
  ok(!code.includes('после остановки'), 'после «Остановить» не пишется');
  source.setUserInput(0, 8, 3, '');
  const module = parseModule(code, 'Модуль1');
  ok(module.procedures[0].name === 'Макрос1' && module.procedures[0].hotkey === 'q', `процедура и клавиша: ${module.procedures[0].hotkey}`);
  const target = book();
  const ctx = new ExcelContext(target, { row: 1, column: 1 });
  ctx.begin();
  try { drive(new Interpreter([module], excelHost(ctx)).run('Макрос1')); } catch (e) { ok(false, `${e.message} (строка ${e.line})\n${code}`); } finally { ctx.end(); }
  compare(source, target, relative ? 'относительные' : 'абсолютные');
  if (process.env.ENS_PRINT) console.log(code);
}

// Что не записывается, отмечается.
const m = book();
const rec = new Recorder(m, { name: 'X', relative: false, start: { sheet: 0, row: 1, column: 1 } });
m.setFrozenRowsCount(0, 1);
ok(/Не записано: закрепление/.test(rec.stop()), 'не записываемое отмечено комментарием');
const m2 = book();
const muted = new Recorder(m2, { name: 'Y', relative: false, start: { sheet: 0, row: 1, column: 1 }, muted: () => true });
m2.setUserInput(0, 1, 1, '1');
ok(/Действий не записано/.test(muted.stop()), 'во время макроса не пишется');
ok(validMacroName('Отчёт_1') && !validMacroName('1x') && !validMacroName('a b') && !validMacroName(''), 'имена');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
