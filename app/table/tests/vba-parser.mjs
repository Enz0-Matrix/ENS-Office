// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.1: разбор VBA. Запуск: в app/table — node tests/vba-parser.mjs (Node 22.18+, без браузера).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseExpression, parseModule } from '../../shared/src/vba/parser.ts';
import { tokenize, VbaSyntaxError } from '../../shared/src/vba/lexer.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const dir = fileURLToPath(new URL('./macros/samples/', import.meta.url));
for (const f of readdirSync(dir).sort()) {
  try {
    const m = parseModule(readFileSync(dir + f, 'utf8'), f);
    ok(m.procedures.length > 0, `${f}: есть процедуры`);
  } catch (e) { ok(false, `${f}: ${e.message}`); }
}

/** Дерево выражения в скобочной записи. */
const show = (e) => {
  if (!e) return '_';
  switch (e.k) {
    case 'num': return String(e.v);
    case 'str': return `"${e.v}"`;
    case 'name': return e.name;
    case 'bool': return String(e.v);
    case 'const': return e.v;
    case 'member': return `${e.obj ? show(e.obj) : ''}.${e.name}`;
    case 'call': return `${show(e.fn)}(${e.args.map((a) => (a.name ? `${a.name}:=` : '') + show(a.value)).join(',')})`;
    case 'un': return `(${e.op} ${show(e.x)})`;
    case 'bin': return e.op === 'paren' ? `[${show(e.a)}]` : `(${show(e.a)} ${e.op} ${show(e.b)})`;
    default: return e.k;
  }
};
const expr = (src, want) => { let got; try { got = show(parseExpression(src)); } catch (e) { got = e.message; } ok(got === want, `${src} → ${got}, ожидалось ${want}`); };

expr('1 + 2 * 3', '(1 + (2 * 3))');
expr('-2 ^ 2', '(- (2 ^ 2))');
expr('2 ^ -1', '(2 ^ (- 1))');
expr('a & b = c', '((a & b) = c)');
expr('Not a = 1 And b', '((not (a = 1)) and b)');
expr('a Or b And c', '(a or (b and c))');
expr('10 \\ 3 Mod 2', '((10 \\ 3) mod 2)');
expr('x Mod y * 2', '(x mod (y * 2))');
expr('(1 + 2) * 3', '([(1 + 2)] * 3)');
expr('Cells(i, 1).Value', 'Cells(i,1).Value');
expr('f(a, , c)', 'f(a,_,c)');
expr('Find(What:="x", LookAt:=xlPart)', 'Find(What:="x",LookAt:=xlPart)');
expr('"он сказал ""да"""', '"он сказал "да""');
expr('&HFF', '255');
expr('&HFFFF', '-1');
expr('1.5E2', '150');
expr('.Value + 1', '(.Value + 1)');

const stmt = (body) => parseModule(`Sub T()\n${body}\nEnd Sub`).procedures[0].body;
const one = (body) => stmt(body)[0];

ok(one('MsgBox "a", vbYesNo').args.length === 2, 'вызов без скобок');
ok(one('MsgBox("a")').args.length === 1, 'вызов в скобках');
ok(show(one('MsgBox (a) & b').args[0].value) === '([a] & b)', '«MsgBox (a) & b»: один аргумент');
ok(one('Call Foo(1, 2)').args.length === 2, 'Call');
ok(one('x = 1').k === 'assign' && !one('x = 1').set && one('Set x = y').set, 'присваивание и Set');
ok(one('a(2) = 3').k === 'assign', 'присваивание элементу');
ok(one('src.Close SaveChanges:=False').args[0].name === 'SaveChanges', 'именованный аргумент без скобок');
ok(one('If a Then b = 1: c = 2 Else d = 3').branches[0].body.length === 2, 'If в одну строку');
ok(one('If a Then\nb\nElseIf c Then\nd\nElse\ne\nEnd If').branches.length === 2, 'блочный If');
ok(one('For i = 1 To 10 Step 2\nFor j = 1 To 3\nx = j\nNext j, i').body[0].k === 'for', 'Next j, i');
ok(one('Do While a\nLoop').post === false && one('Do\nLoop Until a').post === true, 'циклы Do');
ok(one('Select Case x\nCase 1, 2\nCase 3 To 5\nCase Is > 7\nCase Else\ny = 1\nEnd Select').cases.length === 3, 'Select Case');
ok(one('With r.Font\n.Bold = True\nEnd With').body[0].target.obj === null, 'With');
ok(stmt('On Error GoTo Fail\nExit Sub\nFail:\nResume Next').map((s) => s.k).join() === 'onerror,exit,label,resume', 'обработка ошибок');
ok(stmt('a = 1 _\n  + 2\nDebug.Print a; b, c').map((s) => s.k).join() === 'assign,print', 'продолжение строки и Debug.Print');
ok(stmt("Rem комментарий\nx = 1 ' ещё\n").length === 1, 'комментарии');
ok(one('Open "f.txt" For Input As #1').k === 'fopen' && one('Open "f.bin" For Binary As #1').k === 'unsupported', 'файловые операторы: текстовые разбираются, двоичные помечаются');
ok(parseModule('Private Declare PtrSafe Function GetTickCount Lib "kernel32" () As Long\nSub A()\nEnd Sub').declares[0].name === 'GetTickCount', 'Declare отмечается');
ok(parseModule('Function Сумма(ByVal a As Double, Optional b = 2) As Double\nСумма = a + b\nEnd Function').procedures[0].params[1].optional, 'русские имена и Optional');
ok(tokenize('x$ = "a" & y&').filter((t) => t.suffix).map((t) => t.suffix).join('') === '$&', 'суффиксы типов');

const fail = (src, line) => {
  try { parseModule(src); ok(false, `нет ошибки: ${src}`); }
  catch (e) { ok(e instanceof VbaSyntaxError && e.line === line, `ошибка в строке ${line}: ${e.message}`); }
};
fail('Sub A()\nx = \nEnd Sub', 2);
fail('Sub A()\nIf 1 Then\nEnd Sub', 3);
fail('Sub A()\nx = "abc\nEnd Sub', 2);
fail('x = 1', 1);

// Служебные строки Excel внутри процедур: сочетание клавиш и описание.
const rec = parseModule('Attribute VB_Name = "Module1"\nSub Макрос1()\nAttribute Макрос1.VB_Description = "Сумма"\nAttribute Макрос1.VB_ProcData.VB_Invoke_Func = "q\\n14"\n    x = 1\nEnd Sub').procedures[0];
ok(rec.hotkey === 'q' && rec.description === 'Сумма' && rec.body.length === 1, `Attribute в процедуре: ${rec.hotkey} ${rec.description} ${rec.body.length}`);
ok(parseModule('Sub A()\nAttribute A.VB_ProcData.VB_Invoke_Func = "K\\n14"\nEnd Sub').procedures[0].hotkey === 'K', 'Ctrl+Shift');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
