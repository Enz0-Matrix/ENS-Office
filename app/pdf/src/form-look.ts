// SPDX-License-Identifier: AGPL-3.0-or-later
// Вид заполненного поля с русским текстом. PDFium пишет его ссылкой на невложенный шрифт, и буквы выходят
// вразнобой или пропадают. Поэтому буквы кладём контурами (свободный Liberation Sans): вид поля не зависит ни от
// шрифтов в файле, ни от программы, в которой его откроют. Само значение хранится в поле обычной строкой.

/** Ширина знака и его контур (операторы PDF) при кегле `size`, начиная с точки (x, y). */
export interface Glyphs {
  width(ch: string, size: number): number;
  path(ch: string, x: number, y: number, size: number): string;
}

export interface Look {
  /** Размер поля так, как читается текст (после поворота). */
  w: number;
  h: number;
  size: number;
  /** 0 — по левому краю, 1 — по центру, 2 — по правому. */
  align: number;
  multiline: boolean;
  /** Клетки по числу знаков (comb). */
  cells?: number;
}

/** Есть ли буквы, которые PDFium не покажет (всё, что не укладывается в Latin-1). */
export const needsOwnLook = (text: string): boolean => [...text].some((c) => c.codePointAt(0)! > 255);

const measure = (g: Glyphs, text: string, size: number): number => [...text].reduce((s, c) => s + g.width(c, size), 0);

export function wrap(g: Glyphs, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const part of text.split(/\r\n|\r|\n/)) {
    let line = '';
    for (const word of part.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (measure(g, next, size) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = '';
      // Слово длиннее строки режем по буквам.
      for (const c of word) {
        if (line && measure(g, line + c, size) > width) { out.push(line); line = ''; }
        line += c;
      }
    }
    out.push(line);
  }
  return out;
}

/** Строка контуров; `x` — где начинается, `y` — базовая линия. */
export function line(g: Glyphs, text: string, x: number, y: number, size: number): string {
  let out = '';
  for (const c of text) { out += g.path(c, x, y, size); x += g.width(c, size); }
  return out ? `${out}f\n` : '';
}

/** Операторы, рисующие значение поля в прямоугольнике 0 0 w h. */
export function fieldText(g: Glyphs, text: string, look: Look): string {
  const { w, h, align, multiline, cells } = look;
  let size = look.size || Math.min(12, h * 0.66);
  const room = Math.max(1, w - 4);
  const at = (s: string) => (align === 1 ? (w - measure(g, s, size)) / 2 : align === 2 ? w - 2 - measure(g, s, size) : 2);
  if (cells) {
    return [...text].slice(0, cells).map((c, i) => line(g, c, ((i + 0.5) * w) / cells - g.width(c, size) / 2, (h - size * 0.7) / 2, size)).join('');
  }
  if (multiline) {
    let lines = wrap(g, text, size, room);
    while (size > 4 && lines.length * size * 1.15 > h - 2) { size -= 0.5; lines = wrap(g, text, size, room); }
    return lines.map((s, i) => line(g, s, at(s), h - 1 - size * (0.9 + i * 1.15), size)).join('');
  }
  const wide = measure(g, text, size);
  if (wide > room) size = Math.max(4, (size * room) / wide);
  return line(g, text, at(text), (h - size * 0.7) / 2, size);
}
