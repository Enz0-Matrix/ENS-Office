// SPDX-License-Identifier: AGPL-3.0-or-later
// Уведомления о новой почте, пока программа открыта (и свёрнута): ожидание IMAP IDLE с запасным опросом, только чтение.
import { waitNew, type Account, type News } from './backend';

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

/** Сколько ждать одним запросом. Меньше пяти минут: дольше браузер ответа не ждёт. */
const WAIT = 240;
let timer = 0;
let turn = 0;

/** Следить за ящиком; повторный вызов заменяет прежнее наблюдение. `minutes` = 0 выключает.
 *  Сервер с IDLE сообщает о письме сразу; без него «Входящие» проверяются раз в `minutes`. */
export function watchMail(account: Account | null, minutes: number, preview: boolean, host: NotifyHost): void {
  window.clearTimeout(timer);
  const mine = ++turn;
  if (!account || !minutes) return;
  let validity: number | null = null, since: number | null = null, unseen = 0;
  const later = (ms: number) => { timer = window.setTimeout(() => void tick(), ms); };
  const tick = async (): Promise<void> => {
    const started = Date.now(), first = since === null;
    let got: News;
    // Нет связи: повторим не позже чем через минуту, ошибки не показываем.
    try { got = await waitNew(account, validity, since, WAIT); }
    catch { if (mine === turn) later(Math.min(minutes, 1) * 60000); return; }
    if (mine !== turn) return;
    validity = got.validity;
    since = got.next;
    if (got.mails.length) {
      const text = newsText(got.mails, preview);
      host.show(text);
      if (!document.hasFocus()) { unseen += got.mails.length; document.title = `(${unseen}) ${title}`; }
      else unseen = 0;
      if (!document.hasFocus() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification('ENS-Dialog', { body: text, tag: 'ens-dialog-mail' });
        n.onclick = () => window.focus();
      }
    }
    if (!got.idle) later(minutes * 60000);
    // С IDLE ждём снова сразу; быстрый пустой ответ не должен превращаться в непрерывный опрос.
    else later(first || got.mails.length || Date.now() - started > 5000 ? 0 : 5000);
  };
  void tick();
}
