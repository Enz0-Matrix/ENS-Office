// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Шрифт…» (как в Word): шрифт, начертание, размер, цвет и заливка, подчёркивание и видоизменение (зачёркнутый, индексы,
// малые и все прописные, тень, контур, приподнятый, утопленный). Применяется только то, что пользователь изменил.

import type { MarkType } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { setMarkOn, setTextStyle } from './editor';
import { FONT_SIZES, FONTS } from '../../shared/src/ribbon';
import { fxCss, schema } from './schema';
import { dialog, el } from './ui';

const EFFECTS: { key: string; label: string }[] = [
  { key: 'strike', label: 'Зачёркнутый' }, { key: 'sup', label: 'Верхний индекс' }, { key: 'sub', label: 'Нижний индекс' },
  { key: 'smallcaps', label: 'Малые прописные' }, { key: 'caps', label: 'Все прописные' }, { key: 'shadow', label: 'Тень' },
  { key: 'outline', label: 'Контур' }, { key: 'emboss', label: 'Приподнятый' }, { key: 'imprint', label: 'Утопленный' },
];
const MARK: Record<string, MarkType> = { strong: schema.marks.strong, em: schema.marks.em, underline: schema.marks.underline, strike: schema.marks.strike, sup: schema.marks.sup, sub: schema.marks.sub };

export function fontDialog(view: EditorView): void {
  const st = view.state;
  const sel = st.selection;
  const marks = sel.empty ? st.storedMarks || sel.$from.marks() : sel.$from.marksAcross(sel.$to) ?? [];
  const ts = schema.marks.textStyle.isInSet(marks);
  const has = (t: MarkType) => !!t.isInSet(marks);
  dialog((box, close) => {
    const dirty = new Set<string>();
    const mark = (k: string) => dirty.add(k);
    const fx = new Set(((ts?.attrs.fx as string | null) ?? '').split(' ').filter(Boolean));
    const flags: Record<string, boolean> = { strong: has(schema.marks.strong), em: has(schema.marks.em), underline: has(schema.marks.underline), strike: has(schema.marks.strike), sup: has(schema.marks.sup), sub: has(schema.marks.sub) };

    const list = el('datalist', { id: 'fd-fonts' }, ...FONTS.map((f) => el('option', { value: f.value })));
    const font = el('input', { type: 'text', value: (ts?.attrs.font as string | null) ?? '', placeholder: 'как в документе', ariaLabel: 'Шрифт' }) as HTMLInputElement;
    font.setAttribute('list', 'fd-fonts');
    const style = el('select', { ariaLabel: 'Начертание' }) as HTMLSelectElement;
    for (const [v, l] of [['', 'Обычный'], ['em', 'Курсив'], ['strong', 'Полужирный'], ['strong em', 'Полужирный курсив']]) style.add(new Option(l, v));
    style.value = [flags.strong ? 'strong' : '', flags.em ? 'em' : ''].filter(Boolean).join(' ');
    const size = el('input', { type: 'number', min: '1', max: '400', step: '0.5', value: String((ts?.attrs.size as number | null) ?? ''), placeholder: 'как в документе', ariaLabel: 'Размер, pt' }) as HTMLInputElement;
    const sizes = el('datalist', { id: 'fd-sizes' }, ...FONT_SIZES.map((s) => el('option', { value: s.value })));
    size.setAttribute('list', 'fd-sizes');
    const color = el('input', { type: 'color', value: (ts?.attrs.color as string | null) ?? '#000000', ariaLabel: 'Цвет текста' }) as HTMLInputElement;
    const auto = el('input', { type: 'checkbox', checked: !ts?.attrs.color, ariaLabel: 'Цвет по умолчанию' }) as HTMLInputElement;
    const bg = el('input', { type: 'color', value: (ts?.attrs.bg as string | null) ?? '#ffff00', ariaLabel: 'Заливка текста' }) as HTMLInputElement;
    const noBg = el('input', { type: 'checkbox', checked: !ts?.attrs.bg, ariaLabel: 'Без заливки' }) as HTMLInputElement;
    const underline = el('input', { type: 'checkbox', checked: flags.underline, ariaLabel: 'Подчёркнутый' }) as HTMLInputElement;
    const preview = el('div', { class: 'fd-preview', textContent: 'Образец текста AaBbЯя 123' });

    const refresh = () => {
      const bold = style.value.includes('strong'), ital = style.value.includes('em');
      const css = [`font-family:${font.value ? `"${font.value}"` : 'inherit'}`, size.value ? `font-size:${Math.min(+size.value || 12, 40)}pt` : '',
        bold ? 'font-weight:700' : '', ital ? 'font-style:italic' : '', auto.checked ? '' : `color:${color.value}`,
        underline.checked ? 'text-decoration:underline' : '', noBg.checked ? '' : `background-color:${bg.value}`, ...fxCss([...fx].filter((k) => !['strike', 'sup', 'sub'].includes(k)).join(' '))];
      if (fx.has('strike')) css.push('text-decoration:line-through');
      preview.setAttribute('style', css.filter(Boolean).join(';'));
    };
    font.addEventListener('input', () => { mark('font'); refresh(); });
    size.addEventListener('input', () => { mark('size'); refresh(); });
    style.addEventListener('change', () => { mark('style'); refresh(); });
    color.addEventListener('input', () => { mark('color'); auto.checked = false; refresh(); });
    auto.addEventListener('change', () => { mark('color'); refresh(); });
    bg.addEventListener('input', () => { mark('bg'); noBg.checked = false; refresh(); });
    noBg.addEventListener('change', () => { mark('bg'); refresh(); });
    underline.addEventListener('change', () => { mark('underline'); refresh(); });

    const boxes = EFFECTS.map(({ key, label }) => {
      const on = key === 'strike' ? flags.strike : key === 'sup' ? flags.sup : key === 'sub' ? flags.sub : fx.has(key);
      const c = el('input', { type: 'checkbox', checked: on, ariaLabel: label }) as HTMLInputElement;
      c.addEventListener('change', () => {
        mark(key);
        if (key === 'strike' || key === 'sup' || key === 'sub') { flags[key] = c.checked; if (c.checked && key === 'sup') { flags.sub = false; boxes.find((b) => b.key === 'sub')!.c.checked = false; } if (c.checked && key === 'sub') { flags.sup = false; boxes.find((b) => b.key === 'sup')!.c.checked = false; } }
        if (c.checked) fx.add(key); else fx.delete(key);
        refresh();
      });
      return { key, c, node: el('label', { class: 'fd-chk' }, c, ` ${label}`) };
    });
    if (flags.strike) fx.add('strike'); if (flags.sup) fx.add('sup'); if (flags.sub) fx.add('sub');

    const apply = () => {
      const patch: Record<string, unknown> = {};
      if (dirty.has('font')) patch.font = font.value.trim() || null;
      if (dirty.has('size')) patch.size = +size.value > 0 ? +size.value : null;
      if (dirty.has('color')) patch.color = auto.checked ? null : color.value;
      if (dirty.has('bg')) patch.bg = noBg.checked ? null : bg.value;
      const fxKeys = EFFECTS.map((e) => e.key).filter((k) => !['strike', 'sup', 'sub'].includes(k) && fx.has(k)); // порядок фиксирован, чтобы документ не зависел от порядка кликов
      const fxChanged = EFFECTS.some((e) => !['strike', 'sup', 'sub'].includes(e.key) && dirty.has(e.key));
      if (fxChanged) patch.fx = fxKeys.join(' ') || null;
      if (Object.keys(patch).length) setTextStyle(patch)(view.state, view.dispatch);
      if (dirty.has('style')) { setMarkOn(MARK.strong, style.value.includes('strong'))(view.state, view.dispatch); setMarkOn(MARK.em, style.value.includes('em'))(view.state, view.dispatch); }
      if (dirty.has('underline')) setMarkOn(MARK.underline, underline.checked)(view.state, view.dispatch);
      if (dirty.has('strike')) setMarkOn(MARK.strike, fx.has('strike'))(view.state, view.dispatch);
      // верхний и нижний индекс взаимно исключают друг друга
      if (dirty.has('sup') || dirty.has('sub')) {
        setMarkOn(MARK.sup, fx.has('sup'))(view.state, view.dispatch);
        setMarkOn(MARK.sub, fx.has('sub'))(view.state, view.dispatch);
      }
    };
    const finish = (ok: boolean) => { close(); if (ok) apply(); view.focus(); };
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(false); if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') finish(true); });
    box.append(
      el('h2', { textContent: 'Шрифт' }), list, sizes,
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Шрифт' }), font),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Начертание' }), style),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Размер, pt' }), size),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Цвет текста' }), color, el('label', { class: 'fd-chk' }, auto, ' авто')),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Заливка текста' }), bg, el('label', { class: 'fd-chk' }, noBg, ' нет')),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Подчёркивание' }), underline),
      el('p', { class: 'hint', textContent: 'Видоизменение' }),
      el('div', { class: 'fd-grid' }, ...boxes.map((b) => b.node)),
      preview,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: () => finish(false) }), el('button', { class: 'primary', textContent: 'ОК', onclick: () => finish(true) })));
    refresh();
    font.focus();
  });
}
