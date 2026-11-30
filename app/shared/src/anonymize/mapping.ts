// SPDX-License-Identifier: AGPL-3.0-or-later
// Таблица соответствия: стабильные псевдонимы «Лицо 1», «Телефон 2» между вызовами и документами (ADR-021).

import { digitsOf } from './checks';
import { stem } from './dict';
import { LABELS } from './detectors';
import type { Category, MapRow } from './types';

const LAT2CYR: Record<string, string> = { A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', Y: 'У', X: 'Х' };
const PLACE_PREFIX_RE = /^(?:г\.|гор\.|город|пос\.|посёлок|поселок|п\.|с\.|село|д\.|дер\.|деревня|ст\.|станция|х\.|хутор|ст-ца|станица|р\.п\.|пгт|аул)[\s\u00a0]*/i;

/** Ключ, по которому одинаковые значения получают один псевдоним (регистр, пробелы, формат номера, падеж ФИО). */
export function normalizeKey(category: Category, original: string): string {
  const t = original.trim().replace(/\s+/g, ' ');
  switch (category) {
    case 'phone': {
      const d = digitsOf(t);
      return d.slice(-10).join('');
    }
    case 'passport':
    case 'snils':
    case 'inn':
    case 'card':
      return digitsOf(t).join('');
    case 'email':
      return t.toLowerCase();
    case 'plate':
      // Регистр, пробелы и латинские двойники кириллических букв не различаются: «Е438КН761» = «e 438 kh 761».
      return t.toUpperCase().replace(/[\s\u00a0]+/g, '').replace(/[ABEKMHOPCTYX]/g, (c) => LAT2CYR[c]);
    case 'place':
      return t.replace(PLACE_PREFIX_RE, '').split(/[\s\u00a0\-]+/).filter(Boolean).map(stem).join(' ');
    case 'unit':
      return t.toLowerCase().replace(/[\s\u00a0\-–№]+/g, ' ');
    case 'org':
    case 'equipment':
      return t.split(/[\s\u00a0\-]+/).filter(Boolean).map(stem).join(' ');
    case 'fio':
      return t
        .toLowerCase()
        .replace(/[ ]/g, ' ')
        .split(/[ ]+/)
        .map((w) => stem(w))
        .join(' ');
    default:
      return t.toLowerCase();
  }
}

interface Entry {
  label: string;
  original: string;
  alias: string;
  docs: Set<string>;
}

export class Mapping {
  private list: Entry[] = [];
  private byAlias = new Map<string, Entry>();
  private counters = new Map<string, number>();
  private pending = new Map<string, string>();
  private pendingCounters = new Map<string, number>();

  constructor(rows: MapRow[] = []) {
    for (const r of rows) this.load(r);
  }

  private static categoryOf(label: string): Category {
    for (const [c, l] of Object.entries(LABELS)) if (l === label) return c as Category;
    // Подразделения-сокращения нумеруются по своему названию («РСУ 1», «УГГ 2»).
    if (/^[А-ЯЁ]{2,8}$/.test(label)) return 'unit';
    return 'custom';
  }

  private static k(label: string, key: string) {
    return `${label}\u0000${key}`;
  }

  /** Восстановление из строк файла соответствия: нумерация продолжается с наибольшего номера. */
  private load(r: MapRow) {
    const key = Mapping.k(r.type, r.alias);
    let e = this.byAlias.get(key);
    if (!e) {
      e = { label: r.type, original: r.original, alias: r.alias, docs: new Set() };
      this.byAlias.set(key, e);
      this.list.push(e);
      this.index.set(Mapping.k(r.type, normalizeKey(Mapping.categoryOf(r.type), r.original)), e);
      const n = /\s(\d+)$/.exec(r.alias);
      if (n) this.counters.set(r.type, Math.max(this.counters.get(r.type) ?? 0, Number(n[1])));
    }
    if (r.document) e.docs.add(r.document);
  }

  /** Начало нового просмотра: предложенные, но не принятые псевдонимы забываются. */
  clearPending() {
    this.pending.clear();
    this.pendingCounters.clear();
  }

  // Индекс по нормализованному ключу, чтобы поиск не был линейным на 100 тыс. строк.
  private index = new Map<string, Entry>();

  private idx(category: Category, label: string, original: string) {
    return Mapping.k(label, normalizeKey(category, original));
  }

  /** Предлагаемый псевдоним (без записи в таблицу). */
  propose(category: Category, label: string, original: string): string {
    const ik = this.idx(category, label, original);
    const known = this.index.get(ik);
    if (known) return known.alias;
    const p = this.pending.get(ik);
    if (p) return p;
    const n = (this.counters.get(label) ?? 0) + (this.pendingCounters.get(label) ?? 0) + 1;
    this.pendingCounters.set(label, n - (this.counters.get(label) ?? 0));
    const alias = `${label} ${n}`;
    this.pending.set(ik, alias);
    return alias;
  }

  /** Принять замену: запись в таблицу, возвращает окончательный псевдоним. */
  commit(category: Category, label: string, original: string, document: string, fixed?: string): string {
    const ik = this.idx(category, label, original);
    let e = this.index.get(ik);
    if (!e) {
      let alias = fixed;
      if (!alias) {
        const n = (this.counters.get(label) ?? 0) + 1;
        this.counters.set(label, n);
        alias = `${label} ${n}`;
      }
      e = { label, original: original.trim(), alias, docs: new Set() };
      this.index.set(ik, e);
      this.list.push(e);
    }
    if (document) e.docs.add(document);
    return e.alias;
  }

  /** Строки для листа «Соответствия»: по одной на значение и документ. */
  rows(): MapRow[] {
    const out: MapRow[] = [];
    for (const e of this.list) {
      if (e.docs.size === 0) out.push({ type: e.label, original: e.original, alias: e.alias, document: '' });
      else for (const d of e.docs) out.push({ type: e.label, original: e.original, alias: e.alias, document: d });
    }
    return out;
  }

  get size(): number {
    return this.list.length;
  }
}
