// SPDX-License-Identifier: AGPL-3.0-or-later
// Дела: сборка из журнала изменений и список «Сегодня» (docs/dialog-calendar-crm.md). Без обращений к диску.

export interface Change { uid: string; task: string; at: number; author: string; field: string; value: unknown }
export interface MailRef { id: string; from: string; subject: string; date: number }
export interface Fields {
  title: string;
  note: string;
  status: string;
  /** Срок, ГГГГ-ММ-ДД, или пусто. */
  due: string;
  /** Время встречи «ЧЧ:ММ» или пусто. */
  time: string;
  /** Напоминание: местные дата и время «ГГГГ-ММ-ДДTЧЧ:ММ» или пусто. */
  remind: string;
  responsible: string;
  participants: string[];
  contact: string;
  mails: MailRef[];
  deleted: boolean;
}
export interface Task extends Fields { id: string; author: string; created: number; updated: number; statusSince: number }

export const STATUSES = ['Новое', 'В работе', 'Жду ответа', 'Сделано'];
export const WAITING = 'Жду ответа';
export const DONE = 'Сделано';
export const WAIT_DAYS = 3;
export const BLANK: Fields = { title: '', note: '', status: STATUSES[0], due: '', time: '', remind: '', responsible: '', participants: [], contact: '', mails: [], deleted: false };

/** Дела из журнала: по каждому полю берётся самая поздняя запись. Удалённые не показываются. */
export function fold(log: Change[]): Task[] {
  const map = new Map<string, Task>();
  for (const c of [...log].sort((a, b) => a.at - b.at || a.uid.localeCompare(b.uid))) {
    let t = map.get(c.task);
    if (!t) map.set(c.task, (t = { ...BLANK, id: c.task, author: c.author, created: c.at, updated: c.at, statusSince: c.at }));
    if (!(c.field in BLANK)) continue;
    if (c.field === 'status' && t.status !== c.value) t.statusSince = c.at;
    Object.assign(t, { [c.field]: c.value, updated: c.at });
  }
  return [...map.values()].filter((t) => !t.deleted);
}

/** Записи только об изменившихся полях; `before` отсутствует у нового дела. */
export function changes(id: string, before: Fields | null, after: Partial<Fields>, author: string, at = Date.now()): Change[] {
  const base = before ?? BLANK;
  return (Object.keys(after) as (keyof Fields)[])
    .filter((k) => k in BLANK && (JSON.stringify(after[k]) !== JSON.stringify(base[k]) || (!before && k === 'title')))
    .map((field) => ({ uid: crypto.randomUUID(), task: id, at, author, field, value: after[field] }));
}

export const day = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export interface Today { overdue: Task[]; today: Task[]; waiting: Task[] }
/** Просроченное, на сегодня и «жду ответа» дольше нескольких дней. Каждое дело только в одном разделе. */
export function todayList(tasks: Task[], now = Date.now()): Today {
  const t = day(now);
  const open = tasks.filter((x) => x.status !== DONE).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created);
  const overdue = open.filter((x) => x.due && x.due < t);
  const today = open.filter((x) => x.due === t);
  const waiting = open.filter((x) => x.status === WAITING && !overdue.includes(x) && !today.includes(x) && now - x.statusSince >= WAIT_DAYS * 86400000);
  return { overdue, today, waiting };
}

const shift = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d: Date) => shift(d, -((d.getDay() + 6) % 7));
/** Дни для вида: неделя (7) или месяц целыми неделями (6 недель), с понедельника. */
export function calendarDays(view: 'month' | 'week', at: Date): Date[] {
  const first = monday(view === 'month' ? new Date(at.getFullYear(), at.getMonth(), 1) : at);
  return Array.from({ length: view === 'month' ? 42 : 7 }, (_, i) => shift(first, i));
}

export const reminderKey = (t: Task): string => `${t.id}|${t.remind}`;
/** Напоминания, время которых настало; сделанные дела молчат. */
export function dueReminders(tasks: Task[], shown: Set<string>, now = Date.now()): Task[] {
  return tasks.filter((t) => t.status !== DONE && t.remind && new Date(t.remind).getTime() <= now && !shown.has(reminderKey(t)));
}
