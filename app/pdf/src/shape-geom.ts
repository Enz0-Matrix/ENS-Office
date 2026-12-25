// SPDX-License-Identifier: AGPL-3.0-or-later
// Геометрия вставляемых объектов: общая для окна и движка.

import type { ShapeKind } from './engine-types';

export const isLine = (k: ShapeKind): boolean => k === 'line' || k === 'arrow' || k === 'arrow2';

/** Вершины многоугольника, вписанного в прямоугольник `a`–`b`. */
export function vertices(kind: ShapeKind, x: number, y: number, w: number, h: number): [number, number][] {
  if (kind === 'triangle') return [[x + w / 2, y], [x + w, y + h], [x, y + h]];
  if (kind === 'diamond') return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
  return Array.from({ length: 10 }, (_, i): [number, number] => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.38 : 1;
    return [x + w / 2 + (Math.cos(a) * r * w) / 2, y + h / 2 + (Math.sin(a) * r * h) / 2];
  });
}

export const NAMES: Record<ShapeKind, string> = {
  line: 'Линия', arrow: 'Стрелка', arrow2: 'Двойная стрелка', rect: 'Прямоугольник', ellipse: 'Овал',
  triangle: 'Треугольник', diamond: 'Ромб', star: 'Звезда', callout: 'Выноска', comment: 'Комментарий',
};
