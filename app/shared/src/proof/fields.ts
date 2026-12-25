// SPDX-License-Identifier: AGPL-3.0-or-later
// Варианты замены по правому щелчку в полях ввода и простых редактируемых областях (без ProseMirror).

import { setInputMenuExtra, showItemsMenu, textField, type ExtraItem } from '../input-menu';
import { misspelledAt, replaceWord, skipWord, suggestions, type Misspelled } from './proof';
import { addToUserDict } from './userdict';

export async function spellChoices(m: Misspelled, replace: (s: string) => void = (s) => replaceWord(m, s)): Promise<ExtraItem[]> {
  const list = await suggestions(m).catch(() => []);
  if (m.hint) return [[`${m.hint.message}: ${list[0]}`, () => replace(list[0])], ['Пропустить', () => skipWord(m.word, m.hint!.key)]];
  return [
    ...list.map((s): ExtraItem => [s, () => replace(s)]),
    ['Пропустить слово', () => skipWord(m.word)],
    [`Добавить «${m.word}» в словарь`, () => addToUserDict(m.word)],
  ];
}

export function initFieldSpelling(): void {
  setInputMenuExtra((field, x, y) => {
    const m = misspelledAt(x, y);
    return m?.field === field ? spellChoices(m) : null;
  });
  // Редактируемая область без своего меню (подпись письма): у ProseMirror меню строит сам редактор.
  document.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || textField(e.target) || (e.target as Element).closest('.ProseMirror')) return;
    const m = misspelledAt(e.clientX, e.clientY);
    if (!m || m.field) return;
    e.preventDefault();
    void spellChoices(m).then((items) => showItemsMenu(items, e.clientX, e.clientY));
  });
}
