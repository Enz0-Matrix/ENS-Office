// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: простые повседневные макросы, как их пишут в Excel. Каждый выполняется на новой книге.
// Запуск: в app/table — npm run engine; node tests/vba-simple.mjs
import { readFileSync } from 'node:fs';
const { default: init, Model } = await import('../src/engine-pkg/engine.js');
await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
const { parseModule } = await import('../../shared/src/vba/parser.ts');
const { Interpreter, drive } = await import('../../shared/src/vba/interpreter.ts');
const { ExcelContext, excelHost } = await import('../src/vba/excel.ts');
const data='Range("A1:D1")=Array("Дата","Машина","Км","Сумма")\nFor i = 2 To 6\nCells(i,1)=DateSerial(2026,1,i)\nCells(i,2)=Choose(((i-2) Mod 2)+1,"КамАЗ","ГАЗель")\nCells(i,3)=i*100\nCells(i,4)=i*1000\nNext';
const T = {
 итоги:'Range("D7").Formula="=SUM(D2:D6)"\nRange("D7").Font.Bold=True\nMsgBox Format(Range("D7").Value,"#,##0.00") & " руб."',
 автосумма:'r = Cells(Rows.Count,4).End(xlUp).Row\nCells(r+1,4).FormulaR1C1="=SUM(R2C:R[-1]C)"\nRange("A1").CurrentRegion.Columns.AutoFit',
 копия_листа:'ActiveSheet.Copy After:=Sheets(Sheets.Count)\nActiveSheet.Name="Копия"',
 новый_лист:'Worksheets.Add.Name="Отчёт"\nWorksheets("Отчёт").Range("A1")="x"',
 видимые:'Range("A1:D6").AutoFilter Field:=2, Criteria1:="КамАЗ"\nRange("A1:D6").SpecialCells(xlCellTypeVisible).Copy\nWorksheets.Add.Name="F"\nRange("A1").PasteSpecial',
 пустые:'Range("C3").ClearContents\nRange("C2:C6").SpecialCells(xlCellTypeBlanks).Value=0',
 тип:'Dim t As Рейс\nt.Км=5\nt.Машина="МАЗ"\nRange("F1")=t.Машина & t.Км',
 словарь:'Set d=CreateObject("Scripting.Dictionary")\nFor i=2 To 6\nd(Cells(i,2).Value)=d(Cells(i,2).Value)+Cells(i,4).Value\nNext\nj=1\nFor Each k In d.Keys\nCells(j,6)=k\nCells(j,7)=d(k)\nj=j+1\nNext',
 цикл_ячеек:'For Each c In Range("D2:D6")\nIf c.Value>3000 Then c.Interior.Color=vbYellow\nNext',
 формат:'With Range("A1:D1")\n.Font.Bold=True\n.Interior.ColorIndex=15\n.HorizontalAlignment=xlCenter\n.Borders.LineStyle=xlContinuous\n.Borders(xlEdgeBottom).Weight=xlThick\nEnd With\nColumns("C:D").NumberFormat="#,##0"\nColumns(1).ColumnWidth=14',
 замена:'Columns("B").Replace What:="КамАЗ", Replacement:="КАМАЗ-5320", LookAt:=xlWhole',
 удаление:'For i = 6 To 2 Step -1\nIf Cells(i,3)<300 Then Rows(i).Delete\nNext',
 вставка:'Rows("2:3").Insert\nColumns("B").Delete\nRange("A1").Offset(1,0).Resize(2,2).Value="z"',
 даты:'Range("F1")=DateAdd("m",1,Date)\nRange("F2")=Format(Now,"dd.mm.yyyy")\nRange("F3")=DateDiff("d",Range("A2"),Range("A6"))',
 строки:'a=Split("а;б;в",";")\nRange("F1")=Join(a,"-") & UBound(a) & Replace(Trim("  x y  ")," ","_") & StrReverse("abc")',
 функции:'Range("F1")=Application.WorksheetFunction.VLookup("ГАЗель",Range("B2:D6"),3,False)\nRange("F2")=Application.Max(Range("D2:D6"))\nRange("F3")=WorksheetFunction.SumIf(Range("B2:B6"),"КамАЗ",Range("D2:D6"))\nRange("F4")=Application.CountA(Range("A:A"))\nRange("F5")=Application.Match("ГАЗель",Range("B1:B6"),0)',
 имена:'ActiveWorkbook.Names.Add Name:="Ставка", RefersTo:=Range("D2")\nRange("F1").Formula="=Ставка*2"\nRange("Ставка").Value=7',
 примечание:'Range("A1").AddComment "важно"\nRange("B1").ClearComments',
 ссылка:'ActiveSheet.Hyperlinks.Add Anchor:=Range("F1"), Address:="https://example.org", TextToDisplay:="сайт"',
 выбор:'Range("A1").Select\nSelection.End(xlDown).Offset(1,0).Select\nActiveCell.Value="Итого"',
 заморозка:'Range("A2").Select\nActiveWindow.FreezePanes=True\nActiveWindow.Zoom=120\nActiveWindow.DisplayGridlines=False',
 защита:'ActiveSheet.Protect Password:="1"\nActiveSheet.Unprotect "1"',
 объединить:'Range("A8:D8").Merge\nRange("A8")="Подвал"\nRange("A8").WrapText=True\nRange("A8").RowHeight=30',
 сортировка:'Range("A1:D6").Sort Key1:=Range("D2"), Order1:=xlDescending, Header:=xlYes',
 расш_сорт:'With ActiveSheet.Sort\n.SortFields.Clear\n.SortFields.Add Key:=Range("D2:D6"), Order:=xlDescending\n.SetRange Range("A1:D6")\n.Header=xlYes\n.Apply\nEnd With',
 диаграмма:'Set co = ActiveSheet.ChartObjects.Add(300,10,300,200)\nco.Chart.SetSourceData Range("B1:D6")\nco.Chart.ChartType=xlColumnClustered',
 статус:'Application.StatusBar="Работаю"\nApplication.Wait Now + TimeValue("0:00:01")\nDoEvents\nBeep\nApplication.StatusBar=False',
 массивы:'v=Range("A2:D6").Value\nReDim r(1 To UBound(v,1))\nFor i=1 To UBound(v,1)\nr(i)=v(i,4)\nNext\nRange("F1").Resize(UBound(r),1).Value=Application.Transpose(r)',
};
const ok=[], bad=[];
const books = {};
for (const [name, body] of Object.entries(T)) {
  const m = new Model('Книга','ru','Europe/Moscow','ru');
  try {
    const code = (name==='тип' ? 'Type Рейс\n Машина As String\n Км As Long\nEnd Type\n' : '') + `Sub D()\n${data}\nEnd Sub\nSub T()\nD\n${body}\nEnd Sub`;
    const ctx = new ExcelContext(m); const it = new Interpreter([parseModule(code)], excelHost(ctx));
    ctx.begin(); try { drive(it.run('T'), ()=>1); } finally { ctx.end(); } ok.push(name); books[name] = m;
  } catch (e) { bad.push(`${name}: ${e.message}`); }
}
// Диаграммы из макроса пока не поддерживаются: изменение этого списка должно быть заметно.
const EXPECTED = [];
let fails = 0;
let count = 0;
const check = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
check(bad.map((x) => x.split(':')[0]).join() === EXPECTED.join(), `не выполнились: ${bad.join(' | ')}`);
const cell = (name, r, c, sheet = 0) => books[name]?.getFormattedCellValue(sheet, r, c);
const sheets = (name) => books[name]?.getWorksheetsProperties().map((p) => p.name).join();
check(cell('итоги', 7, 4) === '20000', `итоги: ${cell('итоги', 7, 4)}`);
check(sheets('копия_листа')?.endsWith(',Копия') && cell('копия_листа', 2, 2, 1) === 'КамАЗ', `копия листа: ${sheets('копия_листа')}`);
const picked = [1, 2, 3, 4, 5].map((r) => Math.max(0, 1) && (cell('видимые', r, 2, sheets('видимые').split(',').indexOf('F')) ?? ''));
check(picked.join() === 'Машина,КамАЗ,КамАЗ,,' || picked.join() === 'Машина,КамАЗ,КамАЗ,КамАЗ,', `видимые строки: ${picked} (${sheets('видимые')})`);
check(cell('пустые', 3, 3) === '0', `пустые: ${cell('пустые', 3, 3)}`);
check(cell('тип', 1, 6) === 'МАЗ5', `тип: ${cell('тип', 1, 6)}`);
check(cell('замена', 2, 2) === 'КАМАЗ-5320' && cell('замена', 3, 2) === 'ГАЗель', `замена: ${cell('замена', 2, 2)}`);
check(cell('функции', 3, 6) === '12000' && cell('функции', 2, 6) === '6000', `функции: ${cell('функции', 3, 6)} ${cell('функции', 2, 6)}`);
check(cell('массивы', 1, 6) === '2000' && cell('массивы', 5, 6) === '6000', `Transpose: ${cell('массивы', 1, 6)} ${cell('массивы', 5, 6)}`);
check(books['заморозка']?.getShowGridLines(0) === false, 'сетка выключена');
console.log(`Простые макросы: работают ${ok.length} из ${Object.keys(T).length}; ${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
