// SPDX-License-Identifier: AGPL-3.0-or-later
// Орфография в ENS-Text: связывает общую проверку (app/shared/src/proof) с редакторами ProseMirror —
// основным текстом, колонтитулом и сноской. Замена слова — обычная правка с отменой.

import type { EditorView } from 'prosemirror-view';
import {
  misspelledAt, misspelledWords, proofEnabled, schedule, setProofEnabled, skipWord, startProof, suggestions, type Misspelled,
} from '../../shared/src/proof/proof';
import { isKnownWord } from '../../shared/src/proof/userdict';

const views = new Set<EditorView>();
const viewOf = (m: Misspelled) => [...views].find((v) => v.dom.isConnected && v.dom.contains(m.range.startContainer));

/** Атрибуты области ввода: пока работает наша проверка, проверка браузера выключена (иначе два подчёркивания). */
export const spellAttributes = (label: string) => (): Record<string, string> => ({ spellcheck: proofEnabled() ? 'false' : 'true', lang: 'ru', 'aria-label': label });

/** Редактор, в котором проверять орфографию. */
export function proofView(view: EditorView): void {
  views.add(view);
  schedule();
}

export function initSpelling(): void {
  startProof({
    roots: () => {
      for (const v of views) if (!v.dom.isConnected) views.delete(v);
      return [...views].map((v) => v.dom);
    },
    ignored: isKnownWord,
  });
}

export function toggleSpelling(): void {
  setProofEnabled(!proofEnabled());
  for (const v of views) v.setProps({});
}

/** Ошибка под точкой экрана вместе с редактором, где она. */
export function spellingAt(x: number, y: number): { miss: Misspelled; view: EditorView; replace: (s: string) => void } | null {
  const miss = misspelledAt(x, y);
  const view = miss && viewOf(miss);
  if (!miss || !view) return null;
  const from = view.posAtDOM(miss.range.startContainer, miss.range.startOffset);
  const to = view.posAtDOM(miss.range.endContainer, miss.range.endOffset);
  const before = view.state.doc.textBetween(from, to);
  return {
    miss,
    view,
    replace: (s) => {
      // Текст мог измениться, пока меню было открыто: тогда ничего не заменяем.
      if (view.state.doc.content.size < to || view.state.doc.textBetween(from, to) !== before) return;
      view.dispatch(view.state.tr.insertText(s, from, to).scrollIntoView());
      view.focus();
      schedule(0);
    },
  };
}

export { misspelledWords, proofEnabled, skipWord, suggestions };
