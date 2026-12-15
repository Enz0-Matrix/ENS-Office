// SPDX-License-Identifier: AGPL-3.0-or-later
// Общее правило положения выпадающих окон ленты (палитры, список шрифтов, меню регистра и интервалов).
// Левый край окна равен левому краю кнопки; окно не заезжает на саму кнопку: открывается вниз,
// если места мало, то вверх, а если не помещается нигде, то в большей из сторон с прокруткой.

export interface Anchor { left: number; top: number; bottom: number }

/** Поставить уже добавленное в документ окно `el` (position: fixed) у кнопки `a`. */
export function placePopup(el: HTMLElement, a: Anchor): void {
  const gap = 2, edge = 4;
  el.style.maxHeight = '';
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = `${Math.max(edge, Math.min(a.left, window.innerWidth - w - edge))}px`;
  const below = window.innerHeight - a.bottom - gap - edge;
  const above = a.top - gap - edge;
  if (h <= below) { el.style.top = `${a.bottom + gap}px`; return; }
  if (h <= above) { el.style.top = `${a.top - gap - h}px`; return; }
  if (below >= above) {
    el.style.top = `${a.bottom + gap}px`;
    el.style.maxHeight = `${Math.max(80, below)}px`;
  } else {
    const mh = Math.max(80, above);
    el.style.maxHeight = `${mh}px`;
    el.style.top = `${Math.max(edge, a.top - gap - Math.min(h, mh))}px`;
  }
  el.style.overflowY = 'auto';
}
