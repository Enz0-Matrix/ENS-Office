// SPDX-License-Identifier: AGPL-3.0-or-later
// Перемещение таблицы мышью за ручку в левом верхнем углу (как в Word): таблица переносится между абзацами
// одной транзакцией — одна запись в истории отмены. Пока тянем, линия показывает, куда встанет таблица.
// Работает для таблиц верхнего уровня (не внутри надписи, списка или другой таблицы); обтекание — позже.

import { TextSelection } from 'prosemirror-state';
import { CellSelection, TableMap } from 'prosemirror-tables';
import type { ResolvedPos } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { schema } from './schema';
import { pen } from './table-design';

export interface TableMoveHost {
  view: () => EditorView;
  sheet: HTMLElement;
  scale: () => number;
  locked: () => boolean;
}

let H: TableMoveHost;
let handle: HTMLElement;
let line: HTMLElement;
/** Таблица, к которой сейчас приставлена ручка (позиция узла table в документе). */
let current: number | null = null;
let hovered: number | null = null;
let dragging = false;

/** Позиция таблицы верхнего уровня по её DOM (или null). */
function tablePosOf(tableEl: Element): number | null {
  const v = H.view();
  if (!v.dom.contains(tableEl)) return null;
  let pos: number;
  try { pos = v.posAtDOM(tableEl, 0); } catch { return null; }
  const $p = v.state.doc.resolve(pos);
  for (let d = $p.depth; d > 0; d--) {
    if ($p.node(d).type === schema.nodes.table) return d === 1 || inTableFrame($p, d) ? $p.before(d) : null;
  }
  return null;
}

/** Таблица d-го уровня лежит прямо в плавающей рамке-таблице (w:tblpPr). */
function inTableFrame($p: ResolvedPos, d: number): boolean {
  return d === 2 && $p.node(1).type === schema.nodes.frame && $p.node(1).attrs.kind === 'table';
}

/** Таблица стоит в потоке (не в рамке): только такую можно переносить между абзацами. */
function isInFlow(pos: number): boolean {
  return H.view().state.doc.resolve(pos).depth === 0;
}

/** Таблица верхнего уровня, в которой стоит курсор. */
function tableAtCursor(): number | null {
  const $f = H.view().state.selection.$from;
  if ($f.depth >= 1 && $f.node(1).type === schema.nodes.table) return $f.before(1);
  return $f.depth >= 2 && $f.node(2).type === schema.nodes.table && inTableFrame($f, 2) ? $f.before(2) : null;
}

function tableDom(pos: number): HTMLElement | null {
  const d = H.view().nodeDOM(pos);
  if (!(d instanceof HTMLElement)) return null;
  return d.matches('table') ? d : d.querySelector('table');
}

function place(): void {
  const pos = hovered ?? tableAtCursor();
  const t = pos != null && !H.locked() ? tableDom(pos) : null;
  if (!t || pos == null) { handle.hidden = true; current = null; return; }
  current = pos;
  const k = H.scale();
  const s = H.sheet.getBoundingClientRect();
  const r = t.getBoundingClientRect();
  handle.hidden = false;
  handle.style.left = `${(r.left - s.left) / k - 18}px`;
  handle.style.top = `${(r.top - s.top) / k - 18}px`;
}

/** Пересчитать ручку после изменения документа, выделения, масштаба. */
export function updateTableMove(): void {
  if (!H || dragging) return;
  if (hovered != null && H.view().state.doc.nodeAt(hovered)?.type !== schema.nodes.table) hovered = null;
  place();
}

/** Куда встанет таблица: позиция между блоками верхнего уровня и линия на экране (или null — на месте). */
function dropTarget(x: number, y: number, from: number): { pos: number; top: number; left: number; width: number } | null {
  const v = H.view();
  const doc = v.state.doc;
  const tbl = doc.nodeAt(from);
  if (!tbl) return null;
  const at = v.posAtCoords({ left: x, top: y });
  if (!at) return null;
  const $p = doc.resolve(at.inside >= 0 ? at.inside : at.pos);
  const idx = $p.depth >= 1 ? $p.index(0) : Math.min($p.index(0), doc.childCount - 1);
  const start = (() => { let o = 0; for (let i = 0; i < idx; i++) o += doc.child(i).nodeSize; return o; })();
  const block = doc.child(idx);
  const dom = v.nodeDOM(start);
  if (!(dom instanceof HTMLElement)) return null;
  const r = dom.getBoundingClientRect();
  const before = y < r.top + r.height / 2;
  const pos = before ? start : start + block.nodeSize;
  // На прежнем месте (сразу до или после самой таблицы) — не перемещаем.
  if (pos === from || pos === from + tbl.nodeSize) return null;
  const k = H.scale();
  const s = H.sheet.getBoundingClientRect();
  const vr = v.dom.getBoundingClientRect();
  const cs = getComputedStyle(v.dom);
  const left = vr.left + parseFloat(cs.paddingLeft) * k;
  const width = vr.width - (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) * k;
  return { pos, top: ((before ? r.top : r.bottom) - s.top) / k, left: (left - s.left) / k, width: width / k };
}

function startDrag(e: MouseEvent): void {
  if (e.button !== 0 || current == null || H.locked()) return;
  e.preventDefault();
  e.stopPropagation();
  const from = current;
  dragging = true;
  H.sheet.classList.add('tbl-moving');
  let target: ReturnType<typeof dropTarget> = null;
  let moved = false;
  const mv = (ev: MouseEvent) => {
    if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) > 4) moved = true;
    target = isInFlow(from) ? dropTarget(ev.clientX, ev.clientY, from) : null;
    line.hidden = !target;
    if (target) Object.assign(line.style, { top: `${target.top}px`, left: `${target.left}px`, width: `${target.width}px` });
  };
  const finish = (apply: boolean) => {
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('mouseup', up);
    document.removeEventListener('keydown', key, true);
    dragging = false;
    H.sheet.classList.remove('tbl-moving');
    line.hidden = true;
    if (apply && target && isInFlow(from)) moveTable(from, target.pos);
    else if (apply && !moved) selectTable(from); // щелчок без перетаскивания — выделить всю таблицу
    place();
  };
  const up = () => finish(true);
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
  document.addEventListener('keydown', key, true);
}

/** Выделить все ячейки таблицы (как щелчок по значку таблицы в Word). */
export function selectTable(pos: number): boolean {
  const v = H.view();
  const tbl = v.state.doc.nodeAt(pos);
  if (!tbl || tbl.type !== schema.nodes.table) return false;
  const map = TableMap.get(tbl);
  const first = pos + 1 + map.map[0];
  const last = pos + 1 + map.map[map.map.length - 1];
  v.dispatch(v.state.tr.setSelection(new CellSelection(v.state.doc.resolve(first), v.state.doc.resolve(last))));
  v.focus();
  return true;
}

/** Перенести таблицу верхнего уровня с позиции from на позицию to (между блоками). Одна транзакция. */
export function moveTable(from: number, to: number): boolean {
  const v = H.view();
  const tbl = v.state.doc.nodeAt(from);
  if (!tbl || tbl.type !== schema.nodes.table) return false;
  let tr = v.state.tr.delete(from, from + tbl.nodeSize);
  // Документ не может остаться пустым: если таблица была единственным блоком, на её месте остаётся абзац.
  if (!tr.doc.childCount) tr = tr.insert(0, schema.nodes.paragraph.create());
  const at = tr.mapping.map(to, to > from ? -1 : 1);
  tr = tr.insert(at, tbl);
  tr = tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
  v.dispatch(tr.scrollIntoView());
  v.focus();
  return true;
}

// ---------------------------------------------------------------- высота строки за границу в таблице

const EDGE = 4; // px экрана вокруг нижней границы строки
const PX_PT = 4 / 3;

/** Строка таблицы (DOM <tr>), у нижней границы которой стоит указатель, и её позиция в документе. */
function rowEdgeAt(e: MouseEvent): { tr: HTMLElement; pos: number } | null {
  const v = H.view();
  const t = e.target as HTMLElement | null;
  const tr = t?.closest('tr') as HTMLElement | null;
  if (!tr || !v.dom.contains(tr) || H.locked() || pen.mode !== 'off') return null; // у пера и ластика свои щелчки по границам
  if (Math.abs(e.clientY - tr.getBoundingClientRect().bottom) > EDGE) return null;
  let pos: number;
  try { pos = v.posAtDOM(tr, 0); } catch { return null; }
  const $p = v.state.doc.resolve(pos);
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).type === schema.nodes.table_row) return { tr, pos: $p.before(d) };
  const at = v.state.doc.nodeAt(pos);
  return at?.type === schema.nodes.table_row ? { tr, pos } : null;
}

function startRowDrag(e: MouseEvent, tr: HTMLElement, pos: number): void {
  const k = H.scale();
  const h0 = tr.getBoundingClientRect().height / k;
  const orig = tr.style.height;
  let h = h0;
  H.sheet.classList.add('tbl-rowsize');
  const mv = (ev: MouseEvent) => {
    h = Math.max(12, h0 + (ev.clientY - e.clientY) / k);
    tr.style.height = `${h}px`;
  };
  const finish = (apply: boolean) => {
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('mouseup', up);
    document.removeEventListener('keydown', key, true);
    H.sheet.classList.remove('tbl-rowsize');
    tr.style.height = orig;
    const v = H.view();
    const node = v.state.doc.nodeAt(pos);
    if (apply && node && node.type === schema.nodes.table_row && Math.abs(h - h0) >= 1) {
      v.dispatch(v.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, height: Math.round((h / PX_PT) * 10) / 10 }));
    }
  };
  const up = () => finish(true);
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
  document.addEventListener('keydown', key, true);
}

export function initTableMove(host: TableMoveHost): void {
  H = host;
  H.view().dom.addEventListener('mousemove', (e) => {
    if (e.buttons) return;
    H.view().dom.classList.toggle('row-edge', !!rowEdgeAt(e));
  });
  H.view().dom.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const r = rowEdgeAt(e);
    if (!r) return;
    e.preventDefault();
    e.stopPropagation();
    startRowDrag(e, r.tr, r.pos);
  }, true);
  handle = document.createElement('div');
  handle.className = 'tbl-move';
  handle.hidden = true;
  handle.title = 'Выделить таблицу: щелчок; переместить: перетащите (Esc — отмена)';
  handle.setAttribute('aria-label', 'Переместить таблицу');
  handle.textContent = '✥';
  handle.addEventListener('mousedown', startDrag);
  line = document.createElement('div');
  line.className = 'tbl-drop';
  line.hidden = true;
  H.sheet.append(handle, line);
  H.sheet.addEventListener('mousemove', (e) => {
    if (dragging) return;
    const t = e.target as HTMLElement | null;
    if (t === handle) return;
    const tableEl = t?.closest('table');
    // Между таблицей и ручкой есть зазор: рядом с таблицей ручку не прячем, чтобы до неё можно было дотянуться.
    if (!tableEl && hovered != null) {
      const r = tableDom(hovered)?.getBoundingClientRect();
      if (r && e.clientX >= r.left - 28 && e.clientX <= r.right && e.clientY >= r.top - 28 && e.clientY <= r.bottom) return;
    }
    const pos = tableEl ? tablePosOf(tableEl) : null;
    if (pos === hovered) return;
    hovered = pos;
    place();
  });
  H.sheet.addEventListener('mouseleave', () => { if (!dragging && hovered != null) { hovered = null; place(); } });
  H.sheet.parentElement?.addEventListener('scroll', () => place());
  window.addEventListener('resize', () => place());
}
