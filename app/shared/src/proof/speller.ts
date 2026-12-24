// SPDX-License-Identifier: AGPL-3.0-or-later
// Сторона окна: спрашивает фоновый поток и запоминает ответы.

import type { Reply, Request } from './spell.worker';

type Lang = 'ru' | 'en';

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, (r: Reply) => void>();
const cache = new Map<string, boolean>();

function call(op: Request['op'], lang: Lang, words: string[]): Promise<Reply> {
  if (!worker) {
    worker = new Worker(new URL('./spell.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, (r) => (r.error ? reject(new Error(r.error)) : resolve(r)));
    worker!.postMessage({ id, op, lang, words } satisfies Request);
  });
}

/** Ответ из памяти: true — верно, false — ошибка, undefined — ещё не спрашивали. */
export const known = (word: string): boolean | undefined => cache.get(word);

/** Проверить слова, которых ещё нет в памяти. */
export async function learn(list: { text: string; lang: Lang }[]): Promise<void> {
  for (const lang of ['ru', 'en'] as const) {
    const fresh = [...new Set(list.filter((w) => w.lang === lang && !cache.has(w.text)).map((w) => w.text))];
    if (!fresh.length) continue;
    const r = await call('check', lang, fresh);
    fresh.forEach((w, i) => cache.set(w, r.ok![i]));
  }
}

export const suggest = async (word: string, lang: Lang): Promise<string[]> => (await call('suggest', lang, [word])).list ?? [];
