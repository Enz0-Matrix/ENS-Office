// SPDX-License-Identifier: AGPL-3.0-or-later
// Пересчёт формул после открытия файла, записанного не Excel и не нами (ADR-025).
// Программа при открытии не считает формулы, а показывает значения, сохранённые в файле: так быстрее, и для файлов Excel это то же, что делает Excel.
// Но у файлов из других программ (Р7-Офис, LibreOffice, генераторы, обезличивание сторонними средствами) сохранённые значения бывают устаревшими:
// на «Сверка ТС-2» ≈600 ячеек ПРОСМОТРX показывали `#Н/Д`, хотя пересчёт даёт верные значения.
import type { Model } from './engine';

/** Кому доверяем сохранённые значения: Excel (у Excel они свежие по определению) и нам (значения записаны после своего пересчёта). */
const TRUSTED = /^(microsoft\s+excel|ironcalc|ens[-\s])/i;

/** Нужно ли пересчитать книгу после открытия, если файл записала программа `application` (пусто — неизвестная: пересчитываем). */
export function needsRecalcOnOpen(application: string): boolean {
  return !TRUSTED.test(application.trim());
}

export interface RecalcStats { application: string; ms: number }
let last: RecalcStats | null = null;
export const lastRecalc = (): RecalcStats | null => last;

/**
 * После показа книги, отдельной задачей (окно успевает нарисоваться), пересчитывает её, если файл не от Excel и не наш.
 * `current` — какая книга открыта сейчас (если пользователь уже открыл другую, ничего не делаем); `refresh` — перерисовать значения.
 */
export function scheduleRecalcOnOpen(model: Model, current: () => Model, refresh: () => void): void {
  let app = '';
  try { app = model.getApplication?.() ?? ''; } catch { return; }
  if (!model.getApplication || !needsRecalcOnOpen(app)) return;
  setTimeout(() => {
    if (current() !== model) return;
    const t0 = performance.now();
    try { model.evaluate(); } catch { return; }
    last = { application: app.slice(0, 60), ms: Math.round(performance.now() - t0) };
    refresh();
  }, 150);
}
