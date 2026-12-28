// SPDX-License-Identifier: AGPL-3.0-or-later
// Табуляция как в Word. Браузер отсчитывает шаг табуляции (tab-size) от начала блока, то есть от отступа абзаца,
// а Word — от поля страницы (шаг 1,27 см), и при выступе ставит ещё неявный стоп на отступе абзаца.
// Каждый символ табуляции оборачивается декорацией; после отрисовки замеряем, где он кончается, и доводим конец до
// стопа Word отступом справа (margin-right может быть и отрицательным). Документ не меняется: это только вид.

import { pagKey } from './pagination';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

/** Шаг табуляции по умолчанию, pt: Word — 720 twips, в документе может быть свой (w:defaultTabStop). */
let tabStepPt = 36;
export const setTabStep = (pt: number | undefined): void => { tabStepPt = pt && pt > 0 ? pt : 36; };
export const tabStep = (): number => tabStepPt;
const PX_PT = 4 / 3;

interface Lead { w: number; leader: string }
interface TabState { /** Поправка конца табуляции, px листа (без масштаба), по позиции символа. */ shift: Map<number, number>; /** Табуляции с заполнителем: ширина px и вид (dot, hy, us). */ lead: Map<number, Lead>; deco: DecorationSet }

const key = new PluginKey<TabState>('ens-tabs');

function build(doc: PMNode, shift: Map<number, number>, lead: Map<number, Lead>): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((n, pos) => {
    if (!n.isText) return true;
    const t = n.text!;
    for (let i = t.indexOf('\t'); i >= 0; i = t.indexOf('\t', i + 1)) {
      const p = pos + i;
      const m = shift.get(p);
      const ld = lead.get(p);
      if (ld) out.push(Decoration.inline(p, p + 1, { class: 'pm-tab pm-lead', 'data-leader': ld.leader, style: `width:${ld.w.toFixed(2)}px` }));
      else out.push(Decoration.inline(p, p + 1, { class: 'pm-tab', ...(m ? { style: `margin-right:${m.toFixed(2)}px` } : {}) }));
    }
    return false;
  });
  return DecorationSet.create(doc, out);
}

/** Стоп Word после x (экранные px): неявный — на отступе при выступе, иначе ближайший шаг от поля. */
function wordStop(x: number, origin: number, hang: number | null, step: number): number {
  if (hang != null && x < hang - 1) return hang;
  // Табуляция, начатая на стопе (с точностью до пикселя), идёт к следующему — как в Word.
  return origin + step * (Math.floor((x - origin + 1) / step) + 1);
}

/** Блок текста, внутри которого стоит табуляция, и его отступы. */
function blockOf(view: EditorView, span: HTMLElement): { el: HTMLElement; node: PMNode } | null {
  const el = span.closest('p, h1, h2, h3, h4, h5, h6') as HTMLElement | null;
  if (!el || !view.dom.contains(el)) return null;
  let pos: number;
  try { pos = view.posAtDOM(span, 0); } catch { return null; }
  const node = view.state.doc.resolve(pos).parent;
  return node.isTextblock ? { el, node } : null;
}

/** Свои позиции табуляции абзаца (w:tabs): pt от поля, вид (l, c, r, d — по разделителю дроби, b — черта) и заполнитель. */
interface Stop { p: number; k: string; l: string }

/** Ширина текста после табуляции до следующей табуляции или конца строки, px (для центра и правого края). */
function textAfter(span: HTMLElement, spans: HTMLElement[], idx: number, block: HTMLElement): number {
  const r = document.createRange();
  r.setStartAfter(span);
  const next = spans[idx + 1];
  if (next && block.contains(next)) r.setEndBefore(next); else r.setEnd(block, block.childNodes.length);
  const rects = [...r.getClientRects()];
  if (!rects.length) return 0;
  const top = rects[0].top;
  // Только первая строка: перенос внутри текста делает центр и правый край бессмысленными.
  return rects.filter((q) => Math.abs(q.top - top) < 2).reduce((w, q) => w + q.width, 0);
}

/** Ширина той части textAfter, что стоит до разделителя дроби (для стопа по разделителю). */
function intWidth(span: HTMLElement, after: number, block: HTMLElement): number {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  walker.currentNode = span;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (span.contains(n)) continue;
    const s = n.textContent ?? '';
    const stop = s.indexOf('\t');
    const i = s.search(/\d[.,]\d/);
    if (i >= 0 && (stop < 0 || i < stop)) {
      const r = document.createRange();
      r.setStartAfter(span);
      r.setEnd(n, i + 1);
      return [...r.getClientRects()].reduce((w, q) => w + q.width, 0);
    }
    if (stop >= 0) break;
  }
  return after;
}

/** Замер: новые поправки (или null, если всё уже на местах). */
function measure(view: EditorView): { shift: Map<number, number>; lead: Map<number, Lead> } | null {
  const st = key.getState(view.state);
  if (!st) return null;
  const spans = [...view.dom.querySelectorAll<HTMLElement>('span.pm-tab')];
  if (!spans.length) return null;
  const k = view.dom.getBoundingClientRect().width / (view.dom.offsetWidth || 1) || 1;
  const step = tabStepPt * PX_PT * k;
  const next = new Map<number, number>();
  const nextLead = new Map<number, Lead>();
  let changed = false;
  let block: HTMLElement | null = null;
  let origin = 0, hang: number | null = null;
  let stops: Stop[] = [];
  spans.forEach((span, idx) => {
    const b = blockOf(view, span);
    if (!b) return;
    let pos: number;
    try { pos = view.posAtDOM(span, 0); } catch { return; }
    if (b.el !== block) {
      block = b.el;
      const left = block.getBoundingClientRect().left;
      const indent = ((b.node.attrs.indent as number | null) ?? 0) * PX_PT * k;
      const first = (b.node.attrs.first as number | null) ?? 0;
      origin = left - indent; // поле страницы (или край ячейки) — от него считает Word
      hang = first < 0 ? left : null;
      stops = ((b.node.attrs.tabs as Stop[] | null) ?? []).slice().sort((x, y) => x.p - y.p);
    }
    // Свой конец браузер ставит на сетку tab-size, отсчитанную от отступа. Ставим конец на стоп Word:
    // поправка = стоп − конец без поправки. Табуляции правее на той же строке сдвинутся и
    // доведутся следующим проходом (их начало станет известно после этого).
    const r = span.getBoundingClientRect();
    const cur = (st.shift.get(pos) ?? 0) * k;
    // Свой стоп: первый правее начала табуляции; после последнего своего стопа идут обычные шаги.
    // Черта (b) — не позиция для текста.
    const custom = stops.find((s) => s.k !== 'b' && origin + s.p * PX_PT * k > r.left + 1);
    let target = wordStop(r.left, origin, hang, step);
    let leader = 'none';
    if (custom) {
      const sx = origin + custom.p * PX_PT * k;
      const tw = custom.k === 'l' ? 0 : textAfter(span, spans, idx, block);
      const t2 = custom.k === 'c' ? sx - tw / 2 : custom.k === 'r' ? sx - tw : custom.k === 'd' ? sx - intWidth(span, tw, block) : sx;
      if (t2 > r.left + 1) { target = t2; leader = custom.l; }
    }
    if (leader !== 'none') {
      const w = (target - r.left) / k;
      nextLead.set(pos, { w: Math.round(w * 100) / 100, leader });
      const old = st.lead.get(pos);
      if (!old || old.leader !== leader || Math.abs(old.w - w) > 0.3) changed = true;
      return;
    }
    if (st.lead.has(pos)) changed = true;
    const m = (target - r.right) / k;
    if (Math.abs(m) > 0.05) next.set(pos, Math.round(m * 100) / 100);
    if (Math.abs(target - (r.right + cur)) > 0.5) changed = true;
  });
  if (!changed) return null;
  return { shift: next, lead: nextLead };
}

export const tabsPlugin = new Plugin<TabState>({
  key,
  state: {
    init: (_, s: EditorState) => ({ shift: new Map(), lead: new Map(), deco: build(s.doc, new Map(), new Map()) }),
    apply: (tr, prev) => {
      const meta = tr.getMeta(key) as { shift: Map<number, number>; lead: Map<number, Lead> } | undefined;
      if (meta) return { shift: meta.shift, lead: meta.lead, deco: build(tr.doc, meta.shift, meta.lead) };
      if (!tr.docChanged) return prev;
      // Поправки едут за текстом до следующего замера.
      const shift = new Map<number, number>();
      for (const [p, m] of prev.shift) {
        const r = tr.mapping.mapResult(p, 1);
        if (!r.deleted) shift.set(r.pos, m);
      }
      const lead = new Map<number, Lead>();
      for (const [p, l] of prev.lead) {
        const r = tr.mapping.mapResult(p, 1);
        if (!r.deleted) lead.set(r.pos, l);
      }
      return { shift, lead, deco: build(tr.doc, shift, lead) };
    },
  },
  props: { decorations: (s) => key.getState(s)?.deco },
  view: (view) => {
    let raf = 0;
    let passes = 0;
    const run = () => {
      raf = 0;
      const next = measure(view);
      if (!next || ++passes > 12) return; // защита от зацикливания при переносах строк
      // Ширины табуляций изменились — строки переносятся иначе: страницы пересчитываются (иначе оглавление с точками
      // оставалось разбитым по старым, узким табуляциям и шло по колонтитулу и между листами).
      view.dispatch(view.state.tr.setMeta(key, next).setMeta(pagKey, { replan: true }).setMeta('addToHistory', false));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(run); };
    schedule();
    return {
      update: (v, prev) => {
        const own = key.getState(v.state) !== key.getState(prev) && v.state.doc === prev.doc;
        if (!own) passes = 0;
        schedule();
      },
      destroy: () => cancelAnimationFrame(raf),
    };
  },
});

/** Для тестов: поправки табуляции на сейчас. */
export const tabShifts = (s: EditorState): Map<number, number> => key.getState(s)?.shift ?? new Map();
