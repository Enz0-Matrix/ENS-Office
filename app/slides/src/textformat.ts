// SPDX-License-Identifier: AGPL-3.0-or-later
// Команды группы «Шрифт»: зачёркнутый, над- и подстрочный, выделение цветом, размер шагами, «Регистр»,
// «Очистить форматирование» и окно «Шрифт». Работают и в тексте надписи (по выделению), и по выделенным объектам.

import type { Mark, MarkType } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Obj, Para, Run, TextBody } from './model';
import { marks, schema, setStyle } from './textedit';

export type Flag = 'strike' | 'sup' | 'sub';
export type CaseMode = 'upper' | 'lower' | 'sentence' | 'title' | 'toggle' | 'cycle';

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
export const stepSize = (size: number, dir: 1 | -1): number =>
  (dir > 0 ? SIZES.find((s) => s > size) ?? size + 8 : [...SIZES].reverse().find((s) => s < size) ?? Math.max(1, size - 1));

const bodies = (o: Obj): TextBody[] => [...(o.text ? [o.text] : []), ...(o.table?.rows.flatMap((r) => r.cells.map((c) => c.text)) ?? [])];
export const runsOf = (o: Obj): Run[] => bodies(o).flatMap((t) => t.paras.flatMap((p) => p.runs));
export const hasText = (o: Obj): boolean => bodies(o).length > 0;

/** Границы выделения; без выделения — слово под курсором. */
function range(view: EditorView): [number, number] {
  const { from, to, $from } = view.state.selection;
  if (from !== to) return [from, to];
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, ' ');
  let a = $from.parentOffset, b = a;
  while (a > 0 && /[\p{L}\p{N}'’-]/u.test(text[a - 1])) a--;
  while (b < text.length && /[\p{L}\p{N}'’-]/u.test(text[b])) b++;
  return [$from.start() + a, $from.start() + b];
}

const markOf = (f: Flag): MarkType => schema.marks[f];

export function flagActive(view: EditorView, f: Flag): boolean {
  const { from, to, empty, $from } = view.state.selection;
  return empty ? !!markOf(f).isInSet(view.state.storedMarks ?? $from.marks()) : view.state.doc.rangeHasMark(from, to, markOf(f));
}

/** Переключить в тексте; над- и подстрочный исключают друг друга. */
export function toggleFlag(view: EditorView, f: Flag): void {
  const on = !flagActive(view, f);
  const { from, to, empty } = view.state.selection;
  const other = f === 'sup' ? marks.sub : f === 'sub' ? marks.sup : null;
  let tr = view.state.tr;
  if (empty) {
    tr = on ? tr.addStoredMark(markOf(f).create()) : tr.removeStoredMark(markOf(f));
    if (on && other) tr = tr.removeStoredMark(other);
  } else {
    tr = on ? tr.addMark(from, to, markOf(f).create()) : tr.removeMark(from, to, markOf(f));
    if (on && other) tr = tr.removeMark(from, to, other);
  }
  view.dispatch(tr);
  view.focus();
}

export function toggleFlagRuns(runs: Run[], f: Flag): void {
  const has = (r: Run) => (f === 'strike' ? !!r.strike : r.base === f);
  const on = runs.length > 0 && runs.every(has);
  for (const r of runs) {
    if (f === 'strike') { if (on) delete r.strike; else r.strike = true; }
    else if (on) delete r.base; else r.base = f;
  }
}

/** Убрать своё оформление символов: остаётся оформление макета (ссылки сохраняются). */
export function clearText(view: EditorView): void {
  const { from, to, empty } = view.state.selection;
  const all: MarkType[] = [marks.strong, marks.em, marks.underline, marks.strike, marks.sup, marks.sub, marks.style];
  let tr = view.state.tr;
  if (empty) tr = tr.setStoredMarks((view.state.storedMarks ?? view.state.selection.$from.marks()).filter((m: Mark) => !all.includes(m.type)));
  else for (const m of all) tr = tr.removeMark(from, to, m);
  view.dispatch(tr);
  view.focus();
}
export const clearRuns = (o: Obj): void => {
  for (const t of bodies(o)) for (const p of t.paras) p.runs = p.runs.map((r) => ({ text: r.text, ...(r.href ? { href: r.href } : {}) }));
};

export function sizeText(view: EditorView, dir: 1 | -1, fallback: number): void {
  const m = (view.state.storedMarks ?? view.state.selection.$from.marks()).find((x) => x.type === marks.style);
  setStyle(view, { size: stepSize(m?.attrs.size ?? fallback, dir) });
}
export const sizeRuns = (o: Obj, dir: 1 | -1): void => {
  for (const t of bodies(o)) for (const p of t.paras) for (const r of p.runs) r.size = stepSize(r.size ?? t.defSize ?? 18, dir);
};

// ---------- регистр ----------

const up = (c: string) => { const u = c.toUpperCase(); return u.length === 1 ? u : c; };
const low = (c: string) => { const l = c.toLowerCase(); return l.length === 1 ? l : c; };
const isLetter = (c: string) => /\p{L}/u.test(c);

/** Следующий вариант для Shift+F3. */
export function nextCase(s: string): Exclude<CaseMode, 'cycle'> {
  const letters = [...s].filter(isLetter);
  const hasLow = letters.some((c) => c !== up(c)), hasUp = letters.some((c) => c !== low(c));
  return !hasLow && hasUp ? 'lower' : hasLow && !hasUp ? 'sentence' : 'upper';
}

/** Преобразовать строку той же длины; абзацы разделены переводом строки. */
export function convertCase(s: string, mode: Exclude<CaseMode, 'cycle'>): string {
  if (mode === 'upper') return [...s].map(up).join('');
  if (mode === 'lower') return [...s].map(low).join('');
  if (mode === 'toggle') return [...s].map((c) => (c === up(c) ? low(c) : up(c))).join('');
  let start = true, prev = '';
  return [...s].map((c) => {
    let out = c;
    if (isLetter(c)) {
      out = (mode === 'title' ? !/[\p{L}\p{N}'’]/u.test(prev) : start) ? up(c) : low(c);
      start = false;
    } else if (/[.!?…\n]/.test(c)) start = true;
    else if (/\p{N}/u.test(c)) start = false;
    prev = c;
    return out;
  }).join('');
}

export function caseText(view: EditorView, mode: CaseMode): void {
  const [from, to] = range(view);
  if (from === to) return;
  const segs: { pos: number; text: string; marks: readonly Mark[] }[] = [];
  view.state.doc.nodesBetween(from, to, (n, pos) => {
    if (!n.isText) return true;
    const a = Math.max(from, pos), b = Math.min(to, pos + n.nodeSize);
    if (b > a) segs.push({ pos: a, text: n.text!.slice(a - pos, b - pos), marks: n.marks });
    return false;
  });
  const all = segs.map((s) => s.text).join('');
  const next = convertCase(all, mode === 'cycle' ? nextCase(all) : mode);
  let tr = view.state.tr, at = 0;
  for (const s of segs) {
    tr = tr.replaceWith(s.pos, s.pos + s.text.length, schema.text(next.slice(at, at + s.text.length), s.marks));
    at += s.text.length;
  }
  const sel = view.state.selection;
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, sel.from, sel.to)));
  view.focus();
}

export function caseRuns(o: Obj, mode: CaseMode): void {
  const paras: Para[] = bodies(o).flatMap((t) => t.paras);
  const runs = paras.flatMap((p, i) => [...p.runs, ...(i < paras.length - 1 ? [{ text: '\n' }] : [])]);
  const all = runs.map((r) => r.text).join('');
  const next = convertCase(all, mode === 'cycle' ? nextCase(all) : mode);
  let at = 0;
  for (const r of runs) { r.text = next.slice(at, at + r.text.length); at += r.text.length; }
}
