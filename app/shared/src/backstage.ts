// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» (Backstage) всех приложений, как в Office 2021–2024 (ADR-047). За основу взято меню ENS-Table:
// слева разделы, логотип и сведения о программе, справа содержимое. Общее здесь: каркас, «назад» и Esc, заготовки
// страниц и списки «Закреплённые» и «Последние». Приложение перечисляет разделы и наполняет свои страницы.
// Значки приходят от приложения (ENS-Dialog не тянет общий набор). Классы .backstage и .bs-* в styles.css.

import logoUrl from './assets/logo-128.png?inline';
import { command, run } from './commands';
import { showCredits } from './eggs';

export interface NavItem {
  /** Раздел (попадает в data-go). */
  id: string;
  icon: string;
  label: string;
  title?: string;
  /** Есть — пункт действует сразу (меню закрывается), нет — открывает страницу. */
  run?: () => void;
}

const item = (id: string, icon: string, label: string) => (run?: () => void): NavItem => ({ id, icon, label, ...(run ? { run } : {}) });

/** Общие разделы: одинаковые названия и значки во всех приложениях. С функцией — действие, без неё — страница. */
export const NAV = {
  info: item('info', 'info', 'Сведения'),
  new: item('new', 'document_add', 'Создать'),
  open: item('open', 'folder_open', 'Открыть'),
  save: item('save', 'save', 'Сохранить'),
  saveAs: item('saveAs', 'save_edit', 'Сохранить как'),
  print: item('print', 'print', 'Печать'),
  close: item('close', 'dismiss', 'Закрыть'),
  options: item('options', 'settings', 'Параметры'),
};

export interface FileRef { path: string; title: string; kind?: 'file' | 'folder' }

export interface FileLists {
  pinned: FileRef[];
  recent: FileRef[];
  open(file: FileRef): void;
  pin(file: FileRef): void;
  unpin(file: FileRef): void;
  /** Есть — у строки кнопка «Убрать из списка» (сам файл не удаляется). */
  forget?(file: FileRef): void;
  /** Свои действия по правому щелчку на строке. */
  menu?(file: FileRef, pinned: boolean, e: MouseEvent): void;
  emptyPinned: string;
  emptyRecent: string;
  /** Кнопки под списком закреплённых («Закрепить файл…»). */
  pinActions?: HTMLElement;
}

/** Заготовки для наполнения страницы. */
export interface Page {
  body: HTMLElement;
  h1(text: string): HTMLElement;
  h2(text: string): HTMLElement;
  /** Абзац приглушённым цветом. */
  p(text: string): HTMLElement;
  actions(...buttons: HTMLElement[]): void;
  /** Кнопка-строка со значком: закрывает меню и выполняет действие. */
  button(icon: string, label: string, action: () => void): HTMLButtonElement;
  /** То же для команды; если команды в программе нет, кнопка неактивна. */
  command(icon: string, label: string, id: string): HTMLButtonElement;
  /** Плитка «Создать»; preview — разметка миниатюры. */
  tile(preview: string, label: string, action: () => void, hint?: string): HTMLButtonElement;
  /** Флажок в «Параметрах». */
  check(label: string, on: boolean, set: (on: boolean) => void): HTMLInputElement;
  lists(files: FileLists): void;
  /** Перерисовать эту же страницу. */
  redraw(): void;
  close(): void;
}

export interface BackstageConfig {
  product: string;
  version: string;
  /** Дополнительный класс корня: свои размеры плиток и т. п. */
  className?: string;
  icon: (name: string, size: 20 | 24) => string;
  /** Разделы сверху; 'sep' — черта. */
  nav: (NavItem | 'sep')[];
  /** Разделы внизу колонки («Параметры»). */
  bottom: NavItem[];
  pages: Record<string, (page: Page) => void>;
  donateUrl?: string;
  onToggle?: (open: boolean) => void;
}

export interface Backstage {
  show(section?: string): void;
  hide(): void;
  isOpen(): boolean;
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function createBackstage(config: BackstageConfig): Backstage {
  const root = document.createElement('div');
  root.className = `backstage${config.className ? ` ${config.className}` : ''}`;
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Меню «Файл»');
  document.body.append(root);
  const items = [...config.nav.filter((x): x is NavItem => x !== 'sep'), ...config.bottom];

  function hide(): void {
    if (root.hidden) return;
    root.hidden = true;
    config.onToggle?.(false);
  }

  document.addEventListener('keydown', (e) => {
    if (root.hidden || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    hide();
  }, true);

  const navButton = (n: NavItem | 'sep'): string => (n === 'sep' ? '<hr>'
    : `<button type="button" data-go="${n.id}"${n.title ? ` title="${escapeHtml(n.title)}"` : ''}>${config.icon(n.icon, 20)}${escapeHtml(n.label)}</button>`);

  function show(section = 'info'): void {
    root.innerHTML = `
      <nav class="bs-nav">
        <button type="button" class="bs-back" data-go="back" title="Назад (Esc)" aria-label="Закрыть меню">${config.icon('arrow_left', 24)}</button>
        ${config.nav.map(navButton).join('')}
        <div class="bs-spacer"></div>
        ${config.bottom.map(navButton).join('')}
        ${config.donateUrl ? `<a class="bs-donate" href="${escapeHtml(config.donateUrl)}" target="_blank" rel="noopener">♥ Поддержать проект</a>` : ''}
        <div class="bs-about">
          <img class="bs-logo" src="${logoUrl}" alt="ENS-Office" width="64" height="64"><br>
          ENS-Office · ${escapeHtml(config.product)} <span class="bs-ver">${escapeHtml(config.version)}</span><br>
          Автор: Н. С. Едренников<br>
          Лицензия: GNU AGPL-3.0-or-later<br>
          или коммерческая лицензия<br>
          Обратная связь: <a href="mailto:n.edrennikov@yandex.ru">n.edrennikov@yandex.ru</a><br>
          Новости: <a href="https://t.me/ENS_Office" target="_blank" rel="noopener">t.me/ENS_Office</a>
          ${command('help.whatsNew') ? '<br><span class="bs-whatsnew" role="link" tabindex="0" data-go="whatsNew">Что нового в этой версии</span>' : ''}
        </div>
      </nav>
      <section class="bs-body"></section>`;
    root.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go!)));
    root.querySelector('.bs-whatsnew')?.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go('whatsNew'); });
    // Пасхалка: семь щелчков по логотипу подряд — экран авторов.
    let taps = 0, timer = 0;
    root.querySelector('.bs-logo')!.addEventListener('click', () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => (taps = 0), 1500);
      if (++taps >= 7) { taps = 0; hide(); showCredits(); }
    });
    root.hidden = false;
    config.onToggle?.(true);
    render(section);
    root.querySelector<HTMLElement>(`[data-go="${section}"]`)?.focus();
  }

  function go(target: string): void {
    if (target === 'back') { hide(); return; }
    if (target === 'whatsNew') { hide(); run('help.whatsNew'); return; }
    const found = items.find((n) => n.id === target);
    if (found?.run) { hide(); found.run(); return; }
    render(target);
  }

  function render(section: string): void {
    root.querySelectorAll<HTMLElement>('.bs-nav button[data-go]').forEach((b) => b.classList.toggle('active', b.dataset.go === section));
    const body = root.querySelector<HTMLElement>('.bs-body')!;
    body.replaceChildren();
    config.pages[section]?.(page(body, section));
  }

  function page(body: HTMLElement, section: string): Page {
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
      const e = document.createElement(tag);
      e.textContent = text;
      e.className = cls;
      body.append(e);
      return e;
    };
    const button = (iconName: string, label: string, action: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bs-wide';
      b.innerHTML = `${config.icon(iconName, 24)}<span>${escapeHtml(label)}</span>`;
      b.addEventListener('click', () => { hide(); action(); });
      return b;
    };
    const redraw = (): void => render(section);
    const row = (files: FileLists, file: FileRef, pinned: boolean): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = 'bs-recent-row';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'bs-recent-item';
      open.innerHTML = `${config.icon(file.kind === 'folder' ? 'folder_open' : 'document', 24)}<span><b>${escapeHtml(file.title)}</b><br><small>${escapeHtml(file.path)}</small></span>`;
      open.addEventListener('click', () => { hide(); files.open(file); });
      const small = (text: string, title: string, action: () => void): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bs-pin';
        b.textContent = text;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.addEventListener('click', () => { action(); redraw(); });
        return b;
      };
      wrap.append(open, small(pinned ? '★' : '☆', pinned ? 'Открепить' : 'Закрепить', () => (pinned ? files.unpin(file) : files.pin(file))));
      if (files.forget) wrap.append(small('✕', 'Убрать из списка (сам файл не удаляется)', () => files.forget!(file)));
      if (files.menu) wrap.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); files.menu!(file, pinned, e); });
      return wrap;
    };
    return {
      body,
      h1: (text) => add('h1', text),
      h2: (text) => add('h2', text),
      p: (text) => add('p', text, 'bs-muted'),
      actions: (...buttons) => add('div', '', 'bs-actions').append(...buttons),
      button,
      command: (iconName, label, id) => {
        const b = button(iconName, label, () => run(id));
        b.disabled = !command(id);
        return b;
      },
      tile: (preview, label, action, hint) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bs-tile';
        if (hint) b.title = hint;
        b.innerHTML = `${preview}<span>${escapeHtml(label)}</span>`;
        b.addEventListener('click', () => { hide(); action(); });
        return b;
      },
      check: (label, on, set) => {
        const l = add('label', '', 'bs-row');
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.checked = on;
        c.addEventListener('change', () => set(c.checked));
        l.append(c, ` ${label}`);
        return c;
      },
      lists: (files) => {
        const box = (cls: string, list: FileRef[], empty: string, pinned: (f: FileRef) => boolean): void => {
          const b = add('div', '', cls);
          if (!list.length) b.append(Object.assign(document.createElement('p'), { className: 'bs-muted', textContent: empty }));
          for (const f of list) b.append(row(files, f, pinned(f)));
        };
        add('h2', 'Закреплённые');
        box('bs-pinned bs-recent', files.pinned, files.emptyPinned, () => true);
        if (files.pinActions) body.append(files.pinActions);
        add('h2', 'Последние');
        box('bs-recent', files.recent, files.emptyRecent, (f) => files.pinned.some((x) => x.path === f.path));
      },
      redraw,
      close: hide,
    };
  }

  return { show, hide, isOpen: () => !root.hidden };
}

/** Списки «Последние» и «Закреплённые» в хранилище браузера: `ens-<app>.recent` и `ens-<app>.pinned`. */
export function fileStore(app: 'text' | 'slides' | 'pdf') {
  const keys = { recent: `ens-${app}.recent`, pinned: `ens-${app}.pinned` };
  const load = (k: string): FileRef[] => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const store = (k: string, v: FileRef[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* без хранилища — до закрытия окна */ } };
  const without = (k: string, path: string) => load(k).filter((x) => x.path !== path);
  return {
    pinned: (): FileRef[] => load(keys.pinned),
    recent: (): FileRef[] => load(keys.recent),
    /** Файл открыт или сохранён: в начало «Последних» (не больше 20). */
    remember: (path: string, title: string): void => store(keys.recent, [{ path, title }, ...without(keys.recent, path)].slice(0, 20)),
    pin: (f: FileRef): void => store(keys.pinned, [{ path: f.path, title: f.title }, ...without(keys.pinned, f.path)]),
    unpin: (f: FileRef): void => store(keys.pinned, without(keys.pinned, f.path)),
    forget: (f: FileRef): void => { store(keys.recent, without(keys.recent, f.path)); store(keys.pinned, without(keys.pinned, f.path)); },
  };
}
