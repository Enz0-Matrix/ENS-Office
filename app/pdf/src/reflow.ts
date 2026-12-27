// SPDX-License-Identifier: AGPL-3.0-or-later
// Переверстка абзаца: склейка строк в текст, сохранение оформления при правке и перенос по словам.
// Чистые функции без PDFium: геометрию и замеры даёт движок.

/** Текст и для каждого знака — номер куска, чьё у него оформление. */
export interface Styled { text: string; style: number[] }

/** Слова с дефисом, которые переносом не считаются. */
const KEEP_BEFORE = /(^|[^\p{L}])(из|по|во|в|кое)-$/iu;
const KEEP_AFTER = /^(то|либо|нибудь|за|под|таки)([^\p{L}]|$)/iu;

/** Строки абзаца — в один текст: пробел на стыке, а перенос слова по дефису убирается. */
export function joinLines(lines: Styled[]): Styled {
  let text = '';
  const style: number[] = [];
  for (const line of lines) {
    const next = line.text.replace(/^\s+/, '');
    const from = line.text.length - next.length;
    const body = next.replace(/\s+$/, '');
    if (!body) continue;
    if (text) {
      if (/\p{L}[-\u00AD]$/u.test(text) && /^\p{Ll}/u.test(body)) {
        if (text.endsWith('\u00AD') || (!KEEP_BEFORE.test(text) && !KEEP_AFTER.test(body))) { text = text.slice(0, -1); style.pop(); }
      } else { text += ' '; style.push(style.at(-1)!); }
    }
    text += body;
    style.push(...line.style.slice(from, from + body.length));
  }
  return { text, style };
}

/** Оформление нового текста: общее начало и конец сохраняют своё, вписанное берёт оформление знака перед ним. */
export function restyleEdit(old: Styled, next: string): number[] {
  let a = 0;
  while (a < old.text.length && a < next.length && old.text[a] === next[a]) a++;
  let b = 0;
  while (b < old.text.length - a && b < next.length - a && old.text[old.text.length - 1 - b] === next[next.length - 1 - b]) b++;
  const insert = old.style[a > 0 ? a - 1 : 0] ?? 0;
  return [...old.style.slice(0, a), ...Array<number>(next.length - a - b).fill(insert), ...old.style.slice(old.style.length - b)];
}

/** Кусок слова в одном оформлении. */
export interface Run { text: string; style: number }
export interface Word { runs: Run[]; width: number }
export interface Line { words: Word[]; /** Последняя строка абзаца: по ширине не растягивается. */ last: boolean }

export function words(s: Styled, measure: (text: string, style: number) => number): Word[][] {
  const out: Word[][] = [];
  let at = 0;
  for (const part of s.text.split('\n')) {
    const list: Word[] = [];
    for (const m of part.matchAll(/\S+/g)) {
      const runs: Run[] = [];
      for (let i = 0; i < m[0].length; i++) {
        const style = s.style[at + m.index + i];
        if (runs.at(-1)?.style === style) runs.at(-1)!.text += m[0][i]; else runs.push({ text: m[0][i], style });
      }
      list.push({ runs, width: runs.reduce((w, r) => w + measure(r.text, r.style), 0) });
    }
    out.push(list);
    at += part.length + 1;
  }
  return out;
}

/** Жадный перенос по словам; `width(n)` — ширина n-й строки (у первой бывает отступ). Длинное слово не режется. */
export function wrap(paragraphs: Word[][], space: number, width: (line: number) => number): Line[] {
  const out: Line[] = [];
  for (const list of paragraphs) {
    let line: Word[] = [];
    let used = 0;
    for (const word of list) {
      // Полпункта запаса: прежний текст при тех же словах должен лечь так же.
      if (line.length && used + space + word.width > width(out.length) + 0.5) { out.push({ words: line, last: false }); line = []; }
      used = line.length ? used + space + word.width : word.width;
      line.push(word);
    }
    out.push({ words: line, last: true });
  }
  return out;
}
