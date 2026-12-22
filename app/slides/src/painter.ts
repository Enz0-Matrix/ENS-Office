// SPDX-License-Identifier: AGPL-3.0-or-later
// «Формат по образцу» (кисть), как в PowerPoint: образец — объект (заливка, контур, тень, шрифт, выравнивание) или
// выделенный текст (шрифт и свойства абзаца). Один щелчок по кнопке — один раз, двойной — до Esc.

import type { EditorView } from 'prosemirror-view';
import type { Obj, Para, Run } from './model';
import { marks } from './textedit';

type RunFormat = Omit<Run, 'text' | 'href'>;
interface Sample {
  /** Оформление объекта (образец взят с объекта, а не из текста). */
  shape?: Pick<Obj, 'fill' | 'line' | 'shadow'>;
  run: RunFormat;
  para: { align?: Para['align'] } | null;
}

let sample: Sample | null = null;
let sticky = false;
let startedAt = 0;
let onChange: () => void = () => {};
let toast: (text: string) => void = () => {};

export const painterOn = (): boolean => sample !== null;
export function initPainter(refresh: () => void, say: (text: string) => void): void {
  onChange = refresh;
  toast = say;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sample) { e.stopPropagation(); e.preventDefault(); setSample(null); } }, true);
}

function setSample(next: Sample | null): void {
  sample = next;
  if (!next) sticky = false;
  document.body.classList.toggle('painter-on', next !== null);
  onChange();
}

const runFormat = (r?: Run): RunFormat => { if (!r) return {}; const { text: _t, href: _h, ...rest } = r; return rest; };
const allParas = (o: Obj): Para[] => [...(o.text?.paras ?? []), ...(o.table?.rows.flatMap((r) => r.cells.flatMap((c) => c.text.paras)) ?? [])];

export function sampleObject(o: Obj): Sample {
  const p = o.text?.paras.find((x) => x.runs.length) ?? o.text?.paras[0];
  return { shape: { fill: o.fill, line: o.line, shadow: o.shadow }, run: runFormat(p?.runs[0]), para: p ? { align: p.align } : null };
}

export function sampleText(view: EditorView): Sample {
  const { from, to, empty, $from } = view.state.selection;
  let found = empty ? view.state.storedMarks ?? $from.marks() : null;
  if (!found) view.state.doc.nodesBetween(from, to, (n) => { if (n.isText && !found) found = n.marks; });
  const run: RunFormat = {};
  for (const m of found ?? []) {
    if (m.type === marks.strong) run.b = true;
    else if (m.type === marks.em) run.i = true;
    else if (m.type === marks.underline) run.u = true;
    else if (m.type === marks.strike) run.strike = true;
    else if (m.type === marks.sup) run.base = 'sup';
    else if (m.type === marks.sub) run.base = 'sub';
    else if (m.type === marks.style) for (const k of ['font', 'size', 'color', 'hl'] as const) if (m.attrs[k] != null) (run as Record<string, unknown>)[k] = m.attrs[k];
  }
  return { run, para: { align: $from.parent.attrs.align ?? undefined } };
}

/** Образец на объект: оформление фигуры (если образец — объект) и текста. Вызывать внутри шага отмены. */
export function paintObject(o: Obj): void {
  if (!sample) return;
  if (sample.shape && (o.kind === 'shape' || o.kind === 'text' || o.kind === 'pic')) {
    if (o.kind !== 'pic') o.fill = sample.shape.fill ? structuredClone(sample.shape.fill) : sample.shape.fill;
    o.line = sample.shape.line ? structuredClone(sample.shape.line) : sample.shape.line;
    o.shadow = sample.shape.shadow;
  }
  for (const p of allParas(o)) {
    p.runs = p.runs.map((r) => ({ ...structuredClone(sample!.run), text: r.text, ...(r.href ? { href: r.href } : {}) }));
    if (sample.para) { if (sample.para.align) p.align = sample.para.align; else delete p.align; }
  }
}

/** Образец на выделенный в надписи текст. */
export function paintText(view: EditorView): void {
  if (!sample) return;
  const { from, to, empty } = view.state.selection;
  if (empty) return;
  const { run, para } = sample;
  let tr = view.state.tr;
  for (const m of [marks.strong, marks.em, marks.underline, marks.strike, marks.sup, marks.sub, marks.style]) tr = tr.removeMark(from, to, m);
  if (run.b) tr = tr.addMark(from, to, marks.strong.create());
  if (run.i) tr = tr.addMark(from, to, marks.em.create());
  if (run.u) tr = tr.addMark(from, to, marks.underline.create());
  if (run.strike) tr = tr.addMark(from, to, marks.strike.create());
  if (run.base) tr = tr.addMark(from, to, marks[run.base].create());
  if (run.font || run.size || run.color || run.hl) tr = tr.addMark(from, to, marks.style.create({ font: run.font ?? null, size: run.size ?? null, color: run.color ?? null, hl: run.hl ?? null }));
  if (para) view.state.doc.nodesBetween(from, to, (n, pos) => { if (n.type.name !== 'paragraph') return true; tr = tr.setNodeMarkup(pos, undefined, { ...n.attrs, align: para.align ?? null }); return false; });
  view.dispatch(tr);
  view.focus();
  done();
}

/** После применения: одиночный щелчок по кисти — режим выключается. */
export function done(): void { if (!sticky) setSample(null); }

/** Нажатие кнопки: взять образец; второе нажатие сразу за первым — закрепить; позже — выключить. */
export function togglePainter(take: () => Sample | null): void {
  const now = performance.now();
  if (sample) {
    if (now - startedAt < 450) { sticky = true; toast('Формат по образцу закреплён: Esc — выйти.'); } else setSample(null);
    return;
  }
  const s = take();
  if (!s) { toast('Выделите объект или текст, с которого взять формат.'); return; }
  startedAt = now;
  setSample(s);
  toast(s.shape ? 'Формат по образцу: щёлкните объект, к которому применить. Esc — отмена.' : 'Формат по образцу: выделите текст, к которому применить. Esc — отмена.');
}
