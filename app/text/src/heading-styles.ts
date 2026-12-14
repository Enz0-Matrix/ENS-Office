// SPDX-License-Identifier: AGPL-3.0-or-later
// Стили заголовков документа (Заголовок 1…9): оформление берётся из самого файла (Word, Р7), а если стилей нет, действует
// наше умолчание из text.css. Хранятся в DocMeta.headingStyles, рисуются через CSS-переменные --hN-*, пишутся в styles.xml.

export interface HeadingStyle {
  /** Шрифт (null: как у основного текста). */
  font: string | null;
  size: number;
  color: string | null;
  bold: boolean;
  italic: boolean;
  /** Интервалы до и после, pt. */
  before: number;
  after: number;
}
export type HeadingStyles = Partial<Record<number, HeadingStyle>>;

/** Выставить переменные заголовков на корне текста; уровни без стиля возвращаются к умолчанию. */
export function applyHeadingStyles(dom: HTMLElement, hs: HeadingStyles | undefined): void {
  for (let n = 1; n <= 9; n++) {
    const s = hs?.[n];
    const set = (name: string, v: string | null) => { if (v == null) dom.style.removeProperty(`--h${n}-${name}`); else dom.style.setProperty(`--h${n}-${name}`, v); };
    set('size', s ? `${s.size}pt` : null);
    set('weight', s ? (s.bold ? '700' : '400') : null);
    set('style', s ? (s.italic ? 'italic' : 'normal') : null);
    set('color', s?.color ?? null);
    set('font', s?.font ? `"${s.font}", var(--doc-font)` : null);
    set('before', s ? `${s.before}pt` : null);
    set('after', s ? `${s.after}pt` : null);
  }
}
