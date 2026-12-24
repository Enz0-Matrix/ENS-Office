// SPDX-License-Identifier: AGPL-3.0-or-later
// Своё контекстное меню полей ввода (строка формул, имя ячейки, поля окон): «Вырезать, Копировать, Вставить, Выделить всё».
// Раньше в полях оставалось меню браузера; в Chromium на РЕД ОС оно показывает лишние пункты («Назад», «Обновить»,
// «Сохранить как…»), а «Обновить» перезапускает программу и уносит несохранённый документ.
import { readText } from './platform';

const NON_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden']);

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Поле, для которого показываем меню: текстовое поле ввода или textarea. */
export function textField(t: EventTarget | null): Field | null {
  if (!(t instanceof Element)) return null;
  const el = t.closest('input, textarea');
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLInputElement && !NON_TEXT.has(el.type)) return el;
  return null;
}

let menu: HTMLElement | null = null;

export function hideInputMenu(): void {
  if (menu) menu.hidden = true;
}

async function paste(f: Field): Promise<void> {
  let text = '';
  try { text = await readText(); } catch { return; }
  if (!text) return;
  f.focus();
  // execCommand сохраняет историю отмены поля; запасной путь — прямая запись.
  if (!document.execCommand('insertText', false, text)) {
    const a = f.selectionStart ?? f.value.length, b = f.selectionEnd ?? a;
    f.setRangeText(text, a, b, 'end');
    f.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function shell(): HTMLElement {
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'context-menu ctx-input';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    // Нажатие на пункт не должно уводить фокус и выделение из поля.
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.append(menu);
  }
  return menu;
}

function build(f: Field): HTMLElement {
  const menu = shell();
  const hasSel = (f.selectionStart ?? 0) !== (f.selectionEnd ?? 0);
  const ro = f.readOnly || f.disabled;
  const items: [string, string, boolean, () => void][] = [
    ['Вырезать', 'Ctrl+X', hasSel && !ro, () => { f.focus(); document.execCommand('cut'); }],
    ['Копировать', 'Ctrl+C', hasSel, () => { f.focus(); document.execCommand('copy'); }],
    ['Вставить', 'Ctrl+V', !ro, () => { void paste(f); }],
    ['Выделить всё', 'Ctrl+A', f.value.length > 0, () => { f.focus(); f.select(); }],
  ];
  menu.replaceChildren(...items.map(([label, key, on, act]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.disabled = !on;
    const s = document.createElement('span'); s.textContent = label;
    const k = document.createElement('small'); k.textContent = key;
    b.append(s, k);
    b.addEventListener('click', () => { hideInputMenu(); act(); });
    return b;
  }));
  return menu;
}

export type ExtraItem = [label: string, act: () => void];
let extra: ((f: Field, x: number, y: number) => Promise<ExtraItem[]> | null) | null = null;

/** Добавить пункты над обычными (варианты замены слова с ошибкой). Они могут прийти чуть позже открытия меню. */
export function setInputMenuExtra(f: typeof extra): void {
  extra = f;
}

const button = (label: string, act: () => void): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'menuitem');
  b.append(Object.assign(document.createElement('span'), { textContent: label }));
  b.addEventListener('click', () => { hideInputMenu(); act(); });
  return b;
};

/** Показать меню только из своих пунктов (редактируемая область без своего меню). */
export function showItemsMenu(items: ExtraItem[], x: number, y: number): void {
  const m = shell();
  m.replaceChildren(...items.map(([label, act]) => button(label, act)));
  place(m, x, y);
}

/** Показать меню у точки (x, y) для поля f. */
export function showInputMenu(f: Field, x: number, y: number): void {
  const m = build(f);
  place(m, x, y);
  const first = m.firstElementChild;
  void extra?.(f, x, y)?.then((items) => {
    // Пока ждали, меню закрыли или открыли для другого поля.
    if (m.hidden || m.firstElementChild !== first || !items.length) return;
    m.prepend(...items.map(([label, act]) => button(label, act)), Object.assign(document.createElement('hr'), { className: 'ctx-sep' }));
    place(m, x, y);
  });
}

function place(m: HTMLElement, x: number, y: number): void {
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.max(0, Math.min(x, innerWidth - r.width - 4))}px`;
  m.style.top = `${Math.max(0, Math.min(y, innerHeight - r.height - 4))}px`;
}

let installed = false;

/** Подключить меню ко всем полям ввода страницы (один раз). Вызывать при запуске редактора. */
export function installInputMenu(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('contextmenu', (e) => {
    const f = textField(e.target);
    if (!f) return;
    // Shift + правый щелчок оставляет системное меню (исправление орфографии).
    if (e.shiftKey) { hideInputMenu(); return; }
    e.preventDefault();
    if (document.activeElement !== f) f.focus();
    showInputMenu(f, e.clientX, e.clientY);
  });
  document.addEventListener('mousedown', (e) => { if (menu && !menu.hidden && !menu.contains(e.target as Node)) hideInputMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideInputMenu(); }, true);
  addEventListener('blur', hideInputMenu);
  addEventListener('resize', hideInputMenu);
}
