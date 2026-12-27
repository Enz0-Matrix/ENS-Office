// SPDX-License-Identifier: AGPL-3.0-or-later
// Словарь ENS-Text: слова, которые проверка орфографии не должна подчёркивать (фамилии, термины, названия).
// Проверку делает сам браузер (WebView, Chromium), и добавить слово в его словарь со страницы нельзя. Поэтому слова
// из словаря оборачиваются декорацией с атрибутом spellcheck="false": браузер их не проверяет и не
// подчёркивает. Документ не меняется. Сам словарь и окно «Словарь» общие (shared/src/proof/userdict.ts).

import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { isKnownWord, onDictChange } from '../../shared/src/proof/userdict';

const key = new PluginKey<DecorationSet>('ens-dict');
const WORD = /[\p{L}][\p{L}\p{M}'’-]*/gu;

function collect(doc: PMNode, from: number, to: number): Decoration[] {
  const out: Decoration[] = [];
  doc.nodesBetween(from, to, (n, pos) => {
    if (!n.isText) return true;
    for (const m of n.text!.matchAll(WORD)) {
      if (!isKnownWord(m[0])) continue;
      const a = pos + m.index!;
      out.push(Decoration.inline(a, a + m[0].length, { spellcheck: 'false', class: 'dict-word' }));
    }
    return false;
  });
  return out;
}

const build = (doc: PMNode) => DecorationSet.create(doc, collect(doc, 0, doc.content.size));

/** Пересобрать только затронутые блоки верхнего уровня (как у скрытых символов). */
function update(prev: DecorationSet, tr: Transaction): DecorationSet {
  const doc = tr.doc;
  let deco = prev.map(tr.mapping, doc);
  let lo = Infinity, hi = -Infinity;
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_a, _b, start, end) => { lo = Math.min(lo, rest.map(start, -1)); hi = Math.max(hi, rest.map(end, 1)); });
  });
  if (lo > hi) return deco;
  const a = doc.resolve(Math.max(0, Math.min(lo, doc.content.size)));
  const b = doc.resolve(Math.max(0, Math.min(hi, doc.content.size)));
  const from = a.depth ? a.before(1) : a.pos;
  const to = b.depth ? b.after(1) : b.pos;
  deco = deco.remove(deco.find(from, to));
  return deco.add(doc, collect(doc, from, to));
}

export const dictPlugin = new Plugin<DecorationSet>({
  key,
  state: {
    init: (_, s: EditorState) => build(s.doc),
    apply: (tr, prev) => (tr.getMeta(key) ? build(tr.doc) : tr.docChanged ? update(prev, tr) : prev),
  },
  props: { decorations: (s) => key.getState(s) },
  // Словарь изменился (окно «Словарь», меню слова, другое окно программы): разметить заново.
  view: (v) => ({ destroy: onDictChange(() => v.dispatch(v.state.tr.setMeta(key, true).setMeta('addToHistory', false))) }),
});

/** Слово под курсором (для пункта «Добавить в словарь» контекстного меню). */
export function wordAt(state: EditorState): string | null {
  const $p = state.selection.$from;
  if (!$p.parent.isTextblock) return null;
  const text = $p.parent.textBetween(0, $p.parent.content.size, undefined, '￼');
  const off = $p.parentOffset;
  for (const m of text.matchAll(WORD)) if (m.index! <= off && off <= m.index! + m[0].length) return m[0];
  return null;
}
