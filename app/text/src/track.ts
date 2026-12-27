// SPDX-License-Identifier: AGPL-3.0-or-later
// Режим «Исправления» (как в Word): правки не выполняются насовсем, а записываются пометками.
// Вставленное получает метку ins, удалённое возвращается на место с меткой del; разрыв абзаца — атрибут rev.
// Оформление (знаков и абзацев) и строение таблиц по столбцам пока не отслеживаются.

import { isHistoryTransaction } from 'prosemirror-history';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import { canJoin, Mapping, ReplaceStep } from 'prosemirror-transform';
import type { Revision } from './schema';

/** Метка транзакции, которую записывать не нужно (принять, отклонить). */
export const NO_TRACK = 'noTrack';

export interface TrackOptions { enabled: () => boolean; author: () => string; onUntracked?: () => void }

/** Изменённый участок: a — в документе до правки, b — после. */
interface Change { a0: number; a1: number; b0: number; b1: number }

const isUserEdit = (tr: Transaction) => tr.docChanged && !tr.getMeta('appendedTransaction') && !tr.getMeta(NO_TRACK) && !isHistoryTransaction(tr);

/** Все замены (ReplaceStep) пользователя одним списком; смена оформления (ReplaceAroundStep, метки) только сдвигает позиции. */
export function changedRanges(trs: readonly Transaction[]): Change[] {
  let ranges: Change[] = [];
  const done = new Mapping();
  for (const tr of trs) {
    const user = isUserEdit(tr);
    for (const step of tr.steps) {
      const map = step.getMap();
      if (user && step instanceof ReplaceStep) {
        const back = done.invert();
        const cur: Change = { a0: back.map(step.from, -1), a1: back.map(step.to, 1), b0: step.from, b1: step.to };
        ranges = ranges.filter((r) => {
          if (r.b1 < step.from || r.b0 > step.to) return true;
          cur.a0 = Math.min(cur.a0, r.a0); cur.a1 = Math.max(cur.a1, r.a1);
          cur.b0 = Math.min(cur.b0, r.b0); cur.b1 = Math.max(cur.b1, r.b1);
          return false;
        });
        ranges.push(cur);
      }
      for (const r of ranges) { r.b0 = map.map(r.b0, -1); r.b1 = map.map(r.b1, 1); }
      done.appendMap(map);
    }
  }
  return ranges.sort((x, y) => x.b0 - y.b0);
}

/** Абзацы, чей знак абзаца (закрывающая граница) лежит в [from, to). */
function paraMarks(doc: PMNode, from: number, to: number): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = [];
  doc.nodesBetween(from, Math.min(to, doc.content.size), (node, pos) => {
    if (!node.isTextblock) return true;
    const end = pos + node.nodeSize - 1;
    if (end >= from && end < to) out.push({ pos, node });
    return false;
  });
  return out;
}

/** Атом заменён таким же (изменили свойства рисунка, поля) — это оформление, а не удаление и вставка. */
function sameAtom(before: PMNode, a0: number, a1: number, after: PMNode, b0: number, b1: number): boolean {
  const a = before.nodeAt(a0), b = after.nodeAt(b0);
  return !!a && !!b && !a.isText && a.isLeaf && a.type === b.type && a.nodeSize === a1 - a0 && b.nodeSize === b1 - b0;
}

/** Номер и время исправления: соседнее того же автора продолжается, иначе новое. */
function revision(doc: PMNode, kind: Revision['kind'], author: string, from: number, to: number): Omit<Revision, 'kind'> {
  for (const [pos, side] of [[from, 'nodeBefore'], [to, 'nodeAfter']] as const) {
    const m = doc.resolve(pos)[side]?.marks.find((x) => x.type.name === kind && x.attrs.author === author);
    if (m) return { id: m.attrs.id as number, author, date: m.attrs.date as string };
  }
  let max = 0;
  doc.descendants((n) => {
    const rev = n.attrs.rev as Revision | null | undefined;
    const fmt = n.attrs.fmtRev as { id: number } | null | undefined;
    if (rev) max = Math.max(max, rev.id);
    if (fmt) max = Math.max(max, fmt.id);
    for (const m of n.marks) if (m.type.name === 'ins' || m.type.name === 'del' || m.type.name === 'fmtRev') max = Math.max(max, m.attrs.id as number);
    return true;
  });
  return { id: max + 1, author, date: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
}

function markInserted(tr: Transaction, author: string, from: number, to: number): void {
  const attrs = revision(tr.doc, 'ins', author, from, to);
  tr.addMark(from, to, tr.doc.type.schema.marks.ins.create(attrs));
  for (const { pos, node } of paraMarks(tr.doc, from, to)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, rev: { kind: 'ins', ...attrs } });
}

/** Вернуть удалённое на место (позиция at) с пометкой. Своё же вставленное удаляется по-настоящему. Возвращает конец участка. */
function restoreDeleted(tr: Transaction, before: PMNode, author: string, a0: number, a1: number, at: number): number {
  const slice = before.slice(a0, a1), size = tr.doc.content.size;
  tr.replace(at, at, slice);
  let end = at + tr.doc.content.size - size;
  if (end <= at) return at;
  const own = (m: { type: { name: string }; attrs: Record<string, unknown> }) => m.type.name === 'ins' && m.attrs.author === author;
  const drop: [number, number][] = [];
  tr.doc.nodesBetween(at, end, (n, pos) => {
    if (n.isInline && n.marks.some(own)) drop.push([Math.max(at, pos), Math.min(end, pos + n.nodeSize)]);
    return !n.isInline;
  });
  const start = tr.steps.length;
  for (const [from, to] of drop.reverse()) tr.delete(from, to);
  // Свои вставленные абзацы склеиваются обратно.
  const tail = end; // конец участка до чистки своих вставок
  const now = () => tr.mapping.slice(start).map(tail, -1);
  end = now();
  for (const { pos, node } of paraMarks(tr.doc, at, end).reverse()) {
    const rev = node.attrs.rev as Revision | null;
    const after = pos + node.nodeSize;
    if (rev?.kind === 'ins' && rev.author === author && canJoin(tr.doc, after)) tr.join(after);
  }
  end = now();
  if (end <= at) return at;
  const attrs = revision(tr.doc, 'del', author, at, end);
  const mark = tr.doc.type.schema.marks.del.create(attrs);
  const plain: [number, number][] = [];
  tr.doc.nodesBetween(at, end, (n, pos) => {
    if (n.isInline && !n.marks.some((m) => m.type.name === 'del')) plain.push([Math.max(at, pos), Math.min(end, pos + n.nodeSize)]);
    return !n.isInline;
  });
  for (const [from, to] of plain) tr.addMark(from, to, mark);
  for (const { pos, node } of paraMarks(tr.doc, at, end)) {
    if ((node.attrs.rev as Revision | null)?.kind !== 'del') tr.setNodeMarkup(pos, undefined, { ...node.attrs, rev: { kind: 'del', ...attrs } });
  }
  return end;
}

/** Дописать к правке пользователя пометки исправлений. */
export function trackChanges(trs: readonly Transaction[], old: EditorState, state: EditorState, author: string, onUntracked?: () => void): Transaction | null {
  if (!trs.some(isUserEdit)) return null;
  const tr = state.tr;
  for (const c of changedRanges(trs).reverse()) {
    const { a0, a1, b0, b1 } = c;
    if (a1 > a0 && b1 > b0 && sameAtom(old.doc, a0, a1, state.doc, b0, b1)) continue;
    if (b1 > b0) markInserted(tr, author, b0, b1);
    if (a1 > a0) {
      // Столбцы и ячейки таблицы вернуть без поломки сетки нельзя — такие правки не отслеживаются.
      if (old.doc.resolve(a0).parent.type.name === 'table_row') { onUntracked?.(); continue; }
      const end = restoreDeleted(tr, old.doc, author, a0, a1, b0);
      // Чистое удаление: Backspace оставляет курсор перед зачёркнутым, Delete — за ним.
      if (b1 === b0 && state.selection.empty && state.selection.from === b0) {
        const forward = old.selection.empty && old.selection.from === a0;
        const pos = forward ? end : b0;
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), forward ? 1 : -1));
      }
    }
  }
  return tr.steps.length ? tr.scrollIntoView() : null;
}

export function trackPlugin(o: TrackOptions): Plugin {
  return new Plugin({
    appendTransaction: (trs, old, state) => (o.enabled() ? trackChanges(trs, old, state, o.author(), o.onUntracked) : null),
  });
}
