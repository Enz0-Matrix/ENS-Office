// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: `Worksheet.PageSetup` из макроса. Пишет те же параметры листа, что и окно печати (`print.ts`),
// и область печати. Что лист сохранить не может, честно не поддерживается.

import { fromSaved, toSaved, type Paper, type PrintOptions } from '../print-options.ts';
import { VbaError, VbaObject, toBool, toNumber, toText, type Value } from '../../../shared/src/vba/values.ts';
import type { ExcelContext } from './excel.ts';

const PAPER: Record<number, Paper> = { 1: 'Letter', 8: 'A3', 9: 'A4', 11: 'A5' };
const POINTS_PER_MM = 72 / 25.4;
const MARGIN: Record<string, number> = { topmargin: 0, rightmargin: 1, bottommargin: 2, leftmargin: 3 };
const SECTION: Record<string, ['header' | 'footer', 'L' | 'C' | 'R']> = {
  leftheader: ['header', 'L'], centerheader: ['header', 'C'], rightheader: ['header', 'R'],
  leftfooter: ['footer', 'L'], centerfooter: ['footer', 'C'], rightfooter: ['footer', 'R'],
};

const unsupported = (what: string): never => { throw new VbaError(438, `Пока не поддерживается: PageSetup.${what}`); };

/** «&LА&CБ» → части; текст без кода раздела считается центральным. */
export function sections(text: string): Record<'L' | 'C' | 'R', string> {
  const out = { L: '', C: '', R: '' };
  let current: 'L' | 'C' | 'R' = 'C';
  for (const part of text.split(/(&&|&[LCR])/)) {
    if (/^&[LCR]$/.test(part)) current = part[1] as 'L' | 'C' | 'R';
    else out[current] += part;
  }
  return out;
}

const joined = (s: Record<'L' | 'C' | 'R', string>): string => (['L', 'C', 'R'] as const).map((k) => (s[k] ? `&${k}${s[k]}` : '')).join('');

export class PageSetupObj extends VbaObject {
  readonly vbaType = 'PageSetup';
  private ctx: ExcelContext;
  private sheet: number;
  /** `Zoom = False`: дальше размер задают FitToPagesWide и FitToPagesTall. */
  private fitting: { wide: boolean; tall: boolean };
  constructor(ctx: ExcelContext, sheet: number) {
    super();
    this.ctx = ctx;
    this.sheet = sheet;
    const fit = this.read().fit;
    this.fitting = { wide: fit !== 'none', tall: fit === 'page' };
  }

  private read(): PrintOptions { return fromSaved(this.ctx.model.getPageSetup(this.sheet)); }
  private write(patch: Partial<PrintOptions>): void {
    this.ctx.model.setPageSetup(this.sheet, toSaved({ ...this.read(), ...patch }));
    this.ctx.changed();
  }
  private fit(): void { this.write({ fit: this.fitting.wide ? (this.fitting.tall ? 'page' : 'width') : 'none' }); }

  get(name: string): Value {
    const o = this.read();
    if (name in MARGIN) return Math.round((o.margins === 'custom' ? o.marginMm : fromMargins(o))[MARGIN[name]] * POINTS_PER_MM * 100) / 100;
    if (name in SECTION) { const [kind, part] = SECTION[name]; return sections(o[kind])[part]; }
    switch (name) {
      case 'orientation': return o.landscape ? 2 : 1;
      case 'papersize': return Number(Object.keys(PAPER).find((k) => PAPER[Number(k)] === o.paper) ?? 9);
      case 'printgridlines': return o.gridlines;
      case 'centerhorizontally': return o.centerH;
      case 'zoom': return o.fit === 'none' ? 100 : false;
      case 'fittopageswide': return o.fit === 'none' ? false : 1;
      case 'fittopagestall': return o.fit === 'page' ? 1 : false;
      case 'printtitlerows': return o.repeatHeader ? '$1:$1' : '';
      case 'printarea': {
        const a = this.ctx.model.getPrintArea?.(this.sheet) ?? [];
        return a.length === 4 ? `$${letters(a[1])}$${a[0]}:$${letters(a[3])}$${a[2]}` : '';
      }
      default: return unsupported(name);
    }
  }

  set(name: string, _args: Value[], value: Value): void {
    const num = () => toNumber(value, this.ctx.locale);
    const str = () => toText(value, this.ctx.locale);
    const flag = () => toBool(value, this.ctx.locale);
    if (name in MARGIN) {
      const o = this.read();
      const marginMm = [...(o.margins === 'custom' ? o.marginMm : fromMargins(o))] as PrintOptions['marginMm'];
      marginMm[MARGIN[name]] = num() / POINTS_PER_MM;
      this.write({ margins: 'custom', marginMm });
      return;
    }
    if (name in SECTION) {
      const [kind, part] = SECTION[name];
      const all = sections(this.read()[kind]);
      all[part] = str();
      this.write({ [kind]: joined(all) });
      return;
    }
    switch (name) {
      case 'orientation': this.write({ landscape: num() === 2 }); return;
      case 'papersize': this.write({ paper: PAPER[num()] ?? unsupported(`PaperSize ${num()}`) }); return;
      case 'printgridlines': this.write({ gridlines: flag() }); return;
      case 'centerhorizontally': this.write({ centerH: flag() }); return;
      case 'zoom':
        if (value === false) return;
        if (num() !== 100) unsupported('Zoom, кроме 100 и False');
        this.fitting = { wide: false, tall: false };
        this.fit();
        return;
      case 'fittopageswide':
        if (value !== false && num() !== 1) unsupported('FitToPagesWide, кроме 1 и False');
        this.fitting.wide = value !== false;
        this.fit();
        return;
      case 'fittopagestall':
        if (value !== false && num() !== 1) unsupported('FitToPagesTall, кроме 1 и False');
        this.fitting.tall = value !== false;
        this.fit();
        return;
      case 'printtitlerows': {
        const text = str().replace(/\$/g, '');
        if (text !== '' && !/^1(:\d+)?$/.test(text)) unsupported('PrintTitleRows не с первой строки');
        this.write({ repeatHeader: text !== '' });
        return;
      }
      case 'printarea': {
        const text = str();
        if (!text) this.ctx.model.setPrintArea(this.sheet, []);
        else {
          const r = this.ctx.rect(this.sheet, text);
          this.ctx.model.setPrintArea(this.sheet, [r.r1, r.c1, r.r2, r.c2]);
        }
        this.ctx.changed();
        return;
      }
      default: unsupported(name);
    }
  }
}

const fromMargins = (o: PrintOptions): PrintOptions['marginMm'] => (o.margins === 'custom' ? o.marginMm
  : o.margins === 'narrow' ? [19, 6, 19, 6] : o.margins === 'wide' ? [25, 25, 25, 25] : [19, 18, 19, 18]);

const letters = (c: number): string => { let s = ''; for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
