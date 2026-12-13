// SPDX-License-Identifier: AGPL-3.0-or-later
// Строковые литералы формулы (общее для поиска и обратной замены).

/** Строковые литералы формулы: [начало содержимого, конец содержимого). Удвоенные кавычки остаются внутри. */
export function formulaLiterals(f: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  while (i < f.length) {
    if (f[i] !== '"') {
      i++;
      continue;
    }
    const s = i + 1;
    i = s;
    while (i < f.length) {
      if (f[i] === '"') {
        if (f[i + 1] === '"') {
          i += 2;
          continue;
        }
        break;
      }
      i++;
    }
    out.push([s, i]);
    i++;
  }
  return out;
}
