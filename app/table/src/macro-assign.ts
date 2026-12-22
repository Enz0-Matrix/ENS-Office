// SPDX-License-Identifier: AGPL-3.0-or-later
// «Назначить макрос» фигуре (кнопке на листе), как в Excel: значение хранится в файле как «[0]!Макрос1».
import type { Model } from './engine';
import { listMacros, type MacroRef } from './macro-run';
import { readModules } from './macro-viewer';

/** Макрос по записи файла: «[0]!Имя», «[0]!Модуль.Имя», «Книга.xlsm!Имя». */
export function findAssigned(macros: MacroRef[], assigned: string): MacroRef | null {
  const want = assigned.replace(/^.*!/, '').trim().toLowerCase();
  if (!want) return null;
  return macros.find((m) => `${m.module}.${m.name}`.toLowerCase() === want) ?? macros.find((m) => m.name.toLowerCase() === want) ?? null;
}

export function openAssignMacro(m: Model, current: string, focus: () => void, apply: (value: string) => void): void {
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; overlay.replaceChildren(); focus(); };
  const macros = listMacros(readModules(m).modules);
  const chosen = findAssigned(macros, current);
  const box = document.createElement('div');
  box.className = 'modal small macro-assign';
  const h = document.createElement('h2');
  h.textContent = 'Назначить макрос';
  const select = document.createElement('select');
  select.id = 'macro-assign-pick';
  select.size = 8;
  select.style.width = '100%';
  select.append(Object.assign(document.createElement('option'), { value: '', textContent: '(без макроса)' }));
  macros.forEach((x) => {
    const count = macros.filter((y) => y.name === x.name).length;
    // Одинаковые имена различаются модулем, уникальные записываются просто именем, как в Excel.
    const value = `[0]!${count > 1 ? `${x.module}.` : ''}${x.name}`;
    select.append(Object.assign(document.createElement('option'), { value, textContent: `${x.module}.${x.name}`, selected: x === chosen }));
  });
  const note = document.createElement('p');
  note.textContent = macros.length
    ? 'Щелчок по фигуре запустит макрос (если макросы разрешены). Чтобы выделить фигуру, щёлкните с Ctrl. В файле .xlsx без макросов назначение не действует.'
    : 'В этой книге нет макросов, которые можно назначить.';
  const row = document.createElement('div');
  row.className = 'modal-actions';
  const cancel = Object.assign(document.createElement('button'), { textContent: 'Отмена', type: 'button' });
  cancel.addEventListener('click', close);
  const ok = Object.assign(document.createElement('button'), { textContent: 'ОК', type: 'button', className: 'primary' });
  ok.id = 'macro-assign-ok';
  ok.addEventListener('click', () => { const v = select.value; close(); apply(v); });
  row.append(cancel, ok);
  box.append(h, note, select, row);
  overlay.replaceChildren(box);
  overlay.hidden = false;
  overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  select.focus();
}
