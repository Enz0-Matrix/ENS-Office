// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-PDF, как в остальных программах ENS-Office: слева разделы, логотип и сведения о программе,
// справа содержимое. Вид и классы общие (app/shared, styles.css: .backstage, .bs-*); за образец взят
// app/slides/src/backstage.ts.

import { boltApply } from '../../shared/src/bolt';
import { run } from '../../shared/src/commands';
import { showCredits } from '../../shared/src/eggs';
import { icon } from '../../shared/src/ribbon';
import { saveSettings, settings } from '../../shared/src/settings';
import { isMobile } from '../../shared/src/mobile';
import { showBackups } from '../../shared/src/mobile-backups';
import logoUrl from '../../shared/src/assets/logo-128.png?inline';
import { APP_VERSION } from './version';

export interface FileMenuHost {
  /** null — ничего не открыто. */
  info(): { title: string; path: string; dirty: boolean; pages: number; signed: boolean } | null;
  isDesktop: boolean;
  /** Открыть документ с диска по пути (настольная версия). */
  openPath(path: string): void;
}

type Section = 'info' | 'new' | 'open' | 'print' | 'options';

interface FileRef { path: string; title: string }
const RECENT = 'ens-pdf.recent';
const PINNED = 'ens-pdf.pinned';
const load = (k: string): FileRef[] => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const store = (k: string, v: FileRef[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* без хранилища — до закрытия окна */ } };
const titleOf = (path: string) => path.split(/[\\/]/).pop()!;

/** Файл открыт или сохранён: в начало списка «Последние» (не больше 20). */
export function rememberFile(path: string): void {
  if (path.startsWith('content://')) return; // Android: доступ по адресу не переживает перезапуск
  store(RECENT, [{ path, title: titleOf(path) }, ...load(RECENT).filter((r) => r.path !== path)].slice(0, 20));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

let host: FileMenuHost;
const root = document.createElement('div');
root.className = 'backstage pdf-backstage';
root.hidden = true;
root.setAttribute('role', 'dialog');
root.setAttribute('aria-label', 'Меню «Файл»');

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  document.body.append(root);
  document.addEventListener('keydown', (e) => {
    if (root.hidden || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    hideFileMenu();
  }, true);
}

export const fileMenuOpen = (): boolean => !root.hidden;
export function hideFileMenu(): void { root.hidden = true; }

export function showFileMenu(): void {
  const section: Section = host.info() ? 'info' : 'open';
  root.innerHTML = `
    <nav class="bs-nav">
      <button class="bs-back" data-go="back" title="Назад (Esc)" aria-label="Закрыть меню">${icon('arrow_left', 24)}</button>
      <button data-go="info">${icon('info', 20)}Сведения</button>
      <button data-go="new">${icon('document_add', 20)}Создать</button>
      <button data-go="open">${icon('folder_open', 20)}Открыть</button>
      <hr>
      <button data-go="save">${icon('save', 20)}${host.isDesktop ? 'Сохранить' : 'Сохранить копию'}</button>
      ${host.isDesktop ? `<button data-go="saveAs">${icon('save_edit', 20)}Сохранить как</button>` : ''}
      <button data-go="export">${icon('image', 20)}Листы в картинки</button>
      <button data-go="print">${icon('print', 20)}Печать</button>
      <div class="bs-spacer"></div>
      <button data-go="options">${icon('settings', 20)}Параметры</button>
      <div class="bs-about">
        <img class="bs-logo" src="${logoUrl}" alt="ENS-Office" width="64" height="64"><br>
        ENS-Office · ENS-PDF ${esc(APP_VERSION)}<br>
        Автор: Н. С. Едренников<br>
        Лицензия: GNU AGPL-3.0-or-later<br>
        или коммерческая лицензия<br>
        Обратная связь: <a href="mailto:n.edrennikov@yandex.ru">n.edrennikov@yandex.ru</a><br>
        Новости: <a href="https://t.me/ENS_Office" target="_blank" rel="noopener">t.me/ENS_Office</a>
        <br><span class="bs-whatsnew" role="link" tabindex="0" data-go="whatsNew">Что нового в этой версии</span>
      </div>
    </nav>
    <section class="bs-body"></section>`;
  root.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go!)));
  // Пасхалка: семь щелчков по логотипу — экран авторов.
  let taps = 0;
  root.querySelector('.bs-logo')?.addEventListener('click', () => { if (++taps >= 7) { taps = 0; hideFileMenu(); showCredits(); } });
  root.hidden = false;
  render(section);
  root.querySelector<HTMLElement>(`[data-go="${section}"]`)?.focus();
}

function go(target: string): void {
  const now = (id: string) => { hideFileMenu(); run(id); };
  if (target === 'back') hideFileMenu();
  else if (target === 'whatsNew') now('help.whatsNew');
  else if (target === 'save') now('file.save');
  else if (target === 'export') now('file.exportImages');
  else if (target === 'saveAs') now('file.saveAs');
  else render(target as Section);
}

/** Кнопка-строка, запускающая команду. */
function wide(iconName: string, label: string, id: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'bs-wide';
  b.innerHTML = `${icon(iconName, 24)}<span>${esc(label)}</span>`;
  b.addEventListener('click', () => { hideFileMenu(); run(id); });
  return b;
}

function render(section: Section): void {
  root.querySelectorAll('.bs-nav button[data-go]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.go === section));
  const body = root.querySelector<HTMLElement>('.bs-body')!;
  body.replaceChildren();
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; e.className = cls; body.append(e); return e; };
  const actions = (...b: HTMLElement[]) => add('div', '', 'bs-actions').append(...b);

  if (section === 'info') {
    add('h1', 'Сведения');
    const d = host.info();
    if (!d) { add('p', 'Документ не открыт.', 'bs-muted'); actions(wide('folder_open', 'Открыть PDF…', 'file.open')); return; }
    add('h2', `${d.title}${d.dirty ? ' — есть несохранённые изменения' : ''}`);
    add('p', d.path || (host.isDesktop ? 'Документ ещё не связан с файлом на диске' : 'Документ открыт в браузере: «Сохранить копию» скачивает файл'), 'bs-muted');
    add('p', `Листов: ${d.pages}`, 'bs-muted');
    if (d.signed) add('p', 'В файле есть электронная подпись: после изменений она станет недействительной.', 'bs-muted');
    add('p', 'Исходный файл не перезаписывается без вопроса.', 'bs-muted');
  } else if (section === 'new') {
    add('h1', 'Создать');
    const grid = add('div', '', 'bs-tiles');
    for (const [arg, title] of [['', 'Пустой лист A4'], ['landscape', 'Альбомный лист A4']]) {
      const b = document.createElement('button');
      b.className = 'bs-tile';
      b.innerHTML = `<span class="bs-page ${arg}"></span><span>${esc(title)}</span>`;
      b.addEventListener('click', () => { hideFileMenu(); run('file.new', arg); });
      grid.append(b);
    }
  } else if (section === 'print') {
    add('h1', 'Печать');
    add('p', 'Листы печатаются как на экране, с пометками. Чтобы получить PDF-копию с картинками вместо текста, в окне печати выберите «Сохранить как PDF».', 'bs-muted');
    actions(wide('print', 'Печать… (Ctrl+P)', 'file.print'));
  } else if (section === 'open') {
    add('h1', 'Открыть');
    actions(wide('folder_open', 'Обзор…', 'file.open'));
    if (!host.isDesktop) { add('p', 'В браузере список последних файлов не ведётся: у страницы нет доступа к путям на диске.', 'bs-muted'); return; }
    // Телефон: «Последние» не переживают перезапуск, зато здесь прежнее содержимое перезаписанных файлов.
    if (isMobile) { void showBackups(body, (path) => { hideFileMenu(); host.openPath(path); }); return; }
    const pinned = load(PINNED), recent = load(RECENT);
    const small = (text: string, title: string, act: () => void) => {
      const b = document.createElement('button');
      b.className = 'bs-pin';
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', act);
      return b;
    };
    const row = (r: FileRef) => {
      const isPinned = pinned.some((x) => x.path === r.path);
      const wrap = document.createElement('div');
      wrap.className = 'bs-recent-row';
      const b = document.createElement('button');
      b.className = 'bs-recent-item';
      b.innerHTML = `${icon('document', 24)}<span><b>${esc(r.title)}</b><br><small>${esc(r.path)}</small></span>`;
      b.addEventListener('click', () => { hideFileMenu(); host.openPath(r.path); });
      wrap.append(
        b,
        small(isPinned ? '★' : '☆', isPinned ? 'Убрать из избранного' : 'В избранное', () => { store(PINNED, isPinned ? pinned.filter((x) => x.path !== r.path) : [r, ...pinned]); render('open'); }),
        small('✕', 'Убрать из списка (сам файл не удаляется)', () => { store(RECENT, recent.filter((x) => x.path !== r.path)); store(PINNED, pinned.filter((x) => x.path !== r.path)); render('open'); }),
      );
      return wrap;
    };
    const list = (title: string, items: FileRef[], empty: string) => {
      add('h2', title);
      const box = add('div', '', 'bs-recent');
      if (!items.length) box.append(Object.assign(document.createElement('p'), { className: 'bs-muted', textContent: empty }));
      for (const r of items) box.append(row(r));
    };
    list('Избранное', pinned, 'Звёздочка у документа в «Последних» добавляет его сюда.');
    list('Последние', recent, 'Здесь появятся документы, которые вы открывали или сохраняли.');
  } else {
    add('h1', 'Параметры');
    const check = (label: string, on: boolean, set: (v: boolean) => void) => {
      const l = add('label', '', 'bs-row');
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.checked = on;
      c.addEventListener('change', () => { set(c.checked); saveSettings(); });
      l.append(c, ` ${label}`);
    };
    check('Показывать заставку при запуске', settings.startupSplash !== false, (v) => { settings.startupSplash = v; });
    add('h2', 'Помощник');
    check('«У. Болт»: необязательный спутник в углу окна (скептик, но добрый)', settings.helper, (v) => { settings.helper = v; boltApply(); });
    actions(wide('paint_brush', 'Тема оформления…', 'view.theme'));
    add('p', 'Параметры хранятся на этом компьютере.', 'bs-muted');
  }
}
