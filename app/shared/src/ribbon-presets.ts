// SPDX-License-Identifier: AGPL-3.0-or-later
// Готовые виды ленты (ADR-043): порядок вкладок и групп, близкий к привычному по LibreOffice и Р7. Это только
// расположение: названия и значки свои, ничего не скрывается. Чего нет в списке, встаёт на место по умолчанию.
import type { RibbonLayout } from './ribbon-layout';

/** Группа: имя встроенной группы приложения или своя группа заготовки с командами. */
type PresetGroup = string | { name: string; commands: string[] };
export interface RibbonPreset {
  id: 'libreoffice' | 'r7';
  label: string;
  /** Порядок вкладок. */
  tabs: string[];
  /** Порядок групп на вкладках, где он отличается. */
  groups: Record<string, PresetGroup[]>;
}

/** Как стандартная панель LibreOffice: работа с файлом в начале «Главной». */
const STANDARD = { name: 'Стандартная', commands: ['file.new', 'file.open', 'file.save', 'file.print'] };
const lo = (tabs: string[], home: PresetGroup[]): RibbonPreset => ({ id: 'libreoffice', label: 'как LibreOffice', tabs, groups: { home } });
const r7 = (tabs: string[], home: PresetGroup[]): RibbonPreset => ({ id: 'r7', label: 'как Р7', tabs, groups: { home } });

export const RIBBON_PRESETS: Record<'table' | 'text' | 'slides' | 'pdf', RibbonPreset[]> = {
  table: [
    lo(['home', 'insert', 'data', 'formulas', 'review', 'view'],
      [STANDARD, 'Буфер обмена', 'Отмена', 'Шрифт', 'Выравнивание', 'Число', 'Стили', 'Редактирование']),
    r7(['home', 'insert', 'formulas', 'data', 'review', 'view'],
      ['Буфер обмена', 'Шрифт', 'Выравнивание', 'Редактирование', 'Число', 'Стили', 'Отмена']),
  ],
  text: [
    lo(['home', 'insert', 'layout', 'review', 'view'],
      [STANDARD, 'Буфер обмена', 'Отмена', 'Стили', 'Шрифт', 'Абзац', 'Нумерация', 'Редактирование']),
    r7(['home', 'insert', 'layout', 'review', 'view'],
      ['Буфер обмена', 'Шрифт', 'Нумерация', 'Абзац', 'Редактирование', 'Стили', 'Отмена']),
  ],
  slides: [
    lo(['home', 'insert', 'show', 'view'], [STANDARD, 'Буфер обмена', 'Слайды', 'Шрифт', 'Абзац', 'Рисование']),
    r7(['home', 'insert', 'transitions', 'anim', 'show', 'view'], ['Слайды', 'Буфер обмена', 'Шрифт', 'Абзац', 'Рисование']),
  ],
  pdf: [
    lo(['home', 'insert', 'pages', 'view'], [STANDARD, 'Буфер обмена', 'Отмена', 'Объекты', 'Текст', 'Редактирование']),
    r7(['home', 'insert', 'draw', 'pages', 'view'], ['Буфер обмена', 'Объекты', 'Текст', 'Редактирование', 'Отмена']),
  ],
};

export function presetLayout(preset: RibbonPreset): RibbonLayout {
  return {
    version: 1,
    tabs: preset.tabs.map((id) => ({
      id,
      ...(preset.groups[id] ? { groups: preset.groups[id].map((g) => (typeof g === 'string' ? { name: g } : { name: g.name, custom: true, commands: [...g.commands] })) } : {}),
    })),
  };
}
