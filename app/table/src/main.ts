import '../../shared/src/styles.css';
import '../../shared/src/themes.css';
import '../../shared/src/themes2.css';
import './ribbon-fixed.css';
import { openMacroViewer } from './macro-viewer';
import { macrosAllowed, updateMacroBar } from './macro-bar';
import { listMacros, runMacro, type MacroRef, type RunHost } from './macro-run';
import { macroForKey } from './macro-keys';
import { ownMacrosAllowed, recordedModules, toggleRecording, toggleRelative, type RecordHost } from './macro-record';
import { bookOpened, forgetHandlers, type EventHost } from './macro-events';
import { reloadUserFunctions, syncUserFunctions, type UdfHost } from './macro-udf';
import { readFileModules, readModules, type VbaModule } from './macro-viewer';
import { findAssigned, openAssignMacro } from './macro-assign';
import { openMacroSecurity } from './macro-security-ui';
import { initPolicy } from './macro-policy';
import { allCommands, handleKey, keyLabel, matchScore, register, run } from '../../shared/src/commands';
import { openAnonymize, type AnonEngineFull } from './anonymize-ui';
import { openRestore } from './anonymize-restore-ui';
import { Anonymizer } from './anonymize-engine';
import { CHART_GALLERY, CHART_NAMES, CHART_TEMPLATES, chartIconSvg, isPieKind, parseRange, type ChartAxes, type ChartLook } from './chart';
import { addRangePicker, initRangePicker } from './rangepick';
import { newShape, SHAPE_GALLERY, SHAPE_NAMES, shapeSvgPath } from './shapes';
import { type BorderType, type CellStyle, type MergedCell, type RichRun, columnName, isExternalSheet, openCsv, openOtherFormat, realSheetCount, tableKind, columnNumber, fromBytes, loadEngine, wasmMemoryMB, newBookFont, newWorkbook, nextSheetName, openXlsx, type Area, type CellLinkInfo, type Model, type Validation } from './engine';
import { fontStack, loadFonts } from '../../shared/src/fonts';
import { initFind, showFind } from './findreplace';
import { boltApply, setOnBoltLay } from '../../shared/src/bolt';
import { boltCell, boltSlowOpen } from './bolt-table';
import { colonDividesCells, fixColonDivision, suggestArgumentFix, type FormulaFix } from './formulafix';
import { configureEggs, ensMessage, isEnsEgg } from '../../shared/src/eggs';
import { diffBooks, showDiff, showLog, type ChangesHost } from './changelog';
import { DEFAULT_PRINT, fromSaved, printAreaOf, printSheet, printTitles, renderPreview, toSaved } from './print';
import { exampleFor, type FunctionExample } from './examples';
import { askExpand, columnTitle, customSort, type SortRequest } from './sortdialog';
import { conditionalMenu, editRule, initConditional, manageRules, rectRef } from './cfdialog';
import { changeDecimals, formatCellsDialog, toggleGrouping } from './numfmt';
import { startSeasonAuto, seasonManualPick, setSeasonAuto, seasonThemeFor, seasonCheck, SEASON_HINT } from '../../shared/src/themes-season';
import { showThemeHelp } from '../../shared/src/themes-help';
import { migrateRemovedTheme, THEMES, isBuiltinTheme, allThemes, applyTheme, setHiddenThemes, themeHasOptions, openThemeSettings, readThemeFiles, setCustomThemes, systemReducesMotion, themeTemplate } from '../../shared/src/themes';
import { addFilter, filterAt, filtersOf, initFilter, openFilterPopup, removeFilter, resetFilters, type SheetFilter } from './filter';
import { hideBackstage, initBackstage, showBackstage } from './backstage';
import { ask, CLIPBOARD_READ_TIMEOUT_MS, copyText, openTarget, pickOpen, readFile, readText, withTimeout } from '../../shared/src/platform';
import { Grid, type OutlineGroup } from './grid';
import { FUNCTION_CATEGORIES } from './funclib';
import { openSymbols } from './symbols';
import { defineFromSelection, initNames, nameFormula, openNameManager } from './names';
import { icon, onRibbonDrawn, pickColor, renderRibbon, TABS } from '../../shared/src/ribbon';
import { consolidateDialog } from './consolidate';
import { addSlicer, syncSlicers } from './slicers';
import { pivotDialog, refreshPivots, type PivotHost } from './pivot-ui';
import { drawArrows, evaluateDialog, dependentsOf, Trace, type AuditHost } from './audit';
import { duplicatesDialog, goalSeekDialog, seriesDialog, textToColumnsDialog, type DataHost } from './data-tools';
import { attachFontPicker, missingFonts, missingFontsText } from '../../shared/src/font-picker';
import { FUNCTIONS } from './functions';
import { askValues, bookId, claimSheets, holdForNewBook, otherBooks, sendTo, setBookHost } from './books';
import { localeId, refreshShared, saveSettings, settings } from '../../shared/src/settings';
import * as desk from './desktop';
import { isDesktop, isTauri, openWindow } from '../../shared/src/platform';
import { isMobile } from '../../shared/src/mobile';
import { APP_VERSION } from './version';
import { initWhatsNew, showWhatsNew, type WhatsNewConfig } from '../../shared/src/whats-new';
import { noteOpen, perfRecording, recordPerfReport } from './perfreport';
import { installInputMenu } from '../../shared/src/input-menu';
import { installProblemReport } from '../../shared/src/problem-report';
import { logoMarkup, showStartupSplash } from '../../shared/src/splash';
import { tableLogo } from './logo';
import { OpenCancelled, lastOpenCurve, lastOpenStages, openErrorText, openXlsxLarge } from './open-xlsx';
import { BIG_BOOK_HINT, BIG_BOOK_NOTE } from './snapshot-guard';
import { scheduleRecalcOnOpen } from './recalc-open';

configureEggs({ name: 'ENS-Table', version: APP_VERSION, credits: [
  'Движок таблиц: IronCalc (MIT/Apache-2.0), доработан под русский интерфейс',
  '<b>Спасибо за идеи и испытания</b>',
  '<b>@Wedlor</b> (pikabu.ru/@Wedlor) — за идею связи между книгами',
  '<b>@Markonx</b> (pikabu.ru/@Markonx) — за идею понимать числа с пробелами',
  '<b>Иванов М. Ю.</b> — за испытания и множество идей',
] });

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LAST_ROW = 1_048_576;
const LAST_COLUMN = 16_384;

await Promise.all([loadEngine(), loadFonts()]);
newBookFont.name = settings.defaultFont;
newBookFont.size = settings.defaultFontSize;
let model: Model = newWorkbook(localeId());
model.setRecognizeDates(settings.recognizeDates);
let doc: desk.Doc = desk.newDoc();
window.__ensDoc = () => doc;

const grid = new Grid($('grid'), () => model);
// Для проверок в режиме разработки (в сборку не попадает).
if (import.meta.env.DEV) Object.assign(window, { __ens: { model: () => model, grid, insertShape: (k: number) => insertShape(k), splash: { logoMarkup, showStartupSplash, tableLogo }, season: { seasonThemeFor, seasonCheck, seasonManualPick, setSeasonAuto }, settings, run: (id: string) => run(id), mem: () => ({ wasmMB: wasmMemoryMB(), heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576) }), openStages: () => ({ stages: lastOpenStages, curve: lastOpenCurve }) } });
const nameBox = $<HTMLInputElement>('name-box');
const formula = $<HTMLTextAreaElement>('formula');
const editor = $<HTMLTextAreaElement>('cell-editor');
const status = $('status-stats');

// --- Редактирование ячейки ---

let editing = false;

/** Выделено несколько диапазонов (Ctrl+щелчок): действие — для каждого, как в Excel,
 *  а Ctrl+Z отменяет его целиком. Без них — просто fn(). */
function forEachRange(fn: () => void): void {
  const extra = grid.extraRanges;
  if (!extra.length) { fn(); return; }
  const keep = grid.sel;
  const mark = model.undoMark();
  try {
    for (const r of [...extra, keep]) {
      grid.sel = { row: r.r1, column: r.c1, r1: r.r1, c1: r.c1, r2: r.r2, c2: r.c2 };
      fn();
    }
  } finally {
    grid.sel = keep;
    grid.extraRanges = extra;
    model.mergeUndoSince(mark);
  }
  grid.invalidateLayout();
}

function selectionArea(): Area {
  const s = grid.sel;
  return { sheet: grid.sheet, row: s.r1, column: s.c1, width: s.c2 - s.c1 + 1, height: s.r2 - s.r1 + 1 };
}

/** Поле ввода всегда стоит на активной ячейке. Пока не редактируем, оно
 *  невидимо и только принимает ввод: так работают любые способы набора текста
 *  (клавиатура в любой раскладке, IME, экранная клавиатура, вставка). */
function placeEditor(): void {
  const r = grid.activeRect();
  const host = grid.scroller.getBoundingClientRect();
  editor.style.left = `${host.left + r.x}px`;
  editor.style.top = `${host.top + r.y}px`;
  editor.style.width = `${r.w}px`;
  // Шрифт — как у ячейки, высота — не меньше строки текста: в низких строках
  // (файлы с мелким шрифтом) набираемый текст иначе обрезался и был не виден.
  let font = { sz: 11, b: false, i: false, name: '' };
  try { font = model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font; } catch { /* по умолчанию */ }
  const px = Math.round((font.sz || 11) * 1.33 * grid.zoom);
  editor.style.font = `${font.i ? 'italic ' : ''}${font.b ? 'bold ' : ''}${px}px ${fontStack(font.name)}`;
  editor.style.lineHeight = '1.2';
  editor.style.height = `${Math.max(r.h, Math.ceil(px * 1.2) + 2)}px`;
  if (editing && settings.expandEditor) growEditor();
}

/** Поле ввода остаётся на экране при прокрутке и смене листа: выделяем его тенью и меткой с адресом ячейки. */
function syncEditorTag(): void {
  const tag = $('editor-tag');
  if (!editing || editor.classList.contains('away')) { tag.hidden = true; editor.classList.remove('floating'); return; }
  const er = editor.getBoundingClientRect();
  let away = grid.sheet !== editCell.sheet;
  if (!away) {
    const host = grid.scroller.getBoundingClientRect(), r = grid.cellRect(editCell.row, editCell.column);
    away = Math.abs(host.left + r.x - er.left) > 3 || Math.abs(host.top + r.y - er.top) > 3;
  }
  editor.classList.toggle('floating', away);
  tag.hidden = !away;
  if (!away) return;
  const sheetName = model.getWorksheetsProperties()[editCell.sheet]?.name ?? '';
  tag.textContent = `Ввод: ${sheetName}!${columnName(editCell.column)}${editCell.row}`;
  tag.style.left = `${er.left}px`;
  tag.style.top = `${er.top >= 22 ? er.top - 20 : er.bottom}px`;
}
grid.scroller.addEventListener('scroll', syncEditorTag);
setInterval(syncEditorTag, 250);

/** Настройка «Расширять поле ввода»: поле растёт вправо по мере набора.
 *  По умолчанию выключено — текст прокручивается внутри ячейки. */
const measure = document.createElement('canvas').getContext('2d')!;
function growEditor(): void {
  const r = grid.cellRect(grid.sel.row, grid.sel.column);
  const cs = getComputedStyle(editor);
  measure.font = `${cs.fontSize} ${cs.fontFamily}`;
  const need = measure.measureText(editor.value).width + 14;
  const max = grid.scroller.clientWidth - r.x - 4;
  editor.style.width = `${Math.min(Math.max(r.w, need), Math.max(r.w, max))}px`;
}

/** Режим ввода, как в Excel: «ввод» (начали печатать — стрелки завершают ввод)
 *  или «правка» (F2, двойной щелчок, щелчок в строке формул или по тексту в ячейке — стрелки двигают курсор
 *  по тексту, даже после «=» и знаков действия). F2 переключает режимы; мышью ячейки выбираются в обоих. */
let editMode: 'enter' | 'edit' = 'enter';

/** Ячейка, которую редактируют: при вводе формулы можно перейти на другой
 *  лист и выбрать ячейки там — результат запишется сюда. */
let editCell = { sheet: 0, row: 1, column: 1 };

function focusGrid(): void {
  placeEditor();
  editor.focus({ preventScroll: true });
}

// --- Rich text: оформление части текста при вводе ---

type Fmt = Omit<RichRun, 'text'>;
const fmtKey = (f: Fmt) => JSON.stringify([f.b, f.i, f.u, f.strike, f.sz, f.color, f.name, f.vert]);
/** Оформление каждого знака редактируемого текста (по индексу знака в строке JS). */
let rich: { fmt: Fmt[]; text: string } | null = null;
let lastEditInput: HTMLTextAreaElement | HTMLInputElement = editor;

function richFromModel(sheet: number, row: number, column: number): void {
  rich = null;
  try {
    const runs = model.getRichText(sheet, row, column);
    if (!runs) return;
    const fmt: Fmt[] = [];
    for (const r of runs) { const { text, ...f } = r; for (let i = 0; i < text.length; i++) fmt.push(f); }
    rich = { fmt, text: runs.map((r) => r.text).join('') };
  } catch { rich = null; }
}

/** Ввод изменил текст: вставленные знаки берут оформление соседнего слева. */
function richReconcile(value: string): void {
  if (!rich) rich = { fmt: [], text: '' };
  const old = rich.text;
  if (old === value) return;
  let p = 0;
  while (p < old.length && p < value.length && old[p] === value[p]) p++;
  let s = 0;
  while (s < old.length - p && s < value.length - p && old[old.length - 1 - s] === value[value.length - 1 - s]) s++;
  const inherit: Fmt = rich.fmt[p - 1] ?? rich.fmt[p] ?? {};
  const inserted = Array.from({ length: value.length - p - s }, () => inherit);
  rich.fmt = [...rich.fmt.slice(0, p), ...inserted, ...rich.fmt.slice(old.length - s)];
  rich.text = value;
}

/** Части текста с одинаковым оформлением; null, если оформления нет или это формула. */
function richRuns(value: string): RichRun[] | null {
  if (!rich || value.startsWith('=')) return null;
  richReconcile(value);
  const f = rich!.fmt;
  if (!f.some((x) => fmtKey(x) !== fmtKey({}))) return null;
  const runs: RichRun[] = [];
  for (let i = 0; i < value.length; i++) {
    const last = runs[runs.length - 1];
    if (last && fmtKey(f[i]) === fmtKey(f[i - 1])) last.text += value[i];
    else runs.push({ ...f[i], text: value[i] });
  }
  return runs;
}

/** Команда оформления при выделенной части текста в поле ввода — применяется к части, а не к ячейке. */
function richStyle(path: string, value: string): boolean {
  if (!editing) return false;
  const inp = lastEditInput;
  const a = inp.selectionStart ?? 0, b = inp.selectionEnd ?? 0;
  if (a === b || inp.value.startsWith('=')) return false;
  richReconcile(inp.value);
  const f = rich!.fmt;
  const part = f.slice(a, b);
  const all = (get: (x: Fmt) => unknown) => part.every((x) => !!get(x));
  const apply = (set: (x: Fmt) => Fmt) => { for (let i = a; i < b; i++) f[i] = set(f[i]); };
  switch (path) {
    case 'font.b': { const on = !all((x) => x.b); apply((x) => ({ ...x, b: on })); break; }
    case 'font.i': { const on = !all((x) => x.i); apply((x) => ({ ...x, i: on })); break; }
    case 'font.u': { const on = !all((x) => x.u); apply((x) => ({ ...x, u: on })); break; }
    case 'font.strike': { const on = !all((x) => x.strike); apply((x) => ({ ...x, strike: on })); break; }
    case 'font.color': if (/^#[0-9a-f]{6}$/i.test(value)) apply((x) => ({ ...x, color: value })); else return false; break;
    case 'font.size': { const n = Number(value); if (!(n > 0)) return false; apply((x) => ({ ...x, sz: n })); break; }
    case 'font.name': apply((x) => ({ ...x, name: value })); break;
    case 'font.vert_align': apply((x) => ({ ...x, vert: value === 'superscript' ? 1 : value === 'subscript' ? 2 : 0 })); break;
    default: return false;
  }
  showToast('Оформление части текста применится при вводе (Enter).');
  return true;
}

editor.addEventListener('input', () => { if (editing) richReconcile(editor.value); lastEditInput = editor; });
formula.addEventListener('input', () => { if (editing) richReconcile(formula.value); lastEditInput = formula; });
editor.addEventListener('focus', () => { lastEditInput = editor; });
formula.addEventListener('focus', () => { lastEditInput = formula; });

function startEdit(initial?: string): void {
  if (model.isSheetProtected(grid.sheet) && (model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.protection?.locked ?? true)) {
    showToast('Ячейка защищена от изменений. Снимите защиту листа (Рецензирование) или защиту ячейки.');
    return;
  }
  editMode = initial === undefined ? 'edit' : 'enter';
  editCell = { sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column };
  if (initial === undefined) richFromModel(grid.sheet, grid.sel.row, grid.sel.column); else rich = null;
  placeEditor();
  editor.value = initial ?? model.getCellContent(grid.sheet, grid.sel.row, grid.sel.column);
  formula.value = editor.value;
  editing = true;
  editor.classList.add('editing');
  if (settings.expandEditor) growEditor();
  editor.focus();
  editor.setSelectionRange(editor.value.length, editor.value.length);
}

/** Значение, с которым пользователь согласился вопреки проверке данных. */
let approvedValue: string | null = null;
let askingNotice = false;

function commitEdit(dRow: number, dCol: number): void {
  if (!editing || askingNotice) return;
  endPoint();
  const s = editCell;
  // «:» не у ячеек — деление (=10:2, =(A1+B1):C1): при вводе заменяем на «/» (Р7 и школьная запись); диапазоны не трогаем.
  const colon = fixColonDivision(activeValue(), colonDividesCells());
  const value = colon.fixed;
  if (isEnsEgg(value)) { cancelEdit(); showToast(ensMessage()); return; }
  const before = model.getCellStyle(s.sheet, s.row, s.column).style.num_fmt;
  const mark = model.undoMark();
  const notice = value.startsWith('=') ? null : model.getValidationNotice(s.sheet, s.row, s.column, value);
  if (notice && approvedValue !== value) {
    // Вопрос асинхронный: правка остаётся открытой, после согласия ввод повторяется.
    askingNotice = true;
    const soft = notice.style === 1;
    void ask(`${notice.title ? `${notice.title}\n\n` : ''}${notice.message}\n\n${soft ? 'Продолжить?' : 'Оставить это значение?'}`, soft ? 'Продолжить' : 'Оставить', soft ? 'Отмена' : 'Править').then((yes) => {
      askingNotice = false;
      if (!editing || editCell !== s) return;
      if (yes) {
        approvedValue = fixColonDivision(activeValue(), colonDividesCells()).fixed;
        try { commitEdit(dRow, dCol); } finally { approvedValue = null; }
      } else (editor.classList.contains('away') ? formula : editor).focus();
    });
    return;
  }
  try {
    // «1 1/2» — число 1,5 с форматом «Дробный» (# ?/?), как в Excel; в ячейке «Общий» и только такой ввод.
    const frac = /^(-?)(\d+) +(\d+)\/(\d+)$/.exec(value.trim());
    if (frac && Number(frac[4]) > 0 && Number(frac[3]) < Number(frac[4]) * 1000 && before.toLowerCase() === 'general') {
      const num = (Number(frac[2]) + Number(frac[3]) / Number(frac[4])) * (frac[1] ? -1 : 1);
      const text = String(Math.round(num * 1e12) / 1e12);
      model.setUserInput(s.sheet, s.row, s.column, settings.decimal === 'comma' ? text.replace('.', ',') : text);
      const den = frac[4].length;
      model.updateRangeStyle({ sheet: s.sheet, row: s.row, column: s.column, width: 1, height: 1 }, 'num_fmt', den > 2 ? '# ???/???' : den > 1 ? '# ??/??' : '# ?/?');
    } else if (/^-?\d+\/\d+$/.test(value.trim()) && /\?\/[?\d]/.test(before) && Number(value.trim().split('/')[1]) > 0) {
      // В ячейке с дробным форматом «1/2» — число 0,5 (в «Общем» это была бы дата или текст, как в Excel).
      const [n, d] = value.trim().split('/').map(Number);
      const text = String(Math.round((n / d) * 1e12) / 1e12);
      model.setUserInput(s.sheet, s.row, s.column, settings.decimal === 'comma' ? text.replace('.', ',') : text);
    } else {
      const runs = richRuns(value);
      if (runs) model.setRichText(s.sheet, s.row, s.column, runs);
      else model.setUserInput(s.sheet, s.row, s.column, value);
    }
    // Текст в несколько строк (Alt+Enter) — сразу с переносом, как в Excel.
    if (!value.startsWith('=') && value.includes('\n') && !model.getCellStyle(s.sheet, s.row, s.column).style.alignment?.wrap_text) {
      model.updateRangeStyle({ sheet: s.sheet, row: s.row, column: s.column, width: 1, height: 1 }, 'alignment.wrap_text', 'true');
    }
    widenForNumber(s.sheet, s.row, s.column, value, mark);
  } catch (err) {
    const text = String((err as Error)?.message ?? err).replace(/^Error: /, '');
    showToast(/защищ/.test(text) ? 'Доступ к ячейке запрещён' : `Не удалось записать значение: ${text}`);
  }
  if (value.startsWith('=') && model.getCellType(s.sheet, s.row, s.column) === 16
    && ['#ОШИБКА!', '#ERROR!'].includes(model.getFormattedCellValue(s.sheet, s.row, s.column))) {
    // Как Excel: недописанную формулу («=B5+») не записываем, ввод продолжается.
    model.undo();
    const hint = suggestArgumentFix(value);
    showToast(hint
      ? `Неверное число аргументов в «${hint.fn}»: «${hint.was}» читается как одно число. Если нужны два аргумента, замените запятую на «;» — «${hint.now}».`
      : 'В формуле ошибка: она не дописана, в ней лишний символ или неверное число аргументов. Исправьте её или нажмите Esc, чтобы отменить ввод.');
    const inp = editor.classList.contains('away') ? formula : editor;
    inp.focus();
    return;
  }
  if (colon.count) showToast(`«:» в формуле заменено на «/» (деление): ${value}. Ctrl+Z отменяет ввод.`);
  editing = false;
  rich = null;
  editor.classList.remove('editing', 'away');
  showRefs();
  const after = model.getCellStyle(s.sheet, s.row, s.column).style.num_fmt;
  editor.value = '';
  if (grid.sheet !== s.sheet) setSheet(s.sheet, false);
  fitRows(s.row, s.row);
  grid.select(s.row, s.column);
  if (after !== before) offerFormatUndo(s.row, s.column, before, after);
  grid.render();
  grid.move(dRow, dCol, false);
  focusGrid();
}

/** Как Excel: введённое число в «Общем» формате не влезло в столбец стандартной ширины — столбец
 *  расширяется, чтобы число было видно целиком, а не «1,0101E+12». Одна отмена вместе с вводом. */
function widenForNumber(sheet: number, row: number, column: number, value: string, mark: number): void {
  if (value.startsWith('=') || model.getCellType(sheet, row, column) !== 1) return;
  if (model.getCellStyle(sheet, row, column).style.num_fmt.toLowerCase() !== 'general') return;
  if (Math.abs(model.getColumnWidth(sheet, column) - 90) > 0.5) return; // ширину задавали вручную
  const shown = model.getFormattedCellValue(sheet, row, column);
  if (!/E[+-]\d+$/.test(shown)) return;
  const full = model.formatCellValueAs(sheet, row, column, '0.##############').replace(/[.,]$/, '');
  const f = model.getCellStyle(sheet, row, column).style.font;
  measure.font = `${f.i ? 'italic ' : ''}${f.b ? 'bold ' : ''}${Math.round((f.sz ?? 11) * 1.33)}px ${fontStack(f.name)}`;
  const px = Math.ceil(measure.measureText(full).width + 12);
  if (px <= 90 || px > 400) return;
  model.setColumnsWidth(sheet, column, column, px);
  model.mergeUndoSince(mark);
  grid.invalidateLayout();
}

/** Текст ввода: при работе с другим листом он в строке формул. */
function activeValue(): string {
  return editor.classList.contains('away') ? formula.value : editor.value;
}

function cancelEdit(): void {
  endPoint();
  editing = false;
  rich = null;
  editor.classList.remove('editing', 'away');
  showRefs();
  editor.value = '';
  if (grid.sheet !== editCell.sheet) setSheet(editCell.sheet, false);
  grid.select(editCell.row, editCell.column);
  updateFormulaBar();
  focusGrid();
}

editor.addEventListener('input', () => {
  if (!editing) {
    // Первый введённый символ начинает редактирование, как в Excel.
    editing = true;
    editMode = 'enter';
    editCell = { sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column };
    editor.classList.add('editing');
  }
  endPoint();
  if (clip?.cut) dropClip();
  formula.value = editor.value;
  showRefs();
  if (settings.expandEditor) growEditor();
});

// --- Выбор ячеек для формулы стрелками и мышью (как в Excel) ---
// После «=», оператора, «(» или «;» стрелка или щелчок вставляют ссылку на
// ячейку; Shift+стрелка или протяжка мышью — диапазон. Следующий набранный
// символ закрепляет ссылку. Работает и в ячейке, и в строке формул.

interface Point { start: number; end: number; anchorRow: number; anchorCol: number; row: number; col: number }
let point: Point | null = null;

function activeInput(): HTMLInputElement | HTMLTextAreaElement {
  return document.activeElement === formula ? formula : editor;
}

function canPoint(inp: HTMLInputElement | HTMLTextAreaElement): boolean {
  const v = inp.value;
  if (!v.startsWith('=')) return false;
  const caret = inp.selectionStart ?? v.length;
  if (point && caret === point.end) return true;
  if (inp.selectionStart !== inp.selectionEnd) return false;
  return /[=+\-*/^&(;,:<>]\s*$/.test(v.slice(0, caret));
}

function pointText(p: Point): string {
  const r1 = Math.min(p.anchorRow, p.row), r2 = Math.max(p.anchorRow, p.row);
  const c1 = Math.min(p.anchorCol, p.col), c2 = Math.max(p.anchorCol, p.col);
  const a = `${columnName(c1)}${r1}`;
  const ref = r1 === r2 && c1 === c2 ? a : `${a}:${columnName(c2)}${r2}`;
  if (grid.sheet === editCell.sheet) return ref;
  const name = model.getWorksheetsProperties()[grid.sheet].name;
  return `${/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`}!${ref}`;
}

function applyPoint(inp: HTMLInputElement | HTMLTextAreaElement, row: number, col: number, extend: boolean): void {
  row = Math.max(1, row); col = Math.max(1, col);
  if (!point) {
    const caret = inp.selectionStart ?? inp.value.length;
    point = { start: caret, end: caret, anchorRow: row, anchorCol: col, row, col };
  } else if (extend) {
    point.row = row; point.col = col;
  } else {
    point.anchorRow = point.row = row; point.anchorCol = point.col = col;
  }
  const text = pointText(point);
  inp.value = inp.value.slice(0, point.start) + text + inp.value.slice(point.end);
  point.end = point.start + text.length;
  inp.setSelectionRange(point.end, point.end);
  (inp === editor ? formula : editor).value = inp.value;
  showRefs();
  grid.pointRange = {
    r1: Math.min(point.anchorRow, point.row), c1: Math.min(point.anchorCol, point.col),
    r2: Math.max(point.anchorRow, point.row), c2: Math.max(point.anchorCol, point.col),
  };
  grid.ensureVisible(row, col);
  grid.render();
}

function endPoint(): void {
  if (!point) return;
  point = null;
  grid.pointRange = null;
  grid.render();
}

const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** Клавиши во время редактирования (в ячейке или в строке формул). */
function editKey(e: KeyboardEvent): void {
  const inp = activeInput();
  const d = ARROWS[e.key];
  if (d && !e.ctrlKey && !e.altKey && editMode === 'enter' && canPoint(inp)) {
    e.preventDefault();
    const from = point ? { row: point.row, col: point.col }
      : grid.sheet === editCell.sheet ? { row: editCell.row, col: editCell.column } : { row: grid.sel.row, col: grid.sel.column };
    applyPoint(inp, from.row + d[0], from.col + d[1], e.shiftKey && point !== null);
    return;
  }
  // Ctrl+B / I / U по выделенной части текста — оформление части (rich text).
  const rk = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? ({ KeyB: 'font.b', KeyI: 'font.i', KeyU: 'font.u' } as Record<string, string>)[e.code] : undefined;
  if (rk) { lastEditInput = inp; if (richStyle(rk, '')) { e.preventDefault(); return; } }
  if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) endPoint();
  if (e.key === 'Enter' && e.altKey) {
    // Alt+Enter — новая строка внутри ячейки (и в ячейке, и в строке формул), как в Excel.
    e.preventDefault();
    const at = inp.selectionStart ?? inp.value.length, end = inp.selectionEnd ?? at;
    inp.value = inp.value.slice(0, at) + '\n' + inp.value.slice(end);
    inp.setSelectionRange(at + 1, at + 1);
    (inp === editor ? formula : editor).value = inp.value;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); commitEdit(e.shiftKey ? -1 : 1, 0); }
  else if (e.key === 'Tab') { e.preventDefault(); commitEdit(0, e.shiftKey ? -1 : 1); }
  else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
  else if (e.key === 'F2') { e.preventDefault(); editMode = editMode === 'enter' ? 'edit' : 'enter'; }
  else if (d && editMode === 'enter' && inp === editor) {
    // Режим «ввод»: стрелка завершает ввод и переходит к соседней ячейке.
    e.preventDefault();
    commitEdit(d[0], d[1]);
  }
}

grid.onPointer = (row, column, phase, shift) => {
  if (!editing) return false;
  const inp = activeInput();
  if (phase === 'down') {
    if (!canPoint(inp)) return false;
    applyPoint(inp, row, column, shift && point !== null);
    return true;
  }
  if (!point) return false;
  applyPoint(inp, row, column, true);
  return true;
};

grid.beforeSelect = () => {
  if (editing) commitEdit(0, 0);
  return !editing; // формула с ошибкой — ввод продолжается
};

editor.addEventListener('keydown', (e) => {
  if (!editing) { gridKey(e); return; }
  editKey(e);
});
// Поле ввода потеряло фокус: щелчок по ленте, другому полю — ввод завершается.
// Не завершаем, если фокус ушёл в строку формул (или ввод на другом листе) и
// если переключились в другое окно: в Excel ввод при этом тоже продолжается.
// Решаем после того, как фокус «осел»: во время blur в WebView2 (Windows)
// activeElement — ещё <body>, и раньше формула записывалась недописанной.
editor.addEventListener('blur', () => setTimeout(() => {
  const now = document.activeElement;
  if (!editing || editor.classList.contains('away') || now === formula || now === editor || !document.hasFocus()) return;
  if (now && (now.closest('#recovery') || now.closest('#context-menu') || now.closest('#context-submenu'))) return;
  commitEdit(0, 0);
}, 0));

formula.addEventListener('focus', () => { if (!editing) { startEdit(); formula.focus(); } showRefs(); });
formula.addEventListener('input', () => { endPoint(); editor.value = formula.value; showRefs(); });
formula.addEventListener('scroll', () => syncMirror());
formula.addEventListener('blur', () => setTimeout(() => {
  const now = document.activeElement;
  if (!editing || now === formula || now === editor || !document.hasFocus()) return;
  if (now && (now.closest('#recovery') || now.closest('#context-menu') || now.closest('#context-submenu') || now.closest('.sheet-tabs'))) return;
  commitEdit(0, 0);
}, 0));
formula.addEventListener('keydown', (e) => editKey(e));
// Щелчок по тексту — «правка», как в Excel. Переходы фокуса из кода (другой лист) режим не меняют.
formula.addEventListener('pointerdown', () => { editMode = 'edit'; });
editor.addEventListener('pointerdown', () => { if (editing) editMode = 'edit'; });

// §3: Ctrl+щелчок по ссылке в строке формул — переход к ячейке.
const REF = /(?:'([^']+)'|([A-Za-zА-Яа-я_][\wА-Яа-я.]*))?!?\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?/g;

interface Ref { sheet?: string; row: number; column: number; row2?: number; column2?: number; text: string; start: number; end: number }

function refsIn(text: string): Ref[] {
  const out: Ref[] = [];
  // Строчные буквы («=b5») — тоже ссылки; длина строки при этом не меняется.
  for (const m of text.toUpperCase().matchAll(REF)) {
    const after = text[m.index! + m[0].length];
    if (after === '(' || (after && /[\wА-Яа-я]/.test(after))) continue; // LOG10( — функция, не ячейка
    const sheet = m[1] ?? (m[0].includes('!') ? m[2] : undefined);
    out.push({
      sheet, column: columnNumber(m[3]), row: Number(m[4]),
      column2: m[5] ? columnNumber(m[5]) : undefined, row2: m[6] ? Number(m[6]) : undefined,
      text: m[0], start: m.index!, end: m.index! + m[0].length,
    });
  }
  return out;
}

/** Перетащили цветную рамку ссылки: правим её в тексте формулы, знаки $ сохраняются. */
grid.onRefDrag = (id, rect) => {
  if (!editing) return;
  const inp = activeInput();
  const ref = refsIn(inp.value)[id];
  if (!ref) return;
  const corner = (part: string | undefined, row: number, column: number) => {
    const m = /(\$?)([A-Z]+)(\$?)(\d+)/i.exec(part ?? '');
    return `${m?.[1] ?? ''}${columnName(column)}${m?.[3] ?? ''}${row}`;
  };
  const parts = ref.text.slice(ref.text.lastIndexOf('!') + 1).split(':');
  const prefix = ref.text.slice(0, ref.text.lastIndexOf('!') + 1);
  const single = rect.r1 === rect.r2 && rect.c1 === rect.c2 && parts.length === 1;
  const next = prefix + corner(parts[0], rect.r1, rect.c1) + (single ? '' : `:${corner(parts[1] ?? parts[0], rect.r2, rect.c2)}`);
  inp.value = inp.value.slice(0, ref.start) + next + inp.value.slice(ref.end);
  inp.setSelectionRange(ref.start + next.length, ref.start + next.length);
  (inp === editor ? formula : editor).value = inp.value;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
};

function jumpMark(dir: 1 | -1): void {
  const next = grid.nextMark(dir);
  if (!next) { showToast('Меток нет: сделайте двойной щелчок по номеру строки или букве столбца (Shift — красная, Ctrl — зелёная).'); return; }
  if (next.kind === 'row') grid.select(next.index, grid.sel.column);
  else grid.select(grid.sel.row, next.index);
}

/** Положение текста активной ячейки: 'superscript', 'subscript' или 'baseline'. */
const vertAlignOfStyle = (st: CellStyle) => (st.font as { vert_align?: string }).vert_align ?? 'baseline';
const vertAlignOf = () => vertAlignOfStyle(model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style);

/** Вставить знак в редактируемую ячейку (если ввода нет — начать его с текущего содержимого). */
function insertSymbol(text: string): void {
  if (!editing) startEdit(model.getCellContent(grid.sheet, grid.sel.row, grid.sel.column));
  const inp = activeInput();
  const at = inp.selectionStart ?? inp.value.length, end = inp.selectionEnd ?? at;
  inp.value = inp.value.slice(0, at) + text + inp.value.slice(end);
  inp.setSelectionRange(at + text.length, at + text.length);
  (inp === editor ? formula : editor).value = inp.value;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Вставить функцию из каталога: в редактируемую ячейку, а если ввода нет — в начало ввода формулы. */
function insertFunctionText(name: string): void {
  if (!editing) { startEdit(`=${name}(`); return; }
  const inp = activeInput();
  const at = inp.selectionStart ?? inp.value.length, end = inp.selectionEnd ?? at;
  const head = inp.value.startsWith('=') ? '' : '=';
  const text = `${head}${name}(`;
  inp.value = inp.value.slice(0, at) + text + inp.value.slice(end);
  inp.setSelectionRange(at + text.length, at + text.length);
  (inp === editor ? formula : editor).value = inp.value;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.focus();
}

const backStack: { sheet: number; row: number; column: number }[] = [];

function goTo(ref: Ref): void {
  backStack.push({ sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column });
  if (ref.sheet) {
    const index = model.getWorksheetsProperties().findIndex((p) => p.name.toLowerCase() === ref.sheet!.toLowerCase());
    if (index >= 0) setSheet(index);
  }
  if (ref.row2 !== undefined && ref.column2 !== undefined) {
    // Диапазон (C9:C12) выделяется целиком.
    grid.selectRange(Math.min(ref.row, ref.row2), Math.min(ref.column, ref.column2),
      Math.max(ref.row, ref.row2), Math.max(ref.column, ref.column2));
  } else {
    grid.select(ref.row, ref.column);
  }
  focusGrid();
}

/** Подсветка областей на листах: «A1:C5», «5:7» (строки), «B:D» (столбцы). */
function markAreas(items: [string, string][] | null): void {
  const props = model.getWorksheetsProperties();
  const list: { sheet: number; r1: number; c1: number; r2: number; c2: number }[] = [];
  for (const [name, areas] of items ?? []) {
    const sheet = props.findIndex((p) => p.name === name);
    if (sheet < 0) continue;
    for (const a of areas.split(' ').filter(Boolean).slice(0, 2000)) {
      const rows = /^(\d+):(\d+)$/.exec(a), cols = /^([A-Z]+):([A-Z]+)$/.exec(a);
      if (rows) list.push({ sheet, r1: +rows[1], c1: 1, r2: +rows[2], c2: 16_384 });
      else if (cols) list.push({ sheet, r1: 1, c1: columnNumber(cols[1]), r2: 1_048_576, c2: columnNumber(cols[2]) });
      else { const r = refsIn(a)[0]; if (r) list.push({ sheet, r1: r.row, c1: r.column, r2: r.row2 ?? r.row, c2: r.column2 ?? r.column }); }
    }
  }
  grid.setMarks(list);
}

/** «Сравнить с другой версией»: выбрать файл и показать, где ячейки отличаются. */
async function compareWithFile(): Promise<void> {
  const path = await pickOpen();
  if (!path) return;
  try {
    const other = fromBytes(await readFile(path));
    showDiff(changesHost, path.replace(/^.*[\\/]/, ''), diffBooks(model, other));
  } catch (e) { showToast(`Не удалось открыть файл для сравнения: ${(e as Error).message ?? e}`); }
}

const changesHost: ChangesHost = { goTo: (s, a) => goToArea(s, a), mark: markAreas, compare: () => void compareWithFile() };

/** Переход к листу и области из журнала изменений: «A1:C5», «5:7» (строки), «B:D» (столбцы). */
function goToArea(sheet: string, area: string): void {
  const index = model.getWorksheetsProperties().findIndex((p) => p.name === sheet);
  if (index < 0) { showToast(`Листа «${sheet}» в книге уже нет.`); return; }
  if (index !== grid.sheet) setSheet(index);
  const rows = /^(\d+):(\d+)$/.exec(area);
  const cols = /^([A-Z]+):([A-Z]+)$/.exec(area);
  if (rows) grid.selectRange(Number(rows[1]), 1, Number(rows[2]), 16_384);
  else if (cols) grid.selectRange(1, columnNumber(cols[1]), 1_048_576, columnNumber(cols[2]));
  else {
    const r = refsIn(area)[0];
    if (r) goTo({ ...r, sheet: undefined });
  }
  focusGrid();
}

formula.addEventListener('click', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const at = formula.selectionStart ?? 0;
  const ref = refsIn(formula.value).find((r) => at >= r.start && at <= r.end);
  if (ref) { e.preventDefault(); cancelEdit(); goTo(ref); }
});

// --- Цветные ссылки формулы: ячейки на листе и текст в строке формул ---

const REF_COLORS = ['#2f6fd1', '#c0392b', '#7b3fb5', '#1e8449', '#d35400', '#b8860b', '#c2185b', '#00838f'];
const mirror = $('formula-mirror');

function showRefs(): void {
  const value = editing ? activeValue() : '';
  const refs = value.startsWith('=') ? refsIn(value) : [];
  const names = model.getWorksheetsProperties().map((p) => p.name.toLowerCase());
  const colorOf = new Map<string, string>();
  const colored = refs.map((r, index) => {
    const key = r.text.toUpperCase().replace(/\$/g, '');
    if (!colorOf.has(key)) colorOf.set(key, REF_COLORS[colorOf.size % REF_COLORS.length]);
    return { ...r, color: colorOf.get(key)!, index };
  });
  grid.refHighlights = colored
    .filter((r) => (r.sheet ? names.indexOf(r.sheet.toLowerCase()) : editCell.sheet) === grid.sheet)
    .map((r) => ({
      r1: Math.min(r.row, r.row2 ?? r.row), r2: Math.max(r.row, r.row2 ?? r.row),
      c1: Math.min(r.column, r.column2 ?? r.column), c2: Math.max(r.column, r.column2 ?? r.column), color: r.color, id: r.index,
    }));
  grid.render();
  // Строка формул: под прозрачным текстом поля — тот же текст с цветными ссылками.
  const show = colored.length > 0 && document.activeElement === formula;
  formula.classList.toggle('colored', show);
  mirror.hidden = !show;
  if (!show) return;
  let html = '', at = 0;
  for (const r of colored) {
    html += escapeHtml(value.slice(at, r.start)) + `<span style="color:${r.color}">${escapeHtml(value.slice(r.start, r.end))}</span>`;
    at = r.end;
  }
  mirror.innerHTML = html + escapeHtml(value.slice(at));
  syncMirror();
}

function syncMirror(): void {
  mirror.style.transform = `translateY(${-formula.scrollTop}px)`;
}

// --- Высота строки формул: потянуть за нижний край или ⌄ (как в Excel) ---
const fxBar = document.querySelector<HTMLElement>('.formula-bar')!;
const fxExpand = $<HTMLButtonElement>('formula-expand');
const FX_MIN = 26;
function setFormulaHeight(px: number, save = true): void {
  const h = Math.round(Math.max(FX_MIN, Math.min(px, window.innerHeight * 0.5)));
  fxBar.style.setProperty('--formula-h', `${h}px`);
  fxExpand.classList.toggle('open', h > FX_MIN);
  fxExpand.title = h > FX_MIN ? 'Свернуть строку формул (Ctrl+Shift+U)' : 'Развернуть строку формул (Ctrl+Shift+U)';
  if (save) { settings.formulaHeight = h; saveSettings(); }
  grid.invalidateLayout();
  if (!editing) placeEditor();
}
function toggleFormulaHeight(): void {
  const now = settings.formulaHeight > FX_MIN ? settings.formulaHeight : FX_MIN;
  setFormulaHeight(now > FX_MIN ? FX_MIN : Math.max(settings.formulaExpanded || 0, 18 * 4 + 8));
}
setFormulaHeight(settings.formulaHeight || FX_MIN, false);
fxExpand.addEventListener('mousedown', (e) => e.preventDefault());
fxExpand.addEventListener('click', toggleFormulaHeight);
$('formula-grip').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const grip = e.currentTarget as HTMLElement;
  const startY = e.clientY, startH = settings.formulaHeight || FX_MIN;
  grip.classList.add('dragging');
  const move = (ev: MouseEvent) => setFormulaHeight(startH + ev.clientY - startY, false);
  const up = (ev: MouseEvent) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    grip.classList.remove('dragging');
    setFormulaHeight(startH + ev.clientY - startY);
    if (settings.formulaHeight > FX_MIN) { settings.formulaExpanded = settings.formulaHeight; saveSettings(); }
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// --- §4: формат, изменённый вводом, можно сразу вернуть ---

const chip = $('format-chip');
let chipTimer = 0;

function formatName(fmt: string): string {
  if (/[dmy]/i.test(fmt) && !/[#0]/.test(fmt)) return 'Дата';
  if (fmt.includes('%')) return 'Процентный';
  if (/[$€₽]/.test(fmt)) return 'Денежный';
  if (fmt === '@') return 'Текстовый';
  if (/\?\/[?\d]/.test(fmt)) return 'Дробный';
  return fmt === 'general' ? 'Общий' : 'Числовой';
}

function offerFormatUndo(row: number, column: number, before: string, after: string): void {
  const sheet = grid.sheet;
  const r = grid.cellRect(row, column);
  const host = grid.scroller.getBoundingClientRect();
  chip.innerHTML = `Формат изменён на «${formatName(after)}» <button>Вернуть «${formatName(before)}»</button>`;
  chip.style.left = `${host.left + r.x}px`;
  chip.style.top = `${host.top + r.y + r.h + 4}px`;
  chip.hidden = false;
  chip.querySelector('button')!.onclick = () => {
    model.updateRangeStyle({ sheet, row, column, width: 1, height: 1 }, 'num_fmt', before);
    chip.hidden = true;
    grid.render();
    focusGrid();
  };
  clearTimeout(chipTimer);
  chipTimer = window.setTimeout(() => (chip.hidden = true), 8000);
}

// --- Ctrl+стрелки: к краю области данных, как в Excel ---

function dataEdge(row: number, column: number, dRow: number, dCol: number): { row: number; column: number } {
  const vertical = dRow !== 0;
  const dir = vertical ? dRow : dCol;
  const pos = vertical ? row : column;
  const limit = dir > 0 ? (vertical ? LAST_ROW : LAST_COLUMN) : 1;
  const filled = new Set(vertical ? model.getRowsWithData(grid.sheet, column) : model.getColumnsWithData(grid.sheet, row));
  const has = (p: number) => filled.has(p);
  let target: number;
  if (has(pos) && has(pos + dir)) {
    // Внутри блока данных — к его концу.
    target = pos;
    while (target !== limit && has(target + dir)) target += dir;
  } else {
    // К ближайшей заполненной ячейке, иначе к краю листа.
    const next = [...filled].filter((p) => (dir > 0 ? p > pos : p < pos));
    target = next.length ? (dir > 0 ? Math.min(...next) : Math.max(...next)) : limit;
  }
  return vertical ? { row: target, column } : { row, column: target };
}

// --- Поле имени: ввод адреса (B12, Лист2!A1) ---

nameBox.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const typed = nameBox.value.trim();
  const ref = refsIn(typed.toUpperCase())[0];
  // Адрес («B12», «Лист2!A1:B3») — переход; иначе имя: есть — переход, нет — выделение получает это имя.
  if (ref && ref.text === typed.toUpperCase().replace(/\$/g, '')) { goTo(ref); return; }
  const known = typed ? nameFormula(typed) : null;
  if (known) { const target = refsIn(known.toUpperCase())[0]; if (target) goTo(target); }
  else if (typed && !ref) defineFromSelection(typed);
  else if (ref) goTo(ref);
  updateFormulaBar();
  focusGrid();
});

// --- Строка формул и строка состояния следуют за выделением ---

function updateFormulaBar(): void {
  const s = grid.sel;
  nameBox.value = `${columnName(s.column)}${s.row}`;
  if (!editing) formula.value = model.getCellContent(grid.sheet, s.row, s.column);
}

/** Число из отображаемого значения с учётом разделителей локали. */
function parseShown(text: string): number {
  let t = text.replace(/[\s ]/g, '');
  t = settings.decimal === 'comma' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  return Number(t.replace(/[^\d.\-E]/g, ''));
}

/** Скрытые строки листа (высота 0) одним вызовом к движку, а не по строке (на большом фильтре — секунды). */
function hiddenRowSet(sheet: number): Set<number> {
  const flat = model.getRowLayout(sheet);
  const hidden = new Set<number>();
  for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i + 1] === 0) hidden.add(flat[i]);
  return hidden;
}

function updateStatus(): void {
  let count = 0, numbers = 0, sum = 0;
  // Целые строки и столбцы, как в Excel: считаем только по занятой области листа.
  const used = model.getSheetDimension(grid.sheet);
  const ranges = [grid.sel, ...grid.extraRanges];
  let cells = 0;
  const clipped = ranges.map((r) => {
    const c = { r1: r.r1, c1: r.c1, r2: Math.min(r.r2, Math.max(used[2], r.r1)), c2: Math.min(r.c2, Math.max(used[3], r.c1)) };
    cells += (c.r2 - c.r1 + 1) * (c.c2 - c.c1 + 1);
    return c;
  });
  const total = ranges.reduce((n, r) => n + (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1), 0);
  if (total > 1 && cells <= 2_000_000) {
    // Небольшой диапазон (в том числе объединённая ячейка из 1С): опрашиваем сами ячейки. Список заполненных строк столбца и набор скрытых
    // строк листа строятся по всему листу (на 400 тысячах строк — по 250 мс на каждый щелчок).
    const small = cells <= 5_000;
    const hiddenRows = small ? new Set<number>() : hiddenRowSet(grid.sheet);
    for (const s of clipped) {
      for (let c = s.c1; c <= s.c2; c++) {
        if (small) {
          for (let r = s.r1; r <= s.r2; r++) {
            if (grid.rowHidden(r)) continue;
            const text = model.getFormattedCellValue(grid.sheet, r, c);
            if (!text) continue;
            count++;
            if (model.getCellType(grid.sheet, r, c) === 1) {
              const v = parseShown(text);
              if (Number.isFinite(v)) { numbers++; sum += v; }
            }
          }
          continue;
        }
        // Заполненные строки столбца — одним вызовом: пустые ячейки не опрашиваем.
        for (const r of model.getRowsWithData(grid.sheet, c)) {
          if (r < s.r1 || r > s.r2 || hiddenRows.has(r)) continue; // скрытые и отфильтрованные не считаем
          const text = model.getFormattedCellValue(grid.sheet, r, c);
          if (!text) continue;
          count++;
          if (model.getCellType(grid.sheet, r, c) === 1) {
            const v = parseShown(text);
            if (Number.isFinite(v)) { numbers++; sum += v; }
          }
        }
      }
    }
  }
  const fmt = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 5 });
  const f = filterAt(grid.sheet, grid.sel.row, grid.sel.column);
  if (f && f.criteria.size && count <= 1) {
    let shown = f.r2 - f.r1;
    for (const r of hiddenRowSet(grid.sheet)) if (r > f.r1 && r <= f.r2) shown--;
    status.innerHTML = `<span class="stat cnt">Найдено записей: ${shown} из ${f.r2 - f.r1}</span>`;
    return;
  }
  status.innerHTML = count > 1
    ? `<span class="stat avg">Среднее: ${numbers ? fmt(sum / numbers) : '—'}</span>` +
      `<span class="stat cnt">Количество: ${count}</span>` +
      `<span class="stat sum">Сумма: ${fmt(sum)}</span>`
    : '';
}

// --- Масштаб листа: Ctrl + колесо и кнопки в строке состояния ---

const zoomVal = $<HTMLButtonElement>('zoom-val');
grid.onZoom = (z) => { zoomVal.textContent = `${Math.round(z * 100)}%`; placeEditor(); };
$('zoom-in').addEventListener('click', () => grid.setZoom(grid.zoom * 1.1));
$('zoom-out').addEventListener('click', () => grid.setZoom(grid.zoom / 1.1));
zoomVal.addEventListener('click', () => grid.setZoom(1));
// Браузер (Chrome, «Муром») масштабирует всю страницу по Ctrl + колесо и Ctrl +/−: запрещаем,
// колесо над листом меняет только масштаб листа (grid.ts).
document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
// Лента шире окна: колесо мыши листает её вправо-влево (как в Office), вертикально лента не прокручивается.
{
  const rb = document.getElementById('ribbon');
  rb?.addEventListener('wheel', (e) => {
    if (e.ctrlKey || rb.scrollWidth <= rb.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    rb.scrollLeft += e.deltaY; e.preventDefault();
  }, { passive: false });
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code) && !e.altKey) {
    // Ctrl+0 и прочие браузерные сочетания масштаба страницы не нужны; остальное обрабатывает приложение.
    if (e.code === 'Digit0' || e.code === 'Numpad0') return;
    e.preventDefault();
  }
}, true);

grid.onEditRequest = (initial) => startEdit(initial);

// --- Клавиатура сетки ---

function gridKey(e: KeyboardEvent): void {
  if (handleKey(e)) return;
  const shift = e.shiftKey;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]!;
    const from = shift ? grid.corner : { row: grid.sel.row, column: grid.sel.column };
    const to = dataEdge(from.row, from.column, d[0], d[1]);
    grid.select(to.row, to.column, shift);
    return;
  }
  switch (e.key) {
    case 'ArrowUp': e.preventDefault(); grid.move(-1, 0, shift); return;
    case 'ArrowDown': e.preventDefault(); grid.move(1, 0, shift); return;
    case 'ArrowLeft': e.preventDefault(); grid.move(0, -1, shift); return;
    case 'ArrowRight': e.preventDefault(); grid.move(0, 1, shift); return;
    case 'PageDown': e.preventDefault(); grid.move(grid.pageRows(), 0, shift); return;
    case 'PageUp': e.preventDefault(); grid.move(-grid.pageRows(), 0, shift); return;
    case 'Home': e.preventDefault(); ctrl ? grid.select(1, 1) : grid.select(grid.sel.row, 1); return;
    case 'Enter': e.preventDefault(); grid.move(shift ? -1 : 1, 0, false); return;
    case 'Tab': e.preventDefault(); grid.move(0, shift ? -1 : 1, false); return;
    case 'F2': e.preventDefault(); startEdit(); return;
    case 'Escape': if (clip) { e.preventDefault(); dropClip(); } return;
  }
  // Печатные символы не перехватываем: они попадают в поле ввода
  // и начинают редактирование через событие input.
}

// --- Листы ---

function setSheet(index: number, reset = true): void {
  grid.sheet = index;
  model.setSelectedSheet(index);
  grid.invalidateLayout();
  if (reset) grid.select(1, 1);
  renderSheetTabs();
  showRefs();
  syncFilter();
  syncSlicers(pivotHost, $('grid'));
}

function syncFilter(): void {
  grid.filters = filtersOf(grid.sheet).map((f) => ({ r1: f.r1, c1: f.c1, r2: f.r2, c2: f.c2, active: new Set(f.criteria.keys()) }));
  grid.invalidateLayout();
}

/** Щелчок по ярлычку во время ввода формулы — выбор ячеек на другом листе. */
function clickSheetTab(index: number): void {
  if (index === grid.sheet) return;
  if (editing && activeValue().startsWith('=')) {
    endPoint();
    const value = activeValue();
    editor.classList.add('away');
    formula.value = value;
    setSheet(index, false);
    formula.focus();
    formula.setSelectionRange(value.length, value.length);
    return;
  }
  if (editing) commitEdit(0, 0);
  setSheet(index);
}

/** Группа выделенных ярлыков (Ctrl/Shift+щелчок, как в Excel): номера листов (sheet_id),
 *  чтобы группа не путалась при вставке и удалении листов. Активный лист всегда в группе. */
const sheetGroup = new Set<number>();

/** Листы группы (номера по порядку); без группы — только активный. */
function groupSheets(): number[] {
  const props = model.getWorksheetsProperties();
  const out = props.map((p, i) => ({ p, i }))
    .filter(({ p, i }) => i === grid.sheet || (sheetGroup.has(p.sheet_id) && p.state === 'visible'))
    .map(({ i }) => i);
  return out.length ? out : [grid.sheet];
}

function clearSheetGroup(): void {
  if (!sheetGroup.size) return;
  sheetGroup.clear();
  renderSheetTabs();
}

/** Ctrl+щелчок — добавить или убрать лист; Shift+щелчок — все видимые листы от активного до этого. */
function groupClick(index: number, e: MouseEvent): void {
  const props = model.getWorksheetsProperties();
  if (editing) commitEdit(0, 0);
  if (!sheetGroup.size) sheetGroup.add(props[grid.sheet].sheet_id);
  if (e.shiftKey) {
    const [a, b] = index < grid.sheet ? [index, grid.sheet] : [grid.sheet, index];
    sheetGroup.clear();
    for (let i = a; i <= b; i++) if (props[i].state === 'visible') sheetGroup.add(props[i].sheet_id);
  } else {
    const id = props[index].sheet_id;
    if (index === grid.sheet) {
      // активный лист из группы не убирается (как в Excel); группа из одного листа — не группа
    } else if (sheetGroup.has(id)) sheetGroup.delete(id);
    else sheetGroup.add(id);
  }
  if (sheetGroup.size <= 1) sheetGroup.clear();
  renderSheetTabs();
  focusGrid();
  if (sheetGroup.size > 1) showToast(`Выделено листов: ${sheetGroup.size}. Скрыть, удалить, покрасить ярлыки или перенести в другую книгу — правой кнопкой по ярлычку. Щелчок по ярлычку снимает выделение.`);
}

function renderSheetTabs(): void {
  const host = $('sheet-tabs');
  host.replaceChildren();
  model.getWorksheetsProperties().forEach((p, i) => {
    if (p.state !== 'visible') return;
    const b = document.createElement('button');
    const grouped = sheetGroup.size > 1 && sheetGroup.has(p.sheet_id);
    b.className = `sheet-tab${i === grid.sheet ? ' active' : ''}${grouped ? ' grouped' : ''}`;
    b.textContent = p.name;
    if (p.color) b.style.borderBottom = `3px solid ${p.color}`;
    b.addEventListener('mousedown', (e) => { if (editing) e.preventDefault(); });
    b.addEventListener('click', (e) => {
      const formulaPick = editing && activeValue().startsWith('=');
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && !formulaPick) { groupClick(i, e); return; }
      if (sheetGroup.size) { sheetGroup.clear(); if (i === grid.sheet) renderSheetTabs(); }
      clickSheetTab(i);
      if (!formulaPick) focusGrid(); // клавиатура — сразу листу, как в Excel
    });
    b.addEventListener('dblclick', () => renameSheet(i, b));
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // правый щелчок вне группы — группа снимается, как в Excel
      if (sheetGroup.size && !sheetGroup.has(p.sheet_id)) { sheetGroup.clear(); renderSheetTabs(); }
      if (sheetGroup.size > 1) groupMenu(e.clientX, e.clientY);
      else sheetMenu(i, e.clientX, e.clientY);
    });
    host.append(b);
  });
  const add = document.createElement('button');
  add.className = 'sheet-add';
  add.title = 'Новый лист (Shift+F11)';
  add.textContent = '+';
  add.addEventListener('click', () => run('sheet.new'));
  host.append(add);
}

function renameSheet(index: number, tab?: HTMLElement): void {
  const tabEl = tab ?? [...document.querySelectorAll<HTMLElement>('.sheet-tab')].find((t) => t.textContent === model.getWorksheetsProperties()[index].name);
  if (!tabEl) return;
  const old = model.getWorksheetsProperties()[index].name;
  const input = document.createElement('input');
  input.className = 'sheet-rename';
  input.value = old;
  tabEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== old) {
      try { model.renameSheet(index, name); } catch (e) { showToast(`Нельзя так назвать лист: ${e}`); }
    }
    renderSheetTabs();
    focusGrid();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
}

/** Скрыть или показать сразу несколько листов (флажками); один шаг отмены.
 *  Хотя бы один лист остаётся видимым, как в Excel. */
function sheetsDialog(mode: 'hide' | 'show', preselect?: number): void {
  const props = model.getWorksheetsProperties();
  const list = props
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => (mode === 'hide' ? p.state === 'visible' : p.state === 'hidden'));
  if (!list.length) { showToast(mode === 'hide' ? 'Нет видимых листов.' : 'Скрытых листов нет.'); return; }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal small"><h2>${mode === 'hide' ? 'Скрыть листы' : 'Показать листы'}</h2>
    <p class="bs-muted">${mode === 'hide' ? 'Отметьте листы, которые нужно скрыть. Хотя бы один лист останется видимым.' : 'Отметьте листы, которые нужно показать.'}</p>
    <div class="sheet-pick" style="max-height:50vh;overflow:auto">${list.map(({ p, i }) =>
      `<label style="display:block;padding:2px 0"><input type="checkbox" data-i="${i}"${i === preselect ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
    <p><label><input type="checkbox" data-all> Все</label></p>
    <div class="rec-actions"><button data-act="ok" class="primary">${mode === 'hide' ? 'Скрыть' : 'Показать'}</button><button data-act="cancel">Отмена</button></div></div>`;
  overlay.hidden = false;
  const boxes = [...overlay.querySelectorAll<HTMLInputElement>('input[data-i]')];
  overlay.querySelector<HTMLInputElement>('input[data-all]')!.addEventListener('change', (e) => {
    boxes.forEach((b) => { b.checked = (e.target as HTMLInputElement).checked; });
  });
  const close = () => { overlay.hidden = true; overlay.innerHTML = ''; focusGrid(); };
  overlay.querySelector('[data-act="cancel"]')!.addEventListener('click', close);
  overlay.querySelector('[data-act="ok"]')!.addEventListener('click', () => {
    let chosen = boxes.filter((b) => b.checked).map((b) => Number(b.dataset.i));
    if (!chosen.length) { close(); return; }
    if (mode === 'hide' && chosen.length >= props.filter((p) => p.state === 'visible').length) {
      showToast('Все листы скрыть нельзя: один остаётся видимым.');
      return;
    }
    const mark = model.undoMark();
    try {
      for (const i of chosen) mode === 'hide' ? model.hideSheet(i) : model.unhideSheet(i);
    } catch (e) { showToast(String(e)); }
    model.mergeUndoSince(mark);
    close();
    if (mode === 'show') setSheet(chosen[0]);
    else if (chosen.includes(grid.sheet)) setSheet(model.getWorksheetsProperties().findIndex((p) => p.state === 'visible'));
    else renderSheetTabs();
    chosen = [];
  });
}

const SHEET_COLORS = ['', '#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#7030A0'];

function sheetMenu(index: number, x: number, y: number): void {
  const props = model.getWorksheetsProperties();
  const visible = props.filter((p) => p.state === 'visible').length;
  // veryHidden (и служебные листы других книг) Excel не предлагает показать
  const hidden = props.map((p, i) => ({ p, i })).filter(({ p }) => p.state === 'hidden');
  const items: { label: string; run: () => void; disabled?: boolean }[] = [
    { label: 'Вставить лист', run: () => run('sheet.new') },
    { label: 'Удалить', disabled: visible <= 1, run: async () => {
      const id = props[index].sheet_id, book = model;
      if (!(await ask(`Удалить лист «${props[index].name}»? Отменить удаление можно сочетанием Ctrl+Z.`, 'Удалить', 'Отмена'))) return;
      const at = model.getWorksheetsProperties().findIndex((p) => p.sheet_id === id);
      if (model !== book || at < 0) return;
      model.deleteSheet(at); setSheet(Math.max(0, Math.min(at, model.getWorksheetsProperties().length - 1)));
    } },
    { label: 'Переименовать', run: () => renameSheet(index) },
    { label: 'Копировать лист', run: () => { model.duplicateSheet(index); setSheet(index + 1); } },
    { label: 'Переместить или скопировать…', run: () => moveCopyDialog([index]) },
    { label: 'Переместить влево', disabled: index === 0, run: () => { model.moveSheet(index, index - 1); setSheet(index - 1, false); } },
    { label: 'Переместить вправо', disabled: index >= realSheetCount(model) - 1, run: () => { model.moveSheet(index, index + 1); setSheet(index + 1, false); } },
    { label: 'Скрыть', disabled: visible <= 1, run: () => {
      model.hideSheet(index);
      const next = model.getWorksheetsProperties().findIndex((p) => p.state === 'visible');
      setSheet(next);
    } },
    { label: 'Скрыть несколько листов…', disabled: visible <= 1, run: () => sheetsDialog('hide', index) },
    ...hidden.slice(0, 3).map(({ p, i }) => ({ label: `Показать «${p.name}»`, run: () => { model.unhideSheet(i); setSheet(i); } })),
    { label: 'Показать листы…', disabled: hidden.length === 0, run: () => sheetsDialog('show') },
  ];
  const menu = showMenu(items, x, y);
  appendTabColors(menu, [index]);
  placeMenu(menu, x, y, true);
}

/** Палитра «Цвет ярлычка» внизу меню; для группы — один шаг отмены. */
function appendTabColors(menu: HTMLElement, sheets: number[]): void {
  const paint = (c: string) => {
    const mark = model.undoMark();
    for (const i of sheets) model.setSheetColor(i, c);
    model.mergeUndoSince(mark);
    renderSheetTabs();
    focusGrid();
  };
  const colors = document.createElement('div');
  colors.className = 'menu-colors';
  colors.title = 'Цвет ярлычка';
  for (const c of SHEET_COLORS) {
    const s = document.createElement('button');
    s.className = 'swatch';
    s.style.background = c || '#ffffff';
    s.title = c ? c : 'Без цвета';
    s.addEventListener('click', () => { menu.hidden = true; paint(c); });
    colors.append(s);
  }
  const more = document.createElement('button');
  more.className = 'swatch';
  more.textContent = '…';
  more.title = 'Другие цвета…';
  more.addEventListener('click', () => { const r = more.getBoundingClientRect(); menu.hidden = true; pickColor('#2B7A6B', paint, { left: r.left, bottom: r.bottom }); });
  colors.append(more);
  const label = document.createElement('div');
  label.className = 'menu-label';
  label.textContent = sheets.length > 1 ? `Цвет ярлычков (${sheets.length})` : 'Цвет ярлычка';
  menu.append(label, colors);
}

/** Меню группы листов: скрыть, удалить, цвет — каждое действие одной отменой. */
function groupMenu(x: number, y: number): void {
  const sheets = groupSheets();
  const n = sheets.length;
  const props = model.getWorksheetsProperties();
  const visible = props.filter((p) => p.state === 'visible').length;
  const names = sheets.map((i) => `«${props[i].name}»`).join(', ');
  const allVisible = n >= visible;
  const items: MenuItem[] = [
    { label: `Удалить листы (${n})`, disabled: allVisible, run: async () => {
      const ids = sheets.map((i) => props[i].sheet_id), book = model;
      if (!(await ask(`Удалить листы ${names}? Отменить удаление можно сочетанием Ctrl+Z.`, 'Удалить', 'Отмена'))) return;
      if (model !== book) return;
      const now = model.getWorksheetsProperties().map((p, i) => (ids.includes(p.sheet_id) ? i : -1)).filter((i) => i >= 0);
      const mark = model.undoMark();
      try {
        for (const i of now.sort((a, b) => b - a)) model.deleteSheet(i);
      } catch (e) { showToast(`Не удалось удалить: ${e}`); }
      model.mergeUndoSince(mark);
      sheetGroup.clear();
      setSheet(Math.max(0, model.getWorksheetsProperties().findIndex((p) => p.state === 'visible')));
      focusGrid();
    } },
    { label: `Скрыть листы (${n})`, disabled: allVisible, run: () => {
      const mark = model.undoMark();
      try {
        for (const i of sheets) model.hideSheet(i);
      } catch (e) { showToast(`Не удалось скрыть: ${e}`); }
      model.mergeUndoSince(mark);
      sheetGroup.clear();
      setSheet(model.getWorksheetsProperties().findIndex((p) => p.state === 'visible'));
      focusGrid();
    } },
    { label: `Переместить или скопировать (${n})…`, run: () => moveCopyDialog(sheets) },
    { label: 'Разгруппировать листы', separator: true, run: () => clearSheetGroup() },
  ];
  if (allVisible) items.unshift({ label: 'Все листы скрыть или удалить нельзя: один остаётся', disabled: true, run: () => {} });
  const menu = showMenu(items, x, y);
  appendTabColors(menu, sheets);
  placeMenu(menu, x, y, true);
}

/** Листы, на которые ссылаются формулы других листов книги (после переноса они покажут #ССЫЛКА!). */
function referencedFromOutside(sheets: number[]): string[] {
  const props = model.getWorksheetsProperties();
  const out: string[] = [];
  for (const i of sheets) {
    const name = props[i].name;
    const quoted = `'${name.replace(/'/g, "''")}'!`;
    const hits = [...model.findAll(`${name}!`, false, false, true, -1), ...model.findAll(quoted, false, false, true, -1)];
    if (hits.some((h) => !sheets.includes(h.sheet))) out.push(name);
  }
  return out;
}

/** «Переместить или скопировать» (как в Excel): в эту книгу, в другую открытую или в новую. */
async function moveCopyDialog(sheets: number[]): Promise<void> {
  if (editing) commitEdit(0, 0);
  const props = model.getWorksheetsProperties();
  const ids = sheets.map((i) => props[i].sheet_id);
  const books = model.exportSheet ? await otherBooks() : [];
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const own = props.map((p, i) => ({ p, i })).filter(({ p }) => !isExternalSheet(p.name));
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal small"><h2>Переместить или скопировать</h2>
    <p class="bs-muted">${sheets.length > 1 ? `Листы: ${sheets.length}` : `Лист «${esc(props[sheets[0]].name)}»`}</p>
    <p><label>В книгу:<br><select data-f="book" style="width:100%">
      <option value="">${esc(doc.title)} (эта книга)</option>
      ${books.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join('')}
      ${model.exportSheet ? '<option value="new">(новая книга)</option>' : ''}
    </select></label></p>
    <p><label>Перед листом:<br><select data-f="before" size="7" style="width:100%"></select></label></p>
    <p><label><input type="checkbox" data-f="copy"> Создать копию</label></p>
    <p class="bs-muted" data-f="note"></p>
    <div class="rec-actions"><button data-act="ok" class="primary">ОК</button><button data-act="cancel">Отмена</button></div></div>`;
  overlay.hidden = false;
  const f = <T extends HTMLElement>(k: string) => overlay.querySelector<T>(`[data-f="${k}"]`)!;
  const bookSel = f<HTMLSelectElement>('book'), beforeSel = f<HTMLSelectElement>('before'), copyBox = f<HTMLInputElement>('copy');
  const fill = () => {
    const id = bookSel.value;
    const names = id === '' ? own.map(({ p }) => p.name) : id === 'new' ? [] : books.find((b) => b.id === id)?.sheets ?? [];
    beforeSel.innerHTML = [...names.map((n, k) => `<option value="${k}">${esc(n)}</option>`), '<option value="-1">(переместить в конец)</option>'].join('');
    beforeSel.selectedIndex = 0;
    const visible = props.filter((p) => p.state === 'visible').length;
    const all = id !== '' && sheets.length >= visible;
    if (all) copyBox.checked = true;
    copyBox.disabled = all;
    f('note').textContent = all ? 'Все листы из книги перенести нельзя — будет создана копия.'
      : id !== '' ? 'Ссылки на другие листы этой книги станут ссылками на эту книгу, значения перенесутся; ссылки между переносимыми листами останутся внутренними.' : '';
  };
  bookSel.addEventListener('change', fill);
  fill();
  const close = () => { overlay.hidden = true; overlay.innerHTML = ''; focusGrid(); };
  overlay.querySelector('[data-act="cancel"]')!.addEventListener('click', close);
  beforeSel.addEventListener('dblclick', () => overlay.querySelector<HTMLButtonElement>('[data-act="ok"]')!.click());
  overlay.querySelector('[data-act="ok"]')!.addEventListener('click', async () => {
    const target = bookSel.value, copy = copyBox.checked;
    const before = Number(beforeSel.value);
    close();
    if (target === '') { moveCopyHere(ids, before, copy); return; }
    if (!copy) {
      const refs = referencedFromOutside(sheets);
      if (refs.length && !(await ask(`На ${refs.length > 1 ? 'листы' : 'лист'} ${refs.map((n) => `«${n}»`).join(', ')} ссылаются формулы других листов этой книги. После переноса они покажут #ССЫЛКА!.\n\nПеренести всё равно? («Отмена» — ничего не делать; копия листа ссылок не ломает.)`, 'Перенести', 'Отмена'))) return;
    }
    let pkgs: Uint8Array[];
    try { pkgs = sheets.map((i) => model.exportSheet!(i, doc.title, doc.path)); } catch (e) { showToast(`Не удалось подготовить лист: ${e}`); return; }
    let result: { error?: string; names?: string[] };
    if (target === 'new') {
      if (isMobile) { showToast('На телефоне перенос листов в новую книгу пока недоступен.'); return; }
      const held = holdForNewBook(pkgs);
      if (isDesktop) await openWindow(held.query, 'Книга');
      else window.open(`${location.pathname}?${held.query}`, '_blank');
      showToast('Открывается новая книга…');
      result = await held.result;
    } else result = await sendTo(target, pkgs, before);
    if (result.error) { showToast(`Лист не перенесён: ${result.error}. Эта книга не изменилась.`); return; }
    const where = target === 'new' ? 'новую книгу' : `книгу «${books.find((b) => b.id === target)?.title ?? ''}»`;
    if (copy) { showToast(`Скопировано в ${where}: ${(result.names ?? []).join(', ')}.`); return; }
    // Перенос: лист удаляется здесь только после подтверждения от другой книги. Одна отмена.
    const mark = model.undoMark();
    try {
      for (const id of ids) {
        const i = model.getWorksheetsProperties().findIndex((p) => p.sheet_id === id);
        if (i >= 0) model.deleteSheet(i);
      }
    } catch (e) { showToast(`Копия создана, но лист здесь не удалён: ${e}`); }
    model.mergeUndoSince(mark);
    sheetGroup.clear();
    setSheet(Math.max(0, model.getWorksheetsProperties().findIndex((p) => p.state === 'visible')));
    focusGrid();
    showToast(`Перенесено в ${where}. Вернуть лист в эту книгу — Ctrl+Z.`);
  });
}

/** Перестановка или копия листов внутри книги: перед листом `before` (-1 — в конец); одна отмена. */
function moveCopyHere(ids: number[], before: number, copy: boolean): void {
  const idx = (id: number) => model.getWorksheetsProperties().findIndex((p) => p.sheet_id === id);
  const props = model.getWorksheetsProperties();
  const anchorId = before >= 0 ? props[before]?.sheet_id : undefined;
  const mark = model.undoMark();
  let last = -1;
  try {
    for (const id of ids) {
      let from = idx(id);
      if (copy) { model.duplicateSheet(from); from += 1; }
      const movingId = model.getWorksheetsProperties()[from].sheet_id;
      const count = realSheetCount(model);
      let to = anchorId === undefined ? count - 1 : idx(anchorId);
      if (to > from) to -= 1; // лист уходит со своего места: всё правее сдвигается
      if (from !== to) model.moveSheet(from, to);
      last = idx(movingId);
    }
  } catch (e) { showToast(`Не удалось: ${e}`); }
  model.mergeUndoSince(mark);
  sheetGroup.clear();
  setSheet(last >= 0 ? last : grid.sheet, false);
  focusGrid();
}

/** Листы из другой книги (её «Переместить или скопировать»). */
let freshForTake = new URLSearchParams(location.search).has('take');
setBookHost({
  info: () => ({ title: doc.title, sheets: model.getWorksheetsProperties().filter((p) => !isExternalSheet(p.name)).map((p) => p.name) }),
  rangeValues: (sheet, rect) => {
    const i = model.getWorksheetsProperties().findIndex((p) => p.name === sheet);
    return i < 0 || !model.rangeValues ? null : model.rangeValues(i, ...rect);
  },
  takeSheets: (pkgs, before) => {
    if (!model.importSheet) throw new Error('Движок этой книги не умеет принимать листы: обновите программу');
    if (editing) commitEdit(0, 0);
    const mark = model.undoMark();
    const names: string[] = [];
    let first = -1;
    try {
      // Новая книга, открытая ради переноса: пустой «Лист1» уступает место перенесённым.
      const blank = freshForTake && realSheetCount(model) === 1 && model.getSheetDimension(0).every((v) => v <= 1) && !model.getCellContent(0, 1, 1);
      const blankId = blank ? model.getWorksheetsProperties()[0].sheet_id : -1;
      if (blank) model.renameSheet(0, `~${Date.now().toString(36)}`);
      let at = before < 0 ? realSheetCount(model) : before;
      const olds: string[] = [];
      let file = '';
      for (const p of pkgs) {
        const info = model.sheetPackageInfo?.(p);
        if (info) { olds.push(info[0]); file = info[1]; }
        const i = model.importSheet(p, at);
        if (first < 0) first = i;
        names.push(model.getWorksheetsProperties()[i].name);
        at = i + 1;
      }
      // Несколько листов одной книги: ссылки друг на друга остаются внутренними, как в Excel.
      if (pkgs.length > 1 && file && olds.length === names.length) model.relinkMovedSheets?.(file, olds, names);
      if (blank) {
        model.deleteSheet(model.getWorksheetsProperties().findIndex((p) => p.sheet_id === blankId));
        first = 0;
      }
    } finally {
      model.mergeUndoSince(mark);
      freshForTake = false;
    }
    sheetGroup.clear();
    setSheet(Math.max(0, first));
    showToast(`Получено листов: ${names.length} (${names.join(', ')}). Отменить — Ctrl+Z.`);
    return names;
  },
});

interface MenuItem {
  label: string; run: () => void; disabled?: boolean; keys?: string; separator?: boolean;
  /** Значок слева (свой SVG) и отметка выбранного пункта. */
  icon?: string; checked?: boolean;
  /** Подменю: открывается по наведению, без щелчка. */
  sub?: MenuItem[];
}

/** Подменю: второе всплывающее меню рядом с пунктом. */
const subMenu = Object.assign(document.createElement('div'), { id: 'context-submenu', className: 'context-menu', hidden: true });
document.body.append(subMenu);

function fillMenu(menu: HTMLElement, items: MenuItem[], onPick: () => void): void {
  menu.replaceChildren();
  for (const it of items) {
    if (it.separator) menu.append(Object.assign(document.createElement('hr'), { className: 'menu-sep' }));
    const b = document.createElement('button');
    const ic = it.icon !== undefined ? `<i class="menu-icon">${it.icon}</i>` : '';
    b.innerHTML = `${ic}<span>${escapeHtml(it.label)}</span>${it.keys ? `<small>${escapeHtml(it.keys)}</small>` : ''}${it.sub ? '<small>▸</small>' : ''}`;
    if (it.checked) b.classList.add('checked');
    b.disabled = !!it.disabled;
    if (it.sub) {
      const open = () => {
        fillMenu(subMenu, it.sub!, onPick);
        const r = b.getBoundingClientRect();
        placeMenu(subMenu, r.right - 2, r.top, false);
      };
      b.addEventListener('mouseenter', open);
      b.addEventListener('click', open);
    } else {
      b.addEventListener('mouseenter', () => { if (menu !== subMenu) subMenu.hidden = true; });
      b.addEventListener('click', () => { onPick(); it.run(); });
    }
    menu.append(b);
  }
}

/** Контекстное меню: пункты; separator — черта перед пунктом. */
function showMenu(items: MenuItem[], x: number, y: number): HTMLElement {
  const menu = $('context-menu');
  subMenu.hidden = true;
  fillMenu(menu, items, () => { menu.hidden = true; subMenu.hidden = true; });
  placeMenu(menu, x, y, false);
  return menu;
}

/** Меню целиком в окне: у нижнего края — вверх от курсора. */
function placeMenu(menu: HTMLElement, x: number, y: number, above: boolean): void {
  menu.hidden = false;
  const { width, height } = menu.getBoundingClientRect();
  const top = above || y + height > window.innerHeight - 8 ? y - height : y;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}

const keysOf = (id: string) => {
  const c = allCommands().find((x) => x.id === id);
  return c?.keys?.length ? keyLabel(c.keys[0]) : undefined;
};

/** Меню ячейки (правый щелчок), как в Excel. */
function cellMenu(x: number, y: number, header: 'row' | 'column' | 'corner' | null): void {
  const s = grid.sel;
  const rows = s.r2 - s.r1 + 1, cols = s.c2 - s.c1 + 1;
  const fullRows = s.c1 === 1 && s.c2 === LAST_COLUMN;
  const fullCols = s.r1 === 1 && s.r2 === LAST_ROW;
  const items: MenuItem[] = [
    { label: 'Вырезать', keys: keysOf('clipboard.cut'), run: () => run('clipboard.cut') },
    { label: 'Копировать', keys: keysOf('clipboard.copy'), run: () => run('clipboard.copy') },
    { label: 'Вставить', keys: keysOf('clipboard.paste'), run: () => run('clipboard.paste') },
    { label: 'Специальная вставка', keys: 'Ctrl+Alt+V', run: () => {}, sub: pasteSpecialSubmenu() },
  ];
  // Вырезанные целые строки (столбцы) — вставить между другими, как в Excel «Вставить вырезанные ячейки».
  const cut = clip?.cut && clip.sheet === grid.sheet ? clip.lines : undefined;
  if (cut?.kind === 'row' && header !== 'column' && !fullCols) {
    const n = cut.count > 1 ? `вырезанные строки (${cut.count})` : 'вырезанную строку';
    items.push({ label: `Вставить ${n} выше`, separator: true, run: () => insertCutLines(s.r1) });
    items.push({ label: `Вставить ${n} ниже`, run: () => insertCutLines(s.r2 + 1) });
  } else if (cut?.kind === 'column' && header !== 'row' && !fullRows) {
    const n = cut.count > 1 ? `вырезанные столбцы (${cut.count})` : 'вырезанный столбец';
    items.push({ label: `Вставить ${n} слева`, separator: true, run: () => insertCutLines(s.c1) });
    items.push({ label: `Вставить ${n} справа`, run: () => insertCutLines(s.c2 + 1) });
  }
  // Скопированные целые строки (столбцы): вставить между другими, раздвигая их («Вставить скопированные ячейки» в Excel).
  const copied = clip && !clip.cut ? clip.lines : undefined;
  if (copied?.kind === 'row' && header !== 'column' && !fullCols) {
    const n = copied.count > 1 ? `скопированные строки (${copied.count})` : 'скопированную строку';
    items.push({ label: `Вставить ${n} выше`, separator: true, run: () => insertCopiedLines(s.r1) });
    items.push({ label: `Вставить ${n} ниже`, run: () => insertCopiedLines(s.r2 + 1) });
  } else if (copied?.kind === 'column' && header !== 'row' && !fullRows) {
    const n = copied.count > 1 ? `скопированные столбцы (${copied.count})` : 'скопированный столбец';
    items.push({ label: `Вставить ${n} слева`, separator: true, run: () => insertCopiedLines(s.c1) });
    items.push({ label: `Вставить ${n} справа`, run: () => insertCopiedLines(s.c2 + 1) });
  }
  if (!header) {
    items.push({ label: 'Сортировка от А до Я', separator: true, run: () => sortBy(s.column, false) });
    items.push({ label: 'Сортировка от Я до А', run: () => sortBy(s.column, true) });
    items.push({ label: 'Настраиваемая сортировка…', run: () => sortBy(s.column, false, true) });
    items.push({ label: filterAt(grid.sheet, s.row, s.column) ? 'Снять фильтр' : 'Фильтр', run: toggleFilter });
  }
  if (header !== 'column' && !fullCols) {
    items.push({ label: rows > 1 ? `Вставить строки (${rows})` : 'Вставить строку', separator: true, run: () => structure(() => model.insertRows(grid.sheet, s.r1, rows)) });
  }
  if (header !== 'row' && !fullRows) {
    items.push({ label: cols > 1 ? `Вставить столбцы (${cols})` : 'Вставить столбец', separator: header !== 'column' && !fullCols ? false : true,
      run: () => structure(() => model.insertColumns(grid.sheet, s.c1, cols)) });
  }
  if (header !== 'column' && !fullCols) {
    items.push({ label: rows > 1 ? `Удалить строки (${rows})` : 'Удалить строку', run: () => void deleteLines('row') });
  }
  if (header !== 'row' && !fullRows) {
    items.push({ label: cols > 1 ? `Удалить столбцы (${cols})` : 'Удалить столбец', run: () => void deleteLines('column') });
  }
  items.push({ label: 'Очистить содержимое', keys: keysOf('edit.clear'), run: () => run('edit.clear') });
  if (!header) {
    const has = !!commentOf(s.row, s.column);
    items.push({ label: has ? 'Изменить примечание…' : 'Вставить примечание…', separator: true, run: () => editComment(s.row, s.column) });
    if (has) items.push({ label: 'Удалить примечание', run: () => deleteComment(s.row, s.column) });
  }
  if (!header) {
    const has = !!linkOf(s.row, s.column);
    items.push({ label: has ? 'Изменить ссылку…' : 'Ссылка…', keys: 'Ctrl+K', separator: true, run: () => linkDialog() });
    if (has) {
      items.push({ label: 'Открыть ссылку', run: () => openLink(s.row, s.column) });
      items.push({ label: 'Удалить ссылку', run: () => deleteLink(s.row, s.column) });
    }
  }
  if (!header) items.push({ label: 'Формат ячеек…', keys: keysOf('format.cells'), run: () => run('format.cells') });
  if (!header && (rows > 1 || cols > 1)) {
    items.push({ label: 'Объединить и поместить в центр', separator: true, run: () => merge('center') });
    items.push({ label: 'Объединить ячейки', run: () => merge('plain') });
    if (rows > 1) items.push({ label: 'Объединить по строкам', run: () => merge('across') });
  }
  if (!header && mergedIn(s.r1, s.c1, s.r2, s.c2).length > 0) {
    items.push({ label: 'Отменить объединение ячеек', run: () => merge('undo') });
  }
  if (header !== 'row') items.push({ label: 'Ширина столбца…', separator: true, run: () => askSize('column') });
  // Скрыть / показать: «Показать» открывает скрытые внутри выделения (выделите соседей скрытых).
  if (header === 'column') {
    items.push({ label: cols > 1 ? `Скрыть столбцы (${cols})` : 'Скрыть столбец', run: () => structure(() => model.setColumnsHidden(grid.sheet, s.c1, s.c2, true)) });
    items.push({ label: 'Показать скрытые столбцы', run: () => structure(() => model.setColumnsHidden(grid.sheet, s.c1, s.c2, false)) });
  }
  if (header === 'row') {
    items.push({ label: rows > 1 ? `Скрыть строки (${rows})` : 'Скрыть строку', separator: true, run: () => structure(() => model.setRowsHidden(grid.sheet, s.r1, s.r2, true)) });
    items.push({ label: 'Показать скрытые строки', run: () => structure(() => model.setRowsHidden(grid.sheet, s.r1, Math.min(s.r2, LAST_ROW), false)) });
  }
  if (header !== 'column') items.push({ label: 'Высота строки…', separator: header === 'row', run: () => askSize('row') });
  // Быстро вернуть размер по содержимому (то же, что двойной щелчок по границе заголовка).
  if (header === 'column') items.push({ label: 'Автоподбор ширины столбца', run: () => grid.onResize('column', s.c1, null) });
  if (header === 'row') items.push({ label: 'Автоподбор высоты строки', run: () => grid.onResize('row', s.r1, null) });
  if (!header) items.push({ label: 'Перейти к влияющим ячейкам', separator: true, keys: keysOf('nav.precedents'), run: () => run('nav.precedents') });
  showMenu(items, x, y);
}

/** Вставка/удаление строк и столбцов: формулы пересчитываются, сетка перерисовывается. */
function structure(change: () => void): void {
  try { change(); } catch (e) { showToast(`Не получилось: ${e}`); }
  grid.invalidateLayout();
  updateFormulaBar();
  updateStatus();
}

/** «Ширина столбца…» / «Высота строки…» — в пикселях, для всех выделенных. */
// --- Рисунки ---

const imageInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/gif', hidden: true });
document.body.appendChild(imageInput);
imageInput.addEventListener('change', async () => {
  const file = imageInput.files?.[0];
  imageInput.value = '';
  if (!file) return;
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpeg' : file.type === 'image/gif' ? 'gif' : '';
  if (!ext) { showToast('Поддерживаются рисунки PNG, JPEG и GIF.'); return; }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 480 / bmp.width, 360 / bmp.height);
    const index = model.addImage(grid.sheet, grid.sel.row, grid.sel.column, Math.max(8, Math.round(bmp.width * k)), Math.max(8, Math.round(bmp.height * k)), ext, file.name, bytes);
    bmp.close();
    grid.selObj = index;
    grid.render();
  } catch (e) { showToast(`Не удалось вставить рисунок: ${e}`); }
  focusGrid();
});
grid.onImagePlace = (kind, i, row, column, dx, dy, w, h) => {
  try {
    if (kind === 'image') model.placeImage(grid.sheet, i, row, column, dx, dy, w, h);
    else if (kind === 'shape') model.setShapes(grid.sheet, model.getShapes(grid.sheet).map((x, k) => (k === i ? { ...x, row, column, dx, dy, width: w, height: x.kind === 3 || x.kind === 4 ? Math.max(0, h) : h } : x)));
    else model.setCharts(grid.sheet, model.getCharts(grid.sheet).map((c, k) => (k === i ? { ...c, row, column, dx, dy, width: w, height: h } : c)));
  } catch (e) { showToast(String(e)); }
  grid.render();
};

function deleteSelectedObject(): void {
  const o = grid.objAt(grid.selObj);
  try {
    if (o?.kind === 'image') model.deleteImage(grid.sheet, o.index);
    else if (o?.kind === 'shape') model.setShapes(grid.sheet, model.getShapes(grid.sheet).filter((_, k) => k !== o.index));
    else if (o) model.setCharts(grid.sheet, model.getCharts(grid.sheet).filter((_, k) => k !== o.index));
  } catch (e) { showToast(String(e)); }
  grid.selObj = -1;
  grid.render();
}

// --- Раскрывающиеся списки ---

grid.onDropdown = (x, y) => setTimeout(() => {
  const s = grid.sel;
  const items = model.getDropdownItems(grid.sheet, s.row, s.column);
  if (!items.length) { showToast('Список пуст: проверьте источник в «Данные → Список…».'); return; }
  const current = model.getFormattedCellValue(grid.sheet, s.row, s.column).toLowerCase();
  showMenu(items.map((label) => ({
    label, checked: label.toLowerCase() === current,
    run: () => {
      try { model.setUserInput(grid.sheet, s.row, s.column, label); } catch (e) { showToast(String(e)); }
      grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
    },
  })), x, y);
});

const VAL_KINDS: [string, string][] = [
  ['list', 'Список'], ['whole', 'Целое число'], ['decimal', 'Действительное число'], ['date', 'Дата'], ['time', 'Время'],
  ['textLength', 'Длина текста'], ['custom', 'Другой (формула, только сохраняется)'],
];
const VAL_OPS: [string, string][] = [
  ['between', 'между'], ['notBetween', 'вне'], ['equal', 'равно'], ['notEqual', 'не равно'], ['greaterThan', 'больше'],
  ['lessThan', 'меньше'], ['greaterThanOrEqual', 'больше или равно'], ['lessThanOrEqual', 'меньше или равно'],
];
/** Дата ГГГГ-ММ-ДД ↔ порядковый номер дня (как в xlsx); время чч:мм ↔ доля суток. */
const dateToSerial = (iso: string): string => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const r = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(iso);
  const [y, mo, da] = d ? [d[1], d[2], d[3]] : r ? [r[3], r[2], r[1]] : [undefined, undefined, undefined];
  return y && mo && da ? String(Math.round(Date.UTC(+y, +mo - 1, +da) / 86400000) + 25569) : iso;
};
const serialToDate = (v: string): string => /^\d{5}$/.test(v) ? new Date((+v - 25569) * 86400000).toISOString().slice(0, 10) : v;
const timeToFraction = (t: string): string => {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  return m ? String(+((+m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400).toFixed(10)) : t;
};
const fractionToTime = (v: string): string => {
  if (!/^0?[.,]\d+$/.test(v) && v !== '0' && v !== '1') return v;
  const sec = Math.round(parseFloat(v.replace(',', '.')) * 86400), p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(sec / 3600) % 24)}:${p(Math.floor(sec / 60) % 60)}`;
};

/** «Проверка данных»: список, числа, даты, время, длина текста; сообщения ввода и ошибки. */
function validationDialog(): void {
  if (editing) commitEdit(0, 0);
  const s = grid.sel, cell = (r: number, c: number) => `${columnName(c)}${r}`;
  const sel = s.r1 === s.r2 && s.c1 === s.c2 ? cell(s.r1, s.c1) : `${cell(s.r1, s.c1)}:${cell(s.r2, s.c2)}`;
  const list = model.getValidations(grid.sheet);
  const colNum = (t: string) => t.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const covers = (sqref: string) => sqref.split(/\s+/).some((t) => {
    const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(t.toUpperCase());
    if (!m) return false;
    const [c1, r1, c2, r2] = [colNum(m[1]), Number(m[2]), colNum(m[3] ?? m[1]), Number(m[4] ?? m[2])];
    return r1 <= s.r2 && r2 >= s.r1 && c1 <= s.c2 && c2 >= s.c1;
  });
  const found = list.find((v) => covers(v.sqref));
  const literal = (src: string) => src.startsWith('"') ? src.replace(/^"|"$/g, '').split(',').join('; ') : src.replace(/^=/, '');
  const opts = (items: [string, string][]) => items.map(([k, t]) => `<option value="${k}">${t}</option>`).join('');
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal"><h2>Проверка данных</h2>
    <p><label>Ячейки: <input data-f="cells" style="width:55%"></label></p>
    <p><label>Тип данных: <select data-f="kind">${opts(VAL_KINDS)}</select></label>
      <label data-row="op" style="margin-left:10px"><select data-f="op">${opts(VAL_OPS)}</select></label></p>
    <p data-row="source"><label><span data-l="source">Источник</span>: <input data-f="source" style="width:55%"></label></p>
    <p data-row="source2"><label>Максимум: <input data-f="source2" style="width:55%"></label></p>
    <p data-row="hint" style="margin:0 0 8px;color:var(--muted)"></p>
    <p><label><input type="checkbox" data-f="blank"> Игнорировать пустые ячейки</label>
      <label data-row="arrow" style="margin-left:14px"><input type="checkbox" data-f="arrow"> Показывать стрелку</label></p>
    <fieldset style="border:1px solid var(--border);margin:0 0 8px"><legend>Подсказка при выделении ячейки</legend>
      <p><input data-f="ptitle" placeholder="Заголовок" style="width:90%"></p>
      <p><input data-f="prompt" placeholder="Текст подсказки" style="width:90%"></p></fieldset>
    <fieldset style="border:1px solid var(--border);margin:0 0 8px"><legend>Сообщение об ошибке</legend>
      <p><label>Вид: <select data-f="style"><option value="0">Останов (запретить ввод)</option><option value="1">Предупреждение (спросить)</option><option value="2">Сообщение (предупредить)</option></select></label></p>
      <p><input data-f="etitle" placeholder="Заголовок" style="width:90%"></p>
      <p><input data-f="error" placeholder="Текст (по умолчанию стандартный)" style="width:90%"></p></fieldset>
    <div class="rec-actions">${found ? '<button data-act="delete" class="danger">Убрать проверку</button>' : ''}<button data-act="cancel">Отмена</button><button data-act="ok" class="primary">${found ? 'Применить' : 'Создать'}</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const f = (n: string) => box.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-f="${n}"]`)!;
  const row = (n: string) => box.querySelector<HTMLElement>(`[data-row="${n}"]`)!;
  const kindNow = () => f('kind').value;
  const refresh = () => {
    const k = kindNow(), isList = k === 'list', isCustom = k === 'custom';
    row('op').hidden = isList || isCustom;
    const two = !isList && !isCustom && ['between', 'notBetween'].includes(f('op').value);
    row('source2').hidden = !two;
    row('arrow').hidden = !isList;
    box.querySelector('[data-l="source"]')!.textContent = isList ? 'Источник' : isCustom ? 'Формула' : two ? 'Минимум' : 'Значение';
    row('source2').querySelector('label')!.firstChild!.textContent = 'Максимум: ';
    row('hint').textContent = isList ? 'Перечислите значения через «;» или укажите диапазон на листе (в том числе кнопкой справа).'
      : k === 'date' ? 'Дата ГГГГ-ММ-ДД, ДД.ММ.ГГГГ или ссылка на ячейку.' : k === 'time' ? 'Время чч:мм или ссылка на ячейку.'
        : isCustom ? 'Формула сохраняется в файле и работает в Excel, но здесь пока не проверяется.' : 'Число или ссылка на ячейку (например, $A$1).';
  };
  f('kind').addEventListener('change', refresh);
  f('op').addEventListener('change', refresh);
  const k0 = found?.kind || 'list';
  f('cells').value = found?.sqref ?? sel;
  f('kind').value = k0;
  f('op').value = found?.op || 'between';
  const show = (v: string) => k0 === 'date' ? serialToDate(v) : k0 === 'time' ? fractionToTime(v) : k0 === 'list' ? literal(v) : v;
  f('source').value = found ? show(found.source) : '';
  f('source2').value = found ? show(found.source2 ?? '') : '';
  f('blank').checked = found?.allow_blank ?? true;
  f('arrow').checked = !(found?.no_arrow ?? false);
  f('error').value = found?.error ?? '';
  f('etitle').value = found?.error_title ?? '';
  f('ptitle').value = found?.prompt_title ?? '';
  f('prompt').value = found?.prompt ?? '';
  f('style').value = String(found?.error_style ?? 0);
  refresh();
  addRangePicker(f('cells'));
  addRangePicker(f('source'), 'sheet');
  addRangePicker(f('source2'), 'sheet');
  f('source').focus();
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act || act === 'range-pick') return;
    try {
      if (act === 'delete' && found) model.setValidations(grid.sheet, list.filter((v) => v !== found));
      if (act === 'ok') {
        const kind = kindNow();
        const text = f('source').value.trim();
        if (!text) { showToast(kind === 'list' ? 'Укажите значения списка или диапазон.' : 'Укажите значение.'); return; }
        const norm = (raw: string): string => {
          const t = raw.trim();
          if (kind === 'date') return dateToSerial(t);
          if (kind === 'time') return timeToFraction(t);
          if (kind === 'whole' || kind === 'decimal' || kind === 'textLength') return t.replace(',', '.');
          return t;
        };
        let source: string, source2 = '';
        if (kind === 'list') {
          const isRange = /^=?(?:'[^']+'|[^'!;,"]+)?!?\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?$/.test(text) && /\d/.test(text) && !/[;,]/.test(text);
          source = isRange ? text.replace(/^=/, '') : `"${text.split(/[;\n]/).map((x) => x.trim()).filter(Boolean).join(',')}"`;
        } else {
          source = kind === 'custom' ? text.replace(/^=/, '') : norm(text);
          if (kind !== 'custom' && ['between', 'notBetween'].includes(f('op').value)) {
            source2 = norm(f('source2').value);
            if (!source2) { showToast('Укажите максимум.'); return; }
          }
        }
        const plain = kind === 'list' || kind === 'custom';
        const next: Validation = {
          sqref: f('cells').value.trim().toUpperCase(), source, allow_blank: f('blank').checked, no_arrow: kind === 'list' && !f('arrow').checked,
          error: f('error').value.trim(), kind: kind === 'list' ? '' : kind, op: plain ? '' : (f('op').value === 'between' ? '' : f('op').value), source2,
          prompt_title: f('ptitle').value.trim(), prompt: f('prompt').value.trim(), error_title: f('etitle').value.trim(), error_style: Number(f('style').value),
        };
        if (!plain && f('op').value === 'between') next.op = '';
        model.setValidations(grid.sheet, found ? list.map((v) => (v === found ? next : v)) : [...list, next]);
      }
    } catch (err) { showToast(String(err)); return; }
    grid.render();
    close();
  });
}

// --- Гиперссылки ---

const linkOf = (row: number, column: number): CellLinkInfo | undefined => {
  try { return model.getCellLink(grid.sheet, row, column) ?? undefined; } catch { return undefined; }
};

/** Адрес, как его вводят: «ivan@mail.ru» → mailto:, «www.site.ru» → https://. */
function normalizeAddress(text: string): string {
  const t = text.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[a-z]:[\\/]/i.test(t)) return t;
  if (/^[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/.test(t)) return `mailto:${t}`;
  if (/^www\./i.test(t)) return `https://${t}`;
  return t;
}

/** Место в этой книге, как в Excel: «Лист 2!A1» (имя листа с пробелами — в кавычках) или имя диапазона. */
function locationText(sheet: string, cell: string): string {
  const c = cell.trim().replace(/\$/g, '').toUpperCase();
  if (!/^[A-Z]{1,3}\d+(:[A-Z]{1,3}\d+)?$/.test(c)) return cell.trim();
  return `${/^[\p{L}\p{N}_]+$/u.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`}!${c}`;
}

function splitLocation(loc: string): { sheet: string; cell: string } {
  const i = loc.lastIndexOf('!');
  if (i < 0) return { sheet: '', cell: loc };
  return { sheet: loc.slice(0, i).replace(/^'|'$/g, '').replace(/''/g, "'"), cell: loc.slice(i + 1) };
}

/** Относительные пути файлов считаются от папки книги. */
function resolveFile(target: string): string {
  if (!doc.path || /^([a-z]:[\\/]|[\\/]|[a-z][a-z0-9+.-]*:)/i.test(target)) return target;
  const dir = doc.path.replace(/[\\/][^\\/]*$/, '');
  return `${dir}${doc.path.includes('\\') ? '\\' : '/'}${target}`;
}

function openLink(row: number, column: number): void {
  const link = linkOf(row, column);
  if (!link) { showToast('В этой ячейке нет ссылки.'); return; }
  if (link.type === 'Internal') {
    const { sheet, cell } = splitLocation(link.location);
    const props = model.getWorksheetsProperties();
    if (sheet) { goToArea(sheet, cell.replace(/\$/g, '')); return; }
    const named = model.getDefinedNameList().find((n) => n.name.toLowerCase() === cell.toLowerCase());
    if (named) {
      const f = splitLocation(named.formula.replace(/^=/, ''));
      goToArea(f.sheet || props[grid.sheet].name, f.cell.replace(/\$/g, ''));
    } else goToArea(props[grid.sheet].name, cell.replace(/\$/g, ''));
    return;
  }
  const url = link.target;
  if (/^(https?:|mailto:|tel:)/i.test(url)) {
    if (isDesktop) openTarget(url).catch((e) => showToast(String((e as Error)?.message ?? e)));
    else window.open(url, '_blank', 'noopener');
    return;
  }
  if (!isDesktop) { showToast('Файлы по ссылке открываются только в приложении.'); return; }
  openTarget(resolveFile(url.replace(/^file:\/\/\/?/i, '').split('#')[0])).catch((e) => showToast(String((e as Error)?.message ?? e)));
}

grid.onLinkClick = (row, column) => {
  if (!linkOf(row, column)) return false;
  openLink(row, column);
  return true;
};

function deleteLink(row: number, column: number): void {
  try { model.deleteCellLink(grid.sheet, row, column); } catch (e) { showToast(String(e)); }
  grid.render();
}

/** «Вставка» → «Ссылка» (Ctrl+K): на сайт, почту, файл или место в книге; текст ячейки и подсказка. */
function linkDialog(): void {
  if (editing) commitEdit(0, 0);
  const { row, column } = grid.sel;
  const found = linkOf(row, column);
  const props = model.getWorksheetsProperties();
  const names = model.getDefinedNameList().map((n) => n.name);
  const cur = model.getFormattedCellValue(grid.sheet, row, column);
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal"><h2>Ссылка</h2>
    <p><label><input type="radio" name="lk" data-f="ext"> На сайт, почту или файл</label>
      <label style="margin-left:14px"><input type="radio" name="lk" data-f="int"> На место в этой книге</label></p>
    <p><label>Текст: <input data-f="text" style="width:70%" placeholder="как будет выглядеть в ячейке"></label></p>
    <div data-row="ext"><p><label>Адрес: <input data-f="target" style="width:70%" placeholder="https://… , имя@почта или путь к файлу"></label>
      ${isDesktop ? '<button data-act="browse">Файл…</button>' : ''}</p></div>
    <div data-row="int"><p><label>Лист: <select data-f="sheet">${props.filter((p) => !isExternalSheet(p.name)).map((p) => `<option>${p.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</option>`).join('')}</select></label>
      <label style="margin-left:10px">Ячейка: <input data-f="cell" style="width:90px" placeholder="A1"></label></p>
      <p><label>или имя диапазона: <input data-f="name" list="lk-names" style="width:40%"></label><datalist id="lk-names">${names.map((n) => `<option value="${n}">`).join('')}</datalist></p></div>
    <p><label>Подсказка: <input data-f="tip" style="width:70%" placeholder="показывается при наведении"></label></p>
    <div class="rec-actions">${found ? '<button data-act="delete" class="danger">Удалить ссылку</button>' : ''}${found ? '<button data-act="open">Открыть</button>' : ''}<button data-act="cancel">Отмена</button><button data-act="ok" class="primary">${found ? 'Применить' : 'Создать'}</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const f = (n: string) => box.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-f="${n}"]`)!;
  const row_ = (n: string) => box.querySelector<HTMLElement>(`[data-row="${n}"]`)!;
  const refresh = () => { row_('ext').hidden = !f('ext').checked; row_('int').hidden = !f('int').checked; };
  f('ext').addEventListener('change', refresh);
  f('int').addEventListener('change', refresh);
  const internal = found?.type === 'Internal';
  f('ext').checked = !internal; f('int').checked = internal;
  f('text').value = cur;
  f('tip').value = found?.tooltip ?? '';
  f('sheet').value = props[grid.sheet].name;
  if (found?.type === 'External') f('target').value = found.target;
  if (found?.type === 'Internal') {
    const { sheet, cell } = splitLocation(found.location);
    if (sheet) { f('sheet').value = sheet; f('cell').value = cell; } else if (names.includes(cell)) f('name').value = cell; else f('cell').value = cell;
  } else f('cell').value = 'A1';
  refresh();
  (internal ? f('cell') : f('target')).focus();
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter') box.querySelector<HTMLElement>('[data-act="ok"]')!.click(); });
  box.addEventListener('click', async (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'browse') {
      const p = await pickOpen();
      if (p) { f('target').value = p; if (!f('text').value.trim()) f('text').value = p.replace(/^.*[\\/]/, ''); }
      return;
    }
    if (act === 'open') { close(); openLink(row, column); return; }
    try {
      if (act === 'delete') deleteLink(row, column);
      if (act === 'ok') {
        const tooltip = f('tip').value.trim() || null;
        let link: CellLinkInfo, fallback: string;
        if (f('int').checked) {
          const loc = f('name').value.trim() || locationText(f('sheet').value, f('cell').value);
          if (!f('name').value.trim() && !/!/.test(loc)) { showToast('Укажите ячейку, например A1.'); return; }
          link = { type: 'Internal', location: loc, tooltip };
          fallback = loc;
        } else {
          const target = normalizeAddress(f('target').value);
          if (!target) { showToast('Укажите адрес ссылки.'); return; }
          link = { type: 'External', target, tooltip };
          fallback = target;
        }
        const text = f('text').value.trim();
        model.setCellLink(grid.sheet, row, column, link, text || (cur ? null : fallback));
      }
    } catch (err) { showToast(String(err)); return; }
    grid.render(); updateFormulaBar();
    close();
  });
}

// --- Фигуры и надписи ---

/** Последняя фигура из галереи: основная часть кнопки «Фигуры» вставляет её. */
let lastShapeKind = 0;

/** Галерея фигур: группы со значками, как в Excel. */
function shapeGallery(x: number, y: number): void {
  const menu = document.createElement('div');
  menu.className = 'shape-gallery';
  for (const g of SHAPE_GALLERY) {
    const h = document.createElement('div');
    h.className = 'shape-gallery-title';
    h.textContent = g.title;
    const grid_ = document.createElement('div');
    grid_.className = 'shape-gallery-grid';
    for (const kind of g.kinds) {
      const b = document.createElement('button');
      b.title = SHAPE_NAMES[kind];
      if (kind === 5) b.innerHTML = '<svg width="30" height="24" viewBox="-1 -1 32 26"><rect x="3" y="3" width="24" height="18" fill="none" stroke="#2F75B5" stroke-width="1.2"/><text x="15" y="16.5" text-anchor="middle" font-size="12" fill="#2F75B5" font-family="sans-serif">A</text></svg>';
      else {
        const { d, open } = shapeSvgPath(kind, 26, 20);
        b.innerHTML = `<svg width="30" height="24" viewBox="-3 -2 32 26"><path d="${d}" fill="${open ? 'none' : '#DDEBF7'}" stroke="#2F75B5" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
      }
      b.addEventListener('click', () => { menu.remove(); lastShapeKind = kind; insertShape(kind); focusGrid(); });
      grid_.append(b);
    }
    menu.append(h, grid_);
  }
  document.body.append(menu);
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  const close = (e: Event) => { if (!menu.contains(e.target as Node)) { menu.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}

function insertShape(kind: number): void {
  const s = grid.sel;
  try {
    const list = model.getShapes(grid.sheet);
    model.setShapes(grid.sheet, [...list, newShape(kind, s.row, s.column)]);
    grid.selObj = grid.images.length + grid.charts.length + list.length;
    grid.render();
  } catch (e) { showToast(String(e)); }
}

type ShapeOrder = 'front' | 'forward' | 'backward' | 'back';

/** Выделенная фигура и её номер среди фигур листа. */
function selectedShape(): number {
  const o = grid.objAt(grid.selObj);
  if (o?.kind !== 'shape') { showToast('Сначала выделите фигуру: щёлкните по ней.'); return -1; }
  return o.index;
}

/** Порядок наложения фигур: чем позже в списке, тем выше (так же рисуется и сохраняется в xlsx). */
function orderShape(op: ShapeOrder): void {
  const i = selectedShape();
  if (i < 0) return;
  try {
    const list = [...model.getShapes(grid.sheet)];
    const to = op === 'front' ? list.length - 1 : op === 'back' ? 0 : op === 'forward' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
    if (to === i) return;
    const [sh] = list.splice(i, 1);
    list.splice(to, 0, sh);
    model.setShapes(grid.sheet, list);
    grid.selObj = grid.images.length + grid.charts.length + to;
  } catch (e) { showToast(String(e)); }
  grid.render();
}

grid.onShapeRotate = (index, degrees) => {
  try { model.setShapes(grid.sheet, model.getShapes(grid.sheet).map((x, k) => (k === index ? { ...x, rotation: degrees } : x))); } catch (e) { showToast(String(e)); }
  grid.render();
};

/** Отразить выделенную фигуру или картинку: слева направо (`h`) или сверху вниз (`v`). Диаграммы не отражаются, как в Excel. */
function flipSelected(axis: 'h' | 'v'): void {
  const o = grid.objAt(grid.selObj);
  if (!o) { showToast('Сначала выделите фигуру или картинку: щёлкните по ней.'); return; }
  try {
    if (o.kind === 'shape') {
      const list = model.getShapes(grid.sheet);
      const sh = list[o.index];
      // Линия и стрелка: зеркало по любой оси меняет направление диагонали.
      const next = sh.kind === 3 || sh.kind === 4 ? { ...sh, flip: !sh.flip }
        : { ...sh, flip_h: axis === 'h' ? !sh.flip_h : !!sh.flip_h, flip_v: axis === 'v' ? !sh.flip_v : !!sh.flip_v };
      model.setShapes(grid.sheet, list.map((x, k) => (k === o.index ? next : x)));
    } else if (o.kind === 'image') {
      const im = model.getImages(grid.sheet)[o.index];
      model.setImageFlip?.(grid.sheet, o.index, axis === 'h' ? !im.flip_h : !!im.flip_h, axis === 'v' ? !im.flip_v : !!im.flip_v);
    } else { showToast('Диаграмму отразить нельзя.'); return; }
  } catch (e) { showToast(String(e)); return; }
  grid.invalidateLayout();
  grid.render();
}

function rotateShape(delta: number): void {
  const i = selectedShape();
  if (i < 0) return;
  const sh = model.getShapes(grid.sheet)[i];
  grid.onShapeRotate(i, (((sh.rotation || 0) + delta) % 360 + 360) % 360);
}

/** Окно фигуры: текст, заливка, контур, шрифт; «Удалить». */
function shapeDialog(index: number): void {
  const list = model.getShapes(grid.sheet);
  const sh = list[index];
  if (!sh) return;
  const line = sh.kind === 3 || sh.kind === 4;
  const overlay = $('recovery');
  const colorRow = (key: string, label: string, value: string) =>
    `<p><label><input type="checkbox" data-on="${key}"${value ? ' checked' : ''}> ${label}</label> <input type="color" data-c="${key}" value="${value || '#000000'}" style="width:36px;height:24px;padding:0"></p>`;
  overlay.innerHTML = `<div class="modal"><h2>${SHAPE_NAMES[sh.kind] ?? 'Фигура'}</h2>
    ${line ? '' : '<p><textarea data-f="text" rows="4" style="width:100%;box-sizing:border-box;font:inherit" placeholder="Текст"></textarea></p>'}
    ${line ? '' : colorRow('fill', 'Заливка', sh.fill)}
    ${colorRow('line', line ? 'Цвет линии' : 'Контур', sh.line_color || (line ? '#000000' : ''))}
    <p><label>Толщина: <input type="number" data-f="lw" min="1" max="20" style="width:60px"> px</label>${line ? '<label style="margin-left:14px"><input type="checkbox" data-f="flip"> Снизу вверх</label>' : ''}</p>
    ${line ? '' : `${colorRow('text', 'Цвет текста', sh.text_color)}
    <p><label>Размер шрифта: <input type="number" data-f="fs" min="6" max="96" style="width:60px"></label>
      <label style="margin-left:14px"><input type="checkbox" data-f="bold"> Жирный</label>
      <label style="margin-left:14px">Выравнивание: <select data-f="align"><option value="0">слева</option><option value="1">по центру</option><option value="2">справа</option></select></label></p>`}
    <p><label>Поворот: <input type="number" data-f="rot" min="0" max="359" style="width:60px">°</label>
      <button data-act="rot90" title="Повернуть на 90° по часовой стрелке">↻ 90°</button>
      <button data-act="flipH" title="Отразить слева направо">⇆</button> <button data-act="flipV" title="Отразить сверху вниз">⇅</button></p>
    <p>Порядок: <button data-act="front">На передний план</button> <button data-act="forward">Вперёд</button>
      <button data-act="backward">Назад</button> <button data-act="back">На задний план</button></p>
    <div class="rec-actions"><button data-act="delete" class="danger">Удалить</button><button data-act="cancel">Отмена</button><button data-act="ok" class="primary">Применить</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const f = (n: string) => box.querySelector<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(`[data-f="${n}"]`);
  const on = (k: string) => box.querySelector<HTMLInputElement>(`[data-on="${k}"]`);
  const col = (k: string) => box.querySelector<HTMLInputElement>(`[data-c="${k}"]`);
  if (f('text')) f('text')!.value = sh.text;
  f('lw')!.value = String(sh.line_width || 1);
  if (f('flip')) f('flip')!.checked = sh.flip;
  f('rot')!.value = String(sh.rotation || 0);
  if (f('fs')) f('fs')!.value = String(sh.font_size || 11);
  if (f('bold')) f('bold')!.checked = sh.bold;
  if (f('align')) f('align')!.value = String(sh.align);
  f('text')?.focus();
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'flipH' || act === 'flipV') { close(); grid.selObj = grid.images.length + grid.charts.length + index; flipSelected(act === 'flipH' ? 'h' : 'v'); return; }
    if (act === 'rot90') { f('rot')!.value = String(((Number(f('rot')!.value) || 0) + 90) % 360); return; }
    if (['front', 'forward', 'backward', 'back'].includes(act)) { close(); grid.selObj = grid.images.length + grid.charts.length + index; orderShape(act as ShapeOrder); return; }
    try {
      if (act === 'delete') model.setShapes(grid.sheet, list.filter((_, k) => k !== index));
      if (act === 'ok') {
        const pick = (k: string) => (on(k)?.checked ? col(k)!.value.toUpperCase() : '');
        const next = {
          ...sh,
          text: f('text')?.value ?? sh.text,
          fill: line ? '' : pick('fill'),
          line_color: line ? (pick('line') || '#000000') : pick('line'),
          line_width: Math.max(1, Math.min(20, Math.round(Number(f('lw')!.value) || 1))),
          flip: f('flip') ? f('flip')!.checked : sh.flip,
          rotation: (((Math.round(Number(f('rot')!.value)) || 0) % 360) + 360) % 360,
          text_color: line ? '' : pick('text'),
          font_size: f('fs') ? Math.max(0, Math.min(96, Number(f('fs')!.value) || 0)) : sh.font_size,
          bold: f('bold') ? f('bold')!.checked : sh.bold,
          align: f('align') ? Number(f('align')!.value) : sh.align,
        };
        model.setShapes(grid.sheet, list.map((x, k) => (k === index ? next : x)));
      }
      if (act === 'delete') grid.selObj = -1;
    } catch (err) { showToast(String(err)); }
    grid.render();
    close();
  });
}

// --- Диаграммы ---

/** Окно диаграммы: тип, заголовок, диапазон, шаблон оформления (цвета, легенда, подписи); для существующей — ещё «Удалить». */
function chartDialog(existing: number | null, initial: { kind: number; title: string; range: string; look?: Partial<ChartLook> & ChartAxes }): void {
  const overlay = $('recovery');
  const kinds = CHART_NAMES;
  const templates = [...CHART_TEMPLATES, ...settings.chartTemplates];
  const look: ChartLook = {
    colors: initial.look?.colors?.length ? [...initial.look.colors] : [...CHART_TEMPLATES[0].colors],
    legend: initial.look?.legend ?? 0,
    labels: initial.look?.labels ?? false,
  };
  const isCustom = !!initial.look?.colors?.length;
  overlay.innerHTML = `<div class="modal"><h2>${existing === null ? 'Новая диаграмма' : 'Диаграмма'}</h2>
    <p>Первая строка диапазона — названия рядов, первый столбец — подписи. Круговая и кольцевая берут первый ряд.</p>
    <p><label>Тип: <select data-f="kind">${kinds.map((k, i) => `<option value="${i}"${i === initial.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></label></p>
    <p><label>Заголовок: <input data-f="title" style="width:60%"></label></p>
    <p><label>Данные: <input data-f="range" style="width:40%" placeholder="A1:C5"></label></p>
    <p><label>Шаблон: <select data-f="tpl"><option value="-1">${isCustom ? 'Свои цвета' : 'Классика'}</option>${templates.map((t, i) => `<option value="${i}">${t.name}</option>`).join('')}</select></label>
      <button data-act="save-tpl" title="Сохранить текущие цвета, легенду и подписи как свой шаблон">Сохранить как шаблон…</button></p>
    <p>Цвета: <span data-f="swatches"></span></p>
    <p><label>Легенда: <select data-f="legend"><option value="0">снизу</option><option value="1">справа</option><option value="2">нет</option></select></label>
      <label style="margin-left:14px"><input type="checkbox" data-f="labels"> Подписи значений</label></p>
    <details data-f="axes" ${initial.look && (initial.look.x_title || initial.look.y_title || initial.look.y_min != null || initial.look.y_max != null || initial.look.no_grid || initial.look.no_markers || initial.look.smooth || initial.look.thick) ? 'open' : ''}>
      <summary>Оси и линии</summary>
      <p><label>Подпись оси X: <input data-f="xt" style="width:55%"></label></p>
      <p><label>Подпись оси Y: <input data-f="yt" style="width:55%"></label></p>
      <p>Шкала значений: <label>от <input data-f="ymin" size="6" placeholder="авто"></label> <label>до <input data-f="ymax" size="6" placeholder="авто"></label></p>
      <p><label><input type="checkbox" data-f="grid"> Линии сетки</label></p>
      <p data-f="linebox"><label><input type="checkbox" data-f="markers"> Маркеры точек</label>
        <label style="margin-left:12px"><input type="checkbox" data-f="smooth"> Сглаженные линии</label>
        <label style="margin-left:12px"><input type="checkbox" data-f="thick"> Толстые линии</label></p>
    </details>
    <div class="rec-actions">${existing === null ? '' : '<button data-act="delete" class="danger">Удалить</button>'}
    <button data-act="cancel">Отмена</button><button data-act="ok" class="primary">${existing === null ? 'Создать' : 'Применить'}</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const f = (n: string) => box.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-f="${n}"]`)!;
  f('title').value = initial.title;
  f('range').value = initial.range;
  addRangePicker(f('range'));
  const lk = initial.look ?? {};
  f('xt').value = lk.x_title ?? ''; f('yt').value = lk.y_title ?? '';
  f('ymin').value = lk.y_min == null ? '' : String(lk.y_min); f('ymax').value = lk.y_max == null ? '' : String(lk.y_max);
  f('grid').checked = !lk.no_grid; f('markers').checked = !lk.no_markers; f('smooth').checked = !!lk.smooth; f('thick').checked = !!lk.thick;
  const num = (v: string): number | null => { const n = Number(v.trim().replace(',', '.')); return v.trim() !== '' && Number.isFinite(n) ? n : null; };
  const showLineOpts = () => { box.querySelector<HTMLElement>('[data-f="linebox"]')!.hidden = Number(f('kind').value) !== 1; };
  f('kind').addEventListener('change', showLineOpts); showLineOpts();
  const swatches = () => {
    const rg = parseRange(f('range').value.trim().toUpperCase());
    const kind = Number(f('kind').value);
    const count = rg ? Math.min(8, isPieKind(kind) ? rg[2] - rg[0] : rg[3] - rg[1]) : 1;
    box.querySelector('[data-f="swatches"]')!.innerHTML = Array.from({ length: count }, (_, i) =>
      `<input type="color" data-color="${i}" value="${look.colors[i] ?? CHART_TEMPLATES[0].colors[i % 8]}" style="width:32px;height:24px;padding:0;border:1px solid #bbb">`).join(' ');
    f('legend').value = String(look.legend);
    f('labels').checked = look.labels;
  };
  swatches();
  f('range').addEventListener('change', swatches);
  f('kind').addEventListener('change', swatches);
  f('legend').addEventListener('change', () => { look.legend = Number(f('legend').value); });
  f('labels').addEventListener('change', () => { look.labels = f('labels').checked; });
  box.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.color !== undefined) look.colors[Number(t.dataset.color)] = t.value;
  });
  f('tpl').addEventListener('change', () => {
    const t = templates[Number(f('tpl').value)];
    if (t) { look.colors = [...t.colors]; look.legend = t.legend; look.labels = t.labels; swatches(); }
  });
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'save-tpl') {
      const name = prompt('Название шаблона:')?.trim();
      if (!name) return;
      const t = { name, colors: [...look.colors], legend: look.legend, labels: look.labels };
      settings.chartTemplates = [...settings.chartTemplates.filter((x) => x.name !== name), t];
      saveSettings();
      showToast(`Шаблон «${name}» сохранён.`);
      return;
    }
    try {
      const list = model.getCharts(grid.sheet);
      if (act === 'delete' && existing !== null) model.setCharts(grid.sheet, list.filter((_, k) => k !== existing));
      if (act === 'ok') {
        const c = { kind: Number(f('kind').value), title: f('title').value.trim(), range: ((v) => { const i = v.lastIndexOf('!'); return v.slice(0, i + 1) + v.slice(i + 1).toUpperCase(); })(f('range').value.trim()), colors: look.colors, legend: look.legend, labels: look.labels,
          x_title: f('xt').value.trim(), y_title: f('yt').value.trim(), y_min: num(f('ymin').value), y_max: num(f('ymax').value),
          no_grid: !f('grid').checked, no_markers: !f('markers').checked, smooth: f('smooth').checked, thick: f('thick').checked };
        if (!parseRange(c.range)) { showToast('Укажите диапазон из двух и более строк и столбцов, например A1:C5.'); return; }
        if (existing === null) {
          // Новая диаграмма — справа от данных, чтобы не закрывать их.
          const [rr1, , , cc2] = parseRange(c.range)!;
          model.setCharts(grid.sheet, [...list, { ...c, row: rr1, column: cc2 + 2, dx: 0, dy: 0, width: 480, height: 288 }]);
          grid.selObj = grid.images.length + list.length;
        } else {
          model.setCharts(grid.sheet, list.map((x, k) => (k === existing ? { ...x, ...c } : x)));
        }
      }
    } catch (err) { showToast(String(err)); }
    grid.render();
    close();
  });
}

/** Последний вид диаграммы из галереи: основная часть кнопки «Диаграммы» вставляет его. */
let lastChartKind = 0;

/** Галерея диаграмм: группы со значками видов. */
function chartGallery(x: number, y: number): void {
  const menu = document.createElement('div');
  menu.className = 'shape-gallery chart-gallery';
  for (const g of CHART_GALLERY) {
    const h = document.createElement('div');
    h.className = 'shape-gallery-title';
    h.textContent = g.title;
    const row = document.createElement('div');
    row.className = 'shape-gallery-grid';
    for (const kind of g.kinds) {
      const b = document.createElement('button');
      b.title = CHART_NAMES[kind];
      b.innerHTML = chartIconSvg(kind);
      b.addEventListener('click', () => { menu.remove(); lastChartKind = kind; insertChart(kind); });
      row.append(b);
    }
    menu.append(h, row);
  }
  document.body.append(menu);
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  const close = (e: Event) => { if (!menu.contains(e.target as Node)) { menu.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}

function insertChart(kind: number): void {
  const s = grid.sel;
  const single = s.r1 === s.r2 && s.c1 === s.c2;
  // Выделены целые строки или столбцы — берём занятую часть листа, как в Excel.
  const [dr1, dc1, dr2, dc2] = model.getSheetDimension(grid.sheet);
  const [r1, c1, r2, c2] = single ? [dr1, dc1, dr2, dc2] : [s.r1, s.c1, Math.min(s.r2, Math.max(dr2, s.r1)), Math.min(s.c2, Math.max(dc2, s.c1))];
  chartDialog(null, { kind, title: '', range: `${columnName(c1)}${r1}:${columnName(c2)}${r2}` });
}

function editSelectedChart(): void {
  const o = grid.objAt(grid.selObj);
  if (o?.kind !== 'chart') { showToast('Выделите диаграмму щелчком мыши.'); return; }
  const c = model.getCharts(grid.sheet)[o.index];
  chartDialog(o.index, { kind: c.kind, title: c.title, range: c.range, look: c });
}
/** Макросы книги для кнопок: разбор при щелчке (книга могла смениться). */
function bookMacros(): { modules: VbaModule[]; macros: MacroRef[] } {
  const { modules } = readModules(model);
  return { modules, macros: listMacros(modules) };
}

/** Запустить макрос фигуры, если макросы разрешены. */
function runShapeMacro(index: number): void {
  const assigned = model.getShapes(grid.sheet)[index]?.macro ?? '';
  const { modules, macros } = bookMacros();
  const found = findAssigned(macros, assigned);
  // Свой записанный макрос проверяется отдельно и выполняется без кода файла.
  const own = !!found && recordedModules(model).some((x) => x.name === found.module);
  const allowed = own ? ownMacrosAllowed() : macrosAllowed(model, doc.path);
  if (!allowed.ok) { showToast(`Макрос не запущен. ${allowed.why}`, 6000); return; }
  if (!found) { showToast(`Макрос «${assigned.replace(/^.*!/, '')}» не найден в книге.`, 6000); return; }
  void runMacro(macroHost, own ? recordedModules(model) : modules.filter((m) => !recordedModules(model).some((x) => x.name === m.name)), found);
}
grid.onShapeRun = runShapeMacro;

const setShapeMacro = (index: number, value: string) => {
  try { model.setShapes(grid.sheet, model.getShapes(grid.sheet).map((x, k) => (k === index ? { ...x, macro: value } : x))); grid.invalidateLayout(); grid.render(); }
  catch (e) { showToast(String(e)); }
};

grid.onShapeMenu = (x, y, index) => {
  const sh = model.getShapes(grid.sheet)[index];
  if (!sh) return;
  showMenu([
    { label: 'Назначить макрос…', run: () => openAssignMacro(model, sh.macro ?? '', focusGrid, (v) => setShapeMacro(index, v)) },
    ...(sh.macro ? [{ label: 'Выполнить макрос', run: () => runShapeMacro(index) }] : []),
    { label: 'Изменить фигуру…', run: () => shapeDialog(index) },
  ], x, y);
};

grid.onObjectDouble = () => {
  const o = grid.objAt(grid.selObj);
  if (o?.kind === 'chart') editSelectedChart();
  else if (o?.kind === 'shape') shapeDialog(o.index);
};

// --- Защита листа, ячеек и структуры книги ---

// Отказы движка на защищённом листе (правка, вставка, форматирование и т. д.) — сообщением, а не ошибкой.
window.addEventListener('unhandledrejection', (e) => { if (/защищ/.test(String(e.reason))) { e.preventDefault(); showToast(String(e.reason).replace(/^Error: /, '')); } });
window.addEventListener('error', (e) => { if (/защищ/.test(e.message)) { e.preventDefault(); showToast(e.message.replace(/^(Uncaught )?Error: /, '')); } });


/** Окно пароля. confirm — ввод дважды (защита), иначе один раз (снятие). Пустой пароль при защите — без пароля. null — отмена. */
const PERMISSIONS: [string, string][] = [
  ['formatCells', 'форматирование ячеек'], ['formatColumns', 'форматирование столбцов (ширина, скрытие)'], ['formatRows', 'форматирование строк (высота, скрытие)'],
  ['insertColumns', 'вставку столбцов'], ['insertRows', 'вставку строк'], ['deleteColumns', 'удаление столбцов'], ['deleteRows', 'удаление строк'], ['sort', 'сортировку'],
];
/** Что отметили в окне защиты листа как разрешённое. */
let chosenPermissions: string[] = [];

function askPassword(title: string, okLabel: string, confirm: boolean, perms = false): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = $('recovery');
    overlay.innerHTML = `<div class="modal"><h2>${title}</h2>
      ${confirm ? '<p>Пароль можно не задавать: тогда защиту снимет любой. Забытый пароль восстановить нельзя.</p>' : ''}
      <p><label>Пароль: <input type="password" data-f="pw" autocomplete="off" style="width:60%"></label></p>
      ${confirm ? '<p><label>Повторите: <input type="password" data-f="pw2" autocomplete="off" style="width:60%"></label></p>' : ''}
      ${perms ? `<p>Разрешить всем пользователям листа:</p>${PERMISSIONS.map(([k, t]) => `<label style="display:block;margin-left:8px"><input type="checkbox" data-perm="${k}"> ${t}</label>`).join('')}` : ''}
      <div class="rec-actions"><button data-act="cancel">Отмена</button><button data-act="ok" class="primary">${okLabel}</button></div></div>`;
    overlay.hidden = false;
    const box = overlay.querySelector<HTMLElement>('.modal')!;
    const input = (n: string) => box.querySelector<HTMLInputElement>(`[data-f="${n}"]`);
    input('pw')!.focus();
    const done = (v: string | null) => { overlay.hidden = true; focusGrid(); resolve(v); };
    const ok = () => {
      if (confirm && input('pw')!.value !== input('pw2')!.value) { showToast('Пароли не совпадают.'); return; }
      chosenPermissions = [...box.querySelectorAll<HTMLInputElement>('[data-perm]')].filter((c) => c.checked).map((c) => c.dataset.perm!);
      done(input('pw')!.value);
    };
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') done(null); if (e.key === 'Enter') ok(); });
    box.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'ok') ok(); else if (act === 'cancel') done(null);
    });
  });
}

const randomSalt = () => crypto.getRandomValues(new Uint8Array(16));

async function toggleSheetProtection(): Promise<void> {
  if (editing) commitEdit(0, 0);
  try {
    if (model.isSheetProtected(grid.sheet)) {
      const pw = await askPasswordIf(model.isSheetPasswordProtected(grid.sheet), 'Снять защиту листа', 'Снять защиту');
      if (pw === null) return;
      model.unprotectSheet(grid.sheet, pw);
      showToast('Защита листа снята.');
    } else {
      const pw = await askPassword('Защитить лист', 'Защитить', true, true);
      if (pw === null) return;
      model.protectSheet(grid.sheet, pw, randomSalt(), chosenPermissions);
      showToast('Лист защищён: менять можно только незащищённые ячейки.');
    }
  } catch (e) { showToast(String(e).replace(/^Error: /, '')); }
  grid.invalidateLayout(); updateFormulaBar(); refreshRibbon();
}

/** Пароль нужен — спрашиваем; не нужен — пустой пароль без вопросов. */
async function askPasswordIf(needed: boolean, title: string, okLabel: string): Promise<string | null> {
  return needed ? askPassword(title, okLabel, false) : '';
}

async function toggleBookProtection(): Promise<void> {
  try {
    if (model.isStructureLocked()) {
      const pw = await askPasswordIf(model.isStructurePasswordProtected(), 'Снять защиту структуры книги', 'Снять защиту');
      if (pw === null) return;
      model.unlockStructure(pw);
      showToast('Защита структуры снята.');
    } else {
      const pw = await askPassword('Защитить структуру книги', 'Защитить', true);
      if (pw === null) return;
      model.lockStructure(pw, randomSalt());
      showToast('Структура книги защищена.');
    }
  } catch (e) { showToast(String(e).replace(/^Error: /, '')); }
  renderSheetTabs(); refreshRibbon();
}

/** Окно «Защита ячеек»: защищаемая ячейка, скрыть формулы (действует после защиты листа). */
function cellProtectionDialog(): void {
  if (editing) commitEdit(0, 0);
  const s = grid.sel;
  const cur = model.getCellStyle(grid.sheet, s.row, s.column).style.protection ?? { locked: true, hidden: false };
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal"><h2>Защита ячеек</h2>
    <p><label><input type="checkbox" data-f="locked"${cur.locked ? ' checked' : ''}> Защищаемая ячейка</label></p>
    <p><label><input type="checkbox" data-f="hidden"${cur.hidden ? ' checked' : ''}> Скрыть формулы</label></p>
    <p>Параметры начинают действовать после защиты листа (Рецензирование → Защитить лист).</p>
    <div class="rec-actions"><button data-act="cancel">Отмена</button><button data-act="ok" class="primary">Применить</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'ok') {
      const flag = (f: string) => String(box.querySelector<HTMLInputElement>(`[data-f="${f}"]`)!.checked);
      const mark = model.undoMark();
      try {
        model.updateRangeStyle(selectionArea(), 'protection.locked', flag('locked'));
        model.updateRangeStyle(selectionArea(), 'protection.hidden', flag('hidden'));
      } catch (err) { showToast(String(err)); }
      model.mergeUndoSince(mark);
      grid.render();
    }
    close();
  });
}

// --- Примечания и разрывы страниц ---

function commentOf(row: number, column: number): { ref: string; text: string; author: string } | undefined {
  const ref = `${columnName(column)}${row}`;
  try { return model.getComments(grid.sheet).find((c) => c.ref === ref); } catch { return undefined; }
}

function deleteComment(row: number, column: number): void {
  if (!commentOf(row, column)) return;
  model.deleteComment(grid.sheet, row, column);
  grid.render();
}

/** Окно примечания: создать, изменить или удалить (пустой текст). */
function editComment(row: number, column: number): void {
  const old = commentOf(row, column);
  const overlay = $('recovery');
  overlay.innerHTML = `<div class="modal"><h2>Примечание к ячейке ${columnName(column)}${row}</h2>
    <textarea class="comment-text" rows="6" style="width:100%;box-sizing:border-box;font:inherit"></textarea>
    <div class="rec-actions">${old ? '<button data-act="delete" class="danger">Удалить</button>' : ''}
    <button data-act="cancel">Отмена</button><button data-act="ok" class="primary">Сохранить</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const area = box.querySelector<HTMLTextAreaElement>('textarea')!;
  area.value = old?.text ?? '';
  area.focus();
  const close = () => { overlay.hidden = true; focusGrid(); };
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', async (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'ok') {
      try { model.setComment(grid.sheet, row, column, area.value, old?.author || await desk.currentUser()); } catch (err) { showToast(String(err).replace(/^Error: /, '')); }
    }
    if (act === 'delete') model.deleteComment(grid.sheet, row, column);
    if (act !== 'cancel') grid.render();
    close();
  });
}

/** Всплывающее примечание при наведении. */
const commentTip = Object.assign(document.createElement('div'), { className: 'comment-tip', hidden: true });
document.body.appendChild(commentTip);
let tipCell = '';
grid.onCellHover = (row, column, x, y) => {
  const c = row ? commentOf(row, column) : undefined;
  const lk = row && !c ? linkOf(row, column) : undefined;
  if (lk) {
    const key = `L${row}:${column}`;
    if (key !== tipCell) {
      tipCell = key;
      const where = lk.type === 'Internal' ? lk.location : lk.target;
      commentTip.textContent = `${lk.tooltip ? `${lk.tooltip}\n` : ''}${where}\nCtrl+щелчок — открыть`;
    }
    commentTip.style.left = `${Math.min(x + 14, window.innerWidth - 280)}px`;
    commentTip.style.top = `${Math.min(y + 14, window.innerHeight - 120)}px`;
    commentTip.hidden = false;
    return;
  }
  if (!c) { commentTip.hidden = true; tipCell = ''; return; }
  const key = `${row}:${column}`;
  if (key !== tipCell) {
    tipCell = key;
    commentTip.textContent = '';
    if (c.author) commentTip.append(Object.assign(document.createElement('b'), { textContent: `${c.author}:` }), document.createElement('br'));
    commentTip.append(c.text);
  }
  commentTip.style.left = `${Math.min(x + 14, window.innerWidth - 280)}px`;
  commentTip.style.top = `${Math.min(y + 14, window.innerHeight - 120)}px`;
  commentTip.hidden = false;
};
document.addEventListener('mouseleave', () => { commentTip.hidden = true; tipCell = ''; });

/** Подсказка проверки данных у выделенной ячейки. */
const valTip = Object.assign(document.createElement('div'), { className: 'comment-tip', hidden: true });
document.body.appendChild(valTip);
function showValidationPrompt(): void {
  valTip.hidden = true;
  if (editing) return;
  let p: { title: string; message: string } | null = null;
  try { p = model.getValidationPrompt(grid.sheet, grid.sel.row, grid.sel.column); } catch { /* нет подсказки */ }
  if (!p) return;
  valTip.textContent = '';
  if (p.title) valTip.append(Object.assign(document.createElement('b'), { textContent: p.title }), document.createElement('br'));
  valTip.append(p.message);
  const r = grid.activeRect(), host = grid.scroller.getBoundingClientRect();
  valTip.style.left = `${Math.min(host.left + r.x + 4, window.innerWidth - 280)}px`;
  valTip.style.top = `${Math.min(host.top + r.y + r.h + 4, window.innerHeight - 100)}px`;
  valTip.hidden = false;
}
document.addEventListener('keydown', () => { valTip.hidden = true; }, true);

/** Разрыв страницы выше и левее активной ячейки (как в Excel). */
function pageBreak(on: boolean): void {
  const s = grid.sel;
  const mark = model.undoMark();
  if (s.r1 > 1) model.setPageBreak(grid.sheet, true, s.r1 - 1, on);
  if (s.c1 > 1) model.setPageBreak(grid.sheet, false, s.c1 - 1, on);
  model.mergeUndoSince(mark);
  grid.render();
}

function askSize(kind: 'column' | 'row'): void {
  const s = grid.sel;
  const current = kind === 'column' ? Math.round(model.getColumnWidth(grid.sheet, s.column))
    : Math.round(model.getRowHeight(grid.sheet, s.row) * 22 / 25);
  const answer = prompt(kind === 'column' ? 'Ширина столбца (в пикселях; 0 — скрыть):' : 'Высота строки (в пикселях; 0 — скрыть):', String(current));
  const px = Number(answer?.replace(',', '.'));
  if (!answer || !Number.isFinite(px) || px < 0 || px > 2000) return;
  setSize(kind, kind === 'column' ? s.c1 : s.r1, kind === 'column' ? s.c2 : s.r2, px);
  focusGrid();
}

function setSize(kind: 'column' | 'row', from: number, to: number, px: number): void {
  to = Math.min(to, kind === 'column' ? LAST_COLUMN : LAST_ROW);
  // Ноль — скрыть, как в Excel; другое значение заодно показывает скрытые.
  const hide = px < 1;
  const mark = model.undoMark();
  if (kind === 'column') {
    model.setColumnsHidden(grid.sheet, from, to, hide);
    if (!hide) model.setColumnsWidth(grid.sheet, from, to, px);
  } else {
    model.setRowsHidden(grid.sheet, from, to, hide);
    if (!hide) model.setRowsHeight(grid.sheet, from, to, Grid.rowPxToModel(px));
  }
  model.mergeUndoSince(mark);
  grid.invalidateLayout();
  placeEditor();
}

/** Ширина по содержимому (двойной щелчок по границе), как в Excel. */
function fitColumn(column: number): number {
  let w = 0;
  for (const r of model.getRowsWithData(grid.sheet, column)) {
    const text = model.getFormattedCellValue(grid.sheet, r, column);
    if (!text) continue;
    const f = model.getCellStyle(grid.sheet, r, column).style.font;
    measure.font = `${f.i ? 'italic ' : ''}${f.b ? 'bold ' : ''}${Math.round((f.sz ?? 11) * 1.33)}px ${fontStack(f.name)}`;
    w = Math.max(w, measure.measureText(text).width);
  }
  return w ? Math.ceil(w + 10) : 90;
}

function fitRow(row: number): number {
  let need = 22;
  // Как Excel: объединённые ячейки в автоподгонке высоты не участвуют.
  const merged = mergedIn(row, 1, row, 16_384);
  for (const c of model.getColumnsWithData(grid.sheet, row)) {
    if (merged.some((m) => c >= m.column && c <= m.column + m.width - 1)) continue;
    const st = model.getCellStyle(grid.sheet, row, c).style;
    const text = model.getFormattedCellValue(grid.sheet, row, c);
    const rot = st.alignment?.text_rotation ?? 0;
    if (rot && text) { need = Math.max(need, rotatedHeight(text, st, rot)); continue; }
    need = Math.max(need, st.alignment?.wrap_text && text
      ? grid.measureWrapped(text, st, grid.columnPx(c))
      : Math.round((st.font.sz ?? 11) * 1.33 + 8));
  }
  return Math.min(409, need);
}

/** Высоты, которые поставила сама подгонка: лист → строка → px. Остальные — заданы вручную. */
const autoHeights = new Map<number, Map<number, number>>();

/** Высота строки не менялась вручную: стандартная или ровно та, что поставила подгонка. */
function isAutoHeight(row: number, nowPx: number): boolean {
  return nowPx === 22 || autoHeights.get(grid.sheet)?.get(row) === nowPx;
}

/** Высота под повёрнутый текст (как рисует grid.drawText); 255 — буквы столбиком. */
function rotatedHeight(text: string, st: CellStyle, rot: number): number {
  const f = st.font;
  const px = Math.round((f.sz ?? 11) * 1.33);
  if (rot === 255) return Math.min(409, [...text.replace(/\n/g, '')].length * Math.round(px * 1.1) + 8);
  measure.font = `${f.i ? 'italic ' : ''}${f.b ? 'bold ' : ''}${px}px ${fontStack(f.name)}`;
  // Строки, разделённые Alt+Enter, идут рядом друг с другом поперёк наклонной базовой линии.
  const lines = text.split('\n');
  const tw = Math.max(...lines.map((l) => measure.measureText(l).width));
  const rad = ((rot <= 90 ? rot : rot - 90) * Math.PI) / 180;
  return Math.min(409, Math.ceil(tw * Math.sin(rad) + lines.length * Math.round(px * 1.22) * Math.cos(rad) + 8));
}

/** Высота строк с переносом текста — по содержимому, как в Excel; строки с ручной высотой не трогаем. */
function fitRows(r1: number, r2: number): void {
  if (r2 - r1 > 500) return;
  for (let r = r1; r <= r2; r++) {
    const wrapped = [...model.getColumnsWithData(grid.sheet, r)].some((c) => {
      const al = model.getCellStyle(grid.sheet, r, c).style.alignment;
      return al?.wrap_text || al?.text_rotation;
    });
    if (!wrapped) continue;
    const now = Math.round(model.getRowHeight(grid.sheet, r) * 22 / 25);
    const need = fitRow(r);
    // Высота не от подгонки (задана вручную или осталась от прежнего оформления): только увеличиваем, если текст не помещается.
    if (!isAutoHeight(r, now) && need <= now) continue;
    if (need === now) continue;
    setSize('row', r, r, need);
    let rows = autoHeights.get(grid.sheet);
    if (!rows) autoHeights.set(grid.sheet, rows = new Map());
    rows.set(r, need);
  }
}

/** Активная ячейка входит в объединение (кнопка «Объединить» нажата). */
/** Объединения листа, задевающие прямоугольник (без выдачи всех: их бывают сотни тысяч). */
function mergedIn(r1: number, c1: number, r2: number, c2: number): MergedCell[] {
  return model.getMergedCellsIn ? model.getMergedCellsIn(grid.sheet, r1, c1, r2, c2) : model.getMergedCells(grid.sheet).filter((m) => m.row <= r2 && m.row + m.height - 1 >= r1 && m.column <= c2 && m.column + m.width - 1 >= c1);
}

function inMerge(): boolean {
  const s = grid.sel;
  return mergedIn(s.row, s.column, s.row, s.column).length > 0;
}

/** Объединение ячеек, как в Excel: если данных несколько — останется левое верхнее значение. */
/** Объединение — для каждого выделенного диапазона (Ctrl): каждый станет своей ячейкой. */
function merge(kind: 'center' | 'plain' | 'across' | 'undo'): void {
  const ranges = [...grid.extraRanges, grid.sel];
  if (!ranges.some((r) => valuesLost(r, kind).length)) { forEachRange(() => mergeOne(kind)); return; }
  const book = model, sheet = grid.sheet;
  void ask('В объединённой ячейке сохранится только значение из левой верхней заполненной ячейки, остальные значения будут удалены. Продолжить?', 'Объединить', 'Отмена')
    .then((yes) => { if (yes && model === book && grid.sheet === sheet) forEachRange(() => mergeOne(kind)); });
}

/** Ячейки, значения которых объединение удалит (кроме левой верхней заполненной). */
function valuesLost(s: Rect, kind: 'center' | 'plain' | 'across' | 'undo'): [number, number][] {
  if (kind === 'undo' || (kind === 'center' && mergedIn(s.r1, s.c1, s.r2, s.c2).length)) return [];
  const filled: [number, number][] = [];
  for (let r = s.r1; r <= Math.min(s.r2, s.r1 + 2000); r++) {
    for (const c of model.getColumnsWithData(grid.sheet, r)) if (c >= s.c1 && c <= s.c2) filled.push([r, c]);
  }
  return kind === 'across' ? filled.filter(([r, c]) => filled.some(([r2, c2]) => r2 === r && c2 < c)) : filled.slice(1);
}

function mergeOne(kind: 'center' | 'plain' | 'across' | 'undo'): void {
  const area = selectionArea();
  const s = grid.sel;
  const inside = mergedIn(s.r1, s.c1, s.r2, s.c2);
  try {
    if (kind === 'undo' || (kind === 'center' && inside.length)) {
      model.unmergeCells(area);
    } else {
      for (const [r, c] of valuesLost(s, kind)) model.rangeClearContents(grid.sheet, r, c, r, c);
      if (kind === 'center') model.mergeCellsCenter(area);
      else if (kind === 'across') model.mergeCellsAcross(area);
      else model.mergeCells(area);
    }
  } catch (e) {
    showToast(`Не получилось: ${e}`);
  }
  grid.invalidateLayout();
  updateFormulaBar();
  focusGrid();
}

/** Кнопка «Границы»: меню, как в Excel. */
const BORDER_TYPES: [BorderType, string][] = [
  ['All', 'Все границы'], ['Outer', 'Внешние границы'], ['Inner', 'Внутренние границы'],
  ['Bottom', 'Нижняя граница'], ['Top', 'Верхняя граница'], ['Left', 'Левая граница'], ['Right', 'Правая граница'],
  ['None', 'Нет границы'],
];
const BORDER_STYLES: [string, string][] = [
  ['thin', 'тонкая'], ['medium', 'средняя'], ['thick', 'толстая'], ['double', 'двойная'], ['dashed', 'пунктир'], ['dotted', 'точки'],
];

/** Поставить границы: по умолчанию — последний выбор (сначала «Все границы», тонкая). */
function applyBorders(type = settings.borderType as BorderType, st = settings.borderStyle): void {
  const style = st === 'dashed' ? 'mediumdashed' : st;
  void onTargets('Границы', () => model.setAreaWithBorder(selectionArea(), { item: { style, color: '#000000' }, type }))
    .catch((e) => showToast(String(e))).then(() => grid.render());
  grid.render();
  focusGrid();
}

/** Линия образца: тонкая, средняя, толстая, двойная, пунктир, точки. */
function borderLine(st: string, x1: number, y1: number, x2: number, y2: number): string {
  const w = st === 'thick' ? 3 : st === 'medium' ? 2 : 1.3;
  const dash = st === 'dashed' ? ' stroke-dasharray="3 2"' : st === 'dotted' ? ' stroke-dasharray="1.2 1.6"' : '';
  if (st === 'double') {
    const dx = y1 === y2 ? 0 : 1.3, dy = y1 === y2 ? 1.3 : 0;
    return `<path d="M${x1 - dx} ${y1 - dy}L${x2 - dx} ${y2 - dy}M${x1 + dx} ${y1 + dy}L${x2 + dx} ${y2 + dy}" stroke="currentColor" stroke-width="0.9"/>`;
  }
  return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="currentColor" stroke-width="${w}"${dash}/>`;
}

/** Значок «Границ»: какие границы и какой линией (на кнопке и в меню). */
function borderIcon(type: BorderType, st: string): string {
  const a = 3, b = 17, c = 10;
  const sides: Record<string, [number, number, number, number]> = {
    top: [a, a, b, a], bottom: [a, b, b, b], left: [a, a, a, b], right: [b, a, b, b], h: [a, c, b, c], v: [c, a, c, b],
  };
  const on: Record<string, string[]> = {
    All: ['top', 'bottom', 'left', 'right', 'h', 'v'], Outer: ['top', 'bottom', 'left', 'right'], Inner: ['h', 'v'],
    Top: ['top'], Bottom: ['bottom'], Left: ['left'], Right: ['right'], None: [],
  };
  const guide = Object.values(sides).map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join('');
  const lines = (on[type] ?? []).map((k) => borderLine(st, ...sides[k])).join('');
  return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="${guide}" stroke="currentColor" stroke-width="0.7" stroke-dasharray="1 1.5" opacity=".45"/>${lines}</svg>`;
}

/** Кнопка «Границы» показывает текущий выбор. */
function syncBordersButton(): void {
  const b = document.querySelector<HTMLElement>('.btn[data-command="format.borders"]');
  if (!b) return;
  b.innerHTML = borderIcon(settings.borderType as BorderType, settings.borderStyle);
  const t = BORDER_TYPES.find((x) => x[0] === settings.borderType)?.[1] ?? '';
  const l = BORDER_STYLES.find((x) => x[0] === settings.borderStyle)?.[1] ?? '';
  b.title = `Границы: ${t.toLowerCase()}, линия ${l}`;
}

/** Стрелка у кнопки «Границы»: какие границы и какой линией. Выбор запоминается. */
function bordersMenu(x: number, y: number): void {
  showMenu([
    ...BORDER_TYPES.map(([type, label]) => ({
      label, icon: borderIcon(type, settings.borderStyle), checked: type === settings.borderType,
      separator: type === 'Bottom' || type === 'None',
      run: () => { settings.borderType = type; saveSettings(); syncBordersButton(); applyBorders(); },
    })),
    ...BORDER_STYLES.map(([st, label], i) => ({
      label: `Линия: ${label}`, icon: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none">${borderLine(st, 2, 10, 18, 10)}</svg>`,
      checked: st === settings.borderStyle, separator: i === 0,
      run: () => { settings.borderStyle = st; saveSettings(); syncBordersButton(); showToast(`Линия границ: ${label}. Щелчок по кнопке «Границы» ставит «${BORDER_TYPES.find((b) => b[0] === settings.borderType)?.[1]}» этой линией.`); },
    })),
  ], x, y);
}

grid.onResize = (kind, index, px) => {
  const s = grid.sel;
  // Тянут границу одного из выделенных целиком столбцов (строк) — меняются все.
  const many = kind === 'column' ? s.r1 === 1 && s.r2 === LAST_ROW && index >= s.c1 && index <= s.c2
    : s.c1 === 1 && s.c2 === LAST_COLUMN && index >= s.r1 && index <= s.r2;
  const [from, to] = many ? (kind === 'column' ? [s.c1, s.c2] : [s.r1, s.r2]) : [index, index];
  if (px !== null) { setSize(kind, from, to, px); return; }
  for (let i = from; i <= Math.min(to, from + 500); i++) {
    const fit = kind === 'column' ? fitColumn(i) : fitRow(i);
    setSize(kind, i, i, fit);
    if (kind === 'row') {
      // Подгонка по двойному щелчку возвращает строку в «авто», как в Excel.
      let rows = autoHeights.get(grid.sheet);
      if (!rows) autoHeights.set(grid.sheet, rows = new Map());
      rows.set(i, fit);
    }
  }
};

// Маркер заполнения: формулы протягиваются со сдвигом ссылок, ряды
// продолжаются (1, 2 → 3, 4…; январь → февраль…), как в Excel.
grid.onFill = async (t) => {
  const s = grid.sel;
  const area = selectionArea();
  const rows = t.r1 !== s.r1 || t.r2 !== s.r2;
  // Куда тянем (без исходных ячеек): там могут быть скрытые строки/столбцы.
  const ext: Rect = rows
    ? (t.r1 < s.r1 ? { r1: t.r1, c1: s.c1, r2: s.r1 - 1, c2: s.c2 } : { r1: s.r2 + 1, c1: s.c1, r2: t.r2, c2: s.c2 })
    : (t.c1 < s.c1 ? { r1: s.r1, c1: t.c1, r2: s.r2, c2: s.c1 - 1 } : { r1: s.r1, c1: s.c2 + 1, r2: s.r2, c2: t.c2 });
  const info = hiddenIn(ext);
  let visibleOnly = false;
  if (info.rows || info.cols) {
    const c = await askHidden('Протягивание', info);
    if (!c) return;
    visibleOnly = c === 'visible';
  }
  // Только видимые: запоминаем скрытые ячейки и возвращаем их после протягивания.
  const keep: { r: number; c: number; content: string; style: CellStyle }[] = [];
  if (visibleOnly) {
    for (let r = ext.r1; r <= ext.r2; r++) {
      for (let c = ext.c1; c <= ext.c2; c++) {
        if (model.getRowHeight(grid.sheet, r) === 0 || model.getColumnWidth(grid.sheet, c) === 0) {
          keep.push({ r, c, content: model.getCellContent(grid.sheet, r, c), style: model.getCellStyle(grid.sheet, r, c).style });
        }
      }
    }
  }
  const mark = model.undoMark();
  try {
    if (rows) model.autoFillRows(area, t.r1 < s.r1 ? t.r1 : t.r2);
    else model.autoFillColumns(area, t.c1 < s.c1 ? t.c1 : t.c2);
    for (const k of keep) {
      if (k.content) model.setUserInput(grid.sheet, k.r, k.c, k.content);
      else model.rangeClearContents(grid.sheet, k.r, k.c, k.r, k.c);
      model.setSelectedCell(k.r, k.c);
      model.onPasteStyles([[k.style]]);
    }
  } catch (e) {
    showToast(`Не получилось протянуть: ${e}`);
  }
  model.mergeUndoSince(mark);
  grid.selectRange(t.r1, t.c1, t.r2, t.c2);
  updateFormulaBar();
  updateStatus();
};

/** Закрепить области: строки выше и столбцы левее активной ячейки. */
function freezeMenu(x: number, y: number): void {
  const s = grid.sel, f = grid.frozen;
  const pins = readPins();
  const d = model.getSheetDimension(grid.sheet);
  // Строки снизу: выделенные; если выделена одна ячейка — её строка (обычно «Итого»).
  const rows = { a: s.r1, b: Math.min(s.r2, Math.max(d[2], s.r1)) };
  const cols = { a: s.c1, b: Math.min(s.c2, Math.max(d[3], s.c1)) };
  const span = (k: 'row' | 'column', p: { a: number; b: number }) =>
    k === 'row' ? (p.a === p.b ? `строку ${p.a}` : `строки ${p.a}–${p.b}`) : (p.a === p.b ? `столбец ${columnName(p.a)}` : `столбцы ${columnName(p.a)}–${columnName(p.b)}`);
  showMenu([
    { label: f.rows || f.columns ? 'Снять закрепление сверху и слева' : `Закрепить области (выше и левее ${columnName(s.column)}${s.row})`,
      run: () => {
        if (f.rows || f.columns) { grid.setFrozen(0, 0); return; }
        // Как в Excel: закрепляются строки от первой видимой строки окна до строки перед курсором и столбцы от первого видимого столбца до столбца перед курсором.
        const r0 = grid.firstVisibleRow(), c0 = grid.firstVisibleColumn();
        grid.setFrozen(s.row > r0 ? s.row - 1 : 0, s.column > c0 ? s.column - 1 : 0, r0, c0);
      } },
    { label: 'Закрепить верхнюю строку', run: () => { const r0 = grid.firstVisibleRow(); grid.setFrozen(r0, 0, r0, 1); } },
    { label: 'Закрепить первый столбец', run: () => { const c0 = grid.firstVisibleColumn(); grid.setFrozen(0, c0, 1, c0); } },
    { label: `Закрепить снизу: ${span('row', rows)}`, separator: true, run: () => setPins(rows, pins.cols) },
    { label: `Закрепить справа: ${span('column', cols)}`, run: () => setPins(pins.rows, cols) },
    ...(pins.rows ? [{ label: `Снять закрепление снизу (${span('row', pins.rows)})`, run: () => setPins(null, pins.cols) }] : []),
    ...(pins.cols ? [{ label: `Снять закрепление справа (${span('column', pins.cols)})`, run: () => setPins(pins.rows, null) }] : []),
  ], x, y);
}

// --- Закрепление снизу и справа: хранится в книге именами _ENS_PinRows /
// _ENS_PinCols (ссылки сдвигаются при вставке и удалении строк). В Excel такого
// закрепления нет: там эти имена просто видны в «Диспетчере имён».

type Span = { a: number; b: number } | null;
const PIN_ROWS = '_ENS_PinRows', PIN_COLS = '_ENS_PinCols';

function readPins(): { rows: Span; cols: Span } {
  let rows: Span = null, cols: Span = null;
  try {
    for (const d of model.getDefinedNameList()) {
      if (d.scope !== grid.sheet) continue;
      const m = /\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)\s*$/i.exec(d.formula);
      if (!m) continue;
      if (d.name === PIN_ROWS) rows = { a: Number(m[2]), b: Number(m[4]) };
      if (d.name === PIN_COLS) cols = { a: columnNumber(m[1]), b: columnNumber(m[3]) };
    }
  } catch { /* старый движок */ }
  return { rows, cols };
}

function setPins(rows: Span, cols: Span): void {
  const name = model.getWorksheetsProperties()[grid.sheet].name;
  const q = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
  const put = (key: string, ref: string | null) => {
    const has = model.getDefinedNameList().some((d) => d.name === key && d.scope === grid.sheet);
    if (!ref) { if (has) model.deleteDefinedName(key, grid.sheet); return; }
    if (has) model.updateDefinedName(key, grid.sheet, key, grid.sheet, ref);
    else model.newDefinedName(key, grid.sheet, ref);
  };
  const mark = model.undoMark();
  try {
    put(PIN_ROWS, rows ? `${q}!$A$${rows.a}:$A$${rows.b}` : null);
    put(PIN_COLS, cols ? `${q}!$${columnName(cols.a)}$1:$${columnName(cols.b)}$1` : null);
  } catch (e) {
    showToast(`Не получилось: ${e}`);
  }
  model.mergeUndoSince(mark);
  syncPins();
  focusGrid();
}

function syncPins(): void {
  const p = readPins();
  grid.setPins(p.rows, p.cols);
}

let lastPointer = { x: 200, y: 160 };
document.addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; }, true);

// --- Отменить / Повторить: видно, можно ли, и что сработало ---

const qaSave = $<HTMLButtonElement>('qa-save');
const qaPrint = $<HTMLButtonElement>('qa-print');
qaSave.innerHTML = icon('save', 20);
qaPrint.innerHTML = icon('print', 20);
for (const [b, id] of [[qaSave, 'file.save'], [qaPrint, 'file.print']] as const) {
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => run(id));
}

const qaUndo = $<HTMLButtonElement>('qa-undo');
const qaRedo = $<HTMLButtonElement>('qa-redo');
qaUndo.innerHTML = icon('arrow_undo', 20);
qaRedo.innerHTML = icon('arrow_redo', 20);
for (const [b, kind] of [[qaUndo, 'undo'], [qaRedo, 'redo']] as const) {
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => undoRedo(kind));
}

/** Значок «подмигивает», когда действие отменено или повторено. */
function wink(kind: 'undo' | 'redo'): void {
  const els = [kind === 'undo' ? qaUndo : qaRedo, ...document.querySelectorAll<HTMLElement>(`.btn[data-command="edit.${kind}"]`)];
  for (const el of els) {
    el.classList.remove('wink');
    void el.offsetWidth; // перезапуск анимации
    el.classList.add('wink');
  }
}

const SCOPES: ['book' | 'sheet' | 'others', string][] = [
  ['book', 'Вся книга'], ['sheet', 'Только этот лист'], ['others', 'Только другие листы, не этот'],
];
const qaScope = $<HTMLButtonElement>('qa-scope');
function showScope(): void {
  const label = SCOPES.find(([k]) => k === settings.undoScope)![1];
  qaScope.textContent = settings.undoScope === 'book' ? '▾' : `▾ ${settings.undoScope === 'sheet' ? 'лист' : 'др.'}`;
  qaScope.title = `Что отменяют стрелки: ${label}`;
  // Ползунок «Правила отмены» на ленте показывает то же правило.
  document.dispatchEvent(new Event('ens-undo-scope'));
}
showScope();
document.addEventListener('ens-undo-scope-set', () => { showScope(); syncUndoState(); });
qaScope.addEventListener('mousedown', (e) => e.preventDefault());
qaScope.addEventListener('click', () => {
  const r = qaScope.getBoundingClientRect();
  showMenu(SCOPES.map(([k, text]) => ({
    label: text, checked: settings.undoScope === k,
    run: () => { settings.undoScope = k; saveSettings(); showScope(); syncUndoState(); },
  })), r.left, r.bottom + 2);
});

/** 0 — вся книга, иначе режим отмены по листам. */
const scopeMode = () => (settings.undoScope === 'sheet' ? 0 : 1);

function undoRedo(kind: 'undo' | 'redo'): void {
  if (settings.undoScope !== 'book') {
    const code = kind === 'undo' ? model.undoScoped(grid.sheet, scopeMode()) : model.redoScoped(grid.sheet, scopeMode());
    if (code === 1) { showToast(kind === 'undo' ? 'Отменять нечего (в выбранной области).' : 'Повторять нечего (в выбранной области).'); return; }
    if (code === 2) {
      showToast('Дальше отмена по листам невозможна: следующее действие меняет строки, столбцы или листы целиком. Переключите область на «Вся книга».');
      return;
    }
    wink(kind);
    afterUndoSheets();
    grid.invalidateLayout();
    updateFormulaBar();
    updateStatus();
    syncUndoState();
    return;
  }
  const can = kind === 'undo' ? model.canUndo() : model.canRedo();
  if (!can) { showToast(kind === 'undo' ? 'Отменять нечего.' : 'Повторять нечего.'); return; }
  if (kind === 'undo') model.undo(); else model.redo();
  wink(kind);
  afterUndoSheets();
  grid.invalidateLayout();
  updateFormulaBar();
  updateStatus();
  syncUndoState();
}

/** После отмены и повтора: ярлыки листов (скрыть, показать, переименовать, удалить листы
 *  отменяются тоже — раньше ярлыки оставались прежними), открыт видимый лист. */
function afterUndoSheets(): void {
  const props = model.getWorksheetsProperties();
  if (grid.sheet >= props.length || props[grid.sheet]?.state !== 'visible') {
    const next = props.findIndex((p) => p.state === 'visible');
    setSheet(Math.max(0, next), false);
  } else {
    // отмена удаления листа выбирает в движке восстановленный лист: движок и сетка — на одном листе,
    // иначе копирование возьмёт ячейки другого листа
    model.setSelectedSheet(grid.sheet);
    renderSheetTabs();
  }
}

/** Нефритовые — когда можно, серые — когда нельзя. */
function syncUndoState(): void {
  syncOutline();
  syncPins();
  const u = model.canUndo(); // с отменой по листам кнопка живая, пока есть что отменять: при препятствии объяснит причину
  const r = model.canRedo();
  qaUndo.disabled = !u;
  qaRedo.disabled = !r;
  document.querySelectorAll<HTMLElement>('.btn[data-command="edit.undo"]').forEach((b) => b.classList.toggle('disabled', !u));
  document.querySelectorAll<HTMLElement>('.btn[data-command="edit.redo"]').forEach((b) => b.classList.toggle('disabled', !r));
}
setInterval(syncUndoState, 400);

// --- Данные: сортировка, фильтр, поиск ---

/** «Текущая область», как Ctrl+A в Excel: сплошной блок данных вокруг ячейки. */
type Rect = { r1: number; c1: number; r2: number; c2: number };

function currentRegion(row: number, column: number, start?: Rect): Rect {
  let { r1, c1, r2, c2 } = start ?? { r1: row, c1: column, r2: row, c2: column };
  // Заполненность берём списками строк по столбцам (один вызов движка на столбец),
  // а не вопросом о каждой ячейке: быстро и на больших таблицах.
  const byColumn = new Map<number, Set<number>>();
  const filled = (r: number, c: number) => {
    if (r < 1 || c < 1) return false;
    let rows = byColumn.get(c);
    if (!rows) { rows = new Set(model.getRowsWithData(grid.sheet, c)); byColumn.set(c, rows); }
    return rows.has(r);
  };
  for (let grow = true, guard = 0; grow && guard < 10_000; guard++) {
    grow = false;
    for (let c = c1 - 1; c <= c2 + 1; c++) {
      if (filled(r1 - 1, c)) { r1--; grow = true; break; }
      if (filled(r2 + 1, c)) { r2++; grow = true; break; }
    }
    for (let r = r1 - 1; r <= r2 + 1; r++) {
      if (filled(r, c1 - 1)) { c1--; grow = true; break; }
      if (filled(r, c2 + 1)) { c2++; grow = true; break; }
    }
  }
  return { r1, c1, r2, c2 };
}

/** Похоже ли, что первая строка — заголовки (текст над числами), как угадывает Excel. */
function hasHeader(r: { r1: number; c1: number; r2: number; c2: number }): boolean {
  if (r.r2 <= r.r1) return false;
  let text = true, numberBelow = false;
  for (let c = r.c1; c <= r.c2; c++) {
    const t = model.getCellType(grid.sheet, r.r1, c);
    if (t !== 2 && model.getFormattedCellValue(grid.sheet, r.r1, c) !== '') text = false;
    if (model.getCellType(grid.sheet, r.r1 + 1, c) !== 2) numberBelow = true;
  }
  return text && numberBelow;
}

/** Выделение без пустого «хвоста»: весь столбец — это только его заполненная часть. */
function usedSelection(): Rect | null {
  const s = grid.sel;
  const d = model.getSheetDimension(grid.sheet);
  const r = { r1: s.r1, c1: s.c1, r2: Math.min(s.r2, d[2]), c2: Math.min(s.c2, d[3]) };
  return r.r2 < r.r1 || r.c2 < r.c1 ? null : r;
}

const auditHost: AuditHost = {
  model: () => model,
  cell: () => ({ sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column }),
  redraw: () => grid.render(),
  toast: showToast,
  focus: focusGrid,
};
const trace = new Trace(auditHost);
grid.drawOverlay = (ctx, rect) => drawArrows(ctx, trace.arrows(), grid.sheet, rect);
const pivotHost: PivotHost = {
  model: () => model,
  sheet: () => grid.sheet,
  selection: () => grid.sel,
  region: (row, column, start) => currentRegion(row, column, start),
  decimal: () => (localeId().startsWith('en') ? '.' : ','),
  go: (sheet, row, column) => { if (sheet !== grid.sheet) setSheet(sheet, false); renderSheetTabs(); grid.select(row, column); },
  refresh: () => { grid.invalidateLayout(); grid.render(); updateFormulaBar(); updateStatus(); syncSlicers(pivotHost, $('grid')); },
  toast: showToast,
  focus: focusGrid,
};
const dataHost: DataHost = {
  model: () => model,
  sheet: () => grid.sheet,
  selection: () => grid.sel,
  region: (row, column, start) => currentRegion(row, column, start),
  hasHeader: (r) => hasHeader(r),
  select: (r) => grid.selectRange(r.r1, r.c1, r.r2, r.c2),
  decimal: () => (localeId().startsWith('en') ? '.' : ','),
  refresh: () => { grid.invalidateLayout(); grid.render(); updateFormulaBar(); updateStatus(); },
  toast: (text) => showToast(text),
  focus: () => focusGrid(),
};

const BLANKS_CODE = { last: 0, first: 1, zero: 2 } as const;

/** Сортировка, как в Excel. По умолчанию строки переезжают целиком (вся таблица);
 *  если выделен только столбец, а рядом есть данные — спрашиваем, как в Excel.
 *  custom — окно «Настраиваемая сортировка» (уровни, заголовки, пустые). */
async function sortBy(column: number, descending: boolean, custom = false, target?: SheetFilter): Promise<void> {
  const s = grid.sel;
  // Таблица с фильтром: та, где активная ячейка (или та, чья кнопка нажата).
  const f = target ?? filterAt(grid.sheet, s.row, s.column);
  let range: Rect;
  let header: boolean;
  let expand = true;
  let canExpand = false;
  if (f) {
    range = { r1: f.r1, c1: f.c1, r2: f.r2, c2: f.c2 };
    header = true;
  } else {
    const sel = usedSelection();
    if (!sel) { showToast('В выделении нет данных для сортировки.'); return; }
    const single = s.r1 === s.r2 && s.c1 === s.c2;
    const region = single ? currentRegion(s.row, s.column) : currentRegion(sel.r1, sel.c1, sel);
    if (single) {
      range = region;
    } else {
      canExpand = region.c1 < sel.c1 || region.c2 > sel.c2;
      if (canExpand && !custom) {
        const answer = await askExpand();
        if (!answer) return;
        if (answer === 'custom') custom = true;
        else expand = answer === 'expand';
      }
      range = expand ? { r1: Math.min(sel.r1, region.r1), c1: region.c1, r2: Math.max(sel.r2, region.r2), c2: region.c2 } : sel;
    }
    header = hasHeader(range);
  }
  let request: SortRequest = { levels: [{ column, descending }], header, blanks: settings.sortBlanks, expand };
  if (custom) {
    const cols = [];
    for (let c = range.c1; c <= range.c2; c++) cols.push({ column: c, title: columnTitle(c, header ? model.getFormattedCellValue(grid.sheet, range.r1, c) : '') });
    const answer = await customSort(cols, request, canExpand);
    if (!answer) { focusGrid(); return; }
    request = answer;
    settings.sortBlanks = answer.blanks;
    saveSettings();
    if (canExpand && !answer.expand) {
      const sel = usedSelection()!;
      range = { ...sel };
    }
  }
  const top = request.header ? range.r1 + 1 : range.r1;
  const area = { sheet: grid.sheet, row: top, column: range.c1, width: range.c2 - range.c1 + 1, height: range.r2 - top + 1 };
  if (area.height < 2) { focusGrid(); return; }
  const keys = request.levels
    .filter((l) => l.column >= area.column && l.column < area.column + area.width)
    .flatMap((l) => [l.column, l.descending ? 1 : 0]);
  if (!keys.length) keys.push(Math.min(Math.max(column, area.column), area.column + area.width - 1), descending ? 1 : 0);
  try {
    // При фильтре, как в Excel, переставляются только видимые строки.
    model.sortRangeBy(area, keys, BLANKS_CODE[request.blanks], !!f);
  } catch (e) {
    showToast(`Не удалось отсортировать: ${e}`);
  }
  grid.render();
  updateFormulaBar();
  focusGrid();
}

function toggleFilter(): void {
  const s = grid.sel;
  // В таблице с фильтром — снять его; иначе включить для таблицы вокруг выделения.
  const existing = filterAt(grid.sheet, s.row, s.column);
  if (existing) { removeFilter(grid.sheet, existing); return; }
  const sel = usedSelection();
  if (!sel) { showToast('Выделите таблицу с данными, чтобы включить фильтр.'); return; }
  // Одна ячейка (или одна объединённая) — ищем шапку сами; иначе фильтр в выделенной строке.
  const om = grid.mergeOf(s.row, s.column);
  const single = (s.r1 === s.r2 && s.c1 === s.c2)
    || (!!om && s.r1 === om.row && s.c1 === om.column && s.r2 === om.row + om.height - 1 && s.c2 === om.column + om.width - 1);
  const region = single ? currentRegion(s.row, s.column) : currentRegion(sel.r1, sel.c1, sel);
  let header: number, c1 = region.c1, c2 = region.c2;
  if (!single) {
    // Выделена строка шапки (или ячейки в ней) — фильтр ставим именно в неё.
    header = sel.r1;
    if (!(s.c1 === 1 && s.c2 === LAST_COLUMN)) { c1 = sel.c1; c2 = sel.c2; }
  } else {
    // Одна ячейка: пропускаем строки названия (объединены по ширине) и верхние
    // этажи многострочной шапки (объединения, уходящие ниже), как сделал бы человек.
    header = region.r1;
    const merges = mergedIn(region.r1, region.c1, region.r2, region.c2);
    for (let guard = 0; guard < 20 && header < region.r2; guard++) {
      const inRow = merges.filter((m) => m.row <= header && m.row + m.height - 1 >= header && m.column <= region.c2 && m.column + m.width - 1 >= region.c1);
      const title = inRow.some((m) => m.width > 1 && m.row === header && m.height === 1);
      const goesDown = inRow.some((m) => m.row + m.height - 1 > header);
      if (!title && !goesDown) break;
      header++;
    }
  }
  addFilter(grid.sheet, { r1: header, c1, r2: Math.max(region.r2, header), c2, criteria: new Map() });
}

initFilter({
  model: () => model,
  sheet: () => grid.sheet,
  sort: (column, descending, f) => sortBy(column, descending, false, f),
  changed: () => { syncFilter(); updateStatus(); },
});
/** Выделение для правил: целые строки и столбцы — до конца данных (но не меньше активной ячейки). */
function selectionRect(): Rect {
  const s = grid.sel, d = model.getSheetDimension(grid.sheet);
  return {
    r1: s.r1, c1: s.c1,
    r2: s.r2 === LAST_ROW ? Math.max(d[2], s.r1) : s.r2,
    c2: s.c2 === LAST_COLUMN ? Math.max(d[3], s.c1) : s.c2,
  };
}

initConditional({
  model: () => model,
  sheet: () => grid.sheet,
  sheetName: () => model.getWorksheetsProperties()[grid.sheet].name,
  selection: selectionRect,
  render: () => grid.render(),
  toast: showToast,
  focus: focusGrid,
});

/** Меню «Условное форматирование» — под кнопкой на ленте (или у указателя). */
function openConditionalMenu(): void {
  const b = document.querySelector<HTMLElement>('.btn[data-command="format.conditional"]');
  const r = b?.getBoundingClientRect();
  if (r && r.width) conditionalMenu(r.left, r.bottom + 2);
  else conditionalMenu(lastPointer.x, lastPointer.y + 8);
}

// После текущего щелчка: иначе тот же mousedown сразу закрыл бы окно.
grid.onFilterButton = (row, column, x, y) => setTimeout(() => openFilterPopup(row, column, x, y));

initRangePicker({
  selection: (format) => {
    const s = grid.sel, cell = (r: number, c: number) => `${columnName(c)}${r}`;
    const plain = s.r1 === s.r2 && s.c1 === s.c2 ? cell(s.r1, s.c1) : `${cell(s.r1, s.c1)}:${cell(s.r2, s.c2)}`;
    if (format === 'plain') return plain;
    const name = model.getWorksheetsProperties()[grid.sheet].name;
    const q = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
    const abs = (r: number, c: number) => `$${columnName(c)}$${r}`;
    return `${q}!${abs(s.r1, s.c1)}${s.r1 === s.r2 && s.c1 === s.c2 ? '' : `:${abs(s.r2, s.c2)}`}`;
  },
  focusGrid,
});

initNames({
  model: () => model,
  sheet: () => grid.sheet,
  selectionRef: () => {
    const s = grid.sel, name = model.getWorksheetsProperties()[grid.sheet].name;
    const q = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
    const cell = (r: number, c: number) => `$${columnName(c)}$${r}`;
    return `${q}!${cell(s.r1, s.c1)}${s.r1 === s.r2 && s.c1 === s.c2 ? '' : `:${cell(s.r2, s.c2)}`}`;
  },
  goTo: (formula) => { const r = refsIn(formula.toUpperCase())[0]; if (r) goTo(r); },
  changed: () => { grid.render(); updateFormulaBar(); updateStatus(); },
  toast: showToast,
});

initFind({
  model: () => model,
  sheet: () => grid.sheet,
  active: () => ({ row: grid.sel.row, column: grid.sel.column }),
  goTo: (sheet, row, column) => { if (sheet !== grid.sheet) setSheet(sheet, false); grid.select(row, column); },
  changed: () => { grid.render(); updateFormulaBar(); updateStatus(); },
  toast: showToast,
});

/** Специальная вставка (Ctrl+Alt+V): значения, форматы, транспонировать. */
/** Откуда берёт вставка. Решается так же, как у обычной (Ctrl+V): по тому, что сейчас в системном буфере. */
type PasteSource =
  | { kind: 'own'; clip: Clip }
  | { kind: 'other'; clip: SharedClip }
  | { kind: 'text'; text: string }
  | { kind: 'none' };

/** Системный буфер; null — окно его не даёт прочитать (браузер не разрешил или не ответил). */
async function readSystem(): Promise<string | null> {
  try {
    return isTauri ? await readText() : await withTimeout(navigator.clipboard.readText(), CLIPBOARD_READ_TIMEOUT_MS, 'чтение буфера обмена');
  } catch { return null; }
}

/** Другое окно скопировало то же самое позже: своё скопированное устарело. */
function newerElsewhere(text: string): boolean {
  const o = sharedClip();
  return !!o?.link && o.link.book !== bookId && sameText(o.text, text);
}

function pasteSource(text: string | null): PasteSource {
  const other = sharedClip();
  if (text === null) {
    // Буфер не читается: каждое копирование в любом окне переписывает общее хранилище, по нему видно, кто скопировал последним.
    if (other && other.link?.book !== bookId) return { kind: 'other', clip: other };
    return clip ? { kind: 'own', clip } : other ? { kind: 'other', clip: other } : { kind: 'none' };
  }
  if (clip && sameText(text, clip.text) && !newerElsewhere(text)) return { kind: 'own', clip };
  if (other && sameText(text, other.text)) return { kind: 'other', clip: other };
  return text ? { kind: 'text', text } : { kind: 'none' };
}

async function pasteSpecialMenu(x: number, y: number): Promise<void> {
  const text = await readSystem();
  const source = pasteSource(text);
  // Своё скопированное устарело — как при обычной вставке, рамка гаснет.
  if (clip && source.kind !== 'own') dropClip();
  if (text === null && source.kind !== 'none') showToast('Системный буфер обмена не читается: берётся скопированное в ENS-Table.');
  showMenu(pasteSpecialItems(source), x, y);
}

/** Пункты для подменю: список строится сразу, а источник уточняется по буферу в момент выбора. */
function pasteSpecialSubmenu(): MenuItem[] {
  return pasteSpecialItems(pasteSource(null)).map((item) => ({
    ...item,
    run: () => void readSystem().then((text) => {
      const source = pasteSource(text);
      if (clip && source.kind !== 'own') dropClip();
      const same = (label: string) => label === item.label || (label.startsWith('Вставить связь') && item.label.startsWith('Вставить связь'));
      const found = pasteSpecialItems(source).find((i) => same(i.label));
      if (found && !found.disabled) found.run();
      else showToast(source.kind === 'text' ? `«${item.label}»: в буфере обмена только текст.` : `«${item.label}»: в буфере обмена этого нет.`);
    }),
  }));
}

/** В буфере текст из другой программы (или слишком большой диапазон из другого окна): только значения. */
function textSpecialItems(text: string): MenuItem[] {
  const put = (turn: boolean) => () => {
    const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
    const w = Math.max(...rows.map((r) => r.length));
    const full = rows.map((r) => Array.from({ length: w }, (_, i) => r[i] ?? ''));
    const at = { r: grid.sel.r1, c: grid.sel.c1 };
    try {
      model.setSelectedCell(at.r, at.c);
      model.pasteValueTexts(full, turn);
      grid.selectRange(at.r, at.c, at.r + (turn ? w : full.length) - 1, at.c + (turn ? full.length : w) - 1);
    } catch (e) { showToast(`Не удалось вставить: ${e}`); }
    grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
  };
  return [
    { label: 'Вставить всё', keys: 'Ctrl+V', run: () => paste(text) },
    { label: 'Значения', run: put(false) },
    { label: 'Транспонировать (значения)', run: put(true) },
    { label: 'Форматов и формул нет: в буфере только текст', separator: true, disabled: true, run: () => {} },
  ];
}

/** Пункты специальной вставки для источника. */
function pasteSpecialItems(source: PasteSource): MenuItem[] {
  if (source.kind === 'none') return [{ label: 'Сначала скопируйте ячейки (Ctrl+C)', disabled: true, run: () => {} }];
  if (source.kind === 'text') return textSpecialItems(source.text);
  if (source.kind === 'other') {
    const other = source.clip;
    if (other.values) return foreignSpecialItems(other);
    return [
      { label: 'Вставить всё', keys: 'Ctrl+V', run: () => paste(other.text) },
      ...(other.link ? [{ label: `Вставить связь с «${other.link.title}»`, run: () => void pasteLink(other.range, other.link!) }] : []),
    ];
  }
  const c = source.clip;
  const [r1, c1, r2, c2] = c.range;
  const at = () => { model.setSelectedCell(grid.sel.r1, grid.sel.c1); };
  const done = (h: number, w: number) => {
    grid.selectRange(grid.sel.r1, grid.sel.c1, grid.sel.r1 + h - 1, grid.sel.c1 + w - 1);
    grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
  };
  const styles = () => {
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const row = [];
      for (let col = c1; col <= c2; col++) row.push(model.getCellStyle(c.sheet, r, col).style);
      out.push(row);
    }
    return out;
  };
  const run2 = (f: () => void, h: number, w: number) => { try { f(); } catch (e) { showToast(`Не удалось вставить: ${e}`); } done(h, w); };
  // Формулы: как «Вставить всё», но оформление ячеек остаётся прежним.
  const area = () => ({ r: grid.sel.r1, c: grid.sel.c1 });
  const keepFormats = (f: () => void) => {
    const { r, c: col } = area();
    const kept = [];
    for (let i = 0; i < r2 - r1 + 1; i++) {
      const row = [];
      for (let j = 0; j < c2 - c1 + 1; j++) row.push(model.getCellStyle(grid.sheet, r + i, col + j).style);
      kept.push(row);
    }
    f();
    model.setSelectedCell(r, col);
    model.setSelectedRange(r, col, r, col);
    model.onPasteStyles(kept);
  };
  return [
    { label: 'Вставить всё', keys: 'Ctrl+V', run: () => paste(c.text) },
    { label: 'Формулы', run: () => run2(() => keepFormats(() => { at(); model.pasteFromClipboard(c.sheet, c.range, c.data, false); }), r2 - r1 + 1, c2 - c1 + 1) },
    { label: 'Текст формулы', run: () => run2(() => {
      const { r, c: col } = area();
      for (let i = 0; i <= r2 - r1; i++) {
        for (let j = 0; j <= c2 - c1; j++) {
          const text = model.getCellContent(c.sheet, r1 + i, c1 + j);
          model.setUserInput(grid.sheet, r + i, col + j, text.startsWith('=') ? `'${text}` : text);
        }
      }
    }, r2 - r1 + 1, c2 - c1 + 1) },
    { label: 'Значения', run: () => run2(() => { at(); model.pasteValues(c.sheet, c.range, false); }, r2 - r1 + 1, c2 - c1 + 1) },
    { label: 'Значения и форматы', run: () => run2(() => {
      at(); model.pasteValues(c.sheet, c.range, false);
      model.setSelectedRange(grid.sel.r1, grid.sel.c1, grid.sel.r1, grid.sel.c1); model.onPasteStyles(styles());
    }, r2 - r1 + 1, c2 - c1 + 1) },
    { label: 'Форматы', run: () => run2(() => {
      model.setSelectedCell(grid.sel.r1, grid.sel.c1);
      model.setSelectedRange(grid.sel.r1, grid.sel.c1, grid.sel.r2, grid.sel.c2);
      model.onPasteStyles(styles());
    }, Math.max(r2 - r1 + 1, grid.sel.r2 - grid.sel.r1 + 1), Math.max(c2 - c1 + 1, grid.sel.c2 - grid.sel.c1 + 1)) },
    { label: 'Транспонировать (значения)', separator: true, run: () => run2(() => { at(); model.pasteValues(c.sheet, c.range, true); }, c2 - c1 + 1, r2 - r1 + 1) },
    ...specialExtras({
      h: r2 - r1 + 1, w: c2 - c1 + 1,
      rows: () => model.valueTexts(c.sheet, c.range), styles, widths: () => { const o = []; for (let col = c1; col <= c2; col++) o.push(model.getColumnWidth(c.sheet, col)); return o; },
      pasteAll: () => { at(); model.pasteFromClipboard(c.sheet, c.range, c.data, false); },
    }),
    { label: 'Вставить связь', run: () => void pasteLink(c.range, null, c.sheet) },
  ];
}

type ForeignCell = { text: string; style: CellStyleT };
type CellStyleT = Parameters<typeof model.onPasteStyles>[0][number][number];
const foreignCell = (o: SharedClip, r: number, c: number): ForeignCell | undefined => (o.data as Map<number, Map<number, ForeignCell>>).get(r)?.get(c);
function foreignHasFormulas(o: SharedClip): boolean {
  for (const row of (o.data as Map<number, Map<number, ForeignCell>>).values()) for (const cell of row.values()) if (cell.text.startsWith('=')) return true;
  return false;
}
function foreignStyles(o: SharedClip): CellStyleT[][] {
  const [r1, c1, r2, c2] = o.range;
  const out: CellStyleT[][] = [];
  for (let r = r1; r <= r2; r++) { const row: CellStyleT[] = []; for (let c = c1; c <= c2; c++) row.push(foreignCell(o, r, c)!.style); out.push(row); }
  return out;
}

/** Пункты специальной вставки для ячеек, скопированных в ДРУГОЙ книге: значения и оформление приходят вместе с буфером. */
function foreignSpecialItems(o: SharedClip): MenuItem[] {
  const [r1, c1, r2, c2] = o.range;
  const h = r2 - r1 + 1, w = c2 - c1 + 1;
  const rows = o.values!;
  const done = (hh: number, ww: number) => {
    grid.selectRange(grid.sel.r1, grid.sel.c1, grid.sel.r1 + hh - 1, grid.sel.c1 + ww - 1);
    grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
  };
  const run2 = (f: () => void, hh: number, ww: number) => {
    const mark = model.undoMark();
    try { f(); } catch (e) { showToast(`Не удалось вставить: ${e}`); }
    model.mergeUndoSince(mark);
    done(hh, ww);
  };
  const at = () => { model.setSelectedCell(grid.sel.r1, grid.sel.c1); };
  const styles = () => foreignStyles(o);
  const formulasKeepFormats = () => {
    const r = grid.sel.r1, col = grid.sel.c1;
    const kept = [];
    for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(model.getCellStyle(grid.sheet, r + i, col + j).style); kept.push(row); }
    model.setSelectedCell(r, col);
    model.pasteFromOtherBook(o.range, o.data);
    model.setSelectedCell(r, col); model.setSelectedRange(r, col, r, col);
    model.onPasteStyles(kept);
  };
  return [
    { label: 'Вставить всё', keys: 'Ctrl+V', run: () => paste(o.text) },
    { label: 'Формулы', run: () => { run2(formulasKeepFormats, h, w); showToast('Формулы из другой книги: ссылки без имени книги считаются от нового места, проверьте их.'); } },
    { label: 'Текст формулы', run: () => run2(() => {
      for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
        const text = foreignCell(o, r1 + i, c1 + j)?.text ?? '';
        model.setUserInput(grid.sheet, grid.sel.r1 + i, grid.sel.c1 + j, text.startsWith('=') ? `'${text}` : text);
      }
    }, h, w) },
    { label: 'Значения', run: () => run2(() => { at(); model.pasteValueTexts(rows, false); }, h, w) },
    { label: 'Значения и форматы', run: () => run2(() => {
      at(); model.pasteValueTexts(rows, false);
      model.setSelectedRange(grid.sel.r1, grid.sel.c1, grid.sel.r1, grid.sel.c1); model.onPasteStyles(styles());
    }, h, w) },
    { label: 'Форматы', run: () => run2(() => {
      model.setSelectedCell(grid.sel.r1, grid.sel.c1);
      model.setSelectedRange(grid.sel.r1, grid.sel.c1, grid.sel.r2, grid.sel.c2);
      model.onPasteStyles(styles());
    }, Math.max(h, grid.sel.r2 - grid.sel.r1 + 1), Math.max(w, grid.sel.c2 - grid.sel.c1 + 1)) },
    { label: 'Транспонировать (значения)', separator: true, run: () => run2(() => { at(); model.pasteValueTexts(rows, true); }, w, h) },
    ...specialExtras({
      h, w, rows: () => rows, styles, widths: () => o.widths ?? null,
      pasteAll: () => { at(); model.pasteFromOtherBook(o.range, o.data); },
    }),
    ...(o.link ? [{ label: 'Вставить связь', run: () => void pasteLink(o.range, o.link!) }] : []),
  ];
}

/** Остальные пункты специальной вставки как в Excel: числовые форматы, без рамок, ширины столбцов, операции, пропуск пустых.
 *  Источник описан общими функциями, поэтому работает и для ячеек этой книги, и для скопированных в другой. */
interface SpecialSrc {
  h: number; w: number;
  rows: () => string[][];
  styles: () => CellStyleT[][];
  widths: () => number[] | null;
  /** Вставить всё (формулы и оформление источника) в выбранную ячейку. */
  pasteAll: () => void;
}
function specialExtras(src: SpecialSrc): MenuItem[] {
  const { h, w } = src;
  const origin = () => ({ r: grid.sel.r1, c: grid.sel.c1 });
  const destStyles = () => {
    const { r, c } = origin();
    const out = [];
    for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(model.getCellStyle(grid.sheet, r + i, c + j).style); out.push(row); }
    return out;
  };
  const applyStyles = (styles: CellStyleT[][]) => {
    const { r, c } = origin();
    model.setSelectedCell(r, c); model.setSelectedRange(r, c, r, c);
    model.onPasteStyles(styles);
  };
  const run3 = (f: () => void) => {
    const mark = model.undoMark();
    const { r, c } = origin();
    try { f(); } catch (e) { showToast(`Не удалось вставить: ${e}`); }
    model.mergeUndoSince(mark);
    grid.selectRange(r, c, r + h - 1, c + w - 1);
    grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
  };
  const withNumFmt = () => {
    const kept = destStyles(), from = src.styles();
    return kept.map((row, i) => row.map((st, j) => ({ ...st, num_fmt: from[i][j].num_fmt })));
  };
  const comma = settings.decimal === 'comma';
  const num = (t: string): number | null => {
    const x = t.trim();
    if (x === '') return 0;
    const n = Number(comma ? x.replace(/\s/g, '').replace(',', '.') : x.replace(/[\s,]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const out = (n: number) => { const t = String(Math.round(n * 1e12) / 1e12); return comma ? t.replace('.', ',') : t; };
  const operation = (f: (a: number, b: number) => number | null) => () => {
    const { r, c } = origin();
    const from = src.rows();
    const to = model.valueTexts(grid.sheet, [r, c, r + h - 1, c + w - 1]);
    let skipped = 0;
    run3(() => {
      for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
        const a = num(to[i][j]), b = num(from[i][j]);
        if (a === null || b === null) { if (from[i][j] !== '') skipped++; continue; }
        const v = f(a, b);
        if (v === null) { skipped++; continue; }
        model.setUserInput(grid.sheet, r + i, c + j, out(v));
      }
    });
    if (skipped) showToast(`Не изменено ячеек: ${skipped} (текст или деление на ноль).`);
  };
  return [
    { label: 'Формулы и форматы чисел', separator: true, run: () => run3(() => { const nf = withNumFmt(); src.pasteAll(); applyStyles(nf); }) },
    { label: 'Значения и форматы чисел', run: () => run3(() => { const nf = withNumFmt(); const { r, c } = origin(); model.setSelectedCell(r, c); model.pasteValueTexts(src.rows(), false); applyStyles(nf); }) },
    { label: 'Значения, пропуская пустые', run: () => run3(() => {
      const { r, c } = origin();
      const to = model.valueTexts(grid.sheet, [r, c, r + h - 1, c + w - 1]);
      const rows = src.rows().map((row, i) => row.map((t, j) => (t === '' ? to[i][j] : t)));
      model.setSelectedCell(r, c); model.pasteValueTexts(rows, false);
    }) },
    { label: 'Без рамок', run: () => run3(() => {
      const kept = destStyles();
      src.pasteAll();
      const { r, c } = origin();
      const next = kept.map((row, i) => row.map((st, j) => ({ ...model.getCellStyle(grid.sheet, r + i, c + j).style, border: st.border })));
      applyStyles(next as CellStyleT[][]);
    }) },
    { label: 'Ширины столбцов', run: () => run3(() => {
      const widths = src.widths();
      if (!widths) throw new Error('ширины столбцов недоступны (скопируйте ячейки заново)');
      const { c } = origin();
      widths.forEach((px, j) => model.setColumnsWidth(grid.sheet, c + j, c + j, px));
      grid.invalidateLayout();
    }) },
    { label: 'Операция: сложить', separator: true, run: operation((a, b) => a + b) },
    { label: 'Операция: вычесть', run: operation((a, b) => a - b) },
    { label: 'Операция: умножить', run: operation((a, b) => a * b) },
    { label: 'Операция: разделить', run: operation((a, b) => (b === 0 ? null : a / b)) },
  ];
}

/** Имя листа в ссылке: в кавычках, если нужно (пробелы, знаки, цифра в начале, вид адреса). */
function sheetRef(name: string): string {
  const plain = /^[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name);
  return plain ? `${name}!` : `'${name.replace(/'/g, "''")}'!`;
}

/** «Специальная вставка → Вставить связь», как в Excel: в каждую ячейку — формула-ссылка на
 *  скопированную. Своя книга — `=Лист!A1`; другая — `='C:\Папка\[Книга.xlsx]Лист'!A1`
 *  (путь — чтобы «Обновить связи» нашла файл), значения сразу берутся из открытой книги.
 *  Одна ячейка — абсолютная ссылка ($A$1), диапазон — относительные. Одна отмена. */
async function pasteLink(range: [number, number, number, number], link: ClipLink | null, ownSheet = 0): Promise<void> {
  const [r1, c1, r2, c2] = range;
  const h = r2 - r1 + 1, w = c2 - c1 + 1;
  const single = h === 1 && w === 1;
  let prefix: string;
  if (link) {
    if (isExternalSheet(link.sheet)) { showToast('Это ссылка на третью книгу: скопируйте ячейки в ней самой.'); return; }
    const dir = link.path ? link.path.slice(0, Math.max(link.path.lastIndexOf('/'), link.path.lastIndexOf('\\')) + 1) : '';
    prefix = `'${`${dir}[${link.title}]${link.sheet}`.replace(/'/g, "''")}'!`;
    // значения — из открытой книги-источника сразу, до формул: первая же формула покажет число
    const bytes = await askValues(link.book, link.sheet, range);
    if (bytes && model.mergeExternalValues) {
      try { model.mergeExternalValues(link.title, link.path, link.sheet, bytes); } catch (e) { showToast(`Значения не получены: ${e}`); }
    } else showToast(`Книга «${link.title}» закрыта или не ответила: значения появятся после «Данные → Обновить связи».`);
  } else {
    prefix = ownSheet === grid.sheet ? '' : sheetRef(model.getWorksheetsProperties()[ownSheet].name);
  }
  const at = { r: grid.sel.r1, c: grid.sel.c1 };
  const mark = model.undoMark();
  try {
    for (let i = 0; i < h; i++) {
      for (let j = 0; j < w; j++) {
        const col = columnName(c1 + j), row = r1 + i;
        model.setUserInput(grid.sheet, at.r + i, at.c + j, single ? `=${prefix}$${col}$${row}` : `=${prefix}${col}${row}`);
      }
    }
  } catch (e) { showToast(`Не удалось вставить связь: ${e}`); }
  model.mergeUndoSince(mark);
  if (link) showToast(`Связь с «${link.title}»: значения сами не обновляются, обновите командой «Данные → Обновить связи».`);
  grid.selectRange(at.r, at.c, at.r + h - 1, at.c + w - 1);
  grid.render(); updateFormulaBar(); updateStatus(); focusGrid();
}

grid.onContextMenu = (x, y, header) => {
  if (editing) commitEdit(0, 0);
  cellMenu(x, y, header);
};

// Меню WebView («Копировать изображение», «Сохранить изображение») не нужно.
// В полях ввода своё меню «Вырезать/Копировать/Вставить/Выделить всё» (shared/input-menu.ts).
document.addEventListener('contextmenu', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('input, textarea')) e.preventDefault();
});

document.addEventListener('mousedown', (e) => {
  const menu = $('context-menu');
  if (!menu.hidden && !menu.contains(e.target as Node) && !subMenu.contains(e.target as Node)) { menu.hidden = true; subMenu.hidden = true; }
});
document.addEventListener('keydown', (e) => {
  const menu = $('context-menu');
  if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; subMenu.hidden = true; e.stopPropagation(); }
}, true);

// --- Файлы ---
// В браузере файл нельзя перезаписать на месте: «Сохранить» скачивает копию.
// Надёжное сохранение (временный файл → проверка → замена) — в оболочке Tauri (ADR-005).

const fileInput = $<HTMLInputElement>('file-input');
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const t0 = performance.now();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const t1 = performance.now();
    const kind = tableKind(file.name);
    const title = file.name.replace(/\.(xlsx|xlsm|xls|ods|csv|txt)$/i, '');
    const next = kind === 'csv' ? openCsv(bytes, title, localeId()) : kind === 'other' ? openOtherFormat(bytes, title, localeId()) : await openXlsxLarge(bytes, file.name, localeId());
    const t2 = performance.now();
    setModel(next, { ...desk.newDoc(title) });
    const t3 = performance.now();
    noteOpen({ bytes: bytes.length, readMs: Math.round(t1 - t0), parseMs: Math.round(t2 - t1), setModelMs: Math.round(t3 - t2), trackMs: 0, afterOpenMs: 0, linksMs: 0, totalMs: Math.round(t3 - t0) });
    boltSlowOpen(t3 - t0);
    scheduleRecalcOnOpen(next, () => model, () => { grid.render(); updateFormulaBar(); updateStatus(); }, showToast);
    let lost: string[] = [];
    try { lost = next.lostFeatures?.() ?? []; } catch { /* старый движок */ }
    if (lost.length) showToast(`В книге есть то, что ENS-Table пока не сохраняет: ${lost.join(', ')}. Исходный файл не изменится.`);
  } catch (err) {
    if (!(err instanceof OpenCancelled)) alert(openErrorText(err, file.name));
  }
  fileInput.value = '';
});

/** Новая модель в окне (открыт или восстановлен файл). */
/** Лист, активный при сохранении файла; скрытый не показываем — тогда первый видимый. */
function initialSheet(): number {
  const sheets = model.getWorksheetsProperties();
  const shown = (i: number) => sheets[i]?.state === 'visible' && !isExternalSheet(sheets[i].name);
  let saved = 0;
  try { saved = model.getSelectedSheet(); } catch { /* старый движок */ }
  return shown(saved) ? saved : Math.max(0, sheets.findIndex((_, i) => shown(i)));
}

function setModel(next: Model, nextDoc: desk.Doc): void {
  if (next !== model) model.free();
  model = next;
  doc = nextDoc;
  resetFilters();
  grid.clearMarks();
  model.setRecognizeDates(settings.recognizeDates);
  syncDocTitle();
  setSheet(initialSheet());
  updateMacroBar(next, macroBarHost, nextDoc.path);
  void warnMissingFonts(next);
  if (nextDoc.path) {
    desk.rememberRecent(nextDoc.path, nextDoc.title.replace(/ \(восстановлено\)$/, ''));
  }
}

/** Предупредить о шрифтах книги, которых нет ни в системе, ни в программе (и нет аналога с теми же размерами букв):
 *  «…показан шрифтом Y. Возможно нарушение отображения». Книга не меняется: имена шрифтов в файле остаются. */
async function warnMissingFonts(m: Model): Promise<void> {
  let names: string[] = [];
  try { names = m.usedFontNames?.() ?? []; } catch { return; /* старый движок */ }
  const list = await missingFonts(names);
  if (m !== model || !list.length) return;
  const t = $('toast');
  const text = missingFontsText(list, 'книге');
  showToast(t.hidden ? text : `${t.textContent} ${text}`, 12000);
}

function syncDocTitle(): void {
  const mark = doc.dirty ? ' *' : '';
  document.title = `${doc.title}${mark} — ENS-Table`;
  $('doc-name').textContent = `${doc.title}${mark}`;
  if (isTauri) {
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().setTitle(`${doc.title}${mark} — ENS-Table`)).catch(() => {});
  }
}

// --- Буфер обмена ---
// Как в Excel: внутри программы копируются формулы (ссылки сдвигаются),
// стили и ссылки; «Вырезать» переносит ячейки при вставке, а формулы,
// которые на них ссылались, начинают ссылаться на новое место. Другим
// программам уходит текст (значения через табуляцию).

interface Clip {
  data: unknown; sheet: number; range: [number, number, number, number]; text: string; cut: boolean;
  /** Вырезаны или скопированы целые строки или столбцы: их можно вставить между другими. */
  lines?: { kind: 'row' | 'column'; start: number; count: number };
}
let clip: Clip | null = null;

/** Скопировать выделение: во внутренний буфер и текстом — в системный. */
function takeClip(cut: boolean): string {
  const s = grid.sel;
  model.setSelectedCell(s.r1, s.c1);
  model.setSelectedRange(s.r1, s.c1, s.r2, s.c2);
  const c = model.copyToClipboard();
  const text = toTsv();
  const fullRows = s.c1 === 1 && s.c2 === LAST_COLUMN, fullCols = s.r1 === 1 && s.r2 === LAST_ROW;
  const lines = fullRows === fullCols ? undefined
    : fullRows ? { kind: 'row' as const, start: s.r1, count: s.r2 - s.r1 + 1 }
    : { kind: 'column' as const, start: s.c1, count: s.c2 - s.c1 + 1 };
  clip = { data: c.data, sheet: grid.sheet, range: c.range, text, cut, lines };
  shareClip(clip);
  grid.clipRange = { r1: s.r1, c1: s.c1, r2: Math.min(s.r2, c.range[2]), c2: Math.min(s.c2, c.range[3]), sheet: grid.sheet };
  grid.render();
  return text;
}

/** «Вставить вырезанные строки (столбцы)»: перед линией `before`; остальные сдвигаются,
 *  формулы следуют за ячейками, высота, ширина и скрытие переезжают вместе с ними. */
function insertCutLines(before: number): void {
  const L = clip?.lines;
  if (!clip || !L || clip.sheet !== grid.sheet) return;
  const end = L.start + L.count - 1;
  if (before >= L.start && before <= end + 1) { showToast('Вырезанное уже стоит здесь.'); return; }
  const delta = before > end ? before - L.start - L.count : before - L.start;
  let ok = true;
  structure(() => {
    try {
      if (L.kind === 'row') model.moveRowsExact(grid.sheet, L.start, L.count, delta);
      else model.moveColumnsExact(grid.sheet, L.start, L.count, delta);
    } catch (e) { ok = false; throw e; }
  });
  dropClip();
  if (ok) grid.selectLines(L.kind, L.start + delta, L.start + delta + L.count - 1);
}

/** Скопированные целые строки (столбцы) вставляются перед `before`, существующие раздвигаются. Буфер остаётся (можно вставить ещё раз).
 *  Отмена одним шагом (вставка пустых и содержимое склеены). Ссылки внутри скопированного считаются от места, откуда копировали. */
function insertCopiedLines(before: number): void {
  const L = clip?.lines;
  if (!clip || !L || clip.cut) return;
  const c = clip;
  let ok = true;
  const mark = model.undoMark();
  structure(() => {
    try {
      if (L.kind === 'row') {
        model.insertRows(grid.sheet, before, L.count);
        model.setSelectedCell(before, 1);
      } else {
        model.insertColumns(grid.sheet, before, L.count);
        model.setSelectedCell(1, before);
      }
      model.pasteFromClipboard(c.sheet, c.range, c.data, false);
    } catch (e) { ok = false; throw e; } finally { model.mergeUndoSince(mark); }
  });
  if (ok) grid.selectLines(L.kind, before, before + L.count - 1);
  grid.render();
}

/** Другое окно (другая книга) той же программы видит скопированное через общее хранилище. */
const SHARED_CLIP = 'ens-clip';
function shareClip(c: Clip): void {
  try {
    const link: ClipLink = { book: bookId, title: doc.title, path: doc.path, sheet: model.getWorksheetsProperties()[c.sheet].name };
    let values: string[][] | undefined;
    // Значения как тексты: другая книга вставит «Значения» и другие варианты специальной вставки без формул (ссылки в ней были бы чужие).
    try { if ((c.range[2] - c.range[0] + 1) * (c.range[3] - c.range[1] + 1) <= 100000) values = model.valueTexts(c.sheet, c.range); } catch { /* старый движок */ }
    let widths: number[] | undefined;
    try { if (c.range[3] - c.range[1] < 500) { widths = []; for (let col = c.range[1]; col <= c.range[3]; col++) widths.push(model.getColumnWidth(c.sheet, col)); } } catch { widths = undefined; }
    const json = JSON.stringify({ text: c.text, data: c.data, range: c.range, link, values, widths }, (_k, v) => (v instanceof Map ? { __map: [...v] } : v));
    if (json.length < 4_000_000) localStorage.setItem(SHARED_CLIP, json); else localStorage.removeItem(SHARED_CLIP);
  } catch { /* общий буфер недоступен: останется текст */ }
}
/** Откуда скопировано (для «Вставить связь» в другой книге). */
interface ClipLink { book: string; title: string; path: string; sheet: string }
type SharedClip = { text: string; data: unknown; range: [number, number, number, number]; link?: ClipLink; values?: string[][]; widths?: number[] };
function sharedClip(): SharedClip | null {
  try {
    const raw = localStorage.getItem(SHARED_CLIP);
    if (!raw) return null;
    return JSON.parse(raw, (_k, v) => (v && typeof v === 'object' && Array.isArray(v.__map) ? new Map(v.__map) : v)) as SharedClip;
  } catch { return null; }
}
function foreignClip(text: string): SharedClip | null {
  const c = sharedClip();
  return c && sameText(text, c.text) ? c : null;
}

function dropClip(): void {
  clip = null;
  grid.clipRange = null;
  grid.render();
}

const sameText = (a: string, b: string) => a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();

/** Вставка: своё — через движок (формулы, форматы), чужое — как текст. */
function paste(text: string): void {
  if (grid.extraRanges.length) {
    // Несколько диапазонов (Ctrl): скопированное — в каждый; вырезанное — только в одно место.
    if (clip?.cut) { showToast('Вырезанное вставляется в одно место: выделите один диапазон.'); return; }
    const extra = grid.extraRanges, keep = grid.sel;
    forEachRange(() => pasteHere(text));
    grid.sel = keep;
    grid.extraRanges = extra;
    grid.render();
    return;
  }
  pasteHere(text);
}

// --- Формат по образцу (кисть): один щелчок по кнопке — один раз, двойной — до Esc ---
let painter: { styles: ReturnType<typeof model.getCellStyle>['style'][][]; sticky: boolean } | null = null;
let painterStartedAt = 0;
function setPainter(next: typeof painter): void {
  painter = next;
  document.body.classList.toggle('painter-on', next !== null);
  refreshRibbon();
}
function startPainter(): void {
  const now = performance.now();
  // Второй щелчок сразу за первым (двойной щелчок по кнопке): закрепить режим, а не отменять.
  if (painter && now - painterStartedAt < 450) { painter.sticky = true; showToast('Формат по образцу закреплён: Esc — выйти.'); return; }
  if (painter) { setPainter(null); return; }
  const s = grid.sel;
  const styles = [];
  for (let r = s.r1; r <= s.r2; r++) {
    const row = [];
    for (let c = s.c1; c <= s.c2; c++) row.push(model.getCellStyle(grid.sheet, r, c).style);
    styles.push(row);
  }
  painterStartedAt = now;
  setPainter({ styles, sticky: false });
  showToast('Формат по образцу: выделите ячейки, к которым применить. Esc — отмена.');
}
function applyPainter(): void {
  if (!painter) return;
  const s = grid.sel, src = painter.styles;
  const h = s.r2 - s.r1 + 1, w = s.c2 - s.c1 + 1;
  const sh = src.length, sw = src[0].length;
  // Образец повторяется на всё выделение, если оно больше (ячейка образца берётся по кругу).
  const rows = Math.max(h, 1) , cols = Math.max(w, 1);
  const styles = [];
  for (let i = 0; i < Math.max(rows, sh); i++) {
    const row = [];
    for (let j = 0; j < Math.max(cols, sw); j++) row.push(src[i % sh][j % sw]);
    styles.push(row);
  }
  const mark = model.undoMark();
  try {
    model.setSelectedCell(s.r1, s.c1);
    model.setSelectedRange(s.r1, s.c1, s.r1 + Math.max(rows, sh) - 1, s.c1 + Math.max(cols, sw) - 1);
    model.onPasteStyles(styles);
  } catch (e) { showToast(`Не удалось применить формат: ${e}`); }
  model.mergeUndoSince(mark);
  if (!painter.sticky) setPainter(null);
  grid.selectRange(s.r1, s.c1, s.r1 + Math.max(rows, sh) - 1, s.c1 + Math.max(cols, sw) - 1);
  grid.render(); updateFormulaBar(); updateStatus();
}
window.addEventListener('mouseup', (e) => {
  if (painter && (e.target as HTMLElement).tagName === 'CANVAS') setTimeout(applyPainter, 0);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && painter) { setPainter(null); e.stopPropagation(); } }, true);

function pasteHere(text: string): void {
  if (clip && sameText(text, clip.text) && !newerElsewhere(text)) {
    const c = clip;
    const [r1, c1, r2, c2] = c.range;
    const h = r2 - r1 + 1, w = c2 - c1 + 1;
    const area = selectionArea();
    // Скопирован столбец, а выделена строка из нескольких ячеек (или наоборот): вставляется повёрнутым, значениями.
    const turn = !c.cut && ((w === 1 && h > 1 && area.height === 1 && area.width > 1) || (h === 1 && w > 1 && area.width === 1 && area.height > 1));
    if (turn) {
      try {
        model.setSelectedCell(area.row, area.column);
        model.pasteValues(c.sheet, c.range, true);
        grid.selectRange(area.row, area.column, area.row + w - 1, area.column + h - 1);
        showToast(w === 1 ? 'Столбец вставлен в строку (повёрнут, значения). Обычная вставка: выделите одну ячейку.' : 'Строка вставлена в столбец (повёрнута, значения). Обычная вставка: выделите одну ячейку.');
      } catch (e) { showToast(`Не удалось вставить: ${e}`); }
      grid.render(); updateFormulaBar(); updateStatus();
      return;
    }
    // Скопированное повторяется на всё выделение, если оно кратно (как в Excel).
    const tilesY = !c.cut && area.height > h && area.height % h === 0 ? area.height / h : 1;
    const tilesX = !c.cut && area.width > w && area.width % w === 0 ? area.width / w : 1;
    try {
      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          model.setSelectedCell(area.row + ty * h, area.column + tx * w);
          model.pasteFromClipboard(c.sheet, c.range, c.data, c.cut);
        }
      }
    } catch (e) {
      showToast(`Не удалось вставить: ${e}`);
    }
    grid.selectRange(area.row, area.column, area.row + Math.max(h * tilesY, 1) - 1, area.column + Math.max(w * tilesX, 1) - 1);
    if (c.cut) dropClip(); // вырезанное вставляется один раз
  } else {
    if (clip) dropClip();
    const other = foreignClip(text);
    if (other) {
      // Скопировано в другой книге: значения, формулы и оформление переносятся, как в Excel.
      const [r1, c1, r2, c2] = other.range;
      const area = selectionArea();
      try {
        model.setSelectedCell(area.row, area.column);
        if (foreignHasFormulas(other) && other.values) {
          // Формулы из другой книги ссылались бы на чужие ячейки этой книги: вставляем значения с оформлением.
          model.pasteValueTexts(other.values, false);
          model.setSelectedRange(area.row, area.column, area.row, area.column);
          model.onPasteStyles(foreignStyles(other));
          showToast('Скопировано из другой книги: формулы вставлены значениями. Формулы: «Специальная вставка → Формулы».');
        } else model.pasteFromOtherBook(other.range, other.data);
        grid.selectRange(area.row, area.column, area.row + r2 - r1, area.column + c2 - c1);
      } catch (e) { showToast(`Не удалось вставить: ${e}`); }
    } else pasteText(text);
  }
  grid.render();
  updateFormulaBar();
  updateStatus();
}

editor.addEventListener('copy', (e) => {
  if (editing) return;
  e.preventDefault();
  e.clipboardData?.setData('text/plain', visibleCopyText() ?? takeClip(false));
});

/** Копирование с отобранным фильтром (или «только видимые» в настройке): только видимые
 *  строки и столбцы, значениями, как в Excel. Вопрос задать нельзя (буфер ждать не будет),
 *  поэтому при «спрашивать» — как в Excel. null — копировать как обычно. */
function visibleCopyText(): string | null {
  const s = grid.sel;
  if (grid.extraRanges.length) return null;
  const info = hiddenIn({ r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2 });
  if (!info.rows && !info.cols) return null;
  const visible = settings.hiddenPolicy === 'visible' || (settings.hiddenPolicy !== 'all' && info.filtered);
  if (!visible) return null;
  const parts = visibleParts({ r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2 });
  const rowsSet = [...new Set(parts.flatMap((p) => Array.from({ length: p.r2 - p.r1 + 1 }, (_, i) => p.r1 + i)))].sort((a, b) => a - b);
  const colsSet = [...new Set(parts.flatMap((p) => Array.from({ length: p.c2 - p.c1 + 1 }, (_, i) => p.c1 + i)))].sort((a, b) => a - b);
  const text = rowsSet.map((r) => colsSet.map((c) => model.getFormattedCellValue(grid.sheet, r, c)).join('\t')).join('\n');
  dropClip();
  showToast(`Скопированы только видимые строки (${rowsSet.length}) — значениями, как в Excel. Изменить: «Вид → Скрытое».`);
  return text;
}
editor.addEventListener('cut', (e) => {
  if (editing) return;
  e.preventDefault();
  e.clipboardData?.setData('text/plain', takeClip(true));
});
editor.addEventListener('paste', (e) => {
  if (editing) return; // в режиме ввода — обычная вставка текста
  e.preventDefault();
  paste(e.clipboardData?.getData('text/plain') ?? '');
});

/** Вставка, как в Excel: если выделено несколько ячеек, а скопировано меньше —
 *  скопированное повторяется на всё выделение (одно значение — во все ячейки). */
function pasteText(text: string): void {
  if (!text) return;
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  const area = selectionArea();
  let out = rows;
  if ((area.height > h || area.width > w) && area.height % h === 0 && area.width % w === 0) {
    out = [];
    for (let r = 0; r < area.height; r++) {
      const src = rows[r % h];
      out.push(Array.from({ length: area.width }, (_, c) => src[c % w] ?? ''));
    }
  }
  try {
    model.setSelectedCell(area.row, area.column);
    model.pasteCsvText(area, out.map((r) => r.join('\t')).join('\n'));
  } catch (e) {
    showToast(`Не удалось вставить: ${e}`);
  } finally {
    // что бы ни случилось, на экране — то, что в книге (раньше ячейка казалась пустой до Enter)
    grid.render();
    updateFormulaBar();
    updateStatus();
  }
}

// --- Команды ---

/** Ступени размера, как у списка «Размер шрифта» (и у кнопок «Увеличить/Уменьшить размер шрифта» в Office). */
const FONT_STEPS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
function stepFontSize(dir: 1 | -1): void {
  const cur = model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font.sz;
  const next = dir > 0 ? FONT_STEPS.find((n) => n > cur) ?? cur : [...FONT_STEPS].reverse().find((n) => n < cur) ?? cur;
  if (next !== cur) style('font.size', () => String(next));
}

function style(path: string, value: (current: boolean) => string, flag?: (s: ReturnType<Model['getCellStyle']>['style']) => boolean): void {
  if (editing && richStyle(path, value(false))) return;
  const s = grid.sel;
  const current = flag ? flag(model.getCellStyle(grid.sheet, s.row, s.column).style) : false;
  const v = value(current);
  void onTargets('Оформление', () => model.updateRangeStyle(selectionArea(), path, v)).then(() => {
    grid.render();
    refreshRibbon();
    syncNumberFormat();
  });
}


// --- Группировка строк и столбцов (структура), как в Excel ---
// Уровни хранит движок (outlineLevel в xlsx); «свернуть» — скрыть строки группы
// и поставить метку «свёрнуто» у итоговой строки (под группой).

let outlineKey = '';
function syncOutline(force = false): void {
  let rows: ArrayLike<number> = [], cols: ArrayLike<number> = [];
  try { rows = model.getRowOutline(grid.sheet); cols = model.getColumnOutline(grid.sheet); } catch { /* старый движок */ }
  const [below, right] = outlineSummary();
  // Ключ — длина и свёртка чисел, а не склеенная строка: на листе из 1С групп сотни тысяч, склейка миллионов чисел на каждое действие занимала сотни миллисекунд.
  const fold = (a: ArrayLike<number>): string => { let h = 2166136261; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619); return `${a.length}:${h >>> 0}`; };
  const key = `${grid.sheet}|${below}${right}|${fold(rows)}|${fold(cols)}`;
  if (!force && key === outlineKey) return;
  outlineKey = key;
  grid.setOutline(rows, cols, below === 1, right === 1);
}

/** Где «+/−» групп листа: [под строками, справа от столбцов], 1 — да (по умолчанию — сверху и слева). */
function outlineSummary(): [number, number] {
  try { const a = model.getOutlineSummary(grid.sheet); return [a[0], a[1]]; } catch { return [0, 0]; }
}

/** Итоговая строка/столбец группы a..b — та, где стоит «+/−» и метка «свёрнуто». */
function summaryIndex(kind: 'row' | 'column', a: number, b: number): number {
  const after = outlineSummary()[kind === 'row' ? 0 : 1] === 1;
  return after || a <= 1 ? b + 1 : a - 1;
}

function summaryMenu(x: number, y: number): void {
  const [below, right] = outlineSummary();
  const set = (b: number, r: number) => {
    const mark = model.undoMark();
    const moved = [...grid.rowGroups, ...grid.colGroups].filter((g) => g.collapsed);
    model.setOutlineSummary(grid.sheet, b === 1, r === 1);
    // Метка «свёрнуто» переезжает к новой итоговой строке (столбцу).
    for (const g of moved) {
      const now = summaryIndex(g.kind, g.a, g.b);
      if (now === g.s) continue;
      setLinesCollapsed(g.kind, g.s, false);
      setLinesCollapsed(g.kind, now, true);
    }
    model.mergeUndoSince(mark);
    syncOutline(true);
    focusGrid();
  };
  showMenu([
    { label: 'Итоги строк под данными', checked: below === 1, run: () => set(below === 1 ? 0 : 1, right) },
    { label: 'Итоги столбцов справа от данных', checked: right === 1, run: () => set(below, right === 1 ? 0 : 1) },
  ], x, y);
}

function outlineMap(kind: 'row' | 'column'): Map<number, { level: number; collapsed: boolean }> {
  const a = kind === 'row' ? model.getRowOutline(grid.sheet) : model.getColumnOutline(grid.sheet);
  const m = new Map<number, { level: number; collapsed: boolean }>();
  for (let i = 0; i + 2 < a.length; i += 3) m.set(a[i], { level: a[i + 1], collapsed: a[i + 2] === 1 });
  return m;
}

const hideLines = (kind: 'row' | 'column', a: number, b: number, hidden: boolean) =>
  kind === 'row' ? model.setRowsHidden(grid.sheet, a, b, hidden) : model.setColumnsHidden(grid.sheet, a, b, hidden);
const setLinesCollapsed = (kind: 'row' | 'column', i: number, c: boolean) =>
  kind === 'row' ? model.setRowCollapsed(grid.sheet, i, c) : model.setColumnCollapsed(grid.sheet, i, c);

/** Что группировать: выделены столбцы целиком — столбцы, иначе строки. */
function outlineTarget(): { kind: 'row' | 'column'; a: number; b: number } {
  const s = grid.sel;
  if (s.r1 === 1 && s.r2 === LAST_ROW && !(s.c1 === 1 && s.c2 === LAST_COLUMN)) return { kind: 'column', a: s.c1, b: s.c2 };
  return { kind: 'row', a: s.r1, b: Math.min(s.r2, LAST_ROW - 1) };
}

/** Сгруппировать (delta = 1) или разгруппировать (−1) строки/столбцы a..b. */
function changeOutline(delta: 1 | -1): void {
  const { kind, a, b } = outlineTarget();
  if (b - a > 100_000) { showToast('Слишком большой диапазон для группировки.'); return; }
  const levels = outlineMap(kind);
  const mark = model.undoMark();
  try {
    if (delta < 0 && levels.get(summaryIndex(kind, a, b))?.collapsed) {
      // Разгруппировать свёрнутую группу — строки снова видны.
      hideLines(kind, a, b, false);
      setLinesCollapsed(kind, summaryIndex(kind, a, b), false);
    }
    for (let i = a; i <= b;) {
      const lv = levels.get(i)?.level ?? 0;
      let j = i;
      while (j + 1 <= b && (levels.get(j + 1)?.level ?? 0) === lv) j++;
      const nl = Math.max(0, Math.min(7, lv + delta));
      if (nl !== lv) {
        if (kind === 'row') model.setRowsOutline(grid.sheet, i, j, nl);
        else model.setColumnsOutline(grid.sheet, i, j, nl);
      }
      i = j + 1;
    }
    if (delta > 0 && [...levels.values()].every((x) => x.level < 7) === false) showToast('Больше 7 уровней групп нельзя (как в Excel).');
  } catch (e) {
    showToast(`Не получилось: ${e}`);
  }
  model.mergeUndoSince(mark);
  grid.invalidateLayout();
  syncOutline(true);
  focusGrid();
}

/** Сливает отрезки a..b в непересекающиеся, по возрастанию. */
function mergeRanges(list: Array<[number, number]>): Array<[number, number]> {
  list.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of list) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) { if (b > last[1]) last[1] = b; } else out.push([a, b]);
  }
  return out;
}

/** Скрыть/показать пакетом: один вызов движка, один пересчёт, одна отмена. */
function applyHiddenRuns(kind: 'row' | 'column', runs: Array<[number, number, boolean]>): void {
  if (!runs.length) return;
  if (kind === 'row') {
    const flat = new Int32Array(runs.length * 3);
    runs.forEach(([a, b, h], i) => { flat[i * 3] = a; flat[i * 3 + 1] = b; flat[i * 3 + 2] = h ? 1 : 0; });
    model.setRowsHiddenRuns(grid.sheet, flat);
  } else {
    for (const [a, b, h] of runs) model.setColumnsHidden(grid.sheet, a, b, h);
  }
}

/** Пакетная метка «свёрнуто». */
function applyCollapsed(kind: 'row' | 'column', items: Array<[number, boolean]>): void {
  if (!items.length) return;
  const flat = new Int32Array(items.length * 2);
  items.forEach(([i, c], k) => { flat[k * 2] = i; flat[k * 2 + 1] = c ? 1 : 0; });
  if (kind === 'row') model.setRowsCollapsedList(grid.sheet, flat);
  else model.setColumnsCollapsedList(grid.sheet, flat);
}

/** «+/−»: свернуть или развернуть группу (вложенные свёрнутые остаются свёрнутыми). */
function toggleGroup(g: OutlineGroup, collapse: boolean): void {
  const mark = model.undoMark();
  try {
    if (collapse) {
      applyHiddenRuns(g.kind, [[g.a, g.b, true]]);
      applyCollapsed(g.kind, [[g.s, true]]);
    } else {
      const groups = g.kind === 'row' ? grid.rowGroups : grid.colGroups;
      const runs: Array<[number, number, boolean]> = [[g.a, g.b, false]];
      const inner: Array<[number, number]> = [];
      for (const n of groups) {
        if (n.level > g.level && n.a >= g.a && n.b <= g.b && n.collapsed) inner.push([n.a, n.b]);
      }
      for (const [a, b] of mergeRanges(inner)) runs.push([a, b, true]);
      applyHiddenRuns(g.kind, runs);
      applyCollapsed(g.kind, [[g.s, false]]);
    }
  } catch (e) {
    showToast(`Не получилось: ${e}`);
  }
  model.mergeUndoSince(mark);
  grid.invalidateLayout();
  syncOutline(true);
}

/** Кнопки уровней «1 2 3»: видны уровни меньше n, группы уровня n и глубже — свёрнуты. */
function showOutlineLevel(kind: 'row' | 'column', n: number): void {
  const groups = kind === 'row' ? grid.rowGroups : grid.colGroups;
  const mark = model.undoMark();
  try {
    const all: Array<[number, number]> = [];
    const deep: Array<[number, number]> = [];
    const flags: Array<[number, boolean]> = [];
    for (const g of groups) {
      all.push([g.a, g.b]);
      if (g.level >= n) deep.push([g.a, g.b]);
      flags.push([g.s, g.level >= n]);
    }
    const runs: Array<[number, number, boolean]> = [];
    for (const [a, b] of mergeRanges(all)) runs.push([a, b, false]);
    for (const [a, b] of mergeRanges(deep)) runs.push([a, b, true]);
    applyHiddenRuns(kind, runs);
    applyCollapsed(kind, flags);
  } catch (e) {
    showToast(`Не получилось: ${e}`);
  }
  model.mergeUndoSince(mark);
  grid.invalidateLayout();
  syncOutline(true);
}

grid.onOutlineToggle = (g, collapse) => toggleGroup(g, collapse);
grid.onOutlineLevel = (kind, n) => showOutlineLevel(kind, n);

// --- Скрытые строки и столбцы: что делать, когда действие их задевает ---
// По умолчанию — как в Excel (скрытые фильтром не трогаем, свёрнутые и
// скрытые вручную — вместе со всеми), но с вопросом; выбор можно запомнить.

type HiddenChoice = 'all' | 'visible';

function hiddenIn(r: Rect): { rows: number; cols: number; filtered: boolean } {
  const d = model.getSheetDimension(grid.sheet);
  const r2 = Math.min(r.r2, Math.max(d[2], r.r1)), c2 = Math.min(r.c2, Math.max(d[3], r.c1));
  let rows = 0, cols = 0, filtered = false;
  for (let i = r.r1; i <= Math.min(r2, r.r1 + 200_000); i++) {
    if (model.getRowHeight(grid.sheet, i) === 0) {
      rows++;
      const f = filterAt(grid.sheet, i, r.c1);
      if (f && f.criteria.size) filtered = true;
    }
  }
  for (let j = r.c1; j <= Math.min(c2, r.c1 + 16_384); j++) if (model.getColumnWidth(grid.sheet, j) === 0) cols++;
  return { rows, cols, filtered };
}

/** Видимые части прямоугольника: полосы видимых строк × полосы видимых столбцов. */
function visibleParts(r: Rect): Rect[] {
  const d = model.getSheetDimension(grid.sheet);
  const r2 = Math.min(r.r2, Math.max(d[2], r.r1)), c2 = Math.min(r.c2, Math.max(d[3], r.c1));
  const runs = (a: number, b: number, hidden: (i: number) => boolean) => {
    const out: [number, number][] = [];
    let start = 0;
    for (let i = a; i <= b + 1; i++) {
      const vis = i <= b && !hidden(i);
      if (vis && !start) start = i;
      if (!vis && start) { out.push([start, i - 1]); start = 0; }
    }
    return out;
  };
  const rr = runs(r.r1, r2, (i) => model.getRowHeight(grid.sheet, i) === 0);
  const cc = runs(r.c1, c2, (j) => model.getColumnWidth(grid.sheet, j) === 0);
  return rr.flatMap(([a, b]) => cc.map(([x, y]) => ({ r1: a, c1: x, r2: b, c2: y })));
}

function askHidden(what: string, info: { rows: number; cols: number; filtered: boolean }): Promise<HiddenChoice | null> {
  const excel: HiddenChoice = info.filtered ? 'visible' : 'all';
  if (settings.hiddenPolicy === 'all' || settings.hiddenPolicy === 'visible') return Promise.resolve(settings.hiddenPolicy);
  if (settings.hiddenPolicy === 'excel') return Promise.resolve(excel);
  const parts = [info.rows ? `строк: ${info.rows}` : '', info.cols ? `столбцов: ${info.cols}` : ''].filter(Boolean).join(', ');
  const o = $('recovery');
  o.innerHTML = `<div class="modal small hidden-ask">
    <h2>${escapeHtml(what)}: есть скрытое</h2>
    <p>В выделении скрыто ${parts}${info.filtered ? ' (часть — фильтром)' : ''}.
       Что делать с ними? Как в Excel — «${excel === 'all' ? 'вместе со скрытыми' : 'только видимые'}».</p>
    <label class="sort-choice"><input type="checkbox" data-remember> Запомнить выбор (изменить можно: «Вид → Скрытое»)</label>
    <div class="rec-actions">
      <button data-act="all" class="${excel === 'all' ? 'primary' : ''}">Вместе со скрытыми</button>
      <button data-act="visible" class="${excel === 'visible' ? 'primary' : ''}">Только видимые</button>
      <button data-act="cancel">Отмена</button>
    </div></div>`;
  o.hidden = false;
  const m = o.querySelector<HTMLElement>('.modal')!;
  return new Promise((resolve) => {
    const done = (v: HiddenChoice | null) => {
      if (v && m.querySelector<HTMLInputElement>('[data-remember]')!.checked) { settings.hiddenPolicy = v; saveSettings(); refreshRibbon(); }
      o.hidden = true;
      resolve(v);
      focusGrid();
    };
    m.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'all' || act === 'visible') done(act);
      else if (act === 'cancel') done(null);
    });
    m.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
      if (e.key === 'Enter') { e.preventDefault(); done(excel); }
    });
    m.querySelector<HTMLButtonElement>(`[data-act="${excel}"]`)!.focus();
  });
}

/** Действие на выделение с учётом скрытого (и выделения с Ctrl): fn — для одного диапазона. */
async function onTargets(what: string, fn: () => void): Promise<void> {
  const keepSel = grid.sel, keepExtra = grid.extraRanges;
  const ranges: Rect[] = [...keepExtra, { r1: keepSel.r1, c1: keepSel.c1, r2: keepSel.r2, c2: keepSel.c2 }];
  const info = ranges.map(hiddenIn).reduce((x, y) => ({ rows: x.rows + y.rows, cols: x.cols + y.cols, filtered: x.filtered || y.filtered }));
  let choice: HiddenChoice = 'all';
  if (info.rows || info.cols) {
    const c = await askHidden(what, info);
    if (!c) return;
    choice = c;
  }
  if (choice === 'all') { forEachRange(fn); return; }
  const parts = ranges.flatMap(visibleParts);
  if (!parts.length) return;
  const last = parts[parts.length - 1];
  grid.extraRanges = parts.slice(0, -1);
  grid.sel = { row: last.r1, column: last.c1, ...last };
  try {
    forEachRange(fn);
  } finally {
    grid.sel = keepSel;
    grid.extraRanges = keepExtra;
  }
  grid.render();
}

/** Удалить строки (столбцы) выделения — со скрытыми или только видимые. */
async function deleteLines(kind: 'row' | 'column'): Promise<void> {
  const s = grid.sel;
  const rect: Rect = kind === 'row' ? { r1: s.r1, c1: 1, r2: s.r2, c2: 1 } : { r1: 1, c1: s.c1, r2: 1, c2: s.c2 };
  const info = kind === 'row' ? { ...hiddenIn({ ...rect, c2: 1 }), cols: 0 } : { ...hiddenIn({ ...rect, r2: 1 }), rows: 0 };
  let choice: HiddenChoice = 'all';
  if (info.rows || info.cols) {
    const c = await askHidden(kind === 'row' ? 'Удаление строк' : 'Удаление столбцов', info);
    if (!c) return;
    choice = c;
  }
  const mark = model.undoMark();
  structure(() => {
    if (choice === 'all') {
      if (kind === 'row') model.deleteRows(grid.sheet, s.r1, s.r2 - s.r1 + 1);
      else model.deleteColumns(grid.sheet, s.c1, s.c2 - s.c1 + 1);
      return;
    }
    // Только видимые: полосы с конца, чтобы номера впереди не сдвигались.
    const parts = visibleParts(kind === 'row' ? { r1: s.r1, c1: 1, r2: s.r2, c2: 1 } : { r1: 1, c1: s.c1, r2: 1, c2: s.c2 });
    for (const p of parts.reverse()) {
      if (kind === 'row') model.deleteRows(grid.sheet, p.r1, p.r2 - p.r1 + 1);
      else model.deleteColumns(grid.sheet, p.c1, p.c2 - p.c1 + 1);
    }
  });
  model.mergeUndoSince(mark);
  syncOutline(true);
}

// --- Направление текста (поворот), как в Excel ---
const ROTATIONS: [number, string][] = [
  [0, 'Обычный текст'], [45, 'Против часовой стрелки (45°)'], [135, 'По часовой стрелке (−45°)'],
  [255, 'Вертикальный текст (буквы столбиком)'], [90, 'Повернуть текст вверх (90°)'], [180, 'Повернуть текст вниз (−90°)'],
];

function rotationMenu(x: number, y: number): void {
  const cur = model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.text_rotation ?? 0;
  showMenu([
    ...ROTATIONS.map(([v, label]) => ({
      label, checked: v === cur,
      run: () => { style('alignment.text_rotation', () => String(v)); const { r1, r2 } = grid.sel; setTimeout(() => fitRows(r1, r2), 0); },
    })),
    {
      label: 'Свой угол…', separator: true,
      run: () => {
        const a = prompt('Угол поворота текста, градусы (от −90 до 90; плюс — против часовой стрелки):', '30');
        const n = Math.round(Number(a?.replace(',', '.')));
        if (a === null || !Number.isFinite(n) || n < -90 || n > 90) return;
        style('alignment.text_rotation', () => String(n >= 0 ? n : 90 - n));
        const { r1, r2 } = grid.sel;
        setTimeout(() => fitRows(r1, r2), 0);
      },
    },
  ], x, y);
}

/** Кнопки «Разряды», «Разрядность»: новый код от текущего формата активной ячейки — на всё выделение. */
function numFormat(change: (code: string, shown: string) => string | null, what: string): void {
  const s = grid.sel;
  const code = model.getCellStyle(grid.sheet, s.row, s.column).style.num_fmt;
  const next = change(code, model.getFormattedCellValue(grid.sheet, s.row, s.column));
  if (next === null) { showToast(`${what}: для дат, времени и текста не меняется.`); return; }
  style('num_fmt', () => next);
}

/** «Формат ячеек» (Ctrl+1): образец считает движок по значению активной ячейки. */
function openFormatCells(): void {
  if (editing) commitEdit(0, 0);
  const s = grid.sel;
  void formatCellsDialog({
    model: () => model,
    sheet: () => grid.sheet,
    active: () => ({ row: s.row, column: s.column }),
    apply: (code) => { if (code !== model.getCellStyle(grid.sheet, s.row, s.column).style.num_fmt) style('num_fmt', () => code); },
    protection: {
      get: () => model.getCellStyle(grid.sheet, s.row, s.column).style.protection ?? { locked: true, hidden: false },
      set: (p) => {
        const mark = model.undoMark();
        try {
          model.updateRangeStyle(selectionArea(), 'protection.locked', String(p.locked));
          model.updateRangeStyle(selectionArea(), 'protection.hidden', String(p.hidden));
        } catch (err) { showToast(String(err).replace(/^Error: /, '')); }
        model.mergeUndoSince(mark);
        grid.render();
      },
    },
  }, model.getCellStyle(grid.sheet, s.row, s.column).style.num_fmt).then(() => focusGrid());
}

function toTsv(): string {
  const s = grid.sel, rows: string[] = [];
  for (let r = s.r1; r <= s.r2; r++) {
    const row: string[] = [];
    for (let c = s.c1; c <= s.c2; c++) row.push(model.getFormattedCellValue(grid.sheet, r, c));
    rows.push(row.join('\t'));
  }
  return rows.join('\n');
}

// «Что нового»: заметки версии из docs/releases встроены в сборку; карточка — при первом запуске после обновления.
const WHATS_NEW: WhatsNewConfig = { app: 'table', title: 'ENS-Table', version: APP_VERSION, notes: import.meta.glob('../../../docs/releases/v[0-9]*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string> };
initWhatsNew(WHATS_NEW);

register(
  { id: 'file.open', label: 'Открыть', keywords: ['open', 'файл', 'xlsx'], keys: ['Ctrl+KeyO'], run: () => void desk.openDialog() },
  { id: 'file.save', label: isDesktop ? 'Сохранить' : 'Сохранить копию (xlsx)', keywords: ['save', 'скачать'], keys: ['Ctrl+KeyS'],
    run: () => void desk.save() },
  { id: 'file.saveAs', label: 'Сохранить как…', keywords: ['save as', 'сохранить под именем'], keys: ['F12', 'Ctrl+Shift+KeyS'],
    run: () => void desk.saveAs() },
  { id: 'edit.undo', label: 'Отменить', keywords: ['undo', 'назад', 'отмена'], keys: ['Ctrl+KeyZ'], run: () => undoRedo('undo') },
  { id: 'edit.redo', label: 'Повторить', keywords: ['redo', 'вернуть'], keys: ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'], run: () => undoRedo('redo') },
  { id: 'edit.clear', label: 'Очистить содержимое', keywords: ['delete', 'удалить'], keys: ['Delete'], run: () => {
    if (grid.selObj >= 0) { deleteSelectedObject(); return; }
    void onTargets('Очистка', () => { const s = grid.sel; model.rangeClearContents(grid.sheet, s.r1, s.c1, s.r2, s.c2); })
      .then(() => { grid.render(); updateFormulaBar(); });
  } },
  { id: 'format.clear', label: 'Очистить формат', keywords: ['clear formats', 'сбросить оформление'], run: () => {
    void onTargets('Очистка формата', () => { const s = grid.sel; model.rangeClearFormatting(grid.sheet, s.r1, s.c1, s.r2, s.c2); })
      .then(() => { grid.render(); refreshRibbon(); });
  } },
  { id: 'edit.autosum', label: 'Автосумма', keywords: ['sum', 'сумма', 'сумм', 'итог'], keys: ['Alt+Equal'], run: () => void autosum() },
  { id: 'edit.insertFunction', label: 'Вставить функцию', keywords: ['insert function', 'функция', 'fx', 'мастер функций'], keys: ['Shift+F3'],
    run: () => { search.value = 'ƒ '; search.focus(); showPicker(functionList(''), search); } },
  { id: 'clipboard.copy', label: 'Копировать', keywords: ['copy'], keys: ['Ctrl+KeyC'], nativeKeys: true,
    run: async () => { await copyText(takeClip(false)).catch((e) => showToast(String(e))); focusGrid(); } },
  { id: 'clipboard.cut', label: 'Вырезать', keywords: ['cut'], keys: ['Ctrl+KeyX'], nativeKeys: true,
    run: async () => { await copyText(takeClip(true)).catch((e) => showToast(String(e))); focusGrid(); } },
  { id: 'clipboard.paste', label: 'Вставить', keywords: ['paste'], keys: ['Ctrl+KeyV'], nativeKeys: true, run: async () => {
    try {
      paste(await readText());
    } catch {
      showToast('Не удалось прочитать буфер обмена с кнопки. Нажмите Ctrl+V — так вставка работает всегда.');
    }
    focusGrid();
  } },
  { id: 'help.whatsNew', label: 'Что нового', keywords: ['новое', 'изменения', 'версия', 'whats new'], run: () => { showWhatsNew(WHATS_NEW, true); } },
  { id: 'format.painter', label: 'Формат по образцу', keywords: ['painter', 'кисть', 'копировать формат'], checked: () => painter !== null, run: () => startPainter() },
  { id: 'format.bold', label: 'Полужирный', keywords: ['bold', 'жирный'], keys: ['Ctrl+KeyB'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font.b,
    run: () => style('font.b', (cur) => String(!cur), (st) => st.font.b) },
  { id: 'format.italic', label: 'Курсив', keywords: ['italic'], keys: ['Ctrl+KeyI'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font.i,
    run: () => style('font.i', (cur) => String(!cur), (st) => st.font.i) },
  { id: 'format.underline', label: 'Подчёркнутый', keywords: ['underline'], keys: ['Ctrl+KeyU'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font.u,
    run: () => style('font.u', (cur) => String(!cur), (st) => st.font.u) },
  ...([
    ['fn.finance', 'Финансовые', ['Финансовые']], ['fn.logic', 'Логические', ['Логические']], ['fn.text', 'Текстовые', ['Текстовые']],
    ['fn.date', 'Дата и время', ['Дата и время']], ['fn.lookup', 'Ссылки и массивы', ['Ссылки и массивы']], ['fn.math', 'Математические', ['Математические']],
    ['fn.other', 'Другие функции', ['Статистические', 'Инженерные', 'Информационные', 'Совместимость', 'Работа с базой данных']],
  ] as [string, string, string[]][]).map(([id, label, cats]) => ({
    id, label: `Функции: ${label}`, keywords: ['функции', 'библиотека функций', label.toLowerCase()],
    run: () => {
      const b = document.querySelector<HTMLElement>(`.btn[data-command="${id}"]`)?.getBoundingClientRect();
      const toItem = ([ru, en]: [string, string]): MenuItem => ({ label: ru, keys: en === ru ? undefined : en, run: () => insertFunctionText(ru) });
      const items: MenuItem[] = cats.length === 1
        ? (FUNCTION_CATEGORIES[cats[0]] ?? []).map(toItem)
        : cats.map((c) => ({ label: c, run: () => {}, sub: (FUNCTION_CATEGORIES[c] ?? []).map(toItem) }));
      showMenu(items, b ? b.left : lastPointer.x, b ? b.bottom + 2 : lastPointer.y + 8);
    },
  })),
  { id: 'data.validation', label: 'Проверка данных', keywords: ['числа', 'даты', 'длина текста', 'ограничить ввод', 'validation', 'dropdown', 'drop-down', 'list', 'список', 'выпадающий', 'раскрывающийся', 'проверка данных'], run: () => validationDialog() },
  { id: 'shape.front', label: 'Фигура: на передний план', keywords: ['bring to front', 'порядок', 'наложение', 'наверх'], run: () => orderShape('front') },
  { id: 'shape.forward', label: 'Фигура: на уровень вперёд', keywords: ['bring forward', 'вперёд'], run: () => orderShape('forward') },
  { id: 'shape.backward', label: 'Фигура: на уровень назад', keywords: ['send backward', 'назад'], run: () => orderShape('backward') },
  { id: 'shape.back', label: 'Фигура: на задний план', keywords: ['send to back', 'вниз', 'под всё'], run: () => orderShape('back') },
  { id: 'shape.rotateRight', label: 'Фигура: повернуть на 90° по часовой', keywords: ['rotate', 'поворот', 'повернуть'], run: () => rotateShape(90) },
  { id: 'object.flipH', label: 'Отразить слева направо', keywords: ['flip', 'mirror', 'отразить', 'зеркало', 'отражение'], run: () => flipSelected('h') },
  { id: 'object.flipV', label: 'Отразить сверху вниз', keywords: ['flip vertical', 'mirror', 'отразить', 'зеркало', 'отражение'], run: () => flipSelected('v') },
  { id: 'shape.rotateLeft', label: 'Фигура: повернуть на 90° против часовой', keywords: ['rotate left', 'поворот'], run: () => rotateShape(-90) },
  { id: 'shape.gallery', label: 'Фигуры (последний выбор)', keywords: ['shapes', 'фигуры', 'галерея фигур'], run: () => insertShape(lastShapeKind) },
  { id: 'shape.gallery:menu', label: 'Фигуры: галерея', keywords: ['shapes gallery', 'выбрать фигуру'],
    run: (at) => { const [x, y] = (at ?? '').split(',').map(Number); shapeGallery(Number.isFinite(x) ? x : lastPointer.x, Number.isFinite(y) ? y : lastPointer.y + 8); } },
  // Виды 0–5 уже есть командами ниже; остальные фигуры галереи — для поиска по командам.
  ...SHAPE_NAMES.map((name, kind) => ({ id: `shape.kind.${kind}`, label: `Фигура: ${name.toLowerCase()}`, keywords: ['shape', 'фигура'], run: () => { lastShapeKind = kind; insertShape(kind); } })).slice(6),
  { id: 'shape.rect', label: 'Фигура: прямоугольник', keywords: ['shape', 'rectangle', 'фигура', 'прямоугольник'], run: () => insertShape(0) },
  { id: 'shape.round', label: 'Фигура: скруглённый прямоугольник', keywords: ['rounded', 'скруглённый'], run: () => insertShape(1) },
  { id: 'shape.ellipse', label: 'Фигура: эллипс', keywords: ['ellipse', 'oval', 'круг', 'овал', 'эллипс'], run: () => insertShape(2) },
  { id: 'shape.line', label: 'Фигура: линия', keywords: ['line', 'линия'], run: () => insertShape(3) },
  { id: 'shape.arrow', label: 'Фигура: стрелка', keywords: ['arrow', 'стрелка'], run: () => insertShape(4) },
  { id: 'shape.textbox', label: 'Надпись', keywords: ['text box', 'textbox', 'надпись', 'текстовое поле'], run: () => insertShape(5) },
  { id: 'chart.gallery', label: 'Диаграммы (последний выбор)', keywords: ['charts', 'диаграммы', 'галерея диаграмм'], run: () => insertChart(lastChartKind) },
  { id: 'chart.gallery:menu', label: 'Диаграммы: галерея', keywords: ['charts gallery', 'выбрать диаграмму'],
    run: (at) => { const [x, y] = (at ?? '').split(',').map(Number); chartGallery(Number.isFinite(x) ? x : lastPointer.x, Number.isFinite(y) ? y : lastPointer.y + 8); } },
  // Виды 0–2 — командами ниже; остальные виды галереи — для поиска по командам.
  ...CHART_NAMES.map((name, kind) => ({ id: `chart.kind.${kind}`, label: `Диаграмма: ${name.toLowerCase()}`, keywords: ['chart', 'диаграмма', 'график'], run: () => { lastChartKind = kind; insertChart(kind); } })).slice(3),
  { id: 'chart.bar', label: 'Диаграмма: столбцы', keywords: ['chart', 'column chart', 'диаграмма', 'гистограмма', 'график'], run: () => insertChart(0) },
  { id: 'chart.line', label: 'Диаграмма: линии', keywords: ['line chart', 'график', 'диаграмма'], run: () => insertChart(1) },
  { id: 'chart.pie', label: 'Диаграмма: круговая', keywords: ['pie chart', 'круговая', 'диаграмма'], run: () => insertChart(2) },
  { id: 'view.perfReport', label: 'Записать отчёт о скорости…', keywords: ['perf', 'speed', 'скорость', 'тормозит', 'медленно', 'диагностика', 'профиль'], run: () => {
    if (perfRecording()) return;
    void recordPerfReport({
      model: () => model, grid, version: APP_VERSION, toast: showToast,
      save: (name, text) => desk.saveTextFile(name, text),
      extra: () => ({
        shell: isTauri ? 'tauri' : isDesktop ? 'redos7-helper' : 'browser',
        ribbonCompact: document.body.classList.contains('ribbon-compact'),
        zoom: grid.zoom,
        sheets: model.getWorksheetsProperties().length,
        activeSheet: grid.sheet,
        filters: model.getWorksheetsProperties().map((_, i) => filtersOf(i).map((f) => ({ rows: f.r2 - f.r1, columns: f.c2 - f.c1 + 1, filteredColumns: f.criteria.size }))),
      }),
    });
  } },
  { id: 'formulas.recalc', label: 'Пересчитать книгу', keywords: ['recalc', 'calculate', 'F9', 'пересчёт', 'пересчитать'], keys: ['F9'], run: () => {
    const t0 = performance.now();
    model.evaluate();
    grid.render(); updateFormulaBar(); updateStatus();
    showToast(`Книга пересчитана за ${((performance.now() - t0) / 1000).toFixed(1)} с.`);
  } },
  { id: 'chart.edit', label: 'Изменить диаграмму', keywords: ['edit chart'], run: () => editSelectedChart() },
  { id: 'insert.image', label: 'Вставить рисунок', keywords: ['picture', 'image', 'рисунок', 'картинка', 'изображение', 'фото'],
    run: () => imageInput.click() },
  { id: 'protect.sheet', label: 'Защитить лист / снять защиту', keywords: ['protect sheet', 'защита листа', 'защитить', 'блокировка'],
    checked: () => model.isSheetProtected(grid.sheet), run: () => void toggleSheetProtection() },
  { id: 'protect.book', label: 'Защитить структуру книги / снять защиту', keywords: ['protect workbook', 'защита книги', 'структура книги'],
    checked: () => model.isStructureLocked(), run: () => void toggleBookProtection() },
  { id: 'protect.cells', label: 'Защита ячеек…', keywords: ['locked', 'hidden', 'скрыть формулы', 'защищаемая ячейка'],
    run: () => cellProtectionDialog() },
  { id: 'link.edit', label: 'Ссылка (вставить или изменить)', keywords: ['hyperlink', 'link', 'гиперссылка', 'ссылка', 'сайт', 'ссылка на файл'], keys: ['Ctrl+KeyK'],
    run: () => linkDialog() },
  { id: 'link.open', label: 'Открыть ссылку ячейки', keywords: ['open link', 'перейти по ссылке'],
    run: () => openLink(grid.sel.row, grid.sel.column) },
  { id: 'link.delete', label: 'Удалить ссылку', keywords: ['remove hyperlink', 'убрать ссылку'],
    run: () => deleteLink(grid.sel.row, grid.sel.column) },
  { id: 'comment.edit', label: 'Примечание (создать или изменить)', keywords: ['comment', 'note', 'примечание', 'комментарий'], keys: ['Shift+F2'],
    run: () => editComment(grid.sel.row, grid.sel.column) },
  { id: 'comment.delete', label: 'Удалить примечание', keywords: ['delete comment', 'удалить комментарий'],
    run: () => deleteComment(grid.sel.row, grid.sel.column) },
  { id: 'page.breakInsert', label: 'Вставить разрыв страницы', keywords: ['page break', 'разрыв страницы', 'печать'],
    run: () => pageBreak(true) },
  { id: 'page.breakRemove', label: 'Убрать разрыв страницы', keywords: ['remove page break', 'убрать разрыв'],
    run: () => pageBreak(false) },
  { id: 'page.breakReset', label: 'Сбросить все разрывы страниц', keywords: ['reset page breaks'],
    run: () => { model.clearPageBreaks(grid.sheet); grid.render(); } },
  { id: 'insert.symbol', label: 'Вставить символ', keywords: ['symbol', 'символ', 'спецсимвол', 'знак', 'греческие буквы', 'валюта', 'стрелка'],
    run: () => openSymbols(insertSymbol) },
  { id: 'formulas.names', label: 'Диспетчер имён', keywords: ['name manager', 'имена', 'именованный диапазон', 'присвоить имя'], keys: ['Ctrl+F3'],
    run: () => openNameManager() },
  { id: 'format.strike', label: 'Зачёркнутый', keywords: ['strikethrough', 'зачеркнуть', 'зачёркивание'], keys: ['Ctrl+Digit5'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.font.strike,
    run: () => style('font.strike', (cur) => String(!cur), (st) => st.font.strike) },
  { id: 'format.superscript', label: 'Надстрочный', keywords: ['superscript', 'верхний индекс', 'степень'], checked: () => vertAlignOf() === 'superscript',
    run: () => style('font.vert_align', () => (vertAlignOf() === 'superscript' ? 'baseline' : 'superscript')) },
  { id: 'format.subscript', label: 'Подстрочный', keywords: ['subscript', 'нижний индекс'], checked: () => vertAlignOf() === 'subscript',
    run: () => style('font.vert_align', () => (vertAlignOf() === 'subscript' ? 'baseline' : 'subscript')) },
  { id: 'align.justify', label: 'По ширине', keywords: ['justify', 'выровнять по ширине'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.horizontal === 'justify',
    run: () => style('alignment.horizontal', () => 'justify') },
  { id: 'format.fill', label: 'Цвет заливки', keywords: ['fill', 'заливка', 'цвет', 'фон'], run: (c) => style('fill.fg_color', () => c ?? '') },
  { id: 'format.fontColor', label: 'Цвет шрифта', keywords: ['font color', 'цвет текста'], run: (c) => style('font.color', () => c ?? '') },
  { id: 'format.fontName', label: 'Шрифт', keywords: ['font', 'гарнитура', 'начертание'], run: (f) => { if (f) style('font.name', () => f); } },
  { id: 'format.fontSize', label: 'Размер шрифта', keywords: ['font size', 'кегль'], run: (n) => { if (n) style('font.size', () => n); } },
  { id: 'format.fontGrow', label: 'Увеличить размер шрифта', keywords: ['font grow', 'увеличить кегль', 'крупнее'], keys: ['Ctrl+Shift+Period'], run: () => stepFontSize(1) },
  { id: 'format.fontShrink', label: 'Уменьшить размер шрифта', keywords: ['font shrink', 'уменьшить кегль', 'мельче'], keys: ['Ctrl+Shift+Comma'], run: () => stepFontSize(-1) },
  { id: 'align.left', label: 'По левому краю', keywords: ['align left'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.horizontal === 'left', run: () => style('alignment.horizontal', () => 'left') },
  { id: 'align.center', label: 'По центру', keywords: ['align center', 'центр'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.horizontal === 'center', run: () => style('alignment.horizontal', () => 'center') },
  { id: 'align.right', label: 'По правому краю', keywords: ['align right'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.horizontal === 'right', run: () => style('alignment.horizontal', () => 'right') },
  { id: 'align.top', label: 'По верхнему краю', keywords: ['align top', 'вверху'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.vertical === 'top', run: () => style('alignment.vertical', () => 'top') },
  { id: 'align.middle', label: 'По середине (по вертикали)', keywords: ['middle', 'по вертикали'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.vertical === 'center', run: () => style('alignment.vertical', () => 'center') },
  { id: 'align.bottom', label: 'По нижнему краю', keywords: ['align bottom', 'внизу'], checked: () => model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.vertical === 'bottom', run: () => style('alignment.vertical', () => 'bottom') },
  { id: 'view.formulaBar', label: 'Развернуть или свернуть строку формул', keywords: ['formula bar', 'строка формул', 'высота'], keys: ['Ctrl+Shift+KeyU'],
    run: () => toggleFormulaHeight() },
  { id: 'data.group', label: 'Сгруппировать', keywords: ['group', 'группа', 'свернуть', 'структура'], keys: ['Shift+Alt+ArrowRight'],
    run: () => changeOutline(1) },
  { id: 'data.summary', label: 'Положение «+» у групп', keywords: ['итоги под данными', 'итоги над данными', 'summary below', 'структура'],
    run: () => { const b = document.querySelector<HTMLElement>('.btn[data-command="data.summary"]')?.getBoundingClientRect(); summaryMenu(b ? b.left : lastPointer.x, b ? b.bottom + 2 : lastPointer.y + 8); } },
  { id: 'view.markRow', label: 'Метка строки (поставить или снять)', keywords: ['bookmark', 'закладка', 'метка', 'отметить строку'], keys: ['Ctrl+Alt+KeyB'],
    run: () => grid.toggleMark('row', grid.sel.row) },
  { id: 'view.markColumn', label: 'Метка столбца (поставить или снять)', keywords: ['bookmark', 'закладка', 'метка', 'отметить столбец'], keys: ['Ctrl+Alt+Shift+KeyB'],
    run: () => grid.toggleMark('column', grid.sel.column) },
  { id: 'view.markNext', label: 'К следующей метке', keywords: ['next bookmark', 'закладка', 'следующая метка'], keys: ['Ctrl+Alt+ArrowDown'],
    run: () => jumpMark(1) },
  { id: 'view.markPrev', label: 'К предыдущей метке', keywords: ['previous bookmark', 'закладка', 'предыдущая метка'], keys: ['Ctrl+Alt+ArrowUp'],
    run: () => jumpMark(-1) },
  { id: 'data.ungroup', label: 'Разгруппировать', keywords: ['ungroup', 'группа', 'структура'], keys: ['Shift+Alt+ArrowLeft'],
    run: () => changeOutline(-1) },
  { id: 'format.rotate', label: 'Направление текста', keywords: ['text direction', 'поворот текста', 'вертикально', 'под углом', 'ориентация'],
    run: () => {
      const b = document.querySelector<HTMLElement>('.btn[data-command="format.rotate"]')?.getBoundingClientRect();
      rotationMenu(b ? b.left : lastPointer.x, b ? b.bottom + 2 : lastPointer.y + 8);
    } },
  { id: 'view.hidden', label: 'Скрытое: что делать при действиях', keywords: ['скрытые строки', 'видимые', 'hidden'],
    run: (v) => { if (v) { settings.hiddenPolicy = v as typeof settings.hiddenPolicy; saveSettings(); } } },
  { id: 'format.wrap', label: 'Перенос текста', keywords: ['wrap text', 'перенос', 'переносить по словам'],
    checked: () => !!model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.alignment?.wrap_text,
    run: () => { style('alignment.wrap_text', (cur) => String(!cur), (st) => !!st.alignment?.wrap_text); fitRows(grid.sel.r1, grid.sel.r2); } },
  { id: 'format.merge', label: 'Объединить и поместить в центр', keywords: ['merge', 'объединить ячейки', 'объединение'],
    checked: () => inMerge(),
    run: () => merge('center') },
  { id: 'format.unmerge', label: 'Отменить объединение ячеек', keywords: ['unmerge', 'разъединить'], run: () => merge('undo') },
  { id: 'format.borders', label: 'Границы (последний выбор)', keywords: ['borders', 'рамка', 'границы', 'обрамление'],
    run: () => applyBorders() },
  { id: 'format.borders:menu', label: 'Границы: выбрать вид и линию', keywords: ['тип линии', 'толщина границы'],
    run: (at) => {
      const [x, y] = (at ?? '').split(',').map(Number);
      bordersMenu(Number.isFinite(x) ? x : lastPointer.x, Number.isFinite(y) ? y : lastPointer.y + 8);
    } },
  { id: 'format.conditional', label: 'Условное форматирование', keywords: ['conditional formatting', 'выделить ячейки', 'правила', 'гистограмма', 'цветовая шкала', 'значки'],
    run: () => openConditionalMenu() },
  { id: 'format.conditional:new', label: 'Условное форматирование: создать правило', keywords: ['new rule', 'условие'],
    run: () => { void editRule(null, { range: rectRef(selectionRect()) }).then(() => focusGrid()); } },
  { id: 'format.conditional:manage', label: 'Условное форматирование: управление правилами', keywords: ['manage rules', 'удалить правила'],
    run: () => { void manageRules(); } },
  { id: 'developer.record', label: 'Запись макроса (начать или остановить)', keywords: ['record macro', 'запись макроса', 'рекордер', 'остановить запись'],
    run: () => toggleRecording(recordHost, listMacros(readModules(model).modules).map((x) => x.name)) },
  { id: 'developer.recordRelative', label: 'Запись макроса: относительные ссылки', keywords: ['relative references', 'относительные ссылки'],
    run: () => toggleRelative(recordHost) },
  { id: 'developer.macroSecurity', label: 'Безопасность макросов', keywords: ['macro security', 'безопасность макросов', 'центр управления безопасностью', 'доверенные расположения', 'уровень макросов'],
    run: () => openMacroSecurity(focusGrid, () => updateMacroBar(model, macroBarHost, doc.path)) },
  { id: 'developer.macros', label: 'Макросы: просмотр кода', keywords: ['macros', 'макросы', 'vba', 'код', 'разработчик', 'просмотр макросов'],
    run: () => openMacroViewer(model, focusGrid, {
      allowed: macrosAllowed(model, doc.path),
      run: (modules, macro, step) => { void runMacro(macroHost, modules, macro, undefined, step); },
      book: doc.title,
      codeChanged: (inFile) => {
        hotkeyMacros.delete(model);
        forgetHandlers(model);
        reloadUserFunctions(model, udfHost);
        if (!inFile) return;
        if (isDesktop) desk.markChanged(); else doc.dirty = true;
        syncDocTitle();
      },
      changed: (message) => {
        hotkeyMacros.delete(model);
        if (isDesktop) desk.markChanged(); else doc.dirty = true;
        syncDocTitle();
        showToast(message, 9000);
      },
    }) },
  { id: 'review.anonymize', label: 'Обезличить документ…', keywords: ['anonymize', 'обезличить', 'персональные данные', 'псевдонимы', 'ФИО', 'скрыть данные'],
    run: () => openAnonymize({
      model: () => model, title: () => doc.title.replace(/\.(xlsx|xlsm)$/i, ''),
      // Один Anonymizer на окно: нумерация псевдонимов и таблица соответствия сквозные.
      engine: async () => new Anonymizer() as unknown as AnonEngineFull,
      save: (files) => desk.saveAnonymizedFiles(files), toast: showToast, focus: focusGrid,
    }) },
  { id: 'review.anonymizeRestore', label: 'Вернуть исходные данные…', keywords: ['restore', 'вернуть исходные данные', 'обратное обезличивание', 'деанонимизация', 'ensmap', 'файл соответствия', 'псевдонимы назад'],
    run: () => openRestore({ model: () => model, title: () => doc.title.replace(/\.(xlsx|xlsm)$/i, ''), save: (files) => desk.saveAnonymizedFiles(files), toast: showToast, focus: focusGrid }) },
  { id: 'view.ribbonCompact', label: 'Компактная лента (2 ряда)', keywords: ['ribbon', 'лента', 'компактная', 'высота ленты', 'два ряда'],
    checked: () => ribbonCompact, run: () => setRibbonCompact(!ribbonCompact) },
  { id: 'view.theme', label: 'Тема оформления', keywords: ['theme', 'тема', 'оформление', 'пустошь', 'постапокалипсис', 'дизайн'],
    run: () => themeMenu() },
  { id: 'format.cells', label: 'Формат ячеек…', keywords: ['format cells', 'числовой формат', 'дата', 'процент', 'разрядность'], keys: ['Ctrl+Digit1'],
    run: () => openFormatCells() },
  { id: 'format.decimalsMore', label: 'Увеличить разрядность', keywords: ['increase decimal', 'знаки после запятой', 'десятичные'],
    run: () => numFormat((c, shown) => changeDecimals(c, 1, shown), 'Разрядность') },
  { id: 'format.decimalsLess', label: 'Уменьшить разрядность', keywords: ['decrease decimal', 'знаки после запятой', 'округлить вид'],
    run: () => numFormat((c, shown) => changeDecimals(c, -1, shown), 'Разрядность') },
  { id: 'format.grouping', label: 'Разделитель групп разрядов', keywords: ['thousands separator', 'разряды', 'пробел между тысячами'], keys: ['Ctrl+Shift+Digit1'],
    run: () => numFormat(toggleGrouping, 'Разделитель разрядов') },
  { id: 'format.percent', label: 'Процентный формат', keywords: ['percent', 'процент'], keys: ['Ctrl+Shift+Digit5'],
    checked: () => /%/.test(model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.num_fmt),
    run: () => style('num_fmt', () => '0%') },
  { id: 'format.currency', label: 'Денежный формат (₽)', keywords: ['currency', 'рубли', 'деньги'], keys: ['Ctrl+Shift+Digit4'],
    checked: () => /₽/.test(model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style.num_fmt),
    run: () => style('num_fmt', () => '#,##0.00 "₽";[Red]-#,##0.00 "₽"') },
  { id: 'format.number', label: 'Числовой формат', keywords: ['number format', 'формат ячеек'], run: (fmt) => {
    if (fmt === ':more') { syncNumberFormat(); openFormatCells(); return; }
    if (fmt) style('num_fmt', () => fmt);
  } },
  { id: 'sheet.new', label: 'Новый лист', keywords: ['new sheet', 'лист'], keys: ['Shift+F11'], run: () => {
    const name = nextSheetName(model);
    model.newSheet();
    const index = realSheetCount(model) - 1; // новый лист — последний из настоящих
    model.renameSheet(index, name);
    setSheet(index);
  } },
  { id: 'sheet.rename', label: 'Переименовать лист', keywords: ['rename sheet', 'имя листа'], run: () => renameSheet(grid.sheet) },
  { id: 'view.focusCell', label: 'Фокус ячейки (перекрестие)', keywords: ['focus cell', 'подсветка строки', 'перекрестие', 'crosshair'],
    keys: ['Ctrl+Shift+KeyK'], checked: () => grid.focusCell.enabled,
    run: () => { grid.focusCell.enabled = !grid.focusCell.enabled; grid.render(); refreshRibbon(); } },
  { id: 'file.print', label: 'Печать и PDF', keywords: ['print', 'печать', 'pdf', 'распечатать'], keys: ['Ctrl+KeyP'],
    run: () => showBackstage('print') },
  { id: 'edit.selectAll', label: 'Выделить всё', keywords: ['select all', 'выделить все', 'выделить всё'], keys: ['Ctrl+KeyA'],
    run: () => {
      // Как Excel: сначала текущая область данных, повторное нажатие — весь лист.
      const s = grid.sel;
      const single = s.r1 === s.r2 && s.c1 === s.c2;
      const region = currentRegion(s.row, s.column, single ? undefined : s);
      const same = region.r1 === s.r1 && region.c1 === s.c1 && region.r2 === s.r2 && region.c2 === s.c2;
      if (same || (single && region.r1 === region.r2 && region.c1 === region.c2)) grid.selectRange(1, 1, LAST_ROW, LAST_COLUMN);
      else grid.selectRange(region.r1, region.c1, region.r2, region.c2);
    } },
  { id: 'edit.find', label: 'Найти', keywords: ['find', 'поиск', 'найти'], keys: ['Ctrl+KeyF'],
    run: () => showFind('find') },
  { id: 'edit.replace', label: 'Заменить', keywords: ['replace', 'замена', 'заменить'], keys: ['Ctrl+KeyH'], run: () => showFind('replace') },
  { id: 'data.pivot', label: 'Сводная таблица…', keywords: ['pivot table', 'сводные', 'сводка', 'группировка'],
    run: () => { if (editing) commitEdit(0, 0); pivotDialog(pivotHost); } },
  { id: 'data.pivotRefresh', label: 'Обновить сводную таблицу', keywords: ['refresh pivot', 'обновить сводные'], keys: ['Alt+F5'],
    run: () => { if (editing) commitEdit(0, 0); void refreshPivots(pivotHost); } },
  { id: 'data.series', label: 'Прогрессия…', keywords: ['series', 'fill series', 'заполнить', 'ряд', 'арифметическая', 'геометрическая', 'даты по порядку'],
    run: () => { if (editing) commitEdit(0, 0); seriesDialog(dataHost); } },
  { id: 'data.slicer', label: 'Срез…', keywords: ['slicer', 'срезы', 'фильтр сводной', 'кнопки фильтра'],
    run: () => { if (editing) commitEdit(0, 0); addSlicer(pivotHost, (items) => { showMenu(items, lastPointer.x, lastPointer.y + 8); }, () => syncSlicers(pivotHost, $('grid'))); } },
  { id: 'data.textToColumns', label: 'Текст по столбцам…', keywords: ['text to columns', 'разделить текст', 'разбить по столбцам', 'разделитель', 'фио по столбцам'],
    run: () => { if (editing) commitEdit(0, 0); textToColumnsDialog(dataHost); } },
  { id: 'data.duplicates', label: 'Удалить дубликаты…', keywords: ['remove duplicates', 'повторы', 'одинаковые строки', 'уникальные'],
    run: () => { if (editing) commitEdit(0, 0); duplicatesDialog(dataHost); } },
  { id: 'data.consolidate', label: 'Консолидация…', keywords: ['consolidate', 'свести листы', 'объединить таблицы', 'сумма по листам'],
    run: () => { if (editing) commitEdit(0, 0); consolidateDialog(pivotHost); } },
  { id: 'data.goalSeek', label: 'Подбор параметра…', keywords: ['goal seek', 'анализ что если', 'обратный расчёт', 'найти значение'],
    run: () => { if (editing) commitEdit(0, 0); goalSeekDialog(dataHost); } },
  { id: 'data.sortAsc', label: 'Сортировка от А до Я (по возрастанию)', keywords: ['sort', 'сортировка', 'по возрастанию', 'упорядочить'],
    run: () => sortBy(grid.sel.column, false) },
  { id: 'data.sortDesc', label: 'Сортировка от Я до А (по убыванию)', keywords: ['sort descending', 'по убыванию'],
    run: () => sortBy(grid.sel.column, true) },
  { id: 'data.sortCustom', label: 'Настраиваемая сортировка…', keywords: ['custom sort', 'сортировка по нескольким столбцам', 'уровни сортировки'],
    run: () => sortBy(grid.sel.column, false, true) },
  { id: 'file.saveCsv', label: 'Сохранить лист в CSV', keywords: ['csv', 'экспорт', 'текст с разделителями', 'export'],
    run: () => { void desk.saveSheetCsv(); } },
  { id: 'sheet.hideMany', label: 'Скрыть несколько листов…', keywords: ['скрыть листы', 'hide sheets', 'листы'], run: () => sheetsDialog('hide', grid.sheet) },
  { id: 'sheet.showMany', label: 'Показать скрытые листы…', keywords: ['показать листы', 'unhide sheets', 'отобразить листы', 'листы'], run: () => sheetsDialog('show') },
  { id: 'data.updateLinks', label: 'Обновить связи', keywords: ['внешние ссылки', 'другие книги', 'связи', 'обновить значения', 'edit links', 'update links', 'refresh'],
    run: () => { void desk.updateLinks(false); } },
  { id: 'data.filter', label: 'Фильтр', keywords: ['filter', 'автофильтр', 'отбор'], keys: ['Ctrl+Shift+KeyL'],
    checked: () => !!filterAt(grid.sheet, grid.sel.row, grid.sel.column), run: toggleFilter },
  { id: 'clipboard.paste:menu', label: 'Вставить: параметры вставки', run: (v) => {
    const [x, y] = String(v ?? '').split(',').map(Number);
    void pasteSpecialMenu(x || lastPointer.x, y || lastPointer.y);
  } },
  { id: 'clipboard.pasteSpecial', label: 'Специальная вставка', keywords: ['paste special', 'вставить значения', 'транспонировать'],
    keys: ['Ctrl+Alt+KeyV'], run: () => void pasteSpecialMenu(lastPointer.x, lastPointer.y) },
  { id: 'view.freeze', label: 'Закрепить области', keywords: ['freeze panes', 'закрепить', 'заморозить', 'шапка', 'фиксировать'],
    run: () => freezeMenu(lastPointer.x, lastPointer.y + 8) },
  { id: 'view.split', label: 'Разделить окно', keywords: ['split', 'разделение', 'две части листа', 'прокрутка отдельно'],
    checked: () => !!grid.split, run: () => { if (editing) commitEdit(0, 0); grid.toggleSplit(); placeEditor(); refreshRibbon(); } },
  { id: 'view.gridlines', label: 'Сетка', keywords: ['gridlines', 'линии сетки'], checked: () => model.getShowGridLines(grid.sheet),
    run: () => { model.setShowGridLines(grid.sheet, !model.getShowGridLines(grid.sheet)); grid.render(); refreshRibbon(); } },
  { id: 'nav.precedents', label: 'Перейти к влияющим ячейкам', keywords: ['trace precedents', 'ссылки формулы'], keys: ['Ctrl+BracketLeft'],
    run: () => {
      const refs = refsIn(model.getCellContent(grid.sheet, grid.sel.row, grid.sel.column).startsWith('=')
        ? model.getCellContent(grid.sheet, grid.sel.row, grid.sel.column) : '');
      if (refs.length === 1) goTo(refs[0]);
      else if (refs.length > 1) showPicker(refs.map((r) => ({ label: r.text, run: () => goTo(r) })));
    } },
  { id: 'nav.dependents', label: 'Перейти к зависимым ячейкам', keywords: ['trace dependents', 'кто ссылается'], keys: ['Ctrl+BracketRight'],
    run: () => {
      const cells = dependentsOf(model, auditHost.cell());
      const names = model.getWorksheetsProperties().map((p) => p.name);
      const refs: Ref[] = cells.map((c) => {
        const sheet = c.sheet === grid.sheet ? undefined : names[c.sheet];
        const text = `${sheet ? `${sheet}!` : ''}${columnName(c.column)}${c.row}`;
        return { sheet, row: c.row, column: c.column, text, start: 0, end: text.length };
      });
      if (refs.length === 1) goTo(refs[0]);
      else if (refs.length > 1) showPicker(refs.map((r) => ({ label: escapeHtml(r.text), run: () => goTo(r) })));
      else showToast('Ни одна формула не ссылается на эту ячейку.');
    } },
  { id: 'audit.precedents', label: 'Показать влияющие ячейки (стрелки)', keywords: ['trace precedents', 'стрелки', 'зависимости формул'],
    run: () => { if (editing) commitEdit(0, 0); trace.show('precedents'); } },
  { id: 'audit.dependents', label: 'Показать зависимые ячейки (стрелки)', keywords: ['trace dependents', 'стрелки', 'зависимости формул'],
    run: () => { if (editing) commitEdit(0, 0); trace.show('dependents'); } },
  { id: 'audit.removeArrows', label: 'Убрать стрелки', keywords: ['remove arrows', 'стрелки'], run: () => trace.clear() },
  { id: 'audit.evaluate', label: 'Вычислить формулу…', keywords: ['evaluate formula', 'вычислить по шагам', 'отладка формулы'],
    run: () => { if (editing) commitEdit(0, 0); evaluateDialog(auditHost); } },
  { id: 'nav.back', label: 'Вернуться к ячейке, из которой перешли по ссылке', keywords: ['back', 'назад', 'вернуться'], keys: ['Alt+ArrowLeft'], run: () => {
    const prev = backStack.pop();
    if (!prev) {
      showToast('Возвращаться некуда: кнопка работает после перехода по ссылке (Ctrl+[ или Ctrl+щелчок по ссылке в строке формул). Отмена действия — Ctrl+Z.');
      return;
    }
    if (prev.sheet !== grid.sheet) setSheet(prev.sheet);
    grid.select(prev.row, prev.column);
  } },
  { id: 'search.focus', label: 'Поиск команд и функций', keys: ['Alt+KeyQ'], run: () => search.focus() },
  { id: 'options.expandEditor', label: 'Расширять поле ввода вправо', keywords: ['поле ввода', 'редактор', 'expand'],
    checked: () => settings.expandEditor,
    run: () => { settings.expandEditor = !settings.expandEditor; saveSettings(); refreshRibbon(); } },
  { id: 'options.decimal', label: 'Разделитель дробной части', keywords: ['запятая', 'точка', 'разделитель', 'decimal'],
    run: (value) => {
      if (value !== 'comma' && value !== 'point') return;
      settings.decimal = value; saveSettings();
      model.setLocale(localeId());
      grid.render(); updateFormulaBar(); updateStatus();
    } },
  { id: 'options.recognizeDates', label: 'Распознавать даты при вводе', keywords: ['даты', 'автоформат', 'dates', 'autoformat', 'параметры'],
    checked: () => settings.recognizeDates,
    run: () => { settings.recognizeDates = !settings.recognizeDates; saveSettings(); model.setRecognizeDates(settings.recognizeDates); refreshRibbon(); } },
  { id: 'file.backstage', label: 'Файл: создать, открыть, сохранить, печать, параметры', keywords: ['файл', 'file', 'параметры', 'options'], keys: ['Alt+KeyF'],
    run: () => showBackstage() },
  { id: 'file.options', label: 'Параметры', keywords: ['options', 'настройки', 'settings'], run: () => showBackstage('options') },
  { id: 'file.new', label: 'Создать книгу', keywords: ['new', 'новая книга'], keys: ['Ctrl+KeyN'], run: () => newBook() },
);

// --- Выпадающий список (выбор ссылки, результаты поиска) ---

const picker = $('picker');

function showPicker(items: { label: string; hint?: string; run: () => void }[], anchor?: HTMLElement): void {
  picker.replaceChildren();
  items.slice(0, 12).forEach((it, i) => {
    const b = document.createElement('button');
    b.className = `pick${i === 0 ? ' active' : ''}`;
    b.innerHTML = `<span>${it.label}</span>${it.hint ? `<kbd>${it.hint}</kbd>` : ''}`;
    b.addEventListener('mousedown', (e) => { e.preventDefault(); hidePicker(); it.run(); });
    picker.append(b);
  });
  const r = (anchor ?? grid.scroller).getBoundingClientRect();
  const cell = anchor ? null : grid.cellRect(grid.sel.row, grid.sel.column);
  picker.style.left = `${anchor ? r.left : r.left + cell!.x}px`;
  picker.style.top = `${anchor ? r.bottom + 2 : r.top + cell!.y + cell!.h + 2}px`;
  picker.style.minWidth = `${anchor ? r.width : 160}px`;
  picker.hidden = items.length === 0;
}

let toastTimer = 0;
function showToast(text: string, ms = 6000): void {
  const t = $('toast');
  t.textContent = text.replace(/^(Uncaught )?Error: /, "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), ms);
}

function hidePicker(): void {
  picker.hidden = true;
}

// --- §6: поиск в заголовке окна ---

const search = $<HTMLInputElement>('search');
search.insertAdjacentHTML('beforebegin', icon('search', 20));

/** Лист «Пример ВПР»: объяснение, данные и живые формулы (идея пользователя). */
function createExampleSheet(ex: FunctionExample): void {
  const names = model.getWorksheetsProperties().map((p) => p.name.toLowerCase());
  let name = `Пример ${ex.fn}`;
  for (let i = 2; names.includes(name.toLowerCase()); i++) name = `Пример ${ex.fn} (${i})`;
  model.newSheet();
  const sh = realSheetCount(model) - 1;
  model.renameSheet(sh, name);
  const set = (r: number, c: number, v: string) => model.setUserInput(sh, r, c, v);
  const text = (v: string) => (/^[=+\-]/.test(v) ? `'${v}` : v); // показать формулу как текст
  const area = (row: number, column: number, width = 1, height = 1) => ({ sheet: sh, row, column, width, height });
  const bold = (r: number, c: number, w = 1) => model.updateRangeStyle(area(r, c, w), 'font.b', 'true');
  const line = { item: { style: 'thin', color: '#9fc9bd' }, type: 'All' as const };
  const fill = '#e6f3ef';

  set(1, 1, ex.title);
  model.updateRangeStyle(area(1, 1), 'font.size', '15');
  bold(1, 1);
  set(2, 1, text(ex.syntax));
  model.updateRangeStyle(area(2, 1), 'font.color', '#1d5a4f');
  ex.args.slice(0, 5).forEach(([arg, what], i) => { set(3 + i, 1, arg); bold(3 + i, 1); set(3 + i, 2, what); });

  set(9, 1, 'Данные для примеров');
  bold(9, 1);
  const width = Math.max(...ex.data.map((r) => r.length));
  ex.data.slice(0, 9).forEach((row, i) => row.forEach((v, j) => set(10 + i, 1 + j, v)));
  model.updateRangeStyle(area(10, 1, width), 'fill.color', fill);
  bold(10, 1, width);
  model.setAreaWithBorder(area(10, 1, width, Math.min(ex.data.length, 9)), line);

  const r0 = 21;
  set(r0 - 1, 1, 'Примеры: меняйте данные выше — результаты пересчитаются');
  bold(r0 - 1, 1);
  ['Формула', 'Результат', 'Что делает'].forEach((h, j) => set(r0, 1 + j, h));
  model.updateRangeStyle(area(r0, 1, 3), 'fill.color', fill);
  bold(r0, 1, 3);
  ex.examples.forEach(([f, note], i) => {
    set(r0 + 1 + i, 1, text(f));
    set(r0 + 1 + i, 2, f);
    set(r0 + 1 + i, 3, note);
  });
  model.setAreaWithBorder(area(r0, 1, 2, ex.examples.length + 1), line);
  model.updateRangeStyle(area(r0 + 1, 1, 1, ex.examples.length), 'font.color', '#1d5a4f');
  model.updateRangeStyle(area(r0 + 1, 2, 1, ex.examples.length), 'font.b', 'true');

  const e0 = r0 + ex.examples.length + 3;
  set(e0, 1, 'Частые ошибки');
  bold(e0, 1);
  ex.errors.forEach((t, i) => set(e0 + 1 + i, 1, `• ${t}`));

  model.setColumnsWidth(sh, 1, 1, 360);
  model.setColumnsWidth(sh, 2, 4, 120);
  setSheet(sh);
  grid.select(r0 + 1, 2);
  showToast(`Лист «${name}» добавлен. Это обычный лист: его можно менять или удалить.`);
}

function functionList(q: string) {
  return FUNCTIONS
    .map((f) => ({ f, score: q ? Math.max(matchScore(q, f.ru), matchScore(q, f.en), matchScore(q, f.description) * 0.7) : 1 }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .flatMap(({ f }) => {
      const items = [{ label: `ƒ ${f.ru} — ${f.description}`, hint: f.en, run: () => startEdit(`=${f.ru}(`) }];
      const ex = exampleFor(f.ru);
      if (ex && q) items.push({ label: `📘 ${f.ru}: пример на отдельном листе`, hint: 'справка', run: () => createExampleSheet(ex) });
      return items;
    });
}

function searchResults(q: string) {
  if (q.startsWith('ƒ')) return functionList(q.slice(1).trim()).map((x) => ({ ...x, score: 1 }));
  const found: { score: number; label: string; hint?: string; run: () => void }[] = [];
  for (const c of allCommands()) {
    if (c.id === 'search.focus') continue;
    const score = Math.max(matchScore(q, c.label), ...(c.keywords ?? []).map((k) => matchScore(q, k) * 0.9));
    if (score > 0) found.push({ score: score + 5, label: c.label, hint: c.keys?.[0] && keyLabel(c.keys[0]), run: () => c.run() });
  }
  for (const f of FUNCTIONS) {
    const score = Math.max(matchScore(q, f.ru), matchScore(q, f.en), matchScore(q, f.description) * 0.7);
    if (score > 0) {
      found.push({ score, label: `ƒ ${f.ru} (${f.en}) — ${f.description}`, run: () => startEdit(`=${f.ru}(`) });
      const ex = exampleFor(f.ru);
      if (ex) found.push({ score: score - 0.01, label: `📘 ${f.ru}: пример на отдельном листе`, run: () => createExampleSheet(ex) });
    }
  }
  return found.sort((a, b) => b.score - a.score);
}

search.addEventListener('input', () => showPicker(searchResults(search.value), search));
search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { search.value = ''; hidePicker(); focusGrid(); }
  if (e.key === 'Enter') {
    // иначе Enter, дойдя до ячейки (фокус уже там), начинал в ней ввод с переводом строки
    e.preventDefault();
    const first = searchResults(search.value)[0];
    hidePicker(); search.value = '';
    focusGrid();
    first?.run();
  }
});
search.addEventListener('blur', () => setTimeout(hidePicker, 100));

// Сочетания, которые работают из любого места окна.
window.addEventListener('keydown', (e) => {
  // Фокус ни на чём (после меню ярлыка листа, окна, щелчка по пустому месту): горячие клавиши
  // всё равно работают — раньше Ctrl+Z и другие молчали, пока не щёлкнешь по ячейке.
  if (e.target === document.body && $('recovery').hidden && !e.defaultPrevented) {
    focusGrid();
    gridKey(e);
    return;
  }
  if (e.target === editor || e.target === formula) return;
  if (e.altKey && e.code === 'KeyQ') { e.preventDefault(); search.focus(); }
});

// --- Запуск ---

// Компактная лента: кнопки в 2 ряда вместо 3 (выбор хранится в этом браузере; крупные кнопки остаются как есть).
const RIBBON_COMPACT_KEY = 'ens-table.ribbonCompact';
let ribbonCompact = false;
try { ribbonCompact = localStorage.getItem(RIBBON_COMPACT_KEY) === '1'; } catch { /* хранилище недоступно: обычная лента */ }
document.body.classList.toggle('ribbon-compact', ribbonCompact);
function setRibbonCompact(on: boolean): void {
  ribbonCompact = on;
  document.body.classList.toggle('ribbon-compact', on);
  try { localStorage.setItem(RIBBON_COMPACT_KEY, on ? '1' : '0'); } catch { /* не страшно: выбор не запомнится */ }
  grid.invalidateLayout();
  refreshRibbon();
}

// Вкладка «Вставка»: вместо отдельных кнопок фигур и диаграмм — галереи (кнопка с памятью + выпадающие группы).
const developerTab = { id: 'developer', label: 'Разработчик', groups: [{ name: 'Код', items: [{ type: 'large' as const, command: 'developer.macros', icon: 'document', label: 'Макросы' }, { type: 'large' as const, command: 'developer.record', icon: 'document', label: 'Запись макроса' }, { type: 'large' as const, command: 'developer.recordRelative', icon: 'document', label: 'Относительные ссылки' }, { type: 'large' as const, command: 'developer.macroSecurity', icon: 'shield_keyhole', label: 'Безопасность макросов' }] }] };
const tableTabs = [...TABS.map((t) => t.id === 'view' ? {
  ...t,
  groups: t.groups.map((g) => g.name !== 'Окно' ? g : { ...g, items: [...g.items, { type: 'large' as const, command: 'view.split', icon: 'border_all', label: 'Разделить' }] }),
} : t.id === 'formulas' ? {
  ...t,
  groups: t.groups.map((g) => g.name !== 'Зависимости формул' ? g : { ...g, items: [
    { type: 'large' as const, command: 'audit.precedents', icon: 'arrow_previous', label: 'Влияющие ячейки' },
    { type: 'large' as const, command: 'audit.dependents', icon: 'branch_fork', label: 'Зависимые ячейки' },
    { type: 'large' as const, command: 'audit.removeArrows', icon: 'eraser', label: 'Убрать стрелки' },
    { type: 'large' as const, command: 'audit.evaluate', icon: 'calculator', label: 'Вычислить формулу' },
    { type: 'large' as const, command: 'nav.back', icon: 'location', label: 'Вернуться к ячейке' },
  ] }),
} : t.id === 'data' ? {
  ...t,
  groups: [...t.groups.slice(0, 1), { name: 'Работа с данными', items: [
    { type: 'large' as const, command: 'data.consolidate', icon: 'group_list', label: 'Консолидация' },
    { type: 'large' as const, command: 'data.textToColumns', icon: 'arrow_autofit_width', label: 'Текст по столбцам' },
    { type: 'large' as const, command: 'data.duplicates', icon: 'eraser', label: 'Удалить дубликаты' },
    { type: 'large' as const, command: 'data.goalSeek', icon: 'target', label: 'Подбор параметра' },
    { type: 'large' as const, command: 'data.series', icon: 'group_list', label: 'Прогрессия' },
  ] }, { name: 'Сводные таблицы', items: [
    { type: 'large' as const, command: 'data.pivot', icon: 'table_search', label: 'Сводная таблица' },
    { type: 'large' as const, command: 'data.pivotRefresh', icon: 'links_sync', label: 'Обновить сводную' },
    { type: 'large' as const, command: 'data.slicer', icon: 'table_freeze', label: 'Срез' },
  ] }, ...t.groups.slice(1)],
} : t.id === 'review' ? {
  ...t,
  groups: [...t.groups, { name: 'Обезличивание', items: [{ type: 'large' as const, command: 'review.anonymize', icon: 'shield_keyhole', label: 'Обезличить документ' }, { type: 'large' as const, command: 'review.anonymizeRestore', icon: 'arrow_undo', label: 'Вернуть исходные данные' }] }],
} : t.id !== 'insert' ? t : {
  ...t,
  groups: t.groups.map((g) => g.name === 'Листы' ? { ...g, items: [...g.items, { type: 'large' as const, command: 'data.pivot', icon: 'table_search', label: 'Сводная таблица' }] } : g.name === 'Диаграммы' ? { ...g, items: [
    { type: 'split' as const, command: 'chart.gallery', icon: 'chart_bar' },
    { type: 'medium' as const, command: 'chart.edit', icon: 'chart_edit' },
  ] } : g.name !== 'Фигуры' ? g : { ...g, items: [
    { type: 'medium' as const, command: 'shape.textbox', icon: 'text_box' },
    { type: 'split' as const, command: 'shape.gallery', icon: 'shape_rect' },
  ] }),
}), developerTab];
void initPolicy(); // политика организации для макросов (ADR-039)
const macroHost: RunHost = {
  model: () => model,
  position: () => ({ sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column }),
  workbookName: () => doc.title,
  path: () => doc.path || undefined,
  print: () => run('file.print'),
  decimal: () => (localeId().startsWith('en') ? '.' : ','),
  refresh: (sheet) => { resetFilters(); setSheet(Math.min(sheet, model.getWorksheetsProperties().length - 1), false); grid.render(); updateFormulaBar(); updateStatus(); },
  toast: showToast,
  focus: focusGrid,
};
const recordHost: RecordHost = {
  model: () => model,
  position: () => ({ sheet: grid.sheet, row: grid.sel.row, column: grid.sel.column }),
  toast: showToast,
  focus: focusGrid,
};
const eventHost: EventHost = {
  run: macroHost,
  path: () => doc.path,
  selection: () => ({ sheet: grid.sheet, r1: grid.sel.r1, c1: grid.sel.c1, r2: grid.sel.r2, c2: grid.sel.c2 }),
};
const udfHost: UdfHost = {
  model: () => model,
  path: () => doc.path,
  decimal: () => macroHost.decimal(),
  refresh: () => { grid.render(); updateFormulaBar(); updateStatus(); },
  toast: showToast,
};
// Сначала функции в формулах (чтобы Workbook_Open видел посчитанное), затем события.
const macroBarHost = {
  toast: showToast,
  onAllowed: (m: Model) => { syncUserFunctions(m, udfHost); bookOpened(m, eventHost); },
  // Отложенно: настройки уже сохранены, а документ окна обновлён.
  onSecurity: (m: Model) => { setTimeout(() => syncUserFunctions(m, udfHost), 0); },
};
/** Макросы книги для сочетаний клавиш: разбор один раз на книгу. */
const hotkeyMacros = new WeakMap<Model, { modules: VbaModule[]; macros: MacroRef[] }>();
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !/^Key[A-Z]$/.test(e.code)) return;
  const t = e.target as HTMLElement;
  // В полях ввода и в окнах сочетания макросов не действуют.
  if (editing || !$('recovery').hidden || document.getElementById('macro-run') || (t.matches?.('input, textarea, select') && t.id !== 'cell-editor')) return;
  // Свои записанные макросы проверяются отдельно от макросов файла.
  const own = recordedModules(model);
  let macro = own.length && ownMacrosAllowed().ok ? macroForKey(e, doc.title, listMacros(own)) : null;
  let modules: VbaModule[] = own;
  if (!macro) {
    if (!macrosAllowed(model, doc.path).ok) return;
    let known = hotkeyMacros.get(model);
    if (!known) {
      const file = readFileModules(model).modules;
      hotkeyMacros.set(model, known = { modules: file, macros: listMacros(file) });
    }
    macro = macroForKey(e, doc.title, known.macros);
    modules = known.modules;
  }
  if (!macro) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void runMacro(macroHost, modules, macro);
}, true);
const refreshRibbon = renderRibbon($('tabs'), $('ribbon'), () => showBackstage(), tableTabs, {
  app: 'table',
  // Переключатель режима ленты (как «Свернуть ленту» в Office).
  menu: () => [{ label: 'Компактная лента (2 ряда)', checked: ribbonCompact, run: () => setRibbonCompact(!ribbonCompact) }],
});
// После каждой перерисовки ленты: кнопка границ и выбор шрифта как в ENS-Text
// (каждый шрифт своим начертанием, образец «R Ф 5» — латиница, кириллица, цифра).
onRibbonDrawn(() => { syncBordersButton(); attachFontPicker({ sample: 'R Ф 5', recentKey: 'ens-table.recentFonts' }); });
setHiddenThemes(settings.hiddenThemes);
const setTheme = () => applyTheme(settings.theme, grid, settings.themeMotion, settings.themeMotionForced);
setCustomThemes(settings.customThemes);
const themeMigrated = migrateRemovedTheme();
setTheme();
startSeasonAuto(setTheme);
if (themeMigrated) setTimeout(() => showToast(themeMigrated), 1500);
// Короткая заставка при запуске (настройка «Показывать заставку при запуске»); работу не задерживает.
installInputMenu();
installProblemReport({ app: 'ENS-Table', version: APP_VERSION, extra: () => ({
  zoom: grid.zoom,
  ribbonCompact: document.body.classList.contains('ribbon-compact'),
  sheets: model.getWorksheetsProperties().length,
}) });
void showStartupSplash(tableLogo);

/** «Загрузить тему из файла…»: файл .json (образец — «Сохранить образец темы»). */
function loadThemeFile(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true; // можно выбрать сразу несколько файлов (например, все темы из каталога)
  input.accept = '.json,.enstheme,application/json';
  input.addEventListener('change', async () => {
    if (!input.files?.length) return;
    const { themes, errors } = await readThemeFiles([...input.files]);
    if (errors.length) showToast(errors.join(' '));
    if (!themes.length) return;
    settings.customThemes = [...settings.customThemes.filter((x) => !themes.some((t) => t.id === x.id)), ...themes];
    settings.theme = themes[themes.length - 1].id;
    saveSettings();
    setCustomThemes(settings.customThemes);
    setTheme();
    showToast(themes.length === 1 ? `Тема «${themes[0].name}» добавлена и включена.` : `Добавлено тем: ${themes.length}, включена «${themes[themes.length - 1].name}».`);
  });
  input.click();
}

/** «Вид → Тема»: выбор темы оформления (книга и печать не меняются). */
const THEMES_BUILTIN = { has: isBuiltinTheme };

function themeMenu(): void {
  const b = document.querySelector<HTMLElement>('.btn[data-command="view.theme"]')?.getBoundingClientRect();
  const reduce = systemReducesMotion();
  const moving = settings.themeMotion && (!reduce || settings.themeMotionForced);
  const mine = settings.customThemes;
  showMenu([
    ...allThemes().map((t) => ({
      label: `${t.name} — ${t.note}`, checked: t.id === settings.theme, icon: '',
      run: () => { settings.theme = t.id; seasonManualPick(); saveSettings(); setTheme(); },
    })),
    { label: 'Менять тему автоматически по сезону', separator: true, checked: settings.seasonAuto, run: () => { setSeasonAuto(!settings.seasonAuto, setTheme); showToast(settings.seasonAuto ? `Тема будет меняться по сезону. ${SEASON_HINT}` : 'Автосмена темы по сезону выключена.'); } },
    ...(themeHasOptions() ? [{ label: 'Настройки темы…', run: () => openThemeSettings(allThemes().find((t) => t.id === settings.theme)?.name ?? '') }] : []),
    { label: 'Загрузить тему из файла…', separator: !themeHasOptions(), run: loadThemeFile },
    { label: 'Где взять темы…', run: () => showThemeHelp(loadThemeFile, showToast) },
    {
      label: 'Сохранить копию темы (в буфер обмена)',
      run: () => {
        void copyText(themeTemplate(settings.theme))
          .then(() => showToast('Копия темы скопирована (цвета, правила, частицы, декор). Вставьте в Блокнот, поправьте и сохраните как файл .json.'))
          .catch((e) => showToast(String(e)));
      },
    },
    { label: 'Скрыть выбранную тему из списка', separator: true, disabled: settings.theme === 'classic' || !THEMES_BUILTIN.has(settings.theme), run: () => {
      settings.hiddenThemes = [...settings.hiddenThemes, settings.theme]; setHiddenThemes(settings.hiddenThemes);
      settings.theme = 'classic'; saveSettings(); setTheme();
    } },
    ...(settings.hiddenThemes.length ? [{ label: `Показать скрытые темы (${settings.hiddenThemes.length})`, run: () => {
      settings.hiddenThemes = []; setHiddenThemes([]); saveSettings();
    } }] : []),
    ...mine.map((t, i) => ({
      label: `Удалить свою тему «${t.name}»`, separator: i === 0,
      run: () => {
        settings.customThemes = settings.customThemes.filter((x) => x.id !== t.id);
        if (settings.theme === t.id) settings.theme = 'classic';
        saveSettings();
        setCustomThemes(settings.customThemes);
        setTheme();
      },
    })),
    {
      // Анимация идёт, если включена и система не просит «уменьшить движение» (или включили вопреки ей).
      label: moving ? 'Выключить анимацию темы' : reduce ? 'Включить анимацию темы (в системе она уменьшена)' : 'Включить анимацию темы',
      separator: true,
      run: () => {
        settings.themeMotion = !moving;
        settings.themeMotionForced = !moving && reduce;
        saveSettings();
        setTheme();
      },
    },
  ], b ? b.left : lastPointer.x, b ? b.bottom + 2 : lastPointer.y + 8);
}
/** Списки ленты (формат, шрифт, размер) показывают значения активной ячейки. */
function syncNumberFormat(): void {
  const st = model.getCellStyle(grid.sheet, grid.sel.row, grid.sel.column).style;
  const setSelect = (cmd: string, value: string) => {
    const el = document.querySelector<HTMLSelectElement>(`select[data-command="${cmd}"]`);
    if (!el) return;
    if (![...el.options].some((o) => o.value === value)) el.add(new Option(value, value));
    el.value = value;
  };
  setSelect('format.fontName', st.font.name);
  setSelect('format.fontSize', String(st.font.sz));
  setSelect('options.decimal', settings.decimal);
  setSelect('view.hidden', settings.hiddenPolicy);
  const select = document.querySelector<HTMLSelectElement>('select[data-command="format.number"]');
  if (!select) return;
  const fmt = st.num_fmt;
  const known = [...select.options].some((o) => o.value === fmt);
  if (!known) {
    select.querySelector('option[data-custom]')?.remove();
    const custom = new Option(`${formatName(fmt)}: ${fmt}`, fmt);
    custom.dataset.custom = '1';
    select.add(custom, select.querySelector<HTMLOptionElement>('option[value=":more"]'));
  }
  select.value = fmt;
}

/** Ячейки, по которым предложение исправить формулу уже показывали (по одному разу за сеанс). */
const fixOffered = new Set<string>();
/** Ошибки, которые даёт формула с лишней «,» (в файле из Р7 в кэше может стоять #ИМЯ? или #ЗНАЧ!, после пересчёта — #ОШИБКА!). */
const FIXABLE_ERRORS = ['#ОШИБКА!', '#ERROR!', '#ИМЯ?', '#NAME?', '#ЗНАЧ!', '#VALUE!'];

function askFormulaFix(addr: string, fix: FormulaFix): Promise<boolean> {
  const o = $('recovery');
  o.innerHTML = `<div class="modal small formula-fix">
    <h2>Формула в ${escapeHtml(addr)}: неверное число аргументов</h2>
    <p>В функции «${escapeHtml(fix.fn)}» число <b>${escapeHtml(fix.was)}</b> прочитано как десятичное, поэтому аргументов не хватает.
       Похоже, вместо «;» набрана «,». Предлагаю заменить на <b>${escapeHtml(fix.now)}</b>:</p>
    <p><code>${escapeHtml(fix.fixed)}</code></p>
    <p class="muted">Это можно отменить (Ctrl+Z). Если исправление не поможет, формула останется как была.</p>
    <div class="rec-actions">
      <button data-act="fix" class="primary">Исправить</button>
      <button data-act="keep">Оставить как есть</button>
    </div></div>`;
  o.hidden = false;
  const m = o.querySelector<HTMLElement>('.modal')!;
  return new Promise((resolve) => {
    m.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (!act) return;
      o.hidden = true;
      resolve(act === 'fix');
      focusGrid();
    });
    m.querySelector<HTMLButtonElement>('[data-act="fix"]')!.focus();
  });
}

/** Выбрана ячейка с ошибкой (чаще всего «формула написана неверно»): если это лишняя «,» вместо «;», предлагаем исправить. */
function offerFormulaFix(): void {
  if (editing) return;
  const { sheet } = grid, { row, column } = grid.sel;
  try {
    if (!FIXABLE_ERRORS.includes(model.getFormattedCellValue(sheet, row, column))) return;
    const key = `${sheet}:${row}:${column}`;
    if (fixOffered.has(key)) return;
    const fix = suggestArgumentFix(model.getCellContent(sheet, row, column));
    if (!fix) return;
    fixOffered.add(key);
    const addr = `${columnName(column)}${row}`;
    void askFormulaFix(addr, fix).then((yes) => {
      if (!yes) return;
      try {
        const before = model.getCellContent(sheet, row, column);
        model.setUserInput(sheet, row, column, fix.fixed);
        if (model.getFormattedCellValue(sheet, row, column).startsWith('#')) {
          model.undo();
          showToast(`Не помогло: формула в ${addr} осталась как была.`);
          if (model.getCellContent(sheet, row, column) !== before) showToast(`Не удалось вернуть формулу в ${addr}: проверьте её.`);
        } else {
          showToast(`Формула в ${addr} исправлена. Отмена: Ctrl+Z.`);
        }
      } catch (err) { showToast(`Не удалось исправить формулу: ${String((err as Error)?.message ?? err)}`); }
      grid.render(); updateFormulaBar(); refreshRibbon();
    });
  } catch { /* пусто */ }
}

function boltOnSelect(): void {
  if (!settings.helper) return;
  try { boltCell(`${grid.sheet}:${grid.sel.row}:${grid.sel.column}`, model.getFormattedCellValue(grid.sheet, grid.sel.row, grid.sel.column)); } catch { /* пусто */ }
}

boltApply();
// По настройке: уложенный «У. Болт» защищает лист (без пароля), поднятый — снимает защиту,
// которую поставил сам. Защиту, поставленную человеком, он не трогает.
let boltLocked: number | null = null;
setOnBoltLay((down) => {
  if (!settings.helperLock) return;
  const sheet = grid.sheet;
  try {
    if (down && !model.isSheetProtected(sheet)) {
      model.setSheetProtected(sheet, true);
      boltLocked = sheet;
      showToast('«У. Болт» лёг на лист: лист защищён от правок. Поднимите его двойным щелчком, чтобы снять защиту.');
    } else if (!down && boltLocked !== null) {
      if (model.isSheetProtected(boltLocked)) model.setSheetProtected(boltLocked, false);
      showToast('«У. Болт» встал: защита листа снята.');
      boltLocked = null;
    }
  } catch (e) { showToast(String(e)); }
  refreshRibbon();
  grid.render();
});
grid.onSelect = () => { boltOnSelect(); offerFormulaFix(); showValidationPrompt(); updateFormulaBar(); updateStatus(); refreshRibbon(); syncNumberFormat(); if (!editing) placeEditor(); };
grid.scroller.addEventListener('scroll', () => { if (!editing) placeEditor(); });
grid.scroller.addEventListener('mouseup', () => { if (!editing) focusGrid(); });
grid.scroller.addEventListener('focus', () => { if (!editing) focusGrid(); });
syncDocTitle();
renderSheetTabs();
grid.select(1, 1);
focusGrid();

async function autosum(): Promise<void> {
  if (editing) commitEdit(0, 0);
  const s = grid.sel;
  // Скрытые строки в суммируемом: СУММ — со всеми, ПРОМЕЖУТОЧНЫЕ.ИТОГИ(109) — только видимые.
  const sumOf = async (r1: number, c1: number, r2: number, c2: number): Promise<string | null> => {
    const info = hiddenIn({ r1, c1, r2, c2 });
    if (!info.rows && !info.cols) return 'СУММ(';
    const c = await askHidden('Автосумма', info);
    if (!c) return null;
    return c === 'visible' ? 'ПРОМЕЖУТОЧНЫЕ.ИТОГИ(109;' : 'СУММ(';
  };
  const isNum = (r: number, c: number) => model.getCellType(grid.sheet, r, c) === 1;
  const sheet = grid.sheet;
  const ref = (r1: number, c1: number, r2: number, c2: number) =>
    `${columnName(c1)}${r1}${r1 === r2 && c1 === c2 ? '' : `:${columnName(c2)}${r2}`}`;
  if (s.r1 !== s.r2 || s.c1 !== s.c2) {
    // Выделен диапазон: суммы под каждым столбцом (как в Excel). Если нижняя
    // строка выделения пустая — суммы пишутся в неё.
    const lastEmpty = Array.from({ length: s.c2 - s.c1 + 1 }, (_, i) => s.c1 + i)
      .every((c) => !model.getFormattedCellValue(sheet, s.r2, c));
    const target = lastEmpty && s.r2 > s.r1 ? s.r2 : s.r2 + 1;
    const bottom = lastEmpty && s.r2 > s.r1 ? s.r2 - 1 : s.r2;
    const fn = await sumOf(s.r1, s.c1, bottom, s.c2);
    if (!fn) return;
    const mark = model.undoMark();
    for (let c = s.c1; c <= s.c2; c++) model.setUserInput(sheet, target, c, `=${fn}${ref(s.r1, c, bottom, c)})`);
    model.mergeUndoSince(mark);
    grid.select(target, s.c1);
    grid.render();
    return;
  }
  // Одна ячейка: сумма чисел над ней, а если над ней пусто — слева.
  let top = s.row - 1;
  while (top >= 1 && isNum(top, s.column)) top--;
  if (top < s.row - 1) {
    const fn = await sumOf(top + 1, s.column, s.row - 1, s.column);
    if (fn) startEdit(`=${fn}${ref(top + 1, s.column, s.row - 1, s.column)})`);
    return;
  }
  let left = s.column - 1;
  while (left >= 1 && isNum(s.row, left)) left--;
  if (left < s.column - 1) {
    const fn = await sumOf(s.row, left + 1, s.row, s.column - 1);
    if (fn) startEdit(`=${fn}${ref(s.row, left + 1, s.row, s.column - 1)})`);
    return;
  }
  startEdit('=СУММ()');
}

async function newBook(): Promise<void> {
  if (isDesktop) { await desk.newWindow(); return; }
  if (doc.dirty && !(await ask('Текущая книга не сохранена. Создать новую? Несохранённые изменения пропадут.', 'Создать', 'Отмена'))) return;
  setModel(newWorkbook(localeId()), desk.newDoc());
}

initBackstage({
  docInfo: () => ({ title: doc.title, path: doc.path, dirty: doc.dirty }),
  recent: () => { refreshShared(); return settings.recent; },
  pinned: () => { refreshShared(); return settings.pinned; },
  pin: desk.pin,
  unpin: desk.unpin,
  pinFile: desk.pinFile,
  pinFolder: desk.pinFolder,
  openFromFolder: (d) => void desk.openFromFolder(d),
  newBook: () => void newBook(),
  open: () => void desk.openDialog(),
  openPath: (p) => void desk.openPath(p),
  save: () => void desk.save(),
  saveAs: () => void desk.saveAs(),
  close: () => void desk.closeBook(),
  applySettings: () => {
    model.setLocale(localeId());
    model.setRecognizeDates(settings.recognizeDates);
    newBookFont.name = settings.defaultFont;
    newBookFont.size = settings.defaultFontSize;
    showScope(); syncUndoState(); boltApply();
    grid.render(); updateFormulaBar(); updateStatus(); refreshRibbon(); syncNumberFormat();
  },
  recoveryFolder: () => desk.recoveryFolder(),
  chooseRecoveryFolder: () => desk.chooseRecoveryFolder(),
  printPreview: (el, opts) => renderPreview(el, model, grid.sheet, opts, grid.sel, doc.title),
  printArea: () => {
    const a = printAreaOf(model, grid.sheet);
    return a ? `${columnName(a.c1)}${a.r1}:${columnName(a.c2)}${a.r2}` : '';
  },
  setPrintArea: (clear) => {
    const s = grid.sel;
    try { model.setPrintArea(grid.sheet, clear ? [] : [s.r1, s.c1, Math.min(s.r2, 1_048_576), Math.min(s.c2, 16_384)]); } catch (e) { showToast(String(e)); }
  },
  printTitles: () => {
    const t = printTitles(model, grid.sheet);
    return { rows: t[0] ? (t[0] === t[1] ? String(t[0]) : `${t[0]}:${t[1]}`) : '', cols: t[2] ? (t[2] === t[3] ? columnName(t[2]) : `${columnName(t[2])}:${columnName(t[3])}`) : '' };
  },
  setPrintTitles: (rows, cols) => {
    const r = rows.trim().replace(/\$/g, '') ? /^(\d+)(?::(\d+))?$/.exec(rows.trim().replace(/\$/g, '')) : [];
    const c = cols.trim().replace(/\$/g, '') ? /^([A-Za-z]{1,3})(?::([A-Za-z]{1,3}))?$/.exec(cols.trim().replace(/\$/g, '')) : [];
    if (!r) return 'Сквозные строки: укажите номера, например 1:3.';
    if (!c) return 'Сквозные столбцы: укажите буквы, например A:B.';
    const r1 = r[1] ? Number(r[1]) : 0, r2 = r[1] ? Number(r[2] ?? r[1]) : 0;
    const c1 = c[1] ? columnNumber(c[1].toUpperCase()) : 0, c2 = c[1] ? columnNumber((c[2] ?? c[1]).toUpperCase()) : 0;
    if ((r1 && (r2 < r1 || r2 > 1_048_576)) || (c1 && (c2 < c1 || c2 > 16_384))) return 'Диапазон указан неверно: начало должно быть не больше конца.';
    try { model.setPrintTitles(grid.sheet, [r1, r2, c1, c2]); } catch (e) { return String(e); }
    return '';
  },
  showChangeLog: () => showLog(model, changesHost),
  printOptions: () => { try { return fromSaved(model.getPageSetup(grid.sheet)); } catch { return { ...DEFAULT_PRINT }; } },
  savePrintOptions: (opts) => { try { model.setPageSetup(grid.sheet, toSaved(opts)); } catch { /* старый движок */ } },
  print: (opts) => {
    try { printSheet(model, grid.sheet, opts, grid.sel, doc.title); } catch (e) { showToast(String((e as Error).message ?? e)); }
  },
});
void hideBackstage;

if (import.meta.env.DEV) Object.assign((window as unknown as { __ens: object }).__ens, { example: (fn: string) => createExampleSheet(exampleFor(fn)!) });

if (location.protocol === 'file:') {
  // Версия одним файлом для браузера: сохранять на место браузер не умеет.
  showToast('ENS-Table в браузере: «Сохранить» скачивает книгу в папку «Загрузки». Восстановление после сбоя — только в настольной версии.');
}

await desk.start({
  model: () => model,
  setModel,
  doc: () => doc,
  onDocChanged: syncDocTitle,
  toast: showToast,
  goTo: goToArea,
  refresh: () => { grid.render(); updateFormulaBar(); updateStatus(); },
  snapshotNote: (off) => {
    const el = $('status-note');
    if (off && el.hidden) showToast(BIG_BOOK_NOTE);
    el.hidden = !off;
    el.textContent = off ? 'Запасная копия xlsx отключена (большая книга)' : '';
    el.title = BIG_BOOK_HINT;
  },
  currentSheet: () => grid.sheet,
});
// Новая книга, открытая ради переноса листов из другой: просим их.
claimSheets();
