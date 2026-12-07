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

// --- «:» как деление (школьная запись; Р7 и русская клавиатура) ---------------------------------------------------
// В Excel «:» — оператор диапазона (A1:C3, 2:10). Но в формуле =10:2 или =(A1+B1):C1 диапазона быть не может, и по слову
// пользователя это деление. Заменяем на «/» при вводе (виден сразу, отменяется Ctrl+Z). Файлы xlsx при открытии не трогаются.

/** Функции, которые могут вернуть ссылку: «ИНДЕКС(...):ИНДЕКС(...)» остаётся диапазоном. */
const REF_FUNCTIONS = new Set([
  'ИНДЕКС', 'INDEX', 'СМЕЩ', 'OFFSET', 'ДВССЫЛ', 'INDIRECT', 'ВЫБОР', 'CHOOSE', 'ЕСЛИ', 'IF', 'ЕСЛИОШИБКА', 'IFERROR', 'ЕСЛИНД', 'IFNA',
  'ПРОСМОТР', 'LOOKUP', 'ПРОСМОТРX', 'XLOOKUP', 'ПЕРЕКЛЮЧ', 'SWITCH', 'ЕСЛИМН', 'IFS', 'LET',
]);

/** Что стоит у «:»: ссылка на ячейку, функция, дающая ссылку (ИНДЕКС, СМЕЩ), целое число, число с дробью или процент, прочее (текст, действие, функция со значением). */
type Operand = 'none' | 'ref' | 'fnref' | 'int' | 'num' | 'other';

const isIdent = (c: string | undefined) => !!c && /[A-Za-zА-Яа-яЁё0-9_.$!']/.test(c);

/** Позиции парных скобок вне строк в двойных кавычках и вне квадратных скобок: open[i] для «)» и close[i] для «(». */
function parenPairs(f: string): { open: Map<number, number>; close: Map<number, number> } {
  const open = new Map<number, number>(), close = new Map<number, number>();
  const stack: number[] = [];
  let inStr = false, br = 0;
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (c === '"') { if (inStr && f[i + 1] === '"') i++; else inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '[') br++; else if (c === ']') br = Math.max(0, br - 1);
    if (br) continue;
    if (c === '(') stack.push(i);
    else if (c === ')' && stack.length) { const o = stack.pop()!; open.set(i, o); close.set(o, i); }
  }
  return { open, close };
}

/** Скобка с содержимым: значение (есть действие, число или текст) или ссылка («(A1)», «(A1:B2)», «(A1;B1)»). */
function groupOperand(inner: string): Operand {
  const t = inner.trim();
  if (!t) return 'ref';
  if (/^[+-]?\d+([.,]\d+)?%?$/.test(t)) return 'num';
  if (t.startsWith('"')) return 'other';
  let inStr = false, depth = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '"') { if (inStr && t[i + 1] === '"') i++; else inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && '+-*/^&<>='.includes(c)) return 'other';
  }
  return 'ref';
}

function functionName(f: string, openParen: number): string {
  return /([A-Za-zА-Яа-яЁё_.][A-Za-zА-Яа-яЁё0-9_.]*)$/.exec(f.slice(0, openParen))?.[1] ?? '';
}

function fnOperand(name: string): Operand { return REF_FUNCTIONS.has(name.toUpperCase()) ? 'fnref' : 'other'; }

function leftOperand(f: string, colon: number, pairs: ReturnType<typeof parenPairs>): Operand {
  let j = colon - 1;
  while (j >= 0 && f[j] === ' ') j--;
  if (j < 0) return 'none';
  const c = f[j];
  if (c === ')') {
    const o = pairs.open.get(j);
    if (o === undefined) return 'none';
    const name = functionName(f, o);
    return name ? fnOperand(name) : groupOperand(f.slice(o + 1, j));
  }
  if (c === '%') return 'num';
  if (c === '"') return 'other';
  if (c === ']') return 'ref';
  if (/[0-9]/.test(c) || ((c === ',' || c === '.') && /[0-9]/.test(f[j - 1] ?? ''))) {
    let k = j;
    while (k >= 0 && /[0-9.,]/.test(f[k])) k--;
    if (isIdent(f[k]) && !/[0-9.,]/.test(f[k])) return 'ref'; // A1, $A$1, Лист1!B2, Таблица2
    const run = f.slice(k + 1, j + 1);
    return /^\d+$/.test(run) ? 'int' : 'num';
  }
  return isIdent(c) ? 'ref' : 'none';
}

function rightOperand(f: string, colon: number, pairs: ReturnType<typeof parenPairs>): Operand {
  let j = colon + 1;
  while (j < f.length && f[j] === ' ') j++;
  if (j >= f.length) return 'none';
  const c = f[j];
  if (c === '(') {
    const cl = pairs.close.get(j);
    return cl === undefined ? 'none' : groupOperand(f.slice(j + 1, cl));
  }
  if (c === '"') return 'other';
  if (c === '[') return 'ref';
  if ((c === '-' || c === '+') && /[0-9.,]/.test(f[j + 1] ?? '')) return 'num';
  if (/[0-9]/.test(c) || ((c === ',' || c === '.') && /[0-9]/.test(f[j + 1] ?? ''))) {
    let k = j;
    while (k < f.length && /[0-9.,]/.test(f[k])) k++;
    if (isIdent(f[k]) && f[k] !== '.' && f[k] !== ',') return 'ref'; // 1С, 2Лист — не число
    if (f[k] === '%') return 'num';
    return /^\d+$/.test(f.slice(j, k)) ? 'int' : 'num';
  }
  if (isIdent(c) || c === '_') {
    let k = j;
    while (k < f.length && isIdent(f[k])) k++;
    let m = k;
    while (m < f.length && f[m] === ' ') m++;
    return f[m] === '(' ? fnOperand(f.slice(j, k)) : 'ref';
  }
  return 'none';
}

/**
 * «:» между числами → «/». Делением «:» считается только между числами: «10:2» (два целых, кроме аргумента функции: там это строки, СУММ(2:10)),
 * «1,5:2», «50%:2». Между ссылками, результатами функций (ИНДЕКС(...):ИНДЕКС(...), СМЕЩ(...):СМЕЩ(...)), скобками и текстом «:» это оператор
 * диапазона, как в Excel, и такие формулы не меняются (в 1.6.4 замена шла и там: ошибка, она ломала формулы с ИНДЕКС:ИНДЕКС). Две обычные ссылки
 * («A1:B1») вне функции превращаются в деление только по параметру `cellsDivide` («Файл, Параметры»), по умолчанию выключенному.
 */
export function fixColonDivision(formula: string, cellsDivide = false): { fixed: string; count: number } {
  if (!formula.startsWith('=') || !formula.includes(':')) return { fixed: formula, count: 0 };
  const pairs = parenPairs(formula);
  const fnParens: number[] = []; // позиции «(» функций, внутри которых мы сейчас
  let out = '', count = 0, inStr = false, br = 0;
  for (let i = 0; i < formula.length; i++) {
    const c = formula[i];
    if (c === '"') { if (inStr && formula[i + 1] === '"') { out += '""'; i++; continue; } inStr = !inStr; out += c; continue; }
    if (inStr) { out += c; continue; }
    if (c === '[') br++; else if (c === ']') br = Math.max(0, br - 1);
    if (!br && c === '(') { if (functionName(formula, i)) fnParens.push(i); else fnParens.push(-1); }
    if (!br && c === ')') fnParens.pop();
    if (c === ':' && !br) {
      const inFn = fnParens.some((p) => p >= 0);
      const l = leftOperand(formula, i, pairs), r = rightOperand(formula, i, pairs);
      let divide = false;
      if (l !== 'none' && r !== 'none') {
        // «:» это оператор диапазона, когда рядом ссылка или функция, дающая ссылку (ИНДЕКС(...):ИНДЕКС(...)): такие формулы не трогаем.
        // Делением «:» считается только между числами (10:2, 1,5:2, 50%:2); параметр «между ячейками» добавляет пару обычных ссылок.
        const number = (o: Operand) => o === 'int' || o === 'num';
        if (number(l) && number(r)) divide = l === 'int' && r === 'int' ? !inFn : true;
        else if (l === 'ref' && r === 'ref') divide = cellsDivide && !inFn;
      }
      if (divide) { out += '/'; count++; continue; }
    }
    out += c;
  }
  return { fixed: out, count };
}

const COLON_KEY = 'ens-table.colonDividesCells';
/** Параметр «Двоеточие между ячейками вне функций — деление» (=A1:B1 → =A1/B1). По умолчанию выключен: это диапазон, как в Excel. */
export function colonDividesCells(): boolean {
  try { return localStorage.getItem(COLON_KEY) === '1'; } catch { return false; }
}
export function setColonDividesCells(on: boolean): void {
  try { localStorage.setItem(COLON_KEY, on ? '1' : '0'); } catch { /* хранилище недоступно: останется по умолчанию */ }
}
