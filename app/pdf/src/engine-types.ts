// SPDX-License-Identifier: AGPL-3.0-or-later
// Что умеет движок (engine.worker.ts) и какими сообщениями с ним говорят.

export interface DocInfo { sizes: { w: number; h: number }[]; signatures: number; xfa: boolean }
export interface Rect { x: number; y: number; w: number; h: number }

export interface Api {
  open(bytes: Uint8Array, password: string): DocInfo | { needPassword: true };
  render(page: number, width: number, height: number): ArrayBuffer;
  find(page: number, query: string): Rect[][];
  save(): Uint8Array;
}
export interface Request { id: number; method: keyof Api; args: unknown[] }
