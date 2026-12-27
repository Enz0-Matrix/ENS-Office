// SPDX-License-Identifier: AGPL-3.0-or-later
// Приглашения и календари .ics (RFC 5545): чтение встреч и выгрузка дел. Без обращений к диску.
import { addDays, between, DAYS, fromIso, parseRule } from './repeat';
import { BLANK, changes, day, fold, type Change, type Fields, type MailRef, type Task } from './tasks';

export interface Invite {
  uid: string;
  summary: string;
  location: string;
  description: string;
  organizer: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  recurring: boolean;
  /** Правило повтора, которое программа понимает, или пусто. */
  repeat: string;
  /** Дни, выпадающие из ряда (EXDATE и отдельно изменённые разы). */
  except: string[];
  /** Изменён только этот день ряда (RECURRENCE-ID). */
  instance: string;
  cancelled: boolean;
  /** Часовой пояс пересчитан приблизительно: время стоит проверить. */
  approx: boolean;
}

interface Prop { value: string; params: Record<string, string> }
type Zones = Map<string, { standard?: number; daylight?: number }>;

const LINE = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^;:]*))*):(.*)$/;
const text = (v: string) => v.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();
const offset = (v: string): number | undefined => { const m = /^([+-])(\d\d)(\d\d)/.exec(v); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : undefined; };

export const looksLikeCalendar = (data: Uint8Array): boolean => new TextDecoder().decode(data.subarray(0, 64)).replace(/^\uFEFF/, '').trimStart().startsWith('BEGIN:VCALENDAR');

/** Смещение пояса IANA (минуты) для местного времени, записанного как UTC; `null`: такого пояса нет. */
function ianaOffset(zone: string, wall: number): number | null {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const at = (ms: number) => {
      const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
      return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ms) / 60000;
    };
    return at(wall - at(wall) * 60000);
  } catch { return null; }
}

function when(p: Prop, zones: Zones): { date: Date; allDay: boolean; approx: boolean } | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(p.value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(m[i] ?? 0));
  if (!m[4]) return { date: new Date(y, mo - 1, d), allDay: true, approx: false };
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (m[7]) return { date: new Date(wall), allDay: false, approx: false };
  const tz = p.params.TZID;
  if (!tz) return { date: new Date(y, mo - 1, d, h, mi), allDay: false, approx: false };
  const iana = ianaOffset(tz, wall);
  if (iana !== null) return { date: new Date(wall - iana * 60000), allDay: false, approx: false };
  // Названия Windows (Outlook): смещение берётся из описания пояса в самом файле.
  const z = zones.get(tz);
  const off = z?.standard ?? z?.daylight;
  if (off === undefined) return { date: new Date(y, mo - 1, d, h, mi), allDay: false, approx: true };
  return { date: new Date(wall - off * 60000), allDay: false, approx: z!.daylight !== undefined && z!.daylight !== off };
}

/** Правило в местных днях. Если при переводе пояса встреча переехала на соседний день, дни недели сдвигаются тоже.
 *  Непонятное правило не угадываем: пусто, в календаре будет только первая встреча. */
function localRule(rule: string, dtstart: string, start: Date): string {
  const local = day(start.getTime());
  const wall = `${dtstart.slice(0, 4)}-${dtstart.slice(4, 6)}-${dtstart.slice(6, 8)}`;
  const shift = Math.round((fromIso(local).getTime() - fromIso(wall).getTime()) / 86400000);
  let out = rule.toUpperCase().replace(/UNTIL=(\d{8}T\d{6}Z)/, (_, v: string) => `UNTIL=${day(Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(9, 11), +v.slice(11, 13))).replace(/-/g, '')}`);
  if (shift) {
    if (/FREQ=(MONTHLY|YEARLY)/.test(out) && /BY/.test(out)) return '';
    out = shiftDays(out, shift);
  }
  return parseRule(out, local) ? out : '';
}

const shiftDays = (rule: string, by: number): string => rule.replace(/BYDAY=([A-Z,]+)/, (_, list: string) => `BYDAY=${list.split(',').map((d) => DAYS[(DAYS.indexOf(d) + by + 7) % 7]).join(',')}`);

export function parseIcs(src: string): Invite[] {
  const stack: string[] = [];
  const zones: Zones = new Map();
  const events: Map<string, Prop>[] = [];
  const excluded = new Map<Map<string, Prop>, Prop[]>();
  let method = '', zone = '';
  for (const line of src.replace(/^\uFEFF/, '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (!m) continue;
    const name = m[1].toUpperCase(), value = m[3];
    if (name === 'BEGIN') { stack.push(value.toUpperCase()); if (value.toUpperCase() === 'VEVENT') events.push(new Map()); continue; }
    if (name === 'END') { stack.pop(); continue; }
    const top = stack[stack.length - 1];
    if (name === 'METHOD') method = value.toUpperCase();
    else if (top === 'VTIMEZONE' && name === 'TZID') { zone = value; zones.set(zone, {}); }
    else if ((top === 'STANDARD' || top === 'DAYLIGHT') && name === 'TZOFFSETTO') { const z = zones.get(zone); if (z) z[top === 'STANDARD' ? 'standard' : 'daylight'] = offset(value); }
    else if (top === 'VEVENT') {
      const params: Record<string, string> = {};
      for (const p of m[2].matchAll(/;([A-Za-z0-9-]+)=(?:"([^"]*)"|([^;:]*))/g)) params[p[1].toUpperCase()] = p[2] ?? p[3];
      const event = events[events.length - 1];
      // EXDATE бывает несколькими строками и списком через запятую.
      if (name === 'EXDATE') excluded.set(event, [...(excluded.get(event) ?? []), ...value.split(',').map((v) => ({ value: v, params }))]);
      else event.set(name, { value, params });
    }
  }
  const out: Invite[] = [];
  for (const e of events) {
    const start = e.has('DTSTART') ? when(e.get('DTSTART')!, zones) : null;
    if (!start) continue;
    const dayOf = (p: Prop): string => { const w = when(p, zones); return w ? day(w.date.getTime()) : ''; };
    const instance = e.has('RECURRENCE-ID') ? dayOf(e.get('RECURRENCE-ID')!) : '';
    const rrule = e.get('RRULE')?.value ?? '';
    const get = (n: string) => text(e.get(n)?.value ?? '');
    const summary = get('SUMMARY') || '(без названия)';
    out.push({
      uid: get('UID') || `${summary}@${e.get('DTSTART')!.value}`,
      summary,
      location: get('LOCATION'),
      description: get('DESCRIPTION'),
      organizer: (e.get('ORGANIZER')?.value ?? '').replace(/^mailto:/i, ''),
      start: start.date,
      end: e.has('DTEND') ? when(e.get('DTEND')!, zones)?.date ?? null : null,
      allDay: start.allDay,
      recurring: e.has('RRULE'),
      repeat: rrule ? localRule(rrule, e.get('DTSTART')!.value, start.date) : '',
      except: (excluded.get(e) ?? []).map(dayOf).filter(Boolean),
      instance,
      cancelled: method === 'CANCEL' || get('STATUS').toUpperCase() === 'CANCELLED',
      approx: start.approx,
    });
  }
  return out;
}

export const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const whenText = (i: Invite): string => {
  const d = (x: Date) => x.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  if (i.allDay) return `${d(i.start)}, весь день`;
  const end = i.end ? (day(i.end.getTime()) === day(i.start.getTime()) ? `–${hhmm(i.end)}` : ` – ${d(i.end)} ${hhmm(i.end)}`) : '';
  return `${d(i.start)}, ${hhmm(i.start)}${end}`;
};

export const taskId = (uid: string): string => (uid.endsWith('@ens-dialog') ? uid.slice(0, -'@ens-dialog'.length) : `ics:${uid}`);

/** Записи, чтобы встреча появилась в календаре или обновилась; повторное добавление дела не плодит. */
export function inviteChanges(i: Invite, log: Change[], author: string, mail?: MailRef): Change[] {
  const master = taskId(i.uid);
  // Изменённый раз ряда это отдельное дело, а в самом ряду этот день пропускается.
  const id = i.instance ? `${master}#${i.instance}` : master;
  const tasks = fold(log);
  const cur: Task | undefined = tasks.find((t) => t.id === id);
  const before: Fields | null = cur ?? (log.some((c) => c.task === id) ? { ...BLANK, deleted: true } : null);
  const pad = (d: Date) => `${day(d.getTime())}T${hhmm(d)}`;
  const remind = new Date(i.start.getTime() - 15 * 60000);
  const note = [i.location && `Место: ${i.location}`, i.end && `Встреча: ${whenText(i)}`, i.recurring && !i.repeat && 'Повторяется по правилу, которое программа не понимает: в календаре только первая встреча.', i.description].filter(Boolean).join('\n');
  const after: Partial<Fields> = { title: i.summary, due: day(i.start.getTime()), time: i.allDay ? '' : hhmm(i.start), note, contact: i.organizer, deleted: false };
  if (!i.allDay && remind.getTime() > Date.now()) after.remind = pad(remind);
  if (mail && !cur?.mails.some((m) => m.id === mail.id)) after.mails = [...(cur?.mails ?? []), mail];
  if (!i.instance) {
    after.repeat = i.repeat;
    // Дни, убранные из ряда здесь (перенесённые вручную), повторное приглашение не возвращает.
    after.except = [...new Set([...(cur?.except ?? []), ...i.except])].sort();
    // Прошедшие встречи не висят долгом.
    if (i.repeat && !cur?.doneTo && after.due! < day(Date.now())) after.doneTo = addDays(day(Date.now()), -1);
  }
  const out = changes(id, before, after, author);
  const series = i.instance ? tasks.find((t) => t.id === master) : undefined;
  if (series && !series.except.includes(i.instance)) out.push(...changes(master, series, { except: [...series.except, i.instance].sort() }, author));
  return out;
}

/** Отмена из приглашения: всего дела или одного раза ряда. Пусто: отменять нечего. */
export function cancelChanges(i: Invite, log: Change[], author: string): Change[] {
  const tasks = fold(log);
  const master = taskId(i.uid);
  const own = tasks.find((t) => t.id === (i.instance ? `${master}#${i.instance}` : master));
  const out = own ? changes(own.id, own, { deleted: true }, author) : [];
  const series = i.instance ? tasks.find((t) => t.id === master) : undefined;
  if (series && !series.except.includes(i.instance)) out.push(...changes(master, series, { except: [...series.except, i.instance].sort() }, author));
  return out;
}

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** Строка не длиннее 75 байт: дальше перенос с пробелом. */
function wrap(line: string): string {
  const enc = new TextEncoder();
  let out = '', len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > 75) { out += '\r\n '; len = 1; }
    out += ch;
    len += n;
  }
  return out;
}
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

/** Дела со сроком в виде календаря для Outlook, Thunderbird и телефонов. */
export function toIcs(tasks: Task[]): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ENS-Office//ENS-Dialog//RU', 'CALSCALE:GREGORIAN'];
  for (const t of tasks) {
    if (!t.due) continue;
    const start = new Date(`${t.due}T${t.time || '00:00'}`);
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    // Даты со временем уходят в UTC: дни недели и пропуски переводим вместе с ними.
    const shift = t.time ? Math.round((fromIso(start.toISOString().slice(0, 10)).getTime() - fromIso(t.due).getTime()) / 86400000) : 0;
    const rule = t.repeat && parseRule(t.repeat, t.due);
    const repeat: string[] = [];
    if (rule) {
      let text = shift ? shiftDays(t.repeat, shift) : t.repeat;
      text = text.replace(/UNTIL=(\d{4})(\d\d)(\d\d)[^;]*/, (_, y: string, m: string, d: string) => `UNTIL=${t.time ? stamp(new Date(+y, +m - 1, +d, 23, 59, 59)) : `${y}${m}${d}`}`);
      repeat.push(`RRULE:${text}`);
      // Отмеченные сделанными разы остаются в календаре; пропущенные дни уходят в EXDATE.
      // Изменённый раз выгружается отдельным событием с RECURRENCE-ID: в EXDATE ему нельзя, иначе он пропадёт.
      const skip = t.except.filter((x) => between(t.due, rule, x, x).length && !tasks.some((o) => o.id === `${t.id}#${x}`));
      if (skip.length) repeat.push(t.time ? `EXDATE:${skip.map((x) => stamp(new Date(`${x}T${t.time}`))).join(',')}` : `EXDATE;VALUE=DATE:${skip.map((x) => x.replace(/-/g, '')).join(',')}`);
    }
    const uid = t.id.startsWith('ics:') ? t.id.slice(4).replace(/#\d{4}-\d\d-\d\d$/, '') : `${t.id}@ens-dialog`;
    const moved = t.id.startsWith('ics:') ? /#(\d{4})-(\d\d)-(\d\d)$/.exec(t.id) : null;
    // RECURRENCE-ID называет прежнее время раза, то есть время всего ряда.
    const was = tasks.find((o) => o.id === t.id.replace(/#[^#]*$/, ''))?.time ?? t.time;
    if (moved) repeat.push(was ? `RECURRENCE-ID:${stamp(new Date(`${moved[1]}-${moved[2]}-${moved[3]}T${was}`))}` : `RECURRENCE-ID;VALUE=DATE:${moved[1]}${moved[2]}${moved[3]}`);
    lines.push('BEGIN:VEVENT', `UID:${uid}`, ...repeat, `DTSTAMP:${stamp(new Date(t.updated))}`,
      ...(t.time ? [`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 3600000))}`]
        : [`DTSTART;VALUE=DATE:${t.due.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${day(next.getTime()).replace(/-/g, '')}`]),
      `SUMMARY:${esc(t.title)}`, ...(t.note ? [`DESCRIPTION:${esc(t.note)}`] : []), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(wrap).join('\r\n')}\r\n`;
}
