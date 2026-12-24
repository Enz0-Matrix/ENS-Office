// SPDX-License-Identifier: AGPL-3.0-or-later
// Анимации объектов в показе: пресеты PowerPoint (вход, выход, выделение, путь) через Web Animations API (Chromium 84+).
// Что не распознано, показывается выцветанием (вход и выход) или пульсацией (выделение): предупреждение даёт чтение файла.

import { extraFx } from './anim-fx';
import type { AnimEffect, Step } from './model';
import { reducedMotion } from './transitions';

/** Что анимируется на отрисованном слайде: объект или один его абзац. */
export function fxTarget(slideEl: Element, fx: AnimEffect): HTMLElement | null {
  const obj = slideEl.querySelector<HTMLElement>(`:scope > .obj[data-id="${fx.id}"]`);
  return fx.para == null || !obj ? obj : (obj.querySelector('.paras')?.children[fx.para] as HTMLElement | undefined) ?? null;
}

/** Абзацы, которых к этому щелчку ещё нет (появятся позже) или уже нет, — прячутся на отрисованном слайде. */
export function hideParagraphs(slideEl: Element, steps: Step[] | undefined, step: number, fired?: Map<number, number>): void {
  const done = doneSteps(steps ?? [], step, fired);
  (steps ?? []).forEach((st, i) => {
    for (const fx of st.fx ?? []) {
      if (fx.para == null || !(fx.cls === 'entr' ? !done[i] : fx.cls === 'exit' && done[i])) continue;
      const el = fxTarget(slideEl, fx);
      if (el) el.style.visibility = 'hidden';
    }
  });
}

/** Какие шаги уже сыграны: обычные — до step, триггерные — по числу щелчков на их объекте. */
export function doneSteps(steps: Step[], step: number, fired: Map<number, number> = new Map()): boolean[] {
  const seen = new Map<number, number>();
  return steps.map((st, i) => {
    if (st.trigger == null) return i < step;
    const k = seen.get(st.trigger) ?? 0;
    seen.set(st.trigger, k + 1);
    return k < (fired.get(st.trigger) ?? 0);
  });
}

/** Смещение «Вылета» и «Волны» по битовой маске сторон presetSubtype (1 сверху, 2 справа, 4 снизу, 8 слева). */
function fromSide(sub: number, w: number, h: number): [number, number] {
  if (sub & 1) return [0, -h];
  if (sub & 2) return [w, 0];
  if (sub & 8) return [-w, 0];
  return [0, h];
}

/** Точки пути движения PowerPoint «M x y L x y C … Z E» (доли слайда): кривые разбиваются на отрезки. */
export function pathPoints(path: string): [number, number][] {
  const out: [number, number][] = [];
  const t = path.replace(/[A-DF-Za-df-z]/g, (c) => ` ${c} `).replace(/(^|\s)E(\s|$)/g, ' E ').trim().split(/\s+/);
  let cmd = '';
  let nums: number[] = [];
  const at = (): [number, number] => out[out.length - 1] ?? [0, 0];
  const curve = (pts: [number, number][]) => {
    // Кривая Безье любой степени (алгоритм де Кастельжо), 16 точек.
    for (let i = 1; i <= 16; i++) {
      let q = pts;
      while (q.length > 1) q = q.slice(1).map((p, j): [number, number] => [q[j][0] + (p[0] - q[j][0]) * (i / 16), q[j][1] + (p[1] - q[j][1]) * (i / 16)]);
      out.push(q[0]);
    }
  };
  const flush = () => {
    if (cmd === 'M' || cmd === 'L') for (let i = 0; i + 1 < nums.length; i += 2) out.push([nums[i], nums[i + 1]]);
    else if (cmd === 'C') for (let i = 0; i + 5 < nums.length; i += 6) curve([at(), [nums[i], nums[i + 1]], [nums[i + 2], nums[i + 3]], [nums[i + 4], nums[i + 5]]]);
    else if (cmd === 'Q') for (let i = 0; i + 3 < nums.length; i += 4) curve([at(), [nums[i], nums[i + 1]], [nums[i + 2], nums[i + 3]]]);
    else if (cmd === 'Z' && out.length) out.push(out[0]);
    nums = [];
  };
  for (const tok of t) {
    if (/^[A-Za-z]$/.test(tok)) { flush(); cmd = tok.toUpperCase(); } else if (!isNaN(+tok)) nums.push(+tok);
  }
  flush();
  return out;
}

/** Разбить текст на буквы или слова (в показе и просмотре); слова не разрываются при переносе строки. */
export function splitText(el: HTMLElement, type: 'lt' | 'wd'): HTMLElement[] {
  const done = [...el.querySelectorAll<HTMLElement>('.fx-unit')];
  if (done.length) return done; // повторный эффект на том же объекте
  const root = el.querySelector<HTMLElement>('.paras') ?? el;
  const nodes: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent?.trim() && !n.parentElement?.closest('.bullet, .fx-unit')) nodes.push(n as Text);
  const units: HTMLElement[] = [];
  const span = (text: string, cls: string) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; s.style.display = 'inline-block'; s.style.whiteSpace = 'pre'; return s; };
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    for (const part of n.textContent!.split(/(\s+)/)) {
      if (!part.trim()) { frag.append(part); continue; }
      const word = span('', type === 'wd' ? 'fx-unit' : 'fx-word');
      if (type === 'wd') { word.textContent = part; units.push(word); }
      else for (const ch of part) { const u = span(ch, 'fx-unit'); word.append(u); units.push(u); }
      frag.append(word);
    }
    n.replaceWith(frag);
  }
  return units;
}

/**
 * Запускает эффект на объекте. Вход: объект заранее скрыт (visibility), здесь показывается и проигрывается;
 * выход: проигрывается и объект скрывается; выделение и путь не меняют видимость.
 * w, h — размер слайда в пикселях (для вылета и пути).
 */
export function playEffect(el: HTMLElement, fx: AnimEffect, w: number, h: number): void {
  if (fx.iterate && fx.cls !== 'path') {
    const units = splitText(el, fx.iterate.type);
    if (units.length) {
      const one: AnimEffect = { ...fx, iterate: undefined };
      // Рамка и фон видны сразу, по очереди идёт текст (как в PowerPoint).
      if (fx.cls === 'entr') el.style.visibility = '';
      const gap = fx.iterate.gap * Math.max(fx.dur, 1);
      units.forEach((u, i) => playEffect(u, { ...one, delay: fx.delay + i * gap }, w, h));
      if (fx.cls === 'exit') window.setTimeout(() => { el.style.visibility = 'hidden'; }, fx.delay + (units.length - 1) * gap + fx.dur);
      return;
    }
  }
  const dur = Math.max(fx.dur, 1);
  const noMove = reducedMotion();
  const easing = fx.accel || fx.decel ? `cubic-bezier(${(fx.accel ?? 0) * 0.67},0,${1 - (fx.decel ?? 0) * 0.67},1)` : 'linear';
  const times = fx.repeat && fx.repeat > 0 ? fx.repeat : fx.repeat ? Infinity : 1;
  const opts: KeyframeAnimationOptions = { duration: dur, delay: fx.delay, fill: 'both', easing, iterations: times * (fx.autoRev ? 2 : 1), direction: fx.autoRev ? 'alternate' : 'normal' };
  const hide = () => { el.style.visibility = 'hidden'; };
  /** Конец эффекта: перемотка возвращает начальный вид, автореверс тоже кончается в начале. */
  const settle = (a: Animation) => {
    a.onfinish = () => {
      const back = !!fx.rewind || !!fx.autoRev;
      if (fx.cls === 'entr') { if (back) hide(); a.cancel(); }
      else if (fx.cls === 'exit') { if (!back) hide(); a.cancel(); }
      else if (back) a.cancel();
    };
  };
  const more = fx.cls === 'entr' || fx.cls === 'exit' ? extraFx(fx.preset) : undefined;
  if (more) {
    const out = fx.cls === 'exit';
    if (!out) el.style.visibility = '';
    const k = noMove ? [{ opacity: 0 }, { opacity: 1 }] : more.frames(fx.sub || more.dir || 0, el.offsetWidth, el.offsetHeight, h);
    settle(el.animate(k, { ...opts, direction: out ? (fx.autoRev ? 'alternate-reverse' : 'reverse') : opts.direction }));
    return;
  }
  if (fx.cls === 'entr') {
    el.style.visibility = '';
    let k: Keyframe[];
    if (fx.preset === 2 && !noMove) { const [dx, dy] = fromSide(fx.sub, w, h); k = [{ transform: `translate(${dx}px,${dy}px)`, opacity: 1 }, { transform: 'none', opacity: 1 }]; }
    else if (fx.preset === 22 && !noMove) k = [{ clipPath: wipeFrom(fx.sub, false), opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }];
    else if (fx.preset === 53 && !noMove) k = [{ transform: 'scale(.01)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    else if (fx.preset === 1) k = [{ opacity: 0 }, { opacity: 1 }];
    else k = [{ opacity: 0 }, { opacity: 1 }];
    settle(el.animate(k, fx.preset === 1 ? { ...opts, duration: 1 } : opts));
    return;
  }
  if (fx.cls === 'exit') {
    let k: Keyframe[];
    if (fx.preset === 2 && !noMove) { const [dx, dy] = fromSide(fx.sub, w, h); k = [{ transform: 'none' }, { transform: `translate(${dx}px,${dy}px)` }]; }
    else if (fx.preset === 22 && !noMove) k = [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: wipeFrom(fx.sub, true) }];
    else if (fx.preset === 53 && !noMove) k = [{ transform: 'none', opacity: 1 }, { transform: 'scale(.01)', opacity: 0 }];
    else k = [{ opacity: 1 }, { opacity: 0 }];
    settle(el.animate(k, fx.preset === 1 ? { ...opts, duration: 1 } : opts));
    return;
  }
  if (fx.cls === 'emph') {
    if (noMove) return;
    if (emphColor(el, fx, opts, settle)) return;
    const k: Keyframe[] = fx.preset === 8 ? [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }]
      : fx.preset === 6 ? [{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }]
      : fx.preset === 32 ? [0, 8, -8, 6, -4, 0].map((d) => ({ rotate: `${d}deg` }))
      : fx.preset === 9 ? [{ opacity: 1 }, { opacity: 0.5 }]
      : [{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }];
    settle(el.animate(k, { ...opts, fill: fx.preset === 8 || fx.preset === 26 ? 'none' : 'both' }));
    return;
  }
  // путь движения
  if (!fx.path || noMove) return;
  const pts = pathPoints(fx.path);
  if (!pts.length) return;
  const all: [number, number][] = [[0, 0], ...pts];
  const len = [0];
  for (let i = 1; i < all.length; i++) len.push(len[i - 1] + Math.hypot((all[i][0] - all[i - 1][0]) * w, (all[i][1] - all[i - 1][1]) * h));
  const total = len[len.length - 1] || 1;
  // translate, а не transform: поворот самой фигуры сохраняется и путь не поворачивается вместе с ней.
  const k: Keyframe[] = all.map(([x, y], i) => ({ translate: `${x * w}px ${y * h}px`, offset: len[i] / total }));
  settle(el.animate(k, opts));
}

/** Сдвиг цвета фильтром: затемнение, осветление, обесцвечивание, дополнительный цвет. */
const TINT: Record<number, string> = { 24: 'brightness(.7)', 30: 'brightness(1.35)', 25: 'saturate(.2)', 21: 'hue-rotate(180deg)' };

/** Цветовые эффекты выделения; false — эффект не из них. */
function emphColor(el: HTMLElement, fx: AnimEffect, opts: KeyframeAnimationOptions, settle: (a: Animation) => void): boolean {
  if (TINT[fx.preset]) {
    const base = el.style.filter;
    settle(el.animate([{ filter: `${base} ${base ? '' : TINT[fx.preset].replace(/\(.*\)/, fx.preset === 21 ? '(0deg)' : '(1)')}`.trim() || 'none' }, { filter: `${base} ${TINT[fx.preset]}`.trim() }], opts));
    return true;
  }
  const to = fx.color;
  if (!to || ![1, 3, 7, 27].includes(fx.preset)) return false;
  const run = (targets: Iterable<Element>, prop: 'fill' | 'stroke' | 'color' | 'backgroundColor') => {
    for (const t of targets) {
      const from = getComputedStyle(t)[prop];
      const k: Keyframe[] = fx.preset === 27 ? [{ [prop]: from }, { [prop]: to }, { [prop]: from }] : [{ [prop]: from }, { [prop]: to }];
      settle(t.animate(k, opts));
    }
  };
  if (fx.preset === 3) {
    // У фрагментов свой цвет, поэтому красится каждый, а не только надпись.
    run(el.matches('p, .para') ? [el, ...el.querySelectorAll('span')] : el.querySelectorAll('.paras, .paras span'), 'color');
  } else {
    const shapes = el.querySelectorAll('svg.shape path');
    if (shapes.length) run(shapes, fx.preset === 7 ? 'stroke' : 'fill');
    else if (fx.preset !== 7) run([el], 'backgroundColor');
  }
  return true;
}

/** Начало «Развертки»: с какой стороны открывается объект (маска сторон как у вылета; по умолчанию слева). */
function wipeFrom(sub: number, out: boolean): string {
  const full = 'inset(0 0 0 0)';
  const hid = sub & 1 ? 'inset(0 0 100% 0)' : sub & 2 ? 'inset(0 0 0 100%)' : sub & 4 ? 'inset(100% 0 0 0)' : 'inset(0 100% 0 0)';
  return out ? hid : hid || full;
}
