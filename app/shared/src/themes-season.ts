// SPDX-License-Identifier: AGPL-3.0-or-later
// «Менять тему автоматически по сезону» (8.12.2026, слово пользователя): общий код для всех редакторов.
// Таблица дат ниже (северное полушарие), проверка при запуске и раз в час (смена суток подхватывается сама).
// По умолчанию выключено (`settings.seasonAuto`), чтобы не удивлять существующих пользователей.
// Ручной выбор темы при включённой автосмене НЕ выключает её, а действует до следующей смены сезона (`settings.seasonHold`).

import { saveSettings, settings } from './settings';
import { themeById } from './themes';

/** Начало сезона: месяц-день и номер темы. Сезон действует до ближайшей следующей даты по кругу года. Даты можно менять здесь. */
export const SEASON_TABLE: { from: string; theme: string; name: string }[] = [
  { from: '01-16', theme: 'winter', name: 'зима' },
  { from: '03-01', theme: 'spring', name: 'весна' },
  { from: '06-01', theme: 'summer', name: 'лето' },
  { from: '09-01', theme: 'autumn', name: 'осень' },
  { from: '12-01', theme: 'winter', name: 'зима' },
  { from: '12-15', theme: 'newyear', name: 'Новый год' },
];

/** Номер сезонной темы на дату: последняя дата таблицы, не позже заданной (до первой даты года действует последняя по кругу). */
export function seasonThemeFor(d: Date = new Date()): string {
  const key = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sorted = [...SEASON_TABLE].sort((a, b) => a.from.localeCompare(b.from));
  let pick = sorted[sorted.length - 1];
  for (const s of sorted) if (s.from <= key) pick = s;
  return pick.theme;
}

/** Сезонная тема есть в программе (если файла сезона ещё нет, автосмена её не включает). */
const exists = (id: string): boolean => themeById(id).id === id;

/**
 * Применить автосмену: выключена — ничего; ручной выбор держится до смены сезона; иначе включает тему сезона.
 * `apply` перерисовывает тему в редакторе (после записи `settings.theme`). Возвращает true, если тема сменилась.
 */
export function seasonCheck(apply: () => void, now: Date = new Date()): boolean {
  if (!settings.seasonAuto) return false;
  const want = seasonThemeFor(now);
  if (!exists(want)) return false;
  if (settings.seasonHold) {
    if (settings.seasonHold === want) return false; // пользователь выбрал свою тему в этом сезоне
    settings.seasonHold = ''; // сезон сменился: держать больше нечего
  }
  if (settings.theme === want) { saveSettings(); return false; }
  settings.theme = want;
  saveSettings();
  apply();
  return true;
}

/** Пользователь сам выбрал тему: при автосмене она действует до следующего сезона. Вызывать при ручном выборе. */
export function seasonManualPick(now: Date = new Date()): void {
  if (!settings.seasonAuto) return;
  settings.seasonHold = seasonThemeFor(now);
}

/** Включить или выключить автосмену по сезону; при включении сразу применяет тему сезона. */
export function setSeasonAuto(on: boolean, apply: () => void): void {
  settings.seasonAuto = on;
  settings.seasonHold = '';
  saveSettings();
  if (on) seasonCheck(apply);
}

let timer = 0;
/** Запуск: проверка сразу и раз в час, пока программа открыта. */
export function startSeasonAuto(apply: () => void): void {
  seasonCheck(apply);
  clearInterval(timer);
  timer = window.setInterval(() => seasonCheck(apply), 3_600_000);
}

export const SEASON_HINT = 'Зима с 1 декабря, с 15 декабря по 15 января Новый год, с 16 января зима, с 1 марта весна, с 1 июня лето, с 1 сентября осень. Выбранная вручную тема держится до смены сезона.';
