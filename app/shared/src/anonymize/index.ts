// SPDX-License-Identifier: AGPL-3.0-or-later
// Движок обезличивания (ADR-021): пакетный API для редакторов.
//   const a = new Anonymizer();                 // общая таблица соответствия живёт в a.mapping
//   const found = a.scan(items, rules);         // список для окна выбора
//   const out = a.apply(items, selected, doc);  // Map<id, новый текст>; таблица соответствия пополняется
// Синхронно, без зависимостей, без веб-возможностей новее Chromium 128.

import { compile, detect, resolve, LABELS } from './detectors';
import type { Raw } from './detectors';
import { Mapping } from './mapping';
import { writeEnsmap } from './xlsx';
import type { EnsmapInfo } from './xlsx';
import type { Category, Finding, Item, Rules } from './types';

export * from './types';
export { Mapping, normalizeKey } from './mapping';
export { parseNameList, parsePhraseList, parseRules, parseWordList } from './dict';
export { validCard, validInn, validSnils } from './checks';
export { writeEnsmap, zipStore, crc32 } from './xlsx';
export type { EnsmapInfo } from './xlsx';
export { AUTO_CATEGORIES, BUILTIN_EQUIPMENT, LABELS } from './detectors';

/** Предупреждение для окна: обязательно показывать рядом со списком (ADR-021). */
export const COMPLETENESS_WARNING =
  'Автоматический поиск не гарантирует полноты: часть данных может остаться, особенно ФИО в свободном тексте. Проверьте результат сами; программа не называет его безопасным для публикации.';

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

export class Anonymizer {
  readonly mapping: Mapping;

  constructor(mapping: Mapping = new Mapping()) {
    this.mapping = mapping;
  }

  /** Ищет в пакете элементов. Предлагаемые псевдонимы согласованы с таблицей соответствия. */
  scan(items: Item[], rules: Rules = {}): Finding[] {
    this.mapping.clearPending();
    return this.scanPart(items, compile(rules));
  }

  /**
   * То же, что scan, но пакетами: между ними отдаёт управление, чтобы окно не зависало на больших книгах.
   * Нумерация предложенных псевдонимов сквозная. Колбэк progress получает долю готового (0…1).
   */
  async scanAsync(items: Item[], rules: Rules = {}, opts: { chunk?: number; progress?: (done: number) => void; yieldNow?: () => Promise<void> } = {}): Promise<Finding[]> {
    this.mapping.clearPending();
    const c = compile(rules);
    const chunk = Math.max(1, opts.chunk ?? 2000);
    const yieldNow = opts.yieldNow ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
    const out: Finding[] = [];
    for (let i = 0; i < items.length; i += chunk) {
      for (const f of this.scanPart(items.slice(i, i + chunk), c)) out.push(f);
      opts.progress?.(Math.min(1, (i + chunk) / items.length));
      if (i + chunk < items.length) await yieldNow();
    }
    return out;
  }

  private scanPart(items: Item[], c: ReturnType<typeof compile>): Finding[] {
    const out: Finding[] = [];
    for (const it of items) {
      const formula = it.kind === 'formula' || it.inFormula === true;
      let raws: Raw[];
      let source: Finding['source'] = 'auto';
      if (it.hint && !formula) {
        const t = it.text;
        const s = t.length - t.trimStart().length;
        const e = t.trimEnd().length;
        if (e <= s) continue;
        raws = [{ start: s, end: e, category: it.hint, label: LABELS[it.hint], prio: 0, source: 'auto' }];
        source = 'hint';
      } else if (formula) {
        raws = [];
        for (const [a, b] of formulaLiterals(it.text)) {
          if (b <= a) continue;
          for (const r of detect(it.text.slice(a, b), c)) raws.push({ ...r, start: r.start + a, end: r.end + a });
        }
        raws = resolve(raws);
      } else {
        if (!it.text) continue;
        raws = resolve(detect(it.text, c));
      }
      for (const r of raws) {
        const original = it.text.slice(r.start, r.end);
        out.push({
          key: `${it.id}#${r.start}`,
          itemId: it.id,
          category: r.category,
          label: r.label,
          start: r.start,
          end: r.end,
          original,
          alias: r.fixed ?? this.mapping.propose(r.category, r.label, original),
          source: source === 'hint' ? 'hint' : r.source,
          ...(formula ? { inFormula: true } : {}),
          ...(r.fixed ? { fixed: r.fixed } : {}),
        });
      }
    }
    return out;
  }

  /** Находки, выбранные в окне по умолчанию: всё, кроме строковых литералов в формулах. */
  static defaultSelection(findings: Finding[]): Finding[] {
    return findings.filter((f) => !f.inFormula);
  }

  /**
   * Применяет выбранные находки: возвращает новые тексты только для затронутых элементов.
   * Псевдонимы заносятся в общую таблицу соответствия (document — имя файла для столбца «Документ»).
   */
  apply(items: Item[], selected: Finding[], document = ''): Map<string, string> {
    const byItem = new Map<string, Finding[]>();
    for (const f of selected) {
      const l = byItem.get(f.itemId);
      if (l) l.push(f);
      else byItem.set(f.itemId, [f]);
    }
    const out = new Map<string, string>();
    for (const it of items) {
      const list = byItem.get(it.id);
      if (!list) continue;
      list.sort((a, b) => a.start - b.start);
      let res = '';
      let pos = 0;
      for (const f of list) {
        if (f.start < pos || f.end > it.text.length) continue;
        const alias = this.mapping.commit(f.category, f.label, it.text.slice(f.start, f.end), document, f.fixed);
        res += it.text.slice(pos, f.start) + alias;
        pos = f.end;
      }
      res += it.text.slice(pos);
      out.set(it.id, res);
    }
    return out;
  }

  /**
   * Принять одну находку: занести в таблицу соответствия и вернуть окончательный псевдоним.
   * Для редакторов, которые подставляют текст сами (с разметкой): вызывать в порядке scan.
   */
  commit(f: Finding, document = ''): string {
    return this.mapping.commit(f.category, f.label, f.original, document, f.fixed);
  }

  /** Содержимое файла «….ensmap.xlsx». */
  toEnsmap(info?: EnsmapInfo): Uint8Array {
    return writeEnsmap(this.mapping.rows(), info);
  }
}

export type { Category };
