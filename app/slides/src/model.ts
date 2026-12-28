// SPDX-License-Identifier: AGPL-3.0-or-later
// Модель презентации ENS-Slides (docs/09-ens-slides-plan.md, раздел 1, вариант A): дерево объектов в JSON.
// Единицы — EMU, как в PPTX (914 400 на дюйм, 12 700 на пункт); 16:9 = 12 192 000 × 6 858 000 EMU = 1280 × 720 px.

export const EMU_PER_PX = 9525;
export const EMU_PER_PT = 12700;
export const SLIDE_W = 12192000;
export const SLIDE_H = 6858000;

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  /** Зачёркнутый. */
  strike?: boolean;
  /** Надстрочный или подстрочный. */
  base?: 'sup' | 'sub';
  /** Цвет выделения (маркер), #RRGGBB. */
  hl?: string;
  /** Кегль, пт. */
  size?: number;
  /** #RRGGBB */
  color?: string;
  font?: string;
  /** Адрес гиперссылки. */
  href?: string;
}

export type Align = 'l' | 'ctr' | 'r' | 'just';

export interface Para {
  runs: Run[];
  align?: Align;
  /** Маркер: символ («•») или схема нумерации PowerPoint («arabicPeriod»); null — без маркера. */
  bullet?: string | null;
  level?: number;
  /** Кегль пустого абзаца (у абзаца без текста нет фрагментов, а высота строки нужна). */
  endSize?: number;
}

export interface TextBody {
  paras: Para[];
  anchor?: 't' | 'ctr' | 'b';
  /** shape — фигура по размеру текста; norm — сжать текст при переполнении; none — без автоподбора. */
  autofit?: 'shape' | 'norm' | 'none';
  /** Масштаб шрифта при «сжать текст» (0..1). */
  fontScale?: number;
  /** Поля надписи, EMU: [слева, сверху, справа, снизу]. */
  insets?: [number, number, number, number];
  wrap?: boolean;
  /** Кегль по умолчанию для фрагментов без своего (из макета/образца), пт. */
  defSize?: number;
  defColor?: string;
  defFont?: string;
  defBold?: boolean;
}

export type CustCmd = ['M' | 'L', number, number] | ['Q', number, number, number, number] | ['C', number, number, number, number, number, number] | ['Z'];
export interface CustPath { cmds: CustCmd[]; fill: boolean; stroke: boolean }

export interface Gradient { angle: number; stops: { pos: number; color: string }[] }
/** Заливка рисунком (blipFill): ключ картинки в Pres.media, растянута на фигуру. */
export interface PicFill { pic: string }
export type Fill = string | Gradient | PicFill | null;
/** Правка рисунка: размытие (резкость от −100%), яркость и контраст, доли от −1 до 1. */
export interface PicEffects { blur?: number; bright?: number; contrast?: number }

/** Конец линии (стрелка): тип DrawingML (triangle, stealth, diamond, oval, arrow), ширина w и длина l (sm, med, lg). */
export interface LineEnd { t: string; w?: string; l?: string }
/** Цвета заливок и линий: #RRGGBB, при прозрачности #RRGGBBAA. */
export interface Line { color: string; width: number; dash?: string; head?: LineEnd; tail?: LineEnd }

/** Связь части пакета: внутренняя (part — имя в Pres.parts) или внешняя (url). */
export interface Keep { id: string; type: string; part?: string; url?: string }

/** Внешняя тень: цвет с прозрачностью, размытие и смещение в EMU, направление в градусах. */
export interface Shadow { color: string; blur: number; dist: number; dir: number }

/** Граница ячейки: цвет, толщина в EMU, двойная линия. */
export interface Border { c: string; w: number; double?: boolean }
export interface Cell { /** Свои границы ячейки для показа; null — без линии. */ borders?: { l?: Border | null; r?: Border | null; t?: Border | null; b?: Border | null }; /** Свои границы, объём и прочие свойства a:tcPr как в файле: пишутся обратно. */ tcXml?: string; tcAttrs?: Record<string, string>; text: TextBody; fill?: Fill; gridSpan?: number; rowSpan?: number; hMerge?: boolean; vMerge?: boolean }
export interface Table { cols: number[]; rows: { h: number; /** Заданная высота строки: выше неё строка растёт только из-за текста. */ min?: number; cells: Cell[] }[]; firstRow?: boolean; bandRow?: boolean; lastRow?: boolean; firstCol?: boolean; lastCol?: boolean; bandCol?: boolean; /** Стиль таблицы PowerPoint (GUID). */ styleId?: string; /** Цвета темы файла для показа стиля. */ colors?: Record<string, string> }

export interface Series { name: string; values: number[]; color?: string; /** Цвета отдельных точек (секторов), по индексу. */ points?: (string | undefined)[] }
export interface Chart {
  kind: 'bar' | 'col' | 'line' | 'pie' | 'doughnut'; title?: string; cats: string[]; series: Series[]; labels?: boolean; legend?: boolean;
  /** Область построения, доли рамки (c:manualLayout): x, y, ширина, высота. */
  plot?: [number, number, number, number];
  /** Размер отверстия кольца, % (c:holeSize). */
  hole?: number;
  /** Фон диаграммы: цвет или null — без заливки (по умолчанию без заливки). */
  bg?: string | null;
  /** Цвет подписей значений. */
  labelColor?: string;
  /** Диаграмма из файла: её XML, ключ встроенной книги в Pres.media и отпечаток данных при чтении. */
  src?: { xml: string; wb?: string; sig: string };
}

export type Kind = 'text' | 'shape' | 'pic' | 'table' | 'chart' | 'group' | 'other';

export interface Obj {
  id: number;
  kind: Kind;
  name?: string;
  x: number; y: number; w: number; h: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
  /** Фигура PowerPoint (prstGeom): rect, roundRect, ellipse, triangle, rightArrow, line… */
  geom?: string;
  /** Регулировки формы (a:avLst): имя → значение в стотысячных. */
  adj?: Record<string, number>;
  /** Произвольная форма (custGeom): контуры в долях размера фигуры 0..1, только M, L, C, Q, Z (дуги переведены в кривые). */
  custom?: CustPath[];
  fill?: Fill;
  line?: Line | null;
  shadow?: boolean;
  /** Параметры внешней тени; без них тень обычная. */
  shdw?: Shadow;
  /** Эффекты фигуры как в файле (effectLst, effectDag, scene3d, sp3d): не показываются, но пишутся обратно без изменений. */
  fx?: string;
  /** Содержимое a:blip рисунка как в файле (яркость, резкость, художественные эффекты): пишется обратно без изменений. */
  blipFx?: string;
  /** Разобранные правки рисунка для показа. */
  pfx?: PicEffects;
  text?: TextBody;
  /** Ключ картинки в Pres.media. */
  media?: string;
  /** Обрезка картинки, доли: [слева, сверху, справа, снизу]. */
  crop?: [number, number, number, number];
  table?: Table;
  chart?: Chart;
  children?: Obj[];
  /** Заполнитель макета: title, ctrTitle, subTitle, body… */
  ph?: string;
  /** Разметка и связи объекта, который не редактируется (SmartArt, видео, вложенный объект): пишутся как были. */
  keep?: { xml: string; rels: Keep[] };
  /** Что это за объект, если ENS-Slides его не понимает (SmartArt, видео…): показываем рамку с подписью. */
  note?: string;
  /** Готовый рисунок непонятного объекта (SmartArt) только для показа: фигуры в координатах рамки исходного размера w×h. В файл пишется keep. */
  preview?: { w: number; h: number; objs: Obj[] };
}

/** Звук перехода или эффекта: ключ WAV в Pres.media, имя для списка, громкость 0…1, повтор до следующего звука. */
export interface Sound { media: string; name: string; vol?: number; loop?: boolean }

/** Шаг показа (щелчок): какие объекты появляются и какие исчезают. */
/** Класс эффекта анимации PowerPoint: вход, выход, выделение, путь. */
export type AnimClass = 'entr' | 'exit' | 'emph' | 'path';
/** Эффект анимации объекта: пресет PowerPoint (presetID, presetSubtype), время от начала щелчка и длительность, мс. */
export interface AnimEffect {
  /** Объект (spid). */
  id: number;
  cls: AnimClass;
  preset: number;
  /** presetSubtype: для «Вылета», «Появления по направлению» и т. п. — битовая маска сторон (1 сверху, 2 справа, 4 снизу, 8 слева). */
  sub: number;
  /** Как запускается: по щелчку, вместе с предыдущим, после предыдущего. */
  start: 'click' | 'with' | 'after';
  /** Задержка от начала шага (с учётом «после предыдущего»), мс. */
  delay: number;
  dur: number;
  /** «Мягкое начало» и «Мягкое окончание»: доли длительности 0…1 (p:cTn accel, decel). */
  accel?: number;
  decel?: number;
  /** «Автоматически в обратном порядке». */
  autoRev?: boolean;
  /** «Повторение»: сколько раз; -1 — до конца слайда. */
  repeat?: number;
  /** «Перемотать назад по завершении». */
  rewind?: boolean;
  sound?: Sound;

  /** Цвет эффектов «Цвет заливки/шрифта/линии» и «Цветовая пульсация», #RRGGBB. */
  color?: string;
  /** «Анимировать текст»: по буквам (lt) или словам (wd); gap — пауза между ними, доля длительности. */
  iterate?: { type: 'lt' | 'wd'; gap: number };
  /** Триггер: эффект запускается не по порядку слайда, а щелчком по этому объекту. */
  trigger?: number;
  /** Эффект только одного абзаца надписи (номер с нуля); без него — весь объект. */
  para?: number;
  /** Путь движения (animMotion): строка PowerPoint «M 0 0 L 0.2 0.1 E» в долях размера слайда. */
  path?: string;
  /**
   * Эффект как в файле (p:cTn с поведением) и то, каким он был при чтении. Пока вид, сторона и путь не менялись, пишется
   * именно он: незнакомые эффекты, повторы, сглаживание и «по абзацам / словам» не теряются после правки списка.
   */
  raw?: { xml: string; cls: AnimClass; preset: number; sub: number; dur: number; path?: string; para?: number; iterate?: string; color?: string };
}
/** Сколько эффект занимает на шкале времени: с учётом автореверса и повторов (бесконечный считается за один раз). */
export const fxLength = (f: AnimEffect): number => f.dur * (f.autoRev ? 2 : 1) * (f.repeat && f.repeat > 0 ? f.repeat : 1);
/** Один щелчок: кого показать и скрыть (для начального вида) и сами эффекты с временем. */
export interface Step { show: number[]; hide: number[]; /** Щелчок по объекту-триггеру; такие шаги идут после обычных. */ trigger?: number; fx?: AnimEffect[]; /** Шаг стартует сам при показе слайда (первый эффект «после/вместе с предыдущим»). */ auto?: boolean }

export interface Slide {
  id: string;
  objs: Obj[];
  notes: string;
  bg?: Fill;
  /** Переход: fade, push, cut, wipe… (имя элемента PowerPoint). */
  /** Звук при переходе к слайду. */
  trSound?: Sound;
  transition?: string;
  /** Параметры перехода: длительность p14:dur (мс), spd, атрибуты элемента перехода (dir, isContent…), смена по щелчку и автопереход (мс). */
  trDur?: number;
  trSpd?: string;
  trArgs?: Record<string, string>;
  advClick?: boolean;
  advTm?: number;
  steps?: Step[];
  /** Анимации как в файле (p:timing, XML-текст): пишутся обратно без изменений, пока их не правили и все объекты на месте. */
  timingRaw?: string;
  /** Из исходного p:timing то, что не входит в главную последовательность: триггеры (interactiveSeq) и список сборки текста. */
  timingExtra?: { seqs: string[]; bld: string[] };
}

export interface Pres {
  w: number;
  h: number;
  slides: Slide[];
  /** Картинки: ключ → data:URL. Не входят в снимки отмены (только добавляются). */
  media: Record<string, string>;
  /** Части пакета сохраняемых объектов: имя → тип, содержимое (base64), связи. Не входят в снимки отмены. */
  parts?: Record<string, { type: string; data: string; rels?: Keep[] }>;
  /** Цвета темы открытого файла: пишутся в тему нового .pptx, чтобы стили таблиц и диаграммы не меняли цвет. */
  themeColors?: Record<string, string>;
  /** Свои стили таблиц файла (ppt/tableStyles.xml). */
  tableStyles?: string;
  meta: { lossy: string[]; title: string; source?: 'pptx' | 'odp' | 'ppt' | 'new' };
}

let seq = 0;
export const newSlideId = (): string => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

export function nextObjId(slide: Slide): number {
  let max = 1;
  const walk = (list: Obj[]) => { for (const o of list) { max = Math.max(max, o.id); if (o.children) walk(o.children); } };
  walk(slide.objs);
  return max + 1;
}

export const para = (text: string, extra: Partial<Para> = {}, run: Partial<Run> = {}): Para => ({ runs: text ? [{ text, ...run }] : [], ...extra });

export function titleSlide(): Slide {
  return {
    id: newSlideId(), notes: '',
    objs: [
      { id: 2, kind: 'text', ph: 'ctrTitle', name: 'Заголовок', x: 1524000, y: 1122363, w: 9144000, h: 2387600,
        text: { paras: [para('', { align: 'ctr' })], anchor: 'b', defSize: 54, autofit: 'norm' } },
      { id: 3, kind: 'text', ph: 'subTitle', name: 'Подзаголовок', x: 1524000, y: 3602038, w: 9144000, h: 1655762,
        text: { paras: [para('', { align: 'ctr' })], anchor: 't', defSize: 24, autofit: 'norm' } },
    ],
  };
}

export function contentSlide(): Slide {
  return {
    id: newSlideId(), notes: '',
    objs: [
      { id: 2, kind: 'text', ph: 'title', name: 'Заголовок', x: 838200, y: 365125, w: 10515600, h: 1325563,
        text: { paras: [para('')], anchor: 'ctr', defSize: 44, autofit: 'norm' } },
      { id: 3, kind: 'text', ph: 'body', name: 'Текст', x: 838200, y: 1825625, w: 10515600, h: 4351338,
        text: { paras: [para('', { bullet: '•' })], anchor: 't', defSize: 28, autofit: 'norm' } },
    ],
  };
}

export function newPres(): Pres {
  return { w: SLIDE_W, h: SLIDE_H, slides: [titleSlide()], media: {}, meta: { lossy: [], title: 'Презентация1', source: 'new' } };
}

/** Подсказка в пустом заполнителе, как в PowerPoint. */
export function placeholderHint(o: Obj): string {
  switch (o.ph) {
    case 'ctrTitle': case 'title': return 'Заголовок слайда';
    case 'subTitle': return 'Подзаголовок слайда';
    case 'body': return 'Текст слайда';
    default: return '';
  }
}

export const isEmptyText = (t?: TextBody): boolean => !t || t.paras.every((p) => p.runs.every((r) => !r.text));

/** Все шрифты презентации (для предупреждения о недостающих). */
export function presFonts(p: Pres): Set<string> {
  const out = new Set<string>();
  const body = (t?: TextBody) => { if (!t) return; if (t.defFont) out.add(t.defFont); for (const pa of t.paras) for (const r of pa.runs) if (r.font) out.add(r.font); };
  const walk = (list: Obj[]) => { for (const o of list) { body(o.text); o.table?.rows.forEach((r) => r.cells.forEach((c) => body(c.text))); if (o.children) walk(o.children); if (o.preview) walk(o.preview.objs); } };
  for (const s of p.slides) walk(s.objs);
  return out;
}

/** Слайды без картинок — для снимка отмены (картинки лежат в Pres.media и не меняются). */
export const snapshot = (p: Pres): string => JSON.stringify(p.slides);
