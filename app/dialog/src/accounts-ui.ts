// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Учётная запись»: сервер, порт, защита, имя, пароль, адрес. Пароль в память окна, на диск не пишется.
import { ask } from './ask';
import type { Account, Security } from './backend';
import { accountId, forgetAccount, keyring, keyringAvailable, loadAccounts, mailCache, loadSaved, markRemembered, type SavedAccount } from './backend';

const PORTS: Record<Security, number> = { tls: 993, starttls: 143, none: 143 };
const SMTP_PORTS: Record<Security, number> = { tls: 465, starttls: 587, none: 25 };

/** `error`: почему не вышло подключиться самим при запуске. */
export function accountDialog(connect: (a: Account) => Promise<void>, opts: { error?: string; sample?: () => void } = {}): void {
  let saved: SavedAccount | null = loadSaved();
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = `<form class="dlg-form" role="dialog" aria-label="Учётная запись">
    <h2>Учётная запись почты</h2>
    <div class="dlg-accounts" hidden><label>Сохранённые ящики<select name="pick"></select></label><button type="button" class="dlg-btn" data-f="forget">Забыть</button></div>
    <label>Сервер IMAP<input name="host" required autocomplete="off" placeholder="imap.example.ru"></label>
    <div class="dlg-two"><label>Защита<select name="security"><option value="tls">TLS (порт 993)</option><option value="starttls">STARTTLS (порт 143)</option><option value="none">Без шифрования (только свой компьютер)</option></select></label>
    <label>Порт<input name="port" type="number" min="1" max="65535" required></label></div>
    <label>Имя для входа<input name="user" required autocomplete="username"></label>
    <label>Пароль<input name="pass" type="password" required autocomplete="current-password"></label>
    <label>Ваш адрес (письма от него будут «Вы»)<input name="me" type="email" placeholder="как имя для входа"></label>
    <details class="dlg-smtp"><summary>Сервер отправки (SMTP)</summary>
      <label>Сервер SMTP<input name="shost" autocomplete="off" placeholder="как у IMAP, imap заменится на smtp"></label>
      <div class="dlg-two"><label>Защита<select name="ssec"><option value="tls">TLS (порт 465)</option><option value="starttls">STARTTLS (порт 587)</option><option value="none">Без шифрования (только свой компьютер)</option></select></label>
      <label>Порт<input name="sport" type="number" min="1" max="65535"></label></div></details>
    <label class="dlg-inline dlg-remember" hidden><input name="remember" type="checkbox"> Запомнить пароль в системной ключнице</label>
    <p class="dlg-hint">Чтение ничего не меняет на сервере: письма не отмечаются прочитанными. Перенос и «Корзина» только по вашей команде, с отменой; насовсем ничего не удаляется. Письма уходят только когда вы сами нажмёте «Отправить» и подтвердите адресатов. Копия загруженных писем хранится на этом компьютере (отключается в «Настройках»). Без галочки «Запомнить» пароль хранится только пока открыто окно.</p>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="cancel">Отмена</button><button type="submit" class="dlg-btn primary">Подключиться</button></div>
  </form>`;
  const form = box.querySelector('form')!;
  const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement & HTMLSelectElement;
  const fill = (s: SavedAccount | null): void => {
    saved = s;
    f('host').value = s?.host ?? ''; f('security').value = s?.security ?? 'tls'; f('port').value = String(s?.port ?? 993);
    f('user').value = s?.user ?? ''; f('me').value = s?.me ?? ''; f('pass').value = ''; f('remember').checked = !s;
    if (s?.smtp) { f('shost').value = s.smtp.host; f('ssec').value = s.smtp.security; f('sport').value = String(s.smtp.port); }
    else { f('shost').value = ''; f('ssec').value = f('security').value; f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); }
    if (s?.remember && keyringAvailable()) {
      f('remember').checked = true;
      // Пока ключница отвечает, могли выбрать другой ящик: тогда её ответ уже не нужен.
      keyring({ ...s, pass: '' }, 'get').then((p) => { if (p && saved === s && !f('pass').value) f('pass').value = p; }, () => { /* ключница заперта или недоступна: пароль введут вручную */ });
    }
  };
  const picker = form.querySelector<HTMLElement>('.dlg-accounts')!;
  const listAccounts = (): void => {
    const list = loadAccounts();
    picker.hidden = list.length === 0;
    f('pick').replaceChildren(...list.map((x) => new Option(`${x.user} · ${x.host}`, accountId(x))), new Option('Новый ящик…', ''));
    f('pick').value = saved ? accountId(saved) : '';
    form.querySelector<HTMLButtonElement>('[data-f="forget"]')!.disabled = !saved;
  };
  f('pick').addEventListener('change', () => {
    fill(loadAccounts().find((x) => accountId(x) === f('pick').value) ?? null);
    listAccounts();
  });
  form.querySelector<HTMLButtonElement>('[data-f="forget"]')!.onclick = async () => {
    const s = saved;
    if (!s || !await ask(`Забыть ящик ${s.user}? Настройки и сохранённый пароль удалятся с этого компьютера, письма на сервере останутся.`, 'Забыть')) return;
    if (s.remember && keyringAvailable()) {
      try { await keyring({ ...s, pass: '' }, 'delete'); }
      catch (ex) { err.hidden = false; err.textContent = String((ex as Error).message ?? ex); return; }
    }
    // Копия писем этого ящика тоже удаляется; без установленной программы её и нет.
    void mailCache(s, 'forget').catch(() => {});
    forgetAccount(s);
    fill(loadSaved());
    listAccounts();
  };
  if (keyringAvailable()) form.querySelector<HTMLElement>('.dlg-remember')!.hidden = false;
  fill(saved);
  listAccounts();
  f('security').addEventListener('change', () => {
    f('port').value = String(PORTS[f('security').value as Security]);
    if (!saved?.smtp) { f('ssec').value = f('security').value; f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); }
  });
  f('ssec').addEventListener('change', () => { f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); });
  const close = () => box.remove();
  form.querySelector<HTMLElement>('[data-f="cancel"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const err = form.querySelector<HTMLElement>('.dlg-err')!;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const a: Account = { host: f('host').value.trim(), port: Number(f('port').value), security: f('security').value as Security, user: f('user').value.trim(), pass: f('pass').value, me: (f('me').value || f('user').value).trim(),
      smtp: { host: f('shost').value.trim() || f('host').value.trim().replace(/^imap\./, 'smtp.'), port: Number(f('sport').value), security: f('ssec').value as Security } };
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    btn.disabled = true; err.hidden = true;
    try {
      await connect(a);
      let warn = '';
      if (keyringAvailable()) {
        const remember = f('remember').checked;
        try {
          if (!remember && saved?.remember && accountId(saved) === accountId(a)) await keyring({ ...saved, pass: '' }, 'delete');
          if (remember) await keyring(a, 'set');
          markRemembered(remember);
        } catch (ex) { warn = `Ящик подключён, но ${(ex as Error).message}`; }
      }
      if (warn) { err.hidden = false; err.textContent = warn; form.querySelector<HTMLElement>('[data-f="cancel"]')!.textContent = 'Закрыть'; }
      else close();
    } catch (ex) { err.hidden = false; err.textContent = String((ex as Error).message ?? ex); btn.disabled = false; }
  };
  // Первый запуск: тестовые письма только если их выберут сами.
  if (opts.sample) {
    form.querySelector('h2')!.textContent = 'Добавьте свой почтовый ящик';
    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'dlg-btn';
    s.dataset.f = 'sample';
    s.textContent = 'Посмотреть тестовые письма';
    s.onclick = () => { close(); opts.sample!(); };
    form.querySelector('.dlg-actions')!.prepend(s);
  }
  document.body.append(box);
  if (opts.error) { err.hidden = false; err.textContent = opts.error; }
  // Ящик уже заполнен: не хватает только пароля.
  f(saved ? 'pass' : 'host').focus();
}
