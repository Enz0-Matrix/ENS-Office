// SPDX-License-Identifier: AGPL-3.0-or-later
// Одна верхняя строка в окне РЕД ОС 7 (все приложения). Помощник открывает системный Chromium в режиме
// приложения: у такого окна уже есть своя строка с названием и кнопками, и наша шапка под ней была бы второй.
// Шапка скрывается, а нужное из неё переезжает в строку вкладок. Имя документа приложение пишет в document.title,
// его показывает строка окна. В Tauri системной строки нет, в браузере и на телефоне всё остаётся как было.
import { isLocalApp } from './platform';

/** Что переезжает в строку вкладок: быстрый доступ, поиск команд, «Что-то не так». */
const MOVED = ['.quick-access', '.search', '.ens-report-button'];

/** Вызывать после того, как в шапке появились все кнопки. `extra` — своё приложения (селекторы внутри шапки). */
export function initAppWindow(extra: string[] = []): void {
  if (!isLocalApp) return;
  const header = document.querySelector('header.titlebar');
  const tabs = document.getElementById('tabs');
  if (!header || !tabs) return;
  document.documentElement.classList.add('ens-appwindow');
  for (const selector of [...MOVED, ...extra]) {
    const element = header.querySelector(selector);
    if (element) tabs.append(element);
  }
  // Высота окна для документа изменилась: сетка и листы пересчитываются.
  window.dispatchEvent(new Event('resize'));
}
