// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: поведение форм без окна. Окно изображает функция, которая отвечает на запросы `form`.
// Запуск: в app/table — node tests/vba-userform.mjs
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const control = (type, name, extra = {}) => ({ type, name, left: 0, top: 0, width: 60, height: 18, tabIndex: 0, visible: true, enabled: true, locked: false, multiline: false, ...extra });
const def = {
  name: 'frmIn', caption: 'Вход', width: 200, height: 100,
  controls: [
    control('TextBox', 'txtName'), control('CheckBox', 'chkShow', { caption: 'Показать' }), control('ListBox', 'lst'), control('Label', 'lblInfo', { caption: '' }),
    control('Frame', 'fr', { children: [control('OptionButton', 'optA'), control('OptionButton', 'optB')] }),
    control('SpinButton', 'spin', { min: 0, max: 3 }), control('CommandButton', 'cmdOk', { caption: 'OK' }),
  ],
};
const formCode = `
Private clicks As Long

Private Sub UserForm_Initialize()
    lst.AddItem "Болт"
    lst.AddItem "Гайка"
    txtName = "Иванов"
    Caption = Caption & "!"
    Me.optA.Value = True
End Sub
Private Sub txtName_Change()
    lblInfo.Caption = "Длина " & Len(txtName.Text)
End Sub
Private Sub chkShow_Click()
    clicks = clicks + 1
    spin.Value = 10
End Sub
Private Sub optB_Click()
    result = result & "B;"
End Sub
Private Sub cmdOk_Click()
    result = result & txtName.Value & ";" & lst.Value & ";" & clicks & ";" & spin.Value & ";" & optA.Value
    Me.Hide
End Sub
Public Function Info() As String
    Info = lblInfo.Caption
End Function
Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
    If clicks = 0 Then Cancel = True
    result = result & "close" & CloseMode & ";"
End Sub
Private Sub UserForm_Terminate()
    result = result & "end;"
End Sub
`;
const main = `
Public result As String
Sub Main()
    frmIn.Show
    result = result & "|" & frmIn.txtName.Text & "|" & frmIn.Info & "|" & frmIn.Controls("optB").Value
    Unload frmIn
End Sub
Function Out() As String
    Main
    Out = result
End Function
`;

/** Прогнать `Out`, отвечая на каждый показ формы очередным действием. */
function run(actions) {
  const it = new Interpreter([parseModule(main, 'M'), parseModule(formCode, 'frmIn')], { forms: [def], locale: { decimal: ',' } });
  const gen = it.run('Out');
  let step = gen.next();
  const seen = [];
  while (!step.done) {
    const q = step.value;
    let answer;
    if (q.type === 'form') {
      const form = q.form;
      seen.push(`${form.caption}|${form.byName.get('lblinfo').caption}`);
      const next = actions.shift();
      answer = next ? next(form) : undefined;
    }
    step = gen.next(answer);
  }
  return { result: step.value, seen };
}

const set = (name, value) => (form) => { form.byName.get(name).setValue(value, { decimal: ',' }); return { control: name, event: '' }; };
const click = (name) => () => ({ control: name, event: 'Click' });

let r = run([set('txtname', 'Петров'), set('chkshow', true), set('optb', true), (f) => { f.byName.get('lst').select(1); return { control: 'lst', event: '' }; }, click('cmdok')]);
ok(r.seen[0] === 'Вход!|Длина 6', `Initialize и Change: ${r.seen[0]}`);
ok(r.seen[1] === 'Вход!|Длина 6' && r.seen.length === 5, `ввод имени: ${r.seen.join(' / ')}`);
ok(r.result === 'B;Петров;Гайка;1;3;False|Петров|Длина 6|Trueend;', `итог: ${r.result}`);

r = run([() => undefined, set('chkshow', true), () => ({ control: '', event: 'close' })]);
ok(r.seen.length === 3 && r.result.startsWith('close0;close0;end;'), `крестик: отмена, затем закрытие (${r.seen.length}) ${r.result}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
