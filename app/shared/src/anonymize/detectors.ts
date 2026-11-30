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
  plate: 'Госномер',
  place: 'Населённый пункт',
  unit: 'Подразделение',
  org: 'Организация',
  equipment: 'Техника',
  custom: 'Значение',
  word: 'Слово',
};

export const AUTO_CATEGORIES: Category[] = ['fio', 'phone', 'email', 'passport', 'snils', 'inn', 'card', 'address', 'plate', 'place', 'unit', 'org', 'equipment'];

const PRIO: Record<Category, number> = { custom: 0, word: 0, email: 1, card: 2, snils: 3, inn: 4, passport: 5, plate: 5.5, phone: 6, address: 7, unit: 7.2, org: 7.3, equipment: 7.4, place: 7.6, fio: 8 };

// ---------- регулярные выражения ----------
const RE_EMAIL = /[\p{L}\d._%+\-]+@[\p{L}\d\-]+(?:\.[\p{L}\d\-]+)+/gu;
const RE_CARD = /(?<!\d)(?:\d[ \-]?){14,18}\d(?!\d)/g;
const RE_SNILS_FMT = /(?<!\d)\d{3}-\d{3}-\d{3}[ \-]\d{2}(?!\d)/g;
const RE_BARE11 = /(?<!\d)\d{11}(?!\d)/g;
const RE_BARE_INN = /(?<!\d)(?:\d{12}|\d{10})(?!\d)/g;
/** «ИНН …» рядом с числом из 10 или 12 цифр: контрольную сумму не проверяем (в примерах и черновиках числа бывают неверными). */
const RE_INN_CTX = /(?<![\p{L}\d])ИНН[^\d\n]{0,15}((?:\d{12}|\d{10}))(?!\d)/giud;
const RE_PASSPORT_SP = /(?<!\d)\d{2}\s\d{2}\s\d{6}(?!\d)/g;
const RE_PASSPORT_CTX = /(?:паспорт\p{L}*|сери[яи])[^\d\n]{0,25}(\d{2}\s?\d{2}\s*(?:№|N|номер)?\s*\d{6})(?!\d)/giud;
// Телефон: +7/8/7 и ещё 10 цифр (с «+7» допускается и 11: опечатка в лишней цифре всё равно телефон); между цифрами — до двух пробелов, дефисов, точек или скобок (любая группировка: «+7 918 76898657», «8(918)768-98-65»).
const RE_PHONE_INTL = /(?<![\d\w])(?:\+7|[78])(?:[\s\-.()]{0,2}\d){10,11}(?!\d)/g;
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

// ---------- госномера, населённые пункты, подразделения, техника (ADR-022) ----------
/** Буквы, разрешённые в российских номерах: кириллица и латинские двойники. */
const PL = '[АВЕКМНОРСТУХABEKMHOPCTYX]';
const SP = '[ \\u00a0]?';
const RE_PLATE = new RegExp(`(?<![\\p{L}\\d])${PL}${SP}(\\d{3})${SP}${PL}{2}${SP}(\\d{2,3})(?![\\p{L}\\d])`, 'giu');
const RE_TRAILER = new RegExp(`(?<![\\p{L}\\d])${PL}{2}${SP}(\\d{4})${SP}(\\d{2,3})(?![\\p{L}\\d])`, 'giu');
const RE_PLATE2 = new RegExp(`(?<![\\p{L}\\d])${PL}{2}${SP}(\\d{4})${SP}${PL}{2}(?![\\p{L}\\d])`, 'giu');
/** Трёхзначные коды регионов (кроме тех, что строятся как 1xx/7xx от двузначных). */
function validRegion(r: string): boolean {
  if (r.length === 2) return r !== '00';
  return /^[1-9]\d\d$/.test(r) && r.slice(1) !== '00';
}

const CAPN = '[А-ЯЁ][а-яё]+(?:-[А-Яа-яЁё]+)*';
const PLACE_PREFIX = '(?:г\\.|гор\\.|город|пос\\.|посёлок|поселок|п\\.|с\\.|село|д\\.|дер\\.|деревня|ст\\.|станция|х\\.|хутор|ст-ца|станица|р\\.п\\.|пгт|аул)';
const PLACE_MOD = '(?:Нижн|Верхн|Нов|Стар|Велик|Средн|Красн|Бел|Черн|Больш|Мал)[а-яё]{2,3}';
const RE_PLACE = new RegExp(`(?<![\\p{L}\\d])(?<!\\d[ \\u00a0]?)${PLACE_PREFIX}[ \\u00a0]?(?:${PLACE_MOD}[ \\u00a0]${CAPN}|${CAPN})`, 'gu');

/** Слово с заглавной буквы, возможно слитное из нескольких («МясСервис»), возможно с дефисом. */
const CAMEL = '[А-ЯЁ][а-яё]+(?:[А-ЯЁ][а-яё]+)*(?:-[А-Яа-яЁё]+)*';
const UNIT_ABBR = 'РСУ|МРУЭГХ|ЭГХ|УГГ|УМГ|УГТ|АТУ';
const UNIT_STOP = new Set(['Директор', 'Начальник', 'Главный', 'Заместитель', 'Приказ', 'Согласовано', 'Утверждаю', 'Подпись', 'Дата', 'Адрес', 'Телефон', 'Тел', 'Далее', 'Также', 'Если', 'Для', 'При', 'Все', 'Это']);
const RE_UNIT_ABBR = new RegExp(`(?<![\\p{L}\\d])(${UNIT_ABBR})(?![\\p{L}\\d])(?:[ \\u00a0\\-]?№?[ \\u00a0]?\\d{1,3}(?!\\d)|[ \\u00a0](${CAMEL}))?`, 'gu');
/** «Вашингтонское МРУЭГХ», «Нью-Йоркское УГГ»: прилагательное от места и сокращение. */
const RE_UNIT_ADJ = new RegExp(`(?<![\\p{L}\\d])[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)*(?:ск|цк)(?:ое|ая|ий|ой|ие|ого|ому|им|ую|ом)[ \\u00a0](${UNIT_ABBR})(?![\\p{L}\\d])(?:[ \\u00a0\\-]?№?[ \\u00a0]?\\d{1,3}(?!\\d))?`, 'gu');
/** Организации вида «Манхеттенгаз», «Ютагаз». */
const RE_ORG_GAZ = /(?<![\p{L}\d])[А-ЯЁ][а-яё]{2,}газ(?:а|у|е|ом|ы|ов)?(?![\p{L}\d])/gu;
const RE_BRANCH = new RegExp(`(?<![\\p{L}\\d])[Фф]илиал(?:а|у|ом|е|ы|ов)?[ \\u00a0]+(?:«[^»\\n]{1,80}»|"[^"\\n]{1,80}"|${CAPN}(?:[ \\u00a0]${CAPN})?)`, 'gu');

/** Марки и модели техники, которые ищем всегда (пользователь дополняет своим списком). */
export const BUILTIN_EQUIPMENT = [
  'КамАЗ', 'МАЗ', 'УАЗ', 'ГАЗ', 'ГАЗель', 'Газон', 'ЗИЛ', 'ВАЗ', 'МТЗ', 'ЮМЗ', 'Беларус', 'ЛиАЗ', 'ПАЗ', 'КАвЗ', 'ТО-18',
  'JCB', 'Komatsu', 'Caterpillar', 'Liebherr', 'Hitachi', 'Volvo', 'Scania', 'Mercedes-Benz', 'Mercedes', 'Hyundai', 'Toyota', 'Lada', 'Isuzu', 'Bobcat', 'Chevrolet', 'Shevrolet', 'Gazelle', 'Peugeot', 'Citroen', 'Fiat',
  'Doosan', 'Terex', 'Manitou', 'Hino', 'Kia', 'Mitsubishi', 'Nissan', 'Renault', 'Shacman', 'FAW', 'Howo', 'Sitrak', 'Iveco',
  'Skoda', 'Opel', 'BMW', 'Audi', 'Lexus', 'Subaru', 'Suzuki', 'Mazda', 'Honda', 'Daewoo', 'Tatra', 'XCMG', 'SANY', 'Hidromek',
];
/** Модель после латинской марки: «Camaro», «Actors», «FH 16», «3CX» (регистр важен, чтобы не съесть слова). */
const RE_LAT_MODEL = /^[ \u00a0\-](?:[A-Z][A-Za-z0-9]*(?:[ \u00a0\-](?:\d{1,4}[A-Za-z]{0,2}|[A-Z][A-Za-z0-9]*))?|\d{1,5}[A-Za-z]{0,2})/;
const RE_MODEL = /(?<![\p{L}\d])(?:К|Т|ДТ|ЭО|ЭД|ДЗ|МТЗ|ЮМЗ|ПК)-\d{2,5}[А-Я]?(?![\p{L}\d])/gu;
const EQUIP_SUFFIX = '(?:[ \\u00a0\\-]\\d{2,5}[А-Яа-яA-Za-z]{0,2})?';

// ---------- компиляция правил ----------
export interface Compiled {
  enabled: Set<Category>;
  /** Словари названий: населённые пункты, подразделения, техника. */
  places?: RegExp;
  units?: RegExp;
  orgs?: RegExp;
  equipment?: RegExp;
  /** Короткие марки заглавными («ГАЗ», «МАЗ», «JCB»): только в таком регистре, иначе «газ» — обычное слово. */
  equipmentCS?: RegExp;
  names?: Set<string>;
  surnames?: Set<string>;
  custom: { re: RegExp; rule: CustomRule }[];
  words?: { re: RegExp; fixed: Map<string, string> };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

const INFL = '(?:ом|ем|ой|ей|ов|ев|ам|ям|ах|ях|ами|ями|а|я|у|ю|е|ы)?';

/** Регулярное выражение по списку названий: падежные окончания допускаются, регистр не важен, внутри слов не срабатывает. */
export function phraseRegex(phrases: string[], suffix = '', caseSensitive = false): RegExp | undefined {
  const alts: string[] = [];
  for (const ph of [...phrases].map((x) => x.trim()).filter((x) => x.length >= 3).sort((a, b) => b.length - a.length)) {
    const toks = ph.split(/[\s\-]+/).filter(Boolean);
    const parts = toks.map((t) => {
      const cyr = /[А-Яа-яЁё]/.test(t);
      if (!cyr) return escapeRe(t);
      const stemmed = t.length >= 4 && /[аяоеыиуюё]$/i.test(t) ? t.slice(0, -1) : t;
      return `${escapeRe(stemmed)}${INFL}`;
    });
    alts.push(parts.join('[ \\u00a0\\-]'));
  }
  if (!alts.length) return undefined;
  return new RegExp(`(?<![\\p{L}\\d])(?:${alts.join('|')})${suffix}(?![\\p{L}\\d])`, caseSensitive ? 'gu' : 'giu');
}

export function compile(rules: Rules): Compiled {
  const enabled = new Set<Category>(rules.categories ?? AUTO_CATEGORIES);
  const c: Compiled = { enabled, names: rules.names, surnames: rules.surnames, custom: [] };
  if (rules.places?.length) c.places = phraseRegex(rules.places);
  if (rules.units?.length) c.units = phraseRegex(rules.units);
  if (rules.orgs?.length) c.orgs = phraseRegex(rules.orgs);
  const eq = [...BUILTIN_EQUIPMENT, ...(rules.equipment ?? [])];
  const shortCaps = (x: string) => /^[A-ZА-ЯЁ0-9]{2,4}$/.test(x.trim());
  c.equipment = phraseRegex(eq.filter((x) => !shortCaps(x)), EQUIP_SUFFIX);
  c.equipmentCS = phraseRegex(eq.filter(shortCaps), EQUIP_SUFFIX, true);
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
    if (on.has('inn')) for (const m of text.matchAll(RE_INN_CTX)) { const g = m.indices![1]!; push(out, 'inn', g[0], g[1]); }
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
        if (n === 11 || (n === 12 && m[0].startsWith('+7') && /[\s\-.()]/.test(m[0]))) push(out, 'phone', m.index!, m.index! + m[0].length);
      }
      for (const m of text.matchAll(RE_PHONE_AREA)) {
        if (digitsOf(m[0]).length === 10) push(out, 'phone', m.index!, m.index! + m[0].length);
      }
    }
    if (on.has('address')) for (const m of text.matchAll(RE_ADDRESS)) push(out, 'address', m.index!, m.index! + m[0].length);
    if (on.has('plate')) {
      for (const m of text.matchAll(RE_PLATE)) if (m[1] !== '000' && validRegion(m[2])) push(out, 'plate', m.index!, m.index! + m[0].length);
      for (const m of text.matchAll(RE_TRAILER)) if (m[1] !== '0000' && validRegion(m[2])) push(out, 'plate', m.index!, m.index! + m[0].length);
      for (const m of text.matchAll(RE_PLATE2)) if (m[1] !== '0000') push(out, 'plate', m.index!, m.index! + m[0].length);
    }
  }
  if (on.has('place')) {
    for (const m of text.matchAll(RE_PLACE)) push(out, 'place', m.index!, m.index! + m[0].length);
    if (c.places) for (const m of text.matchAll(c.places)) push(out, 'place', m.index!, m.index! + m[0].length);
  }
  if (on.has('unit')) {
    for (const m of text.matchAll(RE_UNIT_ABBR)) {
      let end = m.index! + m[0].length;
      if (m[2] && UNIT_STOP.has(m[2])) end -= m[2].length + 1;
      push(out, 'unit', m.index!, end, { label: m[1] });
    }
    for (const m of text.matchAll(RE_UNIT_ADJ)) push(out, 'unit', m.index!, m.index! + m[0].length, { label: m[1] });
    for (const m of text.matchAll(RE_BRANCH)) push(out, 'unit', m.index!, m.index! + m[0].length);
    if (c.units) for (const m of text.matchAll(c.units)) push(out, 'unit', m.index!, m.index! + m[0].length);
  }
  if (on.has('org')) {
    for (const m of text.matchAll(RE_ORG_GAZ)) push(out, 'org', m.index!, m.index! + m[0].length);
    if (c.orgs) for (const m of text.matchAll(c.orgs)) push(out, 'org', m.index!, m.index! + m[0].length);
  }
  if (on.has('equipment')) {
    for (const re of [c.equipment, c.equipmentCS]) {
      if (!re) continue;
      for (const m of text.matchAll(re)) {
        let end = m.index! + m[0].length;
        if (/[A-Za-z]$/.test(m[0])) {
          const mm = RE_LAT_MODEL.exec(text.slice(end, end + 40));
          if (mm) end += mm[0].length;
        }
        push(out, 'equipment', m.index!, end);
      }
    }
    if (hasDigit) for (const m of text.matchAll(RE_MODEL)) push(out, 'equipment', m.index!, m.index! + m[0].length);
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
