// SPDX-License-Identifier: AGPL-3.0-or-later
// Папки из макроса (ADR-039): маски Dir и безопасная часть Scripting.FileSystemObject. Само обращение
// к диску поручается вызывающему (FileRequest), он спрашивает разрешение. Удаления и переноса нет.
// Текстовые файлы: OpenTextFile и CreateTextFile, запись уходит на диск при Close или в конце макроса.
import { VbaDate, VbaError, VbaObject, toNumber, toText, type Value } from './values.ts';

export interface FolderEntry { name: string; dir: boolean; size: number; modified_ms: number }

export interface FolderRequest {
  type: 'file'; op: 'list' | 'folder' | 'stat' | 'exists' | 'mkdir' | 'read' | 'write-open'; path: string;
  entries?(list: FolderEntry[]): void;
}

/** Открытый текстовый файл (общий с оператором `Open`). */
export interface OpenFile { path: string; mode: 'input' | 'output' | 'append'; text: string; pos: number }

/** Что FSO нужно от исполнителя: учесть открытый на запись файл и записать его. */
export interface Streams {
  keep(file: OpenFile): () => Io<void>;
}

/** Обращение к диску: исполнитель отдаёт запрос и получает код ошибки VBA (0 — успех) или текст файла. */
export type Io<T> = Generator<FolderRequest, T, number | string>;

/** Объект, методам которого нужен диск: исполнитель вызывает `call` вместо `get`. */
export abstract class AsyncObj extends VbaObject {
  abstract call(name: string, args: Value[], named: Map<string, Value>): Io<Value>;
  get(name: string): Value { throw new VbaError(438, `${this.vbaType}: «${name}» здесь недоступно`); }
}

const sepOf = (path: string) => (path.includes('\\') ? '\\' : '/');
/** Без разделителя на конце; у корня диска и файловой системы он остаётся. */
export const trimSep = (path: string) => (/^([a-z]:)?[\\/]$/i.test(path) ? path : path.replace(/[\\/]+$/, ''));
export const joinPath = (folder: string, name: string) => (/[\\/]$/.test(folder) ? folder + name : folder + sepOf(folder) + name);
export const baseName = (path: string) => trimSep(path).replace(/^.*[\\/]/, '');
const parentName = (path: string) => {
  const s = trimSep(path);
  const at = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return at < 0 ? '' : s.slice(0, /^([a-z]:)?$/i.test(s.slice(0, at)) ? at + 1 : at);
};
/** Скрытые файлы и временные файлы Office: Excel их в перечне не показывает. */
export const visible = (e: FolderEntry) => !e.name.startsWith('.') && !e.name.startsWith('~$');

/** Маска с `*` и `?` без учёта регистра; «*.*» — все файлы, и без расширения тоже. */
export function maskTest(mask: string): (name: string) => boolean {
  if (mask === '' || mask === '*' || mask === '*.*') return () => true;
  const re = new RegExp(`^${mask.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return (name) => re.test(name);
}

export function* listFolder(path: string): Io<{ code: number; list: FolderEntry[] }> {
  let list: FolderEntry[] = [];
  const code = Number(yield { type: 'file', op: 'list', path, entries: (l) => { list = l; } });
  return { code, list: list.filter(visible) };
}

const failed = (code: number, path: string): never => {
  throw new VbaError(code, code === 70 ? `Нет доступа: ${path}` : code === 76 ? `Нет такой папки: ${path}` : undefined);
};

/** Дата изменения в местном времени, как число дат Excel. */
const date = (ms: number) => new VbaDate((ms - new Date(ms).getTimezoneOffset() * 60_000) / 86_400_000 + 25569);

class FileItem extends VbaObject {
  readonly vbaType = 'File';
  private path: string;
  private entry: FolderEntry;
  constructor(path: string, entry: FolderEntry) { super(); this.path = path; this.entry = entry; }
  get(name: string): Value {
    if (name === '' || name === 'path') return this.path;
    if (name === 'name') return this.entry.name;
    if (name === 'size') return this.entry.size;
    if (name === 'datelastmodified') return date(this.entry.modified_ms);
    if (name === 'parentfolder') return new FolderObj(parentName(this.path));
    throw new VbaError(438, `File: «${name}» не поддерживается (файл нельзя удалить или перенести макросом)`);
  }
}

class Items extends VbaObject {
  readonly vbaType: string;
  private items: VbaObject[];
  constructor(type: string, items: VbaObject[]) { super(); this.vbaType = type; this.items = items; }
  iterate(): Value[] { return this.items.slice(); }
  get(name: string, args: Value[]): Value {
    if (name === 'count') return this.items.length;
    if (name === 'item' || name === '') {
      const key = args[0];
      const found = typeof key === 'string'
        ? this.items.find((i) => baseName(i.get('path', [], new Map()) as string).toLowerCase() === key.toLowerCase())
        : this.items[toNumber(key, { decimal: '.' }) - 1];
      if (!found) throw new VbaError(9);
      return found;
    }
    throw new VbaError(438, `${this.vbaType}: «${name}» не поддерживается`);
  }
}

class TextStream extends AsyncObj {
  readonly vbaType = 'TextStream';
  private file: OpenFile;
  private loc: { decimal: string };
  private close: (() => Io<void>) | null;
  private closed = false;
  constructor(file: OpenFile, loc: { decimal: string }, close: (() => Io<void>) | null) { super(); this.file = file; this.loc = loc; this.close = close; }
  private rest(): string {
    if (this.closed || this.file.mode !== 'input') throw new VbaError(54, 'Файл не открыт для чтения');
    return this.file.text.slice(this.file.pos);
  }
  private line(): string {
    const rest = this.rest();
    if (!rest) throw new VbaError(62, 'Файл прочитан до конца');
    const at = /\r\n|\r|\n/.exec(rest);
    this.file.pos += at ? at.index + at[0].length : rest.length;
    return at ? rest.slice(0, at.index) : rest;
  }
  private write(text: string): void {
    if (this.closed || this.file.mode === 'input') throw new VbaError(54, 'Файл не открыт для записи');
    if (this.file.text.length + text.length > 20_000_000) throw new VbaError(7);
    this.file.text += text;
  }
  *call(name: string, args: Value[]): Io<Value> {
    const arg = () => (args[0] === undefined ? '' : toText(args[0], this.loc));
    if (name === 'atendofstream') return !this.rest();
    if (name === 'readline') return this.line();
    if (name === 'skipline') { this.line(); return undefined; }
    if (name === 'readall') { const all = this.rest(); this.file.pos = this.file.text.length; return all; }
    if (name === 'write') { this.write(arg()); return undefined; }
    if (name === 'writeline') { this.write(`${arg()}\r\n`); return undefined; }
    if (name === 'writeblanklines') { this.write('\r\n'.repeat(Math.min(10_000, Math.max(0, toNumber(args[0], this.loc))))); return undefined; }
    if (name === 'close') {
      if (!this.closed && this.close) yield* this.close();
      this.closed = true;
      return undefined;
    }
    throw new VbaError(438, `TextStream: «${name}» не поддерживается`);
  }
}

class FolderObj extends AsyncObj {
  readonly vbaType = 'Folder';
  private path: string;
  constructor(path: string) { super(); this.path = path; }
  get(name: string): Value {
    if (name === '' || name === 'path') return this.path;
    if (name === 'name') return baseName(this.path);
    return super.get(name);
  }
  *call(name: string, args: Value[]): Io<Value> {
    if (name === 'files' || name === 'subfolders') {
      const { code, list } = yield* listFolder(this.path);
      if (code) failed(code, this.path);
      const items = name === 'files'
        ? new Items('Files', list.filter((e) => !e.dir).map((e) => new FileItem(joinPath(this.path, e.name), e)))
        : new Items('Folders', list.filter((e) => e.dir).map((e) => new FolderObj(joinPath(this.path, e.name))));
      return args.length ? items.get('item', args) : items;
    }
    if (name === 'parentfolder') return new FolderObj(parentName(this.path));
    return this.get(name);
  }
}

export class FsoObj extends AsyncObj {
  readonly vbaType = 'FileSystemObject';
  private loc: { decimal: string };
  private streams: Streams;
  constructor(loc: { decimal: string }, streams: Streams) { super(); this.loc = loc; this.streams = streams; }
  /** 1 чтение, 2 запись заново, 8 дозапись. */
  private *open(path: string, mode: number, create: boolean, overwrite: boolean): Io<TextStream> {
    if (mode === 1) {
      const text = yield { type: 'file', op: 'read', path };
      // Нет файла, но разрешено создать: пустой поток.
      if (typeof text === 'number' && !(text === 53 && create)) failed(text, path);
      return new TextStream({ path, mode: 'input', text: typeof text === 'string' ? text : '', pos: 0 }, this.loc, null);
    }
    if (mode !== 2 && mode !== 8) throw new VbaError(5);
    if (!create || !overwrite) {
      const found = Number(yield { type: 'file', op: 'exists', path });
      if (found && found !== 53) failed(found, path);
      if (found === 53 && !create) failed(53, path);
      if (found === 0 && !overwrite) throw new VbaError(58, `Файл уже есть: ${path}`);
    }
    const code = Number(yield { type: 'file', op: 'write-open', path });
    if (code) failed(code, path);
    const file: OpenFile = { path, mode: mode === 8 ? 'append' : 'output', text: '', pos: 0 };
    return new TextStream(file, this.loc, this.streams.keep(file));
  }
  *call(name: string, args: Value[]): Io<Value> {
    const arg = (i: number) => {
      if (args[i] === undefined) throw new VbaError(449);
      return toText(args[i], this.loc);
    };
    if (name === 'buildpath') return joinPath(arg(0), arg(1));
    if (name === 'getfilename') return baseName(arg(0));
    if (name === 'getbasename') return baseName(arg(0)).replace(/\.[^.]*$/, '');
    if (name === 'getextensionname') return /\.([^.\\/]*)$/.exec(baseName(arg(0)))?.[1] ?? '';
    if (name === 'getparentfoldername') return parentName(arg(0));
    if (name === 'fileexists' || name === 'folderexists') {
      const path = arg(0);
      if (!path) return false;
      const code = Number(yield { type: 'file', op: name === 'fileexists' ? 'exists' : 'folder', path: trimSep(path) });
      if (code === 53 || code === 75) return false;
      if (code) failed(code, path);
      return true;
    }
    if (name === 'getfolder') {
      const path = trimSep(arg(0));
      const code = Number(yield { type: 'file', op: 'folder', path });
      if (code) failed(code === 53 ? 76 : code, path);
      return new FolderObj(path);
    }
    const flag = (i: number, def: boolean) => (args[i] === undefined ? def : !!toNumber(args[i], this.loc));
    if (name === 'opentextfile') return yield* this.open(arg(0), args[1] === undefined ? 1 : toNumber(args[1], this.loc), flag(2, false), true);
    if (name === 'createtextfile') return yield* this.open(arg(0), 2, true, flag(1, true));
    if (name === 'createfolder') {
      const path = trimSep(arg(0));
      const code = Number(yield { type: 'file', op: 'mkdir', path });
      if (code) failed(code, path);
      return new FolderObj(path);
    }
    throw new VbaError(438, `FileSystemObject: «${name}» не поддерживается (удалять, переносить и копировать файлы макрос не может)`);
  }
}
