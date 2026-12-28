// SPDX-License-Identifier: AGPL-3.0-or-later
// Что умеет движок (engine.worker.ts) и какими сообщениями с ним говорят.

/** `note` — о чём сказать пользователю после действия (например, о замене шрифта). */
export interface DocInfo { sizes: { w: number; h: number }[]; signatures: number; xfa: boolean; note?: string }
/** Объект на странице; место — в долях страницы (0…1), как она показана на экране. */
export interface PageObject extends Rect { i: number; kind: 'text' | 'path' | 'image' | 'shading' | 'form'; text?: string;
  /** Для текста: кегль в пунктах, цвет `#rrggbb`, имя шрифта в файле. */
  size?: number; color?: string; font?: string }

/**
 * Поле формы; `k` — номер пометки на странице, место — в долях страницы. `multi` — список с несколькими пунктами,
 * `edit` — список, в который можно вписать своё.
 */
export interface FormField extends Rect {
  k: number;
  kind: 'text' | 'check' | 'radio' | 'combo' | 'list';
  name: string;
  value: string;
  checked: boolean;
  options: string[];
  selected: number[];
  multiline: boolean;
  multi: boolean;
  edit: boolean;
  password: boolean;
}

/**
 * Действия с объектами страницы; `objs` — их номера, `dx`, `dy` — сдвиг в долях страницы.
 * `force` — пользователь согласен, что повторная запись страницы изменит и другое (движок проверяет это заранее).
 */
export type ObjectOp =
  | { t: 'erase'; page: number; objs: number[]; force?: boolean }
  | { t: 'shift'; page: number; objs: number[]; dx: number; dy: number; force?: boolean }
  /** Новый текст строки из кусков `objs`. */
  | { t: 'text'; page: number; objs: number[]; text: string; force?: boolean }
  /** Цвет, кегль (пункты) или шрифт (семейство из `public/fonts`) у строки из кусков `objs`. */
  | { t: 'restyle'; page: number; objs: number[]; color?: string; size?: number; family?: string; force?: boolean }
  /** Новый текст абзаца из кусков `objs` с переносом по словам в прежней ширине. */
  | { t: 'reflow'; page: number; objs: number[]; text: string; force?: boolean }
  /** Новая надпись; `x`, `y` — начало базовой линии в долях страницы, `size` — кегль в пунктах. */
  | { t: 'addtext'; page: number; x: number; y: number; text: string; size: number; force?: boolean }
  /** Штрих пера: точки в долях страницы и нажим 0…1; `width` — толщина в пунктах; цвет `#rrggbb`. */
  | { t: 'ink'; page: number; points: [number, number, number][]; color: string; width: number; marker: boolean; force?: boolean }
  /**
   * Стереть: текст и точки картинок в прямоугольниках удаляются из файла; фигуры целиком внутри — тоже,
   * остальное закрашивается белым (`stroke` — след стирателя, толщина в пунктах).
   */
  | { t: 'wipe'; page: number; rects: Rect[]; stroke?: { points: [number, number][]; width: number }; force?: boolean }
  /**
   * Вымарать: всё под прямоугольниками удаляется из файла (не закрашивается), на месте — чёрные плашки. Пометки и
   * поля под ними удаляются целиком; чего нельзя вырезать по краю, удаляется целиком или лист становится картинкой.
   */
  | { t: 'redact'; page: number; rects: Rect[]; force?: boolean }
  /** Перенести область: на новом месте она становится картинкой, на старом стирается. */
  | { t: 'areamove'; page: number; rect: Rect; dx: number; dy: number; force?: boolean }
  /** Вставить картинку (точки RGBA `pw`×`ph`) в прямоугольник листа. */
  | { t: 'image'; page: number; rect: Rect; pixels: Uint8Array; pw: number; ph: number; force?: boolean }
  /** Добавить объект или заменить им пометку номер `replace`. */
  | { t: 'shape'; page: number; shape: Shape; replace?: number; force?: boolean }
  /** Убрать пометки (штрихи и объекты); `annots` — их номера. */
  | { t: 'unink'; page: number; annots: number[]; force?: boolean }
  /** Заполнить поле `annot`: `text` — новый текст, `pick` — выбранные пункты списка, без них — щелчок по флажку. */
  | { t: 'field'; page: number; annot: number; text?: string; pick?: number[]; force?: boolean };

export type ShapeKind = 'line' | 'arrow' | 'arrow2' | 'rect' | 'ellipse' | 'triangle' | 'diamond' | 'star' | 'callout' | 'comment';
/**
 * Вставленный объект. `a`, `b` — концы линии или противоположные углы (доли листа на экране); `tip` — куда указывает
 * выноска; толщина в пунктах; цвета `#rrggbb`.
 */
export interface Shape { kind: ShapeKind; a: [number, number]; b: [number, number]; color: string; fill?: string; width: number; text?: string; tip?: [number, number] }
/** Объект на листе: номер пометки; `editable` — создан здесь и меняется, чужую пометку можно только удалить. */
export interface PageShape { k: number; shape: Shape; editable: boolean }

/** Штрих на странице (пометка Ink): номер пометки, ломаные в долях страницы, толщина в пунктах. */
export interface InkStroke { k: number; paths: [number, number][][]; width: number }

/** Распознанное слово: левый край, базовая линия, ширина и высота строки — в долях листа, как он на экране. */
export interface OcrWord { text: string; x: number; y: number; w: number; h: number }
export interface OcrPage { page: number; words: OcrWord[] }

/** Одно действие с листами. Журнал действий и есть отмена: исходник плюс повтор журнала (ADR-042). */
export type Op =
  | ObjectOp
  | { t: 'delete'; pages: number[] }
  | { t: 'blank'; at: number; w: number; h: number }
  | { t: 'insert'; at: number; file: number }
  | { t: 'move'; pages: number[]; to: number }
  /** Невидимый текст поверх сканов (распознавание). */
  | { t: 'ocr'; pages: OcrPage[] }
  | { t: 'rotate'; pages: number[]; by: 1 | 3 };

export interface Rect { x: number; y: number; w: number; h: number }

export interface Api {
  open(bytes: Uint8Array, password: string): DocInfo | { needPassword: true };
  render(page: number, width: number, height: number): ArrayBuffer;
  find(page: number, query: string): Rect[][];
  /** Первый лист с совпадением среди `count` листов от `from` в сторону `dir` (по кругу); null — нет. */
  findFrom(from: number, dir: 1 | -1, count: number, query: string): { page: number; hits: Rect[][] } | null;
  objects(page: number): PageObject[];
  /** Текст строки из кусков `objs` — то, что пользователь правит. */
  textLine(page: number, objs: number[]): string;
  /** Текст абзаца из кусков `objs`: строки склеены, переносы слов убраны. */
  textParagraph(page: number, objs: number[]): string;
  /** Картинка области листа (вместе с пометками). */
  snap(page: number, rect: Rect, dpi: number): { pixels: Uint8Array; w: number; h: number };
  /** Вставленные и перенесённые куски («плавают» поверх листа), снизу вверх. */
  floats(page: number): Rect[];
  inks(page: number): InkStroke[];
  /** Поля формы на странице, которые можно заполнить. */
  fields(page: number): FormField[];
  shapes(page: number): PageShape[];
  /** Новый PDF из одного пустого листа (размер в пунктах). Открытый документ не меняется. */
  create(w: number, h: number): Uint8Array;
  /** Выполнить действия поверх текущего состояния. */
  edit(ops: Op[]): DocInfo;
  /** Вернуться к исходнику и повторить журнал (отмена). */
  replay(ops: Op[]): DocInfo;
  /** Запомнить другой PDF, чтобы вставлять из него листы. */
  attach(id: number, bytes: Uint8Array, password: string): { pages: number; forms: boolean } | { needPassword: true };
  /** Текущее состояние в байтах; перед выдачей открывается заново и сверяется. */
  save(): Uint8Array;
}
export interface Request { id: number; method: keyof Api; args: unknown[] }
