// SPDX-License-Identifier: AGPL-3.0-or-later
// Орфография в ENS-Slides: надпись, которую сейчас правят (ProseMirror), и заметки докладчика.

import type { EditorView } from 'prosemirror-view';
import { initFieldSpelling, spellChoices } from '../../shared/src/proof/fields';
import { misspelledAt, misspelledWords, proofEnabled, schedule, setProofEnabled, startProof } from '../../shared/src/proof/proof';
import { isKnownWord } from '../../shared/src/proof/userdict';
import type { MenuItem } from './popmenu';

export function initSpelling(view: () => EditorView | undefined): void {
  startProof({
    roots: () => [view()?.dom, document.getElementById('notes')].filter((x): x is HTMLElement => !!x),
    ignored: isKnownWord,
  });
  initFieldSpelling();
}

export function toggleSpelling(view: EditorView | undefined): void {
  setProofEnabled(!proofEnabled());
  view?.setProps({});
}

/** Пункты меню для подчёркнутого слова в надписи (пусто — слова с ошибкой под указателем нет). */
export async function spellMenu(view: EditorView | undefined, x: number, y: number): Promise<MenuItem[]> {
  const miss = misspelledAt(x, y);
  if (!miss || miss.field || !view?.dom.contains(miss.range.startContainer)) return [];
  const from = view.posAtDOM(miss.range.startContainer, miss.range.startOffset);
  const to = view.posAtDOM(miss.range.endContainer, miss.range.endOffset);
  const before = view.state.doc.textBetween(from, to);
  const choices = await spellChoices(miss, (s) => {
    if (view.isDestroyed || view.state.doc.content.size < to || view.state.doc.textBetween(from, to) !== before) return;
    view.dispatch(view.state.tr.insertText(s, from, to));
    view.focus();
    schedule(0);
  });
  return [...choices.map(([label, run]) => ({ label, run })), '-'];
}

export { misspelledWords, proofEnabled };
