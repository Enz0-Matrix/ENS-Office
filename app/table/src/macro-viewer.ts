// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Макросы: просмотр кода» (ADR-039, этап 0.1): список модулей VBA книги и их исходный текст.
// Только чтение: код не исполняется и не меняется, файл остаётся прежним. Разбор vbaProject.bin делает движок.
import type { Model } from './engine';

export interface VbaModule { name: string; kind: string; source: string }

const KIND: Record<string, string> = { standard: 'Модуль', document: 'Книга, лист или класс', unknown: 'Модуль' };

/** Модули книги или причина, почему их прочитать нельзя. */
export function readModules(m: Model): { modules: VbaModule[]; error?: string } {
  try {
    if (!m.hasMacros?.()) return { modules: [] };
    return { modules: (m.vbaModules?.() ?? []) as VbaModule[] };
  } catch (e) {
    return { modules: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export function openMacroViewer(m: Model, focus: () => void): void {
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; overlay.replaceChildren(); focus(); };
  const { modules, error } = readModules(m);
  const box = document.createElement('div');
  box.className = 'modal macro-viewer';
  const h = document.createElement('h2');
  h.textContent = 'Макросы: просмотр кода';
  const note = document.createElement('p');
  note.textContent = 'Только чтение. Макросы не выполняются, в файле остаются без изменений.';
  box.append(h, note);
  if (error) {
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
    const code = document.createElement('pre');
    code.className = 'macro-viewer-code';
    code.tabIndex = 0;
    const show = (i: number) => {
      [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
      code.textContent = modules[i].source;
      code.scrollTop = 0;
    };
    modules.forEach((mod, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.dataset.module = mod.name;
      li.tabIndex = 0;
      li.title = KIND[mod.kind] ?? KIND.unknown;
      li.textContent = mod.name;
      li.addEventListener('click', () => show(i));
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(i); } });
      list.append(li);
    });
    wrap.append(list, code);
    box.append(wrap);
    show(0);
  }
  const row = document.createElement('div');
  row.className = 'modal-actions';
  const ok = document.createElement('button');
  ok.className = 'primary';
  ok.id = 'macro-viewer-close';
  ok.textContent = 'Закрыть';
  ok.addEventListener('click', close);
  row.append(ok);
  box.append(row);
  overlay.replaceChildren(box);
  overlay.hidden = false;
  overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  ok.focus();
}
