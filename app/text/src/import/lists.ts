// SPDX-License-Identifier: AGPL-3.0-or-later
// Сборка списков из последовательности абзацев с номером списка и уровнем (общая для импортёров, ADR-036).

import type { Node as PMNode } from 'prosemirror-model';
import { schema } from '../schema';

export interface ListInfo { id: number; level: number; ordered: boolean; fmt: string; start: number }
export interface BlockItem { node: PMNode; list?: ListInfo }

interface L { id: number; ordered: boolean; fmt: string; start: number; items: { kids: PMNode[]; sub: L | null }[] }

/** Подряд идущие абзацы одного списка собираются в маркированный или нумерованный список с вложенностью по уровням. */
export function groupLists(items: BlockItem[]): PMNode[] {
  const out: PMNode[] = [];
  const finish = (l: L): PMNode => {
    const li = l.items.map((it) => {
      const kids = it.kids.length && it.kids[0].type === schema.nodes.paragraph ? [...it.kids] : [schema.nodes.paragraph.create(), ...it.kids];
      if (it.sub) kids.push(finish(it.sub));
      return schema.nodes.list_item.create(null, kids);
    });
    return l.ordered ? schema.nodes.ordered_list.create({ order: l.start, fmt: l.fmt }, li) : schema.nodes.bullet_list.create(null, li);
  };
  let top: L | null = null;
  for (const it of items) {
    if (!it.list) { if (top) { out.push(finish(top)); top = null; } out.push(it.node); continue; }
    const lv = it.list;
    if (top && top.id !== lv.id) { out.push(finish(top)); top = null; }
    if (!top) top = { id: lv.id, ordered: lv.ordered, fmt: lv.fmt, start: lv.start, items: [] };
    let cur: L = top;
    for (let d = 0; d < lv.level; d++) {
      let last = cur.items[cur.items.length - 1];
      if (!last) { last = { kids: [], sub: null }; cur.items.push(last); }
      if (!last.sub) last.sub = { id: lv.id, ordered: lv.ordered, fmt: lv.fmt, start: lv.start, items: [] };
      cur = last.sub;
    }
    cur.items.push({ kids: [it.node], sub: null });
  }
  if (top) out.push(finish(top));
  return out;
}
