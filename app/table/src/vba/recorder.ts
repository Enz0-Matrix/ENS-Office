// SPDX-License-Identifier: AGPL-3.0-or-later
// «Запись макроса» как в Excel (ADR-039): действия пользователя превращаются в код VBA. Перехватываются
// вызовы движка, меняющие книгу; то, что записать нельзя (диаграммы, картинки, фильтры), отмечается
// комментарием, а не пропускается молча.
import type { Area, Model } from '../engine.ts';
import { colLetters } from './excel.ts';

export interface RecorderOptions {
  name: string;
  /** Буква сочетания клавиш: строчная Ctrl, заглавная Ctrl+Shift. */
  hotkey?: string;
  relative: boolean;
  /** Лист и активная ячейка на начало записи. */
  start: { sheet: number; row: number; column: number };
  /** Не записывать то, что делает сам макрос. */
  muted?: () => boolean;
}

/** Вызовы, которые не записываются, но пользователь должен о них знать. */
const NOT_RECORDED: Record<string, string> = {
  setCharts: 'диаграммы', setShapes: 'фигуры', addImage: 'рисунки', deleteImage: 'рисунки', placeImage: 'рисунки',
  setConditionalFormatting: 'условное форматирование', addConditionalFormatting: 'условное форматирование', updateConditionalFormatting: 'условное форматирование',
  deleteConditionalFormatting: 'условное форматирование', setAutoFilter: 'фильтр', setFilterCriteria: 'фильтр', setValidations: 'проверку данных',
  setComment: 'примечание', setCellLink: 'гиперссылку', setRichText: 'оформление части текста', pasteCsvText: 'вставку текста из буфера',
  pasteValueTexts: 'вставку из другой книги', pasteFromOtherBook: 'вставку из другой книги', autoFillRows: 'автозаполнение', autoFillColumns: 'автозаполнение',
  setFrozenRowsCount: 'закрепление областей', setFrozenColumnsCount: 'закрепление областей', setPageSetup: 'параметры страницы',
};

const q = (s: string): string => `"${s.replace(/"/g, '""').replace(/\r?\n/g, '" & vbLf & "')}"`;
const rgb = (hex: string): string => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  return m ? `RGB(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)})` : '0';
};
const isTrue = (v: string) => v === 'true';

export class Recorder {
  private lines: string[] = [];
  private restore: (() => void)[] = [];
  private sheet: number;
  private readonly model: Model;
  private readonly opts: RecorderOptions;
  /** Точка отсчёта для относительных ссылок: левый верх последней записанной цели. */
  private base: { row: number; column: number };

  constructor(model: Model, opts: RecorderOptions) {
    this.model = model;
    this.opts = opts;
    this.sheet = opts.start.sheet;
    this.base = { row: opts.start.row, column: opts.start.column };
    this.hook();
  }

  private sheetName(i: number): string { return this.model.getWorksheetsProperties()[i]?.name ?? `Лист${i + 1}`; }

  private emit(line: string): void { this.lines.push(line); }

  private onSheet(i: number): void {
    if (i === this.sheet) return;
    this.sheet = i;
    this.emit(`Sheets(${q(this.sheetName(i))}).Select`);
  }

  /** Выражение диапазона (A1 или относительно активной ячейки). */
  private range(r1: number, c1: number, r2: number, c2: number): string {
    const addr = (r: number, c: number) => `${colLetters(c)}${r}`;
    if (!this.opts.relative) return `Range(${q(r1 === r2 && c1 === c2 ? addr(r1, c1) : `${addr(r1, c1)}:${addr(r2, c2)}`)})`;
    const dr = r1 - this.base.row;
    const dc = c1 - this.base.column;
    this.base = { row: r1, column: c1 };
    const size = r1 === r2 && c1 === c2 ? '' : `.Resize(${r2 - r1 + 1}, ${c2 - c1 + 1})`;
    // Смещение считается от активной ячейки: после действия она переходит в начало диапазона.
    this.emit(`ActiveCell.Offset(${dr}, ${dc}).Range("A1").Select`);
    return `ActiveCell${size}`;
  }

  private area(a: Area): string {
    this.onSheet(a.sheet);
    return this.range(a.row, a.column, a.row + a.height - 1, a.column + a.width - 1);
  }

  private cellValue(sheet: number, row: number, column: number, input: string): void {
    this.onSheet(sheet);
    const target = this.range(row, column, row, column);
    if (input === '') { this.emit(`${target}.ClearContents`); return; }
    const english = this.model.formulaEnglish?.(sheet, row, column, this.opts.relative);
    if (english) { this.emit(`${target}.${this.opts.relative ? 'FormulaR1C1' : 'Formula'} = ${q(english)}`); return; }
    const type = this.model.getCellType(sheet, row, column);
    if (type === 1) {
      const n = this.model.getRangeNumbers(sheet, row, column, row, column)[0];
      if (!Number.isNaN(n)) {
        // Даты и проценты записываются так, как их ввели: Excel поймёт их тем же способом.
        const plain = /^-?\d+([.,]\d+)?$/.test(input.trim());
        this.emit(`${target}.Value = ${plain ? String(n) : q(input)}`);
        return;
      }
    }
    if (type === 4) { this.emit(`${target}.Value = ${this.model.getRangeNumbers(sheet, row, column, row, column)[0] === 0 || /^(false|ложь)$/i.test(input) ? 'False' : 'True'}`); return; }
    this.emit(`${target}.Value = ${q(input)}`);
  }

  private style(a: Area, path: string, value: string): void {
    const t = this.area(a);
    switch (path) {
      case 'font.b': this.emit(`${t}.Font.Bold = ${isTrue(value) ? 'True' : 'False'}`); break;
      case 'font.i': this.emit(`${t}.Font.Italic = ${isTrue(value) ? 'True' : 'False'}`); break;
      case 'font.u': this.emit(`${t}.Font.Underline = ${isTrue(value) ? 'True' : 'False'}`); break;
      case 'font.strike': this.emit(`${t}.Font.Strikethrough = ${isTrue(value) ? 'True' : 'False'}`); break;
      case 'font.name': this.emit(`${t}.Font.Name = ${q(value)}`); break;
      case 'font.color': this.emit(`${t}.Font.Color = ${rgb(value)}`); break;
      case 'font.size_delta': this.emit(`${t}.Font.Size = ${this.model.getCellStyle(a.sheet, a.row, a.column).style.font.sz}`); break;
      case 'fill.color': case 'fill.fg_color': case 'fill.bg_color':
        this.emit(value ? `${t}.Interior.Color = ${rgb(value)}` : `${t}.Interior.Pattern = xlNone`); break;
      case 'num_fmt': this.emit(`${t}.NumberFormat = ${q(value === 'general' ? 'General' : value)}`); break;
      case 'alignment.horizontal': this.emit(`${t}.HorizontalAlignment = ${value === 'center' ? 'xlCenter' : value === 'left' ? 'xlLeft' : value === 'right' ? 'xlRight' : '1'}`); break;
      case 'alignment.vertical': this.emit(`${t}.VerticalAlignment = ${value === 'center' ? 'xlCenter' : value === 'top' ? 'xlTop' : 'xlBottom'}`); break;
      case 'alignment.wrap_text': this.emit(`${t}.WrapText = ${isTrue(value) ? 'True' : 'False'}`); break;
      default: this.emit(`' Не записано: изменение оформления (${path})`);
    }
  }

  private rows(sheet: number, row: number, count: number, action: string): void {
    this.onSheet(sheet);
    this.emit(`Rows(${q(`${row}:${row + count - 1}`)}).${action}`);
  }

  private columns(sheet: number, column: number, count: number, action: string): void {
    this.onSheet(sheet);
    this.emit(`Columns(${q(`${colLetters(column)}:${colLetters(column + count - 1)}`)}).${action}`);
  }

  /** Записать вызов движка (после его успешного выполнения). */
  private record(method: string, args: unknown[]): void {
    const n = args as number[];
    const s = args as string[];
    switch (method) {
      case 'setUserInput': this.cellValue(n[0], n[1], n[2], s[3]); break;
      case 'rangeClearContents': this.onSheet(n[0]); this.emit(`${this.range(n[1], n[2], n[3], n[4])}.ClearContents`); break;
      case 'updateRangeStyle': this.style(args[0] as Area, s[1], s[2]); break;
      case 'setAreaWithBorder': { const b = args[1] as { type: string }; this.emit(`${this.area(args[0] as Area)}.Borders.LineStyle = ${b.type === 'None' ? 'xlNone' : 'xlContinuous'}`); break; }
      case 'mergeCells': case 'mergeCellsCenter': this.emit(`${this.area(args[0] as Area)}.Merge`); break;
      case 'unmergeCells': this.emit(`${this.area(args[0] as Area)}.UnMerge`); break;
      case 'insertRows': this.rows(n[0], n[1], n[2], 'Insert'); break;
      case 'deleteRows': this.rows(n[0], n[1], n[2], 'Delete'); break;
      case 'insertColumns': this.columns(n[0], n[1], n[2], 'Insert'); break;
      case 'deleteColumns': this.columns(n[0], n[1], n[2], 'Delete'); break;
      case 'setColumnsWidth': this.columns(n[0], n[1], n[2] - n[1] + 1, `ColumnWidth = ${Math.round(((n[3] - 5) / 7) * 100) / 100}`); break;
      case 'setRowsHeight': this.rows(n[0], n[1], n[2] - n[1] + 1, `RowHeight = ${Math.round(n[3] * 0.75 * 100) / 100}`); break;
      case 'setRowsHidden': this.rows(n[0], n[1], n[2] - n[1] + 1, `Hidden = ${args[3] ? 'True' : 'False'}`); break;
      case 'setColumnsHidden': this.columns(n[0], n[1], n[2] - n[1] + 1, `Hidden = ${args[3] ? 'True' : 'False'}`); break;
      case 'sortRange': {
        const a = args[0] as Area;
        this.onSheet(a.sheet);
        this.emit(`${this.range(a.row, a.column, a.row + a.height - 1, a.column + a.width - 1)}.Sort Key1:=Range(${q(`${colLetters(n[1])}${a.row}`)}), Order1:=${args[2] ? 'xlDescending' : 'xlAscending'}, Header:=xlNo`);
        break;
      }
      case 'pasteFromClipboard': {
        const src = n[0];
        const [r1, c1, r2, c2] = args[1] as [number, number, number, number];
        const cut = !!args[3];
        const from = `${src === this.sheet ? '' : `Sheets(${q(this.sheetName(src))}).`}Range(${q(`${colLetters(c1)}${r1}:${colLetters(c2)}${r2}`)})`;
        this.emit(`${from}.${cut ? 'Cut' : 'Copy'}`);
        this.emit('ActiveSheet.Paste');
        break;
      }
      // Движок добавляет лист в конец: так же и в записи.
      case 'newSheet': this.emit('Sheets.Add After:=Sheets(Sheets.Count)'); this.sheet = -1; break;
      case 'renameSheet': this.emit(`Sheets(${n[0] + 1}).Name = ${q(s[1])}`); break;
      default:
        if (NOT_RECORDED[method]) this.emit(`' Не записано: ${NOT_RECORDED[method]}`);
    }
  }

  private hook(): void {
    const bag = this.model as unknown as Record<string, (...args: unknown[]) => unknown>;
    const methods = ['setUserInput', 'rangeClearContents', 'updateRangeStyle', 'setAreaWithBorder', 'mergeCells', 'mergeCellsCenter', 'unmergeCells',
      'insertRows', 'deleteRows', 'insertColumns', 'deleteColumns', 'setColumnsWidth', 'setRowsHeight', 'setRowsHidden', 'setColumnsHidden',
      'sortRange', 'pasteFromClipboard', 'newSheet', 'renameSheet', ...Object.keys(NOT_RECORDED)];
    for (const method of methods) {
      const original = bag[method];
      if (typeof original !== 'function') continue;
      const own = Object.prototype.hasOwnProperty.call(bag, method) ? original : null;
      const wrapper = (...args: unknown[]) => {
        const result = original.apply(this.model, args);
        if (!this.opts.muted?.()) this.record(method, args);
        return result;
      };
      bag[method] = wrapper;
      this.restore.push(() => {
        // Снять только свою обёртку; если поверх неё надели другую, она остаётся и зовёт эту (уже молчащую).
        if (bag[method] === wrapper) { if (own) bag[method] = own; else delete bag[method]; }
      });
    }
  }

  private stopped = false;

  /** Закончить запись и получить исходный текст модуля с одной процедурой. */
  stop(): string {
    if (!this.stopped) {
      this.stopped = true;
      this.opts.muted = () => true;
      this.restore.reverse().forEach((f) => f());
    }
    const body = this.lines.length ? this.lines.map((l) => `    ${l}`).join('\n') : "    ' Действий не записано";
    const key = this.opts.hotkey ? `Attribute ${this.opts.name}.VB_ProcData.VB_Invoke_Func = "${this.opts.hotkey}\\n14"\n` : '';
    return `Sub ${this.opts.name}()\n${key}'\n' Записано в ENS-Table\n'\n${body}\nEnd Sub\n`;
  }
}

/** Годится ли имя макроса: как в VBA, буква в начале, без пробелов и знаков. */
export const validMacroName = (name: string): boolean => /^\p{L}[\p{L}\p{N}_]{0,254}$/u.test(name);
