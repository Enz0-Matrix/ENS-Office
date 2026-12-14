// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Учётная запись»: сервер, порт, защита, имя, пароль, адрес. Пароль в память окна, на диск не пишется.
import type { Account, Security } from './backend';
import { loadSaved } from './backend';

const PORTS: Record<Security, number> = { tls: 993, starttls: 143, none: 143 };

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
    <p class="dlg-hint">Программа только читает почту: письма не удаляются, не перемещаются и не отмечаются прочитанными. Пароль хранится только пока открыто окно.</p>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="cancel">Отмена</button><button type="submit" class="dlg-btn primary">Подключиться</button></div>
  </form>`;
  const form = box.querySelector('form')!;
  const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement & HTMLSelectElement;
  if (saved) { f('host').value = saved.host; f('security').value = saved.security; f('port').value = String(saved.port); f('user').value = saved.user; f('me').value = saved.me; }
  else { f('security').value = 'tls'; f('port').value = '993'; }
  f('security').addEventListener('change', () => { f('port').value = String(PORTS[f('security').value as Security]); });
  const close = () => box.remove();
  form.querySelector<HTMLElement>('[data-f="cancel"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const err = form.querySelector<HTMLElement>('.dlg-err')!;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const a: Account = { host: f('host').value.trim(), port: Number(f('port').value), security: f('security').value as Security, user: f('user').value.trim(), pass: f('pass').value, me: (f('me').value || f('user').value).trim() };
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    btn.disabled = true; err.hidden = true;
    try { await connect(a); close(); } catch (ex) { err.hidden = false; err.textContent = String((ex as Error).message ?? ex); btn.disabled = false; }
  };
  document.body.append(box);
  f('host').focus();
}
