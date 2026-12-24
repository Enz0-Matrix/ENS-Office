// SPDX-License-Identifier: AGPL-3.0-or-later
// Приглашения и календари .ics (RFC 5545): чтение встреч и выгрузка дел. Без обращений к диску.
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

export function parseIcs(src: string): Invite[] {
  const stack: string[] = [];
  const zones: Zones = new Map();
  const events: Map<string, Prop>[] = [];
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
      events[events.length - 1].set(name, { value, params });
    }
  }
  const out: Invite[] = [];
  for (const e of events) {
    const start = e.has('DTSTART') ? when(e.get('DTSTART')!, zones) : null;
    // Отдельные переносы повторяющейся встречи не разворачиваются.
    if (!start || e.has('RECURRENCE-ID')) continue;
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
  const id = taskId(i.uid);
  const cur: Task | undefined = fold(log).find((t) => t.id === id);
  const before: Fields | null = cur ?? (log.some((c) => c.task === id) ? { ...BLANK, deleted: true } : null);
  const pad = (d: Date) => `${day(d.getTime())}T${hhmm(d)}`;
  const remind = new Date(i.start.getTime() - 15 * 60000);
  const note = [i.location && `Место: ${i.location}`, i.end && `Встреча: ${whenText(i)}`, i.recurring && 'Повторяется; в календаре только первая встреча.', i.description].filter(Boolean).join('\n');
  const after: Partial<Fields> = { title: i.summary, due: day(i.start.getTime()), time: i.allDay ? '' : hhmm(i.start), note, contact: i.organizer, deleted: false };
  if (!i.allDay && remind.getTime() > Date.now()) after.remind = pad(remind);
  if (mail && !cur?.mails.some((m) => m.id === mail.id)) after.mails = [...(cur?.mails ?? []), mail];
  return changes(id, before, after, author);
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
    lines.push('BEGIN:VEVENT', `UID:${t.id.startsWith('ics:') ? t.id.slice(4) : `${t.id}@ens-dialog`}`, `DTSTAMP:${stamp(new Date(t.updated))}`,
      ...(t.time ? [`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 3600000))}`]
        : [`DTSTART;VALUE=DATE:${t.due.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${day(next.getTime()).replace(/-/g, '')}`]),
      `SUMMARY:${esc(t.title)}`, ...(t.note ? [`DESCRIPTION:${esc(t.note)}`] : []), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(wrap).join('\r\n')}\r\n`;
}
