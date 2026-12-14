// SPDX-License-Identifier: AGPL-3.0-or-later
// Безопасная отрисовка HTML письма (ADR-037, docs/dialog-research.md, раздел 4): чистка и изоляция.
// 1) Чистка: убираются скрипты, формы, встраиваемое, обработчики событий, javascript-ссылки; внешние картинки не грузятся.
// 2) Изоляция: письмо в iframe с пустым sandbox (без скриптов и без своего источника) и CSP без сети.
// Внешних запросов нет совсем; счётчик «заблокировано» показывается в окне письма.

export interface Safe { html: string; blockedImages: number; blockedOther: number }

const DROP = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'meta', 'link', 'base', 'audio', 'video', 'applet', 'noscript', 'template'];

export function sanitizeHtml(src: string): Safe {
  const doc = new DOMParser().parseFromString(src, 'text/html');
  let blockedImages = 0, blockedOther = 0;
  for (const el of Array.from(doc.querySelectorAll(DROP.join(',')))) { el.remove(); blockedOther++; }
  for (const el of Array.from(doc.querySelectorAll('*'))) {
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase(), v = a.value.trim().toLowerCase();
      if (n.startsWith('on')) { el.removeAttribute(a.name); blockedOther++; continue; }
      if ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action' || n === 'formaction') && /^(javascript|vbscript|data:text\/html)/.test(v)) { el.removeAttribute(a.name); blockedOther++; continue; }
      if (n === 'style' && /url\s*\(|expression\s*\(|@import/.test(v)) { el.removeAttribute(a.name); blockedOther++; continue; }
      if (n === 'background' || n === 'srcset' || n === 'ping') { el.removeAttribute(a.name); blockedImages++; continue; }
    }
    if (el.tagName === 'IMG') {
      const s = el.getAttribute('src') ?? '';
      if (!/^data:image\/(png|jpe?g|gif|webp);/i.test(s)) { el.removeAttribute('src'); el.setAttribute('alt', el.getAttribute('alt') || 'картинка заблокирована'); blockedImages++; }
    }
    if (el.tagName === 'A') { el.setAttribute('rel', 'noopener noreferrer'); el.setAttribute('target', '_blank'); }
  }
  for (const st of Array.from(doc.querySelectorAll('style'))) {
    if (/url\s*\(|@import/i.test(st.textContent ?? '')) { st.remove(); blockedOther++; }
  }
  return { html: doc.body.innerHTML, blockedImages, blockedOther };
}

export const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** Документ для `iframe.srcdoc`. Показывать только в iframe с `sandbox=""`. */
export function frameDoc(safe: Safe): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + '<style>body{font:14px/1.45 "Segoe UI",Arial,sans-serif;margin:12px;color:#242424;word-wrap:break-word}img{max-width:100%}a{color:#a8234f}</style></head>'
    + `<body>${safe.html}</body></html>`;
}

export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
