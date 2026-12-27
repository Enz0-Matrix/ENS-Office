// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Словарь», одно для всех редакторов: свои слова, которые проверка орфографии не подчёркивает;
// для фамилий — сразу все формы.

import { addWords, BUILTIN_WORDS, removeWord, userWords } from './userdict';

type Props<K extends keyof HTMLElementTagNameMap> = Partial<HTMLElementTagNameMap[K]>;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** Наполнить окно редактора (свой `.modal`). */
export function dictContent(box: HTMLElement, close: () => void): void {
  const input = el('input', { type: 'text', placeholder: 'Слово или фамилия' });
  input.setAttribute('aria-label', 'Новое слово');
  const forms = el('input', { type: 'checkbox', checked: true });
  const list = el('div', { className: 'dict-list' });
  const status = el('p', { className: 'dict-status' });
  status.setAttribute('role', 'status');
  const draw = (): void => {
    const words = userWords();
    list.replaceChildren(...(words.length ? words.map((w) => el('div', { className: 'dict-row' },
      el('span', { textContent: w }),
      el('button', { type: 'button', textContent: 'Удалить', title: `Удалить «${w}» из словаря`, onclick: () => { removeWord(w); draw(); input.focus(); } }))) : [el('p', { className: 'dict-empty', textContent: 'Своих слов пока нет.' })]));
  };
  const add = (): void => {
    const w = input.value.trim();
    if (!w) return;
    const added = addWords(w, forms.checked);
    status.textContent = added.length ? `В словарь добавлено: ${added.join(', ')}` : /\s/.test(w) ? 'Добавляется по одному слову.' : 'Это слово уже есть в словаре';
    input.value = '';
    input.focus();
    draw();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  box.append(
    el('h2', { textContent: 'Словарь' }),
    el('p', { textContent: 'Слова из словаря проверка орфографии не подчёркивает. Словарь хранится на этом компьютере.' }),
    el('div', { className: 'dlg-row' }, el('label', { textContent: 'Новое слово' }), input, el('button', { type: 'button', className: 'primary', textContent: 'Добавить', onclick: add })),
    el('label', { className: 'dict-forms' }, forms, ' Для фамилии на -ов, -ев, -ин добавить все формы (Иванов, Иванова, Иванову…)'),
    status,
    list,
    el('p', { className: 'dict-builtin', textContent: `Встроено в программу: ${BUILTIN_WORDS.slice(0, 3).join(', ')} и другие формы (${BUILTIN_WORDS.length}).` }),
    el('div', { className: 'dlg-actions' }, el('button', { type: 'button', textContent: 'Закрыть', onclick: close })),
  );
  draw();
  input.focus();
}

/** Окно поверх программы — для редакторов без своей заготовки окон. */
export function openDictionary(): void {
  if (document.querySelector('.dict-overlay')) return;
  const returnTo = document.activeElement as HTMLElement | null;
  const overlay = el('div', { className: 'overlay dict-overlay' });
  const box = el('div', { className: 'modal small' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Словарь');
  box.tabIndex = -1;
  const close = (): void => { overlay.remove(); returnTo?.focus?.(); };
  // Пока окно открыто, клавиши не доходят до программы.
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  overlay.append(box);
  document.body.append(overlay);
  dictContent(box, close);
}
