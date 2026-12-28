// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-Dialog. Каркас общий для всех приложений (shared/src/backstage.ts), здесь только свои разделы.
// Значки берутся по одному: общий набор тянет все значки и шрифты редакторов.
import arrow_left_24 from '@fluentui/svg-icons/icons/arrow_left_24_regular.svg?raw';
import info_20 from '@fluentui/svg-icons/icons/info_20_regular.svg?raw';
import person_accounts_20 from '@fluentui/svg-icons/icons/person_accounts_20_regular.svg?raw';
import folder_open_20 from '@fluentui/svg-icons/icons/folder_open_20_regular.svg?raw';
import save_20 from '@fluentui/svg-icons/icons/save_20_regular.svg?raw';
import document_add_20 from '@fluentui/svg-icons/icons/document_add_20_regular.svg?raw';
import contact_card_20 from '@fluentui/svg-icons/icons/contact_card_20_regular.svg?raw';
import arrow_download_20 from '@fluentui/svg-icons/icons/arrow_download_20_regular.svg?raw';
import compose_24 from '@fluentui/svg-icons/icons/compose_24_regular.svg?raw';
import mail_24 from '@fluentui/svg-icons/icons/mail_24_regular.svg?raw';
import print_20 from '@fluentui/svg-icons/icons/print_20_regular.svg?raw';
import settings_20 from '@fluentui/svg-icons/icons/settings_20_regular.svg?raw';
import document_24 from '@fluentui/svg-icons/icons/document_24_regular.svg?raw';
import settings_24 from '@fluentui/svg-icons/icons/settings_24_regular.svg?raw';
import paint_brush_24 from '@fluentui/svg-icons/icons/paint_brush_24_regular.svg?raw';
import { saveSettings, settings } from '../../shared/src/settings';
import { boltApply } from '../../shared/src/bolt';
import { createBackstage, NAV, type Backstage, type Page } from '../../shared/src/backstage';
import type { Mail } from './mail';
import { APP_VERSION } from './version';

export interface FileMenuHost {
  /** Строки раздела «Сведения»: название и значение. */
  info(): [string, string][];
  write(): void;
  accounts(): void;
  openEml(): void;
  archive(): void;
  contacts(): void;
  prefs(): void;
  theme(): void;
  signature(): void;
  drafts(): void;
  /** Письма открытой беседы, которые можно сохранить файлом (пусто: сохранять нечего). */
  savable(): Mail[];
  /** Письма открытой беседы для печати. */
  printable(): Mail[];
  print(m: Mail): void;
  saveMail(m: Mail): Promise<void>;
}

const ICONS: Record<string, string> = { arrow_left_24, info_20, person_accounts_20, folder_open_20, save_20, document_add_20, compose_24, mail_24, arrow_download_20, contact_card_20, settings_20, print_20, document_24, settings_24, paint_brush_24 };
const icon = (name: string, size: 20 | 24): string => ICONS[`${name}_${size}`] ?? '';

type Section = 'info' | 'new' | 'open' | 'save' | 'print' | 'options';

let host: FileMenuHost;
let menu: Backstage;

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  menu = createBackstage({
    product: 'ENS-Dialog', version: APP_VERSION, icon,
    nav: [
      NAV.info(), NAV.new(), NAV.open(), 'sep',
      { id: 'save', icon: 'save', label: 'Сохранить как' }, NAV.print(),
      { id: 'archive', icon: 'arrow_download', label: 'Импорт и архив', run: () => host.archive() }, 'sep',
      { id: 'accounts', icon: 'person_accounts', label: 'Учётные записи', run: () => host.accounts() },
      { id: 'contacts', icon: 'contact_card', label: 'Контакты', run: () => host.contacts() },
    ],
    bottom: [NAV.options()],
    pages: { info: infoPage, new: newPage, open: openPage, save: savePage, print: printPage, options: optionsPage },
  });
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.code === 'KeyF') { e.preventDefault(); show(); }
  }, true);
}

export function show(section: Section = 'info'): void {
  menu.show(section);
}

const letter = (m: Mail): string => `${m.mine ? 'Вы' : m.from.name || m.from.addr}: ${m.subject || '(без темы)'}, ${new Date(m.date).toLocaleString('ru-RU')}`;

function infoPage(page: Page): void {
  page.h1('Сведения');
  for (const [name, value] of host.info()) page.p(`${name}: ${value}`).className = '';
  page.p('Чтение почты ничего не меняет на сервере. Письма уходят только по «Отправить» с подтверждением.');
  page.p('Лицензия: GNU AGPL-3.0-or-later или коммерческая лицензия.');
}

function newPage(page: Page): void {
  page.h1('Создать');
  page.body.append(page.button('compose', 'Новое письмо', () => host.write()));
}

function openPage(page: Page): void {
  page.h1('Открыть');
  page.body.append(page.button('mail', 'Письмо из файла .eml…', () => host.openEml()), page.button('compose', 'Черновики…', () => host.drafts()));
}

function savePage(page: Page): void {
  page.h1('Сохранить как');
  const list = host.savable();
  page.p(list.length ? 'Письмо сохраняется файлом .eml вместе с вложениями.' : 'Откройте беседу из своего ящика или из архива: здесь появится список её писем.');
  for (const m of list) page.body.append(page.button('document', letter(m), () => void host.saveMail(m)));
}

function printPage(page: Page): void {
  page.h1('Печать');
  const list = host.printable();
  page.p(list.length ? 'Выберите письмо открытой беседы.' : 'Откройте беседу: здесь появится список её писем.');
  for (const m of list) page.body.append(page.button('document', letter(m), () => host.print(m)));
}

function optionsPage(page: Page): void {
  page.h1('Параметры');
  page.body.append(
    page.button('settings', 'Настройки загрузки и вида…', () => host.prefs()),
    page.button('compose', 'Подпись писем…', () => host.signature()),
    page.button('paint_brush', 'Тема оформления…', () => host.theme()),
  );
  page.h2('Помощник');
  page.check('«У. Болт»: напомнит о забытом вложении и теме письма', settings.helper, (v) => { settings.helper = v; boltApply(); saveSettings(); });
}
