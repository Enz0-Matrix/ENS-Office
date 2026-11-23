// SPDX-License-Identifier: AGPL-3.0-or-later
// «У. Болт» и пасхалки в ENS-Text. Сам помощник и пасхалки — общие (app/shared/src/bolt.ts, eggs.ts), здесь — что
// они делают в тексте: Болт замечает мелкие огрехи набора в абзаце с курсором (двойной пробел, пробел перед
// запятой, дефис вместо тире, прямые кавычки), «=ENS()» и Enter в пустом абзаце — версия и благодарность.

import { Plugin } from 'prosemirror-state';
import { boltComplain, configureBolt } from '../../shared/src/bolt';
import { ensMessage, isEnsEgg } from '../../shared/src/eggs';
import { toast } from './ui';

configureBolt({
  idle: [
    'Я просто болт. Но даже мне видно, что этот абзац можно сократить вдвое.',
    'Ctrl+Z — лучшая функция Word. И ENS-Text.',
    'Люди — это страшно. Текст — нет. Особенно с оглавлением.',
  ],
});

/** Огрехи набора: первое найденное в абзаце — подсказка Болта. */
const SLIPS: [RegExp, string][] = [
  [/\S {2,}\S/, 'Два пробела подряд. Выравнивать текст пробелами — это не выравнивание, это надежда.'],
  [/\s[,.;:!?](?!\.)/, 'Пробел перед знаком препинания. Знак должен стоять вплотную к слову.'],
  [/\S - \S/, 'Дефис между словами. Там нужно тире: «—» (вкладка «Вставка» → «Символ» или Типограф).'],
  [/"[^"]*"/, 'Прямые кавычки "так". В русском тексте — «ёлочки». Типограф в «Параметрах» сделает это сам.'],
];

/** Подсказка Болта для текста абзаца или null, если придраться не к чему. */
export function slipOf(text: string): string | null {
  return SLIPS.find(([re]) => re.test(text))?.[1] ?? null;
}

/** Болт смотрит на абзац с курсором; =ENS() и Enter — пасхалка вместо нового абзаца. */
export const boltTextPlugin = new Plugin({
  props: {
    handleKeyDown(view, e) {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
      const { $from, empty } = view.state.selection;
      if (!empty || !$from.parent.isTextblock || !isEnsEgg($from.parent.textContent)) return false;
      // Набранное «=ENS()» убираем: пасхалка не оставляет следов в документе.
      view.dispatch(view.state.tr.delete($from.start(), $from.end()).setMeta('addToHistory', false));
      toast(ensMessage());
      return true;
    },
  },
  view: () => ({
    update(view, prev) {
      if (prev && prev.selection.eq(view.state.selection) && prev.doc.eq(view.state.doc)) return;
      const { $from } = view.state.selection;
      if (!$from.parent.isTextblock) return;
      // Ключ — начало абзаца: пока курсор в том же абзаце, Болт не повторяется.
      boltComplain(`p:${$from.start()}`, slipOf($from.parent.textContent));
    },
  }),
});
