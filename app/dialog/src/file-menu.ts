// SPDX-License-Identifier: AGPL-3.0-or-later
// Меню «Файл» ENS-Dialog (Backstage), как в остальных редакторах ENS-Office: слева разделы и сведения о программе,
// справа содержимое. Вид и классы общие (app/shared, styles.css: .backstage, .bs-*).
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
import { showCredits } from '../../shared/src/eggs';
import logoUrl from '../../shared/src/assets/logo-128.png?inline';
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
const icon = (name: string): string => ICONS[name] ?? '';

type Section = 'info' | 'new' | 'open' | 'save' | 'print' | 'options';

const root = document.createElement('div');
root.className = 'backstage';
root.hidden = true;
root.setAttribute('role', 'dialog');
root.setAttribute('aria-label', 'Меню «Файл»');
let host: FileMenuHost;

export function initFileMenu(h: FileMenuHost): void {
  host = h;
  document.body.append(root);
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.code === 'KeyF') { e.preventDefault(); show(); return; }
    if (root.hidden || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    root.hidden = true;
  }, true);
}

export function show(section: Section = 'info'): void {
  const nav = (go: string, name: string, label: string) => `<button data-go="${go}">${icon(`${name}_20`)}${label}</button>`;
  root.innerHTML = `
    <nav class="bs-nav">
      <button class="bs-back" data-go="back" title="Назад (Esc)" aria-label="Закрыть меню">${icon('arrow_left_24')}</button>
      ${nav('info', 'info', 'Сведения')}
      ${nav('new', 'document_add', 'Создать')}
      ${nav('open', 'folder_open', 'Открыть')}
      <hr>
      ${nav('save', 'save', 'Сохранить как')}
      ${nav('print', 'print', 'Печать')}
      ${nav('archive', 'arrow_download', 'Импорт и архив')}
      <hr>
      ${nav('accounts', 'person_accounts', 'Учётные записи')}
      ${nav('contacts', 'contact_card', 'Контакты')}
      <div class="bs-spacer"></div>
      ${nav('options', 'settings', 'Параметры')}
      <div class="bs-about">
        <img class="bs-logo" src="${logoUrl}" alt="ENS-Office" width="64" height="64"><br>
        ENS-Office · ENS-Dialog <span class="bs-ver"></span><br>
        Автор: Н. С. Едренников<br>
        Обратная связь: <a href="mailto:n.edrennikov@yandex.ru">n.edrennikov@yandex.ru</a><br>
        Новости: <a href="https://t.me/ENS_Office" target="_blank" rel="noopener">t.me/ENS_Office</a>
      </div>
    </nav>
    <section class="bs-body"></section>`;
  root.querySelector('.bs-ver')!.textContent = APP_VERSION;
  root.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go!)));
  // Пасхалка: семь щелчков по логотипу, экран авторов.
  let taps = 0;
  root.querySelector('.bs-logo')?.addEventListener('click', () => { if (++taps >= 7) { taps = 0; root.hidden = true; showCredits(); } });
  root.hidden = false;
  render(section);
  root.querySelector<HTMLElement>(`[data-go="${section}"]`)?.focus();
}

function go(target: string): void {
  if (target === 'info' || target === 'new' || target === 'open' || target === 'save' || target === 'print' || target === 'options') { render(target); return; }
  root.hidden = true;
  if (target === 'accounts') host.accounts();
  else if (target === 'archive') host.archive();
  else if (target === 'contacts') host.contacts();
}

function render(section: Section): void {
  root.querySelectorAll('.bs-nav button[data-go]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.go === section));
  const body = root.querySelector<HTMLElement>('.bs-body')!;
  body.replaceChildren();
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; e.className = cls; body.append(e); return e; };
  const wide = (name: string, label: string, run: () => void): HTMLButtonElement => {
    const b = add('button', '', 'bs-wide');
    b.type = 'button';
    b.innerHTML = `${icon(`${name}_24`)}<span></span>`;
    b.querySelector('span')!.textContent = label;
    b.onclick = run;
    return b;
  };
  if (section === 'info') {
    add('h1', 'Сведения');
    for (const [name, value] of host.info()) add('p', `${name}: ${value}`);
    add('p', 'Чтение почты ничего не меняет на сервере. Письма уходят только по «Отправить» с подтверждением.', 'bs-muted');
    add('p', 'Лицензия: GNU AGPL-3.0-or-later или коммерческая лицензия.', 'bs-muted');
  } else if (section === 'new') {
    add('h1', 'Создать');
    wide('compose', 'Новое письмо', () => { root.hidden = true; host.write(); });
  } else if (section === 'open') {
    add('h1', 'Открыть');
    wide('mail', 'Письмо из файла .eml…', () => { root.hidden = true; host.openEml(); });
    wide('compose', 'Черновики…', () => { root.hidden = true; host.drafts(); });
  } else if (section === 'save') {
    add('h1', 'Сохранить как');
    const list = host.savable();
    if (!list.length) add('p', 'Откройте беседу из своего ящика или из архива: здесь появится список её писем.', 'bs-muted');
    else add('p', 'Письмо сохраняется файлом .eml вместе с вложениями.', 'bs-muted');
    for (const m of list) {
      const who = m.mine ? 'Вы' : m.from.name || m.from.addr;
      wide('document', `${who}: ${m.subject || '(без темы)'}, ${new Date(m.date).toLocaleString('ru-RU')}`, () => { root.hidden = true; void host.saveMail(m); });
    }
  } else if (section === 'print') {
    add('h1', 'Печать');
    const list = host.printable();
    add('p', list.length ? 'Выберите письмо открытой беседы.' : 'Откройте беседу: здесь появится список её писем.', 'bs-muted');
    for (const m of list) {
      const from = m.mine ? 'Вы' : m.from.name || m.from.addr;
      wide('document', `${from}: ${m.subject || '(без темы)'}, ${new Date(m.date).toLocaleString('ru-RU')}`, () => { root.hidden = true; host.print(m); });
    }
  } else {
    add('h1', 'Параметры');
    wide('settings', 'Настройки загрузки и вида…', () => { root.hidden = true; host.prefs(); });
    wide('compose', 'Подпись писем…', () => { root.hidden = true; host.signature(); });
    wide('paint_brush', 'Тема оформления…', () => { root.hidden = true; host.theme(); });
    add('h2', 'Помощник');
    const label = add('label', '', 'bs-row');
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = settings.helper;
    c.onchange = () => { settings.helper = c.checked; boltApply(); saveSettings(); };
    label.append(c, ' «У. Болт»: напомнит о забытом вложении и теме письма');
  }
}
