// SPDX-License-Identifier: AGPL-3.0-or-later
// Просмотр и правка кода модуля VBA (общий для ENS-Table и ENS-Text, ADR-039): правка только по «Изменить»,
// проверка разбора перед сохранением, возврат прежнего текста, скачивание .bas. Где хранить модуль, решает программа.
import { mergeAttributes, visibleSource } from './attributes';
import { parseModule } from './parser';

export interface CodeEditorOptions {
  /** Модуль, который показан сейчас. */
  selected(): number;
  module(index: number): { name: string; source: string };
  /** Записать полный текст модуля; возвращает причину отказа или null. */
  put(index: number, source: string): string | null;
  /** Что сказать после удачного сохранения. */
  savedText(index: number): string;
  /** Что написать перед причиной отказа сохранения. */
  refusedText(why: string): string;
  download(index: number, source: string): void;
  /** Переключить показанный модуль (возврат прежнего текста). */
  select(index: number): void;
}

export interface CodeEditor {
  /** Поле с кодом (вставляется в окно программы). */
  view: HTMLPreElement;
  /** Кнопки и строка состояния. */
  tools: HTMLDivElement;
  /** Показать код выбранного модуля. */
  refresh(): void;
  editing(): boolean;
}

export function createCodeEditor(o: CodeEditorOptions, box: HTMLElement): CodeEditor {
  const code = document.createElement('pre');
  code.className = 'macro-viewer-code';
  code.tabIndex = 0;
  const tools = document.createElement('div');
  tools.className = 'macro-run-row';
  const button = (id: string, text: string) => Object.assign(document.createElement('button'), { type: 'button', id, textContent: text });
  const edit = button('macro-edit', 'Изменить');
  const apply = button('macro-edit-save', 'Сохранить изменения');
  const cancel = button('macro-edit-cancel', 'Отмена');
  const revert = button('macro-edit-revert', 'Вернуть прежний текст');
  const bas = button('macro-edit-bas', 'Скачать .bas');
  const status = document.createElement('span');
  status.className = 'macro-edit-status';
  let editing: HTMLTextAreaElement | null = null;
  let previous: { index: number; source: string } | null = null;
  let force = false;
  const mode = () => { edit.hidden = !!editing; apply.hidden = cancel.hidden = bas.hidden = !editing; revert.hidden = !!editing || !previous; };
  const refresh = () => {
    // Служебные строки Attribute Excel в редакторе не показывает.
    code.textContent = visibleSource(o.module(o.selected()).source);
    code.scrollTop = 0;
  };
  const finish = () => { editing?.replaceWith(code); editing = null; force = false; mode(); refresh(); };
  edit.addEventListener('click', () => {
    const m = o.module(o.selected());
    const area = document.createElement('textarea');
    area.className = 'macro-viewer-code macro-editor';
    area.spellcheck = false;
    area.setAttribute('aria-label', `Текст модуля ${m.name}`);
    area.value = visibleSource(m.source);
    area.addEventListener('input', () => { force = false; status.textContent = ''; });
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab') { e.preventDefault(); area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end'); }
    });
    code.replaceWith(area);
    editing = area;
    status.textContent = '';
    mode();
    area.focus();
  });
  apply.addEventListener('click', () => {
    if (!editing) return;
    const index = o.selected();
    const old = o.module(index).source;
    const next = mergeAttributes(old, editing.value.replace(/\r\n/g, '\n'));
    if (!force) {
      try { parseModule(next, o.module(index).name); }
      catch (e) { force = true; status.textContent = `${e instanceof Error ? e.message : String(e)}. Нажмите «Сохранить изменения» ещё раз, чтобы сохранить с ошибкой.`; return; }
    }
    const why = o.put(index, next);
    if (why) { status.textContent = o.refusedText(why); return; }
    previous = { index, source: old };
    finish();
    status.textContent = o.savedText(index);
  });
  cancel.addEventListener('click', () => { status.textContent = ''; finish(); });
  revert.addEventListener('click', () => {
    if (!previous) return;
    const why = o.put(previous.index, previous.source);
    if (why) { status.textContent = why; return; }
    const index = previous.index;
    previous = null;
    o.select(index);
    mode();
    refresh();
    status.textContent = 'Прежний текст возвращён.';
  });
  bas.addEventListener('click', () => { if (editing) o.download(o.selected(), editing.value); });
  tools.append(edit, apply, cancel, revert, bas, status);
  mode();
  // Esc во время правки не должен молча выбросить набранное.
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && editing) { e.stopPropagation(); status.textContent = 'Идёт правка: «Сохранить изменения» или «Отмена».'; } });
  return { view: code, tools, refresh, editing: () => !!editing };
}
