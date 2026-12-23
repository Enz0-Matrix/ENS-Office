// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: пошаговое исполнение: остановки, точки останова, обход и выход, переменные.
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const code = `Dim общий
Sub T()
    Dim i As Long, s
    For i = 1 To 2
        s = s & Twice(i)
    Next
    общий = s
End Sub
Function Twice(n)
    Dim r
    r = n * 2
    Twice = r
End Function`;

/** Пройти макрос, отвечая командами по списку (после конца списка — continue). */
function trace(commands, { mode = 'into', marks = [] } = {}) {
  const it = new Interpreter([parseModule(code, 'M')]);
  it.debugger = { mode, breakpoints: new Set(marks.map((n) => `m:${n}`)) };
  const stops = [];
  const gen = it.run('T');
  let step = gen.next();
  let k = 0;
  while (!step.done) {
    if (step.value.type === 'debug') { stops.push(step.value); step = gen.next(commands[k++] ?? 'continue'); }
    else step = gen.next(undefined);
  }
  return stops;
}
const lines = (s) => s.map((x) => x.line).join();

const check = (commands, want, what) => { const got = lines(trace(commands)); ok(got.startsWith(want), `${what}: ${got}`); };
check(['into', 'into', 'into', 'into', 'into'], '4,5,11,12,5,11', 'с заходом');
check(['into', 'over', 'over', 'over'], '4,5,5,7', 'с обходом');
check(['into', 'into', 'out'], '4,5,11,5', 'выход из процедуры');
const bp = trace([], { mode: 'continue', marks: [11] });
ok(lines(bp) === '11,11' && bp[0].proc === 'Twice' && bp[0].depth === 2, `точка останова на каждом проходе: ${lines(bp)}`);
const vars = Object.fromEntries(trace([], { mode: 'continue', marks: [7] })[0].locals.map((v) => [v.name, v.value]));
ok(vars.i === '3' && vars.s === '"24"' && vars['общий'] === 'Empty', `переменные: ${JSON.stringify(vars)}`);
try { trace(['stop']); ok(false, 'остановка'); } catch (e) { ok(e.reason === 'cancel', e.message); }
ok(lines(trace([], { mode: 'continue' })) === '', 'без точек останова не останавливается');
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
