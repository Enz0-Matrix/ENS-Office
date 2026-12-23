// SPDX-License-Identifier: AGPL-3.0-or-later
// Объектная модель Word для макросов (ADR-039, docs/text-macros-plan.md, этап 2). Word не запускается: макрос правит
// копии документов (ProseMirror Transform), а приложение применяет результат одной правкой (один Ctrl+Z).
// Вставка файла идёт через разрешения вызывающего: модель сама диска не читает.
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { AsyncObj, type FolderRequest, type Io } from '../../../shared/src/vba/fso';
import { VbaError, VbaObject, toBool, toNumber, toText, type Value } from '../../../shared/src/vba/values';
import { schema } from '../schema';
import { findAll, linearize, replaceMatch, replacement, toRegExp } from './find';

export interface WordDoc { tr: Transform; isNew: boolean; name: string }

/** Запросы, которых нет в общем ядре: выбор папки и байты файла. Отдаются вызывающему тем же путём, что и файловые. */
export type WordRequest =
  | { type: 'pickfolder'; title: string }
  | { type: 'readbytes'; path: string; deliver(bytes: Uint8Array): void };

export interface WordEnv {
  /** Разобрать файл (docx, doc, rtf, odt…) в блоки документа. */
  openBytes(bytes: Uint8Array, name: string): PMNode;
}

const unsupported = (what: string): never => { throw new VbaError(438, `Пока не поддерживается в документах: ${what}`); };
const LOC = { decimal: '.' };
const num = (v: Value | undefined, d: number) => (v === undefined ? d : toNumber(v, LOC));
const str = (v: Value | undefined) => (v === undefined ? '' : toText(v, LOC));
const bool = (v: Value | undefined) => v !== undefined && toBool(v, LOC);

const emptyParagraph = () => schema.nodes.paragraph.create();

export class Session {
  readonly docs: WordDoc[] = [];
  active: WordDoc;
  /** Выделение: такой же диапазон, как любой другой (Selection.Find и вставки работают с ним). */
  selection!: RangeObj;
  private env: WordEnv;
  constructor(current: PMNode, env: WordEnv) {
    this.env = env;
    this.active = { tr: new Transform(current), isNew: false, name: '' };
    this.docs.push(this.active);
    this.home(true);
  }

  /** Курсор в начало или конец активного документа. */
  home(start: boolean): void {
    const p = start ? 1 : this.end(this.active);
    this.selection = new RangeObj(this, this.active, { from: p, to: p });
  }

  add(): WordDoc {
    const d: WordDoc = { tr: new Transform(schema.nodes.doc.create(null, [emptyParagraph()])), isNew: true, name: `Документ${this.docs.length + 1}` };
    this.docs.push(d);
    this.active = d;
    this.home(true);
    return d;
  }

  /** Конец текста документа: внутри последнего абзаца (как «перед последним знаком абзаца» в Word). Добавляет абзац, если надо. */
  end(d: WordDoc): number {
    const last = d.tr.doc.lastChild;
    if (!last || !last.isTextblock) d.tr.insert(d.tr.doc.content.size, emptyParagraph());
    return d.tr.doc.content.size - 1;
  }

  /** Вставить текст с переводами строк в позицию внутри абзаца; возвращает позицию после вставленного. */
  insertText(d: WordDoc, pos: number, text: string): number {
    let p = pos;
    text.split(/\r\n|\r|\n/).forEach((part, i) => {
      if (i > 0) {
        d.tr.split(p);
        p += 2;
        const at = p - 1;
        const node = d.tr.doc.nodeAt(at);
        if (node?.attrs.pageBreakBefore) d.tr.setNodeMarkup(at, undefined, { ...node.attrs, pageBreakBefore: false });
      }
      if (part) { d.tr.replaceWith(p, p, schema.text(part, d.tr.doc.resolve(p).marks())); p += part.length; }
    });
    return p;
  }

  /** Разрыв страницы в позиции: следующий за ней текст начинается с новой страницы. */
  pageBreak(d: WordDoc, pos: number): void {
    const $p = d.tr.doc.resolve(pos);
    let at = $p.before($p.depth);
    if ($p.parent.content.size > 0) { d.tr.split(pos); at = pos + 1; }
    const node = d.tr.doc.nodeAt(at);
    if (!node || !('pageBreakBefore' in node.attrs)) return unsupported('разрыв страницы в этом месте');
    d.tr.setNodeMarkup(at, undefined, { ...node.attrs, pageBreakBefore: true });
  }

  /** Блоки вставляемого файла на место позиции: в конце документа пустой абзац заменяется ими и снова ставится после. */
  insertBlocks(d: WordDoc, pos: number, content: PMNode): void {
    const blocks: PMNode[] = [];
    content.forEach((b) => blocks.push(b));
    if (!blocks.length) return;
    const $p = d.tr.doc.resolve(pos);
    const para = $p.parent;
    if ($p.depth !== 1) return unsupported('вставка файла внутри таблицы или списка');
    const from = $p.before(1), to = $p.after(1);
    const atEnd = to === d.tr.doc.content.size;
    if (para.content.size === 0) {
      if (para.attrs.pageBreakBefore && 'pageBreakBefore' in blocks[0].attrs) blocks[0] = blocks[0].type.create({ ...blocks[0].attrs, pageBreakBefore: true }, blocks[0].content, blocks[0].marks);
      else if (para.attrs.pageBreakBefore) blocks.unshift(schema.nodes.paragraph.create({ pageBreakBefore: true }));
      d.tr.replaceWith(from, to, Fragment.from(atEnd ? [...blocks, emptyParagraph()] : blocks));
    } else {
      if ($p.parentOffset > 0 && $p.parentOffset < para.content.size) { d.tr.split(pos); d.tr.insert(pos + 1, Fragment.from(blocks)); }
      else if ($p.parentOffset === 0) d.tr.insert(from, Fragment.from(blocks));
      else d.tr.insert(to, Fragment.from(atEnd ? [...blocks, emptyParagraph()] : blocks));
    }
  }

  open(bytes: Uint8Array, path: string): PMNode { return this.env.openBytes(bytes, path); }
}

type Span = { from: number; to: number } | 'content' | 'end';

class RangeObj extends AsyncObj {
  readonly vbaType = 'Range';
  private s: Session;
  private d: WordDoc;
  private span: Span;
  private mapped: number;
  /** Найденное последним: повторный Execute продолжает после него. */
  private found: { from: number; to: number } | null = null;
  constructor(s: Session, d: WordDoc, span: Span) { super(); this.s = s; this.d = d; this.span = span; this.mapped = d.tr.mapping.maps.length; }

  /** Позиции диапазона сейчас (с учётом правок после его создания). */
  private pos(): { from: number; to: number } {
    if (this.span === 'content') return { from: 0, to: this.d.tr.doc.content.size };
    if (this.span === 'end') { const e = this.s.end(this.d); return { from: e, to: e }; }
    const map = this.d.tr.mapping.slice(this.mapped);
    return { from: map.map(this.span.from, -1), to: map.map(this.span.to, 1) };
  }
  private set_(from: number, to: number): void { this.span = { from, to }; this.mapped = this.d.tr.mapping.maps.length; }
  /** Позиция внутри абзаца, куда можно вставлять текст (край документа — конец последнего абзаца). */
  private insertAt(p: number): number {
    if (p >= this.d.tr.doc.content.size) return this.s.end(this.d);
    const $p = this.d.tr.doc.resolve(p);
    return $p.parent.isTextblock ? p : Math.min(p + 1, this.d.tr.doc.content.size - 1);
  }

  /** Find.Execute: искать в диапазоне (или от курсора к концу), найти — сделать диапазоном найденное; replace 2 — все. */
  execute(o: FindState, mode: number): boolean {
    const d = this.d;
    let { from, to } = this.pos();
    const again = this.found && this.found.from === from && this.found.to === to;
    if (this.span !== 'content') {
      if (again || from === to) { from = again ? to : from; to = d.tr.doc.content.size; }
    }
    const lin = linearize(d.tr.doc);
    const re = toRegExp(o);
    if (mode === 2) {
      const all = findAll(lin, re, this.span === 'content' || o.wrap === 1 ? 0 : from, this.span === 'content' || o.wrap === 1 ? d.tr.doc.content.size : to);
      for (let i = all.length - 1; i >= 0; i--) replaceMatch(d.tr, lin, all[i], replacement(o.replacement, all[i], o.wildcards), (p, t) => this.s.insertText(d, p, t));
      return all.length > 0;
    }
    let m = findAll(lin, re, from, to, 1)[0];
    if (!m && o.wrap === 1) m = findAll(lin, re, 0, d.tr.doc.content.size, 1)[0];
    if (!m) return false;
    const a = lin.map[m.index].from, b = lin.map[m.index + m[0].length - 1].to;
    if (mode === 1) {
      const text = replacement(o.replacement, m, o.wildcards);
      replaceMatch(d.tr, lin, m, text, (p, t) => this.s.insertText(d, p, t));
      this.set_(a, a + text.replace(/\r\n/g, '\r').length);
    } else this.set_(a, b);
    this.found = this.pos();
    return true;
  }

  *call(name: string, args: Value[], named: Map<string, Value>): Io<Value> {
    const arg = (i: number, key: string) => args[i] ?? named.get(key);
    switch (name) {
      case 'collapse': {
        const dir = num(arg(0, 'direction'), 1); // wdCollapseStart = 1, wdCollapseEnd = 0
        const { from, to } = this.pos();
        if (this.span === 'content' && dir === 0) this.span = 'end';
        else this.set_(dir === 0 ? to : from, dir === 0 ? to : from);
        return undefined;
      }
      case 'insertafter': {
        const text = str(arg(0, 'text'));
        const { from, to } = this.pos();
        const at = this.insertAt(to);
        const end = this.s.insertText(this.d, at, text);
        if (this.span !== 'content') this.set_(from, end);
        return undefined;
      }
      case 'insertbefore': {
        const text = str(arg(0, 'text'));
        const { from } = this.pos();
        this.s.insertText(this.d, this.insertAt(from), text);
        return undefined;
      }
      case 'insertparagraphafter': {
        const { from, to } = this.pos();
        const end = this.s.insertText(this.d, this.insertAt(to), '\n');
        if (this.span !== 'content') this.set_(from, end);
        return undefined;
      }
      case 'insertparagraphbefore': {
        const { from, to } = this.pos();
        const size = this.d.tr.doc.content.size;
        const at = this.insertAt(from);
        this.s.insertText(this.d, at, '\n');
        if (this.span !== 'content') this.set_(at, to + (this.d.tr.doc.content.size - size));
        return undefined;
      }
      case 'insertbreak': {
        const type = num(arg(0, 'type'), 7);
        if (type !== 7) return unsupported('разрыв, кроме разрыва страницы');
        const { to } = this.pos();
        this.s.pageBreak(this.d, this.insertAt(to));
        return undefined;
      }
      case 'insertfile': {
        const path = str(arg(0, 'filename'));
        const { to } = this.pos();
        let bytes: Uint8Array | null = null;
        const code = Number(yield ({ type: 'readbytes', path, deliver: (b: Uint8Array) => { bytes = b; } } as unknown as FolderRequest));
        if (code || !bytes) throw new VbaError(code || 53, `Файл не открыт: ${path}`);
        this.s.insertBlocks(this.d, this.insertAt(to), this.s.open(bytes, path));
        if (this.span !== 'content') { const e = this.s.end(this.d); this.set_(e, e); }
        return undefined;
      }
      case 'text': case '': { const { from, to } = this.pos(); return this.d.tr.doc.textBetween(from, to, '\r', '\n'); }
      case 'start': return this.pos().from;
      case 'end': return this.pos().to;
      case 'find': return new FindObj(this);
      default: return unsupported(`Range.${name}`);
    }
  }

  set(name: string, _args: Value[], value: Value): void {
    if (name === 'text' || name === '') {
      const { from, to } = this.pos();
      const a = this.insertAt(from), b = this.insertAt(to);
      if (b > a) this.d.tr.delete(a, b);
      this.s.insertText(this.d, a, str(value));
      return;
    }
    super.set(name, _args, value);
  }
}

class DocumentObj extends AsyncObj {
  readonly vbaType = 'Document';
  private s: Session;
  readonly doc: WordDoc;
  constructor(s: Session, d: WordDoc) { super(); this.s = s; this.doc = d; }
  *call(name: string): Io<Value> {
    switch (name) {
      case 'content': return new RangeObj(this.s, this.doc, 'content');
      case 'name': return this.doc.name;
      case 'activate': this.s.active = this.doc; return undefined;
      default: return unsupported(`Document.${name}`);
    }
  }
}

class DocumentsObj extends VbaObject {
  readonly vbaType = 'Documents';
  private s: Session;
  constructor(s: Session) { super(); this.s = s; }
  get(name: string): Value {
    if (name === 'add') return new DocumentObj(this.s, this.s.add());
    if (name === 'count') return this.s.docs.length;
    return unsupported(`Documents.${name}`);
  }
}

class SelectionObj extends AsyncObj {
  readonly vbaType = 'Selection';
  private s: Session;
  constructor(s: Session) { super(); this.s = s; }
  *call(name: string, args: Value[], named: Map<string, Value>): Io<Value> {
    if (name === 'homekey' || name === 'endkey') {
      if (num(args[0] ?? named.get('unit'), 5) !== 6) return unsupported('перемещение курсора, кроме начала и конца документа (wdStory)');
      this.s.home(name === 'homekey');
      return undefined;
    }
    return yield* this.s.selection.call(name, args, named);
  }
  set(name: string, args: Value[], value: Value): void { this.s.selection.set(name, args, value); }
}

interface FindState { text: string; replacement: string; wildcards: boolean; matchCase: boolean; wholeWord: boolean; wrap: number }

class ReplacementObj extends VbaObject {
  readonly vbaType = 'Replacement';
  private st: FindState;
  constructor(st: FindState) { super(); this.st = st; }
  get(name: string): Value {
    if (name === 'text' || name === '') return this.st.replacement;
    if (name === 'clearformatting') return undefined;
    return unsupported(`Replacement.${name}`);
  }
  set(name: string, args: Value[], value: Value): void {
    if (name === 'text' || name === '') { this.st.replacement = str(value); return; }
    super.set(name, args, value);
  }
}

class FindObj extends VbaObject {
  readonly vbaType = 'Find';
  private range: RangeObj;
  private st: FindState = { text: '', replacement: '', wildcards: false, matchCase: false, wholeWord: false, wrap: 0 };
  constructor(range: RangeObj) { super(); this.range = range; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case 'execute': {
        // Порядок позиционных параметров Word: FindText, MatchCase, MatchWholeWord, MatchWildcards, …, Wrap (8), ReplaceWith (10), Replace (11).
        const at = (i: number, key: string) => args[i] ?? named.get(key);
        const st = { ...this.st };
        if (at(0, 'findtext') !== undefined) st.text = str(at(0, 'findtext'));
        if (at(1, 'matchcase') !== undefined) st.matchCase = bool(at(1, 'matchcase'));
        if (at(2, 'matchwholeword') !== undefined) st.wholeWord = bool(at(2, 'matchwholeword'));
        if (at(3, 'matchwildcards') !== undefined) st.wildcards = bool(at(3, 'matchwildcards'));
        if (at(7, 'wrap') !== undefined) st.wrap = num(at(7, 'wrap'), 0);
        if (at(9, 'replacewith') !== undefined) st.replacement = str(at(9, 'replacewith'));
        return this.range.execute(st, num(at(10, 'replace'), 0));
      }
      case 'replacement': return new ReplacementObj(this.st);
      case 'text': return this.st.text;
      case 'clearformatting': return undefined;
      default: return unsupported(`Find.${name}`);
    }
  }
  set(name: string, args: Value[], value: Value): void {
    switch (name) {
      case 'text': this.st.text = str(value); return;
      case 'matchwildcards': this.st.wildcards = bool(value); return;
      case 'matchcase': this.st.matchCase = bool(value); return;
      case 'matchwholeword': this.st.wholeWord = bool(value); return;
      case 'wrap': this.st.wrap = num(value, 0); return;
      case 'forward': if (!bool(value)) unsupported('поиск назад'); return;
      case 'format': if (bool(value)) unsupported('поиск по оформлению'); return;
      case 'matchsoundslike': case 'matchallwordforms': if (bool(value)) unsupported(`Find.${name}`); return;
      default: super.set(name, args, value);
    }
  }
}

class FileDialogObj extends AsyncObj {
  readonly vbaType = 'FileDialog';
  private title = '';
  private picked = '';
  *call(name: string): Io<Value> {
    switch (name) {
      case 'show': {
        this.picked = String(yield ({ type: 'pickfolder', title: this.title } as unknown as FolderRequest));
        return this.picked ? -1 : 0;
      }
      case 'selecteditems': return new SelectedObj(this.picked);
      case 'title': return this.title;
      default: return unsupported(`FileDialog.${name}`);
    }
  }
  set(name: string, _args: Value[], value: Value): void {
    if (name === 'title') { this.title = str(value); return; }
    if (name === 'allowmultiselect' || name === 'initialfilename' || name === 'buttonname') return;
    super.set(name, _args, value);
  }
}

class SelectedObj extends VbaObject {
  readonly vbaType = 'FileDialogSelectedItems';
  private path: string;
  constructor(path: string) { super(); this.path = path; }
  get(name: string, args: Value[]): Value {
    if ((name === '' || name === 'item') && num(args[0], 1) === 1) return this.path;
    if (name === 'count') return this.path ? 1 : 0;
    return unsupported(`SelectedItems.${name}`);
  }
}

/** Настройки, которые макрос включает ради скорости: принимаются и ни на что не влияют. */
class SettingsObj extends VbaObject {
  readonly vbaType: string;
  private ignored: string[];
  private extra: (name: string, args: Value[], named: Map<string, Value>) => Value;
  constructor(type: string, ignored: string[], extra: SettingsObj['extra'] = (n) => unsupported(`${type}.${n}`)) {
    super();
    this.vbaType = type;
    this.ignored = ignored;
    this.extra = extra;
  }
  get(name: string, args: Value[], named: Map<string, Value>): Value { return this.ignored.includes(name) ? true : this.extra(name, args, named); }
  set(name: string, args: Value[], value: Value): void { if (!this.ignored.includes(name)) super.set(name, args, value); }
}

const CONSTANTS: Record<string, number> = {
  wdcollapsestart: 1, wdcollapseend: 0, wdpagebreak: 7, wdstory: 6, wdline: 5, wdfindstop: 0, wdfindcontinue: 1,
  wdreplacenone: 0, wdreplaceone: 1, wdreplaceall: 2, wdalertsnone: 0, wdalertsall: -1, msofiledialogfolderpicker: 4,
};

/** Имена Word, видимые макросу. */
export function wordGlobals(s: Session): (name: string) => ((args: Value[], named: Map<string, Value>) => Value) | undefined {
  const application = new SettingsObj('Application', ['screenupdating', 'displayalerts', 'enableevents'], (name, args, named) => {
    if (name === 'filedialog') {
      if (num(args[0] ?? named.get('dialogtype'), 4) !== 4) return unsupported('окно выбора, кроме выбора папки');
      return new FileDialogObj();
    }
    return unsupported(`Application.${name}`);
  });
  const options = new SettingsObj('Options', ['pagination', 'checkspellingasyoutype', 'checkgrammarasyoutype']);
  return (name) => {
    if (name === 'application') return () => application;
    if (name === 'options') return () => options;
    if (name === 'documents') return () => new DocumentsObj(s);
    if (name === 'activedocument') return () => new DocumentObj(s, s.active);
    if (name === 'selection') return () => new SelectionObj(s);
    if (name in CONSTANTS) return () => CONSTANTS[name];
    return undefined;
  };
}
