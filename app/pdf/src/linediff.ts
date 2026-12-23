// SPDX-License-Identifier: AGPL-3.0-or-later
// Строка на странице состоит из кусков со своими шрифтами. Чтобы не терять оформление, меняем только те куски,
// которых коснулась правка.

export interface Span { start: number; end: number }

/** Куски a…b (включительно) заменяются одним текстом `text`; остальные остаются как были. null — ничего не менялось. */
export function changed(before: string, after: string, spans: Span[]): { a: number; b: number; text: string } | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let s = 0;
  while (s < max - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  let a = 0;
  spans.forEach((x, i) => { if (x.start <= p) a = i; });
  // Вставка на стыке кусков продолжает предыдущий (как в Word: дописанное к жирному числу — жирное).
  if (a > 0 && before.length - s <= p && p === spans[a].start && spans[a - 1].end === p && !/\s$/.test(before.slice(0, p))) a--;
  let b = spans.findIndex((x, i) => i >= a && x.end >= before.length - s);
  if (b < 0) b = spans.length - 1;
  return { a, b, text: after.slice(spans[a].start, after.length - (before.length - spans[b].end)) };
}

export interface Change { a: number; b: number; text: string }

/**
 * То же, но правок в строке может быть несколько (число в середине и хвост в конце): затронутый отрезок делится
 * по кускам, текст которых остался, чтобы они не потеряли свой шрифт.
 */
export function changes(before: string, after: string, spans: Span[]): Change[] {
  const c = changed(before, after, spans);
  if (!c) return [];
  for (let k = c.a; k <= c.b; k++) {
    const piece = before.slice(spans[k].start, spans[k].end);
    const q = c.text.indexOf(piece);
    if (piece.trim().length < 2 || q < 0 || c.text.indexOf(piece, q + 1) >= 0) continue;
    // Делим перед уцелевшим куском, а если он первый — после него.
    const [first, oldCut, newCut] = k > c.a ? [k, spans[k].start, q] : [k + 1, spans[k].end, q + piece.length];
    if (first > c.b) continue;
    const part = (from: number, to: number, oldFrom: number, oldTo: number, text: string): Change[] =>
      changes(before.slice(oldFrom, oldTo), text, spans.slice(from, to + 1).map((s) => ({ start: s.start - oldFrom, end: s.end - oldFrom })))
        .map((x) => ({ a: x.a + from, b: x.b + from, text: x.text }));
    return [
      ...part(c.a, first - 1, spans[c.a].start, oldCut, c.text.slice(0, newCut)),
      ...part(first, c.b, oldCut, spans[c.b].end, c.text.slice(newCut)),
    ];
  }
  return [c];
}
