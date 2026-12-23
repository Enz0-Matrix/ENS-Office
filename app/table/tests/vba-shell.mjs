// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: Shell из макроса только с разрешения на каждый запуск. Запуск: node tests/vba-shell.mjs
import { ProgramAccess } from '../src/macro-shell.ts';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

async function shell(body, answers, { desktop = true, rule = 'ask', broken = false } = {}) {
  const asked = [];
  const started = [];
  const access = new ProgramAccess({
    desktop, policy: () => ({ shell: rule }),
    ask: async (c) => { asked.push(c); return answers.shift() ?? false; },
    run: async (c) => { if (broken) throw new Error('нет'); started.push(c); return 100 + started.length; },
  });
  const out = [];
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], { print: (t) => out.push(t) });
  const gen = it.run('T');
  let step = gen.next();
  let error = 0;
  try {
    while (!step.done) step = gen.next(step.value.type === 'run' ? await access.handle(step.value.command) : 1);
  } catch (e) { error = e.number; }
  return { asked, started, out, error };
}

let r = await shell('x = Shell("notepad.exe ""C:\\a b.txt""", vbNormalFocus)\nDebug.Print x\nShell "calc"', [true, true]);
ok(r.out[0] === '101' && r.asked.join('|') === 'notepad.exe "C:\\a b.txt"|calc' && r.started.length === 2, `запуск: ${r.asked} ${r.out} ${r.error}`);
r = await shell('On Error Resume Next\nFor i = 1 To 5\nShell "calc"\nNext', [false, true]);
ok(r.asked.length === 1 && !r.started.length, `после отказа не спрашиваем: ${r.asked.length}`);
r = await shell('Shell "calc"', [false]);
ok(r.error === 70, `отказ: ${r.error}`);
for (const [o, body, code] of [[{ rule: 'deny' }, 'Shell "calc"', 70], [{ desktop: false }, 'Shell "calc"', 429], [{}, 'Shell ""', 5], [{}, 'Shell "a" & ChrW(8238) & "txt.exe"', 5]]) {
  r = await shell(body, [true], o);
  ok(r.error === code && !r.asked.length && !r.started.length, `${body}: ${r.error}, ожидалась ${code}`);
}
r = await shell('Shell "calc"', [true], { rule: 'allow' });
ok(r.asked.length === 1, 'политика allow вопрос не отменяет');
r = await shell('Shell "calc"', [true], { broken: true });
ok(r.error === 53, `не запустилась: ${r.error}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
