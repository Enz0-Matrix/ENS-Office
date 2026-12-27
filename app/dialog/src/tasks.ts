// SPDX-License-Identifier: AGPL-3.0-or-later
// Дела: сборка из журнала изменений и список «Сегодня» (docs/dialog-calendar-crm.md). Без обращений к диску.

import { addDays, nextDay, parseRule, series } from './repeat';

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
  /** Повтор: правило RRULE или пусто. `due` тогда первый день ряда. */
  repeat: string;
  /** Дни ряда, которых не будет: отменённые и перенесённые. */
  except: string[];
  /** По какой день включительно разы отмечены сделанными. */
  doneTo: string;
  deleted: boolean;
}
export interface Task extends Fields { id: string; author: string; created: number; updated: number; statusSince: number }

export const STATUSES = ['Новое', 'В работе', 'Жду ответа', 'Сделано'];
export const WAITING = 'Жду ответа';
export const DONE = 'Сделано';
export const WAIT_DAYS = 3;

/** Колонка доски. `id` это значение статуса в деле, оно не меняется; переименование меняет только `name`. */
export interface Status { id: string; name: string }
/** Четыре статуса программы: на них держатся «Жду ответа» и «Сделано», поэтому их можно переименовать, но не убрать. */
export const BUILTIN = new Set(STATUSES);
/** Под этим номером в журнале лежит список статусов: это настройка, а не дело. */
export const CONFIG = 'config:statuses';

/** Статусы по порядку: из последней записи в журнале, иначе четыре обычных. */
export function statusList(log: Change[]): Status[] {
  const own = [...log].filter((c) => c.task === CONFIG && c.field === 'statuses' && Array.isArray(c.value)).sort((a, b) => a.at - b.at || a.uid.localeCompare(b.uid)).pop();
  const list = ((own?.value ?? []) as Status[]).filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string');
  // Испорченный или неполный список из чужого файла не должен прятать обычные статусы.
  return [...list, ...STATUSES.filter((id) => !list.some((s) => s.id === id)).map((id) => ({ id, name: id }))];
}

/** Записать новый список. Вторая запись («удалено») прячет настройку от прежних версий, не знающих о ней. */
export function statusChanges(list: Status[], author: string, at = stamp()): Change[] {
  return [['statuses', list], ['deleted', true]].map(([field, value]) => ({ uid: crypto.randomUUID(), task: CONFIG, at, author, field: field as string, value }));
}

/** Номер нового статуса: его первое название, а при совпадении с занятым номером с цифрой. */
export function newStatusId(name: string, taken: Set<string>): string {
  let id = name;
  for (let n = 2; taken.has(id); n++) id = `${name} (${n})`;
  return id;
}
export const BLANK: Fields = { title: '', note: '', status: STATUSES[0], due: '', time: '', remind: '', responsible: '', participants: [], contact: '', mails: [], repeat: '', except: [], doneTo: '', deleted: false };

/** Дела из журнала: по каждому полю берётся самая поздняя запись. Удалённые не показываются. */
export function fold(log: Change[]): Task[] {
  const map = new Map<string, Task>();
  for (const c of [...log].sort((a, b) => a.at - b.at || a.uid.localeCompare(b.uid))) {
    if (c.task === CONFIG) continue;
    let t = map.get(c.task);
    if (!t) map.set(c.task, (t = { ...BLANK, id: c.task, author: c.author, created: c.at, updated: c.at, statusSince: c.at }));
    if (!(c.field in BLANK)) continue;
    if (c.field === 'status' && t.status !== c.value) t.statusSince = c.at;
    Object.assign(t, { [c.field]: c.value, updated: c.at });
  }
  return [...map.values()].filter((t) => !t.deleted);
}

/** Время новой записи, всегда позже предыдущей: записи одной миллисекунды иначе упорядочились бы по случайному
 *  номеру, и старое значение поля могло бы победить новое (так было при ввозе ряда с изменённым разом). */
let lastStamp = 0;
const stamp = (): number => (lastStamp = Math.max(Date.now(), lastStamp + 1));

/** Записи только об изменившихся полях; `before` отсутствует у нового дела. */
export function changes(id: string, before: Fields | null, after: Partial<Fields>, author: string, at = stamp()): Change[] {
  const base = before ?? BLANK;
  return (Object.keys(after) as (keyof Fields)[])
    .filter((k) => k in BLANK && (JSON.stringify(after[k]) !== JSON.stringify(base[k]) || (!before && k === 'title')))
    .map((field) => ({ uid: crypto.randomUUID(), task: id, at, author, field, value: after[field] }));
}

export const day = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** День, по которому дело сейчас значится: у повторяющегося это ближайший неотмеченный раз. Пусто: ряд кончился.
 *  Встреча (есть время) переходит к следующему разу сама, дело без времени ждёт отметки «Сделано на этот раз». */
export function dueNow(t: Task, today: string): string {
  const rule = t.repeat && t.due ? parseRule(t.repeat, t.due) : null;
  if (!rule || t.status === DONE) return t.due;
  let from = t.doneTo ? addDays(t.doneTo, 1) : t.due;
  if (t.time && today > from) from = today;
  return nextDay(t.due, rule, from, t.except);
}

export interface Today { overdue: Task[]; today: Task[]; waiting: Task[] }
/** Просроченное, на сегодня и «жду ответа» дольше нескольких дней. Каждое дело только в одном разделе. */
export function todayList(tasks: Task[], now = Date.now()): Today {
  const t = day(now);
  const open = tasks.map((x) => ({ ...x, due: dueNow(x, t) })).filter((x) => x.status !== DONE).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created);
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
  return tasks.map((t) => occurrence(t, now)).filter((t) => t.status !== DONE && t.remind && new Date(t.remind).getTime() <= now && !shown.has(reminderKey(t)));
}

/** У повторяющегося дела напоминание переносится на последний раз, время напомнить о котором уже настало:
 *  за столько же до раза, за сколько задано до первого. Старше суток не поднимаем. */
function occurrence(t: Task, now: number): Task {
  const rule = t.repeat && t.due && t.remind ? parseRule(t.repeat, t.due) : null;
  if (!rule) return t;
  const at = (d: string) => new Date(`${d}T${t.time || '00:00'}`).getTime();
  const lead = at(t.due) - new Date(t.remind).getTime();
  let remind = '';
  for (const d of series(t.due, rule, t.except)) {
    const when = at(d) - lead;
    if (when > now) break;
    if (now - when < 86400000 && d > t.doneTo) { const x = new Date(when); remind = `${day(when)}T${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; }
  }
  return { ...t, remind };
}
