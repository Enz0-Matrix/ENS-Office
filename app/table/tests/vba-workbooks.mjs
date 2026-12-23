// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: другие книги из макроса (Workbooks) на настоящем движке. Запуск: npm run engine, затем node tests/vba-workbooks.mjs
import { readFileSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const newBook = () => { const m = new Model('Книга', 'ru', 'Europe/Moscow', 'ru'); m.renameSheet(0, 'Лист1'); return m; };
const source = (name, a1, b1) => { const m = newBook(); m.renameSheet(0, name); m.setUserInput(0, 1, 1, a1); m.setUserInput(0, 1, 2, b1); m.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, 'font.b', 'true'); return m.toXlsx(); };

function run(body, files, deny = false) {
  const model = newBook();
  const ctx = new ExcelContext(model, {
    workbookName: 'Свод.xlsm', bookPath: '/d/Свод.xlsm', workbookPath: '/d',
    loadBook: (bytes) => Model.fromXlsx(bytes, 'x', 'ru', 'Europe/Moscow', 'ru'), newBook,
  });
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], excelHost(ctx));
  const saved = {};
  const asked = [];
  const out = [];
  ctx.begin();
  let error = 0;
  let message = '';
  try {
    const gen = it.run('T');
    let step = gen.next();
    while (!step.done) {
      const q = step.value;
      ctx.fresh();
      let answer = 0;
      if (q.type === 'msgbox') { out.push(q.text); answer = 1; }
      else if (q.type === 'file' && q.op === 'load') { asked.push(q.path); if (deny) answer = 70; else if (!files[q.path]) answer = 53; else q.deliver(files[q.path]); }
      else if (q.type === 'save') saved[q.path] = q.book ?? model;
      step = gen.next(answer);
    }
  } catch (e) { error = e.number; message = e.message; } finally { ctx.end(); }
  return { model, ctx, saved, asked, out, error, message };
}
const cell = (m, r, c, s = 0) => m.getFormattedCellValue(s, r, c);
const sheets = (m) => m.getWorksheetsProperties().map((p) => p.name).join();
const files = { '/d/inbox/a.xlsx': source('Янв', '10', 'a'), '/d/inbox/b.xlsx': source('Фев', '32', 'b') };

let r = run(`Set wb = Workbooks.Open(ThisWorkbook.Path & "/inbox/a.xlsx")
MsgBox wb.Name & " " & Workbooks.Count & " " & ActiveWorkbook.Name & " " & Range("A1").Value
ThisWorkbook.Worksheets(1).Range("A1").Value = wb.Worksheets(1).Range("A1").Value
wb.Worksheets(1).Range("A1:B1").Copy ThisWorkbook.Worksheets(1).Range("A2")
wb.Close False
MsgBox ActiveWorkbook.Name & " " & Workbooks.Count`, files);
ok(!r.error && r.out.join('|') === 'a.xlsx 2 a.xlsx 10|Свод.xlsm 1', `открыть, прочитать, закрыть: ${r.error} ${r.message} ${r.out}`);
ok(cell(r.model, 1, 1) === '10' && cell(r.model, 2, 2) === 'a' && r.model.getCellStyle(0, 2, 1).style.font.b, `копия ячеек с оформлением: ${cell(r.model, 1, 1)} ${cell(r.model, 2, 2)}`);
ok(r.asked.join() === '/d/inbox/a.xlsx', 'чтение идёт через разрешение');

r = run(`For Each f In Array("a", "b")
Set wb = Workbooks.Open("/d/inbox/" & f & ".xlsx")
wb.Worksheets(1).Copy After:=ThisWorkbook.Sheets(ThisWorkbook.Sheets.Count)
wb.Close False
Next`, files);
ok(!r.error && sheets(r.model) === 'Лист1,Янв,Фев' && cell(r.model, 1, 1, 2) === '32', `сбор листов из файлов: ${r.error} ${r.message} ${sheets(r.model)}`);

r = run(`ThisWorkbook.Worksheets(1).Range("A1") = "итог"
ThisWorkbook.Worksheets(1).Copy
ActiveWorkbook.SaveAs "/d/out/copy.xlsx"
ActiveWorkbook.Close
Set n = Workbooks.Add
n.Worksheets(1).Range("A1") = 5
Range("A2").Formula = "=A1*2"
n.SaveAs "/d/out/new"
MsgBox Range("A2").Value`, files);
ok(!r.error && sheets(r.saved['/d/out/copy.xlsx']) === 'Лист1' && cell(r.saved['/d/out/copy.xlsx'], 1, 1) === 'итог', `лист в новую книгу: ${r.error} ${r.message}`);
ok(r.out.join() === '10' && cell(r.saved['/d/out/new.xlsx'], 2, 1) === '10' && cell(r.model, 1, 1) === 'итог', `новая книга: ${r.out}`);

// Исходные файлы не перезаписываются.
for (const body of ['wb.Save', 'wb.Close True', 'wb.SaveAs "/d/inbox/A.xlsx"']) {
  r = run(`Set wb = Workbooks.Open("/d/inbox/a.xlsx")\nwb.Worksheets(1).Range("A1") = 1\n${body}`, files);
  ok(r.error === 1004 && !Object.keys(r.saved).length, `${body}: ${r.error} ${r.message}`);
}
ok(run('Workbooks.Open "/d/inbox/a.xlsx"', files, true).error === 70, 'отказ в чтении');
ok(run('Workbooks.Open "/d/нет.xlsx"', files).error === 53, 'нет файла');
r = run('Set wb = Workbooks.Add\nwb.Worksheets(1).Range("A1") = 1', files);
ok(!r.error && r.ctx.books.some((b) => b.unsaved), 'несохранённое замечено');
ok(run('x = Workbooks("нет.xlsx").Name', files).error === 9, 'нет такой открытой книги');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
