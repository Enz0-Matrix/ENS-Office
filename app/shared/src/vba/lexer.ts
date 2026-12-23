// SPDX-License-Identifier: AGPL-3.0-or-later
// Лексер VBA (ADR-039, этап 2.1): строки, числа, даты, идентификаторы (в том числе русские),
// продолжение строки « _», комментарии ' и Rem. Регистр ключевых слов не важен.

export type TokenKind = 'id' | 'num' | 'str' | 'date' | 'op' | 'eol' | 'eof';

export interface Token {
  kind: TokenKind;
  /** Для id: исходное написание; для op: сам знак; для str/date: значение без кавычек. */
  text: string;
  /** Число для kind === 'num'. */
  value?: number;
  /** Суффикс типа у имени или числа: $ % & ! # @. */
  suffix?: string;
  /** Имя в квадратных скобках: [A1] или [_hidden]. */
  bracket?: boolean;
  /** Перед знаком был пробел (нужно, чтобы отличать `f (x)` от `f(x)`). */
  space: boolean;
  line: number;
}

export class VbaSyntaxError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(`Строка ${line}: ${message}`);
    this.name = 'VbaSyntaxError';
    this.line = line;
  }
}

const ID_START = /[\p{L}_]/u;
const ID_PART = /[\p{L}\p{N}_]/u;

export function tokenize(source: string): Token[] {
  const s = source.replace(/\r\n?/g, '\n');
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  let space = false;
  const push = (kind: TokenKind, text: string, extra: Partial<Token> = {}) => {
    out.push({ kind, text, space, line, ...extra });
    space = false;
  };
  const eol = () => {
    if (out.length && out[out.length - 1].kind !== 'eol') push('eol', '\n');
  };
  const atLineStart = () => !out.length || out[out.length - 1].kind === 'eol';

  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\u00a0') {
      // « _» в конце строки: продолжение.
      if (s[i + 1] === '_' && /^[ \t]*\n/.test(s.slice(i + 2))) {
        i += 2;
        while (s[i] !== '\n') i++;
        i++;
        line++;
        space = true;
        continue;
      }
      space = true;
      i++;
      continue;
    }
    if (c === '\n') {
      eol();
      i++;
      line++;
      space = false;
      continue;
    }
    if (c === "'" || (atLineStart() && /^rem(\s|$)/i.test(s.slice(i, i + 4)))) {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (c === '"') {
      let v = '';
      i++;
      for (;;) {
        if (i >= s.length || s[i] === '\n') throw new VbaSyntaxError('строка не закрыта кавычкой', line);
        if (s[i] === '"') {
          if (s[i + 1] === '"') { v += '"'; i += 2; continue; }
          i++;
          break;
        }
        v += s[i++];
      }
      push('str', v);
      continue;
    }
    if (c === '#') {
      const m = /^#\s*(\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\s*#/i.exec(s.slice(i));
      if (m) { push('date', m[1]); i += m[0].length; continue; }
      push('op', '#');
      i++;
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(s[i + 1] ?? '') && !/[\p{L}\p{N}_)\]]/u.test(s[i - 1] ?? ' '))) {
      const m = /^(\d+(\.\d*)?|\.\d+)([eEdD][+-]?\d+)?/.exec(s.slice(i))!;
      i += m[0].length;
      let suffix: string | undefined;
      if (/[%&!#@^]/.test(s[i] ?? '')) suffix = s[i++];
      push('num', m[0], { value: Number(m[0].replace(/[dD]/, 'e')), suffix });
      continue;
    }
    if (c === '&' && /^&[hHoO]/.test(s.slice(i, i + 2))) {
      const hex = s[i + 1].toLowerCase() === 'h';
      const m = (hex ? /^&[hH][0-9a-fA-F]+/ : /^&[oO][0-7]+/).exec(s.slice(i));
      if (m) {
        i += m[0].length;
        let suffix: string | undefined;
        if (s[i] === '&' || s[i] === '%') suffix = s[i++];
        let value = parseInt(m[0].slice(2), hex ? 16 : 8);
        // Как в VBA: без суффикса &HFFFF это Integer (-1), &HFFFFFFFF это Long (-1).
        if (hex && suffix !== '&' && value >= 0x8000 && value <= 0xffff) value -= 0x10000;
        else if (value > 0x7fffffff && value <= 0xffffffff) value -= 0x100000000;
        push('num', m[0], { value, suffix });
        continue;
      }
    }
    if (ID_START.test(c)) {
      let j = i + 1;
      while (j < s.length && ID_PART.test(s[j])) j++;
      const text = s.slice(i, j);
      i = j;
      let suffix: string | undefined;
      // Суффикс типа: не путать с `a & b`, `x!field` и `#`.
      if (/[$%&!#@]/.test(s[i] ?? '') && !ID_PART.test(s[i + 1] ?? '') && !(s[i] === '&' && /[&"]/.test(s[i + 1] ?? ''))) suffix = s[i++];
      push('id', text, { suffix });
      continue;
    }
    if (c === '[') {
      const end = s.indexOf(']', i);
      if (end < 0) throw new VbaSyntaxError('нет закрывающей скобки «]»', line);
      push('id', s.slice(i + 1, end), { bracket: true });
      i = end + 1;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=' || two === ':=') { push('op', two); i += 2; continue; }
    if (two === '><') { push('op', '<>'); i += 2; continue; }
    if (two === '=<') { push('op', '<='); i += 2; continue; }
    if (two === '=>') { push('op', '>='); i += 2; continue; }
    if ('=<>+-*/\\^&.,;:()!{}'.includes(c)) { push('op', c); i++; continue; }
    throw new VbaSyntaxError(`неизвестный знак «${c}»`, line);
  }
  eol();
  push('eof', '');
  return out;
}
