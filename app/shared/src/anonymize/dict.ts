// SPDX-License-Identifier: AGPL-3.0-or-later
// Словари и правила пользователя из каталога security-data (CSV/TXT, UTF-8), ADR-021.
// Файлы читает редактор, сюда приходит текст. Строки с «#» в начале — комментарии, пустые пропускаются.

import type { CustomRule } from './types';

function lines(text: string): string[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l[0] !== '#');
}

/** Окончания, которые отбрасываем, чтобы «Ивана», «Иваном» и «Иван» считались одним словом. */
const ENDINGS = ['ем', 'ом', 'ой', 'ей', 'ою', 'ею', 'ым', 'им', 'ам', 'ям', 'ах', 'ях', 'а', 'у', 'е', 'ы', 'и', 'я', 'ю', 'ь', 'й', 'о'];

export function stem(word: string): string {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  for (const e of ENDINGS) if (w.length - e.length >= 3 && w.endsWith(e)) return w.slice(0, -e.length);
  return w;
}

/** Список имён или фамилий (по одному в строке, первый столбец CSV) → набор основ. */
export function parseNameList(text: string): Set<string> {
  const set = new Set<string>();
  for (const l of lines(text)) {
    const first = l.split(/[;\t,]/)[0].trim();
    if (first) set.add(stem(first));
  }
  return set;
}

export interface WordEntry {
  value: string;
  replacement?: string;
}

/** Список слов и фраз: «значение» или «значение;замена» (разделитель «;» или табуляция). */
export function parseWordList(text: string): WordEntry[] {
  const out: WordEntry[] = [];
  for (const l of lines(text)) {
    const parts = l.split(/[;\t]/).map((p) => p.trim());
    if (parts[0]) out.push({ value: parts[0], replacement: parts[1] || undefined });
  }
  return out;
}

/**
 * Правила: «тип;шаблон;категория[;замена]», где тип — text или regex.
 * Шаблоны regex работают с флагом u; \b не понимает кириллицу, границы слов пишите как (?<![\p{L}\d]).
 * Шаблон не должен содержать «;» (разделитель столбцов): пишите \x3b.
 */
export function parseRules(text: string): { rules: CustomRule[]; errors: string[] } {
  const rules: CustomRule[] = [];
  const errors: string[] = [];
  lines(text).forEach((l, i) => {
    const p = l.split(';').map((x) => x.trim());
    const kind = p[0]?.toLowerCase();
    if ((kind !== 'text' && kind !== 'regex') || !p[1]) {
      errors.push(`строка ${i + 1}: ожидалось «text;значение;категория» или «regex;шаблон;категория»`);
      return;
    }
    if (kind === 'regex') {
      try {
        new RegExp(p[1], 'u');
      } catch {
        errors.push(`строка ${i + 1}: неверное регулярное выражение`);
        return;
      }
    }
    rules.push({ kind, pattern: p[1], label: p[2] || 'Значение', replacement: p[3] || undefined });
  });
  return { rules, errors };
}

/** Список названий (населённые пункты, подразделения, техника): по одному в строке, первый столбец; «#» — комментарий. */
export function parsePhraseList(text: string): string[] {
  const out: string[] = [];
  for (const l of lines(text)) {
    const v = l.split(/[;\t]/)[0].trim();
    if (v) out.push(v);
  }
  return out;
}
