// SPDX-License-Identifier: AGPL-3.0-or-later
// «Вернуть исходные данные» (ADR-032): обратное обезличивание. Чистые функции без обращения к документу:
//   readEnsmap(bytes)                 → строки файла соответствия «….ensmap.xlsx» (оригинал ↔ псевдоним);
//   planRestore(items, rows, options) → какие псевдонимы найдены в тексте и чем их заменить;
//   restoreText(text, findings)       → строка с применёнными заменами.
// Редактор сам обходит документ и записывает результат в НОВЫЙ файл; обезличенный документ не меняется.
// Движок не меняет окончания: «Лицу 1» (изменённая форма) показывается отдельным списком и по умолчанию не заменяется.

import { formulaLiterals } from './literals';
import { readZip, zipText } from './zip';
import type { Item, MapRow } from './types';

export interface EnsmapFile {
  rows: MapRow[];
  info: { format: string; version: string; date: string; program: string; encrypted: boolean };
}

const attr = (el: Element, name: string) => el.getAttribute(name) ?? '';

function sharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return [...doc.getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent ?? '').join(''));
}

function colIndex(ref: string): number {
  const m = /^([A-Z]+)/.exec(ref.toUpperCase());
  return m ? m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : 0;
}

/** Лист xlsx → таблица строк (пустые ячейки — пустые строки). Читает общие строки, inlineStr, str и числа. */
function readSheet(xml: string, strings: string[]): string[][] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const rows: string[][] = [];
  for (const row of [...doc.getElementsByTagName('row')]) {
    const r = Number(attr(row, 'r')) - 1 || rows.length;
    const cells: string[] = [];
    for (const c of [...row.getElementsByTagName('c')]) {
      const t = attr(c, 't');
      let v = '';
      if (t === 'inlineStr') v = [...c.getElementsByTagName('t')].map((x) => x.textContent ?? '').join('');
      else {
        const vv = c.getElementsByTagName('v')[0]?.textContent ?? '';
        v = t === 's' ? strings[Number(vv)] ?? '' : vv;
      }
      cells[colIndex(attr(c, 'r'))] = v;
    }
    rows[r] = Array.from(cells, (x) => x ?? '');
  }
  return Array.from(rows, (r) => r ?? []);
}

/** Прочитать файл соответствия. Бросает понятную ошибку, если файл не тот, повреждён или защищён паролем. */
export async function readEnsmap(bytes: Uint8Array): Promise<EnsmapFile> {
  const files = await readZip(bytes);
  const wb = zipText(files, 'xl/workbook.xml');
  if (!wb) throw new Error('Это не книга xlsx.');
  const wbDoc = new DOMParser().parseFromString(wb, 'application/xml');
  const relsXml = zipText(files, 'xl/_rels/workbook.xml.rels') ?? '';
  const rels = new Map([...new DOMParser().parseFromString(relsXml, 'application/xml').getElementsByTagName('Relationship')].map((r) => [attr(r, 'Id'), attr(r, 'Target')]));
  const sheetsByName = new Map<string, string>();
  for (const s of [...wbDoc.getElementsByTagName('sheet')]) {
    const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || attr(s, 'r:id');
    const target = rels.get(rid);
    if (target) sheetsByName.set(attr(s, 'name'), target.replace(/^\/?(xl\/)?/, 'xl/'));
  }
  const strings = sharedStrings(zipText(files, 'xl/sharedStrings.xml'));
  const mapPath = sheetsByName.get('Соответствия');
  const mapXml = mapPath ? zipText(files, mapPath) : null;
  if (!mapXml) throw new Error('В файле нет листа «Соответствия»: это не файл соответствия ENS-Office.');
  const table = readSheet(mapXml, strings);
  const head = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const at = (name: string, d: number) => { const i = head.indexOf(name); return i >= 0 ? i : d; };
  const [iT, iO, iA, iD] = [at('тип', 0), at('оригинал', 1), at('псевдоним', 2), at('документ', 3)];
  const rows: MapRow[] = [];
  for (const r of table.slice(1)) {
    const alias = (r[iA] ?? '').trim();
    if (!alias) continue;
    rows.push({ type: (r[iT] ?? '').trim(), original: r[iO] ?? '', alias, document: r[iD] ?? '' });
  }
  const infoPath = sheetsByName.get('Сведения');
  const infoRows = infoPath && zipText(files, infoPath) ? readSheet(zipText(files, infoPath)!, strings) : [];
  const info = new Map(infoRows.map((r) => [(r[0] ?? '').trim().toLowerCase(), (r[1] ?? '').trim()]));
  const encrypted = !!(info.get('encryption') ?? '');
  if (encrypted) throw new Error('Файл соответствия защищён паролем: открывать такие файлы программа пока не умеет.');
  return { rows, info: { format: info.get('формат') ?? '', version: info.get('версия формата') ?? '', date: info.get('дата') ?? '', program: info.get('программа') ?? '', encrypted } };
}

export interface RestoreFinding {
  /** Ключ для выбора в окне: `${itemId}#${start}`. */
  key: string;
  itemId: string;
  label: string;
  start: number;
  end: number;
  /** Найденный в тексте псевдоним, как он написан («Лицо 1»). */
  found: string;
  /** Чем заменяем (оригинал из файла соответствия). */
  original: string;
  /** Регистр псевдонима изменён («лицо 1»): заменяем, но показываем. */
  caseChanged?: boolean;
  /** Изменённая форма («Лицу 1», «Лица 1»): оригинал берём в именительном, падеж придётся поправить руками; по умолчанию не заменяется. */
  declined?: boolean;
  /** Псевдоним из файла соответствия, где документ другой, чем открытый: вероятно, не тот файл соответствия. */
  foreign?: boolean;
  inFormula?: boolean;
}

export interface RestorePlan {
  findings: RestoreFinding[];
  /** Псевдонимы вида «Метка N», которых нет в файле соответствия (новый текст с тем же шаблоном или другой файл соответствия). */
  unknown: { itemId: string; text: string }[];
  /** Псевдонимы, у которых в файле соответствия несколько разных оригиналов (не заменяются). */
  ambiguous: string[];
  /** Сколько строк файла соответствия не встретилось в документе. */
  unusedAliases: number;
}

export interface RestoreOptions {
  /** Имя открытого документа («Отчёт (обезличено).xlsx»): для пометки «не тот файл соответствия». */
  document?: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (s: string) => s.replace(/[ \s]+/g, ' ').trim();
/** Основа метки для изменённых форм: у одного слова без последней гласной/буквы («Лицо» → «Лиц»), у слов с окончанием короче 4 букв — целиком. */
const stemOf = (label: string): string | null => {
  if (/\s/.test(label) || label.length < 4) return null;
  return label.slice(0, label.length - 1);
};

/** Найти в `items` псевдонимы из `rows` и предложить замены. Документ не меняется. */
export function planRestore(items: Pick<Item, 'id' | 'text' | 'inFormula'>[], rows: MapRow[], opts: RestoreOptions = {}): RestorePlan {
  const byAlias = new Map<string, { label: string; originals: Set<string>; first: string; docs: Set<string> }>();
  for (const r of rows) {
    const key = norm(r.alias);
    let e = byAlias.get(key);
    if (!e) { e = { label: norm(r.type) || key.replace(/\s+\d+$/, ''), originals: new Set(), first: r.original, docs: new Set() }; byAlias.set(key, e); }
    e.originals.add(r.original);
    if (r.document) e.docs.add(r.document);
  }
  const labels = [...new Set([...byAlias.values()].map((e) => e.label))].filter(Boolean).sort((a, b) => b.length - a.length);
  const ambiguous = [...byAlias.entries()].filter(([, e]) => e.originals.size > 1).map(([a]) => a);
  const plan: RestorePlan = { findings: [], unknown: [], ambiguous, unusedAliases: 0 };
  if (!labels.length) return plan;
  const lab = labels.map((l) => esc(l).replace(/ /g, '[ \\u00a0]+')).join('|');
  const exact = new RegExp(`(?<![\\p{L}\\p{N}_])(${lab})[ \\u00a0]+(\\d+)(?![\\p{L}\\p{N}])`, 'giu');
  const stems = [...new Set(labels.map(stemOf).filter((s): s is string => !!s))];
  const decl = stems.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(${stems.map(esc).join('|')})(\\p{L}{1,3})[ \\u00a0]+(\\d+)(?![\\p{L}\\p{N}])`, 'giu') : null;
  const used = new Set<string>();
  const docName = opts.document ? norm(opts.document).replace(/ \(обезличено\)/i, '').toLowerCase() : '';
  for (const it of items) {
    if (!it.text) continue;
    const spans: [number, number][] = it.inFormula ? formulaLiterals(it.text) : [[0, it.text.length]];
    for (const [from, to] of spans) {
      const part = it.text.slice(from, to);
      exact.lastIndex = 0;
      for (let m = exact.exec(part); m; m = exact.exec(part)) {
        const key = norm(`${m[1]} ${m[2]}`);
        // Метка в файле соответствия могла быть написана с другим регистром: ищем без учёта регистра.
        const entry = byAlias.get(key) ?? [...byAlias.entries()].find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];
        const start = from + m.index, end = start + m[0].length;
        if (!entry) { plan.unknown.push({ itemId: it.id, text: m[0] }); continue; }
        if (entry.originals.size > 1) continue;
        used.add([...byAlias.entries()].find(([, e]) => e === entry)![0]);
        const canonical = [...byAlias.entries()].find(([, e]) => e === entry)![0];
        plan.findings.push({
          key: `${it.id}#${start}`, itemId: it.id, label: entry.label, start, end, found: m[0], original: entry.first,
          caseChanged: norm(m[0]) !== canonical || undefined,
          foreign: docName && entry.docs.size > 0 && ![...entry.docs].some((d) => norm(d).toLowerCase().includes(docName)) ? true : undefined,
          inFormula: it.inFormula || undefined,
        });
      }
      if (decl) {
        decl.lastIndex = 0;
        for (let m = decl.exec(part); m; m = decl.exec(part)) {
          const start = from + m.index, end = start + m[0].length;
          const label = labels.find((l) => stemOf(l)?.toLowerCase() === m![1].toLowerCase());
          if (!label) continue;
          const key = `${label} ${m[3]}`;
          if (norm(m[0]).toLowerCase() === key.toLowerCase()) continue; // это точная форма, её нашёл первый проход
          const entry = byAlias.get(key);
          if (!entry || entry.originals.size > 1) continue;
          plan.findings.push({ key: `${it.id}#${start}`, itemId: it.id, label: entry.label, start, end, found: m[0], original: entry.first, declined: true, inFormula: it.inFormula || undefined });
        }
      }
    }
  }
  plan.unusedAliases = byAlias.size - used.size - ambiguous.length;
  plan.findings.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : a.start - b.start));
  return plan;
}

/** Строка с применёнными заменами (находки одной строки не пересекаются; идём с конца). */
export function restoreText(text: string, findings: { start: number; end: number; original: string }[]): string {
  let out = text;
  for (const f of [...findings].sort((a, b) => b.start - a.start)) out = out.slice(0, f.start) + f.original + out.slice(f.end);
  return out;
}
