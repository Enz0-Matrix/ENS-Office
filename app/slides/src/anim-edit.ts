// SPDX-License-Identifier: AGPL-3.0-or-later
// Правка анимаций слайда: каталог эффектов, плоский список эффектов (как в области анимации PowerPoint) и сборка шагов обратно.
// Чистые функции над `Slide`, без DOM. Правленый слайд теряет исходный `timingRaw`: анимации пишутся заново из эффектов (anim-xml.ts).

import { EXTRA_FX, extraFx, type FxDir } from './anim-fx';
import { fxLength } from './model';
import type { AnimClass, AnimEffect, Slide, Step } from './model';

export interface PresetInfo {
  /** Цвет по умолчанию у цветовых эффектов. */
  color?: string;
  cls: AnimClass;
  preset: number;
  name: string;
  /** Длительность по умолчанию, мс (0: мгновенно, «Появление»). */
  dur: number;
  /** Есть выбор стороны (presetSubtype: 1 сверху, 2 справа, 4 снизу, 8 слева) и сторона по умолчанию. */
  dir?: number;
  /** Свои варианты «Параметров эффектов» (иначе четыре стороны). */
  dirs?: FxDir[];
  /** Путь движения: доли размера слайда (dx, dy). */
  move?: [number, number];
  /** Фигурный путь: строка PowerPoint в долях слайда. */
  d?: string;
}

export const CLASS_NAME: Record<AnimClass, string> = { entr: 'Вход', emph: 'Выделение', exit: 'Выход', path: 'Пути' };
export const CLASS_ORDER: AnimClass[] = ['entr', 'emph', 'exit', 'path'];

const extra = (cls: 'entr' | 'exit'): PresetInfo[] => EXTRA_FX.map((f) => ({ cls, preset: f.preset, name: cls === 'exit' ? f.exitName ?? f.name : f.name, dur: f.dur, dir: f.dir, dirs: f.dirs }));

// Фигурные пути: горизонталь — доли ширины слайда, вертикаль — доли высоты (для 16:9 круг остаётся круглым).
const RX = 0.1, RY = 0.1778, K = 0.5523;
const n = (v: number): string => String(Math.round(v * 10000) / 10000);
const c = (...v: number[]): string => `C ${v.map(n).join(' ')}`;
const shapePath = (name: string, d: string): PresetInfo => ({ cls: 'path', preset: 0, name, dur: 2000, d });
const SHAPE_PATHS: PresetInfo[] = [
  shapePath('Круг', `M 0 0 ${c(RX * K, 0, RX, RY * (1 - K), RX, RY)} ${c(RX, RY * (1 + K), RX * K, 2 * RY, 0, 2 * RY)} ${c(-RX * K, 2 * RY, -RX, RY * (1 + K), -RX, RY)} ${c(-RX, RY * (1 - K), -RX * K, 0, 0, 0)} Z E`),
  shapePath('Квадрат', `M 0 0 L ${n(RX)} 0 L ${n(RX)} ${n(2 * RY)} L ${n(-RX)} ${n(2 * RY)} L ${n(-RX)} 0 Z E`),
  shapePath('Ромб', `M 0 0 L ${n(RX)} ${n(RY)} L 0 ${n(2 * RY)} L ${n(-RX)} ${n(RY)} Z E`),
  shapePath('Треугольник', `M 0 0 L ${n(RX)} ${n(2 * RY)} L ${n(-RX)} ${n(2 * RY)} Z E`),
  shapePath('Дуга', `M 0 0 ${c(0.05, -0.2, 0.2, -0.2, 0.25, 0)} E`),
  shapePath('Волна', `M 0 0 ${c(0.04, -0.15, 0.08, -0.15, 0.125, 0)} ${c(0.17, 0.15, 0.21, 0.15, 0.25, 0)} E`),
  shapePath('Зигзаг', 'M 0 0 L 0.05 -0.1 L 0.1 0.1 L 0.15 -0.1 L 0.2 0.1 L 0.25 0 E'),
  shapePath('Восьмёрка', `M 0 0 ${c(0.06, -0.18, 0.14, -0.18, 0.14, 0)} ${c(0.14, 0.18, 0.06, 0.18, 0, 0)} ${c(-0.06, -0.18, -0.14, -0.18, -0.14, 0)} ${c(-0.14, 0.18, -0.06, 0.18, 0, 0)} Z E`),
];

export const PRESETS: PresetInfo[] = [
  { cls: 'entr', preset: 1, name: 'Появление', dur: 0 },
  { cls: 'entr', preset: 10, name: 'Выцветание', dur: 500 },
  { cls: 'entr', preset: 2, name: 'Вылет', dur: 500, dir: 4 },
  { cls: 'entr', preset: 22, name: 'Развёртка', dur: 500, dir: 8 },
  { cls: 'entr', preset: 53, name: 'Увеличение', dur: 500 },
  ...extra('entr'),
  { cls: 'emph', preset: 26, name: 'Пульсация', dur: 500 },
  { cls: 'emph', preset: 8, name: 'Вращение', dur: 1000 },
  { cls: 'emph', preset: 6, name: 'Увеличение и уменьшение', dur: 500 },
  { cls: 'emph', preset: 32, name: 'Качание', dur: 1000 },
  { cls: 'emph', preset: 9, name: 'Прозрачность', dur: 500 },
  { cls: 'emph', preset: 1, name: 'Цвет заливки', dur: 2000, color: '#F28C28' },
  { cls: 'emph', preset: 3, name: 'Цвет шрифта', dur: 2000, color: '#C00000' },
  { cls: 'emph', preset: 7, name: 'Цвет линии', dur: 2000, color: '#C00000' },
  { cls: 'emph', preset: 27, name: 'Цветовая пульсация', dur: 500, color: '#FFC000' },
  { cls: 'emph', preset: 24, name: 'Затемнение', dur: 500 },
  { cls: 'emph', preset: 30, name: 'Осветление', dur: 500 },
  { cls: 'emph', preset: 25, name: 'Обесцвечивание', dur: 500 },
  { cls: 'emph', preset: 21, name: 'Дополнительный цвет', dur: 500 },
  { cls: 'exit', preset: 1, name: 'Исчезновение', dur: 0 },
  { cls: 'exit', preset: 10, name: 'Выцветание', dur: 500 },
  { cls: 'exit', preset: 2, name: 'Вылет', dur: 500, dir: 4 },
  { cls: 'exit', preset: 22, name: 'Развёртка', dur: 500, dir: 8 },
  { cls: 'exit', preset: 53, name: 'Уменьшение', dur: 500 },
  ...extra('exit'),
  { cls: 'path', preset: 0, name: 'Линия вправо', dur: 1000, move: [0.25, 0] },
  { cls: 'path', preset: 0, name: 'Линия влево', dur: 1000, move: [-0.25, 0] },
  { cls: 'path', preset: 0, name: 'Линия вверх', dur: 1000, move: [0, -0.25] },
  { cls: 'path', preset: 0, name: 'Линия вниз', dur: 1000, move: [0, 0.25] },
  ...SHAPE_PATHS,
];

export const DIRS: { value: number; label: string }[] = [{ value: 4, label: 'Снизу' }, { value: 8, label: 'Слева' }, { value: 2, label: 'Справа' }, { value: 1, label: 'Сверху' }];
export const dirsOf = (p?: PresetInfo): FxDir[] => (p?.dir ? p.dirs ?? extraFx(p.preset)?.dirs ?? DIRS : []);
export const START_NAME: Record<AnimEffect['start'], string> = { click: 'По щелчку', with: 'С предыдущим', after: 'После предыдущего' };

const pathOf = (m: [number, number]) => `M 0 0 L ${m[0]} ${m[1]} E`;

/** Описание из каталога: у пути по направлению из строки пути. */
export function presetOf(fx: AnimEffect): PresetInfo | undefined {
  if (fx.cls === 'path') {
    const shaped = SHAPE_PATHS.find((p) => p.d === fx.path);
    if (shaped) return shaped;
    if (/[CQ]/i.test(fx.path ?? '') || (fx.path?.match(/L/gi)?.length ?? 0) > 1) return undefined;
    const m = /L\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(fx.path ?? '');
    const dx = m ? +m[1] : 0, dy = m ? +m[2] : 0;
    return PRESETS.find((p) => p.cls === 'path' && p.move && Math.sign(p.move[0]) === Math.sign(dx) && Math.sign(p.move[1]) === Math.sign(dy));
  }
  return PRESETS.find((p) => p.cls === fx.cls && p.preset === fx.preset);
}
export const effectName = (fx: AnimEffect): string => presetOf(fx)?.name ?? (fx.cls === 'path' ? 'Путь' : `Эффект №${fx.preset}`);

export function newEffect(id: number, p: PresetInfo, start: AnimEffect['start'] = 'click'): AnimEffect {
  const fx: AnimEffect = { id, cls: p.cls, preset: p.preset, sub: p.dir ?? 0, start, delay: 0, dur: p.dur };
  if (p.color) fx.color = p.color;
  // Пути в PowerPoint по умолчанию идут с мягким началом и окончанием.
  const path = p.d ?? (p.move ? pathOf(p.move) : undefined);
  if (path) Object.assign(fx, { path, accel: 0.5, decel: 0.5 });
  return fx;
}

/** Строка списка: эффект, его собственная задержка (от начала опорной точки) и номер шага (щелчка). */
export interface FxRow { fx: AnimEffect; own: number; step: number }

/** Все эффекты слайда по порядку. «Своя» задержка отсчитывается от начала предыдущего («с предыдущим») или от его конца («после»). */
export function rows(slide: Slide): FxRow[] {
  const out: FxRow[] = [];
  (slide.steps ?? []).forEach((st, si) => {
    let prevStart = 0, prevDur = 0;
    (st.fx ?? []).forEach((fx, i) => {
      const base = i === 0 || fx.start === 'click' ? 0 : fx.start === 'with' ? prevStart : prevStart + prevDur;
      out.push({ fx, own: Math.max(0, fx.delay - base), step: si });
      prevStart = fx.delay;
      prevDur = fxLength(fx);
    });
  });
  return out;
}

/** Собрать шаги слайда из списка эффектов: новый щелчок начинается у «по щелчку»; первый шаг без щелчка стартует сам. */
export function setRows(slide: Slide, list: FxRow[]): void {
  const steps: Step[] = [];
  let prevStart = 0, prevDur = 0;
  // Сначала обычные эффекты, затем по триггерам (порядок внутри сохраняется).
  const order = [undefined, ...new Set(list.flatMap((r) => (r.fx.trigger == null ? [] : [r.fx.trigger])))];
  for (const r of order.flatMap((t) => list.filter((x) => x.fx.trigger === t))) {
    const fx = { ...r.fx };
    const changed = steps.length > 0 && steps[steps.length - 1].trigger !== fx.trigger;
    if (fx.trigger != null && (changed || !steps.length)) fx.start = 'click';
    if (!steps.length || changed || fx.start === 'click') {
      steps.push({ show: [], hide: [], fx: [], auto: steps.length === 0 && fx.start !== 'click' ? true : undefined, ...(fx.trigger == null ? {} : { trigger: fx.trigger }) });
      prevStart = 0; prevDur = 0;
      if (fx.start !== 'click' && steps.length > 1) fx.start = 'click';
    }
    const st = steps[steps.length - 1];
    const first = st.fx!.length === 0;
    const base = first || fx.start === 'click' ? 0 : fx.start === 'with' ? prevStart : prevStart + prevDur;
    fx.delay = base + r.own;
    st.fx!.push(fx);
    prevStart = fx.delay; prevDur = fxLength(fx);
    if (fx.para == null && fx.cls === 'entr' && !st.show.includes(fx.id)) st.show.push(fx.id);
    if (fx.para == null && fx.cls === 'exit' && !st.hide.includes(fx.id)) st.hide.push(fx.id);
  }
  for (const s of steps) if (s.auto === undefined) delete s.auto;
  slide.steps = steps.length ? steps : undefined;
  delete slide.timingRaw; // правили: исходный XML больше не соответствует
}


export function move(list: FxRow[], from: number, to: number): FxRow[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = [...list];
  const [m] = out.splice(from, 1);
  out.splice(to, 0, m);
  return out;
}

/** Объекты слайда по порядку первого эффекта (для подписей и подсветки). */
export function usedIds(slide: Slide): number[] {
  return [...new Set(rows(slide).map((r) => r.fx.id))];
}
