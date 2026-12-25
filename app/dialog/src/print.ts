// SPDX-License-Identifier: AGPL-3.0-or-later
// Печать письма: шапка (от кого, кому, когда, тема, вложения) и текст в отдельной скрытой рамке без скриптов и сети.
import type { Mail } from './mail';
import { escapeHtml, frameDoc, sanitizeHtml } from './sanitize';

const who = (a: { name: string; addr: string }): string => (a.name ? `${a.name} <${a.addr}>` : a.addr);
/** Стили письма не должны прятать шапку распечатки. */
const KEEP = 'display:block!important;visibility:visible!important;position:static!important;opacity:1!important;color:#000!important';

export function printDoc(m: Mail): string {
  const rows: [string, string][] = [
    ['От', who(m.from)],
    ['Кому', m.to.map(who).join(', ')],
    ['Копия', (m.cc ?? []).map(who).join(', ')],
    ['Дата', new Date(m.date).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })],
    ['Тема', m.subject],
    ['Вложения', (m.attachments ?? []).map((a) => a.name).join(', ')],
  ];
  const head = rows.filter(([, v]) => v).map(([k, v]) => `<div style="${KEEP}"><b>${k}:</b> ${escapeHtml(v)}</div>`).join('');
  const safe = m.html ? sanitizeHtml(m.html) : { html: `<pre style="white-space:pre-wrap;font:inherit">${escapeHtml(m.text)}</pre>`, blockedImages: 0, blockedOther: 0 };
  return frameDoc({ ...safe, html: `<header style="${KEEP};border-bottom:1px solid #000;padding-bottom:8px;margin-bottom:12px">${head}</header><div>${safe.html}</div>` });
}

/** Открыть системное окно печати для письма. */
export function printMail(m: Mail): void {
  document.querySelector('.dlg-print')?.remove();
  const frame = document.createElement('iframe');
  frame.className = 'dlg-print';
  // Без allow-scripts: скрипты письма не выполняются; same-origin нужен, чтобы окно программы могло вызвать печать.
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Печать письма';
  // Фокус в скрытую рамку не переводим: иначе следующий Ctrl+P уйдёт мимо программы.
  frame.onload = () => frame.contentWindow?.print();
  frame.srcdoc = printDoc(m);
  document.body.append(frame);
}
