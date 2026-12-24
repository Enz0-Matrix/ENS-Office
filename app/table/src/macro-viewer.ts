// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Макросы: просмотр кода» (ADR-039, этап 0.1): список модулей VBA книги и их исходный текст.
// Только чтение: код не исполняется и не меняется, файл остаётся прежним. Разбор vbaProject.bin делает движок.
import { ask } from '../../shared/src/platform';
import type { Model } from './engine';
import { listMacros, type MacroRef } from './macro-run';
import { createCodeEditor } from '../../shared/src/vba/code-editor';
import { setRecordedSource } from './macro-record';
import { assignKey, describeKey, effectiveKey, keyAllowed } from './macro-keys';
import { canSaveToBook, downloadModule, isRecordedModule, ownMacrosAllowed, recordedModules, saveToBook } from './macro-record';

export interface VbaModule { name: string; kind: string; source: string }

const KIND: Record<string, string> = { standard: 'Модуль', document: 'Книга, лист или класс', unknown: 'Модуль' };

/** Модули книги или причина, почему их прочитать нельзя. */
export function readModules(m: Model): { modules: VbaModule[]; error?: string } {
  const file = readFileModules(m);
  return { ...file, modules: [...file.modules, ...recordedModules(m)] };
}

/** Модули из самого файла. */
export function readFileModules(m: Model): { modules: VbaModule[]; error?: string } {
  try {
    if (!m.hasMacros?.()) return { modules: [] };
    return { modules: (m.vbaModules?.() ?? []) as VbaModule[] };
  } catch (e) {
    return { modules: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export interface ViewerRun {
  /** Можно ли исполнять, и если нет, то почему. */
  allowed: { ok: true } | { ok: false; why: string };
  run(modules: VbaModule[], macro: MacroRef, step?: boolean): void;
  /** Имя книги: по нему запоминаются назначенные сочетания клавиш. */
  book: string;
  /** Книга изменена вне истории правок (добавлен модуль): отметить несохранённой и сообщить. */
  changed(message: string): void;
  /** Текст макросов изменён: обновить функции, события и сочетания. */
  codeChanged(inFile: boolean): void;
}

export function openMacroViewer(m: Model, focus: () => void, runner?: ViewerRun): void {
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; overlay.replaceChildren(); focus(); };
  const { modules, error } = readModules(m);
  const box = document.createElement('div');
  box.className = 'modal macro-viewer';
  const h = document.createElement('h2');
  h.textContent = 'Макросы: просмотр кода';
  const note = document.createElement('p');
  note.textContent = runner ? 'Код можно изменить: «Изменить». Файл меняется только по «Сохранить».' : 'Код только для чтения, в файле остаётся без изменений.';
  box.append(h, note);
  if (error && !modules.length) {
    const p = document.createElement('p');
    p.className = 'macro-viewer-error';
    p.textContent = `Не удалось прочитать макросы: ${error}. Файл сохранится как есть.`;
    box.append(p);
  } else if (!modules.length) {
    const p = document.createElement('p');
    p.textContent = m.hasMacros?.() ? 'В проекте макросов нет модулей.' : 'В этой книге нет макросов.';
    box.append(p);
  } else {
    const wrap = document.createElement('div');
    wrap.className = 'macro-viewer-body';
    const list = document.createElement('ul');
    list.className = 'macro-viewer-list';
    list.setAttribute('role', 'listbox');
    let selected = 0;
    const editor = createCodeEditor({
      selected: () => selected,
      module: (i) => modules[i],
      put: (index, source) => {
        const mod = modules[index];
        if (isRecordedModule(m, mod.name)) setRecordedSource(m, mod.name, source);
        else {
          if (!m.setVbaModule) return 'эта версия движка не умеет менять проект';
          try { m.setVbaModule(mod.name, source); } catch (e) { return e instanceof Error ? e.message : String(e); }
        }
        modules[index] = { ...mod, source };
        runner?.codeChanged(!isRecordedModule(m, mod.name));
        return null;
      },
      savedText: (i) => (isRecordedModule(m, modules[i].name) ? 'Изменения сохранены в программе.' : 'Изменения внесены в книгу: сохраните её, чтобы они остались в файле.'),
      refusedText: (why) => `Не сохранено: ${why}. Книга не изменена, скачайте .bas.`,
      download: (i, source) => downloadModule({ name: modules[i].name, kind: modules[i].kind, source }),
      select: (i) => show(i),
    }, box);
    const show = (i: number) => {
      if (editor.editing()) return; // пока идёт правка, модуль не переключается
      selected = i;
      [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
      editor.refresh();
    };
    modules.forEach((mod, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.dataset.module = mod.name;
      li.tabIndex = 0;
      li.title = KIND[mod.kind] ?? KIND.unknown;
      li.textContent = isRecordedModule(m, mod.name) ? `${mod.name} (записан)` : mod.name;
      li.addEventListener('click', () => show(i));
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(i); } });
      list.append(li);
    });
    wrap.append(list, editor.view);
    box.append(wrap);
    show(0);
    if (runner) box.append(editor.tools);
    if (runner) {
      const macros = listMacros(modules);
      const pick = document.createElement('select');
      pick.id = 'macro-pick';
      macros.forEach((x, i) => pick.append(Object.assign(document.createElement('option'), { value: String(i), textContent: `${x.module}.${x.name}` })));
      const run = document.createElement('button');
      run.id = 'macro-run-button';
      run.type = 'button';
      run.textContent = 'Выполнить';
      const hint = document.createElement('span');
      hint.className = 'macro-run-hint';
      const debug = Object.assign(document.createElement('button'), { type: 'button', id: 'macro-debug-button', textContent: 'Отладка', title: 'Выполнять по шагам (F8)' });
      const save = Object.assign(document.createElement('button'), { type: 'button', id: 'macro-save-bas', textContent: 'Скачать .bas' });
      const keep = Object.assign(document.createElement('button'), { type: 'button', id: 'macro-save-book', textContent: 'Сохранить в книгу' });
      // Свой записанный макрос выполняется отдельно от макросов файла: для него согласие на файл не нужно.
      const check = () => {
        const x = macros[Number(pick.value)];
        const own = !!x && isRecordedModule(m, x.module);
        const allowed = own ? ownMacrosAllowed() : runner.allowed;
        hint.textContent = !macros.length ? 'Нет макросов без параметров для запуска.' : allowed.ok ? '' : allowed.why;
        run.disabled = debug.disabled = !allowed.ok || !macros.length;
        save.hidden = !own;
        keep.hidden = !own;
        const can = canSaveToBook(m);
        keep.disabled = !can.ok;
        keep.title = can.ok ? 'Добавить макрос в проект VBA книги; в файл он попадёт при сохранении (.xlsm)' : can.why;
        if (own && !can.ok && !hint.textContent) hint.textContent = can.why;
      };
      keep.addEventListener('click', () => {
        const x = macros[Number(pick.value)];
        const mod = recordedModules(m).find((r) => r.name === x.module);
        if (!mod) return;
        const done = saveToBook(m, mod);
        if (!done.ok) { hint.textContent = `Не добавлено: ${done.why}. Книга не изменена, скачайте .bas.`; return; }
        close();
        runner.changed(`Макрос «${x.name}» добавлен в книгу (модуль ${done.name}). Сохраните книгу как .xlsm, чтобы он остался.`);
      });
      const launch = (step: boolean) => {
        const x = macros[Number(pick.value)];
        close();
        runner.run(isRecordedModule(m, x.module) ? recordedModules(m) : modules.filter((mod) => !isRecordedModule(m, mod.name)), x, step);
      };
      run.addEventListener('click', () => launch(false));
      debug.addEventListener('click', () => launch(true));
      save.addEventListener('click', () => { const x = macros[Number(pick.value)]; const mod = recordedModules(m).find((r) => r.name === x.module); if (mod) downloadModule(mod); });
      pick.addEventListener('change', check);
      // Выбор макроса показывает его модуль.
      pick.addEventListener('change', () => show(modules.findIndex((x) => x.name === macros[Number(pick.value)].module)));
      const bar = document.createElement('div');
      bar.className = 'macro-run-row';
      bar.append(pick, run, debug, save, keep, hint);
      box.append(bar);
      check();
      if (macros.length) {
        const keyRow = document.createElement('div');
        keyRow.className = 'macro-run-row macro-key-row';
        const input = document.createElement('input');
        input.id = 'macro-key';
        input.maxLength = 1;
        input.size = 2;
        input.autocomplete = 'off';
        const shown = document.createElement('span');
        shown.className = 'macro-run-hint';
        const sync = () => {
          const k = effectiveKey(runner.book, macros[Number(pick.value)]);
          input.value = k;
          shown.textContent = k ? describeKey(k) : 'не задано';
        };
        input.addEventListener('input', () => {
          const k = input.value;
          if (k && !keyAllowed(k)) { shown.textContent = 'Это сочетание занято программой или недопустимо.'; return; }
          assignKey(runner.book, macros[Number(pick.value)], k);
          shown.textContent = k ? describeKey(k) : 'не задано';
        });
        pick.addEventListener('change', sync);
        sync();
        keyRow.append(Object.assign(document.createElement('label'), { textContent: 'Сочетание клавиш: Ctrl +', htmlFor: 'macro-key' }), input, shown);
        box.append(keyRow);
      }
    }
  }
  const row = document.createElement('div');
  row.className = 'modal-actions';
  const ok = document.createElement('button');
  ok.className = 'primary';
  ok.id = 'macro-viewer-close';
  ok.textContent = 'Закрыть';
  ok.addEventListener('click', async () => {
    if (box.querySelector('.macro-editor') && !(await ask('Закрыть без сохранения изменений?', 'Закрыть', 'Отмена'))) return;
    close();
  });
  row.append(ok);
  box.append(row);
  overlay.replaceChildren(box);
  overlay.hidden = false;
  overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  ok.focus();
}
