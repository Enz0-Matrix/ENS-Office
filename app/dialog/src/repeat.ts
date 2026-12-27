// SPDX-License-Identifier: AGPL-3.0-or-later
// Повторы дел и встреч: понятное программе подмножество RRULE (RFC 5545). Даты «ГГГГ-ММ-ДД», местные.
// Чего программа не понимает, то не угадывает: parseRule вернёт null, и повторяться дело не будет.

export interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number;
  /** Последний день включительно или пусто. */
  until: string;
  /** Дни недели (0 — понедельник). */
  days: number[];
  /** «Второй вторник», «последняя пятница» (-1): только для месяца. */
  nth: number;
  /** Первый день недели (0 — понедельник, 6 — воскресенье). */
  weekStart: number;
}

export const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (s: string): Date => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
export const addDays = (s: string, n: number): string => { const d = fromIso(s); return iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const weekday = (d: Date) => (d.getDay() + 6) % 7;

/** `start`: первый день ряда; по нему проверяется, что BYMONTHDAY и BYMONTH не противоречат дате начала. */
export function parseRule(text: string, start: string): Rule | null {
  const r: Rule = { freq: 'DAILY', interval: 1, count: 0, until: '', days: [], nth: 0, weekStart: 0 };
  const p = new Map(text.replace(/^RRULE:/i, '').split(';').filter(Boolean).map((x) => { const [k, v = ''] = x.split('='); return [k.toUpperCase(), v.toUpperCase()] as const; }));
  const freq = p.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  r.freq = freq;
  const from = fromIso(start);
  for (const [key, value] of p) {
    if (key === 'FREQ') continue;
    if (key === 'INTERVAL' || key === 'COUNT') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 1000) return null;
      if (key === 'INTERVAL') r.interval = n; else r.count = n;
    } else if (key === 'UNTIL') {
      const m = /^(\d{4})(\d\d)(\d\d)/.exec(value);
      if (!m) return null;
      r.until = `${m[1]}-${m[2]}-${m[3]}`;
    } else if (key === 'WKST') {
      r.weekStart = Math.max(0, DAYS.indexOf(value));
    } else if (key === 'BYDAY') {
      for (const item of value.split(',')) {
        const m = /^([+-]?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(item);
        if (!m) return null;
        if (m[1]) {
          if (freq !== 'MONTHLY' || value.includes(',') || ![1, 2, 3, 4, 5, -1].includes(Number(m[1]))) return null;
          r.nth = Number(m[1]);
        }
        r.days.push(DAYS.indexOf(m[2]));
      }
      if (freq === 'YEARLY' || (freq === 'MONTHLY' && !r.nth)) return null;
    } else if (key === 'BYMONTHDAY') {
      if ((freq !== 'MONTHLY' && freq !== 'YEARLY') || Number(value) !== from.getDate()) return null;
    } else if (key === 'BYMONTH') {
      if (freq !== 'YEARLY' || Number(value) !== from.getMonth() + 1) return null;
    } else return null;
  }
  return r;
}

/** Дни одного периода номер `k` от начала, по возрастанию. */
function period(from: Date, r: Rule, k: number): Date[] {
  const y = from.getFullYear(), m = from.getMonth(), d = from.getDate(), step = k * r.interval;
  if (r.freq === 'DAILY') {
    const x = new Date(y, m, d + step);
    return !r.days.length || r.days.includes(weekday(x)) ? [x] : [];
  }
  if (r.freq === 'WEEKLY') {
    const first = d - ((weekday(from) - r.weekStart + 7) % 7) + step * 7;
    return (r.days.length ? r.days : [weekday(from)]).map((w) => new Date(y, m, first + ((w - r.weekStart + 7) % 7))).sort((a, b) => a.getTime() - b.getTime());
  }
  if (r.freq === 'MONTHLY' && r.nth) {
    const head = new Date(y, m + step, 1), size = new Date(y, m + step + 1, 0).getDate();
    const all = Array.from({ length: size }, (_, i) => new Date(head.getFullYear(), head.getMonth(), i + 1)).filter((x) => weekday(x) === r.days[0]);
    const x = r.nth < 0 ? all[all.length - 1] : all[r.nth - 1];
    return x ? [x] : [];
  }
  // 31-е число и 29 февраля пропускаются там, где их нет (так велит RFC 5545).
  const x = r.freq === 'MONTHLY' ? new Date(y, m + step, d) : new Date(y + step, m, d);
  return x.getDate() === d ? [x] : [];
}

/** Дни ряда по порядку, начиная с `start` (он всегда первый). Пропущенные (`except`) не выдаются, но в COUNT входят. */
export function* series(start: string, r: Rule, except: string[] = []): Generator<string> {
  const from = fromIso(start), skip = new Set(except);
  let n = 1;
  if (!skip.has(start)) yield start;
  // Предел обхода: ежедневный повтор за сто лет.
  for (let k = 0; k < 40000; k++) {
    for (const x of period(from, r, k)) {
      const day = iso(x);
      if (day <= start) continue;
      if ((r.until && day > r.until) || (r.count && n >= r.count)) return;
      n++;
      if (!skip.has(day)) yield day;
    }
  }
}

/** Дни ряда внутри [from, to]. */
export function between(start: string, r: Rule, from: string, to: string, except: string[] = []): string[] {
  const out: string[] = [];
  for (const day of series(start, r, except)) {
    if (day > to) break;
    if (day >= from) out.push(day);
  }
  return out;
}

/** Первый день ряда не раньше `from`, или пусто: ряд кончился. */
export function nextDay(start: string, r: Rule, from: string, except: string[] = []): string {
  for (const day of series(start, r, except)) if (day >= from) return day;
  return '';
}

/** Готовые варианты для карточки дела. */
export const PRESETS: [string, string][] = [
  ['', 'не повторять'], ['FREQ=DAILY', 'каждый день'], ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'по будням'], ['FREQ=WEEKLY', 'каждую неделю'],
  ['FREQ=WEEKLY;INTERVAL=2', 'раз в две недели'], ['FREQ=MONTHLY', 'каждый месяц'], ['FREQ=YEARLY', 'каждый год'],
];
export const withUntil = (rule: string, until: string): string => (!rule || !until ? rule : `${rule.replace(/;(UNTIL|COUNT)=[^;]*/g, '')};UNTIL=${until.replace(/-/g, '')}`);
