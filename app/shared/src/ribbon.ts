// Лента в стиле Office 2021–2024. Описана данными (ADR-003): элемент ленты
// ссылается на команду по command_id; поле module — для модульной установки.

import { attachKeyTips } from './keytips';
import { placePopup } from './place';
import { ownSelectList } from './select-list';
import { command, keyLabel, register, run } from './commands';
import { openQatCustomize, QAT_MAX, quickAccess } from './qat';
import { openRibbonCustomize } from './ribbon-customize';
import { initHotkeys } from './hotkeys';
import { applyLayout, EMPTY_LAYOUT, parseLayout, type RibbonLayout } from './ribbon-layout';
import { ICONS } from './icons';
import { OFFICE_FONTS } from './fonts';
import { saveSettings, settings } from './settings';

/** Вызывается после перерисовки вкладки: кнопки с живым видом (например, «Границы») обновляют значок. */
let afterDraw: () => void = () => {};
export function onRibbonDrawn(f: () => void): void { afterDraw = f; f(); }

export function icon(name: string, size: 20 | 24 = 20): string {
  return ICONS[`${name}_${size}`] ?? ICONS[`${name}_${size === 20 ? 24 : 20}`] ?? '';
}

export type RibbonItem =
  | { type: 'large' | 'medium' | 'small'; command: string; icon: string; label?: string; module?: string }
  /** Кнопка с памятью: основная часть повторяет последний выбор, стрелка — меню (command + ':menu'). */
  /** large: крупная кнопка с подписью и стрелкой под ней («Вставить»). */
  | { type: 'split'; command: string; icon: string; large?: boolean; label?: string }
  /** Кнопка с палитрой: основная часть применяет последний цвет, стрелка открывает палитру. */
  | { type: 'color'; command: string; icon: string; kind: 'fill' | 'font' }
  /** Ползунок «Правила отмены»: что отменяют кнопки отмены и повтора (вся книга, один лист, остальные листы). */
  | { type: 'undoScope' }
  /** Крупная кнопка со стрелкой: список команд (значок, название, сочетание). Для групп из нескольких однотипных кнопок. */
  | { type: 'menu'; icon: string; label: string; items: { command: string; label?: string; icon?: string }[] }
  | { type: 'select'; command: string; options: { value: string; label: string }[]; width?: number }
  | { type: 'separator' };

export interface RibbonGroup {
  name: string;
  items: RibbonItem[];
  /** Рядов кнопок в группе: 3 (по умолчанию) или 2 (широкая группа, ряды по 28 px по центру высоты). */
  rows?: 2 | 3;
  /** Группа пользователя (окно «Настроить ленту»): кнопки идут в ряд, без раскладки встроенных групп. */
  custom?: boolean;
}

/**
 * Контекстная вкладка (как «Формат фигуры» в Office): видна, только пока выполняется `when()`, и стоит правее обычных.
 * color: цвет полоски над названием, любое значение CSS (лучше токен темы, например `var(--accent)`).
 */
export interface RibbonContext {
  color: string;
  when: () => boolean;
}

export interface RibbonTab {
  id: string;
  label: string;
  groups: RibbonGroup[];
  /** Есть поле: вкладка контекстная (ADR-024). Группы и команды обычные, поиск команд (Alt+Q) работает без изменений. */
  context?: RibbonContext;
}

/** Обновить показ контекстных вкладок после смены выделения; activate: id вкладки, которую сразу открыть (если видна). */
let contextSync: ((activate?: string) => void) | null = null;
export function refreshContextTabs(activate?: string): void { contextSync?.(activate); }

export const NUMBER_FORMATS = [
  { value: 'general', label: 'Общий' },
  { value: '#,##0.00;[Red]-#,##0.00', label: 'Числовой' },
  { value: '#,##0.00 "₽";[Red]-#,##0.00 "₽"', label: 'Денежный' },
  { value: 'dd.mm.yyyy', label: 'Краткая дата' },
  { value: 'd mmmm yyyy', label: 'Длинная дата' },
  { value: 'hh:mm:ss', label: 'Время' },
  { value: '0.00%', label: 'Процентный' },
  { value: '0.00E+00', label: 'Экспоненциальный' },
  { value: '@', label: 'Текстовый' },
  /** Не формат, а окно «Формат ячеек». */
  { value: ':more', label: 'Другие форматы…' },
];

export const FONTS = OFFICE_FONTS.map((f) => ({ value: f, label: f }));

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72]
  .map((n) => ({ value: String(n), label: String(n) }));

/** Цвета темы Office (основной ряд) — оттенки строятся от них, как в палитре Excel. */
const THEME = ['#FFFFFF', '#000000', '#E7E6E6', '#44546A', '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];
const STANDARD = ['#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0'];

function mixColor(hex: string, toward: number, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (toward - c) * amount));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Последний выбранный цвет: основная часть кнопки применяет его. */
export const lastColor = { fill: '#FFFF00', font: '#FF0000' };

const palette = document.createElement('div');
palette.className = 'palette';
palette.hidden = true;
document.body.append(palette);
document.addEventListener('mousedown', (e) => {
  const t = e.target as HTMLElement;
  if (!palette.hidden && !palette.contains(t) && !t.closest('.split-arrow')) palette.hidden = true;
});

/** «Другие цвета…»: окно выбора любого цвета системы; результат — #RRGGBB. */
/** Системное окно выбора цвета. Оно встаёт у скрытого поля: поле ставим у кнопки (at), а не за краем окна,
 *  иначе окно выбора появлялось в углу экрана, далеко от ленты. */
export function pickColor(initial: string, done: (color: string) => void, at?: { left: number; bottom: number }): void {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = /^#[0-9a-f]{6}$/i.test(initial) ? initial : '#2b7a6b';
  const x = Math.max(0, Math.min(at?.left ?? window.innerWidth / 2, window.innerWidth - 2));
  const y = Math.max(0, Math.min(at?.bottom ?? 120, window.innerHeight - 2));
  input.style.cssText = `position:fixed;left:${Math.round(x)}px;top:${Math.round(y)}px;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none`;
  document.body.append(input);
  input.addEventListener('change', () => { done(input.value.toUpperCase()); input.remove(); });
  input.addEventListener('blur', () => setTimeout(() => input.remove(), 500));
  input.click();
}

function openPalette(anchor: HTMLElement, kind: 'fill' | 'font', pick: (color: string) => void): void {
  const swatch = (color: string) => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = color;
    b.title = color;
    b.addEventListener('mousedown', (e) => { e.preventDefault(); palette.hidden = true; pick(color); });
    return b;
  };
  palette.replaceChildren();
  const none = document.createElement('button');
  none.className = 'palette-none';
  none.textContent = kind === 'fill' ? 'Нет заливки' : 'Авто';
  none.addEventListener('mousedown', (e) => { e.preventDefault(); palette.hidden = true; pick(''); });
  const title = (t: string) => { const d = document.createElement('div'); d.className = 'palette-title'; d.textContent = t; return d; };
  const grid = document.createElement('div');
  grid.className = 'palette-grid';
  for (const c of THEME) grid.append(swatch(c));
  for (const amount of [0.8, 0.6, 0.4]) for (const c of THEME) grid.append(swatch(mixColor(c, 255, amount)));
  for (const amount of [0.25, 0.5]) for (const c of THEME) grid.append(swatch(mixColor(c, 0, amount)));
  const std = document.createElement('div');
  std.className = 'palette-grid';
  for (const c of STANDARD) std.append(swatch(c));
  const r0 = anchor.getBoundingClientRect();
  const custom = document.createElement('button');
  custom.className = 'palette-none';
  custom.textContent = 'Другие цвета…';
  custom.addEventListener('mousedown', (e) => {
    e.preventDefault();
    palette.hidden = true;
    pickColor(kind === 'fill' ? lastColor.fill : lastColor.font, pick, { left: r0.left, bottom: r0.bottom });
  });
  palette.append(none, title('Цвета темы'), grid, title('Стандартные цвета'), std, custom);
  const r = anchor.getBoundingClientRect();
  palette.hidden = false;
  // Как у остальных меню: не выходить за край окна (в узком окне и при низкой ленте палитра раньше уезжала).
  placePopup(palette, r);
}

export const TABS: RibbonTab[] = [
  {
    id: 'home',
    label: 'Главная',
    groups: [
      {
        name: 'Отмена',
        items: [
          { type: 'medium', command: 'edit.undo', icon: 'arrow_undo' },
          { type: 'medium', command: 'edit.redo', icon: 'arrow_redo' },
          { type: 'undoScope' },
        ],
      },
      {
        name: 'Буфер обмена',
        // Как в Excel: крупная «Вставить» со стрелкой и столбик из трёх кнопок той же высоты.
        items: [
          { type: 'split', command: 'clipboard.paste', icon: 'clipboard_paste', label: 'Вставить', large: true },
          { type: 'small', command: 'clipboard.cut', icon: 'cut' },
          { type: 'small', command: 'clipboard.copy', icon: 'copy' },
          { type: 'small', command: 'format.painter', icon: 'paint_brush' },
        ],
      },
      {
        name: 'Шрифт',
        // Три ряда расставляет CSS редактора: название и размер; начертание; цвета, очистка и границы.
        items: [
          { type: 'select', command: 'format.fontName', options: FONTS, width: 140 },
          { type: 'select', command: 'format.fontSize', options: FONT_SIZES, width: 56 },
          { type: 'small', command: 'format.fontGrow', icon: 'font_increase' },
          { type: 'small', command: 'format.fontShrink', icon: 'font_decrease' },
          { type: 'small', command: 'format.bold', icon: 'text_bold' },
          { type: 'small', command: 'format.italic', icon: 'text_italic' },
          { type: 'small', command: 'format.underline', icon: 'text_underline' },
          { type: 'small', command: 'format.strike', icon: 'text_strike' },
          { type: 'small', command: 'format.superscript', icon: 'text_sup' },
          { type: 'small', command: 'format.subscript', icon: 'text_sub' },
          { type: 'color', command: 'format.fill', icon: 'paint_bucket', kind: 'fill' },
          { type: 'color', command: 'format.fontColor', icon: 'text_color', kind: 'font' },
          { type: 'small', command: 'format.clear', icon: 'clear_format' },
          { type: 'split', command: 'format.borders', icon: 'border_all' },
        ],
      },
      {
        name: 'Выравнивание',
        // Два ряда кнопок, группа шире (как у Р7). Ряд 1: вертикальное выравнивание, перенос текста, объединить;
        // ряд 2: горизонтальное выравнивание и направление текста. Границы живут в группе «Шрифт».
        rows: 2,
        items: [
          { type: 'medium', command: 'align.top', icon: 'align_top' },
          { type: 'medium', command: 'align.left', icon: 'text_align_left' },
          { type: 'medium', command: 'align.middle', icon: 'align_middle' },
          { type: 'medium', command: 'align.center', icon: 'text_align_center' },
          { type: 'medium', command: 'align.bottom', icon: 'align_bottom' },
          { type: 'medium', command: 'align.right', icon: 'text_align_right' },
          { type: 'medium', command: 'format.wrap', icon: 'text_wrap' },
          { type: 'medium', command: 'align.justify', icon: 'text_align_justify' },
          { type: 'medium', command: 'format.merge', icon: 'merge' },
          { type: 'medium', command: 'format.rotate', icon: 'text_direction_rotate_90_left' },
        ],
      },
      {
        name: 'Число',
        items: [
          { type: 'select', command: 'format.number', options: NUMBER_FORMATS, width: 150 },
          { type: 'medium', command: 'format.currency', icon: 'num_currency' },
          { type: 'medium', command: 'format.percent', icon: 'num_percent' },
          { type: 'medium', command: 'format.grouping', icon: 'num_grouping' },
          { type: 'medium', command: 'format.decimalsMore', icon: 'num_dec_more' },
          { type: 'medium', command: 'format.decimalsLess', icon: 'num_dec_less' },
          { type: 'medium', command: 'format.cells', icon: 'num_format' },
        ],
      },
      {
        name: 'Стили',
        items: [{ type: 'large', command: 'format.conditional', icon: 'color', label: 'Условное форматирование' }],
      },
      {
        name: 'Редактирование',
        items: [
          { type: 'medium', command: 'edit.autosum', icon: 'autosum' },
          { type: 'medium', command: 'edit.insertFunction', icon: 'math_formula' },
          { type: 'medium', command: 'edit.clear', icon: 'eraser' },
          { type: 'medium', command: 'data.sortAsc', icon: 'sort_asc' },
          { type: 'medium', command: 'data.filter', icon: 'filter' },
          { type: 'medium', command: 'edit.find', icon: 'search' },
        ],
      },
    ],
  },
  {
    id: 'insert',
    label: 'Вставка',
    groups: [
      { name: 'Листы', items: [{ type: 'large', command: 'sheet.new', icon: 'table_add', label: 'Новый лист' }] },
      { name: 'Диаграммы', items: [
        { type: 'medium', command: 'chart.bar', icon: 'chart_bar' },
        { type: 'medium', command: 'chart.line', icon: 'chart_line' },
        { type: 'medium', command: 'chart.pie', icon: 'chart_pie' },
        { type: 'medium', command: 'chart.edit', icon: 'chart_edit' },
      ] },
      { name: 'Фигуры', items: [
        { type: 'medium', command: 'shape.textbox', icon: 'text_box' },
        { type: 'medium', command: 'shape.rect', icon: 'shape_rect' },
        { type: 'medium', command: 'shape.round', icon: 'shape_round' },
        { type: 'medium', command: 'shape.ellipse', icon: 'shape_ellipse' },
        { type: 'medium', command: 'shape.line', icon: 'shape_line' },
        { type: 'medium', command: 'shape.arrow', icon: 'shape_arrow' },
      ] },
      { name: 'Ссылки', items: [{ type: 'large', command: 'link.edit', icon: 'link', label: 'Ссылка' }] },
      { name: 'Расположение', items: [
        { type: 'medium', command: 'shape.front', icon: 'arrange_front' },
        { type: 'medium', command: 'shape.back', icon: 'arrange_back' },
        { type: 'medium', command: 'shape.rotateRight', icon: 'rotate_cw' },
      ] },
      { name: 'Иллюстрации', items: [{ type: 'large', command: 'insert.image', icon: 'image', label: 'Рисунок' }] },
      { name: 'Примечания', items: [
        { type: 'medium', command: 'comment.edit', icon: 'comment_add' },
        { type: 'medium', command: 'comment.delete', icon: 'comment_dismiss' },
      ] },
      { name: 'Разрывы страниц', items: [
        { type: 'medium', command: 'page.breakInsert', icon: 'page_break' },
        { type: 'medium', command: 'page.breakRemove', icon: 'page_break_remove' },
        { type: 'medium', command: 'page.breakReset', icon: 'page_break_reset' },
      ] },
      { name: 'Символы', items: [{ type: 'large', command: 'insert.symbol', icon: 'symbols', label: 'Символ' }] },
    ],
  },
  {
    id: 'review',
    label: 'Рецензирование',
    groups: [
      { name: 'Защита', items: [
        { type: 'large', command: 'protect.sheet', icon: 'lock_closed', label: 'Защитить лист' },
        { type: 'large', command: 'protect.book', icon: 'lock_book', label: 'Защитить структуру книги' },
        { type: 'large', command: 'protect.cells', icon: 'lock_cells', label: 'Защита ячеек' },
      ] },
      { name: 'Примечания', items: [
        { type: 'large', command: 'comment.edit', icon: 'comment_add', label: 'Примечание' },
        { type: 'large', command: 'comment.delete', icon: 'comment_dismiss', label: 'Удалить примечание' },
      ] },
    ],
  },
  {
    id: 'data',
    label: 'Данные',
    groups: [
      {
        name: 'Сортировка и фильтр',
        items: [
          { type: 'large', command: 'data.sortAsc', icon: 'sort_asc', label: 'От А до Я' },
          { type: 'large', command: 'data.sortDesc', icon: 'sort_desc', label: 'От Я до А' },
          { type: 'large', command: 'data.sortCustom', icon: 'sort_custom', label: 'Сортировка…' },
          { type: 'large', command: 'data.filter', icon: 'filter', label: 'Фильтр' },
        ],
      },
      { name: 'Проверка данных', items: [{ type: 'large', command: 'data.validation', icon: 'dropdown_list', label: 'Проверка' }] },
      { name: 'Связи', items: [{ type: 'large', command: 'data.updateLinks', icon: 'links_sync', label: 'Обновить связи' }] },
      {
        name: 'Структура',
        items: [
          { type: 'large', command: 'data.group', icon: 'group', label: 'Сгруппировать' },
          { type: 'large', command: 'data.ungroup', icon: 'group_list', label: 'Разгруппировать' },
          { type: 'large', command: 'data.summary', icon: 'group_summary', label: 'Положение «+»' },
        ],
      },
      {
        name: 'Поиск',
        items: [
          { type: 'large', command: 'edit.find', icon: 'search', label: 'Найти' },
          { type: 'large', command: 'edit.replace', icon: 'replace', label: 'Заменить' },
        ],
      },
    ],
  },
  {
    id: 'formulas',
    label: 'Формулы',
    groups: [
      {
        name: 'Библиотека функций',
        items: [
          { type: 'large', command: 'edit.insertFunction', icon: 'math_formula', label: 'Вставить функцию' },
          { type: 'large', command: 'edit.autosum', icon: 'autosum', label: 'Автосумма' },
          { type: 'large', command: 'fn.finance', icon: 'money', label: 'Финансовые' },
          { type: 'large', command: 'fn.logic', icon: 'branch_fork', label: 'Логические' },
          { type: 'large', command: 'fn.text', icon: 'text_font', label: 'Текстовые' },
          { type: 'large', command: 'fn.date', icon: 'calendar_ltr', label: 'Дата и время' },
          { type: 'large', command: 'fn.lookup', icon: 'table_search', label: 'Ссылки и массивы' },
          { type: 'large', command: 'fn.math', icon: 'calculator', label: 'Математические' },
          { type: 'large', command: 'fn.other', icon: 'more_horizontal', label: 'Другие функции' },
        ],
      },
      {
        name: 'Определённые имена',
        items: [{ type: 'large', command: 'formulas.names', icon: 'book_open', label: 'Диспетчер имён' }],
      },
      {
        name: 'Зависимости формул',
        items: [
          { type: 'large', command: 'nav.precedents', icon: 'arrow_previous', label: 'Влияющие ячейки' },
          { type: 'large', command: 'nav.back', icon: 'location', label: 'Вернуться к ячейке' },
        ],
      },
    ],
  },
  {
    id: 'view',
    label: 'Вид',
    groups: [
      {
        name: 'Показ',
        items: [
          { type: 'large', command: 'view.focusCell', icon: 'target', label: 'Фокус ячейки' },
          { type: 'large', command: 'view.gridlines', icon: 'grid', label: 'Сетка' },
        ],
      },
      {
        name: 'Окно',
        items: [{ type: 'large', command: 'view.freeze', icon: 'table_freeze', label: 'Закрепить области' }],
      },
      {
        name: 'Оформление',
        items: [{ type: 'large', command: 'view.theme', icon: 'paint_brush', label: 'Тема' }],
      },
      {
        name: 'Скрытое',
        items: [{
          type: 'select', command: 'view.hidden', width: 190,
          options: [
            { value: 'ask', label: 'Скрытое: спрашивать' },
            { value: 'excel', label: 'Скрытое: как в Excel' },
            { value: 'all', label: 'Скрытое: всегда со всеми' },
            { value: 'visible', label: 'Скрытое: только видимые' },
          ],
        }],
      },
      {
        name: 'Ввод',
        items: [
          { type: 'large', command: 'options.recognizeDates', icon: 'calendar_check', label: 'Распознавать даты' },
          { type: 'large', command: 'options.expandEditor', icon: 'arrow_autofit_width', label: 'Расширять поле ввода' },
          {
            type: 'select', command: 'options.decimal', width: 150,
            options: [{ value: 'comma', label: 'Дробная часть: 0,5' }, { value: 'point', label: 'Дробная часть: 0.5' }],
          },
        ],
      },
    ],
  },
];

export interface RibbonOptions {
  /** Приложение: настройка ленты хранится для каждого отдельно. */
  app: 'table' | 'text' | 'slides' | 'pdf';
  /** Свои пункты приложения в меню по правому щелчку на ленте (перед «Настроить ленту…»). */
  menu?: () => { label: string; checked?: boolean; run: () => void }[];
}

/** Рисует ленту и строку вкладок. Возвращает функцию обновления состояний кнопок. */
/** tabs — свои вкладки (ENS-Text); по умолчанию вкладки ENS-Table. */
export function renderRibbon(tabsEl: HTMLElement, bodyEl: HTMLElement, onFile: () => void, tabs: RibbonTab[] = TABS, options: RibbonOptions = { app: 'table' }): () => void {
  const layoutKey = `ens-${options.app}.ribbonLayout`;
  const loadLayout = (): RibbonLayout => {
    try { return parseLayout(localStorage.getItem(layoutKey) ?? '') ?? EMPTY_LAYOUT; } catch { return EMPTY_LAYOUT; }
  };
  let layout = loadLayout();
  /** Лента с настройкой пользователя; считается заново, чтобы видеть изменения вкладок самим приложением. */
  const current = (): RibbonTab[] => applyLayout(tabs, layout, (id) => !!command(id));
  let active = 'home';
  /** Последняя обычная вкладка: к ней возвращаемся, когда контекстная пропала. */
  let lastNormal = 'home';
  const file = document.createElement('button');
  file.className = 'tab file';
  file.textContent = 'Файл';
  file.addEventListener('click', onFile);
  tabsEl.append(file);
  const tabButtons = new Map<string, HTMLButtonElement>();
  function buildTabs(): void {
    for (const b of tabButtons.values()) b.remove();
    tabButtons.clear();
    const list = current();
    // Контекстные вкладки стоят правее обычных, в каком бы порядке их ни описали.
    let after: Element = file;
    for (const tab of [...list.filter((t) => !t.context), ...list.filter((t) => t.context)]) {
      const b = document.createElement('button');
      b.className = 'tab';
      b.textContent = tab.label;
      if (tab.context) {
        b.classList.add('ctx');
        b.style.setProperty('--ctx-color', tab.context.color);
        b.setAttribute('aria-label', `${tab.label} (контекстная вкладка)`);
        b.hidden = true;
      }
      b.addEventListener('click', () => { active = tab.id; if (!tab.context) lastNormal = tab.id; draw(); });
      after.after(b);
      after = b;
      tabButtons.set(tab.id, b);
    }
    const first = list.find((t) => !t.context)?.id ?? 'home';
    if (!tabButtons.has(lastNormal)) lastNormal = tabButtons.has('home') ? 'home' : first;
    if (!tabButtons.has(active)) active = lastNormal;
  }

  /** Показать или скрыть контекстные вкладки; если активная пропала, вернуть последнюю обычную. */
  function syncContext(activate?: string): void {
    let changed = false;
    for (const tab of tabs) {
      if (!tab.context) continue;
      const b = tabButtons.get(tab.id)!;
      let on = false;
      try { on = tab.context.when(); } catch { on = false; }
      if (b.hidden === on) b.hidden = !on;
    }
    const cur = tabs.find((t) => t.id === active);
    if (cur?.context && tabButtons.get(cur.id)!.hidden) { active = lastNormal; changed = true; }
    const want = activate ? tabs.find((t) => t.id === activate && t.context && !tabButtons.get(t.id)!.hidden) : undefined;
    if (want && active !== want.id) { active = want.id; changed = true; }
    if (changed) draw();
  }

  const toggles: { el: HTMLElement; id: string }[] = [];
  function draw(): void {
    for (const [id, b] of tabButtons) b.classList.toggle('active', id === active);
    bodyEl.replaceChildren();
    toggles.length = 0;
    const tab = current().find((t) => t.id === active)!;
    for (const group of tab.groups) {
      const g = document.createElement('div');
      g.className = 'group';
      const items = document.createElement('div');
      items.className = 'items';
      if (group.rows === 2) items.classList.add('rows-2');
      // Группа без мелких кнопок — в один ряд: над и под большими кнопками ничего нет.
      if (group.items.every((i) => i.type !== 'small' && i.type !== 'medium' && i.type !== 'color')) items.classList.add('row');
      if (group.custom) items.classList.add('custom', 'row');
      for (const item of group.items) items.append(renderItem(item));
      const name = document.createElement('div');
      name.className = 'group-name';
      name.textContent = group.name;
      g.append(items, name);
      bodyEl.append(g);
    }
    refresh();
    afterDraw();
  }

  /** Три положения: вся книга / только этот лист / остальные листы; под ползунком — действующее правило. */
  const RULES: { key: 'book' | 'sheet' | 'others'; short: string; name: string; hint: string }[] = [
    { key: 'book', short: 'Книга', name: 'Вся книга', hint: 'Кнопки отмены и повтора идут по всем действиям в книге, на любых листах, как в Excel.' },
    { key: 'sheet', short: 'Лист', name: 'Только этот лист', hint: 'Отменяются и повторяются только действия на открытом листе; остальное не затрагивается.' },
    { key: 'others', short: 'Другие', name: 'Только другие листы, не этот', hint: 'Отменяются действия на других листах, а на открытом листе всё остаётся как есть.' },
  ];
  let scopeAbort: AbortController | null = null;
  function renderUndoScope(): HTMLElement {
    scopeAbort?.abort();
    scopeAbort = new AbortController();
    const wrap = document.createElement('div');
    wrap.className = 'undo-scope';
    wrap.innerHTML = `<div class="us-caption">Правила отмены</div>
      <div class="us-track" role="radiogroup" aria-label="Правила отмены"><span class="us-thumb"></span>${RULES.map((r) => `<button class="us-stop" role="radio" data-k="${r.key}" tabindex="-1">${r.short}</button>`).join('')}</div>
      <div class="us-rule"></div>`;
    const thumb = wrap.querySelector<HTMLElement>('.us-thumb')!;
    const rule = wrap.querySelector<HTMLElement>('.us-rule')!;
    const show = () => {
      const i = Math.max(0, RULES.findIndex((r) => r.key === settings.undoScope));
      thumb.style.transform = `translateY(${i * 100}%)`;
      wrap.querySelectorAll<HTMLElement>('.us-stop').forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-checked', String(k === i)); });
      rule.textContent = RULES[i].name;
      wrap.title = RULES[i].hint;
    };
    wrap.querySelectorAll<HTMLButtonElement>('.us-stop').forEach((b) => {
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        settings.undoScope = b.dataset.k as typeof settings.undoScope;
        saveSettings();
        document.dispatchEvent(new Event('ens-undo-scope-set')); // главное окно обновит стрелку у кнопок отмены
      });
    });
    document.addEventListener('ens-undo-scope', show, { signal: scopeAbort.signal });
    show();
    return wrap;
  }

  /** Закрыть открытое меню ленты. */
  let closeMenu: (() => void) | null = null;

  function renderMenu(item: Extract<RibbonItem, { type: 'menu' }>): HTMLElement {
    const b = document.createElement('button');
    b.className = 'btn large ribbon-menu-btn';
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.title = item.label;
    b.innerHTML = `${icon(item.icon, 24)}<span>${item.label}<i class="chev"></i></span>`;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (closeMenu) { const wasOpen = b.getAttribute('aria-expanded') === 'true'; closeMenu(); if (wasOpen) return; }
      const pop = document.createElement('div');
      pop.className = 'ribbon-menu';
      pop.setAttribute('role', 'menu');
      for (const it of item.items) {
        const c = command(it.command);
        const m = document.createElement('button');
        m.className = 'ribbon-menu-item';
        m.setAttribute('role', 'menuitem');
        m.dataset.command = it.command;
        const keys = c?.keys?.length ? keyLabel(c.keys[0]) : '';
        m.innerHTML = `${it.icon ? icon(it.icon, 20) : '<span class="ph"></span>'}<span>${it.label ?? c?.label ?? it.command}</span>${keys ? `<small>${keys}</small>` : ''}`;
        m.addEventListener('mousedown', (e) => e.preventDefault());
        m.addEventListener('click', () => { closeMenu?.(); run(it.command); });
        pop.append(m);
      }
      document.body.append(pop);
      const r = b.getBoundingClientRect();
      placePopup(pop, r);
      b.setAttribute('aria-expanded', 'true');
      const off = (e: Event): void => { if (!(e.target instanceof Node) || !pop.contains(e.target)) closeMenu?.(); };
      const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeMenu?.(); };
      document.addEventListener('mousedown', off, true);
      document.addEventListener('keydown', key, true);
      window.addEventListener('resize', off);
      closeMenu = () => { pop.remove(); b.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', off); closeMenu = null; };
    });
    return b;
  }

  function renderItem(item: RibbonItem): HTMLElement {
    if (item.type === 'separator') {
      const s = document.createElement('div');
      s.className = 'sep';
      return s;
    }
    if (item.type === 'undoScope') return renderUndoScope();
    if (item.type === 'menu') return renderMenu(item);
    const cmd = command(item.command);
    if (item.type === 'color') {
      const wrap = document.createElement('div');
      wrap.className = 'split';
      const main = document.createElement('button');
      main.className = 'btn small color-main';
      main.title = cmd?.label ?? '';
      main.innerHTML = `${icon(item.icon, 20)}<i class="color-bar"></i>`;
      const bar = main.querySelector<HTMLElement>('.color-bar')!;
      bar.style.background = lastColor[item.kind];
      main.addEventListener('mousedown', (e) => e.preventDefault());
      main.addEventListener('click', () => run(item.command, lastColor[item.kind]));
      const arrow = document.createElement('button');
      arrow.className = 'btn split-arrow';
      arrow.title = `${cmd?.label ?? ''}: выбрать цвет`;
      arrow.className += ' chev-arrow';
      arrow.addEventListener('mousedown', (e) => {
        e.preventDefault();
        openPalette(wrap, item.kind, (color) => {
          if (color) { lastColor[item.kind] = color; bar.style.background = color; }
          run(item.command, color);
        });
      });
      wrap.append(main, arrow);
      return wrap;
    }
    if (item.type === 'select') {
      const sel = document.createElement('select');
      sel.className = 'ribbon-select';
      sel.style.width = `${item.width ?? 120}px`;
      sel.title = cmd?.label ?? '';
      for (const o of item.options) sel.add(new Option(o.label, o.value));
      sel.addEventListener('change', () => run(item.command, sel.value));
      sel.dataset.command = item.command;
      if (item.command !== 'format.fontName') ownSelectList(sel); // список шрифтов подключает font-picker
      return sel;
    }
    if (item.type === 'split') {
      const wrap = document.createElement('div');
      wrap.className = item.large ? 'split large-split' : 'split medium';
      const main = document.createElement('button');
      main.className = item.large ? 'btn large' : 'btn medium';
      main.title = cmd?.label ?? '';
      main.innerHTML = icon(item.icon, 24) + (item.large ? `<span>${item.label ?? cmd?.label ?? ''}</span>` : '');
      main.dataset.command = item.command;
      main.addEventListener('mousedown', (e) => e.preventDefault());
      main.addEventListener('click', () => run(item.command));
      const arrow = document.createElement('button');
      arrow.className = 'btn split-arrow';
      arrow.title = `${cmd?.label ?? ''}: выбрать`;
      arrow.className += ' chev-arrow';
      // Меню — по click: на mousedown его тут же закрывает общий обработчик «щелчок мимо меню».
      arrow.addEventListener('mousedown', (e) => e.preventDefault());
      arrow.addEventListener('click', () => {
        const r = arrow.getBoundingClientRect();
        run(`${item.command}:menu`, `${Math.round(r.left)},${Math.round(r.bottom + 2)}`);
      });
      wrap.append(main, arrow);
      return wrap;
    }
    const b = document.createElement('button');
    b.className = `btn ${item.type}`;
    b.dataset.command = item.command;
    const keys = cmd?.keys?.length ? ` (${keyLabel(cmd.keys[0])})` : '';
    b.title = `${cmd?.label ?? item.command}${keys}`;
    b.innerHTML = icon(item.icon, item.type === 'small' ? 20 : 24) +
      (item.type === 'large' ? `<span>${item.label ?? cmd?.label ?? ''}</span>` : '');
    b.addEventListener('mousedown', (e) => e.preventDefault()); // не отнимать фокус у сетки
    b.addEventListener('click', () => run(item.command));
    if (cmd?.checked) toggles.push({ el: b, id: item.command });
    return b;
  }

  function refresh(): void {
    syncContext();
    for (const t of toggles) t.el.classList.toggle('on', !!command(t.id)?.checked?.());
    qat.refresh();
  }

  function redraw(): void {
    closeMenu?.();
    buildTabs();
    draw();
    qat.apply(layout.qat);
  }

  const qat = quickAccess(tabs, (kind) => lastColor[kind]);
  /** Записать настройку и перерисовать ленту и панель быстрого доступа. */
  const save = (next: RibbonLayout): void => {
    layout = next;
    try {
      if (next.tabs || next.qat) localStorage.setItem(layoutKey, JSON.stringify(next));
      else localStorage.removeItem(layoutKey);
    } catch { /* хранилище недоступно: настройка действует до закрытия окна */ }
    redraw();
  };
  const saveQat = (list: string[] | undefined): void => {
    const { qat: _, ...rest } = layout;
    save(list ? { ...rest, qat: list } : rest);
  };
  const customizeQat = (): void => openQatCustomize(qat, saveQat);

  const customize = (): void => openRibbonCustomize({
    app: options.app,
    tabs,
    layout,
    save,
  });
  const hotkeys = initHotkeys(options.app, () => redraw());
  register({ id: 'view.hotkeys', label: 'Горячие клавиши…', keywords: ['keyboard shortcuts', 'сочетания клавиш', 'назначить клавиши', 'профиль клавиш'], run: hotkeys });
  register({ id: 'view.ribbonCustomize', label: 'Настроить ленту…', keywords: ['customize ribbon', 'лента', 'вкладки', 'группы', 'скрыть вкладку', 'порядок'], run: customize });
  register({ id: 'view.qatCustomize', label: 'Панель быстрого доступа…', keywords: ['quick access', 'быстрый доступ', 'панель', 'заголовок', 'кнопки'], run: customizeQat });

  // Правый щелчок по ленте и строке вкладок, как в Office.
  const context = (e: MouseEvent): void => {
    // Уже обработано (панель быстрого доступа внутри строки вкладок) или поле поиска там же: у него своё меню.
    if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('input'))) return;
    e.preventDefault();
    closeMenu?.();
    const pop = document.createElement('div');
    pop.className = 'ribbon-menu';
    pop.setAttribute('role', 'menu');
    const off = (ev: Event): void => { if (!(ev.target instanceof Node) || !pop.contains(ev.target)) closeMenu?.(); };
    const key = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') closeMenu?.(); };
    // Как в Office: кнопку под указателем можно вынести на панель или убрать с неё.
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('button[data-command], button[data-qa]') : null;
    const id = target?.dataset.qa ?? target?.dataset.command;
    const list = qat.current();
    const own: { label: string; run: () => void }[] = [];
    if (id && target!.closest('.quick-access')) own.push({ label: 'Удалить с панели быстрого доступа', run: () => saveQat(list.filter((x) => x !== id)) });
    else if (id && qat.allowed(id) && !list.includes(id) && list.length < QAT_MAX) own.push({ label: 'Добавить на панель быстрого доступа', run: () => saveQat([...list, id]) });
    for (const it of [...own, ...(options.menu?.() ?? []), { label: 'Панель быстрого доступа…', run: customizeQat }, { label: 'Настроить ленту…', run: customize }, { label: 'Горячие клавиши…', run: hotkeys }]) {
      const m = document.createElement('button');
      m.className = 'ribbon-menu-item';
      m.setAttribute('role', 'menuitem');
      m.innerHTML = '<span class="ph"></span><span></span>';
      m.firstElementChild!.textContent = 'checked' in it && it.checked ? '✓' : '';
      m.lastElementChild!.textContent = it.label;
      m.addEventListener('mousedown', (ev) => ev.preventDefault());
      m.addEventListener('click', () => { closeMenu?.(); it.run(); });
      pop.append(m);
    }
    document.body.append(pop);
    placePopup(pop, new DOMRect(e.clientX, e.clientY, 0, 0));
    document.addEventListener('mousedown', off, true);
    document.addEventListener('keydown', key, true);
    closeMenu = () => { pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', key, true); closeMenu = null; };
  };
  bodyEl.addEventListener('contextmenu', context);
  tabsEl.addEventListener('contextmenu', context);
  document.querySelector<HTMLElement>('.quick-access')?.addEventListener('contextmenu', context);
  // Настройку изменили в другом окне программы.
  window.addEventListener('storage', (e) => { if (e.key === layoutKey) { layout = loadLayout(); redraw(); } });

  contextSync = syncContext;
  attachKeyTips(tabsEl, bodyEl);
  buildTabs();
  draw();
  syncContext();
  // Часть команд приложение регистрирует после ленты: своя группа и панель должны увидеть и их.
  if (layout.tabs || layout.qat) setTimeout(redraw);
  return refresh;
}
