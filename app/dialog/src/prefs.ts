// SPDX-License-Identifier: AGPL-3.0-or-later
// Настройки ENS-Dialog. Хранятся на этом компьютере; паролей здесь нет.

export interface Prefs {
  /** За сколько дней загружать письма; 0: все письма (в пределах cap). */
  days: number;
  /** Не больше стольких писем из одной папки. */
  cap: number;
  /** Сколько писем одновременно открыты карточками; остальные свёрнуты в значки внизу. */
  cards: number;
  /** Масштаб списка бесед и переписки, проценты. */
  zoom: number;
  /** 1: хранить копию писем на этом компьютере (чтение и поиск без сети). */
  cache: number;
  /** Запасная проверка новой почты, минуты (сервер с IDLE сообщает сразу); 0: не проверять. */
  check: number;
  /** 1: в уведомлении отправитель и тема; 0: только число писем. */
  preview: number;
}

export const DEFAULT_PREFS: Prefs = { days: 14, cap: 300, cards: 3, zoom: 100, cache: 1, check: 1, preview: 1 };

export const CHOICES: { [K in keyof Prefs]: [number, string][] } = {
  days: [[14, '2 недели'], [30, 'месяц'], [90, '3 месяца'], [365, 'год'], [0, 'все письма']],
  cap: [[100, '100'], [300, '300'], [1000, '1000']],
  cards: [[1, '1'], [2, '2'], [3, '3'], [5, '5']],
  cache: [[1, 'да'], [0, 'нет, и удалить накопленную']],
  check: [[1, 'каждую минуту'], [5, 'каждые 5 минут'], [15, 'каждые 15 минут'], [0, 'не проверять']],
  preview: [[1, 'отправитель и тема'], [0, 'только число писем']],
  zoom: [[90, '90 %'], [100, '100 %'], [115, '115 %'], [130, '130 %']],
};

const KEY = 'ens-dialog.prefs';

export function loadPrefs(): Prefs {
  const out = { ...DEFAULT_PREFS };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    for (const k of Object.keys(out) as (keyof Prefs)[]) if (CHOICES[k].some(([v]) => v === s[k])) out[k] = s[k]!;
  } catch { /* испорченные или недоступные настройки: значения по умолчанию */ }
  return out;
}

export function savePrefs(p: Prefs): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* действуют до закрытия */ }
}
