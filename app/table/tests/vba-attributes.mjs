// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, редактор: служебные строки Attribute скрыты при правке и возвращаются при сохранении.
import { mergeAttributes, visibleSource } from '../../shared/src/vba/attributes.ts';
import { parseModule } from '../../shared/src/vba/parser.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const original = 'Attribute VB_Name = "Module1"\nAttribute VB_Base = "0{000}"\nPublic n As Long\nAttribute n.VB_VarHelpID = -1\nSub Отчёт(a, _\n  b)\nAttribute Отчёт.VB_Description = "Отчёт"\nAttribute Отчёт.VB_ProcData.VB_Invoke_Func = "q\\n14"\n    x = 1\nEnd Sub\nSub Другой()\nAttribute Другой.VB_Description = "д"\nEnd Sub\n';
const shown = visibleSource(original);
ok(!/Attribute/.test(shown) && /Sub Отчёт/.test(shown), 'служебные строки скрыты');
ok(mergeAttributes(original, shown) === original, `без правок текст тот же:\n${mergeAttributes(original, shown)}`);
const edited = shown.replace('x = 1', 'x = 2').replace('Sub Другой()\nEnd Sub\n', 'Sub Новый()\nEnd Sub\n');
const merged = mergeAttributes(original, edited);
const [p, q] = parseModule(merged).procedures;
ok(p.hotkey === 'q' && p.description === 'Отчёт' && /x = 2/.test(merged), `сочетание и описание сохранены: ${p.hotkey}`);
ok(q.name === 'Новый' && !/Другой/.test(merged), 'строки удалённой процедуры пропадают');
ok(merged.startsWith('Attribute VB_Name = "Module1"\nAttribute VB_Base'), 'заголовок модуля на месте');
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
