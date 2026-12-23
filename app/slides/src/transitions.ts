// SPDX-License-Identifier: AGPL-3.0-or-later
// Переходы между слайдами в показе. Здесь перечень переходов PowerPoint и объёмные (куб, переворот):
// CSS 3D, Chromium 128. Плоские переходы — в trfx.ts, вкладка — в trtab.ts, запись обратно — в pptx-write.ts.

/** Переходы из пространства p14 (PowerPoint 2010) и «Трансформация» (p159): имя элемента → название. */
export const P14 = new Set(['morph', 'prism', 'flip', 'switch', 'gallery', 'conveyor', 'ferris', 'pan', 'vortex', 'ripple', 'glitter', 'honeycomb', 'flash', 'shred', 'window', 'doors', 'reveal', 'warp', 'flythrough', 'wheelReverse']);

export type TrGroup = 'subtle' | 'exciting' | 'dynamic';
export const GROUP_NAME: Record<TrGroup, string> = { subtle: 'Тонкие', exciting: 'Сложные', dynamic: 'Динамические' };

/** Вариант «Параметров эффектов»: атрибуты (и, если у варианта другой элемент, сам элемент). */
export interface TrOption { label: string; args: Record<string, string>; el?: string }
export interface TrEntry {
  id: string;
  name: string;
  group: TrGroup;
  /** Имя элемента PowerPoint внутри p:transition. */
  el: string;
  /** Обязательные атрибуты, по которым вариант отличается от других с тем же элементом. */
  args?: Record<string, string>;
  options?: TrOption[];
  /** Длительность по умолчанию, мс (как в PowerPoint). */
  dur: number;
  /** В показе повторяется приближённо — об этом предупреждает чтение файла. */
  approx?: boolean;
}

const o = (label: string, args: Record<string, string> = {}, el?: string): TrOption => ({ label, args, el });
// dir — сторона, КУДА движется картинка: «l» значит «справа налево», то есть в PowerPoint «Справа».
const SIDES4 = [o('Справа', { dir: 'l' }), o('Снизу', { dir: 'u' }), o('Слева', { dir: 'r' }), o('Сверху', { dir: 'd' })];
const SIDES8 = [...SIDES4, o('Справа сверху', { dir: 'ld' }), o('Справа снизу', { dir: 'lu' }), o('Слева сверху', { dir: 'rd' }), o('Слева снизу', { dir: 'ru' })];
const HV = [o('Горизонтально', { dir: 'horz' }), o('Вертикально', { dir: 'vert' })];
const LR = [o('Влево', { dir: 'l' }), o('Вправо', { dir: 'r' })];
const INOUT = [o('Увеличение', { dir: 'in' }), o('Уменьшение', { dir: 'out' })];
const e = (id: string, name: string, group: TrGroup, el: string, dur: number, extra: Partial<TrEntry> = {}): TrEntry => ({ id, name, group, el, dur, ...extra });
const p15 = (id: string, name: string, dur: number): TrEntry => e(id, name, 'exciting', 'prstTrans', dur, { args: { prst: id }, options: [o('Влево'), o('Вправо', { invX: '1' })], approx: true });

/** Галерея вкладки «Переходы»: порядок и названия как в PowerPoint. */
export const TRANSITION_LIST: TrEntry[] = [
  e('morph', 'Трансформация', 'subtle', 'morph', 2000, { options: [o('Объекты', { option: 'byObject' }), o('Слова', { option: 'byWord' }), o('Символы', { option: 'byChar' })] }),
  e('fade', 'Выцветание', 'subtle', 'fade', 700, { options: [o('Плавно'), o('Через чёрный', { thruBlk: '1' })] }),
  e('push', 'Сдвиг', 'subtle', 'push', 1000, { options: SIDES4 }),
  e('wipe', 'Появление', 'subtle', 'wipe', 1000, { options: SIDES4 }),
  e('split', 'Разделение', 'subtle', 'split', 1500, { options: [o('Вертикально наружу', { orient: 'vert', dir: 'out' }), o('Горизонтально наружу', { orient: 'horz', dir: 'out' }), o('Вертикально внутрь', { orient: 'vert', dir: 'in' }), o('Горизонтально внутрь', { orient: 'horz', dir: 'in' })] }),
  e('reveal', 'Открытие', 'subtle', 'reveal', 3400, { options: [o('Плавно слева', { dir: 'r' }), o('Плавно справа', { dir: 'l' }), o('Через чёрный слева', { thruBlk: '1', dir: 'r' }), o('Через чёрный справа', { thruBlk: '1', dir: 'l' })] }),
  e('cut', 'Вырезание', 'subtle', 'cut', 100, { options: [o('Плавно'), o('Через чёрный', { thruBlk: '1' })] }),
  e('randomBar', 'Случайные полосы', 'subtle', 'randomBar', 1000, { options: [o('Вертикально', { dir: 'vert' }), o('Горизонтально', { dir: 'horz' })] }),
  e('shape', 'Фигура', 'subtle', 'circle', 1500, { options: [o('Круг', {}, 'circle'), o('Ромб', {}, 'diamond'), o('Плюс', {}, 'plus'), o('Наружу', { dir: 'out' }, 'zoom'), o('Внутрь', { dir: 'in' }, 'zoom')] }),
  e('pull', 'Выявление', 'subtle', 'pull', 1000, { options: SIDES8 }),
  e('cover', 'Наплыв', 'subtle', 'cover', 1000, { options: SIDES8 }),
  e('flash', 'Вспышка', 'subtle', 'flash', 1100),

  p15('fallOver', 'Опрокидывание', 1600),
  p15('drape', 'Занавес', 2000),
  p15('curtains', 'Шторы', 6000),
  p15('wind', 'Ветер', 2000),
  p15('prestige', 'Престиж', 2000),
  p15('fracture', 'Разрыв', 2000),
  p15('crush', 'Комкание', 2000),
  p15('peelOff', 'Отклеивание', 1250),
  p15('pageCurlDouble', 'Перелистывание', 1250),
  p15('airplane', 'Самолётик', 3000),
  p15('origami', 'Оригами', 3000),
  e('dissolve', 'Растворение', 'exciting', 'dissolve', 1200),
  e('checker', 'Шахматная доска', 'exciting', 'checker', 2500, { options: [o('Слева', { dir: 'horz' }), o('Сверху', { dir: 'vert' })] }),
  e('blinds', 'Жалюзи', 'exciting', 'blinds', 1600, { options: HV }),
  e('wheel', 'Часы', 'exciting', 'wheel', 1000, { args: { spokes: '1' }, options: [o('По часовой стрелке'), o('Против часовой стрелки', {}, 'wheelReverse'), o('Клин', {}, 'wedge')] }),
  e('ripple', 'Рябь', 'exciting', 'ripple', 1400, { approx: true, options: [o('Из центра'), o('Слева сверху', { dir: 'lu' }), o('Слева снизу', { dir: 'ld' }), o('Справа сверху', { dir: 'ru' }), o('Справа снизу', { dir: 'rd' })] }),
  e('honeycomb', 'Соты', 'exciting', 'honeycomb', 4400, { approx: true }),
  e('glitter', 'Блеск', 'exciting', 'glitter', 3900, { approx: true, options: [o('Ромбы слева', { pattern: 'diamond', dir: 'l' }), o('Соты слева', { pattern: 'hexagon', dir: 'l' }), o('Ромбы справа', { pattern: 'diamond', dir: 'r' }), o('Соты справа', { pattern: 'hexagon', dir: 'r' })] }),
  e('vortex', 'Вихрь', 'exciting', 'vortex', 4000, { approx: true, options: SIDES4 }),
  e('shred', 'Измельчение', 'exciting', 'shred', 2200, { approx: true, options: [o('Полосы внутрь', { pattern: 'strip', dir: 'in' }), o('Частицы внутрь', { pattern: 'rectangle', dir: 'in' }), o('Полосы наружу', { pattern: 'strip', dir: 'out' }), o('Частицы наружу', { pattern: 'rectangle', dir: 'out' })] }),
  e('switch', 'Переключение', 'exciting', 'switch', 1100, { approx: true, options: LR }),
  e('flip', 'Переворот', 'exciting', 'flip', 1200, { options: LR }),
  e('gallery', 'Галерея', 'exciting', 'gallery', 1600, { approx: true, options: LR }),
  e('cube', 'Куб', 'exciting', 'prism', 1200, { options: SIDES4 }),
  e('box', 'Коробка', 'exciting', 'prism', 1600, { args: { isInverted: '1' }, options: SIDES4, approx: true }),
  e('doors', 'Двери', 'exciting', 'doors', 1400, { approx: true, options: HV }),
  e('comb', 'Расчёска', 'exciting', 'comb', 1000, { options: HV }),
  e('warp', 'Масштабирование', 'exciting', 'warp', 800, { approx: true, options: INOUT }),
  e('random', 'Случайные', 'exciting', 'random', 1000),

  e('pan', 'Панорама', 'dynamic', 'pan', 1000, { options: SIDES4 }),
  e('ferris', 'Колесо обозрения', 'dynamic', 'ferris', 2000, { approx: true, options: LR }),
  e('conveyor', 'Конвейер', 'dynamic', 'conveyor', 1600, { approx: true, options: LR }),
  e('rotate', 'Вращение', 'dynamic', 'prism', 1600, { args: { isContent: '1' }, options: SIDES4, approx: true }),
  e('window', 'Окно', 'dynamic', 'window', 1200, { approx: true, options: HV }),
  e('orbit', 'Орбита', 'dynamic', 'prism', 1600, { args: { isContent: '1', isInverted: '1' }, options: SIDES4, approx: true }),
  e('flythrough', 'Пролёт', 'dynamic', 'flythrough', 800, { approx: true, options: [o('Увеличение', { dir: 'in' }), o('Уменьшение', { dir: 'out' })] }),
];

const truthy = (v?: string): boolean => v === '1' || v === 'true';

/** Запись галереи по элементу и атрибутам из файла; undefined — переход незнакомый. */
export function findTransition(el?: string, args: Record<string, string> = {}): TrEntry | undefined {
  if (!el) return undefined;
  if (el === 'prism') return TRANSITION_LIST.find((t) => t.id === (truthy(args.isContent) ? (truthy(args.isInverted) ? 'orbit' : 'rotate') : truthy(args.isInverted) ? 'box' : 'cube'));
  if (el === 'prstTrans') return TRANSITION_LIST.find((t) => t.el === el && t.args?.prst === args.prst);
  return TRANSITION_LIST.find((t) => t.el === el || t.options?.some((v) => v.el === el));
}

/** Номер выбранного варианта «Параметров эффектов» (без атрибутов в файле действуют значения PowerPoint по умолчанию). */
export function optionIndex(t: TrEntry, el: string, args: Record<string, string> = {}): number {
  const DEF: Record<string, string> = { thruBlk: '0', dir: el === 'blinds' || el === 'checker' || el === 'comb' || el === 'randomBar' || el === 'doors' || el === 'window' ? 'horz' : el === 'zoom' || el === 'split' || el === 'warp' || el === 'flythrough' || el === 'shred' ? (el === 'split' || el === 'zoom' ? 'out' : 'in') : el === 'ripple' ? 'center' : 'l', orient: 'horz', pattern: el === 'shred' ? 'strip' : 'diamond', option: 'byObject', invX: '0' };
  const val = (a: Record<string, string>, k: string) => (a[k] ?? DEF[k]).replace(/^true$/, '1').replace(/^false$/, '0');
  const list = t.options ?? [];
  const keys = [...new Set(list.flatMap((v) => Object.keys(v.args)))];
  return Math.max(0, list.findIndex((v) => (v.el ?? t.el) === el && keys.every((k) => val(v.args, k) === val(args, k))));
}

/** Атрибуты и элемент для записи: то, что выбрано в галерее и в «Параметрах эффектов». */
export function transitionOf(t: TrEntry, option = 0): { el: string; args: Record<string, string> } {
  const v = t.options?.[option];
  const el = v?.el ?? t.el;
  // Атрибуты вида wheel (spokes) к клину и обратным часам не относятся.
  return { el, args: { ...(el === t.el ? t.args : el === 'wheelReverse' ? t.args : {}), ...(v?.args ?? {}) } };
}

/** Текст предупреждения при открытии; null — переход показывается как в PowerPoint (с точностью до вида). */
export function transitionLoss(el: string, args: Record<string, string> = {}): string | null {
  const t = findTransition(el, args);
  if (!t) return `переход «${el}» (в показе заменён плавной сменой, при сохранении может не перенестись)`;
  return t.approx ? `переход «${t.name}» (в показе повторяется приближённо)` : null;
}

/**
 * «Упрощать движение в показе» (Файл → Параметры). Системную настройку «уменьшить движение» показ, как PowerPoint,
 * не учитывает: в Windows с выключенными эффектами анимации все эффекты автора превращались в выцветание.
 */
export const MOTION_KEY = 'ens-slides.simpleMotion';
export const reducedMotion = (): boolean => {
  try { return localStorage.getItem(MOTION_KEY) === '1'; } catch { return false; }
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
