// SPDX-License-Identifier: AGPL-3.0-or-later
// Сочетания клавиш макросов (ADR-039, этап 2.4): как в Excel, Ctrl+буква и Ctrl+Shift+буква. Берутся из
// проекта VBA (`VB_Invoke_Func`) и из назначения пользователя в окне «Макросы». Сочетания самой программы
// (копировать, сохранить и т. п.) макрос перехватить не может: чужой файл не должен подменять их.
import type { MacroRef } from './macro-run';

/** Буквы с Ctrl без Shift, занятые программой. */
const RESERVED = new Set(['a', 'c', 'f', 'h', 'n', 'o', 'p', 's', 'v', 'x', 'y', 'z', 'w']);
const RESERVED_SHIFT = new Set(['z', 'v']);
const KEY = 'ens-table.macroKeys';

/** Сочетание как оно записано у макроса: строчная буква — Ctrl, заглавная — Ctrl+Shift. */
export const describeKey = (k: string): string => (k === k.toLowerCase() ? `Ctrl+${k.toUpperCase()}` : `Ctrl+Shift+${k}`);

export function keyAllowed(k: string): boolean {
  if (!/^[a-zA-Z]$/.test(k)) return false;
  return k === k.toLowerCase() ? !RESERVED.has(k) : !RESERVED_SHIFT.has(k.toLowerCase());
}

const id = (book: string, m: { module: string; name: string }) => `${book}\u0000${m.module}.${m.name}`;

function stored(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

/** Назначение пользователя ('' снимает и сочетание из файла). */
export function assignKey(book: string, macro: { module: string; name: string }, key: string): void {
  const all = stored();
  all[id(book, macro)] = key;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* профиль недоступен */ }
}

/** Действующее сочетание макроса: назначенное пользователем или из файла. */
export function effectiveKey(book: string, macro: MacroRef): string {
  const mine = stored()[id(book, macro)];
  const k = mine ?? macro.hotkey ?? '';
  return k && keyAllowed(k) ? k : '';
}

/** Макрос по нажатию; `null` — это не сочетание макроса. */
export function macroForKey(e: KeyboardEvent, book: string, macros: MacroRef[]): MacroRef | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const m = /^Key([A-Z])$/.exec(e.code);
  if (!m) return null;
  const key = e.shiftKey ? m[1] : m[1].toLowerCase();
  return macros.find((x) => effectiveKey(book, x) === key) ?? null;
}
