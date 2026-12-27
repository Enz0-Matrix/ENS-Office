// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-Slides (Backstage), как в ENS-Text и ENS-Table: слева разделы, логотип и сведения о программе,
// справа содержимое. Вид и классы общие (app/shared, styles.css: .backstage, .bs-*); за образец взят
// app/text/src/backstage-ui.ts.

import { command, run } from '../../shared/src/commands';
import { icon } from '../../shared/src/ribbon';
import { saveSettings, settings } from '../../shared/src/settings';
import { boltApply } from '../../shared/src/bolt';
import { showCredits } from '../../shared/src/eggs';
import logoUrl from '../../shared/src/assets/logo-128.png?inline';
import { popMenu } from './popmenu';
import { MOTION_KEY, reducedMotion } from './transitions';
import { APP_VERSION } from './version';

export interface FileMenuHost {
  info(): { title: string; path: string; dirty: boolean; slides: number };
  isDesktop: boolean;
  /** Открыть презентацию с диска по пути (настольная версия). */
  openPath(path: string): void;
}

type Section = 'info' | 'new' | 'open' | 'print' | 'options';

interface FileRef { path: string; title: string; at?: number }
const RECENT = 'ens-slides.recent';
const PINNED = 'ens-slides.pinned';
const load = (k: string): FileRef[] => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const store = (k: string, v: FileRef[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* без хранилища — до закрытия окна */ } };
const titleOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.(pptx|odp|ppt|pps|pot)$/i, '');

/** Файл открыт или сохранён: в начало списка «Последние» (не больше 20). */
export function rememberFile(path: string): void {
  if (path.startsWith('content://')) return; // Android: доступ по адресу не переживает перезапуск
  if (!/[\\/]/.test(path)) return; // в браузере пути нет — список не ведём
  store(RECENT, [{ path, title: titleOf(path), at: Date.now() }, ...load(RECENT).filter((r) => r.path !== path)].slice(0, 20));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

let host: FileMenuHost;
const root = document.createElement('div');
root.className = 'backstage slides-backstage';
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

export function showFileMenu(section: Section = 'info'): void {
  root.innerHTML = `
    <nav class="bs-nav">
      <button class="bs-back" data-go="back" title="Назад (Esc)" aria-label="Закрыть меню">${icon('arrow_left', 24)}</button>
      <button data-go="info">${icon('info', 20)}Сведения</button>
      <button data-go="new">${icon('document_add', 20)}Создать</button>
      <button data-go="open">${icon('folder_open', 20)}Открыть</button>
      <hr>
      <button data-go="save">${icon('save', 20)}Сохранить</button>
      <button data-go="saveAs">${icon('save_edit', 20)}Сохранить как</button>
      <button data-go="print">${icon('print', 20)}Печать</button>
      <div class="bs-spacer"></div>
      <button data-go="options">${icon('settings', 20)}Параметры</button>
      <div class="bs-about">
        <img class="bs-logo" src="${logoUrl}" alt="ENS-Office" width="64" height="64"><br>
        ENS-Office · ENS-Slides ${esc(APP_VERSION)}<br>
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
  else if (target === 'saveAs') now('file.saveAs');
  else render(target as Section);
}

/** Кнопка-строка, запускающая команду. */
function wide(iconName: string, label: string, id: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'bs-wide';
  b.innerHTML = `${icon(iconName, 24)}<span>${esc(label)}</span>`;
  b.disabled = !command(id);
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
    const d = host.info();
    add('h1', 'Сведения');
    add('h2', `${d.title}${d.dirty ? ' — есть несохранённые изменения' : ''}`);
    add('p', d.path || (host.isDesktop ? 'Презентация ещё не сохранялась' : 'Презентация открыта в браузере: «Сохранить» скачивает файл .pptx'), 'bs-muted');
    add('p', `Слайдов: ${d.slides}`, 'bs-muted');
    add('p', 'Открытый чужой файл не перезаписывается: «Сохранить» предложит новое имя.', 'bs-muted');
    actions(wide('print', 'Печать и PDF', 'file.print'), wide('document', 'Что нового', 'help.whatsNew'));
  } else if (section === 'new') {
    add('h1', 'Создать');
    const grid = add('div', '', 'bs-tiles');
    for (const [id, title, hint] of [['file.new', 'Новая презентация', 'Пустой титульный слайд'], ['file.tpl.odna-mysl', 'Одна мысль', 'Одна мысль на слайд'], ['file.tpl.dannye', 'Данные говорят', 'Выводы из цифр'], ['file.tpl.istoriya', 'История', 'Рассказ по шагам'], ['file.tpl.priyomy', 'Приёмы анимации', '3D-прокрутка, триггер, путь']]) {
      const b = document.createElement('button');
      b.className = 'bs-tile';
      b.title = hint;
      b.innerHTML = `<span class="bs-page"></span><span>${esc(title)}</span>`;
      b.addEventListener('click', () => { hideFileMenu(); run(id); });
      grid.append(b);
    }
  } else if (section === 'open') {
    add('h1', 'Открыть');
    actions(wide('folder_open', 'Обзор…', 'file.open'));
    if (!host.isDesktop) { add('p', 'В браузере список последних файлов не ведётся: у страницы нет доступа к путям на диске. В настольной версии здесь будут закреплённые и последние презентации.', 'bs-muted'); return; }
    const pinned = load(PINNED), recent = load(RECENT);
    const row = (r: FileRef) => {
      const isPinned = pinned.some((x) => x.path === r.path);
      const open = () => { hideFileMenu(); host.openPath(r.path); };
      const pin = () => { store(PINNED, isPinned ? pinned.filter((x) => x.path !== r.path) : [{ path: r.path, title: r.title }, ...pinned]); render('open'); };
      const wrap = document.createElement('div');
      wrap.className = 'bs-recent-row';
      const b = document.createElement('button');
      b.className = 'bs-recent-item';
      b.innerHTML = `${icon('document', 24)}<span><b>${esc(r.title)}</b><br><small>${esc(r.path)}</small></span>`;
      b.addEventListener('click', open);
      const star = document.createElement('button');
      star.className = 'bs-pin';
      star.textContent = isPinned ? '★' : '☆';
      star.title = isPinned ? 'Убрать из избранного' : 'В избранное';
      star.addEventListener('click', pin);
      wrap.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        popMenu(e.clientX, e.clientY, [
          { label: 'Открыть', run: open },
          { label: isPinned ? 'Убрать из избранного' : 'В избранное', run: pin },
          { label: 'Убрать из списка', run: () => { store(RECENT, recent.filter((x) => x.path !== r.path)); store(PINNED, pinned.filter((x) => x.path !== r.path)); render('open'); } },
        ]);
      });
      wrap.append(b, star);
      return wrap;
    };
    const list = (title: string, items: FileRef[], empty: string) => {
      add('h2', title);
      const box = add('div', '', 'bs-recent');
      if (!items.length) box.append(Object.assign(document.createElement('p'), { className: 'bs-muted', textContent: empty }));
      for (const r of items) box.append(row(r));
    };
    list('Избранное', pinned, 'Звёздочка у презентации в «Последних» добавляет её сюда.');
    list('Последние', recent, 'Здесь появятся презентации, которые вы открывали или сохраняли.');
  } else if (section === 'print') {
    add('h1', 'Печать');
    add('p', 'Каждый слайд печатается на своей странице. Чтобы получить PDF, в окне печати выберите «Сохранить как PDF» или «Печать в файл».', 'bs-muted');
    actions(wide('print', 'Печать… (Ctrl+P)', 'file.print'));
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
    check('Показывать «Что нового» при обновлении', settings.whatsNewShow !== false, (v) => { settings.whatsNewShow = v; });
    check('Упрощать движение в показе (эффекты заменяются выцветанием, переходы — без движения)', reducedMotion(), (v) => { try { localStorage.setItem(MOTION_KEY, v ? '1' : '0'); } catch { /* без хранилища */ } });
    add('h2', 'Помощник');
    check('«У. Болт»: замечает перегруженные слайды и мелкий шрифт (скептик, но добрый)', settings.helper, (v) => { settings.helper = v; boltApply(); });
    actions(wide('book_open', 'Словарь: слова, которые не подчёркиваются…', 'review.dictionary'), wide('paint_brush', 'Тема оформления…', 'view.theme'));
    add('p', 'Параметры хранятся на этом компьютере.', 'bs-muted');
  }
}
