// SPDX-License-Identifier: AGPL-3.0-or-later
// Что умеет движок (engine.worker.ts) и какими сообщениями с ним говорят.

export interface DocInfo { sizes: { w: number; h: number }[]; signatures: number; xfa: boolean }
/** Одно действие с листами. Журнал действий и есть отмена: исходник плюс повтор журнала (ADR-042). */
export type Op =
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
