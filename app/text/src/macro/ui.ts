// SPDX-License-Identifier: AGPL-3.0-or-later
// Окна макросов ENS-Text (этап 4): открыть модуль .bas, выбрать макрос, подтвердить запуск, выбрать папку, сообщения.
// Безопасность: макрос запускается только по действию пользователя после подтверждения; читает только то, что лежит
// в выбранной пользователем папке; на диск ничего не пишет; открытый документ меняется одной отменяемой правкой.
import type { Node as PMNode } from 'prosemirror-model';
import type { Step } from 'prosemirror-transform';
import { parseModule } from '../../../shared/src/vba/parser';
import type { FolderEntry } from '../../../shared/src/vba/fso';
import { choose, dialog, el, toast } from '../ui';
import { runMacro, type MacroHost } from './run';

export interface MacroApp {
  currentDoc(): PMNode;
  /** Изменения открытого документа одной правкой (отменяется Ctrl+Z). */
  applySteps(steps: readonly Step[]): void;
  /** Новый документ из макроса; приложение спросит о сохранении текущего. */
  openNew(doc: PMNode, name: string): void;
  openBytes(bytes: Uint8Array, name: string): PMNode;
}

const KEY = 'ens-text.macro-module';

interface Module { name: string; code: string }

const load = (): Module | null => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Module | null; } catch { return null; }
};
const store = (m: Module) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* только до закрытия */ } };

/** Модули VBA из Windows обычно в кодировке 1251; UTF-8 берём, только если он читается без ошибок. */
export function decodeModule(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1251').decode(bytes); }
}

function pickFiles(folder: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.className = 'macro-pick';
    if (folder) input.webkitdirectory = true; else input.accept = '.bas,.txt';
    input.hidden = true;
    document.body.append(input);
    const done = (files: File[]) => { input.remove(); resolve(files); };
    input.addEventListener('change', () => done([...(input.files ?? [])]));
    input.addEventListener('cancel', () => done([]));
    input.click();
  });
}

/** Папка, выбранная пользователем: только её файлы верхнего уровня, только чтение. */
export class PickedFolder {
  private files = new Map<string, File>();
  path = '';
  set(files: File[]): string {
    this.files.clear();
    this.path = '';
    for (const f of files) {
      const parts = (f.webkitRelativePath || f.name).split('/');
      if (parts.length > 2) continue;
      const folder = parts.length === 2 ? parts[0] : 'Папка';
      this.path = `/${folder}`;
      this.files.set(f.name.toLowerCase(), f);
    }
    return this.path;
  }
  private file(path: string): File | undefined {
    const at = path.replace(/\\/g, '/').replace(/\/+/g, '/');
    const i = at.lastIndexOf('/');
    return this.path && at.slice(0, i).toLowerCase() === this.path.toLowerCase() ? this.files.get(at.slice(i + 1).toLowerCase()) : undefined;
  }
  async list(path: string): Promise<FolderEntry[] | null> {
    if (!this.path || path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() !== this.path.toLowerCase()) return null;
    return [...this.files.values()].map((f) => ({ name: f.name, dir: false, size: f.size, modified_ms: f.lastModified }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }
  async read(path: string): Promise<Uint8Array | null> {
    const f = this.file(path);
    return f ? new Uint8Array(await f.arrayBuffer()) : null;
  }
}

async function message(text: string, buttons: number, title: string): Promise<number> {
  const kind = buttons & 7;
  const sets: Record<number, { id: string; label: string; primary?: boolean }[]> = {
    0: [{ id: '1', label: 'ОК', primary: true }],
    1: [{ id: '1', label: 'ОК', primary: true }, { id: '2', label: 'Отмена' }],
    3: [{ id: '6', label: 'Да', primary: true }, { id: '7', label: 'Нет' }, { id: '2', label: 'Отмена' }],
    4: [{ id: '6', label: 'Да', primary: true }, { id: '7', label: 'Нет' }],
  };
  const set = sets[kind] ?? sets[0];
  const answer = await choose(title || 'Макрос', text, set);
  if (answer !== 'cancel') return Number(answer);
  return kind === 0 ? 1 : kind === 4 ? 7 : 2;
}

async function execute(app: MacroApp, module: Module, name: string): Promise<void> {
  const folder = new PickedFolder();
  const before = app.currentDoc();
  const host: MacroHost = {
    openBytes: (b, n) => app.openBytes(b, n.replace(/.*[\\/]/, '')),
    msgbox: message,
    pickFolder: async (title) => {
      toast(title || 'Выберите папку');
      return folder.set(await pickFiles(true));
    },
    list: (p) => folder.list(p),
    read: (p) => folder.read(p),
  };
  let result;
  try {
    result = await runMacro(module.code, name, before, host);
  } catch (e) {
    await choose('Макрос остановлен', e instanceof Error ? e.message : String(e), [{ id: 'ok', label: 'Понятно', primary: true }]);
    return;
  }
  const own = result.docs[0];
  if (own.tr.docChanged) {
    // Макрос, у которого отменили окно, мог пойти дальше по коду и начать править открытый документ.
    if (result.cancelled && await choose('Окно макроса было отменено', 'После этого макрос всё равно изменил открытый документ. Применить изменения? Отменить их можно будет и позже: Ctrl+Z.',
      [{ id: 'apply', label: 'Применить' }, { id: 'drop', label: 'Не применять', primary: true }]) !== 'apply') { /* не применяем */ }
    else if (app.currentDoc() === before) app.applySteps(own.tr.steps);
    else toast('Документ изменился во время работы макроса: правки не применены.');
  }
  if (result.active.isNew) app.openNew(result.active.tr.doc, result.active.name);
}

/** Окно «Макросы»: модуль, список процедур без параметров, код, запуск. */
export function openMacros(app: MacroApp): void {
  dialog((box, close) => {
    const body = el('div');
    const draw = () => {
      const m = load();
      body.replaceChildren();
      const open = el('button', { textContent: 'Открыть модуль (.bas)…', onclick: async () => {
        const [f] = await pickFiles(false);
        if (!f) return;
        const code = decodeModule(new Uint8Array(await f.arrayBuffer()));
        try { parseModule(code, 'Macro'); } catch (e) { toast(`Модуль не читается: ${e instanceof Error ? e.message : e}`); return; }
        store({ name: f.name, code });
        draw();
      } });
      if (!m) {
        body.append(el('p', { textContent: 'Откройте файл модуля VBA (.bas), чтобы увидеть список макросов.' }), el('div', { class: 'dlg-actions' }, open, el('button', { textContent: 'Закрыть', onclick: close })));
        return;
      }
      let names: string[] = [];
      try {
        names = parseModule(m.code, 'Macro').procedures.filter((p) => p.kind === 'sub' && !p.isPrivate && !p.params.some((x) => !x.optional)).map((p) => p.name);
      } catch (e) { body.append(el('p', { textContent: `Модуль не читается: ${e instanceof Error ? e.message : e}` })); }
      const list = el('select', { class: 'macro-list', size: 8 });
      list.setAttribute('aria-label', 'Макросы');
      for (const n of names) list.add(new Option(n, n));
      list.selectedIndex = names.length ? 0 : -1;
      const code = el('details', {}, el('summary', { textContent: 'Показать код' }), el('pre', { class: 'macro-code', textContent: m.code }));
      const run = el('button', { class: 'primary', textContent: 'Выполнить', onclick: async () => {
        const name = list.value;
        if (!name) return;
        close();
        const ok = await choose(`Выполнить макрос «${name}»?`, 'Макрос может изменить документ и прочитать файлы из папки, которую вы выберете. Запускайте только макросы, которым доверяете.',
          [{ id: 'run', label: 'Выполнить' }, { id: 'no', label: 'Отмена', primary: true }]);
        if (ok === 'run') await execute(app, m, name);
      } });
      body.append(el('p', { textContent: m.name }), list, code, el('div', { class: 'dlg-actions' }, run, open, el('button', { textContent: 'Закрыть', onclick: close })));
    };
    box.append(el('h2', { textContent: 'Макросы' }), body);
    draw();
  }, false);
}
