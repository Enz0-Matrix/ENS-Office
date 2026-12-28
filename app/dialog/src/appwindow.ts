// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтобы окно вело себя как программа, а не как страница: своё меню по правой кнопке вместо браузерного
// («Назад», «Обновить», «Просмотр кода»), без перезагрузки по F5, а в окне РЕД ОС 7 без второй шапки.
import { copyText } from '../../shared/src/platform';
import { showItemsMenu, textField, type ExtraItem } from '../../shared/src/input-menu';

/** Действия письма, которые повторяются в меню (кнопки под письмом). */
const ACTIONS = '.dlg-do-reply, .dlg-do-all, .dlg-do-fwd, .dlg-do-read, .dlg-do-flag, .dlg-do-move, .dlg-do-trash, .dlg-totask, .dlg-do-print, .dlg-asmail';

function itemsFor(target: Element, selected: string): ExtraItem[] {
  const items: ExtraItem[] = [];
  if (selected) items.push(['Копировать', () => { void copyText(selected); }]);
  if (target.closest('[contenteditable="true"]')) {
    if (selected) items.unshift(['Вырезать', () => { document.execCommand('cut'); }]);
    items.push(['Вставить', () => { document.execCommand('paste'); }]);
  }
  const msg = target.closest('.dlg-msg');
  for (const b of msg?.querySelectorAll<HTMLButtonElement>(ACTIONS) ?? []) items.push([b.textContent ?? '', () => b.click()]);
  const row = target.closest<HTMLElement>('.dlg-row');
  if (row) items.push(['Открыть беседу', () => row.click()]);
  return items;
}

function menu(e: MouseEvent, offset: { left: number; top: number } = { left: 0, top: 0 }): void {
  // Поля ввода обслуживает общее меню; Shift+правый щелчок в них оставляет системное (варианты орфографии).
  if (e.defaultPrevented || textField(e.target)) return;
  e.preventDefault();
  const target = e.target as Element;
  const items = itemsFor(target, target.ownerDocument.getSelection()?.toString() ?? '');
  if (items.length) showItemsMenu(items, e.clientX + offset.left, e.clientY + offset.top);
}

/** Письмо «как письмо» лежит в рамке без скриптов: меню в ней подключает сама программа. */
export function frameMenu(frame: HTMLIFrameElement): void {
  frame.addEventListener('load', () => {
    frame.contentDocument?.addEventListener('contextmenu', (e) => menu(e, frame.getBoundingClientRect()));
  });
}

/** `installed`: установленная программа; `helper`: окно Chromium на РЕД ОС 7, у которого своя строка заголовка. */
export function initAppWindow(installed: boolean, helper: boolean): void {
  // Ждём, пока отработают обработчики общего меню и самих элементов (всплытие до window).
  addEventListener('contextmenu', (e) => menu(e));
  if (installed) {
    // Перезагрузка страницы разорвала бы подключение и забыла пароль; «код страницы» программе ни к чему.
    addEventListener('keydown', (e) => {
      const k = e.code;
      if (k === 'F5' || ((e.ctrlKey || e.metaKey) && (k === 'KeyR' || k === 'KeyU'))) e.preventDefault();
    }, true);
  }
  if (!helper) return;
  // Название уже в заголовке окна: состояние ящика и кнопка «Что-то не так» переезжают в строку вкладок.
  document.documentElement.classList.add('dlg-appwindow');
  document.getElementById('tabs')!.append(document.getElementById('src')!, ...document.querySelectorAll('.titlebar .ens-report-button'));
}
