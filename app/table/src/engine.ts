// Обёртка над движком ENS-Table (форк IronCalc, собранный в WebAssembly).

export interface Area {
  sheet: number;
  row: number;
  column: number;
  width: number;
  height: number;
}

export type Color = string | [number, number] | undefined;

export interface BorderItem { style: string; color?: Color }

export interface CellBorder { top?: BorderItem; bottom?: BorderItem; left?: BorderItem; right?: BorderItem; diagonal?: BorderItem }

/** Часть текста ячейки со своим шрифтом; vert: 0 — обычный, 1 — надстрочный, 2 — подстрочный. */
export interface RichRun { text: string; b?: boolean; i?: boolean; u?: boolean; strike?: boolean; sz?: number | null; color?: string | null; name?: string | null; vert?: number }

/** Рисунок на листе: левый верхний угол — в ячейке (row, column) со сдвигом dx, dy (px). sig меняется вместе с содержимым. */
export interface ImageInfo { row: number; column: number; dx: number; dy: number; width: number; height: number; ext: string; name: string; sig: number; flip_h?: boolean; flip_v?: boolean }

/** Диаграмма: kind 0 — столбцы, 1 — линии, 2 — круговая; range — «A1:C5» (первая строка — имена рядов, первый столбец — подписи). */
export interface Chart { kind: number; title: string; range: string; row: number; column: number; dx: number; dy: number; width: number; height: number; colors: string[]; legend: number; labels: boolean;
  /** Подписи осей, границы шкалы значений (null — авто), без сетки, линии: без маркеров, сглаженные, толстые. */
  x_title: string; y_title: string; y_min: number | null; y_max: number | null; no_grid: boolean; no_markers: boolean; smooth: boolean; thick: boolean }

/** Фигура или надпись: kind 0 — прямоугольник, 1 — скруглённый, 2 — эллипс, 3 — линия, 4 — стрелка, 5 — надпись. Цвета «#RRGGBB», пусто — нет. */
export interface Shape {
  kind: number; text: string; fill: string; line_color: string; line_width: number; text_color: string; font_size: number;
  bold: boolean; align: number; flip: boolean; flip_h?: boolean; flip_v?: boolean; rotation: number; row: number; column: number; dx: number; dy: number; width: number; height: number;
  /** Назначенный макрос, как в Excel («[0]!Макрос1»). */
  macro?: string;
}

/** Раскрывающийся список: ячейки (как в xlsx, «B2:B10 D4») и источник (`"Да,Нет"` или диапазон `Лист1!$A$1:$A$5`). */
export interface Validation {
  sqref: string; source: string; allow_blank: boolean; no_arrow: boolean; error: string;
  kind?: string; op?: string; source2?: string; prompt_title?: string; prompt?: string; error_title?: string; error_style?: number;
}
/** Гиперссылка ячейки: на сайт, почту или файл — External; на место в этой книге — Internal. */
export type CellLinkInfo =
  | { type: 'External'; target: string; tooltip?: string | null }
  | { type: 'Internal'; location: string; tooltip?: string | null };
export interface ValidationMessage { style: number; title: string; message: string }

export interface CellStyle {
  num_fmt: string;
  fill: { color?: Color };
  font: { b: boolean; i: boolean; u: boolean; strike: boolean; sz: number; color?: Color; name: string };
  alignment?: { horizontal?: string; vertical?: string; wrap_text?: boolean; text_rotation?: number };
  border?: CellBorder;
  /** Защита ячейки: нет поля — защищаемая, формулы видны. */
  protection?: { locked: boolean; hidden: boolean };
}

/** Стиль ячейки с учётом условного форматирования. */
export interface ExtendedStyle {
  style: CellStyle;
  data_bar?: { positive_color?: Color; negative_color?: Color; is_gradient: boolean; value: number; axis_position: number; show_value: boolean } | null;
  /** Набор значков: какой значок и каким цветом. */
  icon?: { icon: string; color?: Color; show_value: boolean } | null;
  /** Оценка: count закрашенных значков из max. */
  rating?: { icon: string; count: number; max: number; color?: Color; show_value: boolean } | null;
}

/** Формат правила условного форматирования (разница к стилю ячейки). */
export interface Dxf {
  font?: { b?: boolean; i?: boolean; u?: boolean; strike?: boolean; color?: Color } | null;
  fill?: { color?: Color } | null;
  border?: unknown;
  num_fmt?: unknown;
  alignment?: unknown;
}

/** Правило условного форматирования, как его хранит движок (поле type — вид правила). */
export type CfRule = { type: string } & Record<string, unknown>;

export interface CfView { index: number; range: string; cf_rule: CfRule; priority: number }

export interface MergedCell { row: number; column: number; width: number; height: number }

/** Какие границы ставить на выделение. */
export type BorderType = 'All' | 'Inner' | 'Outer' | 'Top' | 'Right' | 'Bottom' | 'Left' | 'CenterH' | 'CenterV' | 'None';

export interface SheetProps {
  name: string;
  state: string;
  sheet_id: number;
  color?: string;
}

/** Скопированные ячейки во внутреннем виде движка: формулы, стили, ссылки. */
export interface EngineClipboard {
  csv: string;
  data: unknown;
  sheet: number;
  range: [number, number, number, number];
}

/** Методы движка, которыми пользуется интерфейс. */
export interface PerfSheetStats {
  index: number; rows: number; columns: number; cells: number; formulas: number; volatile_formulas: number; unique_formulas: number;
  merged: number; conditional_formats: number; comments: number; images: number; charts: number; shapes: number; validations: number;
  hidden_rows: number; custom_rows: number;
}
export interface PerfBookStats { sheets: PerfSheetStats[]; defined_names: number; tables: number; shared_strings: number; styles_cell_xfs: number }

export interface Model {
  setUserInput(sheet: number, row: number, column: number, input: string): void;
  getFormattedCellValue(sheet: number, row: number, column: number): string;
  getCellContent(sheet: number, row: number, column: number): string;
  /** Влияющие: пятёрки «лист, строка1, столбец1, строка2, столбец2». */
  /** Сводные таблицы листа (см. pivot.ts). */
  getPivots(sheet: number): unknown;
  setPivot(sheet: number, index: number, pivot: unknown): void;
  removePivot(sheet: number, index: number): void;
  getPrecedents(sheet: number, row: number, column: number): Int32Array;
  /** Зависимые: тройки «лист, строка, столбец». */
  getDependents(sheet: number, row: number, column: number): Int32Array;
  /** Шаги «Вычислить формулу»; undefined — не формула. */
  getEvaluationSteps(sheet: number, row: number, column: number): unknown;
  getCellType(sheet: number, row: number, column: number): number;
  getColumnWidth(sheet: number, column: number): number;
  getRowHeight(sheet: number, row: number): number;
  getMergedCells(sheet: number): MergedCell[];
  /** Только объединения, задевающие прямоугольник (на листе с сотнями тысяч объединений отдавать все на каждый кадр нельзя). */
  getMergedCellsIn?(sheet: number, row1: number, column1: number, row2: number, column2: number): MergedCell[];
  /** Занятая часть листа: [первая строка, первый столбец, последняя строка, последний столбец]. */
  getSheetDimension(sheet: number): number[];
  /** Какая программа записала файл (docProps/app.xml). */
  getApplication?(): string;
  /** Параметры книги для отчёта о скорости (без содержимого ячеек). */
  perfStats?(): PerfBookStats;
  /** Строки с нестандартной высотой: [строка, высота, …] (скрытые — 0). */
  getRowLayout(sheet: number): Float64Array;
  /** Сортировка по нескольким столбцам: keys = [столбец, по убыванию 0/1, …]; blanks: 0 — в конце, 1 — в начале, 2 — как ноль;
   *  visibleOnly — скрытые строки (отобранные фильтром) остаются на местах. */
  sortRangeBy(area: Area, keys: number[], blanks: number, visibleOnly: boolean): void;
  getAutoFilter(sheet: number): number[];
  setAutoFilter(sheet: number, range: number[]): void;
  sortRange(area: Area, keyColumn: number, descending: boolean): void;
  /** Условное форматирование: правила листа, сначала главные; index — для изменения и удаления. */
  getConditionalFormattingList(sheet: number): CfView[];
  getDxfForConditionalFormatting(sheet: number, index: number): Dxf | null;
  addConditionalFormatting(sheet: number, range: string, rule: CfRule): void;
  updateConditionalFormatting(sheet: number, index: number, range: string, rule: CfRule): void;
  deleteConditionalFormatting(sheet: number, index: number): void;
  raiseConditionalFormattingPriority(sheet: number, index: number): void;
  lowerConditionalFormattingPriority(sheet: number, index: number): void;
  findAll(text: string, matchCase: boolean, wholeCell: boolean, inFormulas: boolean, sheet: number): { sheet: number; row: number; column: number }[];
  replaceAll(text: string, replacement: string, matchCase: boolean, wholeCell: boolean, sheet: number, onlyRow: number, onlyColumn: number): number;
  pasteValues(sourceSheet: number, source: [number, number, number, number], transpose: boolean): void;
  onPasteStyles(styles: CellStyle[][]): void;
  setRowsHidden(sheet: number, rowStart: number, rowEnd: number, hidden: boolean): void;
  /** Серии строк [первая, последняя, скрыть 0/1, …] одной пачкой: одна отмена, один пересчёт. */
  setRowsHiddenRuns(sheet: number, runs: Int32Array): void;
  setColumnsHidden(sheet: number, columnStart: number, columnEnd: number, hidden: boolean): void;
  /** Отбор фильтров листа (JSON), сохраняется в xlsx. */
  getFilterCriteria(sheet: number): string;
  setFilterCriteria(sheet: number, json: string): void;
  /** Комментарии (примечания) листа; ref — адрес ячейки A1. */
  getComments(sheet: number): { ref: string; text: string; author: string }[];
  setComment(sheet: number, row: number, column: number, text: string, author: string): void;
  deleteComment(sheet: number, row: number, column: number): void;
  /** Ручные разрывы страниц: [после строк, после столбцов] (номера с 1). */
  getPageBreaks(sheet: number): [number[], number[]];
  setPageBreak(sheet: number, isRow: boolean, index: number, on: boolean): void;
  clearPageBreaks(sheet: number): void;
  /** Части текста ячейки с собственным оформлением (rich text) или null. */
  getRichText(sheet: number, row: number, column: number): RichRun[] | null;
  setRichText(sheet: number, row: number, column: number, runs: RichRun[]): void;
  /** Ячейки с rich text в прямоугольнике: [строка, столбец, …]. */
  richTextCellsIn(sheet: number, r1: number, c1: number, r2: number, c2: number): number[];
  getImages(sheet: number): ImageInfo[];
  getImageData(sheet: number, index: number): Uint8Array;
  addImage(sheet: number, row: number, column: number, width: number, height: number, ext: string, name: string, data: Uint8Array): number;
  setImageFlip?(sheet: number, index: number, flipH: boolean, flipV: boolean): void;
  placeImage(sheet: number, index: number, row: number, column: number, dx: number, dy: number, width: number, height: number): void;
  deleteImage(sheet: number, index: number): void;
  getCellLink(sheet: number, row: number, column: number): CellLinkInfo | undefined;
  /** Привязывает ссылку к ячейке; label — новый текст ячейки (одно действие отмены). */
  setCellLink(sheet: number, row: number, column: number, link: CellLinkInfo, label?: string | null): void;
  deleteCellLink(sheet: number, row: number, column: number): void;
  getValidations(sheet: number): Validation[];
  /** Заменяет все списки листа (одно действие отмены). */
  setValidations(sheet: number, list: Validation[]): void;
  getValidationNotice(sheet: number, row: number, column: number, value: string): ValidationMessage | null;
  getValidationPrompt(sheet: number, row: number, column: number): ValidationMessage | null;
  /** У ячейки есть список со стрелкой. */
  hasDropdown(sheet: number, row: number, column: number): boolean;
  getDropdownItems(sheet: number, row: number, column: number): string[];
  getShapes(sheet: number): Shape[];
  /** Заменяет все фигуры листа (одно действие отмены). */
  setShapes(sheet: number, shapes: Shape[]): void;
  getCharts(sheet: number): Chart[];
  /** Заменяет все диаграммы листа (одно действие отмены). */
  setCharts(sheet: number, charts: Chart[]): void;
  getRangeNumbers(sheet: number, r1: number, c1: number, r2: number, c2: number): number[];
  isSheetProtected(sheet: number): boolean;
  /** Защита снабжена паролем (задан в другой программе): снять её здесь нельзя. */
  isSheetPasswordProtected(sheet: number): boolean;
  setSheetProtected(sheet: number, on: boolean): void;
  /** Защита листа с паролем (пустой пароль — без пароля); salt — случайные байты. */
  /** allowed — что остаётся разрешённым: formatCells, formatColumns, formatRows, insertColumns, insertRows, deleteColumns, deleteRows, sort. */
  protectSheet(sheet: number, password: string, salt: Uint8Array, allowed: string[]): void;
  /** Снять защиту листа; с паролем — нужен верный пароль (иначе ошибка «Неверный пароль»). */
  unprotectSheet(sheet: number, password: string): void;
  isStructurePasswordProtected(): boolean;
  lockStructure(password: string, salt: Uint8Array): void;
  unlockStructure(password: string): void;
  isStructureLocked(): boolean;
  setStructureLocked(on: boolean): void;
  getPageSetup(sheet: number): string;
  getPrintArea(sheet: number): number[];
  /** Сквозные строки и столбцы печати: [строка1, строка2, столбец1, столбец2], 0 — нет. */
  getPrintTitles(sheet: number): number[];
  setPrintTitles(sheet: number, titles: number[]): void;
  setPrintArea(sheet: number, area: number[]): void;
  getEnsChanges(): string;
  clearEnsChanges(): void;
  sheetContentHash(sheet: number): string;
  getChangeLog(): string;
  setChangeLog(json: string): void;
  getLastModifiedBy(): string;
  setLastModifiedBy(name: string): void;
  getCreator(): string;
  setCreator(name: string): void;
  /** Пакет правок: пока пауза, пересчёт не идёт (после — resumeEvaluation и один пересчёт). */
  pauseEvaluation(): void;
  resumeEvaluation(): void;
  setPageSetup(sheet: number, json: string): void;
  /** Имена (используются для второго и следующих фильтров листа). */
  getDefinedNameList(): { name: string; scope?: number | null; formula: string }[];
  newDefinedName(name: string, scope: number | null | undefined, formula: string): void;
  updateDefinedName(name: string, scope: number | null | undefined, newName: string, newScope: number | null | undefined, newFormula: string): void;
  deleteDefinedName(name: string, scope?: number | null): void;
  /** Группы (структура): [индекс, уровень, свёрнуто 0/1, …]. */
  getRowOutline(sheet: number): Int32Array;
  getColumnOutline(sheet: number): Int32Array;
  /** Где «+/−» групп: [под строками (1) или над, справа от столбцов (1) или слева]. */
  getOutlineSummary(sheet: number): Uint8Array;
  setOutlineSummary(sheet: number, below: boolean, right: boolean): void;
  setRowsOutline(sheet: number, r1: number, r2: number, level: number): void;
  setRowCollapsed(sheet: number, row: number, collapsed: boolean): void;
  setRowsCollapsedList(sheet: number, flat: Int32Array): void;
  setColumnsCollapsedList(sheet: number, flat: Int32Array): void;
  setColumnsOutline(sheet: number, c1: number, c2: number, level: number): void;
  setColumnCollapsed(sheet: number, column: number, collapsed: boolean): void;
  /** Новые книги — по центру по вертикали. */
  setDefaultVerticalCenter(): void;
  setDefaultFont(name: string, size: number): void;
  mergeCells(range: Area): void;
  mergeCellsCenter(range: Area): void;
  mergeCellsAcross(range: Area): void;
  unmergeCells(range: Area): void;
  setAreaWithBorder(area: Area, border: { item: BorderItem; type: BorderType }): void;
  setSelectedCell(row: number, column: number): void;
  setSelectedRange(startRow: number, startColumn: number, endRow: number, endColumn: number): void;
  copyToClipboard(): EngineClipboard;
  /** Вставка ячеек, скопированных в другой книге (значения, формулы, стили, ссылки). */
  pasteFromOtherBook(sourceRange: [number, number, number, number], data: unknown): void;
  pasteFromClipboard(sourceSheet: number, sourceRange: [number, number, number, number], data: unknown, isCut: boolean): void;
  autoFillRows(source: Area, toRow: number): void;
  autoFillColumns(source: Area, toColumn: number): void;
  getFrozenRowsCount(sheet: number): number;
  getFrozenColumnsCount(sheet: number): number;
  setFrozenRowsCount(sheet: number, count: number): void;
  setFrozenColumnsCount(sheet: number, count: number): void;
  getFrozenFrom?(sheet: number): ArrayLike<number>;
  setFrozenFrom?(sheet: number, row: number, column: number): void;
  setColumnsWidth(sheet: number, columnStart: number, columnEnd: number, width: number): void;
  setRowsHeight(sheet: number, rowStart: number, rowEnd: number, height: number): void;
  insertRows(sheet: number, row: number, count: number): void;
  /** Склейка шагов отмены: всё после метки отменяется одним Ctrl+Z. */
  /** Значения диапазона как тексты для вставки (в том числе в другой книге). */
  valueTexts(sheet: number, range: [number, number, number, number]): string[][];
  /** Вставить тексты из valueTexts в выбранную ячейку (одна отмена). */
  pasteValueTexts(rows: string[][], transpose: boolean): void;
  undoMark(): number;
  mergeUndoSince(mark: number): void;
  /** Цвет из числового формата ([Red]…): номер палитры Excel 1..56, 0 — нет. */
  getFormattedCellColor(sheet: number, row: number, column: number): number;
  /** Значение ячейки в формате code, книга не меняется (образец). */
  /** Число с заполнителем `*x`: [до, знак, после]. */
  getCellFill(sheet: number, row: number, column: number): string[] | undefined;
  formatCellValueAs(sheet: number, row: number, column: number, code: string): string;
  /** Переставить строки (столбцы) ровно на delta: с высотой, шириной и скрытием; одна отмена. */
  moveRowsExact(sheet: number, row: number, count: number, delta: number): void;
  moveColumnsExact(sheet: number, column: number, count: number, delta: number): void;
  deleteRows(sheet: number, row: number, count: number): void;
  insertColumns(sheet: number, column: number, count: number): void;
  deleteColumns(sheet: number, column: number, count: number): void;
  getCellStyle(sheet: number, row: number, column: number): ExtendedStyle;
  updateRangeStyle(range: Area, path: string, value: string): void;
  rangeClearContents(sheet: number, r1: number, c1: number, r2: number, c2: number): void;
  rangeClearFormatting(sheet: number, r1: number, c1: number, r2: number, c2: number): void;
  pasteCsvText(area: Area, csv: string): void;
  undo(): void;
  redo(): void;
  /** Отмена по листам: mode 0 — только этот лист, 1 — все листы, кроме этого. Ответ: 0 — сделано, 1 — нечего, 2 — мешает структурное изменение. */
  undoScoped(sheet: number, mode: number): number;
  redoScoped(sheet: number, mode: number): number;
  canUndoScoped(sheet: number, mode: number): boolean;
  canRedoScoped(sheet: number, mode: number): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  newSheet(): void;
  setSelectedSheet(sheet: number): void;
  getSelectedSheet(): number;
  getRowsWithData(sheet: number, column: number): Int32Array;
  getColumnsWithData(sheet: number, row: number): Int32Array;
  setRecognizeDates(on: boolean): void;
  getRecognizeDates(): boolean;
  setLocale(locale: string): void;
  renameSheet(sheet: number, name: string): void;
  deleteSheet(sheet: number): void;
  duplicateSheet(sheet: number): void;
  moveSheet(sheet: number, newIndex: number): void;
  hideSheet(sheet: number): void;
  unhideSheet(sheet: number): void;
  setSheetColor(sheet: number, color: Color): void;
  getWorksheetsProperties(): SheetProps[];
  getShowGridLines(sheet: number): boolean;
  setShowGridLines(sheet: number, show: boolean): void;
  resolveColor(color: Color): string;
  toXlsx(): Uint8Array;
  /** Копия в xlsx без макросов (сама книга их сохраняет). Нет в старом движке. */
  toXlsxWithoutMacros?(): Uint8Array;
  /** В книге есть макросы VBA (сохраняются только в .xlsm). */
  hasMacros?(): boolean;
  /** Модули макросов с исходным текстом (только чтение, код не выполняется). */
  vbaModules?(): { name: string; kind: string; source: string }[];
  /** Потоки форм UserForm (разбор: `vba/forms.ts`). */
  vbaForms?(): import('../../shared/src/vba/forms').FormFiles[];
  /** Заменить текст модуля проекта VBA (редактор макросов). */
  setVbaModule?(name: string, source: string): void;
  /** Добавить модуль в проект VBA книги (записанный макрос); ошибка объясняет, почему нельзя. */
  addVbaModule?(name: string, source: string): void;
  /** Формула ячейки по-английски (для записи макроса). */
  formulaEnglish?(sheet: number, row: number, column: number, r1c1: boolean): string | undefined;
  /** Функции VBA в формулах; пустой список отключает. */
  setUserFunctions?(names: string[], handler: (name: string, args: unknown[], context: unknown, read: (sheet: number, r1: number, c1: number, r2: number, c2: number) => unknown[][] | null) => unknown): void;
  /** Имена модулей листов (codeName) по порядку листов: для событий макросов. */
  sheetCodeNames?(): string[];
  /** Английская формула (A1 или R1C1) в вид для setUserInput этой книги (макросы). */
  formulaFromEnglish?(sheet: number, row: number, column: number, formula: string, r1c1: boolean): string;
  /** Что было в открытом файле и не будет сохранено (по-русски). */
  lostFeatures?(): string[];
  /** Шрифты книги (оформление ячеек и оформленного текста), без повторов. */
  usedFontNames?(): string[];
  /** Лист в CSV (значения, как видны; UTF-8 с BOM). */
  sheetToCsv?(sheet: number): Uint8Array;
  /** Книги-источники внешних ссылок: [{ file: «Цены.xlsx», target: путь как записан }]. */
  externalBooks?(): { file: string; target: string }[];
  /** Обновить значения ссылок на книгу `file` из байтов её xlsx; вернуть листы, которых в ней нет. */
  updateExternalBook?(file: string, bytes: Uint8Array): string[];
  /** Лист в байтах для вставки в другую книгу (ADR-012): file — имя этой книги, target — её путь. */
  exportSheet?(sheet: number, file: string, target: string): Uint8Array;
  /** Лист из другой книги перед листом index; одно действие отмены; ответ — номер нового листа. */
  importSheet?(bytes: Uint8Array, index: number): number;
  /** Из пакета листа: [имя в книге-источнике, имя файла источника]. */
  sheetPackageInfo?(bytes: Uint8Array): string[];
  /** Листы пришли пачкой из книги file: ссылки между ними снова внутренние; один шаг отмены. */
  relinkMovedSheets?(file: string, olds: string[], news: string[]): number;
  /** Значения прямоугольника в байтах (для «Вставить связь» в другой книге). */
  rangeValues?(sheet: number, r1: number, c1: number, r2: number, c2: number): Uint8Array;
  /** Значения из другой книги — в кэш ссылок на её лист (как «Обновить связи», не отменяется). */
  mergeExternalValues?(file: string, target: string, sheet: string, bytes: Uint8Array): void;
  toBytes(): Uint8Array;
  flushSendQueue(): Uint8Array;
  applyExternalDiffs(diffs: Uint8Array): void;
  evaluate(): void;
  free(): void;
}

/** Служебный лист другой книги (`[Цены.xlsx]Лист`): не показывается пользователю. */
export const isExternalSheet = (name: string) => name.startsWith('[');
/** Сколько в книге настоящих листов (служебные листы других книг идут после них). */
export const realSheetCount = (m: Model) => m.getWorksheetsProperties().filter((p) => !isExternalSheet(p.name)).length;

// Собирается scripts/build-engine.sh (в git не хранится).
import init, { Model as EngineModel } from './engine-pkg/engine.js';

interface EngineStatic {
  new (name: string, locale: string, timezone: string, language: string): Model;
  fromXlsx(bytes: Uint8Array, name: string, locale: string, timezone: string, language: string): Model;
  takeOpenStages?(): string;
  fromXlsxProgress?(bytes: Uint8Array, name: string, locale: string, timezone: string, language: string, progress: (sheet: number, count: number, fraction: number) => void): Model;
  fromOtherFormat?(bytes: Uint8Array, name: string, locale: string, timezone: string, language: string): Model;
  fromCsv?(bytes: Uint8Array, name: string, locale: string, timezone: string, language: string): Model;
  fromBytes(bytes: Uint8Array, language: string): Model;
}

const Engine = EngineModel as unknown as EngineStatic;

// Разбор цвета в движке (`resolveColor`) на каждый вызов создаёт JS-ошибки (перебор вариантов цвета), а сетка и
// фильтр вызывают его тысячи раз: ответ для одного цвета у книги один, поэтому он запоминается (по экземпляру книги).
{
  const proto = (EngineModel as unknown as { prototype: { resolveColor: (c: Color) => string } }).prototype;
  const original = proto.resolveColor;
  const memo = new WeakMap<object, Map<string, string>>();
  proto.resolveColor = function (this: object, color: Color): string {
    let known = memo.get(this);
    if (!known) { known = new Map(); memo.set(this, known); }
    const key = typeof color === 'string' ? color : JSON.stringify(color);
    const hit = known.get(key);
    if (hit !== undefined) return hit;
    const value = original.call(this, color);
    known.set(key, value);
    return value;
  };
}

export async function loadEngine(): Promise<void> {
  // Версия «одним файлом» (для браузера на старых системах): движок
  // вложен в страницу как base64 и не загружается отдельным файлом.
  const embedded = (globalThis as { __ENS_WASM_B64__?: string }).__ENS_WASM_B64__;
  if (embedded) {
    const bin = atob(embedded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    wasmMemory = (await init({ module_or_path: bytes })).memory;
    return;
  }
  wasmMemory = (await init()).memory;
}

let wasmMemory: WebAssembly.Memory | null = null;
/** Сколько мегабайт занимает линейная память движка в этом потоке (растёт, но не уменьшается). */
export function wasmMemoryMB(): number { return wasmMemory ? Math.round(wasmMemory.buffer.byteLength / 1048576) : 0; }

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// Локаль: 'ru' — запятая в числах, «;» между аргументами, даты дд.мм.гггг;
// 'en' — точка. Язык функций — русский (=СУММ); английские имена (=SUM)
// движок тоже понимает и показывает по-русски, как русский Excel.
const LANGUAGE = 'ru';

/** Шрифт новых книг (Параметры → Шрифт по умолчанию). */
export const newBookFont = { name: 'Times New Roman', size: 12 };

export function newWorkbook(locale: string, name = 'Книга1'): Model {
  const model = new Engine(name, locale, TZ, LANGUAGE);
  model.renameSheet(0, 'Лист1');
  // По желанию пользователя: в новых книгах — по центру по вертикали.
  try { model.setDefaultVerticalCenter(); } catch { /* старый движок */ }
  try { model.setDefaultFont(newBookFont.name, newBookFont.size); } catch { /* старый движок */ }
  model.flushSendQueue(); // переименование — не правка пользователя
  try { model.clearEnsChanges(); } catch { /* старый движок */ }
  return model;
}

/** Свободное имя для нового листа: Лист2, Лист3… */
export function nextSheetName(model: Model): string {
  const names = new Set(model.getWorksheetsProperties().map((p) => p.name.toLowerCase()));
  for (let n = 1; ; n++) if (!names.has(`лист${n}`)) return `Лист${n}`;
}

/** Книга из внутреннего формата движка (снимок для восстановления). */
export function fromBytes(bytes: Uint8Array): Model {
  return Engine.fromBytes(bytes, LANGUAGE);
}

export function openXlsx(bytes: Uint8Array, name: string, locale: string): Model {
  return Engine.fromXlsx(bytes, name, locale, TZ, LANGUAGE);
}

/** Как `openXlsx`, но во время чтения большого листа сообщает `progress(лист, всего листов, доля листа 0..1)` (для рабочего потока открытия). */
export function openXlsxProgress(bytes: Uint8Array, name: string, locale: string, progress: (sheet: number, count: number, fraction: number) => void): Model {
  if (!Engine.fromXlsxProgress) return Engine.fromXlsx(bytes, name, locale, TZ, LANGUAGE);
  return Engine.fromXlsxProgress(bytes, name, locale, TZ, LANGUAGE, progress);
}

/** Время по этапам последнего чтения xlsx (мс): zip, строки, стили, XML ячеек, объединения, сборка модели; пусто, если движок старый. */
export function takeOpenStages(): Record<string, number> {
  try { return Engine.takeOpenStages ? JSON.parse(Engine.takeOpenStages()) : {}; } catch { return {}; }
}

/** `.xls` (Excel 97–2003) или `.ods`: листы, значения, формулы, даты; оформление не переносится. */
export function openOtherFormat(bytes: Uint8Array, name: string, locale: string): Model {
  if (!Engine.fromOtherFormat) throw new Error('Движок не умеет открывать этот формат: обновите программу.');
  return Engine.fromOtherFormat(bytes, name, locale, TZ, LANGUAGE);
}

/** `.csv`: UTF-8 или Windows-1251, разделитель `;`, `,` или табуляция; значения — как при вводе. */
export function openCsv(bytes: Uint8Array, name: string, locale: string): Model {
  if (!Engine.fromCsv) throw new Error('Движок не умеет открывать CSV: обновите программу.');
  return Engine.fromCsv(bytes, name, locale, TZ, LANGUAGE);
}

/** Какой файл (по расширению): книга xlsx, другой формат таблицы или CSV. */
export function tableKind(fileName: string): 'xlsx' | 'other' | 'csv' {
  if (/\.csv$/i.test(fileName) || /\.txt$/i.test(fileName)) return 'csv';
  if (/\.(xls|ods)$/i.test(fileName)) return 'other';
  return 'xlsx';
}

/** Номер столбца → буквы (1 → A, 27 → AA). */
export function columnName(column: number): string {
  let name = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Буквы → номер столбца. */
export function columnNumber(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
