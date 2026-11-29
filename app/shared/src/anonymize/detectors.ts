// SPDX-License-Identifier: AGPL-3.0-or-later
// Детекторы персональных данных (ADR-021): чистый TypeScript, без зависимостей.
// Нужны только возможности, которые есть в Chromium 128 (lookbehind, Unicode-классы, флаг d).

import { digitsOf, validCard, validInn, validSnils } from './checks';
import { stem } from './dict';
import type { Category, CustomRule, Rules } from './types';

export interface Raw {
  start: number;
  end: number;
  category: Category;
  /** Название для нумерации (у правил пользователя своё). */
  label: string;
  /** Чем раньше проверяется (меньше), тем выше приоритет при пересечении. */
  prio: number;
  source: 'auto' | 'rule';
  fixed?: string;
}

export const LABELS: Record<Category, string> = {
  fio: 'Лицо',
  phone: 'Телефон',
  email: 'Email',
  passport: 'Паспорт',
  snils: 'СНИЛС',
  inn: 'ИНН',
  card: 'Карта',
  address: 'Адрес',
  custom: 'Значение',
  word: 'Слово',
};

export const AUTO_CATEGORIES: Category[] = ['fio', 'phone', 'email', 'passport', 'snils', 'inn', 'card', 'address'];

const PRIO: Record<Category, number> = { custom: 0, word: 0, email: 1, card: 2, snils: 3, inn: 4, passport: 5, phone: 6, address: 7, fio: 8 };

// ---------- регулярные выражения ----------
const RE_EMAIL = /[\p{L}\d._%+\-]+@[\p{L}\d\-]+(?:\.[\p{L}\d\-]+)+/gu;
const RE_CARD = /(?<!\d)(?:\d[ \-]?){14,18}\d(?!\d)/g;
const RE_SNILS_FMT = /(?<!\d)\d{3}-\d{3}-\d{3}[ \-]\d{2}(?!\d)/g;
const RE_BARE11 = /(?<!\d)\d{11}(?!\d)/g;
const RE_BARE_INN = /(?<!\d)(?:\d{12}|\d{10})(?!\d)/g;
const RE_PASSPORT_SP = /(?<!\d)\d{2}\s\d{2}\s\d{6}(?!\d)/g;
const RE_PASSPORT_CTX = /(?:паспорт\p{L}*|сери[яи])[^\d\n]{0,25}(\d{2}\s?\d{2}\s*(?:№|N|номер)?\s*\d{6})(?!\d)/giud;
const RE_PHONE_INTL = /(?<![\d\w])(?:\+7|8|7)[\s\-]?\(?\d{3}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}(?!\d)/g;
const RE_PHONE_AREA = /(?<![\d\w+])\(?\d{3,5}\)?[\s\-]\d{2,3}[\s\-]\d{2}[\s\-]\d{2}(?!\d)/g;

const STREET = '(?:ул\\.|улица|пр-т|пр-кт|пр\\.|проспект|пер\\.|переулок|ш\\.|шоссе|б-р|бульвар|наб\\.|набережная|пл\\.|площадь|проезд|тупик|аллея)';
const RE_ADDRESS = new RegExp(
  '(?:\\d{6},\\s*)?' +
    '(?:(?:г\\.|город|пос\\.|пгт|с\\.|деревня|село)\\s*[А-ЯЁ][а-яё\\-]+(?:\\s[А-ЯЁ][а-яё\\-]+)?,\\s*)?' +
    STREET +
    '\\s*[А-ЯЁ0-9][А-Яа-яЁё0-9\\-]*(?:\\s[А-ЯЁа-яё0-9][А-Яа-яЁё0-9\\-]*){0,2}?,?\\s*(?:д\\.\\s*|дом\\s*)?\\d+[а-яА-Я]?(?:/\\d+)?' +
    '(?:,?\\s*(?:корп\\.|к\\.|корпус|стр\\.|строение)\\s*\\d+[а-я]?)?' +
    '(?:,?\\s*(?:кв\\.|квартира|оф\\.|офис|пом\\.|помещение)\\s*\\d+[а-я]?)?',
  'gu',
);

const CAP = '[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?';
const INIT = '[А-ЯЁ]\\.\\s?[А-ЯЁ]\\.';
const RE_SURNAME_INIT = new RegExp(`(?<![А-Яа-яЁё\\-])(${CAP})\\s+${INIT}`, 'gu');
const RE_INIT_SURNAME = new RegExp(`(?<![А-Яа-яЁё])${INIT}\\s?${CAP}(?![а-яё])`, 'gu');
const RE_CAP_SEQ = new RegExp(`(?<![А-Яа-яЁё\\-])${CAP}(?:[ \\u00a0]${CAP})+(?![а-яё])`, 'gu');
const RE_CAP = new RegExp(CAP, 'gu');
const RE_OGLY = new RegExp(`(?<![А-Яа-яЁё\\-])${CAP}(?:[ \\u00a0]${CAP}){0,2}[ \\u00a0](?:оглы|кызы|угли|улы)(?![а-яё])`, 'gu');

const RE_PATRONYMIC = /^[А-ЯЁ][а-яё]{2,}?(?:(?:ович|евич|ёвич|ьевич|ич)(?:а|у|ем|е)?|(?:овн|евн|ёвн|ьевн|ичн|иничн)(?:а|ы|е|у|ой|ою))$/;
const RE_SURNAME_END = /^[А-ЯЁ][а-яё]*(?:(?:ов|ев|ёв|ин|ын)(?:а|у|ым|ом|е|ой|ою|ых|ы|ым)?|(?:ский|ская|ского|скому|ским|ской|цкий|цкая|цкого|цкой|ская)|(?:ых|их|ко|ук|юк|ян|дзе|ава|ия))$/;

export function isPatronymic(w: string): boolean {
  return RE_PATRONYMIC.test(w);
}
export function looksLikeSurname(w: string): boolean {
  return w.length >= 4 && RE_SURNAME_END.test(w);
}

// ---------- компиляция правил ----------
export interface Compiled {
  enabled: Set<Category>;
  names?: Set<string>;
  surnames?: Set<string>;
  custom: { re: RegExp; rule: CustomRule }[];
  words?: { re: RegExp; fixed: Map<string, string> };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

export function compile(rules: Rules): Compiled {
  const enabled = new Set<Category>(rules.categories ?? AUTO_CATEGORIES);
  const c: Compiled = { enabled, names: rules.names, surnames: rules.surnames, custom: [] };
  for (const r of rules.custom ?? []) {
    let src = r.kind === 'regex' ? r.pattern : escapeRe(r.pattern);
    if (r.kind === 'text') src = `(?<![\\p{L}\\d])${src}(?![\\p{L}\\d])`;
    c.custom.push({ re: new RegExp(src, r.kind === 'text' ? 'giu' : 'gu'), rule: r });
  }
  const words = (rules.words ?? []).filter((w) => w.value);
  if (words.length) {
    const sorted = [...words].sort((a, b) => b.value.length - a.value.length);
    const fixed = new Map<string, string>();
    for (const w of sorted) if (w.replacement) fixed.set(w.value.toLowerCase(), w.replacement);
    const alt = sorted.map((w) => escapeRe(w.value)).join('|');
    c.words = { re: new RegExp(`(?<![\\p{L}\\d])(?:${alt})(?![\\p{L}\\d])`, 'giu'), fixed };
  }
  return c;
}

// ---------- поиск ----------
function push(out: Raw[], category: Category, start: number, end: number, extra?: Partial<Raw>) {
  out.push({ start, end, category, label: LABELS[category], prio: PRIO[category], source: 'auto', ...extra });
}

function detectFio(text: string, c: Compiled, out: Raw[]) {
  for (const m of text.matchAll(RE_SURNAME_INIT)) {
    const end = m.index! + m[0].length;
    // «Директор А. Б. Петров»: инициалы относятся к следующей фамилии, а не к слову перед ними.
    if (!looksLikeSurname(m[1]) && !c.surnames?.has(stem(m[1])) && /^\s?[А-ЯЁ][а-яё]/.test(text.slice(end, end + 3))) continue;
    push(out, 'fio', m.index!, end);
  }
  for (const m of text.matchAll(RE_INIT_SURNAME)) push(out, 'fio', m.index!, m.index! + m[0].length);
  for (const m of text.matchAll(RE_OGLY)) push(out, 'fio', m.index!, m.index! + m[0].length);
  const isSur = (w: string) => !!c.surnames?.has(stem(w)) || (c.surnames ? false : looksLikeSurname(w));
  const isName = (w: string) => !!c.names?.has(stem(w));
  for (const seq of text.matchAll(RE_CAP_SEQ)) {
    const base = seq.index!;
    const words = [...seq[0].matchAll(RE_CAP)].map((m) => ({ w: m[0], s: base + m.index!, e: base + m.index! + m[0].length }));
    const used = new Array<boolean>(words.length).fill(false);
    for (let p = 0; p < words.length; p++) {
      if (!isPatronymic(words[p].w) || used[p] || p === 0) continue;
      let from = p - 1;
      let to = p;
      if (p >= 2 && !used[p - 2] && (isSur(words[p - 2].w) || looksLikeSurname(words[p - 2].w))) from = p - 2;
      else if (p + 1 < words.length && !used[p + 1] && (isSur(words[p + 1].w) || looksLikeSurname(words[p + 1].w))) to = p + 1;
      if (used[from]) continue;
      for (let i = from; i <= to; i++) used[i] = true;
      push(out, 'fio', words[from].s, words[to].e);
    }
    if (c.names && c.surnames) {
      for (let i = 0; i + 1 < words.length; i++) {
        if (used[i] || used[i + 1]) continue;
        const a = words[i].w;
        const b = words[i + 1].w;
        if ((c.surnames.has(stem(a)) && isName(b)) || (isName(a) && c.surnames.has(stem(b)))) {
          used[i] = used[i + 1] = true;
          push(out, 'fio', words[i].s, words[i + 1].e);
        }
      }
    }
    if (c.surnames) {
      for (let i = 0; i < words.length; i++) if (!used[i] && c.surnames.has(stem(words[i].w))) push(out, 'fio', words[i].s, words[i].e);
    }
  }
  // Одиночная фамилия из словаря (вне последовательностей).
  if (c.surnames) {
    for (const m of text.matchAll(RE_CAP)) {
      if (c.surnames.has(stem(m[0]))) push(out, 'fio', m.index!, m.index! + m[0].length);
    }
  }
}

/** Все кандидаты в тексте без разрешения пересечений. */
export function detect(text: string, c: Compiled): Raw[] {
  const out: Raw[] = [];
  const on = c.enabled;
  const hasDigit = /\d/.test(text);
  if (on.has('email') && text.includes('@')) for (const m of text.matchAll(RE_EMAIL)) push(out, 'email', m.index!, m.index! + m[0].length);
  if (hasDigit) {
    if (on.has('card')) for (const m of text.matchAll(RE_CARD)) if (validCard(m[0])) push(out, 'card', m.index!, m.index! + m[0].length);
    if (on.has('snils')) {
      for (const m of text.matchAll(RE_SNILS_FMT)) push(out, 'snils', m.index!, m.index! + m[0].length);
      for (const m of text.matchAll(RE_BARE11)) if (validSnils(m[0])) push(out, 'snils', m.index!, m.index! + m[0].length);
    }
    if (on.has('inn')) for (const m of text.matchAll(RE_BARE_INN)) if (validInn(m[0])) push(out, 'inn', m.index!, m.index! + m[0].length);
    if (on.has('passport')) {
      for (const m of text.matchAll(RE_PASSPORT_SP)) push(out, 'passport', m.index!, m.index! + m[0].length);
      for (const m of text.matchAll(RE_PASSPORT_CTX)) {
        const g = m.indices![1]!;
        push(out, 'passport', g[0], g[1]);
      }
    }
    if (on.has('phone')) {
      for (const m of text.matchAll(RE_PHONE_INTL)) {
        const n = digitsOf(m[0]).length;
        if (n === 11 || (n === 10 && /[3-9]/.test(m[0][0]))) push(out, 'phone', m.index!, m.index! + m[0].length);
      }
      for (const m of text.matchAll(RE_PHONE_AREA)) {
        if (digitsOf(m[0]).length === 10) push(out, 'phone', m.index!, m.index! + m[0].length);
      }
    }
    if (on.has('address')) for (const m of text.matchAll(RE_ADDRESS)) push(out, 'address', m.index!, m.index! + m[0].length);
  } else if (on.has('address')) {
    // Адрес без цифр (дом обязателен в шаблоне), поэтому здесь ничего не ищем.
  }
  if (on.has('fio') && /[А-ЯЁ]/.test(text)) detectFio(text, c, out);
  for (const { re, rule } of c.custom) {
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      push(out, 'custom', m.index!, m.index! + m[0].length, { label: rule.label, source: 'rule', fixed: rule.replacement });
    }
  }
  if (c.words) {
    for (const m of text.matchAll(c.words.re)) {
      push(out, 'word', m.index!, m.index! + m[0].length, { source: 'rule', fixed: c.words.fixed.get(m[0].toLowerCase()) });
    }
  }
  return out;
}

/** Убирает пересечения: побеждает категория с меньшим prio, затем более длинная находка. */
export function resolve(raw: Raw[]): Raw[] {
  if (raw.length < 2) return raw;
  const sorted = [...raw].sort((a, b) => a.prio - b.prio || b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: Raw[] = [];
  for (const r of sorted) {
    let clash = false;
    for (const k of kept) {
      if (r.start < k.end && k.start < r.end) {
        clash = true;
        break;
      }
    }
    if (!clash) kept.push(r);
  }
  return kept.sort((a, b) => a.start - b.start);
}
