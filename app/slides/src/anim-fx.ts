// SPDX-License-Identifier: AGPL-3.0-or-later
// Дополнительные эффекты PowerPoint: названия, варианты «Параметров эффектов», запись поведения (p:animEffect, p:anim)
// и кадры показа (Web Animations API, Chromium 128). Один эффект описан в одном месте.

import { maskFrames } from './trfx';

export interface FxDir { value: number; label: string }

const AXIS: FxDir[] = [{ value: 10, label: 'По горизонтали' }, { value: 5, label: 'По вертикали' }];
const INOUT: FxDir[] = [{ value: 16, label: 'К центру' }, { value: 32, label: 'От центра' }];
const BARN: FxDir[] = [{ value: 21, label: 'По вертикали к центру' }, { value: 37, label: 'По вертикали от центра' }, { value: 26, label: 'По горизонтали к центру' }, { value: 42, label: 'По горизонтали от центра' }];
const STRIPS: FxDir[] = [{ value: 12, label: 'Влево вниз' }, { value: 9, label: 'Влево вверх' }, { value: 6, label: 'Вправо вниз' }, { value: 3, label: 'Вправо вверх' }];
const SPOKES: FxDir[] = [1, 2, 3, 4, 8].map((n) => ({ value: n, label: `Спиц: ${n}` }));

const rect = (W: number, H: number) => `M0 0H${W}V${H}H0Z`;

/** Фигура по центру объекта; k = 0 — точка, k = 1 — накрывает объект целиком. */
function shape(kind: 'box' | 'circle' | 'diamond' | 'plus', W: number, H: number, k: number): string {
  const cx = W / 2, cy = H / 2, x = k * cx, y = k * cy;
  if (kind === 'box') return `M${cx - x} ${cy - y}H${cx + x}V${cy + y}H${cx - x}Z`;
  if (kind === 'circle') { const r = k * Math.hypot(cx, cy); return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`; }
  if (kind === 'diamond') return `M${cx} ${cy - 2 * y}L${cx + 2 * x} ${cy}L${cx} ${cy + 2 * y}L${cx - 2 * x} ${cy}Z`;
  return `M${cx - x} ${-H}H${cx + x}V${cy - y}H${2 * W}V${cy + y}H${cx + x}V${2 * H}H${cx - x}V${cy + y}H${-W}V${cy - y}H${cx - x}Z`;
}

/** Открытие фигурой: от центра — растёт сама фигура, к центру — сжимается отверстие. */
const reveal = (kind: 'box' | 'circle' | 'diamond' | 'plus') => (sub: number, W: number, H: number): Keyframe[] => [0, 0.25, 0.5, 0.75, 1].map((t) => ({
  clipPath: sub === 16 ? `path(evenodd, "${rect(W, H)}${shape(kind, W, H, 1 - t)}")` : `path("${shape(kind, W, H, t)}")`, offset: t,
}));

function barn(sub: number, W: number, H: number): Keyframe[] {
  const vertical = sub === 21 || sub === 37, inward = sub === 21 || sub === 26;
  const hole = (k: number) => (vertical ? `M${(W / 2) * (1 - k)} 0H${(W / 2) * (1 + k)}V${H}H${(W / 2) * (1 - k)}Z` : `M0 ${(H / 2) * (1 - k)}H${W}V${(H / 2) * (1 + k)}H0Z`);
  return [0, 1].map((t) => ({ clipPath: inward ? `path(evenodd, "${rect(W, H)}${hole(1 - t)}")` : `path("${hole(t)}")` }));
}

function strips(sub: number, W: number, H: number): Keyframe[] {
  const left = (sub & 8) !== 0, down = (sub & 4) !== 0;
  const at = (x: number, y: number) => `${left ? W - x : x}px ${down ? y : H - y}px`;
  return [0, 1].map((t) => ({ clipPath: `polygon(${at(0, 0)}, ${at(2 * W * t, 0)}, ${at(0, 2 * H * t)})` }));
}

/** «Колесо»: по сектору на каждую спицу, все растут по часовой стрелке. */
function wheel(spokes: number, W: number, H: number): Keyframe[] {
  const n = Math.max(1, spokes), R = Math.hypot(W, H), N = 16;
  return Array.from({ length: 25 }, (_, f) => {
    let d = '';
    for (let k = 0; k < n; k++) {
      d += `M${W / 2} ${H / 2}`;
      for (let i = 0; i <= N; i++) {
        const a = (2 * Math.PI * (k + (f / 24) * (i / N))) / n;
        d += `L${(W / 2 + R * Math.sin(a)).toFixed(1)} ${(H / 2 - R * Math.cos(a)).toFixed(1)}`;
      }
      d += 'Z';
    }
    return { clipPath: `path("${d}")`, offset: f / 24 };
  });
}

const mask = (el: string, args: (sub: number) => Record<string, string> = () => ({})) => (sub: number, W: number, H: number) => maskFrames(el, args(sub), W, H);
const axis = (sub: number): Record<string, string> => ({ dir: sub === 5 ? 'vert' : 'horz' });

/** Ключевые точки атрибута PowerPoint: время 0…1 и выражение. */
type Tav = [number, string];

export interface ExtraFx {
  preset: number;
  name: string;
  /** Имя эффекта выхода, если отличается. */
  exitName?: string;
  dur: number;
  dirs?: FxDir[];
  dir?: number;
  /** Фильтр p:animEffect (открытие маской). */
  filter?: (sub: number) => string;
  /** Изменения атрибутов при входе (выход — в обратном порядке) и добавка выцветания. */
  attrs?: Record<string, Tav[]>;
  fade?: boolean;
  /** Кадры показа для входа; выход играет их наоборот. */
  frames: (sub: number, W: number, H: number, slideH: number) => Keyframe[];
}

const e = (preset: number, name: string, extra: Omit<ExtraFx, 'preset' | 'name' | 'dur'> & { dur?: number }): ExtraFx => ({ preset, name, dur: 500, ...extra });
const ax = (name: string) => (sub: number) => `${name}(${sub === 5 ? 'vertical' : 'horizontal'})`;
const io = (name: string) => (sub: number) => `${name}(${sub === 32 ? 'out' : 'in'})`;
const lift = (from: number) => (_s: number, _w: number, _h: number, sh: number): Keyframe[] => [{ opacity: 0, translate: `0 ${from * sh}px` }, { opacity: 1, translate: '0 0' }];
const BOUNCE: [number, number][] = [[0, -0.5], [0.4, 0], [0.55, -0.15], [0.7, 0], [0.8, -0.06], [0.9, 0], [0.95, -0.02], [1, 0]];

/** Эффекты входа (и такие же выхода) сверх основных пяти. */
export const EXTRA_FX: ExtraFx[] = [
  e(42, 'Плавное приближение вверх', { exitName: 'Плавное удаление вниз', dur: 1000, fade: true, attrs: { ppt_y: [[0, '#ppt_y+.1'], [1, '#ppt_y']] }, frames: lift(0.1) }),
  e(47, 'Плавное приближение вниз', { exitName: 'Плавное удаление вверх', dur: 1000, fade: true, attrs: { ppt_y: [[0, '#ppt_y-.1'], [1, '#ppt_y']] }, frames: lift(-0.1) }),
  e(16, 'Панорама', { dirs: BARN, dir: 21, filter: (s) => `barn(${s === 21 ? 'inVertical' : s === 37 ? 'outVertical' : s === 26 ? 'inHorizontal' : 'outHorizontal'})`, frames: barn }),
  e(21, 'Колесо', { dur: 2000, dirs: SPOKES, dir: 1, filter: (s) => `wheel(${s})`, frames: wheel }),
  e(14, 'Случайные полосы', { dirs: AXIS, dir: 10, filter: ax('randombar'), frames: mask('randomBar', axis) }),
  e(3, 'Жалюзи', { dirs: AXIS, dir: 10, filter: ax('blinds'), frames: mask('blinds', axis) }),
  e(5, 'Шахматная доска', { dirs: [{ value: 10, label: 'По горизонтали' }, { value: 5, label: 'Вниз' }], dir: 10, filter: (s) => `checkerboard(${s === 5 ? 'down' : 'across'})`, frames: mask('checker', axis) }),
  e(9, 'Растворение', { filter: () => 'dissolve', frames: mask('dissolve') }),
  e(4, 'Прямоугольник', { dur: 2000, dirs: INOUT, dir: 16, filter: io('box'), frames: reveal('box') }),
  e(6, 'Круг', { dur: 2000, dirs: INOUT, dir: 16, filter: io('circle'), frames: reveal('circle') }),
  e(8, 'Ромб', { dur: 2000, dirs: INOUT, dir: 16, filter: io('diamond'), frames: reveal('diamond') }),
  e(13, 'Плюс', { dur: 2000, dirs: INOUT, dir: 16, filter: io('plus'), frames: reveal('plus') }),
  e(18, 'Уголки', { dirs: STRIPS, dir: 12, filter: (s) => `strips(${s === 9 ? 'upLeft' : s === 6 ? 'downRight' : s === 3 ? 'upRight' : 'downLeft'})`, frames: strips }),
  e(20, 'Клин', { dur: 2000, filter: () => 'wedge', frames: mask('wedge') }),
  e(31, 'Увеличение с поворотом', { exitName: 'Уменьшение с поворотом', dur: 1000, fade: true, attrs: { ppt_w: [[0, '0'], [1, '#ppt_w']], ppt_h: [[0, '0'], [1, '#ppt_h']], 'style.rotation': [[0, '90'], [1, '0']] }, frames: () => [{ opacity: 0, scale: '0', rotate: '90deg' }, { opacity: 1, scale: '1', rotate: '0deg' }] }),
  e(26, 'Выскакивание', { dur: 2000, fade: true, attrs: { ppt_y: BOUNCE.map(([t, v]): Tav => [t, v ? `#ppt_y${v}` : '#ppt_y']) }, frames: (_s, _w, _h, sh) => BOUNCE.map(([t, v]) => ({ offset: t, translate: `0 ${v * sh}px`, opacity: Math.min(1, t * 5) })) }),
];

export const extraFx = (preset: number): ExtraFx | undefined => EXTRA_FX.find((f) => f.preset === preset);

/** Поведение эффекта для p:childTnLst (без показа и скрытия объекта). */
export function extraBody(f: ExtraFx, sub: number, out: boolean, dur: number, tgt: string, nid: () => number): string {
  const effect = (filter: string) => `<p:animEffect transition="${out ? 'out' : 'in'}" filter="${filter}"><p:cBhvr><p:cTn id="${nid()}" dur="${dur}"/>${tgt}</p:cBhvr></p:animEffect>`;
  if (f.filter) return effect(f.filter(sub));
  const attrs = Object.entries(f.attrs ?? {}).map(([name, tavs]) => {
    const list = out ? [...tavs].reverse().map(([t, v]): Tav => [1 - t, v]) : tavs;
    return `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${nid()}" dur="${dur}" fill="hold"/>${tgt}<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>${list.map(([t, v]) => `<p:tav tm="${Math.round(t * 100000)}"><p:val><p:strVal val="${v}"/></p:val></p:tav>`).join('')}</p:tavLst></p:anim>`;
  }).join('');
  return attrs + (f.fade ? effect('fade') : '');
}
