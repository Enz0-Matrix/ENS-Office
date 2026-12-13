// SPDX-License-Identifier: AGPL-3.0-or-later
// Галерея стилей на «Главной»: наглядные образцы, свои стили, правка и сброс (отзыв на 0.3.0, п. 10; ADR-034).
// Стиль здесь — набор оформления («пресет»): уровень (обычный абзац или заголовок 1–6), свойства абзаца и оформление текста.
// Применение выставляет их прямо на абзацы выделения; связи «абзац — стиль» после применения нет (правка стиля уже
// применённые абзацы не меняет). Свои стили и правки встроенных хранятся в браузере или профиле (localStorage).

import { TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Node as PMNode } from 'prosemirror-model';
import { schema } from './schema';
import { dialog, el, toast } from './ui';

export interface StyleRun { font?: string | null; size?: number | null; color?: string | null; bold?: boolean; italic?: boolean; underline?: boolean }
export interface StylePara { align?: 'left' | 'center' | 'right' | 'justify' | null; before?: number | null; after?: number | null; line?: number | null; first?: number | null; indent?: number | null }
export interface StylePreset {
  id: string;
  label: string;
  /** 0 — обычный абзац, 1–6 — заголовок. */
  level: number;
  para: StylePara;
  run: StyleRun;
  /** Встроенный стиль (его можно править и сбросить, но не удалить). */
  builtin?: boolean;
}

/** Встроенные стили. Заголовки без своих свойств выглядят по умолчанию (text.css); правка кладёт свойства в override. */
export const BUILTIN_STYLES: StylePreset[] = [
  { id: 'normal', label: 'Обычный', level: 0, para: {}, run: {}, builtin: true },
  { id: 'nospacing', label: 'Без интервала', level: 0, para: { before: 0, after: 0, line: 1 }, run: {}, builtin: true },
  { id: 'h1', label: 'Заголовок 1', level: 1, para: {}, run: {}, builtin: true },
  { id: 'h2', label: 'Заголовок 2', level: 2, para: {}, run: {}, builtin: true },
  { id: 'h3', label: 'Заголовок 3', level: 3, para: {}, run: {}, builtin: true },
  { id: 'h4', label: 'Заголовок 4', level: 4, para: {}, run: {}, builtin: true },
  { id: 'title', label: 'Название', level: 0, para: { align: 'center', before: 0, after: 12 }, run: { size: 26, bold: true, color: '#1F3864' }, builtin: true },
  { id: 'subtitle', label: 'Подзаголовок', level: 0, para: { align: 'center', before: 0, after: 12 }, run: { size: 15, color: '#595959' }, builtin: true },
  { id: 'quote', label: 'Цитата', level: 0, para: { indent: 36, before: 6, after: 6 }, run: { italic: true, color: '#404040' }, builtin: true },
  { id: 'intense', label: 'Выделенная цитата', level: 0, para: { align: 'center', indent: 36, before: 10, after: 10 }, run: { italic: true, bold: true, color: '#2F5496' }, builtin: true },
];

const KEY = 'ens-text.styles';
interface Stored { user: StylePreset[]; overrides: Record<string, StylePreset> }

function load(): Stored {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Stored> | null;
    return { user: Array.isArray(v?.user) ? v!.user! : [], overrides: v?.overrides && typeof v.overrides === 'object' ? v.overrides : {} };
  } catch { return { user: [], overrides: {} }; }
}
function save(s: Stored): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* хранилище недоступно: стили живут до закрытия */ memory = s; }
}
let memory: Stored | null = null;
const state = (): Stored => memory ?? load();

/** Все стили в порядке показа: встроенные (с правками пользователя), затем свои. */
export function allStyles(): StylePreset[] {
  const s = state();
  return [...BUILTIN_STYLES.map((b) => (s.overrides[b.id] ? { ...s.overrides[b.id], id: b.id, builtin: true } : b)), ...s.user];
}

/** Вернуть встроенный стиль к исходному виду. */
export function resetStyle(id: string): void {
  const s = state();
  delete s.overrides[id];
  save(s);
}

export function removeStyle(id: string): void {
  const s = state();
  s.user = s.user.filter((x) => x.id !== id);
  save(s);
}

export function saveStyle(p: StylePreset): void {
  const s = state();
  if (p.builtin) s.overrides[p.id] = { ...p, builtin: true };
  else {
    const i = s.user.findIndex((x) => x.id === p.id);
    if (i >= 0) s.user[i] = p; else s.user.push(p);
  }
  save(s);
}

const PARA_KEYS = ['align', 'before', 'after', 'line', 'first', 'indent'] as const;

/** Применить стиль к абзацам выделения. */
export function applyStyle(view: EditorView, p: StylePreset): void {
  const { state: st } = view;
  const tr: Transaction = st.tr;
  const seen = new Set<number>();
  const targets: { node: PMNode; pos: number }[] = [];
  for (const r of st.selection.ranges) st.doc.nodesBetween(r.$from.pos, r.$to.pos, (node, pos) => {
    if (node.isTextblock && !seen.has(pos) && (node.type === schema.nodes.paragraph || node.type === schema.nodes.heading)) { seen.add(pos); targets.push({ node, pos }); }
    return true;
  });
  for (const { node, pos } of targets) {
    const attrs: Record<string, unknown> = { ...node.attrs, level: p.level || undefined };
    for (const k of PARA_KEYS) attrs[k] = p.para[k] ?? null;
    tr.setNodeMarkup(pos, p.level ? schema.nodes.heading : schema.nodes.paragraph, attrs);
    const from = pos + 1, to = pos + node.nodeSize - 1;
    if (to > from) {
      tr.removeMark(from, to, schema.marks.strong).removeMark(from, to, schema.marks.em).removeMark(from, to, schema.marks.underline).removeMark(from, to, schema.marks.textStyle);
      if (p.run.bold) tr.addMark(from, to, schema.marks.strong.create());
      if (p.run.italic) tr.addMark(from, to, schema.marks.em.create());
      if (p.run.underline) tr.addMark(from, to, schema.marks.underline.create());
      if (p.run.font || p.run.size || p.run.color) tr.addMark(from, to, schema.marks.textStyle.create({ font: p.run.font ?? null, size: p.run.size ?? null, color: p.run.color ?? null }));
    }
  }
  if (targets.length) view.dispatch(tr.setSelection(st.selection.map(tr.doc, tr.mapping)));
  view.focus();
}

/** Стиль по оформлению абзаца с курсором: уровень, свойства абзаца и оформление первого фрагмента текста. */
export function styleFromSelection(view: EditorView, label: string): StylePreset {
  const $f = view.state.selection.$from;
  const node = $f.parent;
  const para: StylePara = {};
  for (const k of PARA_KEYS) { const v = (node.attrs as Record<string, unknown>)[k]; if (v != null) (para as Record<string, unknown>)[k] = v; }
  const run: StyleRun = {};
  const first = node.firstChild;
  for (const m of first?.marks ?? []) {
    if (m.type === schema.marks.strong) run.bold = true;
    else if (m.type === schema.marks.em) run.italic = true;
    else if (m.type === schema.marks.underline) run.underline = true;
    else if (m.type === schema.marks.textStyle) { run.font = m.attrs.font ?? null; run.size = m.attrs.size ?? null; run.color = m.attrs.color ?? null; }
  }
  return { id: `user-${Date.now().toString(36)}`, label, level: node.type === schema.nodes.heading ? Number(node.attrs.level) || 1 : 0, para, run };
}

const HEAD_PT = [12, 18, 16, 14, 13, 12, 12];
/** Образец стиля для карточки: CSS по свойствам (размер ограничен, чтобы карточка влезала). */
function sampleCss(p: StylePreset): string {
  const size = Math.min(22, Math.max(10, (p.run.size ?? (p.level ? HEAD_PT[p.level] : 12)) * 1.15));
  const css = [`font-size:${size}px`, `color:${p.run.color || '#1b1b1b'}`];
  if (p.run.font) css.push(`font-family:"${p.run.font}"`);
  if (p.run.bold || (p.level && !p.run.size && true)) css.push('font-weight:700');
  if (p.run.italic) css.push('font-style:italic');
  if (p.run.underline) css.push('text-decoration:underline');
  css.push(`text-align:${p.para.align ?? 'left'}`);
  return css.join(';');
}

const styled = <T extends HTMLElement>(e: T, css: string): T => { e.style.cssText = css; return e; };

let popup: HTMLElement | null = null;
const closePopup = (): void => { popup?.remove(); popup = null; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
const outside = (e: MouseEvent): void => { if (popup && !popup.contains(e.target as Node)) closePopup(); };
const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); closePopup(); } };

/** Окно галереи: карточки со стилями, правка (✎), сброс и удаление, создание стиля из выделенного. */
export function openStylesGallery(view: EditorView, anchor?: HTMLElement | null): void {
  closePopup();
  const box = el('div', { class: 'styles-gallery', role: 'dialog', ariaLabel: 'Галерея стилей' });
  Object.assign(box.style, { position: 'fixed', zIndex: '60', background: 'var(--panel, #fff)', color: 'var(--text, #1b1b1b)', border: '1px solid var(--border, #c8c8c8)', borderRadius: '6px', boxShadow: '0 6px 24px rgba(0,0,0,.25)', padding: '10px', width: '420px', maxHeight: '70vh', overflow: 'auto' });
  const render = (): void => {
    box.replaceChildren();
    const grid = el('div', {});
    Object.assign(grid.style, { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' });
    for (const p of allStyles()) {
      const card = el('div', { class: 'style-card', role: 'button', tabIndex: 0, title: p.label });
      card.dataset.style = p.id;
      Object.assign(card.style, { border: '1px solid var(--border, #c8c8c8)', borderRadius: '4px', padding: '6px 8px', cursor: 'pointer', background: '#fff', overflow: 'hidden' });
      const sample = el('div', { textContent: p.label });
      sample.style.cssText = `${sampleCss(p)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;
      const tools = el('div', {});
      Object.assign(tools.style, { display: 'flex', gap: '4px', marginTop: '4px', fontSize: '11px' });
      const btn = (label: string, title: string, run: () => void) => el('button', { textContent: label, title, onclick: (e: Event) => { e.stopPropagation(); run(); } });
      tools.append(btn('Изменить', `Изменить стиль «${p.label}»`, () => { closePopup(); styleDialog(view, p); }));
      const changed = p.builtin && !!state().overrides[p.id];
      if (changed) tools.append(btn('Сбросить', 'Вернуть исходный вид стиля', () => { resetStyle(p.id); render(); }));
      if (!p.builtin) tools.append(btn('Удалить', 'Удалить свой стиль', () => { removeStyle(p.id); render(); }));
      card.append(sample, tools);
      const choose = () => { closePopup(); applyStyle(view, p); };
      card.addEventListener('click', choose);
      card.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') choose(); });
      grid.append(card);
    }
    const foot = el('div', {});
    Object.assign(foot.style, { marginTop: '8px', display: 'flex', gap: '8px', justifyContent: 'space-between' });
    foot.append(el('button', { textContent: 'Создать стиль из выделенного…', onclick: () => { closePopup(); newStyleDialog(view); } }));
    box.append(styled(el('div', { textContent: 'Стили' }), 'font-weight:600;margin-bottom:6px'), grid, foot,
      styled(el('div', { textContent: 'Стиль применяется к выделенным абзацам. Позже изменённый стиль уже применённые абзацы не меняет.' }), 'font-size:11px;opacity:.7;margin-top:6px'));
  };
  render();
  document.body.append(box);
  popup = box;
  const r = anchor?.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - 440, r?.left ?? 120))}px`;
  box.style.top = `${Math.min(window.innerHeight - 120, (r?.bottom ?? 120) + 4)}px`;
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', onKey, true);
}

/** Новый стиль из оформления абзаца с курсором. */
function newStyleDialog(view: EditorView): void {
  if (!(view.state.selection instanceof TextSelection)) { toast('Поставьте курсор в абзац с нужным оформлением.'); return; }
  dialog((box, close) => {
    const name = el('input', { type: 'text', value: 'Мой стиль', ariaLabel: 'Название стиля' }) as HTMLInputElement;
    box.append(el('h2', { textContent: 'Создать стиль из выделенного' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Название' }), name),
      styled(el('div', { textContent: 'Берётся оформление абзаца с курсором: уровень, выравнивание, интервалы, отступы, шрифт, размер, цвет, жирный, курсив, подчёркнутый.' }), 'font-size:12px;opacity:.75'),
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { class: 'primary', textContent: 'Создать', onclick: () => {
          const label = name.value.trim() || 'Мой стиль';
          saveStyle(styleFromSelection(view, label));
          close();
          toast(`Стиль «${label}» создан: он в галерее стилей.`);
        } })));
    name.select();
  });
}

/** Правка стиля: название (у своих), шрифт, размер, начертание, цвет, выравнивание, интервалы, отступы. */
function styleDialog(view: EditorView, p: StylePreset): void {
  dialog((box, close) => {
    const num = (v: number | null | undefined, label: string, step = '1') => el('input', { type: 'number', step, value: v == null ? '' : String(v), ariaLabel: label }) as HTMLInputElement;
    const name = el('input', { type: 'text', value: p.label, ariaLabel: 'Название стиля', disabled: !!p.builtin }) as HTMLInputElement;
    const font = el('input', { type: 'text', value: p.run.font ?? '', placeholder: 'как в документе', ariaLabel: 'Шрифт' }) as HTMLInputElement;
    const size = num(p.run.size, 'Размер, pt (пусто — как в документе)', '0.5');
    const bold = el('input', { type: 'checkbox', checked: !!p.run.bold, ariaLabel: 'Полужирный' }) as HTMLInputElement;
    const italic = el('input', { type: 'checkbox', checked: !!p.run.italic, ariaLabel: 'Курсив' }) as HTMLInputElement;
    const under = el('input', { type: 'checkbox', checked: !!p.run.underline, ariaLabel: 'Подчёркнутый' }) as HTMLInputElement;
    const autoColor = el('input', { type: 'checkbox', checked: !p.run.color, ariaLabel: 'Цвет текста: как в документе' }) as HTMLInputElement;
    const color = el('input', { type: 'color', value: p.run.color || '#000000', ariaLabel: 'Цвет текста' }) as HTMLInputElement;
    const align = el('select', { ariaLabel: 'Выравнивание' }) as HTMLSelectElement;
    for (const [v, t] of [['', 'как в документе'], ['left', 'по левому краю'], ['center', 'по центру'], ['right', 'по правому краю'], ['justify', 'по ширине']]) align.add(new Option(t, v));
    align.value = p.para.align ?? '';
    const before = num(p.para.before, 'Интервал перед, pt'), after = num(p.para.after, 'Интервал после, pt'), line = num(p.para.line, 'Межстрочный, множитель', '0.05');
    const first = num(p.para.first, 'Красная строка, pt'), indent = num(p.para.indent, 'Отступ слева, pt');
    const row = (label: string, ...c: HTMLElement[]) => el('div', { class: 'dlg-row' }, el('label', { textContent: label }), ...c);
    const n = (i: HTMLInputElement): number | null => (i.value.trim() === '' || !Number.isFinite(Number(i.value)) ? null : Number(i.value));
    box.append(el('h2', { textContent: p.builtin ? `Изменить стиль «${p.label}»` : 'Изменить стиль' }),
      row('Название', name), row('Шрифт', font), row('Размер, pt', size),
      row('Начертание', el('label', {}, bold, ' Ж'), el('label', {}, italic, ' К'), el('label', {}, under, ' Ч')),
      row('Цвет', color, el('label', {}, autoColor, ' как в документе')),
      row('Выравнивание', align), row('Интервал, pt', before, after), row('Межстрочный', line), row('Отступы, pt', first, indent),
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { class: 'primary', textContent: 'Сохранить', onclick: () => {
          const next: StylePreset = {
            ...p, label: p.builtin ? p.label : name.value.trim() || p.label,
            run: { font: font.value.trim() || null, size: n(size), bold: bold.checked, italic: italic.checked, underline: under.checked, color: autoColor.checked ? null : color.value },
            para: { align: (align.value || null) as StylePara['align'], before: n(before), after: n(after), line: n(line), first: n(first), indent: n(indent) },
          };
          saveStyle(next);
          close();
          toast(`Стиль «${next.label}» сохранён. Применить его к абзацам — в галерее стилей.`);
        } })));
  }, false);
}
