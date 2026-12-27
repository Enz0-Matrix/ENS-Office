// SPDX-License-Identifier: AGPL-3.0-or-later
// Адресная книга на этом компьютере и формат vCard (.vcf), которым обмениваются Outlook, Thunderbird и телефоны.

export interface Contact { id: string; name: string; emails: string[]; phones: string[]; org: string; note: string }

const KEY = 'ens-dialog.contacts';
const low = (s: string): string => s.trim().toLowerCase();

export function loadContacts(): Contact[] {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(l) ? (l as Contact[]) : []; } catch { return []; }
}
/** false: не записалось (кончилось место или хранилище недоступно). */
export function saveContacts(list: Contact[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}
export const newContact = (): Contact => ({ id: crypto.randomUUID(), name: '', emails: [], phones: [], org: '', note: '' });

/** Слияние при импорте: совпал адрес (а без адресов имя): дополняем, ничего своего не затирая. */
export function mergeContacts(list: Contact[], add: Contact[]): { list: Contact[]; added: number; updated: number } {
  const out = list.map((c) => ({ ...c, emails: [...c.emails], phones: [...c.phones] }));
  let added = 0, updated = 0;
  for (const c of add) {
    const same = out.find((x) => x.emails.some((e) => c.emails.some((f) => low(e) === low(f))) || (!c.emails.length && !x.emails.length && low(x.name) === low(c.name)));
    if (!same) { out.push(c); added++; continue; }
    const before = JSON.stringify(same);
    for (const e of c.emails) if (!same.emails.some((x) => low(x) === low(e))) same.emails.push(e);
    for (const p of c.phones) if (!same.phones.includes(p)) same.phones.push(p);
    same.name ||= c.name; same.org ||= c.org; same.note ||= c.note;
    if (JSON.stringify(same) !== before) updated++;
  }
  return { list: out, added, updated };
}

/** vCard 2.1 из Outlook пишет русский текст как quoted-printable с CHARSET=windows-1251. */
function decode(value: string, params: string): string {
  if (!/ENCODING=QUOTED-PRINTABLE/i.test(params)) return value;
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '=' && /^[0-9a-f]{2}$/i.test(value.slice(i + 1, i + 3))) { bytes.push(parseInt(value.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(value[i]));
  }
  const charset = /CHARSET=([\w-]+)/i.exec(params)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(Uint8Array.from(bytes)); } catch { return value; }
}

const unescape = (s: string): string => s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
const split = (s: string): string[] => s.split(/(?<!\\);/).map(unescape);

export function parseVcard(text: string): Contact[] {
  // Склейка перенесённых строк: пробелом (vCard 3 и 4) и знаком «=» в конце (quoted-printable).
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').replace(/(ENCODING=QUOTED-PRINTABLE[^\n]*?)=\n/gi, '$1\u0000').split('\n');
  const out: Contact[] = [];
  let c: Contact | null = null;
  let parts = '';
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\u0000/g, '');
    while (/ENCODING=QUOTED-PRINTABLE/i.test(line) && line.endsWith('=') && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i];
    const at = line.indexOf(':');
    if (at < 0) continue;
    const head = line.slice(0, at), name = head.split(';')[0].replace(/^[\w-]+\./, '').toUpperCase();
    const value = decode(line.slice(at + 1), head);
    if (name === 'BEGIN' && /vcard/i.test(value)) { c = newContact(); parts = ''; }
    else if (!c) continue;
    else if (name === 'END') {
      c.name ||= parts || c.org || c.emails[0] || '';
      if (c.name || c.phones.length) out.push(c);
      c = null;
    } else if (name === 'FN') c.name = unescape(value).trim();
    else if (name === 'N') parts = split(value).slice(0, 3).filter(Boolean).join(' ');
    else if (name === 'EMAIL' && value.includes('@')) c.emails.push(value.trim());
    else if (name === 'TEL' && value.trim()) c.phones.push(value.trim().replace(/^tel:/i, ''));
    else if (name === 'ORG') c.org = split(value).filter(Boolean).join(', ');
    else if (name === 'NOTE') c.note = unescape(value);
  }
  return out;
}

const escape = (s: string): string => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

export function toVcard(list: Contact[]): string {
  return list.map((c) => [
    'BEGIN:VCARD', 'VERSION:3.0', `FN:${escape(c.name)}`, `N:${escape(c.name)};;;;`,
    ...c.emails.map((e) => `EMAIL;TYPE=INTERNET:${e}`), ...c.phones.map((p) => `TEL:${p}`),
    ...(c.org ? [`ORG:${escape(c.org)}`] : []), ...(c.note ? [`NOTE:${escape(c.note)}`] : []), 'END:VCARD',
  ].join('\r\n')).join('\r\n') + '\r\n';
}

/** Контакты с сервера CardDAV (кладёт carddav.ts), только для чтения. */
export function remoteContacts(): Contact[] {
  try { const l = (JSON.parse(localStorage.getItem('ens-dialog.carddav') ?? 'null') as { contacts?: Contact[] } | null)?.contacts; return Array.isArray(l) ? l : []; } catch { return []; }
}

/** Подсказки адреса по началу имени или адреса: сначала из книги, потом из переписки. */
export function suggest(query: string, seen: { name: string; addr: string }[], limit = 6): { name: string; addr: string }[] {
  const q = low(query);
  if (!q) return [];
  const all = [...[...loadContacts(), ...remoteContacts()].flatMap((c) => c.emails.map((addr) => ({ name: c.name, addr }))), ...seen];
  const used = new Set<string>();
  return all.filter((a) => a.addr && (low(a.addr).startsWith(q) || low(a.name).split(/\s+/).some((w) => w.startsWith(q))) && !used.has(low(a.addr)) && !!used.add(low(a.addr))).slice(0, limit);
}
