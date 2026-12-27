// SPDX-License-Identifier: AGPL-3.0-or-later
// PDF не знает про строки: программы дробят их на куски. Собираем куски одной строки по базовой линии и близости.

import type { PageObject } from './engine-types';

/**
 * Для каждого объекта — номера объектов его строки (не текст — только он сам).
 * `aspect` — высота страницы, делённая на ширину: координаты объектов заданы в долях сторон.
 */
export function lines(objects: PageObject[], aspect: number): Map<number, number[]> {
  const out = new Map<number, number[]>(objects.map((o) => [o.i, [o.i]]));
  const text = objects.filter((o) => o.kind === 'text').sort((a, b) => a.x - b.x);
  const open: { y: number; h: number; right: number; ids: number[] }[] = [];
  for (const o of text) {
    const line = open.find((l) => {
      const overlap = Math.min(l.y + l.h, o.y + o.h) - Math.max(l.y, o.y);
      // Промежуток не больше полутора высот строки: дальше это уже другая колонка.
      return overlap > 0.5 * Math.min(l.h, o.h) && o.x - l.right < 1.5 * Math.max(l.h, o.h) * aspect;
    });
    if (!line) { open.push({ y: o.y, h: o.h, right: o.x + o.w, ids: out.get(o.i)! }); continue; }
    line.ids.push(o.i);
    out.set(o.i, line.ids);
    line.right = Math.max(line.right, o.x + o.w);
  }
  return out;
}

/**
 * Строки того же абзаца, что и объект `start`: тот же кегль и шаг строк, общий левый край (у первой может быть
 * отступ). Короткая строка кончает абзац. Возвращает номера объектов сверху вниз.
 */
export function paragraph(objects: PageObject[], line: Map<number, number[]>, start: number, aspect: number): number[] {
  interface Row { ids: number[]; x: number; y: number; right: number; h: number; size: number; text: string }
  const rows = [...new Set(line.values())].flatMap((ids): Row[] => {
    const list = objects.filter((o) => ids.includes(o.i) && o.kind === 'text');
    if (!list.length) return [];
    const main = list.reduce((a, b) => ((b.text?.length ?? 0) > (a.text?.length ?? 0) ? b : a));
    const text = [...list].sort((a, b) => a.x - b.x).map((o) => o.text ?? '').join('').trim();
    return [{ ids, x: Math.min(...list.map((o) => o.x)), y: main.y, right: Math.max(...list.map((o) => o.x + o.w)), h: main.h, size: main.size ?? 0, text }];
  }).sort((a, b) => a.y - b.y);
  const first = rows.find((r) => r.ids.includes(start));
  if (!first) return [];
  const out = [first];
  let step = 0;
  const em = (r: Row) => (r.h * aspect);
  const near = (from: Row, down: boolean): Row | undefined => {
    const list = rows.filter((r) => (down ? r.y > from.y + from.h * 0.5 : r.y < from.y - from.h * 0.5) && Math.min(r.right, from.right) > Math.max(r.x, from.x));
    const r = down ? list[0] : list.at(-1);
    if (!r || Math.abs(r.size - first.size) > 0.6) return undefined;
    // Соседние по высоте строки разной высоты букв: шаг считаем с запасом.
    const gap = Math.abs(r.y - from.y);
    if (gap > 2.4 * Math.max(r.h, from.h) || (step && Math.abs(gap - step) > 0.35 * step)) return undefined;
    return r;
  };
  const right = () => Math.max(...out.map((r) => r.right));
  const left = () => Math.min(...out.map((r) => r.x));
  /** В строке хватило бы места первому слову следующей — значит, перенос не случайный: ею кончается абзац. */
  const short = (r: Row, next: Row, edge: number) => {
    const word = next.text.split(/\s+/)[0].length;
    const width = ((next.right - next.x) * word) / Math.max(1, next.text.length);
    return edge - r.right > 1.2 * width + em(r);
  };
  for (let cur = first; ;) {
    const r = near(cur, false);
    // Сама строка с отступом — первая в абзаце.
    if (!r || short(r, cur, Math.max(right(), r.right)) || cur.x > r.x + em(cur) || r.x < cur.x - 6 * em(cur)) break;
    step ||= cur.y - r.y;
    out.unshift(r);
    const indented = r.x > cur.x + em(cur);
    cur = r;
    if (indented) break;
  }
  for (let cur = out.at(-1)!; ;) {
    const r = near(cur, true);
    if (!r || short(cur, r, Math.max(right(), r.right)) || Math.abs(r.x - (out.length > 1 ? Math.min(...out.slice(1).map((o) => o.x)) : left())) > (out.length > 1 ? em(cur) : 6 * em(cur)) || (out.length === 1 && r.x > cur.x + em(cur))) break;
    step ||= r.y - cur.y;
    out.push(r);
    cur = r;
  }
  return out.flatMap((r) => r.ids);
}
