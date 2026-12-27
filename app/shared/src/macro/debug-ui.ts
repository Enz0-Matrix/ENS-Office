// SPDX-License-Identifier: AGPL-3.0-or-later
// Пошаговая отладка макроса (ADR-039): панель справа с кодом, текущей строкой, точками останова и
// переменными. Клавиши как в Excel: F5 продолжить, F8 с заходом, Shift+F8 с обходом, Ctrl+Shift+F8 выйти.
import { visibleSource } from '../vba/attributes';
import type { DebugCommand, Request } from '../vba/interpreter';

type Stop = Extract<Request, { type: 'debug' }>;

/** Точки останова на время работы: «модуль:строка» (строка в полном тексте модуля). Открыт другой файл — очистить. */
const marks = new Set<string>();
export const breakpoints = (): Set<string> => marks;

/** Строки текста в редакторе и их номера в полном тексте (служебные строки скрыты). */
export function visibleLines(source: string): { line: number; text: string }[] {
  return source.replace(/\n$/, '').split('\n').map((text, i) => ({ line: i + 1, text })).filter((x) => !/^[ \t]*Attribute /.test(x.text));
}

/** Показать остановку и дождаться команды. `note` — что приложение хочет показать под переменными. */
export function debugStop(overlay: HTMLElement, stop: Stop, source: string, note?: { title: string; text: string }): Promise<DebugCommand> {
  overlay.classList.add('macro-debugging');
  const panel = document.createElement('div');
  panel.className = 'modal macro-debug';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Отладка макроса');
  const title = document.createElement('h2');
  title.textContent = `Отладка: ${stop.module}.${stop.proc}, строка ${visibleSource(source.split('\n').slice(0, stop.line - 1).join('\n') + (stop.line > 1 ? '\n' : '')).split('\n').length}`;
  const code = document.createElement('ol');
  code.className = 'macro-debug-code';
  let current: HTMLElement | null = null;
  for (const [i, x] of visibleLines(source).entries()) {
    const li = document.createElement('li');
    li.dataset.line = String(x.line);
    const key = `${stop.module.toLowerCase()}:${x.line}`;
    const mark = document.createElement('button');
    mark.type = 'button';
    mark.className = 'macro-debug-mark';
    const sync = () => {
      const on = marks.has(key);
      li.classList.toggle('break', on);
      mark.textContent = on ? '●' : String(i + 1);
      mark.setAttribute('aria-pressed', String(on));
    };
    mark.title = `Точка останова в строке ${i + 1}`;
    mark.addEventListener('click', () => { if (!marks.delete(key)) marks.add(key); sync(); });
    const text = document.createElement('code');
    text.textContent = x.text || ' ';
    li.append(mark, text);
    sync();
    if (x.line === stop.line) { li.classList.add('current'); current = li; }
    code.append(li);
  }
  const vars = document.createElement('table');
  vars.className = 'macro-debug-vars';
  vars.innerHTML = '<thead><tr><th>Переменная</th><th>Значение</th><th>Тип</th></tr></thead>';
  const body = document.createElement('tbody');
  for (const v of stop.locals) {
    const tr = document.createElement('tr');
    if (v.global) tr.className = 'global';
    for (const cell of [v.name, v.value, v.type]) tr.append(Object.assign(document.createElement('td'), { textContent: cell }));
    body.append(tr);
  }
  if (!stop.locals.length) body.innerHTML = '<tr><td colspan="3">Переменных пока нет</td></tr>';
  vars.append(body);
  const row = document.createElement('div');
  row.className = 'macro-run-row';
  return new Promise((resolve) => {
    const done = (c: DebugCommand) => {
      window.removeEventListener('keydown', keys, true);
      overlay.classList.remove('macro-debugging');
      overlay.replaceChildren();
      resolve(c);
    };
    const commands: [DebugCommand, string, string][] = [['continue', 'Продолжить', 'F5'], ['into', 'Шаг', 'F8'], ['over', 'Шаг с обходом', 'Shift+F8'], ['out', 'Выйти из процедуры', 'Ctrl+Shift+F8'], ['stop', 'Остановить', '']];
    for (const [c, label, key] of commands) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, title: key ? `${label} (${key})` : label });
      b.dataset.debug = c;
      if (c === 'into') b.className = 'primary';
      b.addEventListener('click', () => done(c));
      row.append(b);
    }
    const keys = (e: KeyboardEvent) => {
      const c: DebugCommand | null = e.code === 'F5' ? 'continue' : e.code === 'F8' ? (e.ctrlKey && e.shiftKey ? 'out' : e.shiftKey ? 'over' : 'into') : null;
      if (!c) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      done(c);
    };
    window.addEventListener('keydown', keys, true);
    const scroll = document.createElement('div');
    scroll.className = 'macro-debug-scroll';
    scroll.append(vars);
    if (note) scroll.append(Object.assign(document.createElement('b'), { textContent: note.title }), Object.assign(document.createElement('pre'), { className: 'macro-debug-note', textContent: note.text }));
    panel.append(title, row, code, scroll);
    overlay.replaceChildren(panel);
    overlay.hidden = false;
    overlay.onkeydown = null;
    current?.scrollIntoView({ block: 'center' });
    row.querySelector<HTMLButtonElement>('button.primary')?.focus();
  });
}
