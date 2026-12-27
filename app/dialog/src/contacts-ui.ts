// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Контакты» и подсказка адресов в полях письма.
import { ask } from './ask';
import { isMobile } from '../../shared/src/mobile';
import { carddavDialog } from './carddav-ui';
import { loadContacts, mergeContacts, newContact, parseVcard, remoteContacts, saveContacts, suggest, toVcard, type Contact } from './contacts';

export interface ContactsHost {
  /** Сохранить книгу в .vcf (сам спрашивает место). */
  export: (name: string, data: Uint8Array) => Promise<boolean>;
  write: (address: string) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};
const button = (label: string, run: () => unknown, cls = 'dlg-btn'): HTMLButtonElement => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = () => { void run(); };
  return b;
};
/** Столько серверных контактов рисуется сразу. */
const SHOWN = 200;
const lines = (s: string): string[] => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

export function contactsWindow(host: ContactsHost, add?: { name: string; addr: string }): void {
  if (document.querySelector('.dlg-book')) return;
  const back = el('div', 'dlg-modal');
  back.innerHTML = `<section class="dlg-form dlg-book" role="dialog" aria-label="Контакты">
    <header><h2>Контакты</h2></header><p class="dlg-hint" role="status"></p>
    <div class="dlg-book-main"><nav><input type="search" class="dlg-book-find" placeholder="Поиск"><div class="dlg-book-list"></div></nav>
    <form class="dlg-book-card" hidden>
      <label>Имя<input name="name" required></label><label>Почта (через запятую)<input name="emails"></label>
      <label>Телефоны<input name="phones"></label><label>Организация<input name="org"></label>
      <label>Заметка<textarea name="note" rows="3"></textarea></label><div class="dlg-book-actions"></div>
    </form></div></section>`;
  const q = <T extends HTMLElement>(s: string): T => back.querySelector<T>(s)!;
  const head = q('header'), status = q('.dlg-hint'), list = q('.dlg-book-list'), find = q<HTMLInputElement>('.dlg-book-find'), form = q<HTMLFormElement>('.dlg-book-card');
  const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
  let current: Contact | null = null;
  let removed: Contact | null = null;

  const store = (all: Contact[]): boolean => {
    if (saveContacts(all)) return true;
    status.textContent = 'Не удалось сохранить: нет места в хранилище программы.';
    return false;
  };
  const draw = (): void => {
    const word = find.value.trim().toLowerCase();
    const all = loadContacts().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    list.replaceChildren(...all.filter((c) => !word || [c.name, c.org, ...c.emails, ...c.phones].join(' ').toLowerCase().includes(word)).map((c) => {
      const row = button('', () => show(c), `dlg-folder${c.id === current?.id ? ' on' : ''}`);
      row.append(el('span', 'dlg-folder-name', c.name), el('small', '', c.emails[0] ?? c.phones[0] ?? ''));
      return row;
    }));
    const server = remoteContacts().sort((a, b) => a.name.localeCompare(b.name, 'ru')).filter((c) => !word || [c.name, c.org, ...c.emails, ...c.phones].join(' ').toLowerCase().includes(word));
    if (server.length) list.append(el('h3', 'dlg-book-server', `С сервера: ${server.length}`), ...server.slice(0, SHOWN).map((c) => {
      const row = button('', () => showRemote(c), 'dlg-folder dlg-remote');
      row.append(el('span', 'dlg-folder-name', c.name), el('small', '', c.emails[0] ?? c.phones[0] ?? ''));
      return row;
    }));
    if (server.length > SHOWN) list.append(el('div', 'dlg-none', 'Показаны не все: уточните поиск'));
    if (!all.length && !server.length) list.append(el('div', 'dlg-none', 'Пока пусто: добавьте контакт или импортируйте .vcf'));
  };
  const readOnly = (on: boolean): void => { for (const x of form.querySelectorAll<HTMLInputElement>('input, textarea')) x.readOnly = on; };
  /** Контакт с сервера: только посмотреть, написать или скопировать к себе. */
  const showRemote = (c: Contact): void => {
    show(c);
    current = null;
    readOnly(true);
    q('.dlg-book-actions').replaceChildren(
      el('span', 'dlg-hint', 'С сервера: только чтение.'),
      ...(c.emails[0] ? [button('Написать', () => { back.remove(); host.write(c.emails[0]); })] : []),
      button('Копировать в свои', () => {
        const r = mergeContacts(loadContacts(), [{ ...c, id: crypto.randomUUID() }]);
        if (store(r.list)) { status.textContent = r.added ? 'Контакт скопирован в свои' : r.updated ? 'Свой контакт дополнен' : 'Такой контакт у вас уже есть'; draw(); }
      }));
    draw();
  };
  const show = (c: Contact): void => {
    current = c;
    form.hidden = false;
    readOnly(false);
    field('name').value = c.name; field('emails').value = c.emails.join(', '); field('phones').value = c.phones.join(', '); field('org').value = c.org; field('note').value = c.note;
    const acts = q('.dlg-book-actions');
    const save = el('button', 'dlg-btn primary', 'Сохранить');
    acts.replaceChildren(save,
      ...(c.emails[0] ? [button('Написать', () => { back.remove(); host.write(c.emails[0]); })] : []),
      button('Удалить', async () => {
        if (!await ask(`Удалить контакт «${c.name}»?`, 'Удалить')) return;
        if (!store(loadContacts().filter((x) => x.id !== c.id))) return;
        removed = c; current = null; form.hidden = true; draw();
        status.replaceChildren(`Контакт «${c.name}» удалён. `, button('Отменить', () => { if (removed && store([...loadContacts(), removed])) { show(removed); removed = null; status.textContent = ''; } }));
      }));
    draw();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    // Enter в поле контакта с сервера ничего не сохраняет.
    if (!current) return;
    const c: Contact = { id: current!.id, name: field('name').value.trim(), emails: lines(field('emails').value), phones: lines(field('phones').value), org: field('org').value.trim(), note: field('note').value };
    const all = loadContacts().filter((x) => x.id !== c.id);
    if (store([...all, c])) { status.textContent = 'Сохранено'; show(c); }
  };
  find.oninput = draw;

  const file = el('input');
  file.type = 'file';
  file.accept = '.vcf,text/vcard';
  file.hidden = true;
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    const found = parseVcard(await f.text());
    if (!found.length) { status.textContent = 'В файле нет контактов vCard.'; return; }
    const r = mergeContacts(loadContacts(), found);
    if (store(r.list)) { status.textContent = `Импорт: добавлено ${r.added}, дополнено ${r.updated}. Исходный файл не менялся.`; draw(); }
  };
  head.append(
    button('Новый', () => show(newContact())),
    button('Импорт .vcf…', () => file.click()),
    ...(isMobile ? [] : [button('CardDAV…', () => carddavDialog((text) => { status.textContent = text; current = null; form.hidden = true; draw(); }))]),
    button('Экспорт .vcf…', () => void host.export('Контакты.vcf', new TextEncoder().encode(toVcard(loadContacts()))).then((ok) => { if (ok) status.textContent = 'Контакты сохранены в файл'; }, (e) => { status.textContent = String((e as Error).message ?? e); })),
    button('Закрыть', () => back.remove()), file);
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  document.body.append(back);
  draw();
  find.focus();
  if (add) {
    const known = loadContacts().find((c) => c.emails.some((e) => e.toLowerCase() === add.addr.toLowerCase()));
    show(known ?? { ...newContact(), name: add.name || add.addr, emails: [add.addr] });
  }
}

/** Подсказка адресов под полем «Кому»: дополняется последний адрес в списке через запятую. */
export function addressHints(input: HTMLInputElement, seen: () => { name: string; addr: string }[]): void {
  const box = el('div', 'dlg-hints');
  box.hidden = true;
  input.after(box);
  const tail = (): string => input.value.split(/[,;]/).pop()!.trim();
  const pick = (addr: string): void => {
    const head = input.value.split(/[,;]/).slice(0, -1).map((x) => x.trim()).filter(Boolean);
    input.value = [...head, addr].join(', ') + ', ';
    box.hidden = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };
  input.addEventListener('input', () => {
    // Уже набранный целиком адрес подсказывать незачем.
    const found = suggest(tail(), seen()).filter((x) => x.addr.toLowerCase() !== tail().toLowerCase());
    box.replaceChildren(...found.map((a) => {
      const b = button(a.name ? `${a.name} <${a.addr}>` : a.addr, () => pick(a.addr), 'dlg-hint-row');
      // Не отдавать фокус: иначе список закроется раньше нажатия.
      b.onmousedown = (e) => e.preventDefault();
      return b;
    }));
    box.hidden = !found.length;
  });
  input.addEventListener('keydown', (e) => {
    const first = box.querySelector<HTMLButtonElement>('button');
    if (box.hidden || !first) return;
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); first.click(); }
    else if (e.key === 'Escape') { e.stopPropagation(); box.hidden = true; }
  });
  input.addEventListener('blur', () => { box.hidden = true; });
}
