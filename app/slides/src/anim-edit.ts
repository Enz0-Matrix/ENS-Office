// SPDX-License-Identifier: AGPL-3.0-or-later
// Правка анимаций слайда: каталог эффектов, плоский список эффектов (как в области анимации PowerPoint) и сборка шагов обратно.
// Чистые функции над `Slide`, без DOM. Правленый слайд теряет исходный `timingRaw`: анимации пишутся заново из эффектов (anim-xml.ts).

import { EXTRA_FX, extraFx, type FxDir } from './anim-fx';
import { fxLength } from './model';
import type { AnimClass, AnimEffect, Slide, Step } from './model';

export interface PresetInfo {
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
}

export const CLASS_NAME: Record<AnimClass, string> = { entr: 'Вход', emph: 'Выделение', exit: 'Выход', path: 'Пути' };
export const CLASS_ORDER: AnimClass[] = ['entr', 'emph', 'exit', 'path'];

const extra = (cls: 'entr' | 'exit'): PresetInfo[] => EXTRA_FX.map((f) => ({ cls, preset: f.preset, name: cls === 'exit' ? f.exitName ?? f.name : f.name, dur: f.dur, dir: f.dir, dirs: f.dirs }));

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
];

export const DIRS: { value: number; label: string }[] = [{ value: 4, label: 'Снизу' }, { value: 8, label: 'Слева' }, { value: 2, label: 'Справа' }, { value: 1, label: 'Сверху' }];
export const dirsOf = (p?: PresetInfo): FxDir[] => (p?.dir ? p.dirs ?? extraFx(p.preset)?.dirs ?? DIRS : []);
export const START_NAME: Record<AnimEffect['start'], string> = { click: 'По щелчку', with: 'С предыдущим', after: 'После предыдущего' };

const pathOf = (m: [number, number]) => `M 0 0 L ${m[0]} ${m[1]} E`;

/** Описание из каталога: у пути по направлению из строки пути. */
export function presetOf(fx: AnimEffect): PresetInfo | undefined {
  if (fx.cls === 'path') {
    const m = /L\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(fx.path ?? '');
    const dx = m ? +m[1] : 0, dy = m ? +m[2] : 0;
    return PRESETS.find((p) => p.cls === 'path' && p.move && Math.sign(p.move[0]) === Math.sign(dx) && Math.sign(p.move[1]) === Math.sign(dy));
  }
  return PRESETS.find((p) => p.cls === fx.cls && p.preset === fx.preset);
}
export const effectName = (fx: AnimEffect): string => presetOf(fx)?.name ?? (fx.cls === 'path' ? 'Путь' : `Эффект №${fx.preset}`);

export function newEffect(id: number, p: PresetInfo, start: AnimEffect['start'] = 'click'): AnimEffect {
  const fx: AnimEffect = { id, cls: p.cls, preset: p.preset, sub: p.dir ?? 0, start, delay: 0, dur: p.dur };
  // Пути в PowerPoint по умолчанию идут с мягким началом и окончанием.
  if (p.move) Object.assign(fx, { path: pathOf(p.move), accel: 0.5, decel: 0.5 });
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
  for (const r of list) {
    const fx = { ...r.fx };
    if (!steps.length || fx.start === 'click') {
      steps.push({ show: [], hide: [], fx: [], auto: steps.length === 0 && fx.start !== 'click' ? true : undefined });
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
