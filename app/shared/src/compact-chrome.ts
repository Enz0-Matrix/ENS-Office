// SPDX-License-Identifier: AGPL-3.0-or-later
// Низкий горизонтальный экран (телефон боком): лента и строка состояния прячутся сами.
// Касание вкладки показывает ленту поверх документа (документ не прыгает), касание документа убирает её.
// Кнопка в строке вкладок возвращает обе панели насовсем; выбор запоминается. Для всех приложений пакета.

import './compact-chrome.css';

export interface CompactChromeOptions {
  app: 'table' | 'text' | 'slides' | 'pdf' | 'dialog';
  /** Строка вкладок ленты (вкладки .tab, активная .active, «Файл» .file). */
  tabs: HTMLElement;
  ribbon: HTMLElement;
  statusbar: HTMLElement;
  /** Рабочая область приложения (CSS-селекторы): касание по ней убирает всплывшую ленту. */
  workArea: string;
}

export function setupCompactChrome({ app, tabs, ribbon, statusbar, workArea }: CompactChromeOptions): void {
  const key = `ens-${app}.compactPinned`;
  let pinned = false;
  try { pinned = localStorage.getItem(key) === '1'; } catch { /* настройка не сохранится */ }
  const low = window.matchMedia('(max-height: 600px)');
  const wide = window.matchMedia('(orientation: landscape)');
  // Клавиатура уменьшает окно и в вертикальном положении: спрашиваем положение самого экрана.
  const landscape = () => screen.orientation?.type ? screen.orientation.type.startsWith('landscape') : wide.matches;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'tab compact-toggle';
  toggle.hidden = true;
  tabs.append(toggle);

  const root = document.documentElement.classList;
  let compact = false;

  const peek = (on: boolean): void => {
    root.toggle('chrome-peek', on);
    ribbon.style.top = on ? `${tabs.getBoundingClientRect().bottom}px` : '';
  };

  const update = (): void => {
    compact = low.matches && landscape();
    const hide = compact && !pinned;
    toggle.hidden = !compact;
    toggle.textContent = pinned ? '▴ Скрыть панели' : '▾ Показать панели';
    toggle.setAttribute('aria-pressed', String(pinned));
    root.toggle('chrome-hidden', hide);
    ribbon.classList.add('compact-ribbon');
    statusbar.classList.add('compact-status');
    peek(false);
  };

  toggle.addEventListener('click', () => {
    pinned = !pinned;
    try { localStorage.setItem(key, pinned ? '1' : '0'); } catch { /* настройка не сохранится */ }
    update();
  });
  // Захват: до того, как лента сменит активную вкладку.
  tabs.addEventListener('click', (e) => {
    const tab = (e.target as Element).closest('.tab');
    if (!compact || pinned || !tab || tab === toggle) return;
    if (tab.classList.contains('file')) peek(false);
    else peek(!(root.contains('chrome-peek') && tab.classList.contains('active')));
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (root.contains('chrome-peek') && (e.target as Element).closest?.(workArea)) peek(false);
  }, true);

  low.addEventListener('change', update);
  wide.addEventListener('change', update);
  screen.orientation?.addEventListener('change', update);
  window.addEventListener('resize', () => { if ((low.matches && landscape()) !== compact) update(); });
  update();
}
