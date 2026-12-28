// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-PDF. Каркас общий для всех приложений (shared/src/backstage.ts), здесь только свои разделы.

import { createBackstage, fileStore, NAV, type Backstage, type Page } from '../../shared/src/backstage';
import { boltApply } from '../../shared/src/bolt';
import { run } from '../../shared/src/commands';
import { icon } from '../../shared/src/ribbon';
import { saveSettings, settings } from '../../shared/src/settings';
import { isMobile } from '../../shared/src/mobile';
import { showBackups } from '../../shared/src/mobile-backups';
import { APP_VERSION } from './version';

export interface FileMenuHost {
  /** null — ничего не открыто. */
  info(): { title: string; path: string; dirty: boolean; pages: number; signed: boolean } | null;
  isDesktop: boolean;
  /** Открыть документ с диска по пути (настольная версия). */
  openPath(path: string): void;
}

const files = fileStore('pdf');
const titleOf = (path: string) => path.split(/[\\/]/).pop()!;

/** Файл открыт или сохранён: в начало списка «Последние». */
export function rememberFile(path: string): void {
  if (path.startsWith('content://')) return; // Android: доступ по адресу не переживает перезапуск
  files.remember(path, titleOf(path));
}

let host: FileMenuHost;
let menu: Backstage;

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  const now = (id: string) => () => run(id);
  menu = createBackstage({
    product: 'ENS-PDF', version: APP_VERSION, className: 'pdf-backstage', icon,
    nav: [
      NAV.info(), NAV.new(), NAV.open(), 'sep',
      ...(host.isDesktop ? [NAV.save(now('file.save')), NAV.saveAs(now('file.saveAs'))] : [{ ...NAV.save(now('file.save')), label: 'Сохранить копию' }]),
      { id: 'export', icon: 'image', label: 'Листы в картинки', run: now('file.exportImages') },
      NAV.print(),
    ],
    bottom: [NAV.options()],
    pages: { info: infoPage, new: newPage, open: openPage, print: printPage, options: optionsPage },
  });
}

export const fileMenuOpen = (): boolean => !!menu?.isOpen();
export function hideFileMenu(): void { menu?.hide(); }
export function showFileMenu(): void { menu.show(host.info() ? 'info' : 'open'); }

function infoPage(page: Page): void {
  page.h1('Сведения');
  const d = host.info();
  if (!d) { page.p('Документ не открыт.'); page.actions(page.command('folder_open', 'Открыть PDF…', 'file.open')); return; }
  page.h2(`${d.title}${d.dirty ? ' — есть несохранённые изменения' : ''}`);
  page.p(d.path || (host.isDesktop ? 'Документ ещё не связан с файлом на диске' : 'Документ открыт в браузере: «Сохранить копию» скачивает файл'));
  page.p(`Листов: ${d.pages}`);
  if (d.signed) page.p('В файле есть электронная подпись: после изменений она станет недействительной.');
  page.p('Исходный файл не перезаписывается без вопроса.');
}

function newPage(page: Page): void {
  page.h1('Создать');
  const grid = document.createElement('div');
  grid.className = 'bs-tiles';
  for (const [arg, title] of [['', 'Пустой лист A4'], ['landscape', 'Альбомный лист A4']]) {
    grid.append(page.tile(`<span class="bs-page ${arg}"></span>`, title, () => run('file.new', arg)));
  }
  page.body.append(grid);
}

function printPage(page: Page): void {
  page.h1('Печать');
  page.p('Листы печатаются как на экране, с пометками. Чтобы получить PDF-копию с картинками вместо текста, в окне печати выберите «Сохранить как PDF».');
  page.actions(page.command('print', 'Печать… (Ctrl+P)', 'file.print'));
}

function openPage(page: Page): void {
  page.h1('Открыть');
  page.actions(page.command('folder_open', 'Обзор…', 'file.open'));
  if (!host.isDesktop) { page.p('В браузере список последних файлов не ведётся: у страницы нет доступа к путям на диске.'); return; }
  // Телефон: «Последние» не переживают перезапуск, зато здесь прежнее содержимое перезаписанных файлов.
  if (isMobile) { void showBackups(page.body, (path) => { page.close(); host.openPath(path); }); return; }
  page.lists({
    pinned: files.pinned(), recent: files.recent(), pin: files.pin, unpin: files.unpin, forget: files.forget,
    open: (f) => host.openPath(f.path),
    emptyPinned: 'Звёздочка у документа в «Последних» закрепляет его здесь.',
    emptyRecent: 'Здесь появятся документы, которые вы открывали или сохраняли.',
  });
}

function optionsPage(page: Page): void {
  const check = (label: string, on: boolean, set: (v: boolean) => void) => page.check(label, on, (v) => { set(v); saveSettings(); });
  page.h1('Параметры');
  check('Показывать заставку при запуске', settings.startupSplash !== false, (v) => { settings.startupSplash = v; });
  page.h2('Помощник');
  check('«У. Болт»: необязательный спутник в углу окна (скептик, но добрый)', settings.helper, (v) => { settings.helper = v; boltApply(); });
  page.actions(page.command('paint_brush', 'Тема оформления…', 'view.theme'));
  page.p('Параметры хранятся на этом компьютере.');
}
