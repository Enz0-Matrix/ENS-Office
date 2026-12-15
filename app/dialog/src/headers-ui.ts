// SPDX-License-Identifier: AGPL-3.0-or-later
// Отладка связей в беседах: «Заголовки письма» (окно и копирование, без тела письма) и «Обезличенные заголовки беседы»
// (адреса, имена, идентификаторы писем и по желанию темы заменены, связи сохранены): такой текст можно безопасно прислать разработчикам.
import { copyText } from '../../shared/src/platform';
import type { Conversation, Hdr, Mail } from './mail';
import { normalizeSubject } from './threads';

const RFC_DATE = (ms: number) => new Date(ms).toUTCString();

/** Заголовки письма: настоящие (с сервера) или собранные из полей (тестовые письма). */
export function headerList(m: Mail): Hdr[] {
  if (m.headers?.length) return m.headers;
  const a = (x: { name: string; addr: string }) => (x.name ? `${x.name} <${x.addr}>` : x.addr);
  const h: Hdr[] = [{ name: 'Message-ID', value: `<${m.id}>` }];
  if (m.inReplyTo) h.push({ name: 'In-Reply-To', value: `<${m.inReplyTo}>` });
  if (m.references.length) h.push({ name: 'References', value: m.references.map((r) => `<${r}>`).join(' ') });
  h.push({ name: 'Subject', value: m.subject }, { name: 'From', value: a(m.from) }, { name: 'To', value: m.to.map(a).join(', ') }, { name: 'Date', value: RFC_DATE(m.date) });
  return h;
}

/** Текст заголовков одного письма (как в окне «Заголовки»). */
export function headersText(m: Mail): string {
  return headerList(m).map((h) => `${h.name}: ${h.value}${h.decoded ? `\n    (расшифровано: ${h.decoded})` : ''}`).join('\n');
}

// ---------- обезличивание ----------

const EMAIL = /[^\s<>"',;()]+@[^\s<>"',;()]+/;
const PERSON = /(?:"?([^"<,;]*?)"?\s*)?<([^>]+)>|([^\s<>",;]+@[^\s<>",;]+)/g;
const PREFIX = /^\s*((?:re|отв|ответ|fwd?|пересл)\s*(?:\[\d+\])?\s*:\s*)+/i;

export interface AnonOptions { hideSubjects: boolean }

/** Обезличенные заголовки беседы: без текстов писем; связи (кто на что отвечал) и клиенты отправителей сохранены. */
export function anonymizeConversation(c: Conversation, opts: AnonOptions = { hideSubjects: true }): string {
  const addrs = new Map<string, number>();
  const ids = new Map<string, string>();
  const domains = new Map<string, number>();
  const subjects = new Map<string, number>();
  const addrNo = (e: string) => { const k = e.toLowerCase(); if (!addrs.has(k)) addrs.set(k, addrs.size + 1); return addrs.get(k)!; };
  const mapId = (raw: string) => {
    const id = raw.replace(/^<|>$/g, '').trim();
    if (!ids.has(id)) {
      const dom = id.includes('@') ? id.slice(id.lastIndexOf('@') + 1).toLowerCase() : '';
      if (!domains.has(dom)) domains.set(dom, domains.size + 1);
      ids.set(id, `m${ids.size + 1}@d${domains.get(dom)}`);
    }
    return ids.get(id)!;
  };
  const anonIds = (v: string) => v.replace(/<([^>]+)>/g, (_x, g: string) => `<${mapId(g)}>`).replace(/^([^<\s]+)$/, (x) => (x.includes('@') ? `<${mapId(x)}>` : x));
  const anonPeople = (v: string) => v.replace(/,(?=\S)/g, ', ').replace(PERSON, (_x, name: string | undefined, e1: string | undefined, e2: string | undefined) => {
    const e = e1 ?? e2 ?? '';
    if (!EMAIL.test(e)) return 'адрес';
    const n = addrNo(e);
    return name !== undefined && name.trim() ? `Лицо ${n} <a${n}@x>` : `a${n}@x`;
  });
  const anonSubject = (v: string) => {
    if (!opts.hideSubjects) return v;
    const pre = (PREFIX.exec(v)?.[0] ?? '').trim();
    const key = normalizeSubject(v);
    if (!subjects.has(key)) subjects.set(key, subjects.size + 1);
    return `${pre ? pre + ' ' : ''}Тема ${subjects.get(key)}`;
  };
  const order = new Map(c.mails.map((m, i) => [m.id, i + 1]));
  const lines: string[] = ['ENS-Dialog: обезличенные заголовки беседы (без текстов писем, адреса и имена заменены)', `Писем: ${c.mails.length}; часть связана по теме (запасной путь): ${c.bySubject ? 'да' : 'нет'}; темы ${opts.hideSubjects ? 'скрыты' : 'показаны'}`, ''];
  c.mails.forEach((m, i) => {
    lines.push(`--- письмо ${i + 1}${m.folder ? ` (папка: ${m.folder})` : ''}${m.mine ? ', отправлено вами' : ''} ---`);
    for (const h of headerList(m)) {
      const n = h.name.toLowerCase();
      const v = h.value;
      let out: string;
      if (n === 'message-id' || n === 'in-reply-to' || n === 'references' || n === 'x-original-message-id') out = anonIds(v);
      else if (['from', 'to', 'cc', 'sender', 'reply-to'].includes(n)) out = anonPeople(v);
      else if (n === 'subject') out = anonSubject(h.decoded ?? v);
      else if (n === 'thread-topic') out = opts.hideSubjects ? 'Тема' : v;
      else if (n === 'list-id') out = 'список';
      else out = v;
      lines.push(`${h.name}: ${out}`);
    }
    const par = c.parent.get(m.id);
    lines.push(`Вложений: ${m.attachments?.length ?? 0}`);
    lines.push(`Родитель, найденный программой: ${par ? `письмо ${order.get(par)}` : 'нет'}`);
    lines.push('');
  });
  return lines.join('\n');
}

// ---------- окна ----------

function modal(title: string, text: string, extra?: (box: HTMLElement) => void): void {
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = `<div class="dlg-form dlg-hdrs" role="dialog" aria-label="${title}"><h2></h2><div class="dlg-hdr-extra"></div><textarea readonly rows="16" spellcheck="false"></textarea><p class="dlg-hint">Тела писем здесь нет. Проверьте текст перед отправкой.</p><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button><button type="button" class="dlg-btn primary" data-f="copy">Копировать</button></div></div>`;
  box.querySelector('h2')!.textContent = title;
  const ta = box.querySelector('textarea')!;
  ta.value = text;
  const close = () => box.remove();
  box.querySelector<HTMLElement>('[data-f="close"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const cp = box.querySelector<HTMLButtonElement>('[data-f="copy"]')!;
  cp.onclick = async () => { await copyText(ta.value); cp.textContent = 'Скопировано'; setTimeout(() => { cp.textContent = 'Копировать'; }, 1500); };
  if (extra) extra(box);
  document.body.append(box);
  cp.focus();
}

/** Окно «Заголовки письма». */
export function headersDialog(m: Mail): void {
  modal('Заголовки письма', headersText(m));
}

/** Окно «Обезличенные заголовки беседы» с переключателем «скрыть темы». */
export function anonDialog(c: Conversation): void {
  let hide = true;
  modal('Обезличенные заголовки беседы', anonymizeConversation(c, { hideSubjects: hide }), (box) => {
    const row = box.querySelector<HTMLElement>('.dlg-hdr-extra')!;
    row.innerHTML = '<label class="dlg-inline"><input type="checkbox" checked> Скрыть темы писем</label>';
    row.querySelector('input')!.addEventListener('change', (e) => { hide = (e.target as HTMLInputElement).checked; box.querySelector('textarea')!.value = anonymizeConversation(c, { hideSubjects: hide }); });
  });
}
