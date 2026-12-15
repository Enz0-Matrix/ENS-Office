// SPDX-License-Identifier: AGPL-3.0-or-later
// «Формат по образцу» (кисть): копирует форматирование символов и абзаца и переносит на выделенный текст.
// Один щелчок по кнопке — один раз, двойной — до Esc. Образец берётся из выделения (или из места курсора).
import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { toast } from './ui';

/** Какие метки считаются форматированием символов (ссылки, закладки, правки и комментарии не переносятся). */
const CHAR_MARKS = new Set(['strong', 'em', 'underline', 'strike', 'sub', 'sup', 'code', 'textStyle']);
/** Какие свойства абзаца переносятся (разрывы страниц и колонок, метки на полях и уровень заголовка остаются как есть). */
const PARA_KEYS = ['align', 'indent', 'first', 'rindent', 'before', 'after', 'line', 'tabs', 'borders', 'shade'] as const;

interface Sample { marks: readonly Mark[]; para: Record<string, unknown> | null }

let sample: Sample | null = null;
let sticky = false;
let startedAt = 0;
let onChange: () => void = () => {};

export const painterOn = (): boolean => sample !== null;

function setOn(next: Sample | null): void {
  sample = next;
  if (!next) sticky = false;
  document.body.classList.toggle('painter-on', next !== null);
  onChange();
}

/** Образец из выделения: метки первого символа (или у курсора) и свойства абзаца, если образец — курсор или целый абзац. */
function take(view: EditorView): Sample {
  const { selection, doc } = view.state;
  const { $from, from, to, empty } = selection;
  let marks: readonly Mark[] = [];
  if (empty) marks = view.state.storedMarks ?? $from.marks();
  else {
    doc.nodesBetween(from, to, (n) => {
      if (n.isText && !marks.length) marks = n.marks;
      return !n.isText;
    });
    if (!marks.length) doc.nodesBetween(from, to, (n) => { if (n.isText && !marks.length) marks = n.marks; });
  }
  const parent = $from.parent;
  const whole = empty || (from <= $from.start() && to >= $from.end());
  let para: Record<string, unknown> | null = null;
  if (whole && (parent.type.name === 'paragraph' || parent.type.name === 'heading')) {
    para = {};
    for (const k of PARA_KEYS) para[k] = parent.attrs[k] ?? null;
  }
  return { marks: marks.filter((m) => CHAR_MARKS.has(m.type.name)), para };
}

/** Применить образец к выделению (или к абзацу под курсором, если выделения нет). */
export function applyPainter(view: EditorView): void {
  if (!sample) return;
  const { state } = view;
  const { from, to, empty } = state.selection;
  const tr = state.tr;
  if (!empty) {
    for (const t of CHAR_MARKS) {
      const type = state.schema.marks[t];
      if (type) tr.removeMark(from, to, type);
    }
    for (const m of sample.marks) tr.addMark(from, to, m);
  }
  if (sample.para) {
    const p = sample.para;
    state.doc.nodesBetween(from, to, (n: PMNode, pos) => {
      if (n.type.name === 'paragraph' || n.type.name === 'heading') {
        tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...p });
        return false;
      }
      return true;
    });
  }
  if (tr.docChanged) view.dispatch(tr.scrollIntoView());
  if (!sticky) setOn(null);
  view.focus();
}

/** Нажатие кнопки: первое — взять образец; второе сразу за ним (двойной щелчок) — закрепить; позже — отключить. */
export function togglePainter(view: EditorView): void {
  const now = performance.now();
  if (sample) {
    if (now - startedAt < 450) { sticky = true; toast('Формат по образцу закреплён: Esc — выйти.'); return; }
    setOn(null);
    return;
  }
  startedAt = now;
  setOn(take(view));
  toast('Формат по образцу: выделите текст, к которому применить. Esc — отмена.');
}

/** Подключить отслеживание: отпускание мыши в тексте применяет образец, Esc отменяет. */
export function initPainter(getView: () => EditorView, refresh: () => void): void {
  onChange = refresh;
  document.addEventListener('mouseup', (e) => {
    if (!sample) return;
    const v = getView();
    if (!(e.target instanceof Node) || !v.dom.contains(e.target)) return;
    // Выделение успевает обновиться после отпускания кнопки.
    setTimeout(() => { if (sample) applyPainter(v); }, 0);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sample) { setOn(null); e.stopPropagation(); }
  }, true);
}
