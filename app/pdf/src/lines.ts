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
