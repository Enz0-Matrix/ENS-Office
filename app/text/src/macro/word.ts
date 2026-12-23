// SPDX-License-Identifier: AGPL-3.0-or-later
// Объектная модель Word для макросов (ADR-039, docs/text-macros-plan.md, этап 2). Word не запускается: макрос правит
// копии документов (ProseMirror Transform), а приложение применяет результат одной правкой (один Ctrl+Z).
// Вставка файла идёт через разрешения вызывающего: модель сама диска не читает.
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { AsyncObj, type FolderRequest, type Io } from '../../../shared/src/vba/fso';
import { VbaError, VbaObject, toNumber, toText, type Value } from '../../../shared/src/vba/values';
import { schema } from '../schema';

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

const emptyParagraph = () => schema.nodes.paragraph.create();

export class Session {
  readonly docs: WordDoc[] = [];
  active: WordDoc;
  selection = { from: 1, to: 1 };
  private env: WordEnv;
  constructor(current: PMNode, env: WordEnv) {
    this.env = env;
    this.active = { tr: new Transform(current), isNew: false, name: '' };
    this.docs.push(this.active);
  }

  add(): WordDoc {
    const d: WordDoc = { tr: new Transform(schema.nodes.doc.create(null, [emptyParagraph()])), isNew: true, name: `Документ${this.docs.length + 1}` };
    this.docs.push(d);
    this.active = d;
    this.selection = { from: 1, to: 1 };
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
      case 'insertparagraphafter': { const { to } = this.pos(); this.s.insertText(this.d, this.insertAt(to), '\n'); return undefined; }
      case 'insertparagraphbefore': { const { from } = this.pos(); this.s.insertText(this.d, this.insertAt(from), '\n'); return undefined; }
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
      case 'find': return unsupported('поиск и замена (следующий этап)');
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

class SelectionObj extends VbaObject {
  readonly vbaType = 'Selection';
  private s: Session;
  constructor(s: Session) { super(); this.s = s; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name === 'homekey' || name === 'endkey') {
      const unit = num(args[0] ?? named.get('unit'), 5);
      if (unit !== 6) return unsupported('перемещение курсора, кроме начала и конца документа (wdStory)');
      const p = name === 'homekey' ? 1 : this.s.end(this.s.active);
      this.s.selection = { from: p, to: p };
      return undefined;
    }
    return unsupported(`Selection.${name}`);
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
