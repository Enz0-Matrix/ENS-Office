// SPDX-License-Identifier: AGPL-3.0-or-later
// Показ переходов между слайдами (и их просмотр в редакторе). Два слоя во всю сцену — прежний и новый слайд — двигаются,
// вырезаются (clip-path) и растворяются через Web Animations API. Всё в пределах Chromium 128, без WebGL.

import { playMorph } from './morph';
import type { Slide } from './model';
import { TRANSITION_LIST, durationOf, findTransition, play3d, reducedMotion, transitionOf } from './transitions';

type K = Keyframe[];

/** Случайные, но повторяемые числа: порядок полос и клеток одинаков при каждом показе. */
function shuffled(n: number): number[] {
  let seed = 7;
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647;
    const j = seed % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const rect = (x: number, y: number, w: number, h: number) => `M${x.toFixed(1)} ${y.toFixed(1)}h${w.toFixed(1)}v${h.toFixed(1)}h${(-w).toFixed(1)}Z`;

/** Маска из множества клеток: у каждой своё время начала (0…1) и длительность; grow задаёт форму клетки по готовности. */
function cells(n: number, start: (i: number) => number, len: number, grow: (i: number, t: number) => string): K {
  const FRAMES = 24;
  return Array.from({ length: FRAMES + 1 }, (_, f) => {
    const t = f / FRAMES;
    let d = '';
    for (let i = 0; i < n; i++) d += grow(i, Math.max(0, Math.min(1, (t - start(i)) / len)));
    return { clipPath: `path("${d}")`, offset: t };
  });
}

/** Сектор часовой стрелки: многоугольник с постоянным числом точек, чтобы кадры плавно переходили друг в друга. */
function sectors(W: number, H: number, angle: (t: number) => [number, number]): K {
  const R = Math.hypot(W, H), N = 40;
  return Array.from({ length: 33 }, (_, f) => {
    const [a0, a1] = angle(f / 32);
    const pts = [`${W / 2}px ${H / 2}px`];
    for (let i = 0; i <= N; i++) {
      const a = a0 + ((a1 - a0) * i) / N;
      pts.push(`${(W / 2 + R * Math.sin(a)).toFixed(1)}px ${(H / 2 - R * Math.cos(a)).toFixed(1)}px`);
    }
    return { clipPath: `polygon(${pts.join(',')})`, offset: f / 32 };
  });
}

/** Сторона движения из dir: «l» — влево, «ru» — вправо вверх. */
const vec = (dir: string): [number, number] => [dir.includes('l') ? -1 : dir.includes('r') ? 1 : 0, dir.includes('u') ? -1 : dir.includes('d') ? 1 : 0];

/** Кадры слоёв: a — прежний слайд, b — новый; aTop — прежний поверх нового. */
interface Plan { a?: K; b?: K; aTop?: boolean; flash?: boolean }

function plan(el: string, args: Record<string, string>, W: number, H: number): Plan {
  const full = 'inset(0px 0px 0px 0px)';
  const move = (x: number, y: number) => `translate(${x * W}px,${y * H}px)`;
  const fade: Plan = { b: [{ opacity: 0 }, { opacity: 1 }] };
  const thruBlack: Plan = { a: [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], b: [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }] };
  const black = args.thruBlk === '1' || args.thruBlk === 'true';
  const [dx, dy] = vec(args.dir && !/^(in|out|horz|vert)$/.test(args.dir) ? args.dir : 'l');
  const vertical = args.dir === 'vert';
  switch (el) {
    case 'cut': return black ? { a: [{ opacity: 0 }, { opacity: 0 }], b: [{ opacity: 0 }, { opacity: 0, offset: 0.99 }, { opacity: 1 }] } : { b: [{ opacity: 1 }, { opacity: 1 }] };
    case 'fade': return black ? thruBlack : fade;
    case 'push': case 'pan': return { a: [{ transform: 'none' }, { transform: move(dx, dy) }], b: [{ transform: move(-dx, -dy) }, { transform: 'none' }] };
    case 'cover': return { b: [{ transform: move(-dx, -dy) }, { transform: 'none' }] };
    case 'pull': return { aTop: true, a: [{ transform: 'none' }, { transform: move(dx, dy) }] };
    case 'wipe': case 'strips': return { b: [{ clipPath: `inset(${dy < 0 ? H : 0}px ${dx > 0 ? W : 0}px ${dy > 0 ? H : 0}px ${dx < 0 ? W : 0}px)` }, { clipPath: full }] };
    case 'split': case 'doors': case 'window': {
      const v = el === 'split' ? args.orient === 'vert' : args.dir === 'vert';
      const line = v ? `inset(0px ${W / 2}px 0px ${W / 2}px)` : `inset(${H / 2}px 0px ${H / 2}px 0px)`;
      if (el === 'split' && args.dir === 'in') return { aTop: true, a: [{ clipPath: full }, { clipPath: line }] };
      return { b: [{ clipPath: line, ...(el === 'window' ? { transform: 'scale(.8)' } : {}) }, { clipPath: full, ...(el === 'window' ? { transform: 'none' } : {}) }] };
    }
    case 'circle': case 'ripple': {
      const at: Record<string, string> = { lu: '0% 0%', ld: '0% 100%', ru: '100% 0%', rd: '100% 100%' };
      const c = (el === 'ripple' && at[args.dir]) || '50% 50%';
      return { b: [{ clipPath: `circle(0px at ${c})` }, { clipPath: `circle(${Math.hypot(W, H)}px at ${c})` }] };
    }
    case 'diamond': {
      const d = (k: number) => ({ clipPath: `polygon(${W / 2}px ${H / 2 - k * H}px, ${W / 2 + k * W}px ${H / 2}px, ${W / 2}px ${H / 2 + k * H}px, ${W / 2 - k * W}px ${H / 2}px)` });
      return { b: [d(0), d(1)] };
    }
    case 'plus': {
      const d = (k: number) => {
        const x = (k * W) / 2, y = (k * H) / 2, cx = W / 2, cy = H / 2;
        const p = [[-x, -H], [x, -H], [x, -y], [W, -y], [W, y], [x, y], [x, H], [-x, H], [-x, y], [-W, y], [-W, -y], [-x, -y]];
        return { clipPath: `polygon(${p.map(([a, b]) => `${cx + a}px ${cy + b}px`).join(',')})` };
      };
      return { b: [d(0), d(1)] };
    }
    case 'zoom': {
      const mid = `inset(${H / 2}px ${W / 2}px ${H / 2}px ${W / 2}px)`;
      return args.dir === 'in' ? { aTop: true, a: [{ clipPath: full }, { clipPath: mid }] } : { b: [{ clipPath: mid }, { clipPath: full }] };
    }
    case 'blinds': case 'comb': {
      const n = el === 'comb' ? 12 : 6;
      const s = (vertical ? W : H) / n;
      if (el === 'blinds') return { b: cells(n, () => 0, 1, (i, t) => (vertical ? rect(i * s, 0, s * t, H) : rect(0, i * s, W, s * t))) };
      return { b: cells(n, () => 0, 1, (i, t) => (vertical ? rect(i * s, i % 2 ? H * (1 - t) : 0, s + 0.5, H * t) : rect(i % 2 ? W * (1 - t) : 0, i * s, W * t, s + 0.5))) };
    }
    case 'randomBar': case 'shred': {
      const n = 60, order = shuffled(n), v = el === 'shred' || vertical, s = (v ? W : H) / n;
      return { b: cells(n, (i) => (order[i] / n) * 0.8, 0.2, (i, t) => { const g = t > 0 ? s + 0.5 : 0; return v ? rect(i * s, 0, g, H) : rect(0, i * s, W, g); }) };
    }
    case 'checker': {
      const cols = 10, rows = 6, w = W / cols, h = H / rows, v = args.dir === 'vert';
      return { b: cells(cols * rows, (i) => { const c = i % cols, r = Math.floor(i / cols); return ((c + r) % 2) * 0.35 + (v ? r / rows : c / cols) * 0.35; }, 0.3, (i, t) => rect((i % cols) * w, Math.floor(i / cols) * h, v ? w + 0.5 : (w + 0.5) * t, v ? (h + 0.5) * t : h + 0.5)) };
    }
    case 'dissolve': case 'glitter': case 'honeycomb': case 'fracture': case 'wind': {
      const cols = 24, rows = 14, n = cols * rows, w = W / cols, h = H / rows, order = shuffled(n);
      const sweep = el === 'glitter' || el === 'wind';
      const start = (i: number) => (sweep ? ((args.dir === 'r' ? i % cols : cols - 1 - (i % cols)) / cols) * 0.5 + (order[i] / n) * 0.3 : (order[i] / n) * 0.8);
      return { b: cells(n, start, 0.2, (i, t) => rect((i % cols) * w, Math.floor(i / cols) * h, t ? (w + 0.5) * t : 0, t ? h + 0.5 : 0)) };
    }
    case 'wheel': return { b: sectors(W, H, (t) => [0, t * Math.PI * 2]) };
    case 'wheelReverse': return { b: sectors(W, H, (t) => [-t * Math.PI * 2, 0]) };
    case 'wedge': return { b: sectors(W, H, (t) => [-t * Math.PI, t * Math.PI]) };
    case 'reveal': {
      const x = args.dir === 'r' ? 0.06 : -0.06;
      return { a: [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: move(x, 0), offset: 0.5 }, { opacity: 0, transform: move(x, 0) }], b: [{ opacity: 0, transform: move(-x, 0) }, { opacity: 0, transform: move(-x, 0), offset: black ? 0.55 : 0.35 }, { opacity: 1, transform: 'none' }] };
    }
    case 'flash': case 'prstTrans:prestige': return { flash: true, b: [{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1, offset: 0.25 }, { opacity: 1 }] };
    case 'newsflash': return { b: [{ transform: 'rotate(-720deg) scale(0)' }, { transform: 'none' }] };
    case 'warp': case 'flythrough': {
      const out = args.dir === 'out';
      return { aTop: true, a: [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `scale(${out ? 0.5 : 1.8})` }], b: [{ transform: `scale(${out ? 1.5 : 0.5})` }, { transform: 'none' }] };
    }
    case 'gallery': case 'conveyor': case 'ferris': {
      const s = el === 'conveyor' ? '.8' : '.65';
      const turn = el === 'ferris' ? ` rotate(${dx * 25}deg)` : '';
      const back = el === 'ferris' ? ` rotate(${-dx * 25}deg)` : '';
      return { a: [{ transform: 'none' }, { transform: `scale(${s})`, offset: 0.25 }, { transform: `${move(dx, 0)} scale(${s})${turn}` }], b: [{ transform: `${move(-dx, 0)} scale(${s})${back}` }, { transform: `scale(${s})`, offset: 0.75 }, { transform: 'none' }] };
    }
    case 'prstTrans:fallOver': return { aTop: true, a: [{ transform: 'perspective(1600px) rotateX(0deg)', transformOrigin: '50% 100%' }, { transform: 'perspective(1600px) rotateX(-92deg)', transformOrigin: '50% 100%' }] };
    case 'prstTrans:drape': return { b: [{ transform: 'perspective(1600px) rotateX(80deg)', transformOrigin: '50% 0' }, { transform: 'perspective(1600px) rotateX(-12deg)', transformOrigin: '50% 0', offset: 0.7 }, { transform: 'perspective(1600px) rotateX(0deg)', transformOrigin: '50% 0' }] };
    case 'prstTrans:curtains': return { aTop: true, a: [{ clipPath: `path("${rect(0, 0, W / 2, H)}${rect(W / 2, 0, W / 2, H)}")` }, { clipPath: `path("${rect(0, 0, 0, H)}${rect(W, 0, 0, H)}")` }] };
    case 'prstTrans:peelOff': return { aTop: true, a: [{ transform: 'none', transformOrigin: '0 0' }, { transform: `${move(args.invX ? -0.2 : 0.2, 1.1)} rotate(${args.invX ? -30 : 30}deg)`, transformOrigin: '0 0' }] };
    case 'prstTrans:pageCurlDouble': { const o = args.invX ? '100% 50%' : '0% 50%'; return { aTop: true, a: [{ transform: 'perspective(2000px) rotateY(0deg)', transformOrigin: o, filter: 'brightness(1)' }, { transform: `perspective(2000px) rotateY(${args.invX ? 100 : -100}deg)`, transformOrigin: o, filter: 'brightness(.6)' }] }; }
    case 'prstTrans:crush': return { aTop: true, a: [{ transform: 'none', borderRadius: '0' }, { transform: 'scale(.15) rotate(40deg)', borderRadius: '50%', offset: 0.6 }, { transform: `${move(0, 1)} scale(.1) rotate(120deg)`, borderRadius: '50%' }] };
    case 'prstTrans:airplane': case 'prstTrans:origami': { const s = args.invX ? -1 : 1; return { aTop: true, a: [{ transform: 'none', clipPath: `polygon(0px 0px, ${W / 2}px 0px, ${W}px 0px, ${W}px ${H}px, 0px ${H}px)` }, { transform: 'scale(.4)', clipPath: `polygon(0px ${H * 0.35}px, ${W / 2}px ${H / 2}px, ${W}px ${H / 2}px, ${W / 2}px ${H * 0.65}px, ${W / 3}px ${H / 2}px)`, offset: 0.45 }, { transform: `${move(1.2 * s, -0.8)} scale(.15) rotate(${20 * s}deg)`, clipPath: `polygon(0px ${H * 0.35}px, ${W / 2}px ${H / 2}px, ${W}px ${H / 2}px, ${W / 2}px ${H * 0.65}px, ${W / 3}px ${H / 2}px)` }] }; }
    case 'prstTrans:fracture': return plan('fracture', args, W, H);
    case 'prstTrans:wind': return plan('wind', args, W, H);
    default: return fade;
  }
}

/** Кадры открытия маской для эффектов анимации: те же рисунки, что у переходов, но в размерах объекта. */
export const maskFrames = (el: string, args: Record<string, string>, W: number, H: number): Keyframe[] => plan(el, args, W, H).b ?? [];

/**
 * «Вихрь»: прежний слайд рассыпается на плитки, они улетают по спирали, из таких же плиток собирается новый.
 * Только transform и opacity (их считает видеокарта), плитка растрирует лишь свой кусок слайда.
 */
function playVortex(stage: HTMLElement, prevEl: HTMLElement, nextEl: HTMLElement, dir: string, W: number, H: number, ms: number, done: () => void): boolean {
  const [dx, dy] = vec(dir);
  // Тяжёлый слайд (много узлов) режем крупнее, чтобы не тормозить на слабой машине.
  const heavy = prevEl.querySelectorAll('*').length + nextEl.querySelectorAll('*').length > 500;
  const cols = heavy ? 6 : 10, rows = heavy ? 4 : 6;
  const tw = W / cols, th = H / rows;
  const order = shuffled(cols * rows);
  const box = document.createElement('div');
  box.className = 'tr-box';
  box.dataset.transition = 'vortex';
  box.style.cssText = 'perspective:1400px;background:#000';
  const anims: Animation[] = [];
  const tiles = (src: HTMLElement, coming: boolean) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, rnd = order[i] / (cols * rows);
      const tile = document.createElement('div');
      tile.className = 'tr-tile';
      tile.style.cssText = `position:absolute;overflow:hidden;left:${c * tw}px;top:${r * th}px;width:${tw + 0.6}px;height:${th + 0.6}px;will-change:transform,opacity`;
      const inner = document.createElement('div');
      inner.style.cssText = `position:absolute;left:${-c * tw}px;top:${-r * th}px;width:${W}px;height:${H}px`;
      inner.append(src.cloneNode(true));
      tile.append(inner);
      box.append(tile);
      // Первыми уходят (и приходят) плитки с той стороны, куда дует вихрь.
      const along = dx ? (dx > 0 ? 1 - c / (cols - 1) : c / (cols - 1)) : dy > 0 ? 1 - r / (rows - 1) : r / (rows - 1);
      const side = coming ? -1 : 1;
      const frames = Array.from({ length: 11 }, (_, f) => {
        const t = coming ? 1 - f / 10 : f / 10; // 0 — плитка на месте
        const k = t * t, swirl = Math.sin(t * Math.PI * (1.2 + rnd)) * (0.15 + 0.3 * rnd) * (rnd > 0.5 ? 1 : -1);
        const x = side * dx * k * W * (0.7 + rnd * 0.5) + (dy ? swirl * W * 0.6 : 0);
        const y = side * dy * k * H * (0.7 + rnd * 0.5) + (dx ? swirl * H : 0);
        const z = Math.sin(t * Math.PI) * (rnd * 500 - 150);
        const turn = side * t * (220 + rnd * 320);
        return { transform: `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,${z.toFixed(1)}px) rotateY(${(turn * (dx || 0.4)).toFixed(1)}deg) rotateX(${(turn * (dy || 0.4)).toFixed(1)}deg) scale(${(1 - 0.6 * k).toFixed(3)})`, opacity: t < 0.6 ? 1 : (1 - t) / 0.4, offset: f / 10 };
      });
      const delay = (coming ? 0.25 : 0) + along * 0.2 + rnd * 0.08;
      anims.push(tile.animate(frames, { duration: ms * 0.47, delay: ms * delay, easing: 'cubic-bezier(.4,0,.4,1)', fill: 'both' }));
    }
  };
  tiles(prevEl, false);
  tiles(nextEl, true);
  // Отдельные часы на всю длительность: по ним переход заканчивается.
  const clock = box.animate([{ opacity: 1 }, { opacity: 1 }], { duration: ms });
  stage.replaceChildren(box);
  const finish = () => { if (!box.isConnected) return; for (const a of anims) a.cancel(); stage.replaceChildren(nextEl); done(); };
  clock.onfinish = finish;
  clock.oncancel = finish;
  return true;
}

/**
 * Запускает переход slide.transition: в stage остаются слои с прежним (prevEl) и новым (nextEl) слайдом, в конце — только
 * новый и вызывается done. false — переход не запущен (вызывающий показывает новый слайд сразу).
 */
export function playTransition(stage: HTMLElement, prevEl: HTMLElement, nextEl: HTMLElement, prevSlide: Slide | null, slide: Slide, done: () => void): boolean {
  let el = slide.transition;
  let args = slide.trArgs ?? {};
  if (!el || reducedMotion() || typeof nextEl.animate !== 'function') return false;
  if (el === 'random') {
    const pool = TRANSITION_LIST.filter((t) => !t.approx && t.id !== 'random' && t.id !== 'morph');
    ({ el, args } = transitionOf(pool[Math.floor(Math.random() * pool.length)]));
  }
  const known = findTransition(el, args);
  const ms = slide.trDur ?? (slide.trSpd ? durationOf(undefined, slide.trSpd) : known?.dur ?? durationOf());
  if (el === 'morph' && prevSlide && playMorph(stage, prevEl, nextEl, prevSlide, slide, ms, done)) return true;
  if (known?.id === 'cube' || known?.id === 'box' || known?.id === 'rotate' || known?.id === 'orbit') return play3d(stage, prevEl, nextEl, 'cube', args.dir, ms, done);
  if (el === 'flip' || el === 'switch') return play3d(stage, prevEl, nextEl, 'flip', args.dir, ms, done);
  const W = stage.clientWidth, H = stage.clientHeight;
  if (!W || !H) return false;
  if (el === 'vortex') return playVortex(stage, prevEl, nextEl, args.dir || 'l', W, H, ms, done);
  const p = plan(el === 'prstTrans' ? `prstTrans:${args.prst}` : el, args, W, H);
  const layer = (child: HTMLElement) => {
    const d = document.createElement('div');
    d.className = 'tr-layer';
    d.append(child);
    return d;
  };
  const a = layer(prevEl), b = layer(nextEl);
  const box = document.createElement('div');
  box.className = 'tr-box';
  box.dataset.transition = el;
  box.append(...(p.aTop ? [b, a] : [a, b]));
  const opts: KeyframeAnimationOptions = { duration: ms, easing: 'ease-in-out', fill: 'both' };
  if (p.flash) {
    const white = document.createElement('div');
    white.className = 'tr-layer tr-white';
    box.append(white);
    white.animate([{ opacity: 0 }, { opacity: 1, offset: 0.22 }, { opacity: 0 }], opts);
  }
  stage.replaceChildren(box);
  const run = [p.a && a.animate(p.a, opts), p.b && b.animate(p.b, opts)].filter((x): x is Animation => !!x);
  // Прежний слой без своих кадров остаётся под новым; пустая анимация нужна, чтобы дождаться конца.
  if (!run.length) run.push(box.animate([{ opacity: 1 }, { opacity: 1 }], opts));
  const finish = () => { if (!box.isConnected) return; stage.replaceChildren(nextEl); done(); };
  run[0].onfinish = finish;
  run[0].oncancel = finish;
  return true;
}
