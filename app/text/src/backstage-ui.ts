// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-Text. Каркас общий для всех приложений (shared/src/backstage.ts), здесь только свои разделы:
// документы, шаблоны, параметры текстового редактора.

import { createBackstage, fileStore, NAV, type Backstage, type Page } from '../../shared/src/backstage';
import { command, run } from '../../shared/src/commands';
import { icon } from '../../shared/src/ribbon';
import { saveSettings, settings } from '../../shared/src/settings';
import { builtInTemplates } from './templates';
import { APP_VERSION } from './version';

export interface FileMenuHost {
  info(): { title: string; path: string; dirty: boolean; words: number; pages: number; versions: number };
  isDesktop: boolean;
  /** Открыть файл с диска по пути (настольная версия). */
  openPath(path: string): void;
  /** Создать документ: пустой или из встроенного шаблона (id), с вопросом о несохранённом. */
  create(templateId: string | null): void;
  /** Типограф при наборе. */
  liveQuotes(): boolean;
  setLiveQuotes(on: boolean): void;
  /** Настройки поменялись: перерисовать то, что от них зависит. */
  applySettings(): void;
}

type Section = 'info' | 'new' | 'open' | 'print' | 'options';

const files = fileStore('text');
const titleOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.docx$/i, '');

/** Файл открыт или сохранён: в начало списка «Последние». */
export function rememberFile(path: string): void {
  if (!/[\\/]/.test(path)) return; // в браузере пути нет — список не ведём
  if (path.startsWith('content://')) return; // Android: доступ по адресу не переживает перезапуск
  files.remember(path, titleOf(path));
}

let host: FileMenuHost;
let menu: Backstage;

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  const now = (id: string) => () => run(id);
  menu = createBackstage({
    product: 'ENS-Text', version: APP_VERSION, className: 'text-backstage', icon,
    nav: [NAV.info(), NAV.new(), NAV.open(), 'sep', NAV.save(now('file.save')), NAV.saveAs(now('file.saveAs')), NAV.print(), NAV.close(now('file.close'))],
    bottom: [NAV.options()],
    pages: { info: infoPage, new: newPage, open: openPage, print: printPage, options: optionsPage },
    onToggle: (open) => document.dispatchEvent(new CustomEvent('ens-file-menu', { detail: open })),
  });
}

export const fileMenuOpen = (): boolean => !!menu?.isOpen();
export function hideFileMenu(): void { menu?.hide(); }
export function showFileMenu(section: Section = 'info'): void { menu.show(section); }

function infoPage(page: Page): void {
  const d = host.info();
  page.h1('Сведения');
  page.h2(`${d.title}${d.dirty ? ' — есть несохранённые изменения' : ''}`);
  page.p(d.path || (host.isDesktop ? 'Документ ещё не сохранялся' : 'Документ открыт в браузере: «Сохранить» скачивает файл .docx'));
  page.p(`Страниц: ${d.pages} · слов: ${d.words} · версий в файле: ${d.versions}`);
  page.actions(
    page.command('history', 'История версий: вернуть любой момент, сравнить', 'ver.history'),
    page.command('document', 'Совместимость с Word: что может выглядеть иначе', 'review.compat'),
    page.command('checkmark', 'Проверка оформления по ГОСТ', 'review.check'),
    page.command('document', 'Журнал регистрации документов', 'file.journal'),
  );
}

function newPage(page: Page): void {
  page.h1('Создать');
  const grid = document.createElement('div');
  grid.className = 'bs-tiles';
  const tile = (title: string, hint: string, id: string | null) => grid.append(page.tile('<span class="bs-page"></span>', title, () => host.create(id), hint));
  tile('Новый документ', 'Пустой документ A4', null);
  for (const t of builtInTemplates()) tile(t.title, t.hint, t.id);
  page.body.append(grid);
  page.actions(page.command('document', 'Мои шаблоны…', 'file.templates'), page.command('document', 'Служебный документ (мастер)…', 'file.wizard'), page.command('save', 'Сохранить текущий как мой шаблон…', 'file.saveTemplate'));
}

function openPage(page: Page): void {
  page.h1('Открыть');
  page.actions(page.command('folder_open', 'Обзор…', 'file.open'));
  if (!host.isDesktop) { page.p('В браузере список последних файлов не ведётся: у страницы нет доступа к путям на диске. В настольной версии здесь будут закреплённые и последние документы.'); return; }
  page.lists({
    pinned: files.pinned(), recent: files.recent(), pin: files.pin, unpin: files.unpin,
    open: (f) => host.openPath(f.path),
    emptyPinned: 'Звёздочка у документа в «Последних» закрепляет его здесь.',
    emptyRecent: 'Здесь появятся документы, которые вы открывали или сохраняли.',
  });
}

function printPage(page: Page): void {
  page.h1('Печать');
  page.p('Документ печатается так, как выглядит на экране: листы, поля, колонтитулы. Чтобы получить PDF, в окне печати выберите «Сохранить как PDF» или «Печать в файл».');
  page.actions(page.command('print', 'Печать… (Ctrl+P)', 'file.print'));
  page.h2('Страница');
  page.actions(page.command('document', 'Поля, размер и ориентация — вкладка «Макет»', 'page.margins'));
}


function optionsPage(page: Page): void {
  const { body } = page;
  const row = (label: string, input: HTMLElement, after = '') => {
    const l = document.createElement('label');
    l.className = 'bs-row';
    if (input instanceof HTMLInputElement && input.type === 'checkbox') l.append(input, ` ${label}`);
    else l.append(`${label} `, input, after);
    body.append(l);
  };
  const check = (key: string, on: boolean, set: (v: boolean) => void) => {
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = on;
    c.dataset.set = key;
    c.addEventListener('change', () => { set(c.checked); host.applySettings(); });
    return c;
  };
  const num = (key: string, value: number, min: number, max: number, set: (v: number) => void) => {
    const n = document.createElement('input');
    n.type = 'number';
    n.min = String(min);
    n.max = String(max);
    n.value = String(value);
    n.dataset.set = key;
    n.style.width = '64px';
    n.addEventListener('change', () => { const v = Math.min(max, Math.max(min, Math.round(Number(n.value) || 0))); n.value = String(v); set(v); saveSettings(); host.applySettings(); });
    return n;
  };
  page.h1('Параметры');
  page.h2('Автор');
  const name = document.createElement('input');
  name.dataset.set = 'userName';
  name.placeholder = 'как в системе';
  name.style.width = '240px';
  name.value = settings.userName;
  name.addEventListener('change', () => { settings.userName = name.value.trim(); saveSettings(); host.applySettings(); });
  row('Ваше имя (журнал изменений и версии документа)', name);
  page.h2('Сохранение');
  row('Напоминать о сохранении через', num('saveReminderMinutes', settings.saveReminderMinutes, 0, 240, (v) => { settings.saveReminderMinutes = v; }), ' мин. (0 — не напоминать)');
  row('Версия в истории документа не реже чем раз в', num('autosaveMinutes', settings.autosaveMinutes, 1, 120, (v) => { settings.autosaveMinutes = v; }), ' мин.');
  page.h2('Правка');
  row('Типограф при наборе: «ёлочки», тире', check('liveQuotes', host.liveQuotes(), (v) => host.setLiveQuotes(v)));
  row('Показывать заставку при запуске', check('startupSplash', settings.startupSplash !== false, (v) => { settings.startupSplash = v; saveSettings(); }));
  row('Показывать «Что нового» при обновлении', check('whatsNewShow', settings.whatsNewShow !== false, (v) => { settings.whatsNewShow = v; saveSettings(); }));
  for (const [id, label] of [['view.marks', 'Показывать скрытые знаки (¶ · →)'], ['view.ruler', 'Показывать линейку']]) {
    const c = command(id);
    if (c) row(label, check(id, !!c.checked?.(), () => run(id)));
  }
  page.h2('Помощник');
  row('«У. Болт»: замечает огрехи набора в абзаце с курсором (скептик, но добрый)', check('helper', settings.helper, (v) => { settings.helper = v; saveSettings(); }));
  page.actions(page.command('document', 'Словарь: слова, которые не подчёркиваются…', 'review.dictionary'), page.command('paint_brush', 'Тема оформления…', 'view.theme'));
  page.p('Параметры хранятся на этом компьютере.');
}
