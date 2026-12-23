// SPDX-License-Identifier: AGPL-3.0-or-later
// Операции VBA над значениями (ADR-039, этап 2.2): приведение типов как в VBA.
import { MAX_STRING, NOTHING, VbaDate, VbaError, VbaObject, parseNumber, roundHalfEven, toNumber, toText, type Locale, type Value } from './values.ts';

/** Объект в выражении заменяется свойством по умолчанию (Range → Value). */
export function deref(v: Value): Value {
  return v instanceof VbaObject ? v.get('', [], new Map()) : v;
}

const finite = (n: number): number => { if (!Number.isFinite(n)) throw new VbaError(6); return n; };
const isText = (v: Value): v is string => typeof v === 'string';

/** Шаблон Like в регулярное выражение: * ? # [список] [!список]. */
export function likeRegex(pattern: string, ignoreCase: boolean): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') re += '[\\s\\S]*';
    else if (c === '?') re += '[\\s\\S]';
    else if (c === '#') re += '\\d';
    else if (c === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end < 0) throw new VbaError(93, 'Неверный шаблон Like');
      let body = pattern.slice(i + 1, end);
      const neg = body.startsWith('!');
      if (neg) body = body.slice(1);
      re += `[${neg ? '^' : ''}${body.replace(/[\\^\]]/g, '\\$&')}]`;
      i = end;
    } else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^(?:${re})$`, ignoreCase ? 'iu' : 'u');
}

export function compare(a: Value, b: Value, textCompare: boolean, loc: Locale): number {
  if (isText(a) && isText(b)) {
    const x = textCompare ? a.toLowerCase() : a;
    const y = textCompare ? b.toLowerCase() : b;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (a === undefined && isText(b)) return b === '' ? 0 : -1;
  if (b === undefined && isText(a)) return a === '' ? 0 : 1;
  // Число и строка: если строка не число, число меньше строки (сравнение Variant в VBA).
  if (isText(a) !== isText(b)) {
    const s = (isText(a) ? a : b) as string;
    if (parseNumber(s, loc) === null) return isText(a) ? 1 : -1;
  }
  const x = toNumber(a, loc);
  const y = toNumber(b, loc);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function binary(op: string, a0: Value, b0: Value, textCompare: boolean, loc: Locale): Value {
  if (op === 'is') {
    const obj = (v: Value) => v === NOTHING || v instanceof VbaObject;
    if (!obj(a0) || !obj(b0)) throw new VbaError(424);
    return a0 === b0;
  }
  const a = deref(a0);
  const b = deref(b0);
  if (op === '&') {
    const s = (a === null ? '' : toText(a, loc)) + (b === null ? '' : toText(b, loc));
    if (s.length > MAX_STRING) throw new VbaError(14, 'Строка слишком длинна');
    return s;
  }
  if (a === null || b === null) {
    // Null распространяется, кроме логики, где исход известен.
    if (op === 'and' && (a === false || b === false)) return false;
    if (op === 'or' && (a === true || b === true)) return true;
    return null;
  }
  switch (op) {
    case '=': return compare(a, b, textCompare, loc) === 0;
    case '<>': return compare(a, b, textCompare, loc) !== 0;
    case '<': return compare(a, b, textCompare, loc) < 0;
    case '>': return compare(a, b, textCompare, loc) > 0;
    case '<=': return compare(a, b, textCompare, loc) <= 0;
    case '>=': return compare(a, b, textCompare, loc) >= 0;
    case 'like': return likeRegex(toText(b, loc), textCompare).test(toText(a, loc));
    case '+':
      if (isText(a) && isText(b)) return a + b;
      if (a instanceof VbaDate || b instanceof VbaDate) return new VbaDate(toNumber(a, loc) + toNumber(b, loc));
      return finite(toNumber(a, loc) + toNumber(b, loc));
    case '-': {
      const r = finite(toNumber(a, loc) - toNumber(b, loc));
      return a instanceof VbaDate && !(b instanceof VbaDate) ? new VbaDate(r) : r;
    }
    case '*': return finite(toNumber(a, loc) * toNumber(b, loc));
    case '/': {
      const y = toNumber(b, loc);
      if (y === 0) throw new VbaError(11);
      return finite(toNumber(a, loc) / y);
    }
    case '\\': case 'mod': {
      const x = roundHalfEven(toNumber(a, loc));
      const y = roundHalfEven(toNumber(b, loc));
      if (y === 0) throw new VbaError(11);
      return op === 'mod' ? x % y : Math.trunc(x / y);
    }
    case '^': return finite(toNumber(a, loc) ** toNumber(b, loc));
    case 'and': case 'or': case 'xor': case 'eqv': case 'imp': {
      const bools = typeof a === 'boolean' && typeof b === 'boolean';
      const x = roundHalfEven(toNumber(a, loc)) | 0;
      const y = roundHalfEven(toNumber(b, loc)) | 0;
      const r = op === 'and' ? x & y : op === 'or' ? x | y : op === 'xor' ? x ^ y : op === 'eqv' ? ~(x ^ y) : (~x) | y;
      return bools ? r !== 0 : r;
    }
    default: throw new VbaError(5, `Неизвестная операция ${op}`);
  }
}
