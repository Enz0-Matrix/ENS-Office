// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: «Word» для макросов без Word. Только то, чем заполняют приказы и списки: открыть шаблон
// `.docx` или `.doc`, читать и менять абзацы, сохранить копию в `.docx`. Внешние программы не запускаются, чтение и запись
// идут через разрешения на файлы, исходный шаблон не перезаписывается.

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { docToDocx, isDoc } from './doc-to-docx.ts';
import { insertAfter, paragraphs, setParagraph, textOf } from './docx-paragraphs.ts';
import type { Request } from '../../../shared/src/vba/interpreter.ts';
import { VbaError, VbaObject, toNumber, toText, type Value } from '../../../shared/src/vba/values.ts';

export interface WordHost {
  /** Поручить исполнителю действие с файлом после текущего вызова. */
  request(r: Request): void;
  /** Сообщить пользователю (макрос может проглотить ошибку). */
  notify(text: string): void;
  bookPath: string;
  decimal: string;
}

const MAIN = 'word/document.xml';
const MAX_UNPACKED = 60_000_000;
const unsupported = (what: string): never => { throw new VbaError(438, `Пока не поддерживается в документах: ${what}`); };

/** Макросы пишут пути по-Windows; на других системах разделитель меняем. */
export const nativePath = (path: string, bookPath: string): string => (bookPath.includes('/') ? path.replace(/\\/g, '/') : path);

/** Куда сохраняется копия: всегда `.docx` (в старый `.doc` мы не пишем). */
export function documentPath(path: string, bookPath: string): string {
  const native = nativePath(path, bookPath);
  return native.replace(/\.(doc|dot|dotx|rtf)$/i, '.docx').replace(/^(?!.*\.docx$)(.*)$/i, '$1.docx');
}
const same = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

class DocumentObj extends VbaObject {
  readonly vbaType = 'Document';
  private host: WordHost;
  private template: string;
  private target = '';
  private files: Record<string, Uint8Array> | null = null;
  private xml = '';

  constructor(host: WordHost, template: string) {
    super();
    this.host = host;
    this.template = nativePath(template, host.bookPath);
    host.request({
      type: 'file', op: 'load', path: this.template,
      deliver: (bytes) => this.load(bytes),
      failed: (code) => host.notify(code === 429 ? 'Шаблоны документов читаются только в программе, не в браузерной версии.'
        : code === 70 ? `Доступ к шаблону «${this.template}» не разрешён.`
          : `Шаблон «${this.template}» не открыт: проверьте, что файл есть и это документ Word.`),
    });
  }

  private load(bytes: Uint8Array): void {
    // Старый формат превращаем в .docx в памяти; исходный файл не трогаем.
    const old = isDoc(bytes);
    if (old) this.host.notify('Шаблон в старом формате .doc: копия будет сохранена в .docx, часть оформления (стили, таблицы, картинки) может потеряться.');
    let size = 0;
    const files = unzipSync(old ? docToDocx(bytes) : bytes, { filter: (f) => { size += f.originalSize; if (size > MAX_UNPACKED) throw new Error('документ слишком велик'); return true; } });
    if (!files[MAIN]) throw new Error('это не документ .docx');
    this.files = files;
    this.xml = strFromU8(files[MAIN]);
  }

  private ready(): string {
    if (!this.files) throw new VbaError(5, 'Документ не открыт');
    return this.xml;
  }

  count(): number { return paragraphs(this.ready()).length; }
  private at(n: number): number {
    if (!(n >= 1 && n <= this.count())) throw new VbaError(5941, `В документе нет абзаца ${n}`);
    return n - 1;
  }
  text(n: number): string { const at = paragraphs(this.ready())[this.at(n)]; return `${textOf(this.xml.slice(at.start, at.end))}\r`; }
  setText(n: number, text: string): void { const i = this.at(n); this.xml = setParagraph(this.xml, i, text); }
  insert(n: number, text: string): void { const i = this.at(n); this.xml = insertAfter(this.xml, i, text); }

  private write(): void {
    this.ready();
    const path = this.target;
    const bytes = zipSync({ ...this.files!, [MAIN]: strToU8(this.xml) });
    this.host.request({ type: 'file', op: 'write', path, bytes, done: () => this.host.notify(`Документ сохранён: ${path}. Откройте его в ENS-Text.`) });
  }

  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case 'paragraphs': {
        const all = new ParagraphsObj(this);
        return args.length ? all.get('item', args) : all;
      }
      case 'saveas': case 'saveas2': {
        const path = documentPath(toText(args[0] ?? named.get('filename') ?? '', { decimal: this.host.decimal }), this.host.bookPath);
        if (path === '.docx') throw new VbaError(5, 'Не задано имя файла');
        if (same(path, this.template)) throw new VbaError(70, 'Шаблон не перезаписывается: задайте другое имя копии');
        this.target = path;
        this.write();
        return undefined;
      }
      case 'save':
        if (!this.target) throw new VbaError(70, 'Шаблон не перезаписывается: сначала SaveAs с новым именем');
        this.write();
        return undefined;
      case 'close': case 'activate': return undefined;
      default: return unsupported(`Document.${name}`);
    }
  }
}

class ParagraphsObj extends VbaObject {
  readonly vbaType = 'Paragraphs';
  private doc: DocumentObj;
  constructor(doc: DocumentObj) { super(); this.doc = doc; }
  get(name: string, args: Value[]): Value {
    if (name === 'count') return this.doc.count();
    if ((name === '' || name === 'item') && args.length) return new ParagraphObj(this.doc, Math.trunc(toNumber(args[0], { decimal: '.' })));
    return unsupported(`Paragraphs.${name}`);
  }
}

/** Абзац и его `Range`: у нас это один объект. */
class ParagraphObj extends VbaObject {
  readonly vbaType = 'Paragraph';
  private doc: DocumentObj;
  private n: number;
  constructor(doc: DocumentObj, n: number) { super(); this.doc = doc; this.n = n; }
  get(name: string, args: Value[]): Value {
    switch (name) {
      case 'range': return this;
      case '': case 'text': return this.doc.text(this.n);
      case 'insertafter': this.doc.insert(this.n, toText(args[0] ?? '', { decimal: ',' })); return undefined;
      default: return unsupported(`Paragraph.${name}`);
    }
  }
  set(name: string, args: Value[], value: Value): void {
    if (name === 'text' || name === '') { this.doc.setText(this.n, toText(value ?? '', { decimal: ',' })); return; }
    super.set(name, args, value);
  }
}

class DocumentsObj extends VbaObject {
  readonly vbaType = 'Documents';
  private host: WordHost;
  constructor(host: WordHost) { super(); this.host = host; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name !== 'open') return unsupported(`Documents.${name}`);
    return new DocumentObj(this.host, toText(args[0] ?? named.get('filename') ?? '', { decimal: this.host.decimal }));
  }
}

export class WordObj extends VbaObject {
  readonly vbaType = 'Application';
  private host: WordHost;
  private visible = false;
  constructor(host: WordHost) { super(); this.host = host; }
  get(name: string): Value {
    if (name === 'documents') return new DocumentsObj(this.host);
    if (name === 'visible') return this.visible;
    if (name === 'quit' || name === 'activate') return undefined;
    return unsupported(`Word.${name}`);
  }
  set(name: string, args: Value[], value: Value): void {
    if (name === 'visible' || name === 'displayalerts' || name === 'screenupdating') { if (name === 'visible') this.visible = !!value; return; }
    super.set(name, args, value);
  }
}
