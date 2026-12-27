// SPDX-License-Identifier: AGPL-3.0-or-later
// Словарь пользователя, один для всех редакторов: слова, которые проверка орфографии не подчёркивает (фамилии,
// термины, названия). Встроенные слова — фамилия автора во всех формах; свои слова хранятся у пользователя
// (localStorage) и правятся в окне «Словарь» (dict-ui.ts).

import { declineFullName } from '../russian-cases';
import { schedule } from './proof';

const STORE = 'ens.proof.words';
/** Прежний словарь ENS-Text. Читается вместе с общим и пишется вместе с ним: после отката на старую версию
 *  слова не пропадают, а добавленное в старой версии подхватывается снова. */
const LEGACY = 'ens-text.dict';

/** Формы фамилии на -ов/-ев/-ёв/-ин/-ын: мужская и женская по падежам и множественное число. */
export function surnameForms(word: string): string[] {
  const w = word.trim();
  if (!/^[А-ЯЁ][а-яё-]+(ов|ев|ёв|ин|ын)$/.test(w)) return [w];
  const male = Object.values(declineFullName(w, { gender: 'm' }).forms);
  const female = Object.values(declineFullName(`${w}а`, { gender: 'f' }).forms);
  const plural = ['ы', 'ых', 'ым', 'ыми'].map((e) => w + e);
  return [...new Set([...male, ...female, ...plural, `${w}ою`])];
}

/** Встроенные слова: фамилия автора программы во всех формах. */
export const BUILTIN_WORDS: readonly string[] = surnameForms('Едренников');

function read(key: string): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
    const v: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  } catch { /* хранилища нет или запись испорчена */ }
  // Непонятную запись не затираем бесследно: копия остаётся рядом.
  if (raw) try { localStorage.setItem(`${key}.broken`, raw); } catch { /* некуда */ }
  return [];
}

/** Объединение без повторов (регистр не важен; из двух написаний остаётся то, что с заглавными). */
function union(...lists: string[][]): string[] {
  const out = new Map<string, string>();
  for (const w of lists.flat()) {
    const k = w.toLowerCase();
    const had = out.get(k);
    if (had === undefined || had === k) out.set(k, w);
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b, 'ru'));
}

let user: string[] = [];
let known = new Set<string>();
/** Запись не удалась: память новее хранилища, перечитывать нельзя. */
let unsaved = false;
const listeners = new Set<() => void>();

function reload(): void {
  if (!unsaved) user = union(read(STORE), read(LEGACY));
  known = new Set([...BUILTIN_WORDS, ...user].map((w) => w.toLowerCase()));
}
reload();

function changed(): void {
  known = new Set([...BUILTIN_WORDS, ...user].map((w) => w.toLowerCase()));
  schedule(0);
  for (const f of listeners) f();
}

function save(next: string[]): void {
  user = union(next);
  const text = JSON.stringify(user);
  try {
    localStorage.setItem(STORE, text);
    localStorage.setItem(LEGACY, text);
    unsaved = false;
  } catch { unsaved = true; /* без хранилища — до закрытия окна */ }
  changed();
}

export const userWords = (): string[] => [...user];
export const isKnownWord = (w: string): boolean => known.has(w.toLowerCase());

/** Добавить слово (и, для фамилии на -ов/-ин, все его формы). Возвращает добавленные слова. */
export function addWords(word: string, withForms = true): string[] {
  const w = word.trim();
  if (!w || /\s/.test(w)) return [];
  reload(); // другое окно программы могло добавить свои слова
  const add = (withForms ? surnameForms(w) : [w]).filter((x) => !known.has(x.toLowerCase()));
  if (add.length) save([...user, ...add]);
  return add;
}

export function removeWord(word: string): void {
  reload();
  save(user.filter((x) => x.toLowerCase() !== word.toLowerCase()));
}

/** Сообщать об изменении словаря; возвращает отписку. */
export function onDictChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

globalThis.addEventListener?.('storage', (e) => {
  if (e.key !== STORE && e.key !== LEGACY) return;
  reload();
  changed();
});
