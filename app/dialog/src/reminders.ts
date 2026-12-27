// SPDX-License-Identifier: AGPL-3.0-or-later
// Напоминания о делах, пока программа открыта.
import { changes, dueReminders, fold, reminderKey, type Change, type Task } from './tasks';

const SHOWN = 'ens-dialog.reminded';
/** Отметка «дела есть»: без неё журнал (и системную ключницу) при запуске не трогаем. */
export const HAS_TASKS = 'ens-dialog.has-tasks';

const shownKeys = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(SHOWN) ?? '[]') as string[]); } catch { return new Set(); } };
const markShown = (key: string) => { try { localStorage.setItem(SHOWN, JSON.stringify([...shownKeys(), key].slice(-500))); } catch { /* напомним ещё раз */ } };
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export interface ReminderHost { log(add: Change[]): Promise<Change[]>; me(): string; open(id: string): void }

export function startReminders(host: ReminderHost, every = 30000): () => void {
  const box = document.createElement('div');
  box.className = 'dlg-remind';
  box.setAttribute('role', 'alert');
  const visible = new Set<string>();
  const card = (t: Task) => {
    const key = reminderKey(t);
    visible.add(key);
    const c = document.createElement('div');
    c.className = 'dlg-remind-card';
    const title = document.createElement('b');
    title.textContent = t.title;
    c.append(title);
    const button = (text: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dlg-btn';
      b.textContent = text;
      b.onclick = () => { c.remove(); if (!box.childElementCount) box.remove(); run(); };
      c.append(b);
    };
    button('Открыть', () => { markShown(key); host.open(t.id); });
    // У повторяющегося дела отложенное напоминание сдвинуло бы весь ряд.
    if (!t.repeat) button('Через час', () => { markShown(key); void host.log(changes(t.id, t, { remind: local(new Date(Date.now() + 3600000)) }, host.me())).catch(() => visible.delete(key)); });
    button('Понятно', () => markShown(key));
    box.append(c);
    if (!box.isConnected) document.body.append(box);
  };
  const tick = async () => {
    if (!localStorage.getItem(HAS_TASKS)) return;
    try {
      const shown = shownKeys();
      for (const t of dueReminders(fold(await host.log([])), shown)) if (!visible.has(reminderKey(t))) card(t);
    } catch { /* журнал сейчас недоступен: окно «Дела» покажет причину */ }
  };
  void tick();
  const timer = window.setInterval(() => void tick(), every);
  return () => window.clearInterval(timer);
}
