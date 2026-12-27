// Русский язык без интернета: сумма прописью, ФИО и должности по падежам, дата «по-канцелярски».

// ---------------------------------------------------------------- сумма прописью

export type Gender = 'm' | 'f' | 'n';

const ONES: Record<Gender, string[]> = {
  m: ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'],
  f: ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'],
  n: ['', 'одно', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'],
};
const TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
/** Разряды: форма для 1 / 2–4 / 5+ и род. */
const SCALES: { f: [string, string, string]; g: Gender }[] = [
  { f: ['', '', ''], g: 'm' },
  { f: ['тысяча', 'тысячи', 'тысяч'], g: 'f' },
  { f: ['миллион', 'миллиона', 'миллионов'], g: 'm' },
  { f: ['миллиард', 'миллиарда', 'миллиардов'], g: 'm' },
  { f: ['триллион', 'триллиона', 'триллионов'], g: 'm' },
];

/** Форма слова по числу: 1 рубль, 2 рубля, 5 рублей, 11 рублей, 21 рубль. */
export function plural(n: bigint | number, forms: [string, string, string]): string {
  const v = Number((typeof n === 'bigint' ? n : BigInt(Math.trunc(n))) % 100n);
  const d = v % 10;
  if (v >= 11 && v <= 14) return forms[2];
  if (d === 1) return forms[0];
  if (d >= 2 && d <= 4) return forms[1];
  return forms[2];
}

function triple(n: number, g: Gender): string[] {
  const out: string[] = [];
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), o = n % 10;
  if (h) out.push(HUNDREDS[h]);
  if (t === 1) out.push(TEENS[o]);
  else {
    if (t) out.push(TENS[t]);
    if (o) out.push(ONES[g][o]);
  }
  return out;
}

/** Целое число словами; род — для «одна тысяча»/«одно место»/«один рубль». */
export function numberWords(value: bigint | number, gender: Gender = 'm'): string {
  let n = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
  if (n === 0n) return 'ноль';
  const neg = n < 0n;
  if (neg) n = -n;
  const parts: string[] = [];
  for (let i = 0; n > 0n; i++) {
    const chunk = Number(n % 1000n);
    n /= 1000n;
    if (i >= SCALES.length) throw new Error('Число слишком большое');
    if (!chunk) continue;
    const sc = SCALES[i];
    parts.unshift(...triple(chunk, i === 0 ? gender : sc.g), ...(i ? [plural(chunk, sc.f)] : []));
  }
  return (neg ? 'минус ' : '') + parts.join(' ');
}

export interface Currency { major: [string, string, string]; minor: [string, string, string]; majorGender: Gender; minorGender: Gender; sign: string }
export const CURRENCIES: Record<string, Currency> = {
  RUB: { major: ['рубль', 'рубля', 'рублей'], minor: ['копейка', 'копейки', 'копеек'], majorGender: 'm', minorGender: 'f', sign: '₽' },
  USD: { major: ['доллар США', 'доллара США', 'долларов США'], minor: ['цент', 'цента', 'центов'], majorGender: 'm', minorGender: 'm', sign: '$' },
  EUR: { major: ['евро', 'евро', 'евро'], minor: ['цент', 'цента', 'центов'], majorGender: 'n', minorGender: 'm', sign: '€' },
  KZT: { major: ['тенге', 'тенге', 'тенге'], minor: ['тиын', 'тиына', 'тиын'], majorGender: 'm', minorGender: 'm', sign: '₸' },
  BYN: { major: ['белорусский рубль', 'белорусских рубля', 'белорусских рублей'], minor: ['копейка', 'копейки', 'копеек'], majorGender: 'm', minorGender: 'f', sign: 'Br' },
};

/** Разбор «12 345,67»: целая часть и копейки (округление до сотых). */
export function parseAmount(input: string | number): { int: bigint; frac: number; neg: boolean } {
  let s = String(input).trim().replace(/[\s ]/g, '').replace(',', '.');
  if (!/^[-+]?\d*\.?\d*$/.test(s) || !/\d/.test(s)) throw new Error('Не число');
  const neg = s.startsWith('-');
  s = s.replace(/^[-+]/, '');
  let [i = '0', f = ''] = s.split('.');
  if (i === '') i = '0';
  let int = BigInt(i);
  let frac = parseInt((f + '00').slice(0, 2), 10);
  if (f.length > 2 && f[2] >= '5') frac++;
  if (frac === 100) { frac = 0; int += 1n; }
  return { int, frac, neg };
}

export interface SumOptions {
  currency?: string;
  /** 'words' — только слова; 'both' — «12 345 (двенадцать тысяч …) рублей 67 копеек». */
  style?: 'words' | 'both';
  /** Копейки цифрами (по умолчанию) или словами. */
  kopWords?: boolean;
  capital?: boolean;
}

const spaced = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** «12 345,67» → «двенадцать тысяч триста сорок пять рублей 67 копеек». */
export function sumWords(input: string | number, opt: SumOptions = {}): string {
  const cur = CURRENCIES[opt.currency ?? 'RUB'];
  if (!cur) throw new Error('Неизвестная валюта');
  const { int, frac, neg } = parseAmount(input);
  const major = numberWords(int, cur.majorGender);
  const kop = opt.kopWords ? numberWords(frac, cur.minorGender) : String(frac).padStart(2, '0');
  const tail = `${plural(int, cur.major)} ${kop} ${plural(frac, cur.minor)}`;
  let text = (neg ? 'минус ' : '') + (opt.style === 'both' ? `${spaced(int)} (${major}) ${tail}` : `${major} ${tail}`);
  if (opt.capital !== false) text = text[0].toUpperCase() + text.slice(1);
  return text;
}

// ---------------------------------------------------------------- дата

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «29» октября 2026 г. */
export function dateRu(d: Date, quoted = true): string {
  const day = String(d.getDate()).padStart(2, '0');
  return `${quoted ? `«${day}»` : String(d.getDate())} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()} г.`;
}

// Падежи и должности — в общем коде: ими пользуется и словарь орфографии всех редакторов.
export * from '../../shared/src/russian-cases';
