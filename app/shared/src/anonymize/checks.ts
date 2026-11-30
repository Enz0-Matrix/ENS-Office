// SPDX-License-Identifier: AGPL-3.0-or-later
// Контрольные суммы номеров (ADR-021): ИНН 10 и 12 знаков, СНИЛС, номер карты (алгоритм Луна).

function digitsOf(s: string): number[] {
  const r: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) - 48;
    if (c >= 0 && c <= 9) r.push(c);
  }
  return r;
}

function weighted(d: number[], w: number[]): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += d[i] * w[i];
  return (s % 11) % 10;
}

/** ИНН юридического лица (10 знаков) или физического лица (12 знаков). */
export function validInn(s: string): boolean {
  const d = digitsOf(s);
  if (d.length === 10) return weighted(d, [2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
  if (d.length === 12) {
    return weighted(d, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && weighted(d, [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11];
  }
  return false;
}

/** СНИЛС: 9 знаков номера и 2 знака контрольного числа. */
export function validSnils(s: string): boolean {
  const d = digitsOf(s);
  if (d.length !== 11) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += d[i] * (9 - i);
  let ctrl = sum;
  if (ctrl > 101) ctrl %= 101;
  if (ctrl === 100 || ctrl === 101) ctrl = 0;
  return ctrl === d[9] * 10 + d[10];
}

/** Номер банковской карты: 13–19 цифр и контрольная сумма Луна. */
export function validCard(s: string): boolean {
  const d = digitsOf(s);
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = d[d.length - 1 - i];
    if (i % 2 === 1) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    sum += x;
  }
  return sum % 10 === 0;
}

export { digitsOf };
