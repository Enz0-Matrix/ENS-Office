// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Dialog: каркас (0.0.1, предварительная). Окно на общем коде app/shared (ADR-016): заставка при запуске
// и окно «задумчивость» из общего каркаса логотипа. Почты пока нет, это ADR-037.
import '../../shared/src/styles.css';
import './dialog.css';
import { busyOverlay, showStartupSplash } from '../../shared/src/splash';
import { dialogLogo } from './logo';
import { APP_VERSION } from './version';
import { FIXTURES } from './fixtures';
import { buildConversations } from './threads';
import { DialogView } from './view';
import { accountDialog } from './accounts-ui';
import { fetchMail, mailAvailable, pickSavePath, saveAccount, saveAttachment, sendMail, type Account } from './backend';
import { composeDialog, replyInit } from './compose-ui';

document.getElementById('ver')!.textContent = APP_VERSION;
void showStartupSplash(dialogLogo);

const convs = buildConversations(FIXTURES);
const view = new DialogView(document.getElementById('list')!, document.getElementById('chat')!, document.getElementById('dock')!, document.getElementById('cards')!, convs);
(window as unknown as { __dialog: unknown }).__dialog = { convs, view };

document.getElementById('think')!.addEventListener('click', () => {
  const busy = busyOverlay(dialogLogo, { title: 'Загрузка писем', name: 'пример для проверки анимации' });
  let f = 0;
  busy.update('Читаю заголовки…', 0);
  const timer = window.setInterval(() => {
    f = Math.min(1, f + 0.05);
    busy.update('Читаю заголовки…', f);
    if (f >= 1) { window.clearInterval(timer); busy.close(); }
  }, 150);
  void busy.cancelled.then(() => { window.clearInterval(timer); busy.close(); });
});

// Подключение к почте: читаем входящие и «Отправленные» (только чтение), строим беседы.
const srcEl = document.getElementById('src')!;
const demoBtn = document.getElementById('demo')!;
const accBtn = document.getElementById('acc')!;
const writeBtn = document.getElementById('write')!;
writeBtn.onclick = () => compose({}, true);
srcEl.textContent = 'Тестовые письма';

let current: Account | null = null;
const whenText = (ms: number) => new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

function compose(init: Parameters<typeof composeDialog>[1] = {}, restoreDraft = false): void {
  const a = current;
  if (!a) return;
  composeDialog({
    me: a.me, fromName: '',
    send: (o, saveCopy) => sendMail(a, o, saveCopy),
    onSent: (r) => {
      toast(r.copy_error ? `Письмо отправлено. Копию в «Отправленные» сохранить не удалось: ${r.copy_error}` : r.copy ? `Письмо отправлено, копия в «${r.copy}»` : 'Письмо отправлено', !!r.copy_error);
      void connectAccount(a, true).catch(() => { /* список обновится при следующем подключении */ });
    },
  }, init, { restoreDraft });
}

async function connectAccount(a: Account, quiet = false): Promise<void> {
  const busy = quiet ? { update() { /* без окна */ }, close() { /* без окна */ } } : busyOverlay(dialogLogo, { title: 'Загрузка писем', name: `${a.user} · ${a.host}` });
  try {
    busy.update('Подключаюсь к серверу…', null);
    const inbox = await fetchMail(a, 'INBOX', 100);
    let mails = inbox.mails.map((m) => ({ ...m, folder: 'INBOX' }));
    const sent = inbox.folders.find((f) => f.special === 'sent');
    if (sent) { busy.update('Читаю «Отправленные»…', 0.6); mails = [...mails, ...(await fetchMail(a, sent.path, 100)).mails.map((m) => ({ ...m, folder: sent.path }))]; }
    busy.update('Собираю беседы…', 0.95);
    saveAccount(a);
    current = a;
    writeBtn.hidden = false;
    view.replier = (m) => compose(replyInit(m, a.me, whenText));
    view.saver = async (m, att) => {
      try {
        const path = await pickSavePath(att.name);
        if (!path) return;
        const done = await saveAttachment(a, m.folder ?? 'INBOX', m.uid ?? 0, att.index, path);
        toast(`Сохранено: ${done}`);
      } catch (e) { toast(`Не удалось сохранить: ${(e as Error).message ?? e}`, true); }
    };
    const list = buildConversations(mails);
    view.setConversations(list, a.me);
    (window as unknown as { __dialog: { convs: unknown } }).__dialog.convs = list;
    srcEl.textContent = `${a.user} · писем: ${mails.length}`;
    demoBtn.hidden = false;
  } finally {
    busy.close();
  }
}
accBtn.onclick = () => {
  if (!mailAvailable()) { srcEl.textContent = 'Почта работает только в установленной программе'; return; }
  accountDialog(connectAccount);
};
demoBtn.onclick = () => {
  view.saver = undefined;
  view.replier = undefined;
  current = null;
  writeBtn.hidden = true; view.setConversations(buildConversations(FIXTURES), 'me@ens.test'); srcEl.textContent = 'Тестовые письма'; demoBtn.hidden = true; };

function toast(text: string, bad = false): void {
  const t = document.createElement('div');
  t.className = `dlg-toast${bad ? ' bad' : ''}`;
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 8000 : 5000);
}
