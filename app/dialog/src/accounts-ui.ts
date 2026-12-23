// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Учётная запись»: сервер, порт, защита, имя, пароль, адрес. Пароль в память окна, на диск не пишется.
import type { Account, Security } from './backend';
import { keyring, keyringAvailable, loadSaved, markRemembered } from './backend';

const PORTS: Record<Security, number> = { tls: 993, starttls: 143, none: 143 };
const SMTP_PORTS: Record<Security, number> = { tls: 465, starttls: 587, none: 25 };

export function accountDialog(connect: (a: Account) => Promise<void>): void {
  const saved = loadSaved();
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = `<form class="dlg-form" role="dialog" aria-label="Учётная запись">
    <h2>Учётная запись почты</h2>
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
    <p class="dlg-hint">Чтение почты безопасно: программа только читает почту: письма не удаляются, не перемещаются и не отмечаются прочитанными. Письма уходят только когда вы сами нажмёте «Отправить» и подтвердите адресатов. Без галочки «Запомнить» пароль хранится только пока открыто окно.</p>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="cancel">Отмена</button><button type="submit" class="dlg-btn primary">Подключиться</button></div>
  </form>`;
  const form = box.querySelector('form')!;
  const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement & HTMLSelectElement;
  if (saved) { f('host').value = saved.host; f('security').value = saved.security; f('port').value = String(saved.port); f('user').value = saved.user; f('me').value = saved.me; }
  else { f('security').value = 'tls'; f('port').value = '993'; }
  if (saved?.smtp) { f('shost').value = saved.smtp.host; f('ssec').value = saved.smtp.security; f('sport').value = String(saved.smtp.port); }
  else { f('ssec').value = f('security').value === 'none' ? 'none' : f('security').value === 'starttls' ? 'starttls' : 'tls'; f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); }
  f('security').addEventListener('change', () => {
    f('port').value = String(PORTS[f('security').value as Security]);
    if (!saved?.smtp) { f('ssec').value = f('security').value; f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); }
  });
  f('ssec').addEventListener('change', () => { f('sport').value = String(SMTP_PORTS[f('ssec').value as Security]); });
  if (keyringAvailable()) {
    form.querySelector<HTMLElement>('.dlg-remember')!.hidden = false;
    if (saved?.remember) {
      f('remember').checked = true;
      keyring({ ...saved, pass: '' }, 'get').then((p) => { if (p && !f('pass').value) f('pass').value = p; }, () => { /* ключница заперта или недоступна: пароль введут вручную */ });
    }
  }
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
          // Прежнюю запись забываем, если галочку сняли или ящик другой: ненужные пароли не копим.
          const other = !!saved && (saved.user !== a.user || saved.host !== a.host || saved.port !== a.port);
          if (saved?.remember && (other || !remember)) await keyring({ ...saved, pass: '' }, 'delete');
          if (remember) await keyring(a, 'set');
          markRemembered(remember);
        } catch (ex) { warn = `Ящик подключён, но ${(ex as Error).message}`; }
      }
      if (warn) { err.hidden = false; err.textContent = warn; form.querySelector<HTMLElement>('[data-f="cancel"]')!.textContent = 'Закрыть'; }
      else close();
    } catch (ex) { err.hidden = false; err.textContent = String((ex as Error).message ?? ex); btn.disabled = false; }
  };
  document.body.append(box);
  f('host').focus();
}
