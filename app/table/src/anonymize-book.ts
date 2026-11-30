// SPDX-License-Identifier: AGPL-3.0-or-later
// Обезличивание книги ENS-Table (ADR-021, этап 3): сбор того, что может содержать персональные данные,
// применение выбранных замен к КОПИИ книги и файл соответствия «….ensmap.xlsx».
//
// Что в движке правил (общий код, пишет сессия ENS-Text) и что здесь:
//   движок: найти в строках ФИО, телефоны, ИНН… и предложить псевдонимы («Лицо 1») — `AnonEngine.scan`;
//   здесь:  обойти книгу, отдать движку строки, записать выбранные замены обратно, не ломая формулы.
// Исходная книга и файл не меняются никогда: все правки идут в копию (`toBytes` → `fromBytes`).

import { fromBytes, isExternalSheet, newWorkbook, type Model } from './engine';

export type ItemKind = 'cell' | 'formula' | 'sheet' | 'comment' | 'commentAuthor' | 'shape' | 'chart' | 'meta';

/** Одна строка книги, которую смотрит движок правил. */
export interface AnonItem {
  /** Устойчивый адрес: `c:лист:строка:столбец`, `f:лист:строка:столбец:номер`, `s:лист`, `n:лист:ссылка`, `a:лист:ссылка`, `p:лист:номер`, `t:лист:номер:title|x|y`, `m:creator|modifiedBy`. */
  id: string;
  kind: ItemKind;
  text: string;
  /** Где это в книге, человеческим языком (для окна находок). */
  where: string;
  /** Подсказка типа (режим «по столбцам»): fio, phone, email, inn… Движок заменяет значение целиком. */
  hint?: string;
  /** Строка внутри формулы: движок ищет только в литералах, такие находки по умолчанию не выбираются. */
  inFormula?: boolean;
}

/** Находка движка правил (`Finding` из `app/shared/src/anonymize`): кусок строки `itemId` с предложенным псевдонимом. */
export interface AnonFinding {
  /** Ключ для выбора в окне находок: `${itemId}#${start}`. */
  key: string;
  itemId: string;
  /** fio | phone | email | passport | snils | inn | card | address | custom | word. */
  category: string;
  /** Название для окна и файла соответствия: «Лицо», «Телефон»… */
  label: string;
  start: number;
  end: number;
  original: string;
  alias: string;
  inFormula?: boolean;
}

/** Что нужно от движка правил (ADR-021): пакетный просмотр строк. Нумерация псевдонимов — внутри движка (`Anonymizer.scan`). */
export interface AnonEngine {
  scan(items: { id: string; kind: string; text: string; hint?: string; inFormula?: boolean }[]): AnonFinding[];
}

export interface ColumnRule { sheet: number; column: number; hint: string }
export type CollectMode = { by: 'values' } | { by: 'columns'; rules: ColumnRule[] };

export interface CollectOptions {
  mode: CollectMode;
  /** Имена листов, комментарии, подписи фигур и диаграмм, свойства файла. По умолчанию — да. */
  extras?: boolean;
  /** «По столбцам»: сколько верхних строк — заголовки, их не заменяем. По умолчанию 1. */
  headerRows?: number;
}

/** Адрес ячейки «B3» → [строка, столбец]. */
function parseRef(ref: string): [number, number] | null {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref.trim().toUpperCase());
  if (!m) return null;
  return [Number(m[2]), m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)];
}

/** Строковые литералы формулы: [начало, конец, текст] в исходной строке (кавычки не включены; `""` внутри — одна кавычка). */
export function formulaLiterals(formula: string): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  let i = 0;
  while (i < formula.length) {
    if (formula[i] !== '"') { i++; continue; }
    let j = i + 1, text = '';
    while (j < formula.length) {
      if (formula[j] === '"') {
        if (formula[j + 1] === '"') { text += '"'; j += 2; continue; }
        break;
      }
      text += formula[j++];
    }
    if (j >= formula.length) break; // незакрытая кавычка: не трогаем
    out.push({ start: i + 1, end: j, text });
    i = j + 1;
  }
  return out;
}

const realSheets = (m: Model) => m.getWorksheetsProperties().map((p, i) => ({ ...p, index: i })).filter((p) => !isExternalSheet(p.name));

/** Числа из 9–19 цифр (ИНН, СНИЛС, телефон, карта) — их движку нужно показывать как текст. */
const LONG_NUMBER = /^\d{9,19}$/;

/**
 * Всё, что может содержать персональные данные. Исходную книгу не меняет.
 * «По значениям»: текстовые константы всех листов (в том числе скрытых), длинные числа, строки внутри формул.
 * «По столбцам»: все значения указанных столбцов (числа тоже), формулы столбца не трогаем.
 */
export function collectItems(m: Model, opts: CollectOptions): AnonItem[] {
  const items: AnonItem[] = [];
  const sheets = realSheets(m);
  const byColumn = opts.mode.by === 'columns' ? opts.mode.rules : null;
  for (const sh of sheets) {
    const where = `лист «${sh.name}»${sh.state !== 'visible' ? ' (скрытый)' : ''}`;
    const dim = m.getSheetDimension(sh.index);
    const lastCol = Math.max(1, dim[3]);
    for (let col = 1; col <= lastCol; col++) {
      const rule = byColumn?.find((r) => r.sheet === sh.index && r.column === col);
      if (byColumn && !rule) continue;
      for (const row of m.getRowsWithData(sh.index, col)) {
        if (byColumn && row <= (opts.headerRows ?? 1)) continue;
        const content = m.getCellContent(sh.index, row, col);
        if (!content) continue;
        const ref = `${colName(col)}${row}`;
        if (content.startsWith('=')) {
          if (byColumn) continue; // формулы не заменяем значениями
          formulaLiterals(content).forEach((lit, k) => {
            if (lit.text.trim()) items.push({ id: `f:${sh.index}:${row}:${col}:${k}`, kind: 'formula', text: lit.text, where: `${where}, ${ref}, в формуле`, inFormula: true });
          });
          continue;
        }
        const type = m.getCellType(sh.index, row, col);
        const isText = type === 2;
        const isLongNumber = type === 1 && LONG_NUMBER.test(content.trim());
        if (byColumn ? (isText || type === 1) : (isText || isLongNumber)) {
          items.push({ id: `c:${sh.index}:${row}:${col}`, kind: 'cell', text: content, where: `${where}, ${ref}`, hint: rule?.hint });
        }
      }
    }
  }
  if (opts.extras === false) return items;
  for (const sh of sheets) {
    const where = `лист «${sh.name}»${sh.state !== 'visible' ? ' (скрытый)' : ''}`;
    items.push({ id: `s:${sh.index}`, kind: 'sheet', text: sh.name, where: 'имя листа' });
    for (const c of m.getComments(sh.index)) {
      items.push({ id: `n:${sh.index}:${c.ref}`, kind: 'comment', text: c.text, where: `${where}, примечание ${c.ref}` });
      if (c.author) items.push({ id: `a:${sh.index}:${c.ref}`, kind: 'commentAuthor', text: c.author, where: `${where}, автор примечания ${c.ref}`, hint: 'fio' });
    }
    m.getShapes(sh.index).forEach((s, i) => {
      if (s.text.trim()) items.push({ id: `p:${sh.index}:${i}`, kind: 'shape', text: s.text, where: `${where}, фигура ${i + 1}` });
    });
    m.getCharts(sh.index).forEach((c, i) => {
      for (const [key, text] of [['title', c.title], ['x', c.x_title], ['y', c.y_title]] as const) {
        if (text?.trim()) items.push({ id: `t:${sh.index}:${i}:${key}`, kind: 'chart', text, where: `${where}, диаграмма ${i + 1}` });
      }
    });
  }
  const creator = m.getCreator(), by = m.getLastModifiedBy();
  if (creator) items.push({ id: 'm:creator', kind: 'meta', text: creator, where: 'свойства файла: автор', hint: 'fio' });
  if (by && by !== creator) items.push({ id: 'm:modifiedBy', kind: 'meta', text: by, where: 'свойства файла: кем изменён', hint: 'fio' });
  return items;
}

function colName(c: number): string {
  let s = '';
  for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Строка `text` с выбранными находками, заменёнными на псевдонимы (находки одной строки не пересекаются). */
export function spliceFindings(text: string, findings: AnonFinding[]): string {
  let out = text;
  for (const f of [...findings].sort((a, b) => b.start - a.start)) out = out.slice(0, f.start) + f.alias + out.slice(f.end);
  return out;
}

/** Допустимое и свободное имя листа: без `[]:*?/\`, не длиннее 31, без повторов. */
function sheetNameFor(alias: string, taken: Set<string>): string {
  let base = alias.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Лист';
  let name = base, n = 2;
  while (taken.has(name.toLowerCase())) { const tail = ` ${n++}`; name = base.slice(0, 31 - tail.length) + tail; }
  taken.add(name.toLowerCase());
  return name;
}

export interface AnonResult {
  /** Копия книги: xlsx без исходных данных; исходная книга не затронута. */
  xlsx: Uint8Array;
  /** Строки файла соответствия: [тип, оригинал, псевдоним, документ]. */
  mapRows: [string, string, string, string][];
  stats: { replaced: number; items: number; sheetsRenamed: number };
  /** Что программа не обработала: говорим об этом честно (ADR-021). */
  warnings: string[];
}

/**
 * Применяет выбранные находки к КОПИИ книги и возвращает её в xlsx. Источник не меняется.
 * `selected` — ключи (`AnonFinding.key`) отмеченных находок; остальные остаются как есть.
 */
export function buildAnonymized(src: Model, items: AnonItem[], findings: AnonFinding[], selected: Set<string>, docName: string): AnonResult {
  const copy = fromBytes(src.toBytes());
  try {
    const byId = new Map<string, AnonFinding[]>();
    for (const f of findings) {
      if (!selected.has(f.key)) continue;
      (byId.get(f.itemId) ?? byId.set(f.itemId, []).get(f.itemId)!).push(f);
    }
    const itemOf = new Map(items.map((i) => [i.id, i]));
    const mapRows: AnonResult['mapRows'] = [];
    const warnings: string[] = [];
    let replaced = 0;
    for (const list of byId.values()) {
      replaced += list.length;
      for (const f of list) mapRows.push([f.label, f.original, f.alias, docName]);
    }
    const newText = (id: string): string | null => {
      const list = byId.get(id);
      return list && itemOf.get(id) ? spliceFindings(itemOf.get(id)!.text, list) : null;
    };

    copy.pauseEvaluation();
    // Ячейки и строки в формулах — по листам, формула собирается один раз на ячейку.
    const formulaEdits = new Map<string, { sheet: number; row: number; col: number; lits: Map<number, string> }>();
    for (const id of byId.keys()) {
      const [kind, a, b, c, d] = id.split(':');
      if (kind === 'c') {
        const text = newText(id)!;
        // Результат — всегда текст: «=…» и числовой вид не должны превратиться в формулу или число.
        copy.setUserInput(Number(a), Number(b), Number(c), /^[=+\-@]/.test(text) || /^\d+([.,]\d+)?$/.test(text) ? `'${text}` : text);
      } else if (kind === 'f') {
        const key = `${a}:${b}:${c}`;
        const e = formulaEdits.get(key) ?? { sheet: Number(a), row: Number(b), col: Number(c), lits: new Map() };
        e.lits.set(Number(d), newText(id)!);
        formulaEdits.set(key, e);
      }
    }
    for (const e of formulaEdits.values()) {
      const original = copy.getCellContent(e.sheet, e.row, e.col);
      const lits = formulaLiterals(original);
      let out = original;
      for (const k of [...e.lits.keys()].sort((x, y) => y - x)) {
        const lit = lits[k];
        if (lit) out = out.slice(0, lit.start) + e.lits.get(k)!.replace(/"/g, '""') + out.slice(lit.end);
      }
      copy.setUserInput(e.sheet, e.row, e.col, out);
    }
    // Примечания, фигуры, диаграммы.
    const sheets = realSheets(copy);
    for (const sh of sheets) {
      for (const c of copy.getComments(sh.index)) {
        const text = newText(`n:${sh.index}:${c.ref}`) ?? c.text, author = newText(`a:${sh.index}:${c.ref}`) ?? c.author;
        const rc = parseRef(c.ref);
        if (rc && (text !== c.text || author !== c.author)) copy.setComment(sh.index, rc[0], rc[1], text, author);
      }
      const shapes = copy.getShapes(sh.index);
      if (shapes.some((_, i) => newText(`p:${sh.index}:${i}`) !== null)) {
        copy.setShapes(sh.index, shapes.map((s, i) => ({ ...s, text: newText(`p:${sh.index}:${i}`) ?? s.text })));
      }
      const charts = copy.getCharts(sh.index);
      if (charts.some((_, i) => ['title', 'x', 'y'].some((k) => newText(`t:${sh.index}:${i}:${k}`) !== null))) {
        copy.setCharts(sh.index, charts.map((c, i) => ({
          ...c, title: newText(`t:${sh.index}:${i}:title`) ?? c.title, x_title: newText(`t:${sh.index}:${i}:x`) ?? c.x_title, y_title: newText(`t:${sh.index}:${i}:y`) ?? c.y_title,
        })));
      }
    }
    // Имена листов: после ячеек, чтобы адреса `лист:строка` не сдвигались; формулы на них движок переписывает сам.
    let sheetsRenamed = 0;
    const taken = new Set(sheets.map((s) => s.name.toLowerCase()));
    const renames: [string, string][] = [];
    for (const sh of sheets) {
      const alias = newText(`s:${sh.index}`);
      if (alias === null || alias === sh.name) continue;
      taken.delete(sh.name.toLowerCase());
      const name = sheetNameFor(alias, taken);
      copy.renameSheet(sh.index, name);
      renames.push([sh.name, name]);
      sheetsRenamed++;
    }
    if (renames.length) {
      // Диапазон диаграммы хранится как «Лист!A1:C5»: после переименования он должен указывать на новое имя.
      for (const sh of realSheets(copy)) {
        const charts = copy.getCharts(sh.index);
        let changed = false;
        const next = charts.map((c) => {
          const bang = c.range.lastIndexOf('!');
          if (bang < 0) return c;
          const old = c.range.slice(0, bang).replace(/^'|'$/g, '');
          const hit = renames.find(([o]) => o === old);
          if (!hit) return c;
          changed = true;
          return { ...c, range: `${/[^\wа-яё]/i.test(hit[1]) ? `'${hit[1].replace(/'/g, "''")}'` : hit[1]}${c.range.slice(bang)}` };
        });
        if (changed) copy.setCharts(sh.index, next);
      }
    }
    // Свойства файла и журнал изменений (в нём имена пользователей): автор не остаётся, даже если движок ничего не нашёл.
    const meta = (id: string, fallback: string) => newText(id) ?? fallback;
    const creator = meta('m:creator', 'Автор');
    copy.setCreator(creator);
    copy.setLastModifiedBy(meta('m:modifiedBy', creator));
    copy.setChangeLog('[]');
    copy.resumeEvaluation();
    copy.evaluate();

    warnings.push('Автопоиск не гарантирует полноты: проверьте файл глазами, прежде чем отдавать его. Результат не назван «безопасным для публикации».');
    if (copy.getDefinedNameList().length) warnings.push('Имена диапазонов не изменялись.');
    for (const sh of realSheets(copy)) {
      try { if ((copy.getImages?.(sh.index) ?? []).length) { warnings.push('Рисунки не обрабатывались (метаданные EXIF и текст на картинках остаются).'); break; } } catch { /* нет метода */ }
    }
    return { xlsx: copy.toXlsx(), mapRows, stats: { replaced, items: items.length, sheetsRenamed }, warnings };
  } finally {
    copy.free();
  }
}

/** Имя файла результата: «Отчёт.xlsx» → «Отчёт (обезличено).xlsx». */
export const anonymizedFileName = (name: string): string => `${name.replace(/\.[^.\\/]+$/, '')} (обезличено).xlsx`;

/** Имя файла соответствия: «Отчёт.xlsx» → «Отчёт (обезличено).ensmap.xlsx». */
export const mapFileName = (name: string): string => anonymizedFileName(name).replace(/\.xlsx$/i, '.ensmap.xlsx');

/**
 * Файл соответствия — обычная книга (открывается в ENS-Table и Excel): лист «Соответствия» (тип, оригинал,
 * псевдоним, документ) и «Сведения» (Поле | Значение: формат, версия, дата, программа, `encryption` пустое в версии 1; ADR-021).
 */
export function mapBookXlsx(rows: AnonResult['mapRows'], when = new Date()): Uint8Array {
  const m = newWorkbook('ru', 'Соответствия');
  try {
    m.renameSheet(0, 'Соответствия');
    m.pauseEvaluation();
    ['Тип', 'Оригинал', 'Псевдоним', 'Документ'].forEach((h, c) => m.setUserInput(0, 1, c + 1, h));
    // Дубли (одно значение в разных местах) пишем один раз.
    const seen = new Set<string>();
    let r = 2;
    for (const row of rows) {
      const key = row.join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
      // Оригинал и псевдоним — только текстом: «+7…», «8-900…» и цифры не должны стать формулой или числом.
      row.forEach((v, c) => m.setUserInput(0, r, c + 1, `'${v}`));
      r++;
    }
    m.newSheet();
    m.renameSheet(1, 'Сведения');
    // Как у движка правил (ENS-Text): вертикальные пары «Поле | Значение», чтобы файл читался любым редактором.
    [['Поле', 'Значение'], ['Формат', 'ENS-Anonymize'], ['Версия формата', '1'], ['Дата', when.toISOString().slice(0, 10)], ['Программа', 'ENS-Table'], ['encryption', '']].forEach(([k, v], i) => {
      m.setUserInput(1, i + 1, 1, k);
      if (v) m.setUserInput(1, i + 1, 2, `'${v}`);
    });
    m.setCreator('ENS-Office');
    m.setLastModifiedBy('ENS-Office');
    m.resumeEvaluation();
    m.evaluate();
    return m.toXlsx();
  } finally {
    m.free();
  }
}
