// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно подключения адресной книги CardDAV.
import { ask } from './ask';
import { keyringAvailable } from './backend';
import { dropRemote, loadRemote, savedPassword, syncRemote } from './carddav';

export function carddavDialog(changed: (text: string) => void): void {
  if (document.querySelector('.dlg-dav')) return;
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  back.innerHTML = `<form class="dlg-form dlg-dav" role="dialog" aria-label="Адресная книга CardDAV"><h2>Адресная книга CardDAV</h2>
    <p class="dlg-hint">Только чтение: на сервере ничего не меняется. Свои контакты на этом компьютере не трогаются.</p>
    <label>Адрес сервера или книги<input name="url" required placeholder="https://cloud.example.ru/remote.php/dav"></label>
    <label>Имя<input name="user" required autocomplete="off"></label>
    <label>Пароль<input name="pass" type="password" autocomplete="off"></label>
    <label class="dlg-inline"><input type="checkbox" name="remember"> Запомнить пароль в системной ключнице</label>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="drop">Отключить…</button><button type="button" class="dlg-btn" data-f="close">Отмена</button><button type="submit" class="dlg-btn primary">Загрузить контакты</button></div></form>`;
  const form = back.querySelector('form')!;
  const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
  const err = back.querySelector<HTMLElement>('.dlg-err')!;
  const fail = (e: unknown) => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  const old = loadRemote();
  const drop = back.querySelector<HTMLButtonElement>('[data-f="drop"]')!;
  drop.hidden = !old;
  f('remember').parentElement!.hidden = !keyringAvailable();
  if (old) {
    f('url').value = old.url;
    f('user').value = old.user;
    f('remember').checked = old.remember;
    if (old.remember) void savedPassword(old.url, old.user).then((p) => { if (p && !f('pass').value && f('url').value === old.url) f('pass').value = p; }).catch(fail);
  }
  // Сохранённый пароль не должен уйти на другой адрес, набранный поверх прежнего.
  const forget = () => { f('pass').value = ''; };
  f('url').addEventListener('change', forget);
  f('user').addEventListener('change', forget);
  const close = () => back.remove();
  back.querySelector<HTMLElement>('[data-f="close"]')!.onclick = close;
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-confirm')) { e.stopPropagation(); close(); } });
  drop.onclick = async () => {
    if (!(await ask('Убрать контакты с сервера с этого компьютера и забыть пароль? На сервере ничего не меняется.', 'Отключить'))) return;
    try { await dropRemote(); close(); changed('Адресная книга CardDAV отключена'); } catch (e) { fail(e); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    submit.disabled = true;
    err.hidden = true;
    try {
      const done = await syncRemote(f('url').value.trim(), f('user').value.trim(), f('pass').value, f('remember').checked && keyringAvailable());
      close();
      changed(`С сервера загружено контактов: ${done.remote.contacts.length}. ${done.warning}`.trim());
    } catch (x) { fail(x); } finally { submit.disabled = false; }
  };
  document.body.append(back);
  f(old ? 'pass' : 'url').focus();
}
