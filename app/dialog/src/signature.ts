// SPDX-License-Identifier: AGPL-3.0-or-later
// Подписи писем: хранение (по адресу ящика, на этом компьютере), шаблоны и сборка письма с подписью.
import { escapeHtml, sanitizeHtml } from './sanitize';

export interface Signature { html: string; on: boolean }
export interface Fields { name: string; title: string; org: string; phone: string; email: string; site: string }
export interface Inline { cid: string; mime: string; data: string }

const KEY = 'ens-dialog.signatures';

function all(): Record<string, Signature> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Signature>; } catch { return {}; }
}
/** Подпись ящика; если своей нет, общая. */
export function loadSignature(me: string): Signature {
  const s = all();
  return s[me.toLowerCase()] ?? s[''] ?? { html: '', on: true };
}
export function saveSignature(me: string, sig: Signature): void {
  const s = all();
  s[me.toLowerCase()] = { html: cleanSignature(sig.html), on: sig.on };
  localStorage.setItem(KEY, JSON.stringify(s));
}

/** Чистка перед показом и отправкой; <style> убирается: подпись вставляется прямо в окно программы. */
export function cleanSignature(html: string): string {
  const box = new DOMParser().parseFromString(sanitizeHtml(html).html, 'text/html').body;
  box.querySelectorAll('style').forEach((e) => e.remove());
  return box.innerHTML;
}

export const isEmpty = (html: string): boolean => !toText(html).trim() && !/<img\b/i.test(html);

/** Простой текст подписи для тех, кто читает письма без оформления. */
export function toText(html: string): string {
  const box = new DOMParser().parseFromString(html, 'text/html').body;
  const walk = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? '').replace(/\s+/g, ' ');
    if (!(n instanceof HTMLElement)) return '';
    if (n.tagName === 'BR') return '\n';
    let t = [...n.childNodes].map(walk).join('');
    if (n.tagName === 'A') { const h = n.getAttribute('href') ?? ''; if (/^https?:/i.test(h) && !t.includes(h.replace(/^https?:\/\//i, ''))) t += ` (${h})`; }
    if (n.tagName === 'TD') return `${t} `;
    return /^(DIV|P|TR|TABLE|LI|H[1-6])$/.test(n.tagName) ? `\n${t}\n` : t;
  };
  return walk(box).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

const EMPTY: Fields = { name: 'Имя Фамилия', title: 'Должность', org: 'Организация', phone: '+7 900 000-00-00', email: 'name@example.ru', site: 'example.ru' };
const filled = (f: Partial<Fields>): Fields => {
  const out = { ...EMPTY };
  for (const k of Object.keys(out) as (keyof Fields)[]) out[k] = escapeHtml(f[k]?.trim() || EMPTY[k]);
  return out;
};
const mail = (a: string) => `<a href="mailto:${a}">${a}</a>`;
const web = (s: string) => `<a href="${/^https?:/i.test(s) ? s : `https://${s}`}">${s}</a>`;

export const TEMPLATES: { id: string; title: string; build: (f: Partial<Fields>) => string }[] = [
  { id: 'business', title: 'Деловая', build: (v) => { const f = filled(v); return `<div>С уважением,</div><div><b>${f.name}</b></div><div>${f.title}, ${f.org}</div><div>Тел.: ${f.phone}</div><div>${mail(f.email)} · ${web(f.site)}</div>`; } },
  { id: 'short', title: 'Краткая', build: (v) => { const f = filled(v); return `<div><b>${f.name}</b> · ${f.phone}</div>`; } },
  { id: 'bar', title: 'С цветной полосой', build: (v) => { const f = filled(v); return `<table cellpadding="0" cellspacing="0"><tr><td style="border-left:4px solid #a82d5f;padding:2px 0 2px 10px"><div style="font-size:16px;color:#a82d5f"><b>${f.name}</b></div><div style="color:#666666">${f.title} · ${f.org}</div><div>${f.phone}</div><div>${mail(f.email)}</div></td></tr></table>`; } },
  { id: 'card', title: 'Карточка', build: (v) => { const f = filled(v); return `<table cellpadding="0" cellspacing="0" style="border:1px solid #d9d9d9;border-radius:8px"><tr><td style="background:#1f3a5f;color:#ffffff;padding:10px 14px"><div style="font-size:16px"><b>${f.org}</b></div><div>${web(f.site).replace('<a ', '<a style="color:#ffffff" ')}</div></td><td style="padding:10px 14px"><div><b>${f.name}</b></div><div style="color:#666666">${f.title}</div><div>${f.phone}</div><div>${mail(f.email)}</div></td></tr></table>`; } },
  { id: 'friendly', title: 'Неофициальная', build: (v) => { const f = filled(v); return `<div>Хорошего дня!</div><div style="font-size:18px;color:#2e7d32"><i>${f.name.split(' ')[0]}</i></div>`; } },
];

const lines = (t: string) => (t ? `<div style="white-space:pre-wrap">${escapeHtml(t)}</div>` : '');

/** Письмо с подписью: она встаёт после своего текста, но выше цитаты. Картинки подписи уходят вложениями cid. */
export function withSignature(text: string, quote: string, html: string): { text: string; html: string; inline: Inline[] } {
  const q = quote.trim() && text.trimEnd().endsWith(quote.trim()) ? quote.trim() : '';
  const body = (q ? text.trimEnd().slice(0, -q.length) : text).trimEnd();
  const doc = new DOMParser().parseFromString(cleanSignature(html), 'text/html').body;
  const inline: Inline[] = [];
  doc.querySelectorAll('img').forEach((img) => {
    const m = /^data:(image\/[a-z+]+);base64,(.*)$/i.exec(img.getAttribute('src') ?? '');
    if (!m) { img.remove(); return; }
    const cid = `sig${inline.length + 1}@ens-dialog`;
    inline.push({ cid, mime: m[1], data: m[2] });
    img.setAttribute('src', `cid:${cid}`);
  });
  const sig = toText(html);
  return {
    text: `${body}\n\n-- \n${sig}${q ? `\n\n${q}` : ''}\n`,
    html: `<!doctype html><html><body>${lines(body)}<br><div>-- </div>${doc.innerHTML}${q ? `<br>${lines(q)}` : ''}</body></html>`,
    inline,
  };
}
