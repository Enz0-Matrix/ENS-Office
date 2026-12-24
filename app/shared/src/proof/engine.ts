// SPDX-License-Identifier: AGPL-3.0-or-later
// Обёртка над spell.wasm (core/ens-spell). Работает и в фоновом потоке, и в тестах под Node.

interface Exports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  free(p: number, n: number): void;
  load(aff: number, an: number, dic: number, dn: number): number;
  check(s: number, p: number, n: number): number;
  suggest(s: number, p: number, n: number): number;
  result(s: number): number;
}

export interface Dictionary {
  check(word: string): boolean;
  suggest(word: string): string[];
}

export async function createEngine(wasm: BufferSource): Promise<(aff: Uint8Array, dic: Uint8Array) => Dictionary> {
  const x = (await WebAssembly.instantiate(wasm, {})).instance.exports as unknown as Exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  // Память модуля может вырасти при alloc, поэтому представление берём каждый раз заново.
  const withBytes = <T>(b: Uint8Array, f: (p: number, n: number) => T): T => {
    const p = x.alloc(b.length);
    new Uint8Array(x.memory.buffer, p, b.length).set(b);
    try { return f(p, b.length); } finally { x.free(p, b.length); }
  };
  return (aff, dic) => {
    const s = withBytes(aff, (a, an) => withBytes(dic, (d, dn) => x.load(a, an, d, dn)));
    if (!s) throw new Error('Словарь не разобран');
    return {
      check: (w) => withBytes(enc.encode(w), (p, n) => x.check(s, p, n) === 1),
      suggest: (w) => withBytes(enc.encode(w), (p, n) => {
        const len = x.suggest(s, p, n);
        return len ? dec.decode(new Uint8Array(x.memory.buffer, x.result(s), len)).split('\n') : [];
      }),
    };
  };
}

/** Верно ли слово: целиком, а для слова через дефис — по частям («Яндекс-карты»). */
export function isCorrect(d: Dictionary, word: string): boolean {
  if (d.check(word)) return true;
  const parts = word.split('-');
  return parts.length > 1 && parts.every((p) => p.length < 2 || d.check(p));
}
