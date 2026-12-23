// SPDX-License-Identifier: AGPL-3.0-or-later
// Переход «Трансформация» (Morph, p159:morph) в показе: объекты двух соседних слайдов с одинаковыми именами (и видом) плавно
// переходят из положения, размера, поворота и цвета заливки предыдущего слайда в положение нового; остальные объекты
// предыдущего слайда растворяются, новые появляются. Web Animations API (Chromium 84+), без WebGL.
// Сопоставление упрощённое: по имени и виду объекта (в PowerPoint ещё по содержимому и форме); текст не «перетекает» по словам.

import type { Obj, Slide } from './model';
import { EMU_PER_PX } from './model';
import { reducedMotion } from './transitions';

const px = (v: number) => v / EMU_PER_PX;

/** Пары объектов верхнего уровня: имя и вид совпадают, каждый объект в одной паре. */
export function matchObjects(prev: Slide, next: Slide): [Obj, Obj][] {
  const used = new Set<number>();
  const out: [Obj, Obj][] = [];
  for (const n of next.objs) {
    if (!n.name) continue;
    const p = prev.objs.find((o) => !used.has(o.id) && o.name === n.name && o.kind === n.kind);
    if (p) { used.add(p.id); out.push([p, n]); }
  }
  return out;
}

const solid = (f: Obj['fill']): string | null => (typeof f === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(f) ? f : null);

/**
 * Запускает трансформацию. prevEl остаётся поверх и растворяется (парные объекты в нём скрыты), в nextEl парные
 * объекты едут из положения prev; done вызывается в конце. false — переход не запущен (вызывающий рисует обычную смену).
 */
export function playMorph(stage: HTMLElement, prevEl: HTMLElement, nextEl: HTMLElement, prev: Slide, next: Slide, ms: number, done: () => void): boolean {
  if (reducedMotion() || typeof nextEl.animate !== 'function') return false;
  const pairs = matchObjects(prev, next);
  const pairedNext = new Set(pairs.map(([, n]) => n.id));
  // Слои снизу вверх: фон нового слайда, фон прежнего (растворяется), объекты нового, объекты прежнего (растворяются).
  // Фоны разнесены, чтобы белый фон прежнего слайда не закрывал едущие объекты «дымкой».
  const bgNext = nextEl.cloneNode(false) as HTMLElement;
  const bgPrev = prevEl.cloneNode(false) as HTMLElement;
  bgNext.dataset.morphBg = '1';
  bgPrev.dataset.morphBg = '1';
  const nextBg = nextEl.style.background;
  nextEl.style.background = 'transparent';
  prevEl.style.background = 'transparent';
  stage.replaceChildren(bgNext, bgPrev, nextEl, prevEl);
  prevEl.style.pointerEvents = 'none';
  const find = (root: HTMLElement, id: number) => root.querySelector<HTMLElement>(`:scope > .obj[data-id="${id}"]`);
  const opts: KeyframeAnimationOptions = { duration: ms, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'both' };
  const anims: Animation[] = [];
  for (const [p, n] of pairs) {
    const pe = find(prevEl, p.id), ne = find(nextEl, n.id);
    if (pe) pe.style.visibility = 'hidden';
    if (!ne) continue;
    const rot = (o: Obj) => `rotate(${o.rot ?? 0}deg)${o.flipH ? ' scaleX(-1)' : ''}${o.flipV ? ' scaleY(-1)' : ''}`;
    // Пропорции почти те же — едем через transform: без перевёрстки на каждом кадре, текст растёт вместе с объектом.
    const sx = p.w / n.w, sy = p.h / n.h;
    if (sx > 0 && sy > 0 && Math.abs(sx / sy - 1) < 0.15) {
      ne.style.willChange = 'transform';
      anims.push(ne.animate([
        { transform: `translate(${px(p.x + p.w / 2 - n.x - n.w / 2)}px,${px(p.y + p.h / 2 - n.y - n.h / 2)}px) ${rot(p)} scale(${sx},${sy})` },
        { transform: `translate(0px,0px) ${rot(n)} scale(1,1)` },
      ], opts));
    } else {
      anims.push(ne.animate([
        { left: `${px(p.x)}px`, top: `${px(p.y)}px`, width: `${px(p.w)}px`, height: `${px(p.h)}px`, transform: rot(p) },
        { left: `${px(n.x)}px`, top: `${px(n.y)}px`, width: `${px(n.w)}px`, height: `${px(n.h)}px`, transform: rot(n) },
      ], opts));
    }
    // Цвет заливки фигуры: из цвета предыдущей в цвет новой.
    const a = solid(p.fill), b = solid(n.fill);
    const path = ne.querySelector<SVGPathElement>('svg.shape path');
    if (a && b && a !== b && path) anims.push(path.animate([{ fill: a }, { fill: b }], opts));
  }
  // Новые объекты появляются, непарные старые растворяются вместе с фоном предыдущего слайда.
  for (const o of next.objs) if (!pairedNext.has(o.id)) { const e = find(nextEl, o.id); if (e && e.style.visibility !== 'hidden') anims.push(e.animate([{ opacity: 0 }, { opacity: 1 }], opts)); }
  const fade = prevEl.animate([{ opacity: 1 }, { opacity: 0 }], opts);
  anims.push(fade, bgPrev.animate([{ opacity: 1 }, { opacity: 0 }], opts));
  let finished = false;
  const finish = () => { if (finished) return; finished = true; for (const a of anims) a.cancel(); if (stage.contains(prevEl) || stage.contains(nextEl)) { nextEl.style.background = nextBg; stage.replaceChildren(nextEl); done(); } };
  fade.onfinish = finish;
  fade.oncancel = () => { if (!finished) finish(); };
  return true;
}
