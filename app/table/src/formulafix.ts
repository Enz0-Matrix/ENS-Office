// SPDX-License-Identifier: AGPL-3.0-or-later
// Починка формул с неверным числом аргументов. Типичная причина — в русской записи вместо «;» набрана «,»:
// ПСТР(A1;НАЙТИ("]";A1)+1,255) читается как два аргумента, второй из которых — число 1,255.
// Здесь только предложение исправления; применяет его пользователь (с отменой) в main.ts.

export interface FormulaFix {
  /** Исправленная формула в той же записи, что и исходная. */
  fixed: string;
  /** Функция, в списке аргументов которой найден подозрительный литерал. */
  fn: string;
  /** Подозрительный литерал («1,255») и его замена («1;255»). */
  was: string;
  now: string;
}

/** Куски формулы вне строк в двойных кавычках: [начало, конец). */
function codeSpans(f: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0, inStr = false;
  for (let i = 0; i < f.length; i++) {
    if (f[i] !== '"') continue;
    if (!inStr) { out.push([start, i]); inStr = true; } else if (f[i + 1] === '"') { i++; } else { inStr = false; start = i + 1; }
  }
  if (!inStr) out.push([start, f.length]);
  return out;
}

/** Имя функции, в скобках которой стоит позиция pos, или ''. */
function enclosingFunction(f: string, pos: number): string {
  let depth = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const ch = f[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth === 0) return /([A-Za-zА-Яа-яЁё_.][A-Za-zА-Яа-яЁё0-9_.]*)$/.exec(f.slice(0, i))?.[1] ?? '';
      depth--;
    }
  }
  return '';
}

/**
 * Ищет в русской записи формулы («;» — разделитель аргументов, «,» — десятичный знак) число вида «1,255»
 * внутри скобок функции и предлагает заменить запятую на «;». Возвращает null, если подозрительного нет.
 * Предложений может быть несколько — берётся последнее число в формуле (там чаще всего и ошибаются в конце списка).
 */
export function suggestArgumentFix(formula: string): FormulaFix | null {
  if (!formula.startsWith('=')) return null;
  let hit: { at: number; text: string; fn: string } | null = null;
  for (const [a, b] of codeSpans(formula)) {
    const re = /(?<![\w.,$])\d+,\d+(?![\w.,(])/g;
    const part = formula.slice(a, b);
    for (let m = re.exec(part); m; m = re.exec(part)) {
      const at = a + m.index;
      const fn = enclosingFunction(formula, at);
      if (fn) hit = { at, text: m[0], fn };
    }
  }
  if (!hit) return null;
  const now = hit.text.replace(',', ';');
  return { fixed: formula.slice(0, hit.at) + now + formula.slice(hit.at + hit.text.length), fn: hit.fn, was: hit.text, now };
}
