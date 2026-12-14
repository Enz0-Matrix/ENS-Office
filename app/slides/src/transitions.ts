// SPDX-License-Identifier: AGPL-3.0-or-later
// Переходы между слайдами в показе. Объёмные (p14:prism, flip, switch) — CSS 3D, Chromium 128 (perspective, preserve-3d,
// backface-visibility, Web Animations API). Остальные переходы PowerPoint 2010+ показываются проще: сдвигом или
// выцветанием, и об этом предупреждает чтение файла (`p14Loss`). Запись переходов обратно — в pptx-write.ts.

/** Переходы PowerPoint 2010 (пространство p14): имя элемента → название в PowerPoint и как показываем. */
export const P14: Record<string, { ru: string; how: 'cube' | 'flip' | 'slide' | 'fade' | 'morph' }> = {
  morph: { ru: 'Трансформация', how: 'morph' },
  prism: { ru: 'Призма', how: 'cube' },
  flip: { ru: 'Переворот', how: 'flip' },
  switch: { ru: 'Переключение', how: 'flip' },
  gallery: { ru: 'Галерея', how: 'slide' },
  conveyor: { ru: 'Конвейер', how: 'slide' },
  ferris: { ru: 'Колесо обозрения', how: 'slide' },
  pan: { ru: 'Панорама', how: 'slide' },
  vortex: { ru: 'Водоворот', how: 'fade' },
  ripple: { ru: 'Рябь', how: 'fade' },
  glitter: { ru: 'Блеск', how: 'fade' },
  honeycomb: { ru: 'Соты', how: 'fade' },
  flash: { ru: 'Вспышка', how: 'fade' },
  shred: { ru: 'Измельчение', how: 'fade' },
  window: { ru: 'Окно', how: 'fade' },
  doors: { ru: 'Двери', how: 'fade' },
  reveal: { ru: 'Открытие', how: 'fade' },
};

/** Текст предупреждения при открытии; null — переход показывается как в PowerPoint (с точностью до вида). */
export function p14Loss(kind: string): string | null {
  const t = P14[kind];
  if (!t || t.how === 'cube' || t.how === 'morph') return null;
  const how = t.how === 'flip' ? 'переворотом слайда' : t.how === 'slide' ? 'сдвигом' : 'плавной сменой';
  return `переход «${t.ru}» (в показе заменён ${how})`;
}

export const reducedMotion = (): boolean => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/** Длительность перехода, мс: p14:dur, иначе по spd (slow 1000, med 750, fast 500). */
export const durationOf = (dur?: number, spd?: string): number => dur ?? (spd === 'slow' ? 1000 : spd === 'fast' ? 500 : 750);

type Dir = 'l' | 'r' | 'u' | 'd';
const dirOf = (v?: string): Dir => (v === 'r' || v === 'u' || v === 'd' ? v : 'l');

/**
 * Запускает объёмный переход: старый и новый слайд — две грани куба (или две стороны карточки), куб поворачивается.
 * Возвращает true, если переход запущен (иначе вызывающий рисует обычную смену). `done` вызывается в конце:
 * в сцене остаётся один новый слайд.
 */
export function play3d(stage: HTMLElement, prevEl: HTMLElement, nextEl: HTMLElement, kind: 'cube' | 'flip', dirAttr: string | undefined, ms: number, done: () => void): boolean {
  if (reducedMotion() || typeof nextEl.animate !== 'function') return false;
  const W = stage.clientWidth, H = stage.clientHeight;
  if (!W || !H) return false;
  const dir = dirOf(dirAttr);
  const vertical = dir === 'u' || dir === 'd';
  const depth = vertical ? H : W;
  // Куб: новая грань сбоку (или сверху/снизу); поворот уводит старую грань и приводит новую.
  const sign = dir === 'l' || dir === 'd' ? -1 : 1; // l: новый слайд справа, куб вращается влево
  const axis = vertical ? 'X' : 'Y';
  const rot = (deg: number) => `rotate${axis}(${(vertical ? -deg : deg)}deg)`;
  const scene = document.createElement('div');
  scene.className = 'tr3d';
  scene.style.perspective = `${depth * 2}px`;
  const box = document.createElement('div');
  box.className = 'tr3d-box';
  const face = (el: HTMLElement, tf: string) => {
    const f = document.createElement('div');
    f.className = 'tr3d-face';
    f.style.transform = tf;
    f.append(el);
    return f;
  };
  let from: string, to: string;
  if (kind === 'cube') {
    box.append(face(prevEl, `translateZ(${depth / 2}px)`), face(nextEl, `${rot(-sign * 90)} translateZ(${depth / 2}px)`));
    from = `translateZ(${-depth / 2}px) ${rot(0)}`;
    to = `translateZ(${-depth / 2}px) ${rot(sign * 90)}`;
  } else {
    box.append(face(prevEl, 'rotateY(0deg)'), face(nextEl, 'rotateY(180deg)'));
    from = 'rotateY(0deg)';
    to = `rotateY(${sign * 180}deg)`;
  }
  scene.append(box);
  stage.replaceChildren(scene);
  const finish = () => { if (!scene.isConnected) return; stage.replaceChildren(nextEl); done(); };
  const a = box.animate([{ transform: from }, { transform: to }], { duration: ms, easing: 'ease-in-out', fill: 'forwards' });
  a.onfinish = finish;
  a.oncancel = finish;
  return true;
}
