// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.2: исполнитель языка VBA. Запуск: в app/table — node tests/vba-runtime.mjs (без браузера).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseModule } from '../src/vba/parser.ts';
import { Interpreter, VbaStop, drive } from '../src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const out = [];
const host = { print: (t) => out.push(t), now: () => 46000.5 };
/** Выполнить тело функции F и вернуть значение. */
function run(body, extra = '', opts = {}) {
  const m = parseModule(`${extra}\nFunction F()\n${body}\nEnd Function`, 'T');
  return drive(new Interpreter([m], host, opts.limits).run('F'), opts.answer);
}
const eq = (body, want, extra) => {
  let got;
  try { got = run(body, extra); } catch (e) { got = `ОШИБКА ${e.number ?? ''} ${e.message}`; }
  const same = got === want || (typeof want === 'number' && Math.abs(got - want) < 1e-9);
  ok(same, `${body.replace(/\n/g, ' : ')} → ${JSON.stringify(got)}, ожидалось ${JSON.stringify(want)}`);
};
const throws = (body, number, extra) => {
  try { run(body, extra); ok(false, `нет ошибки ${number}: ${body}`); }
  catch (e) { ok(e.number === number, `${body.replace(/\n/g, ' : ')}: ошибка ${e.number} ${e.message}, ожидалась ${number}`); }
};

// Арифметика и типы
// Запрещённое действие сообщается, даже если макрос проглатывает ошибку.
{
  const told = [];
  const m = parseModule('Function F()\nOn Error Resume Next\nSet w = CreateObject("Word.Application")\nShell "calc"\nF = 1\nEnd Function', 'T');
  ok(drive(new Interpreter([m], { refused: (x) => told.push(x) }).run('F')) === 1 && told.join() === 'Word.Application,Shell', `о запрете сообщено: ${told}`);
}
eq('Dim c As Цвет, n As Long\nc = Синий\nn = Цвет.Зелёный\nF = c & n & Красный', '1110', 'Private Enum Цвет\n  Красный\n  [Зелёный]\n\n  Синий = 11 \' комментарий\nEnd Enum');
eq('On Local Error Resume Next\nF = 1 / 0\nF = 7', 7);
eq('Dim a As New Collection, b As New Collection, c As New Collection\nWith a\nWith b\n.Add 1\nEnd With\n.Add 2\nEnd With\nF = a.Count & b.Count', '11');
eq('Dim a As VbMsgBoxResult\na = vbYes\nF = a', 6);
eq('F = 1 + 2 * 3', 7);
eq('F = 7 \\ 2', 3);
eq('F = -7 Mod 3', -1);
eq('F = 2.5 \\ 1', 2);
eq('F = CInt(2.5) & CInt(3.5)', '24');
eq('F = "a" & 1 & True', 'a1True');
eq('F = "2" + "3"', '23');
eq('F = "2" + 3', 5);
eq('Dim i As Integer\ni = 3.7\nF = i', 4);
throws('Dim i As Integer\ni = 40000', 6);
throws('F = 1 / 0', 11);
throws('F = "x" * 2', 13);
eq('F = 10 > 9 And Not False', true);
eq('F = "abc" Like "a?c"', true);
eq('F = "ab1" Like "[a-c][a-c]#"', true);
eq('Dim v\nF = IsEmpty(v)', true);
eq('F = Null & "x"', 'x');
// Строки и даты
eq('F = UCase(Left("привет", 3)) & Mid("привет", 4) & Len("ёж")', 'ПРИвет2');
eq('F = InStr("abcabc", "b") & InStrRev("abcabc", "b") & InStr(3, "abcabc", "b")', '255');
eq('F = Replace("a-b-c", "-", "+")', 'a+b+c');
eq('F = Trim("  x  ") & "|"', 'x|');
eq('Dim p\np = Split("a;b;c", ";")\nF = UBound(p) & Join(p, "/")', '2a/b/c');
eq('F = Format(1234.567, "#,##0.00")', '1,234.57');
eq('F = Format(0.257, "0.0%")', '25.7%');
eq('F = Format(DateSerial(2026, 3, 5), "dd.mm.yyyy")', '05.03.2026');
eq('F = Format(#3/5/2026 14:07:00#, "yyyy-mm-dd hh:nn")', '2026-03-05 14:07');
eq('F = DateDiff("d", #1/1/2026#, #2/1/2026#)', 31);
eq('F = Month(DateAdd("m", 1, #1/31/2026#)) & "." & Day(DateAdd("m", 1, #1/31/2026#))', '2.28');
eq('F = Val("12.5 кг") + CDbl("3")', 15.5);
eq('F = Asc(Chr(192))', 192);
eq('F = Round(2.5) + Round(3.5) + Int(-1.5) + Fix(-1.5)', 3);
// Управление
eq('Dim s, i\nFor i = 1 To 10\ns = s + i\nNext i\nF = s', 55);
eq('Dim s, i\nFor i = 10 To 1 Step -3\ns = s & i & ";"\nNext\nF = s', '10;7;4;1;');
eq('Dim i\ni = 0\nDo While i < 5\ni = i + 1\nLoop\nDo\ni = i + 10\nLoop Until i > 30\nF = i', 35);
eq('Dim i\nFor i = 1 To 100\nIf i = 4 Then Exit For\nNext\nF = i', 4);
eq('Dim s, x\nFor Each x In Array(1, 2, 3)\ns = s & x\nNext\nF = s', '123');
eq('Dim s, i\nFor i = 1 To 6\nSelect Case i\nCase 1, 2\ns = s & "a"\nCase 3 To 4\ns = s & "b"\nCase Is > 5\ns = s & "c"\nCase Else\ns = s & "d"\nEnd Select\nNext\nF = s', 'aabbdc');
eq('Dim s, i, j\nFor i = 1 To 3\nFor j = 1 To 3\nIf j = 2 Then Exit For\ns = s & i\nNext j, i\nF = s', '123');
eq('GoTo L\nF = 1\nExit Function\nL:\nF = 2', 2);
// Массивы, коллекции, словари
eq('Dim a(1 To 3) As Long, i\nFor i = 1 To 3\na(i) = i * i\nNext\nF = a(3) + LBound(a)', 10);
throws('Dim a(3)\nF = a(4)', 9);
eq('Dim a() As String\nReDim a(0)\na(0) = "x"\nReDim Preserve a(2)\nF = a(0) & UBound(a)', 'x2');
eq('Dim m(2, 2)\nm(1, 2) = 5\nF = m(1, 2) + m(0, 0)', 5);
eq('Dim c As New Collection\nc.Add "a"\nc.Add "b", "k"\nF = c.Count & c(1) & c("k")', '2ab');
eq('Dim d, k, s\nSet d = CreateObject("Scripting.Dictionary")\nd("x") = d("x") + 2\nd("y") = 1\nd("x") = d("x") + 1\nFor Each k In d.Keys\ns = s & k & d(k) & ";"\nNext\nF = s & d.Count & d.Exists("z")', 'x3;y1;2False');
// Процедуры
eq('F = Fact(5)', 120, 'Function Fact(n As Long) As Long\nIf n <= 1 Then Fact = 1 Else Fact = n * Fact(n - 1)\nEnd Function');
eq('Dim x\nx = 1\nBump x\nF = x', 2, 'Sub Bump(a)\na = a + 1\nEnd Sub');
eq('Dim x\nx = 1\nBump x\nF = x', 1, 'Sub Bump(ByVal a)\na = a + 1\nEnd Sub');
eq('F = Add(2) & "," & Add(2, 3) & "," & Add(b:=5, a:=1)', '3,5,6', 'Function Add(a, Optional b = 1)\nAdd = a + b\nEnd Function');
eq('Call Inc\nCall Inc\nF = n', 2, 'Dim n As Long\nSub Inc()\nn = n + 1\nEnd Sub');
eq('Inc\nInc\nF = Inc2()', 3, 'Sub Inc()\nStatic k\nk = k + 1\nEnd Sub\nFunction Inc2()\nStatic k\nk = 3\nInc2 = k\nEnd Function');
eq('F = K * 2', 20, 'Const K As Long = 10');
throws('x = 1', 91, 'Option Explicit');
throws('Stack', 28, 'Sub Stack()\nStack\nEnd Sub');
// Ошибки
eq('On Error GoTo H\nx = 1 / 0\nF = "нет"\nExit Function\nH:\nF = Err.Number & ":" & Err.Description', '11:Деление на ноль');
eq('On Error Resume Next\nx = 1 / 0\nF = Err.Number', 11);
eq('Dim s\nOn Error GoTo H\ns = "a"\nx = 1 / 0\ns = s & "c"\nF = s\nExit Function\nH:\ns = s & "b"\nResume Next', 'abc');
eq('Dim d\nd = 0\nOn Error GoTo H\nF = 10 / d\nExit Function\nH:\nd = 2\nResume', 5);
eq('On Error GoTo H\nFor i = 1 To 3\nIf i = 2 Then Err.Raise 513, , "своя"\ns = s & i\nNext\nF = s\nExit Function\nH:\ns = s & "!" & Err.Description\nResume Next', '1!своя23');
throws('On Error GoTo H\nx = 1 / 0\nH:\ny = 1 / 0', 11);
eq('On Error GoTo H\nBad\nF = "нет"\nExit Function\nH:\nF = "поймано " & Err.Number', 'поймано 11', 'Sub Bad()\nx = 1 / 0\nEnd Sub');
// Диалоги
ok(run('F = MsgBox("да?", vbYesNo) = vbYes', '', { answer: () => 6 }) === true, 'MsgBox возвращает ответ');
ok(run('F = InputBox("имя", "t", "Иван")', '', { answer: (r) => r.value + '!' }) === 'Иван!', 'InputBox');
// Безопасность
for (const bad of ['Shell "calc.exe"', 'Set o = CreateObject("Outlook.Application")', 'Set o = CreateObject("WScript.Shell")', 'Set o = CreateObject("Scripting.FileSystemObject")', 'x = Dir("c:\\")', 'Kill "a.txt"', 'x = Environ("PATH")']) throws(bad, 429);
throws('F = 1', 429, 'Private Declare Function GetTickCount Lib "kernel32" () As Long');
throws('Open "a" For Binary As #1', 438);
// Лимиты: бесконечный цикл и время
const stops = (body, extra, limits, reason) => {
  try { run(body, extra, { limits }); ok(false, `нет остановки: ${body}`); }
  catch (e) { ok(e instanceof VbaStop && e.reason === reason, `${reason}: ${e.message}`); }
};
stops('On Error Resume Next\nDo\nLoop', '', { maxSteps: 10000 }, 'steps');
stops('Do\nLoop', '', { maxMs: 50 }, 'time');
const it = new Interpreter([parseModule('Sub S()\nMsgBox 1\nDo\nLoop\nEnd Sub')], host);
const gen = it.run('S');
gen.next();
it.cancel();
try { gen.next(1); ok(false, 'кнопка «Остановить»'); } catch (e) { ok(e.reason === 'cancel', `остановка: ${e.message}`); }
throws('F = String(100000000, "x")', 14);
throws('Dim a(100000000)', 7);
// End останавливает весь макрос
eq('Stopper\nF = 1', undefined, 'Sub Stopper()\nEnd\nEnd Sub');

// Образцы без объектной модели
const dir = fileURLToPath(new URL('./macros/samples/', import.meta.url));
const udf = new Interpreter([parseModule(readFileSync(`${dir}16_udf.bas`, 'utf8'), 'Udf')], host);
const d = drive(udf.run('ВНачалоМесяца', [46100]));
ok(d?.serial === 46082, `образец UDF «ВНачалоМесяца»: ${d?.serial}`);
const eh = new Interpreter([parseModule(readFileSync(`${dir}12_error_handling.bas`, 'utf8'), 'E')], host);
ok(eh.macros().map((m) => m.name).join() === 'Safe', 'список макросов');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
