// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий набор курсоров мыши для работы с объектами (фигуры, картинки, диаграммы, таблицы): перемещение, размер по 8 направлениям
// с учётом угла поворота объекта, поворот, захват. Только CSS `cursor` и вложенный SVG (`data:`), Chromium 128.
// У `cursor: url()` всегда есть запасное значение: если картинка не загрузилась, остаётся «рука».

/** Ручка размера: сторона или угол рамки объекта в его собственных осях. */
export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/** Куда «смотрит» ручка, градусы по часовой стрелке от направления вверх. */
const DIRECTION: Record<Handle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };

const RESIZE_BY_STEP = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'] as const;

/**
 * Курсор размера для ручки объекта, повёрнутого на `angleDeg` (по часовой стрелке): направление ручки
 * поворачивается вместе с объектом и округляется до 45 градусов. У неповёрнутого объекта: n и s это `ns-resize`,
 * e и w это `ew-resize`, ne и sw это `nesw-resize`, nw и se это `nwse-resize`.
 */
export function resizeCursor(handle: Handle, angleDeg = 0): string {
  const turned = (((DIRECTION[handle] + angleDeg) % 180) + 180) % 180;
  return RESIZE_BY_STEP[Math.round(turned / 45) % 4];
}

/** Стрелка по кругу, 24 на 24, горячая точка в центре. */
const ROTATE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">`
  + `<path d="M12 4.5a7.5 7.5 0 1 0 7.2 5.4" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`
  + `<path d="M12 4.5a7.5 7.5 0 1 0 7.2 5.4" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round"/>`
  + `<path d="M15.5 3.5 19.5 9.7 12.6 9.4Z" fill="#111" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>`;

/** Курсор поворота: стрелка по кругу; запасное значение `grab` (если картинка недоступна). */
export function rotateCursor(): string {
  return `url("data:image/svg+xml,${encodeURIComponent(ROTATE_SVG)}") 12 12, grab`;
}

/** Курсор перемещения объекта. */
export const moveCursor = 'move';
/** Рука: объект можно взять. */
export const grabCursor = 'grab';
/** Рука сжата: объект несут. */
export const grabbingCursor = 'grabbing';
/** Выделение ячеек и вставка из буфера (крест ячейки). */
export const cellCursor = 'cell';
/** Маркер заполнения и рисование фигуры. */
export const crosshairCursor = 'crosshair';
/** Граница столбца и строки. */
export const columnResizeCursor = 'col-resize';
export const rowResizeCursor = 'row-resize';

/** Поставить курсор элементу (пустое значение возвращает курсор по умолчанию). */
export function applyCursor(el: HTMLElement, value: string | null): void {
  el.style.cursor = value ?? '';
}

/** Курсор на всю страницу на время перетаскивания (мышь уходит за пределы объекта). `null` снимает. */
export function setBodyCursor(value: string | null): void {
  document.body.style.cursor = value ?? '';
}
