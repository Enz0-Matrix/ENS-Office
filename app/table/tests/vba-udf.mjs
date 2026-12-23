// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, UDF: функции VBA в формулах настоящего движка. Запуск: npm run engine; node tests/vba-udf.mjs
import { readFileSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { udfHandler, udfNames } from '../src/vba/udf.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const code = `
Function Двойное(x As Double) As Double
    Двойное = x * 2
End Function
Function Склей(rng As Range, sep As String) As String
    Dim c As Range, s As String
    For Each c In rng.Cells
        If c.Value <> "" Then s = s & IIf(s = "", "", sep) & c.Value
    Next c
    Склей = s
End Function
Function Сумма(r As Range) As Double
    Сумма = Application.WorksheetFunction.Sum(r) + r.Rows.Count
End Function
Function Ряд(n)
    Ряд = Array(n, n + 1, n + 2)
End Function
Function Курс(x)
    Курс = x * Range("F1").Value
End Function
Function КурсВсегда(x)
    Application.Volatile
    КурсВсегда = x * Cells(1, 6).Value
End Function
Function СДругогоЛиста()
    СДругогоЛиста = Worksheets("Курсы").Range("A1").Value
End Function
Function Слева()
    Слева = Application.Caller.Offset(0, -1).Value
End Function
Function Вид(x)
    Вид = TypeName(x) & " " & VarType(x) & " " & IsEmpty(x) & " " & IsNumeric(x) & " " & (x + 1) & " " & x
End Function
Function Выше(r As Range)
    Выше = r.Offset(-1, 0).Value
End Function
Function Вложенная(x)
    Вложенная = Range("H1").Value + x
End Function
Function Окно()
    MsgBox "x"
End Function
Function Пиши(x)
    Range("A1").Value = 5
    Пиши = 1
End Function
Function Долго()
    Do
    Loop
End Function
Private Function Скрытая()
End Function
`;
const project = [parseModule(code, 'Udf')];
const names = udfNames(project);
ok(names.map((f) => f.name).join() === 'Двойное,Склей,Сумма,Ряд,Курс,КурсВсегда,СДругогоЛиста,Слева,Вид,Выше,Вложенная,Окно,Пиши,Долго', `имена: ${names.map((f) => f.name)}`);
let disabled = '';
const handler = udfHandler(project, names, ',', (why) => { disabled = why; }, { perCallMs: 200, totalMs: 5000 });

const m = new Model('b', 'ru', 'Europe/Moscow', 'ru');
const set = (r, c, t) => m.setUserInput(0, r, c, t);
const get = (r, c) => m.getFormattedCellValue(0, r, c);
set(1, 1, '21'); set(2, 1, 'б'); set(3, 1, '4');
set(1, 2, '=Двойное(A1)'); set(2, 2, '=Склей(A1:A3;"-")'); set(3, 2, '=Сумма(A:A)'); set(4, 2, '=B1+1'); set(5, 2, '=Ряд(5)');
ok(get(1, 2) === '#NAME?' || get(1, 2) === '#ИМЯ?', `без функций ошибка имени: ${get(1, 2)}`);
m.setUserFunctions(names.map((f) => f.name), handler);
ok(get(1, 2) === '42' && get(4, 2) === '43', `Двойное и зависимая: ${get(1, 2)} ${get(4, 2)}`);
ok(get(2, 2) === '21-б-4', `диапазон и For Each: ${get(2, 2)}`);
// Целый столбец обрезается по занятой части листа (5 строк): сумма 25 и Rows.Count 5 (в Excel было бы 1048576).
ok(get(3, 2) === '30', `целый столбец: ${get(3, 2)}`);
ok(get(5, 2) === '5' && get(5, 4) === '7', `массив разливается: ${get(5, 2)} ${get(5, 4)}`);
set(1, 1, '50');
ok(get(1, 2) === '100' && get(4, 2) === '101' && get(2, 2) === '50-б-4', `пересчёт после правки: ${get(1, 2)} ${get(2, 2)}`);
set(7, 2, '=Окно()'); set(8, 2, '=Пиши(1)');
ok(/VALUE|ЗНАЧ/.test(get(7, 2)) && /VALUE|ЗНАЧ/.test(get(8, 2)) && get(1, 1) === '50', `окна и запись запрещены: ${get(7, 2)} ${get(8, 2)}`);
// Чтение ячеек, не переданных аргументами (как в Excel).
m.newSheet();
m.renameSheet(1, 'Курсы');
m.setSelectedSheet(0);
m.setUserInput(1, 1, 1, '95');
set(1, 6, '2');
set(1, 3, '=Курс(10)'); set(2, 3, '=КурсВсегда(10)'); set(3, 3, '=СДругогоЛиста()'); set(4, 3, '=Слева()'); set(5, 3, '=Выше(A2)');
ok(get(1, 3) === '20' && get(2, 3) === '20', `Range и Cells: ${get(1, 3)} ${get(2, 3)}`);
ok(get(3, 3) === '95', `другой лист: ${get(3, 3)}`);
ok(get(4, 3) === get(4, 2), `Application.Caller: ${get(4, 3)} ${get(4, 2)}`);
ok(get(5, 3) === '50', `Offset от аргумента: ${get(5, 3)}`);
set(1, 6, '3');
ok(get(2, 3) === '30', `с Volatile пересчитывает: ${get(2, 3)}`);
// Без Volatile правка ячейки, не переданной аргументом, формулу не пересчитывает (как в Excel).
const plain = new Model('b', 'ru', 'Europe/Moscow', 'ru');
plain.setUserFunctions(names.map((f) => f.name), handler);
plain.setUserInput(0, 1, 6, '2'); plain.setUserInput(0, 1, 3, '=Курс(10)'); plain.setUserInput(0, 1, 6, '3');
ok(plain.getFormattedCellValue(0, 1, 3) === '20', `без Volatile: ${plain.getFormattedCellValue(0, 1, 3)}`);
// Чтение ячейки, где ещё не посчитана другая функция.
set(1, 8, '=Двойное(7)'); set(1, 9, '=Вложенная(1)');
ok(get(1, 9) === '15', `вложенный расчёт: ${get(1, 9)}`);
set(7, 3, '=Вид(A1)');
ok(get(7, 3) === 'Range 2 False True 51 50', `ссылка на ячейку как аргумент: ${get(7, 3)}`);
set(9, 2, '=Долго()');
ok(/слишком долго/.test(disabled), `бесконечный цикл отключает функции: ${disabled}`);
ok(get(1, 2) === '100', `прежние значения остаются: ${get(1, 2)}`);
m.setUserFunctions([], () => undefined);
set(10, 2, '=Двойное(1)');
ok(/NAME|ИМЯ/.test(get(10, 2)), `отключено: ${get(10, 2)}`);

// Скорость: 10 000 вызовов.
const big = new Model('b', 'ru', 'Europe/Moscow', 'ru');
const fast = udfHandler(project, names, ',');
big.pauseEvaluation();
for (let r = 1; r <= 10000; r++) { big.setUserInput(0, r, 1, String(r)); big.setUserInput(0, r, 2, `=Двойное(A${r})`); }
big.resumeEvaluation();
let t = performance.now();
big.setUserFunctions(names.map((f) => f.name), fast);
const full = performance.now() - t;
t = performance.now();
big.setUserInput(0, 5, 1, '7');
const one = performance.now() - t;
ok(big.getFormattedCellValue(0, 10000, 2) === '20000' && big.getFormattedCellValue(0, 5, 2) === '14', 'большая книга посчитана');
console.log(`10 000 функций: полный пересчёт ${full.toFixed(0)} мс, правка одной ячейки ${one.toFixed(0)} мс`);
// Целый столбец аргументом: 100 формул по 10 000 строк.
big.pauseEvaluation();
for (let r = 1; r <= 100; r++) big.setUserInput(0, r, 4, '=Сумма(A:A)');
big.resumeEvaluation();
t = performance.now();
big.evaluate();
big.setUserInput(0, 6, 1, '8');
console.log(`100 функций по целому столбцу (10 000 строк): ${(performance.now() - t).toFixed(0)} мс`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
