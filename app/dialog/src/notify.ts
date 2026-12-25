// SPDX-License-Identifier: AGPL-3.0-or-later
// Уведомления о новой почте, пока программа открыта (и свёрнута): периодическая проверка «Входящих» только на чтение.
import { checkNew, type Account, type News } from './backend';

export interface NotifyHost {
  /** Показать уведомление внутри окна. */
  show(text: string): void;
}

const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'новое письмо' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'новых письма' : 'новых писем');

/** Текст уведомления: без `preview` только число, чтобы тема не попала на чужие глаза. */
export function newsText(mails: News['mails'], preview: boolean): string {
  const head = `${mails.length} ${plural(mails.length)}`;
  if (!preview) return head;
  const last = mails.slice(-3).reverse().map((m) => `${m.from}: ${m.subject || '(без темы)'}`);
  return [head, ...last].join('\n');
}

/** Спросить разрешение на системные уведомления. Вызывать по действию пользователя. */
export function askNotifyPermission(): void {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
}

const title = document.title;
addEventListener('focus', () => { document.title = title; });

let timer = 0;
let turn = 0;

/** Следить за ящиком; повторный вызов заменяет прежнее наблюдение. `minutes` = 0 выключает. */
export function watchMail(account: Account | null, minutes: number, preview: boolean, host: NotifyHost): void {
  window.clearInterval(timer);
  const mine = ++turn;
  if (!account || !minutes) return;
  let validity: number | null = null, since: number | null = null, busy = false, unseen = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const got = await checkNew(account, validity, since);
      if (mine !== turn) return;
      validity = got.validity;
      since = got.next;
      if (!got.mails.length) return;
      const text = newsText(got.mails, preview);
      host.show(text);
      if (!document.hasFocus()) { unseen += got.mails.length; document.title = `(${unseen}) ${title}`; }
      else unseen = 0;
      if (!document.hasFocus() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification('ENS-Dialog', { body: text, tag: 'ens-dialog-mail' });
        n.onclick = () => window.focus();
      }
    } catch { /* нет связи: проверим в следующий раз, ошибки каждую минуту не показываем */ }
    finally { busy = false; }
  };
  void tick();
  timer = window.setInterval(() => void tick(), minutes * 60000);
}
