// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-Slides. Каркас общий для всех приложений (shared/src/backstage.ts), здесь только свои разделы.

import { createBackstage, fileStore, NAV, type Backstage, type Page } from '../../shared/src/backstage';
import { run } from '../../shared/src/commands';
import { icon } from '../../shared/src/ribbon';
import { saveSettings, settings } from '../../shared/src/settings';
import { boltApply } from '../../shared/src/bolt';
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

const files = fileStore('slides');
const titleOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.(pptx|odp|ppt|pps|pot)$/i, '');

/** Файл открыт или сохранён: в начало списка «Последние». */
export function rememberFile(path: string): void {
  if (path.startsWith('content://')) return; // Android: доступ по адресу не переживает перезапуск
  if (!/[\\/]/.test(path)) return; // в браузере пути нет — список не ведём
  files.remember(path, titleOf(path));
}

let host: FileMenuHost;
let menu: Backstage;

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  const now = (id: string) => () => run(id);
  menu = createBackstage({
    product: 'ENS-Slides', version: APP_VERSION, className: 'slides-backstage', icon,
    nav: [NAV.info(), NAV.new(), NAV.open(), 'sep', NAV.save(now('file.save')), NAV.saveAs(now('file.saveAs')), NAV.print()],
    bottom: [NAV.options()],
    pages: { info: infoPage, new: newPage, open: openPage, print: printPage, options: optionsPage },
  });
}

export const fileMenuOpen = (): boolean => !!menu?.isOpen();
export function hideFileMenu(): void { menu?.hide(); }
export function showFileMenu(section: Section = 'info'): void { menu.show(section); }

function infoPage(page: Page): void {
  const d = host.info();
  page.h1('Сведения');
  page.h2(`${d.title}${d.dirty ? ' — есть несохранённые изменения' : ''}`);
  page.p(d.path || (host.isDesktop ? 'Презентация ещё не сохранялась' : 'Презентация открыта в браузере: «Сохранить» скачивает файл .pptx'));
  page.p(`Слайдов: ${d.slides}`);
  page.p('Открытый чужой файл не перезаписывается: «Сохранить» предложит новое имя.');
  page.actions(page.command('print', 'Печать и PDF', 'file.print'), page.command('document', 'Что нового', 'help.whatsNew'));
}

function newPage(page: Page): void {
  page.h1('Создать');
  const grid = document.createElement('div');
  grid.className = 'bs-tiles';
  for (const [id, title, hint] of [['file.new', 'Новая презентация', 'Пустой титульный слайд'], ['file.tpl.odna-mysl', 'Одна мысль', 'Одна мысль на слайд'], ['file.tpl.dannye', 'Данные говорят', 'Выводы из цифр'], ['file.tpl.istoriya', 'История', 'Рассказ по шагам'], ['file.tpl.priyomy', 'Приёмы анимации', '3D-прокрутка, триггер, путь']]) {
    grid.append(page.tile('<span class="bs-page"></span>', title, () => run(id), hint));
  }
  page.body.append(grid);
}

function openPage(page: Page): void {
  page.h1('Открыть');
  page.actions(page.command('folder_open', 'Обзор…', 'file.open'));
  if (!host.isDesktop) { page.p('В браузере список последних файлов не ведётся: у страницы нет доступа к путям на диске. В настольной версии здесь будут закреплённые и последние презентации.'); return; }
  page.lists({
    pinned: files.pinned(), recent: files.recent(), pin: files.pin, unpin: files.unpin,
    open: (f) => host.openPath(f.path),
    menu: (f, pinned, e) => popMenu(e.clientX, e.clientY, [
      { label: 'Открыть', run: () => { page.close(); host.openPath(f.path); } },
      { label: pinned ? 'Открепить' : 'Закрепить', run: () => { (pinned ? files.unpin : files.pin)(f); page.redraw(); } },
      { label: 'Убрать из списка', run: () => { files.forget(f); page.redraw(); } },
    ]),
    emptyPinned: 'Звёздочка у презентации в «Последних» закрепляет её здесь.',
    emptyRecent: 'Здесь появятся презентации, которые вы открывали или сохраняли.',
  });
}

function printPage(page: Page): void {
  page.h1('Печать');
  page.p('Каждый слайд печатается на своей странице. Чтобы получить PDF, в окне печати выберите «Сохранить как PDF» или «Печать в файл».');
  page.actions(page.command('print', 'Печать… (Ctrl+P)', 'file.print'));
}

function optionsPage(page: Page): void {
  const check = (label: string, on: boolean, set: (v: boolean) => void) => page.check(label, on, (v) => { set(v); saveSettings(); });
  page.h1('Параметры');
  check('Показывать заставку при запуске', settings.startupSplash !== false, (v) => { settings.startupSplash = v; });
  check('Показывать «Что нового» при обновлении', settings.whatsNewShow !== false, (v) => { settings.whatsNewShow = v; });
  check('Упрощать движение в показе (эффекты заменяются выцветанием, переходы — без движения)', reducedMotion(), (v) => { try { localStorage.setItem(MOTION_KEY, v ? '1' : '0'); } catch { /* без хранилища */ } });
  page.h2('Помощник');
  check('«У. Болт»: замечает перегруженные слайды и мелкий шрифт (скептик, но добрый)', settings.helper, (v) => { settings.helper = v; boltApply(); });
  page.actions(page.command('book_open', 'Словарь: слова, которые не подчёркиваются…', 'review.dictionary'), page.command('paint_brush', 'Тема оформления…', 'view.theme'));
  page.p('Параметры хранятся на этом компьютере.');
}
