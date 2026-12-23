// SPDX-License-Identifier: AGPL-3.0-or-later
// Запуск макроса над документами ENS-Text: ведёт генератор исполнителя и выполняет его запросы через вызывающего
// (окна и файлы — только у него). Изменения документов остаются в копиях, применить их решает приложение.
import type { Node as PMNode } from 'prosemirror-model';
import { Interpreter, type Request } from '../../../shared/src/vba/interpreter';
import { parseModule } from '../../../shared/src/vba/parser';
import type { FolderEntry } from '../../../shared/src/vba/fso';
import { Session, wordGlobals, type WordDoc, type WordEnv, type WordRequest } from './word';

export interface MacroHost extends WordEnv {
  msgbox(text: string, buttons: number, title: string): Promise<number>;
  /** Выбор папки; пустая строка — отмена. */
  pickFolder(title: string): Promise<string>;
  /** Перечень папки (null — нет такой или нет доступа). */
  list(path: string): Promise<FolderEntry[] | null>;
  read(path: string): Promise<Uint8Array | null>;
}

export interface MacroResult { docs: WordDoc[]; active: WordDoc; cancelled: boolean; refused: string[] }

export async function runMacro(code: string, name: string, current: PMNode, host: MacroHost): Promise<MacroResult> {
  const session = new Session(current, host);
  const refused: string[] = [];
  const module = parseModule(code, 'Macro');
  const it = new Interpreter([module], { global: wordGlobals(session), refused: (w) => refused.push(w), locale: { decimal: ',' } });
  let cancelled = false;
  const gen = it.run(name);
  let step = gen.next();
  while (!step.done) {
    const request = step.value as Request | WordRequest;
    let answer: unknown = 0;
    if (request.type === 'msgbox') answer = await host.msgbox(request.text, request.buttons, request.title);
    else if (request.type === 'pickfolder') {
      answer = await host.pickFolder(request.title);
      if (!answer) cancelled = true;
    } else if (request.type === 'readbytes') {
      const bytes = await host.read(request.path);
      if (bytes) request.deliver(bytes);
      else answer = 53;
    } else if (request.type === 'file' && (request.op === 'list' || request.op === 'exists')) {
      const path = request.path;
      if (request.op === 'list') {
        const list = await host.list(path);
        if (list) (request as { entries?(l: FolderEntry[]): void }).entries?.(list);
        else answer = 76;
      } else answer = (await host.read(path)) ? 0 : 53;
    } else if (request.type === 'pause') answer = undefined;
    else throw new Error('Макрос просит действие, которое в ENS-Text пока не поддерживается');
    step = gen.next(answer as never);
  }
  return { docs: session.docs, active: session.active, cancelled, refused };
}
