// SPDX-License-Identifier: AGPL-3.0-or-later
// Запятые по модели: разбивка на слова и части слов (WordPiece, как у BERT) и перевод ответа модели в находки.
// Модель только ДОБАВЛЯЕТ запятые и только при высокой уверенности: так ложных тревог мало. Без DOM.

import type { Finding } from './rules';

export const THRESHOLD = 0.9;
/** Слов в одном запросе к модели: длинные абзацы делим. */
export const CHUNK = 120;

export interface Vocab {
  ids: Map<string, number>;
  unk: number;
  cls: number;
  sep: number;
}

export function readVocab(text: string): Vocab {
  const ids = new Map(text.split('\n').map((w, i) => [w.replace(/\r$/, ''), i]));
  return { ids, unk: ids.get('[UNK]')!, cls: ids.get('[CLS]')!, sep: ids.get('[SEP]')! };
}

export interface Token { from: number; to: number; text: string }

/** Слова строки с их местом. Знаки по краям отрезаны, слово без букв и цифр пропущено. */
export function tokens(line: string): Token[] {
  const out: Token[] = [];
  for (const m of line.matchAll(/\S+/g)) {
    const inner = /[\p{L}\p{N}](?:.*[\p{L}\p{N}])?/u.exec(m[0]);
    if (!inner) continue;
    const from = m.index + inner.index;
    out.push({ from, to: from + inner[0].length, text: inner[0].toLowerCase() });
  }
  return out;
}

function pieces(v: Vocab, word: string): number[] {
  const out: number[] = [];
  // BERT сначала отделяет знаки внутри слова (дефис, точку), затем жадно режет по словарю.
  for (const part of word.match(/[\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]/gu) ?? []) {
    const found: number[] = [];
    let start = 0;
    while (start < part.length && part.length <= 100) {
      let end = part.length;
      let id: number | undefined;
      for (; end > start; end--) {
        id = v.ids.get((start ? '##' : '') + part.slice(start, end));
        if (id !== undefined) break;
      }
      if (id === undefined) break;
      found.push(id);
      start = end;
    }
    out.push(...(start === part.length ? found : [v.unk]));
  }
  return out;
}

/** Номера для модели и для каждого слова — позиция его последней части (там модель ставит знак). */
export function encode(v: Vocab, words: Token[]): { ids: number[]; last: number[] } {
  const ids = [v.cls];
  const last: number[] = [];
  for (const w of words) {
    ids.push(...pieces(v, w.text));
    last.push(ids.length - 1);
  }
  ids.push(v.sep);
  return { ids, last };
}

/** Находки «нужна запятая» по вероятности запятой после каждого слова. */
export function commaFindings(line: string, words: Token[], probability: number[]): Finding[] {
  const out: Finding[] = [];
  for (let i = 0; i + 1 < words.length; i++) {
    if (probability[i] < THRESHOLD) continue;
    // Между словами уже есть знак: не трогаем.
    const gap = line.slice(words[i].to, words[i + 1].from);
    if (/[,.;:!?—–()]|\s-\s/.test(gap)) continue;
    const w = words[i];
    out.push({ from: w.from, to: w.to, fix: `${line.slice(w.from, w.to)},`, message: 'Возможно, нужна запятая' });
  }
  return out;
}
