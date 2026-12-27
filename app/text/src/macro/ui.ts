// SPDX-License-Identifier: AGPL-3.0-or-later
// Окна макросов ENS-Text (этап 4): открыть модуль .bas, выбрать макрос, подтвердить запуск, выбрать папку, сообщения.
// Безопасность: макрос запускается только по действию пользователя после подтверждения; читает только то, что лежит
// в выбранной пользователем папке; на диск ничего не пишет; открытый документ меняется одной отменяемой правкой.
import { ask } from '../../../shared/src/platform';
import type { Node as PMNode } from 'prosemirror-model';
import type { Step } from 'prosemirror-transform';
import { createCodeEditor } from '../../../shared/src/vba/code-editor';
import { parseModule } from '../../../shared/src/vba/parser';
import type { FolderEntry } from '../../../shared/src/vba/fso';
import { choose, dialog, el, toast } from '../ui';
import { breakpoints, debugStop } from '../../../shared/src/macro/debug-ui';
import { documentMacros, enableDocumentMacros, macrosAllowed, openSecurity } from './document';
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

/** .bas скачивается в Windows-1251 (так его ждёт редактор VBA); знаки вне этой кодировки оставляют файл в UTF-8. */
export function encodeModule(text: string): Uint8Array {
  const dec = new TextDecoder('windows-1251');
  const map = new Map<string, number>();
  for (let b = 0; b < 256; b++) map.set(dec.decode(new Uint8Array([b])), b);
  const crlf = text.replace(/\r?\n/g, '\r\n');
  const out: number[] = [];
  for (const c of crlf) {
    const b = map.get(c);
    if (b === undefined) return new TextEncoder().encode(crlf);
    out.push(b);
  }
  return new Uint8Array(out);
}

function downloadModule(name: string, source: string): void {
  const a = el('a', { href: URL.createObjectURL(new Blob([encodeModule(source) as BlobPart], { type: 'application/octet-stream' })), download: /\.(bas|txt)$/i.test(name) ? name : `${name}.bas` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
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

let running = false;

/** Плашка «макрос выполняется» с кнопкой «Остановить»; появляется, если макрос не успел за полсекунды. */
function runningPanel(cancel: () => void): () => void {
  let panel: HTMLElement | null = null;
  const timer = window.setTimeout(() => {
    panel = el('div', { class: 'macro-running' }, 'Макрос выполняется… ', el('button', { textContent: 'Остановить', onclick: cancel }));
    document.body.append(panel);
  }, 500);
  return () => { clearTimeout(timer); panel?.remove(); };
}

/** Остановка отладчика: панель справа; под переменными — конец текста, каким он стал к этому шагу (сам документ ещё не менялся). */
async function showStop(code: string | Module[], stop: Parameters<NonNullable<MacroHost['debugStop']>>[0], doc: PMNode) {
  const overlay = document.body.appendChild(el('div', { class: 'overlay macro-debug-overlay' }));
  const source = typeof code === 'string' ? code : code.find((m) => m.name === stop.module)?.code ?? '';
  const text = doc.textBetween(0, doc.content.size, '\n', '▫');
  try {
    return await debugStop(overlay, stop, source, { title: 'Текст документа на этом шаге', text: text.length > 600 ? `…${text.slice(-600)}` : text });
  } finally { overlay.remove(); }
}

async function execute(app: MacroApp, code: string | Module[], name: string, step = false): Promise<void> {
  if (running) { toast('Другой макрос ещё выполняется.'); return; }
  running = true;
  let hide = () => {};
  let cancel = () => {};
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
    started: (stop) => { cancel = stop; hide = runningPanel(stop); },
    ...(step || breakpoints().size ? {
      debugger: { breakpoints: breakpoints(), mode: step ? 'into' as const : 'continue' as const },
      debugStop: async (stop, doc) => {
        hide();
        const command = await showStop(code, stop, doc);
        if (command !== 'stop') hide = runningPanel(() => cancel());
        return command;
      },
    } : {}),
  };
  let result;
  try {
    result = await runMacro(code, name, before, host);
  } catch (e) {
    await choose('Макрос остановлен', e instanceof Error ? e.message : String(e), [{ id: 'ok', label: 'Понятно', primary: true }]);
    return;
  } finally {
    running = false;
    hide();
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
    let editor: ReturnType<typeof createCodeEditor> | null = null;
    // Esc во время правки не должен молча выбросить набранное: перехватываем раньше окна.
    const guard = (e: KeyboardEvent) => {
      if (!box.isConnected) { window.removeEventListener('keydown', guard, true); return; }
      if (e.key === 'Escape' && editor?.editing()) { e.stopPropagation(); e.preventDefault(); toast('Идёт правка: «Сохранить изменения» или «Отмена».'); }
    };
    window.addEventListener('keydown', guard, true);
    const shut = async () => {
      if (editor?.editing() && !(await ask('Закрыть без сохранения изменений?', 'Закрыть', 'Отмена'))) return;
      window.removeEventListener('keydown', guard, true);
      close();
    };
    let fromDoc = documentMacros().length > 0;
    const confirmRun = async (name: string, code: string | Module[], step = false) => {
      const ok = await choose(`Выполнить макрос «${name}»?`, 'Макрос может изменить документ и прочитать файлы из папки, которую вы выберете. Запускайте только макросы, которым доверяете.',
        [{ id: 'run', label: 'Выполнить' }, { id: 'no', label: 'Отмена', primary: true }]);
      if (ok === 'run') await execute(app, code, name, step);
    };
    const drawDocument = () => {
      const modules = documentMacros();
      const list = el('select', { class: 'macro-list', size: 6 });
      list.setAttribute('aria-label', 'Макросы документа');
      for (const m of modules) {
        try {
          for (const p of parseModule(m.code, m.name).procedures) {
            if (p.kind === 'sub' && !p.isPrivate && !p.params.some((x) => !x.optional)) list.append(new Option(`${m.name}.${p.name}`, `${m.name}.${p.name}`));
          }
        } catch { /* класс или форма, которые не разбираются: код всё равно виден */ }
      }
      list.selectedIndex = list.options.length ? 0 : -1;
      const view = el('textarea', { class: 'macro-viewer-code', readOnly: true, spellcheck: false });
      const show = () => {
        const name = list.value.split('.')[0];
        view.value = name ? modules.find((m) => m.name === name)?.code ?? '' : modules.map((m) => `' ——— ${m.name} ———\n${m.code}`).join('\n');
      };
      list.addEventListener('change', show);
      show();
      const allowed = macrosAllowed('document');
      const run = el('button', { class: 'primary', textContent: 'Выполнить', disabled: !allowed.ok, onclick: async () => {
        const name = list.value;
        if (!name) return;
        shut();
        await confirmRun(name, modules);
      } });
      const debug = el('button', { textContent: 'Отладка', title: 'Выполнять по шагам (F8)', disabled: !allowed.ok, onclick: async () => {
        const name = list.value;
        if (!name) return;
        shut();
        await confirmRun(name, modules, true);
      } });
      const bas = el('button', { textContent: 'Модуль .bas…', onclick: () => { fromDoc = false; draw(); } });
      const options = el('button', { textContent: 'Безопасность…', onclick: () => { shut(); openSecurity(); } });
      const enable = el('button', { textContent: 'Включить содержимое', onclick: () => { enableDocumentMacros(); draw(); } });
      body.append(el('p', { textContent: 'Макросы этого документа' }), list, el('p', { class: 'macro-list-note', textContent: allowed.ok ? '' : allowed.why }), view,
        el('div', { class: 'dlg-actions' }, run, debug, ...(!allowed.ok && allowed.why.includes('Включить') ? [enable] : []), bas, options, el('button', { textContent: 'Закрыть', onclick: shut })));
    };
    const draw = () => {
      let m = load();
      body.replaceChildren();
      editor = null;
      if (fromDoc) { drawDocument(); return; }
      const open = el('button', { textContent: 'Открыть модуль (.bas)…', onclick: async () => {
        if (editor?.editing() && !(await ask('Открыть другой модуль без сохранения изменений?', 'Открыть', 'Отмена'))) return;
        const [f] = await pickFiles(false);
        if (!f) return;
        const code = decodeModule(new Uint8Array(await f.arrayBuffer()));
        try { parseModule(code, 'Macro'); } catch (e) { toast(`Модуль не читается: ${e instanceof Error ? e.message : e}`); return; }
        store({ name: f.name, code });
        draw();
      } });
      if (!m) {
        body.append(el('p', { textContent: 'Откройте файл модуля VBA (.bas), чтобы увидеть список макросов.' }), el('div', { class: 'dlg-actions' }, open, el('button', { textContent: 'Закрыть', onclick: shut })));
        return;
      }
      const list = el('select', { class: 'macro-list', size: 6 });
      list.setAttribute('aria-label', 'Макросы');
      const status = el('p', { class: 'macro-list-note' });
      const fill = () => {
        const keep = list.value;
        let names: string[] = [];
        status.textContent = '';
        try {
          names = parseModule(m!.code, 'Macro').procedures.filter((p) => p.kind === 'sub' && !p.isPrivate && !p.params.some((x) => !x.optional)).map((p) => p.name);
        } catch (e) { status.textContent = `Модуль не читается: ${e instanceof Error ? e.message : e}`; }
        list.replaceChildren(...names.map((n) => new Option(n, n)));
        list.selectedIndex = names.length ? Math.max(0, names.indexOf(keep)) : -1;
      };
      fill();
      editor = createCodeEditor({
        selected: () => 0,
        module: () => ({ name: m!.name, source: m!.code }),
        put: (_i, source) => { m = { name: m!.name, code: source }; store(m); fill(); return null; },
        savedText: () => 'Изменения сохранены в программе. Исходный файл не изменён: при необходимости скачайте .bas.',
        refusedText: (why) => `Не сохранено: ${why}`,
        download: (_i, source) => downloadModule(m!.name, source),
        select: () => {},
      }, box);
      editor.refresh();
      const start = async (step: boolean) => {
        const name = list.value;
        if (!name) return;
        if (editor?.editing()) { toast('Сначала «Сохранить изменения» или «Отмена».'); return; }
        const allowed = macrosAllowed('file');
        if (!allowed.ok) { toast(allowed.why); return; }
        shut();
        await confirmRun(name, m!.code, step);
      };
      const run = el('button', { class: 'primary', textContent: 'Выполнить', onclick: () => start(false) });
      const debug = el('button', { textContent: 'Отладка', title: 'Выполнять по шагам (F8)', onclick: () => start(true) });
      body.append(el('p', { textContent: m.name }), list, status, editor.view, editor.tools, el('div', { class: 'dlg-actions' }, run, debug, open, el('button', { textContent: 'Закрыть', onclick: shut })));
    };
    box.append(el('h2', { textContent: 'Макросы' }), body);
    draw();
  }, false);
}
