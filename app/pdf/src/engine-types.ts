// SPDX-License-Identifier: AGPL-3.0-or-later
// Что умеет движок (engine.worker.ts) и какими сообщениями с ним говорят.

/** `note` — о чём сказать пользователю после действия (например, о замене шрифта). */
export interface DocInfo { sizes: { w: number; h: number }[]; signatures: number; xfa: boolean; note?: string }
/** Объект на странице; место — в долях страницы (0…1), как она показана на экране. */
export interface PageObject extends Rect { i: number; kind: 'text' | 'path' | 'image' | 'shading' | 'form'; text?: string }

/**
 * Действия с объектами страницы; `objs` — их номера, `dx`, `dy` — сдвиг в долях страницы.
 * `force` — пользователь согласен, что повторная запись страницы изменит и другое (движок проверяет это заранее).
 */
export type ObjectOp =
  | { t: 'erase'; page: number; objs: number[]; force?: boolean }
  | { t: 'shift'; page: number; objs: number[]; dx: number; dy: number; force?: boolean }
  /** Новый текст строки из кусков `objs`. */
  | { t: 'text'; page: number; objs: number[]; text: string; force?: boolean }
  /** Новая надпись; `x`, `y` — начало базовой линии в долях страницы, `size` — кегль в пунктах. */
  | { t: 'addtext'; page: number; x: number; y: number; text: string; size: number; force?: boolean }
  /** Штрих пера: точки в долях страницы и нажим 0…1; `width` — толщина в пунктах; цвет `#rrggbb`. */
  | { t: 'ink'; page: number; points: [number, number, number][]; color: string; width: number; marker: boolean; force?: boolean }
  /** Убрать штрихи; `annots` — номера пометок страницы. */
  | { t: 'unink'; page: number; annots: number[]; force?: boolean };

/** Штрих на странице (пометка Ink): номер пометки, ломаные в долях страницы, толщина в пунктах. */
export interface InkStroke { k: number; paths: [number, number][][]; width: number }

/** Одно действие с листами. Журнал действий и есть отмена: исходник плюс повтор журнала (ADR-042). */
export type Op =
  | ObjectOp
  | { t: 'delete'; pages: number[] }
  | { t: 'blank'; at: number; w: number; h: number }
  | { t: 'insert'; at: number; file: number }
  | { t: 'move'; pages: number[]; to: number }
  | { t: 'rotate'; pages: number[]; by: 1 | 3 };

export interface Rect { x: number; y: number; w: number; h: number }

export interface Api {
  open(bytes: Uint8Array, password: string): DocInfo | { needPassword: true };
  render(page: number, width: number, height: number): ArrayBuffer;
  find(page: number, query: string): Rect[][];
  objects(page: number): PageObject[];
  /** Текст строки из кусков `objs` — то, что пользователь правит. */
  textLine(page: number, objs: number[]): string;
  inks(page: number): InkStroke[];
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
