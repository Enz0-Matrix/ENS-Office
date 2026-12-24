// SPDX-License-Identifier: AGPL-3.0-or-later
// Правка текста надписи: ProseMirror только у той надписи, в которой стоит курсор (план, раздел 1: «один активный
// редактор»). Остальные надписи — обычный DOM из render.ts. При выходе из надписи текст возвращается в модель
// одним шагом отмены презентации.

import { baseKeymap, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { Schema, type Mark, type MarkType, type Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { fontStack } from '../../shared/src/fonts';
import { proofEnabled } from '../../shared/src/proof/proof';
import type { Para, Run, TextBody } from './model';
import { numberLabel } from './render';

export const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      content: 'inline*',
      attrs: { align: { default: null }, bullet: { default: null }, level: { default: 0 }, endSize: { default: null } },
      toDOM: (n) => ['p', { style: `text-align:${({ ctr: 'center', r: 'right', just: 'justify' } as Record<string, string>)[n.attrs.align] ?? 'left'}`, 'data-bullet': n.attrs.bullet ?? '', 'data-level': n.attrs.level }, 0],
      parseDOM: [{ tag: 'p' }],
    },
    text: { group: 'inline' },
    hard_break: { inline: true, group: 'inline', selectable: false, toDOM: () => ['br'], parseDOM: [{ tag: 'br' }] },
  },
  marks: {
    strong: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }, { tag: 'b' }] },
    em: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'em' }, { tag: 'i' }] },
    underline: { toDOM: () => ['u', 0], parseDOM: [{ tag: 'u' }] },
    strike: { toDOM: () => ['s', 0], parseDOM: [{ tag: 's' }] },
    sup: { toDOM: () => ['sup', 0], parseDOM: [{ tag: 'sup' }] },
    sub: { toDOM: () => ['sub', 0], parseDOM: [{ tag: 'sub' }] },
    style: {
      attrs: { font: { default: null }, size: { default: null }, color: { default: null }, hl: { default: null } },
      toDOM: (m) => ['span', { style: [m.attrs.font ? `font-family:${fontStack(m.attrs.font)}` : '', m.attrs.size ? `font-size:${(m.attrs.size * 96) / 72}px` : '', m.attrs.color ? `color:${m.attrs.color}` : '', m.attrs.hl ? `background-color:${m.attrs.hl}` : ''].filter(Boolean).join(';') }, 0],
    },
    link: { attrs: { href: {} }, inclusive: false, toDOM: (m) => ['a', { href: m.attrs.href }, 0] },
  },
});

const M = schema.marks;

export function bodyToDoc(t: TextBody): PMNode {
  const paras = t.paras.map((p) => {
    const content: PMNode[] = [];
    for (const r of p.runs) {
      const parts = r.text.split('\n');
      parts.forEach((part, i) => {
        if (i) content.push(schema.nodes.hard_break.create());
        if (!part) return;
        const marks: Mark[] = [];
        if (r.b) marks.push(M.strong.create());
        if (r.i) marks.push(M.em.create());
        if (r.u) marks.push(M.underline.create());
        if (r.strike) marks.push(M.strike.create());
        if (r.base) marks.push(M[r.base].create());
        if (r.font || r.size || r.color || r.hl) marks.push(M.style.create({ font: r.font ?? null, size: r.size ?? null, color: r.color ?? null, hl: r.hl ?? null }));
        if (r.href) marks.push(M.link.create({ href: r.href }));
        content.push(schema.text(part, marks));
      });
    }
    return schema.nodes.paragraph.create({ align: p.align ?? null, bullet: p.bullet ?? null, level: p.level ?? 0, endSize: p.endSize ?? (p.runs.find((r) => r.size)?.size ?? null) }, content);
  });
  return schema.nodes.doc.create(null, paras.length ? paras : [schema.nodes.paragraph.create()]);
}

export function docToParas(doc: PMNode): Para[] {
  const out: Para[] = [];
  doc.forEach((p) => {
    const pa: Para = { runs: [] };
    if (p.attrs.align) pa.align = p.attrs.align;
    if (p.attrs.bullet) pa.bullet = p.attrs.bullet;
    if (p.attrs.level) pa.level = p.attrs.level;
    p.forEach((n) => {
      if (n.type.name === 'hard_break') { pa.runs.push({ text: '\n' }); return; }
      const r: Run = { text: n.text ?? '' };
      for (const m of n.marks) {
        if (m.type === M.strong) r.b = true;
        if (m.type === M.em) r.i = true;
        if (m.type === M.underline) r.u = true;
        if (m.type === M.strike) r.strike = true;
        if (m.type === M.sup) r.base = 'sup';
        if (m.type === M.sub) r.base = 'sub';
        if (m.type === M.link) r.href = m.attrs.href;
        if (m.type === M.style) { if (m.attrs.font) r.font = m.attrs.font; if (m.attrs.size) r.size = m.attrs.size; if (m.attrs.color) r.color = m.attrs.color; if (m.attrs.hl) r.hl = m.attrs.hl; }
      }
      const last = pa.runs[pa.runs.length - 1];
      if (last && last.text !== '\n' && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ ...r, text: '' })) last.text += r.text;
      else pa.runs.push(r);
    });
    if (!pa.runs.length && p.attrs.endSize) pa.endSize = p.attrs.endSize;
    out.push(pa);
  });
  return out;
}

export interface TextSession {
  view: EditorView;
  /** Закончить правку: вернуть абзацы (null — текст не менялся). */
  finish(): Para[] | null;
}

/** Маркеры и номера списка рисуются через CSS-счётчик нельзя (схемы PowerPoint) — ставим их атрибутом. */
function decorateBullets(dom: HTMLElement): void {
  const counters: number[] = [];
  for (const p of [...dom.querySelectorAll<HTMLElement>(':scope > p')]) {
    const b = p.dataset.bullet ?? '';
    const lvl = Number(p.dataset.level ?? 0);
    if (!b) { counters.length = 0; p.removeAttribute('data-mark'); p.style.paddingLeft = ''; p.style.textIndent = ''; continue; }
    counters.length = Math.max(counters.length, lvl + 1);
    for (let i = lvl + 1; i < counters.length; i++) counters[i] = 0;
    let mark = b;
    if (/^[a-z]/i.test(b) && b.length > 1) { counters[lvl] = (counters[lvl] ?? 0) + 1; mark = numberLabel(b, counters[lvl]); } else counters[lvl] = 0;
    p.dataset.mark = mark;
    p.style.paddingLeft = `${(0.3 + lvl * 0.5) * 96}px`;
    p.style.textIndent = `${-0.3 * 96}px`;
  }
}

export function startEditing(host: HTMLElement, t: TextBody, opts: { selectAll?: boolean; onChange?: () => void } = {}): TextSession {
  const doc = bodyToDoc(t);
  const enterList: Command = (state, dispatch) => {
    // Enter в пустом пункте списка — выйти из списка, как в PowerPoint.
    const { $from, empty } = state.selection;
    const p = $from.parent;
    if (!empty || p.content.size || !p.attrs.bullet) return false;
    if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(), undefined, { ...p.attrs, bullet: null, level: 0 }));
    return true;
  };
  const tab = (dir: 1 | -1): Command => (state, dispatch) => {
    const { $from } = state.selection;
    const p = $from.parent;
    if (!p.attrs.bullet) return false;
    const level = Math.max(0, Math.min(8, (p.attrs.level ?? 0) + dir));
    if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(), undefined, { ...p.attrs, level }));
    return true;
  };
  let state = EditorState.create({
    doc,
    plugins: [history(), keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Mod-Shift-z': redo, 'Shift-Enter': (s, d) => { d?.(s.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView()); return true; }, Enter: enterList, Tab: tab(1), 'Shift-Tab': tab(-1), 'Mod-b': toggleMark(M.strong), 'Mod-i': toggleMark(M.em), 'Mod-u': toggleMark(M.underline) }), keymap(baseKeymap)],
  });
  if (opts.selectAll) state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 0, state.doc.content.size)));
  const start = doc;
  const view = new EditorView(host, {
    state,
    // Пока работает наша проверка орфографии, проверка браузера выключена.
    attributes: (): Record<string, string> => ({ spellcheck: proofEnabled() ? 'false' : 'true', lang: 'ru' }),
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      decorateBullets(view.dom);
      if (tr.docChanged) opts.onChange?.();
    },
  });
  decorateBullets(view.dom);
  view.focus();
  return {
    view,
    finish() {
      const changed = !view.state.doc.eq(start);
      const paras = docToParas(view.state.doc);
      view.destroy();
      return changed ? paras : null;
    },
  };
}

// ---------- команды ленты для выделенного текста ----------

export function toggle(view: EditorView, name: 'strong' | 'em' | 'underline'): void {
  toggleMark(M[name])(view.state, view.dispatch);
  view.focus();
}

export function markActive(view: EditorView, type: MarkType): boolean {
  const { from, to, empty, $from } = view.state.selection;
  if (empty) return !!type.isInSet(view.state.storedMarks ?? $from.marks());
  return view.state.doc.rangeHasMark(from, to, type);
}

/** Поставить шрифт, кегль или цвет выделенному тексту (или вводимому дальше). */
export function setStyle(view: EditorView, patch: { font?: string; size?: number; color?: string; hl?: string | null }): void {
  const { state } = view;
  const { from, to, empty } = state.selection;
  let tr = state.tr;
  const merged = (m?: Mark) => M.style.create({ font: m?.attrs.font ?? null, size: m?.attrs.size ?? null, color: m?.attrs.color ?? null, hl: m?.attrs.hl ?? null, ...patch });
  if (empty) {
    const cur = (state.storedMarks ?? state.selection.$from.marks()).find((m) => m.type === M.style);
    tr = tr.addStoredMark(merged(cur));
  } else {
    state.doc.nodesBetween(from, to, (n, pos) => {
      if (!n.isText) return;
      const a = Math.max(from, pos), b = Math.min(to, pos + n.nodeSize);
      tr = tr.addMark(a, b, merged(n.marks.find((m) => m.type === M.style)));
    });
  }
  view.dispatch(tr);
  view.focus();
}

export function setParagraph(view: EditorView, patch: Record<string, unknown>): void {
  const { state } = view;
  const { from, to } = state.selection;
  let tr = state.tr;
  state.doc.nodesBetween(from, to, (n, pos) => {
    if (n.type.name !== 'paragraph') return true;
    tr = tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...patch });
    return false;
  });
  view.dispatch(tr);
  view.focus();
}

export function paragraphAttr<T>(view: EditorView, name: string): T | null {
  return (view.state.selection.$from.parent.attrs[name] ?? null) as T | null;
}

export function currentStyle(view: EditorView): { font: string | null; size: number | null } {
  const m = (view.state.storedMarks ?? view.state.selection.$from.marks()).find((x) => x.type === M.style);
  return { font: m?.attrs.font ?? null, size: m?.attrs.size ?? null };
}

export { M as marks, undo as pmUndo, redo as pmRedo };
