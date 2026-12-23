// SPDX-License-Identifier: AGPL-3.0-or-later
// Доступ макроса к текстовым файлам (ADR-039, этап 2.6): только с разрешения пользователя (или политики
// организации). Нельзя: писать программы и сценарии, скрытые файлы, системные папки, саму открытую книгу,
// удалять и переносить. Перечень папки и новая папка тоже только с разрешения. Кодировка как в Excel на русской системе: Windows-1251 (UTF-8, если с BOM).
import type { Permission } from './macro-policy';
import type { FolderEntry } from '../../shared/src/vba/fso';

export interface FileRequest {
  type: 'file'; op: 'read' | 'write-open' | 'write' | 'exists' | 'load' | 'list' | 'folder' | 'stat' | 'mkdir'; path: string; data?: string; append?: boolean; bytes?: Uint8Array;
  /** Перечень папки. */
  entries?(list: FolderEntry[]): void;
  /** Документы из макроса: получатель байтов шаблона и отметка об удачной записи. */
  deliver?(bytes: Uint8Array): void;
  done?(): void;
}

export type Answer = 'allow' | 'folder' | 'deny';

export interface FileDeps {
  /** Есть доступ к файлам по пути (установленная программа), а не только «скачать». */
  desktop: boolean;
  bookPath?: string;
  policy(): { fileRead: Permission; fileWrite: Permission };
  ask(question: { op: 'read' | 'write' | 'list' | 'mkdir'; path: string; asked?: string; overwrite: boolean; download: boolean }): Promise<Answer>;
  /** Настоящий путь (ссылки раскрыты); проверки и сама работа с файлом идут по нему. */
  resolve(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<FolderEntry[]>;
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  download(name: string, bytes: Uint8Array): void;
}

/** Файлы, которые макрос писать не может никогда: запускаемые и те, что исполняются сами. */
const EXECUTABLE = /\.(exe|bat|cmd|com|scr|msi|msp|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|inf|dll|sys|cpl|jar|sh|bash|zsh|py|pl|rb|desktop|so|appimage|deb|rpm|xlsm|xlam|xla|docm|pptm)$/i;
const SYSTEM = /^([a-z]:\/(windows|program files|program files \(x86\)|programdata)(\/|$)|\/(etc|usr|bin|sbin|lib|lib64|boot|proc|sys|dev|var|opt|root)(\/|$))/i;

const winLike = (p: string) => /^([a-z]:[\\/]|\\\\)/i.test(p);
const norm = (p: string) => {
  const s = p.replace(/\\/g, '/').replace(/(?!^)\/{2,}/g, '/');
  return winLike(p) ? s.toLowerCase() : s;
};
const folderOf = (p: string) => norm(p).replace(/\/[^/]*$/, '');
const baseName = (p: string) => p.replace(/^.*[\\/]/, '');

/** Почему по этому пути нельзя; `null` — можно спрашивать дальше. Код ошибки VBA. */
export function forbiddenPath(path: string, write: boolean, bookPath?: string): number | null {
  if (!/^([a-z]:[\\/]|\/|\\\\)/i.test(path) || /(^|[\\/])\.\.([\\/]|$)/.test(path) || /[\0-\x1f*?<>|"]/.test(path) || /[\\/]$/.test(path)) return 75;
  const n = norm(path);
  if (!write) return null;
  const name = baseName(path);
  // Скрытые файлы и папки (настройки оболочки, автозапуск) и двоеточие в имени (потоки NTFS).
  if (n.split('/').some((part) => part.length > 1 && part.startsWith('.')) || name.includes(':') || /[. ]$/.test(name)) return 70;
  if (EXECUTABLE.test(name) || SYSTEM.test(n) || /\/(startup|автозагрузка|autostart)(\/|$)/i.test(n)) return 70;
  if (bookPath && norm(bookPath) === n) return 70;
  return null;
}

const CP1251 = new TextDecoder('windows-1251');
const TABLE = new Map<string, number>();
for (let i = 128; i < 256; i++) TABLE.set(CP1251.decode(new Uint8Array([i])), i);

export function decodeFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return CP1251.decode(bytes); }
}

/** Windows-1251; если знаки в неё не помещаются, UTF-8 с BOM. */
export function encodeFile(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const b = c < 128 ? c : TABLE.get(ch);
    if (b === undefined) return new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
    out.push(b);
  }
  return new Uint8Array(out);
}

const MAX_BYTES = 20_000_000;

export class FileAccess {
  private deps: FileDeps;
  /** Разрешённое на этот запуск: файлы и папки по отдельности для чтения и записи. */
  private granted = new Set<string>();
  constructor(deps: FileDeps) { this.deps = deps; }

  private async permit(op: 'read' | 'write', path: string, asked: string): Promise<boolean> {
    const policy = this.deps.policy();
    const rule = op === 'read' ? policy.fileRead : policy.fileWrite;
    if (rule === 'deny') return false;
    if (rule === 'allow' || this.granted.has(`${op}:${norm(path)}`) || this.granted.has(`${op}:dir:${folderOf(path)}`) || (op === 'read' && this.inTree(path))) return true;
    const overwrite = op === 'write' && this.deps.desktop && (await this.deps.exists(path));
    const answer = await this.deps.ask({ op, path, ...(norm(asked) === norm(path) ? {} : { asked }), overwrite, download: !this.deps.desktop });
    if (answer === 'deny') return false;
    this.granted.add(answer === 'folder' ? `${op}:dir:${folderOf(path)}` : `${op}:${norm(path)}`);
    return true;
  }

  /** Путь лежит в папке, разрешённой вместе с вложенными. */
  private inTree(path: string): boolean {
    for (let p = norm(path); ; p = p.replace(/\/[^/]*$/, '')) {
      if (this.granted.has(`tree:${p}`)) return true;
      if (!p.includes('/')) return false;
    }
  }

  private async permitList(path: string, asked: string): Promise<boolean> {
    const rule = this.deps.policy().fileRead;
    if (rule === 'deny') return false;
    const key = norm(path);
    if (rule === 'allow' || this.inTree(path) || this.granted.has(`list:${key}`) || this.granted.has(`read:dir:${key}`)) return true;
    const answer = await this.deps.ask({ op: 'list', path, ...(norm(asked) === key ? {} : { asked }), overwrite: false, download: false });
    if (answer === 'deny') return false;
    this.granted.add(`${answer === 'folder' ? 'tree' : 'list'}:${key}`);
    return true;
  }

  private async permitMkdir(path: string, asked: string): Promise<boolean> {
    const rule = this.deps.policy().fileWrite;
    if (rule === 'deny') return false;
    if (rule === 'allow' || this.granted.has(`write:dir:${folderOf(path)}`)) return true;
    return (await this.deps.ask({ op: 'mkdir', path, ...(norm(asked) === norm(path) ? {} : { asked }), overwrite: false, download: false })) !== 'deny';
  }

  /** Есть ли такая папка. Слишком большая папка перечня не даёт, но она есть. */
  private isFolder(path: string): Promise<boolean> {
    return this.deps.list(path).then(() => true, (e) => String(e).includes('слишком много'));
  }

  /** Перечень, проверка и создание папки. */
  private async folders(r: FileRequest, path: string): Promise<number> {
    if (r.op === 'mkdir') {
      if (!(await this.permitMkdir(path, r.path))) return 70;
      if ((await this.isFolder(path)) || (await this.deps.exists(path))) return 75;
      if (!(await this.isFolder(path.replace(/[\\/][^\\/]*$/, '') || '/'))) return 76;
      await this.deps.mkdir(path);
      // Только что созданную папку макрос может смотреть без второго вопроса.
      this.granted.add(`list:${norm(path)}`);
      return 0;
    }
    // `stat` (Dir с vbDirectory) спрашивает как про папку или как про файл — смотря что там лежит.
    const folder = r.op !== 'stat' || (await this.isFolder(path)) || !(await this.deps.exists(path));
    if (!(await (folder ? this.permitList(path, r.path) : this.permit('read', path, r.path)))) return 70;
    if (r.op === 'list') {
      if (!(await this.isFolder(path))) return 76;
      r.entries?.(await this.deps.list(path));
      return 0;
    }
    if (r.op === 'folder') return (await this.isFolder(path)) ? 0 : 53;
    return (await this.isFolder(path)) || (await this.deps.exists(path)) ? 0 : 53;
  }

  /** Ответ исполнителю: текст файла (чтение) или код ошибки VBA (0 — успех). */
  async handle(r: FileRequest): Promise<string | number> {
    const create = r.op === 'mkdir';
    const write = r.op === 'write' || r.op === 'write-open' || create;
    // Макросы из Excel склеивают путь через «\»; в пути Linux это тот же разделитель.
    const given = r.path.startsWith('/') ? r.path.replace(/\\/g, '/') : r.path;
    // Корень диска («D:\») можно перечислить, хотя путь и кончается разделителем.
    const root = !write && /^([a-z]:[\\/]|\/)$/i.test(given);
    const bad = root ? null : forbiddenPath(given, write, this.deps.bookPath);
    if (bad) return bad;
    try {
      if (!this.deps.desktop && (create || !write)) return 429;
      // Ссылка из разрешённой папки может вести в системную или на открытую книгу: проверяем,
      // куда путь ведёт на самом деле, и работаем только с этим путём.
      const path = this.deps.desktop ? await this.deps.resolve(given) : given;
      const book = this.deps.desktop && this.deps.bookPath ? await this.deps.resolve(this.deps.bookPath).catch(() => this.deps.bookPath) : this.deps.bookPath;
      const real = root ? null : forbiddenPath(path, write, book);
      if (real) return real;
      if (r.op === 'list' || r.op === 'folder' || r.op === 'stat' || r.op === 'mkdir') return await this.folders(r, path);
      if (!(await this.permit(write ? 'write' : 'read', path, given))) return 70;
      if (r.op === 'exists') return (await this.deps.exists(path)) ? 0 : 53;
      if (r.op === 'write-open') return 0;
      if (r.op === 'load') {
        if (!(await this.deps.exists(path))) return 53;
        const bytes = await this.deps.read(path);
        if (bytes.length > MAX_BYTES) return 7;
        r.deliver?.(bytes);
        return 0;
      }
      if (r.op === 'read') {
        if (!(await this.deps.exists(path))) return 53;
        const bytes = await this.deps.read(path);
        return bytes.length > MAX_BYTES ? 7 : decodeFile(bytes);
      }
      // Готовые байты (копия книги, CSV листа) пишутся как есть.
      if (r.bytes) {
        if (this.deps.desktop) await this.deps.write(path, r.bytes);
        else this.deps.download(baseName(path), r.bytes);
        r.done?.();
        return 0;
      }
      let text = r.data ?? '';
      if (r.append && this.deps.desktop && (await this.deps.exists(path))) {
        const old = await this.deps.read(path);
        if (old.length > MAX_BYTES) return 7;
        text = decodeFile(old) + text;
      }
      if (this.deps.desktop) await this.deps.write(path, encodeFile(text));
      else this.deps.download(baseName(path), encodeFile(text));
      return 0;
    } catch {
      return 75;
    }
  }
}
