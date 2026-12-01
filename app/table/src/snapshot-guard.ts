// SPDX-License-Identifier: AGPL-3.0-or-later
// Защита памяти при сохранении больших книг (ADR-026).
// `toXlsx` держит в памяти движка (WebAssembly, предел 4 ГБ) всю книгу в виде xml: на 3,5 млн ячеек это +0,6 ГБ, на 16,8 млн — +2,4 ГБ и до 3,2 ГБ у всего окна.
// Автосохранение собирает запасную копию в xlsx на каждом простое и раз в несколько минут: у огромной книги это секунды заморозки и риск вылета.
import type { Model } from './engine';

const KEY = 'ens-table.snapshotXlsxMaxCells';
/** Выше этого числа ячеек запасную копию в xlsx в снимке восстановления не строим (основной снимок остаётся). */
export const DEFAULT_SNAPSHOT_XLSX_MAX_CELLS = 3_000_000;
/** Ручное «Сохранить» книги крупнее этого спрашивает подтверждение: оценка ≈140 байт на ячейку, больше ≈3 ГБ рискует упереться в предел памяти. */
export const HUGE_SAVE_CELLS = 12_000_000;

export function snapshotXlsxMaxCells(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_SNAPSHOT_XLSX_MAX_CELLS;
  } catch { return DEFAULT_SNAPSHOT_XLSX_MAX_CELLS; }
}
export function setSnapshotXlsxMaxCells(cells: number): void {
  try { if (cells > 0) localStorage.setItem(KEY, String(Math.round(cells))); else localStorage.removeItem(KEY); } catch { /* без сохранения */ }
}

/** Сколько ячеек во всей книге (один проход движка по ячейкам; движок без `perfStats` — 0). */
export function bookCells(model: Model): number {
  try { return model.perfStats?.().sheets.reduce((n, sh) => n + sh.cells, 0) ?? 0; } catch { return 0; }
}

/** Нужно ли пропустить запасную копию в xlsx для этой книги. */
export function skipXlsxSnapshot(model: Model, cells = bookCells(model)): boolean {
  return cells > snapshotXlsxMaxCells();
}

export const BIG_BOOK_NOTE = 'Книга большая: запасная копия в xlsx отключена, основной снимок восстановления работает.';
export const BIG_BOOK_HINT = 'Для очень больших книг запасная копия в xlsx не строится (она занимает гигабайты памяти). Снимок восстановления остаётся, но снимок, сделанный другой версией программы, может не открыться: сохраняйте файл вручную.';
