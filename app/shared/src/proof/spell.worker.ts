// SPDX-License-Identifier: AGPL-3.0-or-later
// Фоновый поток орфографии: словари грузятся по первому обращению, окно программы не ждёт.

import { createEngine, isCorrect, type Dictionary } from './engine';
import wasmUrl from './spell.wasm?url';
import ruAff from './dict/ru.aff.gz.bin?url';
import ruDic from './dict/ru.dic.gz.bin?url';
import enAff from './dict/en.aff.gz.bin?url';
import enDic from './dict/en.dic.gz.bin?url';

export type Request = { id: number; op: 'check' | 'suggest'; lang: 'ru' | 'en'; words: string[] };
export type Reply = { id: number; ok?: boolean[]; list?: string[]; error?: string };

const bytes = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Не открылся файл проверки: ${r.status}`);
  return r;
};
const unzip = async (url: string) => {
  const body = (await bytes(url)).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(body).arrayBuffer());
};

let engine: ReturnType<typeof createEngine> | null = null;
const dicts: Partial<Record<'ru' | 'en', Promise<Dictionary>>> = {};
function dictionary(lang: 'ru' | 'en'): Promise<Dictionary> {
  engine ??= bytes(wasmUrl).then((r) => r.arrayBuffer()).then(createEngine);
  return (dicts[lang] ??= (async () => {
    const [make, aff, dic] = await Promise.all([engine!, unzip(lang === 'ru' ? ruAff : enAff), unzip(lang === 'ru' ? ruDic : enDic)]);
    return make(aff, dic);
  })());
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, op, lang, words } = e.data;
  try {
    const d = await dictionary(lang);
    const reply: Reply = op === 'check' ? { id, ok: words.map((w) => isCorrect(d, w)) } : { id, list: d.suggest(words[0]).slice(0, 7) };
    self.postMessage(reply);
  } catch (err) {
    self.postMessage({ id, error: String(err) } satisfies Reply);
  }
};
