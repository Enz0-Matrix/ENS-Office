// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.3: объектная модель Excel над настоящим движком. Запуск: в app/table — npm run engine,
// затем node tests/vba-excel.mjs (без браузера).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../src/vba/parser.ts';
import { Interpreter, drive } from '../src/vba/interpreter.ts';
import { ExcelContext, excelHost, parseRef, shiftRefs } from '../src/vba/excel.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const newBook = () => new Model('Книга', 'ru', 'Europe/Moscow', 'ru');

function exec(model, code, { sub = 'T', answer, opts } = {}) {
  const ctx = new ExcelContext(model, opts);
  const it = new Interpreter([parseModule(code)], excelHost(ctx));
  ctx.begin();
  try { drive(it.run(sub), answer); } finally { ctx.end(); }
  return ctx;
}
const run = (model, body, o) => exec(model, `Sub T()\n${body}\nEnd Sub`, o);
const cell = (m, r, c, s = 0) => m.getFormattedCellValue(s, r, c);

ok(parseRef('$A$1:B2').r2 === 2 && parseRef('A:C').c2 === 3 && parseRef('3:5').r2 === 5 && !parseRef('Итог') && !parseRef('A'), 'разбор ссылок');
ok(shiftRefs('=A1+$B$2+"A1"+СУММ(C3:C4)', 1, 1) === '=B2+$B$2+"A1"+СУММ(D4:D5)', `сдвиг ссылок: ${shiftRefs('=A1+$B$2+"A1"+СУММ(C3:C4)', 1, 1)}`);

let m = newBook();
run(m, 'Range("A1").Value = 10\nRange("A2").Value = 2.5\nRange("A3").Value = "привет"\nRange("A4").Value = True\nRange("A5").Value = DateSerial(2026, 3, 5)\nRange("B1").Formula = "=SUM(A1,A2)*2"\nCells(2, 2).Formula = "=IF(A1>5,""да"",""нет"")"');
ok(cell(m, 1, 1) === '10' && cell(m, 2, 1) === '2,5' && cell(m, 3, 1) === 'привет', `значения: ${cell(m, 1, 1)} ${cell(m, 2, 1)}`);
ok(cell(m, 4, 1) === 'ИСТИНА' && cell(m, 5, 1) === '05.03.2026', `логическое и дата: ${cell(m, 4, 1)} ${cell(m, 5, 1)}`);
ok(cell(m, 1, 2) === '25' && cell(m, 2, 2) === 'да', `английские формулы: ${cell(m, 1, 2)} ${cell(m, 2, 2)} ${m.getCellContent(0, 1, 2)}`);
ok(m.getCellContent(0, 1, 2).startsWith('=СУММ(A1;A2)'), `формула по-русски: ${m.getCellContent(0, 1, 2)}`);

run(m, 'Range("C1:C3").Formula = "=A1*2"\nRange("D1:D2").FormulaR1C1 = "=RC[-3]+1"');
ok(m.getCellContent(0, 2, 3) === '=A2*2' && m.getCellContent(0, 2, 4) === '=A2+1', `сдвиг формул: ${m.getCellContent(0, 2, 3)} ${m.getCellContent(0, 2, 4)}`);

m = newBook();
run(m, 'Dim i As Long, last As Long\nFor i = 1 To 20\nCells(i, 1).Value = i\nCells(i, 2) = i * 3\nNext\nlast = Cells(Rows.Count, 1).End(xlUp).Row\nRange("C1") = last\nRange("D1") = Application.WorksheetFunction.Sum(Range("A1:A20"))\nRange("E1") = WorksheetFunction.CountIf(Range("A:A"), ">10")\nRange("F1") = Range("B:B").Cells(3, 1).Value\nRange("G1") = Range("A1").CurrentRegion.Address');
ok(cell(m, 1, 3) === '20' && cell(m, 1, 4) === '210' && cell(m, 1, 5) === '10' && cell(m, 1, 6) === '9', `End, Sum, CountIf: ${cell(m, 1, 3)} ${cell(m, 1, 4)} ${cell(m, 1, 5)} ${cell(m, 1, 6)}`);
ok(cell(m, 1, 7) === '$A$1:$G$20' || cell(m, 1, 7).startsWith('$A$1:'), `CurrentRegion: ${cell(m, 1, 7)}`);

m = newBook();
run(m, 'Dim v, i\nRange("A1:A3").Value = 7\nv = Range("A1:A3").Value\nv(2, 1) = 100\nRange("B1:B3").Value = v\nRange("C1:E1").Value = Array(1, 2, 3)\nDim c As Range, s\nFor Each c In Range("B1:B3")\ns = s + c.Value\nNext\nRange("F1").Value = s');
ok(cell(m, 2, 2) === '100' && cell(m, 1, 5) === '3' && cell(m, 1, 6) === '114', `массивы и For Each: ${cell(m, 2, 2)} ${cell(m, 1, 5)} ${cell(m, 1, 6)}`);

m = newBook();
run(m, 'With Range("A1:B2")\n.Font.Bold = True\n.Interior.Color = RGB(255, 0, 0)\n.HorizontalAlignment = xlCenter\n.NumberFormat = "0.00"\n.Borders.LineStyle = xlContinuous\nEnd With\nRange("C1").Value = Range("A1").Font.Bold\nRange("C2").Value = Range("A1").Interior.Color\nRange("C3").Value = Range("A1").Interior.ColorIndex');
const st = m.getCellStyle(0, 2, 2).style;
ok(st.font.b && st.alignment?.horizontal === 'center' && st.num_fmt === '0.00' && m.resolveColor(st.fill.color).toUpperCase().startsWith('#FF0000'), `оформление: ${JSON.stringify(st.fill)} ${st.num_fmt}`);
ok(cell(m, 1, 3) === 'ИСТИНА' && cell(m, 2, 3) === '255' && cell(m, 3, 3) === '3', `чтение оформления: ${cell(m, 1, 3)} ${cell(m, 2, 3)} ${cell(m, 3, 3)}`);

m = newBook();
run(m, 'Dim ws As Worksheet\nSet ws = Worksheets.Add(After:=Worksheets(1))\nws.Name = "Сводка"\nws.Range("A1") = "x"\nWorksheets(1).Range("A1").Value = Worksheets.Count\nDim s\nFor Each ws In ThisWorkbook.Worksheets\ns = s & ws.Name & ";"\nNext\nWorksheets(1).Range("B1").Value = s\nWorksheets("Сводка").Visible = False\nWorksheets(1).Range("C1").Formula = "=Сводка!A1"');
ok(m.getWorksheetsProperties().length === 2 && cell(m, 1, 1) === '2' && /Сводка;$/.test(cell(m, 1, 2)), `листы: ${cell(m, 1, 1)} ${cell(m, 1, 2)}`);
ok(cell(m, 1, 3) === 'x', `ссылка на лист: ${cell(m, 1, 3)}`);

m = newBook();
run(m, 'Range("A1:B1").Value = Array("имя", "сумма")\nRange("A2:B2").Value = Array("б", 2)\nRange("A3:B3").Value = Array("а", 5)\nRange("A1:B3").Sort Key1:=Range("B1"), Order1:=xlDescending, Header:=xlYes\nDim f As Range\nSet f = Range("A:A").Find(What:="б", LookAt:=xlWhole)\nIf Not f Is Nothing Then Range("D1") = f.Address\nRange("A1:B3").Copy Range("F1")\nRows(2).Delete\nRange("E1") = Cells(2, 1).Value');
ok(cell(m, 1, 4) === '$A$3' && cell(m, 2, 6) === 'б' && cell(m, 2, 1) === 'б' && cell(m, 1, 5) === 'б', `сортировка, поиск, копия, удаление: ${cell(m, 1, 4)} ${cell(m, 2, 6)} ${cell(m, 2, 1)} ${cell(m, 1, 5)}`);

// Одна отмена на запуск (как это делает интерфейс: метка до, склейка после).
m = newBook();
m.setUserInput(0, 1, 1, 'до');
const mark = m.undoMark();
run(m, 'Range("A1") = "после"\nRange("B1") = 2\nRange("A1").Font.Bold = True\nRows(5).Insert');
m.mergeUndoSince(mark);
m.undo();
ok(cell(m, 1, 1) === 'до' && cell(m, 1, 2) === '' && !m.getCellStyle(0, 1, 1).style.font.b, `одна отмена: ${cell(m, 1, 1)} «${cell(m, 1, 2)}»`);

// Чтение после записи внутри макроса: формулы пересчитываются.
m = newBook();
run(m, 'Range("A1") = 2\nRange("B1").Formula = "=A1*10"\nRange("C1") = Range("B1").Value\nRange("A1") = 3\nRange("D1") = Range("B1").Value');
ok(cell(m, 1, 3) === '20' && cell(m, 1, 4) === '30', `пересчёт по ходу: ${cell(m, 1, 3)} ${cell(m, 1, 4)}`);

// Запреты.
for (const [body, n] of [['ThisWorkbook.Save', 429], ['Shell "cmd"', 429], ['Range("A1").SpecialCells(xlCellTypeBlanks).Delete', 438], ['x = Range("Нет такого")', 1004]]) {
  try { run(newBook(), body); ok(false, `нет ошибки: ${body}`); } catch (e) { ok(e.number === n, `${body}: ${e.number} ${e.message}`); }
}

// Образцы на настоящем движке.
const dir = fileURLToPath(new URL('./macros/samples/', import.meta.url));
const sample = (file, sub, setup, check, o = {}) => {
  const model = newBook();
  setup(model);
  try {
    exec(model, readFileSync(dir + file, 'utf8'), { sub, ...o });
    ok(check(model), `образец ${file}: результат`);
  } catch (e) { ok(false, `образец ${file}: ${e.number} ${e.message} (строка ${e.line})`); }
};
const fill = (rows) => (model) => rows.forEach((r, i) => r.forEach((v, j) => model.setUserInput(0, i + 1, j + 1, String(v))));
sample('01_format_range.bas', 'FormatReport', fill([['a', 'b', 'c', 'd'], ['x', 'y', 'z', 1500], ['q', 'w', 'e', 10]]), (x) => x.getCellStyle(0, 1, 1).style.font.b && !!x.getCellStyle(0, 2, 4).style.fill.color && !x.getCellStyle(0, 3, 4).style.fill.color);
sample('11_strings_dates.bas', 'Normalize', (x) => x.setUserInput(0, 2, 1, 'иВАНОВ, пётр'), (x) => cell(x, 2, 1) === 'Иванов пётр');
sample('12_error_handling.bas', 'Safe', (x) => x.setUserInput(0, 1, 1, '0'), (x) => cell(x, 1, 2) === '0'); // как в VBA: Resume Next выполняет следующую строку и перезаписывает B1
sample('17_find_last_row.bas', 'FastTotals', fill([['h', 'q', 'p', 's'], ['a', 2, 3, ''], ['b', 4, 5, '']]), (x) => cell(x, 2, 4) === '6' && cell(x, 1, 6) === '26');
sample('28_auto_date_names.bas', 'Mark', (x) => x.setUserInput(0, 2, 3, 'Готово'), (x) => !!x.getCellStyle(0, 2, 3).style.fill.color && cell(x, 2, 4) !== '');
sample('18_remove_blank_rows.bas', 'DeleteBlankRows', fill([['a'], [''], ['b']]), (x) => cell(x, 2, 1) === 'b');

// codeName листов из файла (для событий).
const withNames = Model.fromXlsx(readFileSync(new URL('../../../core/ironcalc/xlsx/tests/ens/macros.xlsm', import.meta.url)), 'm', 'ru', 'Europe/Moscow', 'ru');
ok(withNames.sheetCodeNames()[0] === 'Sheet1', `codeName листа: ${withNames.sheetCodeNames()}`);

// AutoFilter: отбор по условию и по списку, второй столбец, снятие; сортировка по двум ключам.
m = newBook();
run(m, 'Range("A1:C1") = Array("Товар", "Город", "Сумма")\nRange("A2:C2") = Array("Болт", "Москва", 700)\nRange("A3:C3") = Array("Гайка", "Казань", 300)\nRange("A4:C4") = Array("Винт", "Омск", 900)\nRange("A1").AutoFilter Field:=3, Criteria1:=">500"');
const hidden = (r) => m.getRowHeight(0, r) === 0;
ok(!hidden(2) && hidden(3) && !hidden(4) && m.getAutoFilter(0).join() === '1,1,4,3', `AutoFilter >500: ${hidden(2)} ${hidden(3)} ${m.getAutoFilter(0)}`);
run(m, 'Range("A1").AutoFilter Field:=2, Criteria1:=Array("омск", "Казань"), Operator:=xlFilterValues');
ok(hidden(2) && hidden(3) && !hidden(4), `два столбца: ${hidden(2)} ${hidden(3)} ${hidden(4)}`);
run(m, 'Range("A1").AutoFilter Field:=2');
ok(!hidden(2) && hidden(3), `снят один столбец: ${hidden(2)} ${hidden(3)}`);
run(m, 'Range("A1").AutoFilter Field:=1, Criteria1:="=*ай*", Operator:=xlOr, Criteria2:="Винт"\nActiveSheet.ShowAllData');
ok(!hidden(2) && !hidden(3) && m.getAutoFilter(0).length === 4, 'ShowAllData оставляет фильтр');
run(m, 'ActiveSheet.AutoFilterMode = False\nRange("A1:C4").Sort Key1:=Range("B1"), Order1:=xlAscending, Key2:=Range("C1"), Order2:=xlDescending, Header:=xlYes');
ok(m.getAutoFilter(0).length === 0 && cell(m, 2, 2) === 'Казань' && cell(m, 4, 2) === 'Омск', `снят и отсортирован: ${cell(m, 2, 2)} ${cell(m, 4, 2)}`);
// RemoveDuplicates: по выбранным столбцам, шапка на месте, строки сдвигаются вверх.
m = newBook();
run(m, 'Range("A1:B1").Value = "шапка"\nRange("A2") = "Болт"\nRange("B2") = 1\nRange("A3") = "болт"\nRange("B3") = 2\nRange("A4") = "Гайка"\nRange("B4") = 3\nRange("A1:B4").RemoveDuplicates Columns:=Array(1), Header:=xlYes');
ok(cell(m, 2, 1) === 'Болт' && cell(m, 2, 2) === '1' && cell(m, 3, 1) === 'Гайка' && cell(m, 3, 2) === '3' && cell(m, 4, 1) === '' && cell(m, 1, 1) === 'шапка', `RemoveDuplicates: ${cell(m, 2, 1)} ${cell(m, 3, 1)} ${cell(m, 4, 1)}`);

// Условное форматирование: добавление с оформлением, удаление; PageSetup.
m = newBook();
run(m, 'Range("A1") = 5\nRange("A2") = 5000\nWith Range("A1:A10").FormatConditions\n.Delete\nWith .Add(Type:=xlCellValue, Operator:=xlGreater, Formula1:="=1000")\n.Interior.Color = RGB(255, 0, 0)\n.Font.Bold = True\nEnd With\n.AddUniqueValues.DupeUnique = xlDuplicate\n.AddColorScale ColorScaleType:=3\nEnd With\nRange("B1") = Range("A1:A10").FormatConditions.Count');
const rules = m.getConditionalFormattingList(0);
ok(cell(m, 1, 2) === '3' && rules.map((r) => r.cf_rule.type).join() === 'CellIs,UniqueValues,ColorScale'.replace('Unique', 'Duplicate'), `FormatConditions: ${cell(m, 1, 2)} ${rules.map((r) => r.cf_rule.type)}`);
const dxf = m.getDxfForConditionalFormatting(0, rules[0].index);
ok(!!dxf?.fill?.color && dxf.font?.b === true, `оформление правила: ${JSON.stringify(dxf)}`);
// Приём из записанного Excel макроса.
run(m, 'With Range("A1:A10")\n.FormatConditions.Add Type:=xlExpression, Formula1:="=A1>10"\n.FormatConditions(.FormatConditions.Count).SetFirstPriority\nWith .FormatConditions(1).Interior\n.Color = RGB(0, 255, 0)\nEnd With\n.FormatConditions(1).StopIfTrue = True\nEnd With');
const top = m.getConditionalFormattingList(0)[0];
ok(top.cf_rule.type === 'Formula' && top.cf_rule.stop_if_true === true && !!m.getDxfForConditionalFormatting(0, top.index)?.fill?.color, `SetFirstPriority: ${JSON.stringify(top.cf_rule)}`);
run(m, 'Range("A1:A10").FormatConditions.Delete');
ok(m.getConditionalFormattingList(0).length === 0, 'правила удалены');
run(m, 'With ActiveSheet.PageSetup\n.Orientation = xlLandscape\n.PrintArea = "$A$1:$F$50"\n.Zoom = False\n.FitToPagesWide = 1\n.FitToPagesTall = False\n.CenterFooter = "Стр. &P из &N"\n.LeftFooter = "ENS"\n.LeftMargin = Application.CentimetersToPoints(2)\nEnd With');
const setup = JSON.parse(m.getPageSetup(0));
ok(setup.landscape === true && setup.fit === 'width' && setup.footer === '&LENS&CСтр. &P из &N' && Math.abs(setup.marginMm[3] - 20) < 0.1 && m.getPrintArea(0).join() === '1,1,50,6', `PageSetup: ${m.getPageSetup(0)} ${m.getPrintArea(0)}`);

// Find и FindNext по кругу; оформленная пустая ячейка не считается заполненной.
m = newBook();
run(m, 'Range("A1") = "Петров"\nRange("B2") = "Петрова"\nRange("A3") = "Иванов"\nRange("A4") = "Петренко"\nRange("A9").Interior.Color = 255\nDim f As Range, first As String, n\nSet f = Range("A1:B9").Find("петр")\nfirst = f.Address\nDo\nn = n & f.Address(False, False) & " "\nSet f = Range("A1:B9").FindNext(f)\nLoop While f.Address <> first\nRange("D1") = n\nRange("D2") = Cells(Rows.Count, 1).End(xlUp).Row');
ok(cell(m, 1, 4).trim() === 'A1 B2 A4' && cell(m, 2, 4) === '4', `FindNext и End: ${cell(m, 1, 4)} ${cell(m, 2, 4)}`);

// `Rows(n).Cells(i)` это ячейка строки (так пишут добавление записи).
m = newBook();
run(m, 'Range("B2") = "x"\nRows(2).Cells(1) = 7\nRange("C1") = Rows(2).Cells(2).Value\nDim r\nFor Each r In Range("A2:B2").EntireRow\nRange("D1") = r.Cells(2).Value\nNext');
ok(cell(m, 2, 1) === '7' && cell(m, 3, 2) === '' && cell(m, 1, 3) === 'x' && cell(m, 1, 4) === 'x', `Rows.Cells: ${cell(m, 2, 1)} ${cell(m, 1, 3)} ${cell(m, 1, 4)}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
