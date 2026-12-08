// SPDX-License-Identifier: AGPL-3.0-or-later
// Простой текст, Markdown и HTML (ADR-036): кодировка по содержимому, разбор в модель документа.

import { DOMParser as PMDOMParser, type Node as PMNode } from 'prosemirror-model';
import { schema } from '../schema';

/** Текст из байтов: метки BOM, UTF-8, иначе лучшая из кириллических кодовых страниц (windows-1251, cp866, koi8-r). Возвращает и название кодировки. */
export function decodeText(b: Uint8Array): { text: string; encoding: string } {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'UTF-8' };
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'UTF-16' };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'UTF-16' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'UTF-8' }; } catch { /* не UTF-8 */ }
  let best = { text: '', encoding: 'windows-1251', score: -1 };
  for (const enc of ['windows-1251', 'ibm866', 'koi8-r']) {
    const t = new TextDecoder(enc).decode(b);
    // Оценка: доля строчных русских букв среди букв; в неверной кодировке выходят «рамки» и заглавные вперемешку.
    const lower = (t.match(/[а-яё]/g) ?? []).length, upper = (t.match(/[А-ЯЁ]/g) ?? []).length, junk = (t.match(/[─-▟�]/g) ?? []).length;
    const score = lower - upper * 0.7 - junk * 2;
    if (score > best.score) best = { text: t, encoding: enc, score };
  }
  return { text: best.text, encoding: best.encoding };
}

const para = (t: string): PMNode => schema.nodes.paragraph.create(null, t ? schema.text(t) : undefined);
const docOf = (blocks: PMNode[]): PMNode => schema.nodes.doc.create(null, blocks.length ? blocks : [schema.nodes.paragraph.create()]);

/** Простой текст: строка файла это абзац (пустые строки сохраняются). Знаки управления, кроме табуляции, убираются. */
export function txtToDoc(text: string): PMNode {
  const lines = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').split('\n');
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return docOf(lines.map(para));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Встроенная разметка Markdown: код, жирный, курсив, зачёркнутый, ссылки, картинки data:. */
function inline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_m, c: string) => { codes.push(`<code>${esc(c)}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\((data:image\/[^)\s]+)\)/g, (_m, a: string, u: string) => `<img alt="${a}" src="${u}">`)
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_m, a: string) => esc(a ? `[картинка: ${a}]` : '[картинка]'))
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_m, t: string, u: string) => `<a href="${u}">${t}</a>`)
    .replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_m, u: string) => `<a href="${u}">${u}</a>`)
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_m, a?: string, b?: string) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, (_m, p: string, t: string) => `${p}<em>${t}</em>`)
    .replace(/(^|[^_\w])_([^_\s][^_]*)_(?![_\w])/g, (_m, p: string, t: string) => `${p}<em>${t}</em>`)
    .replace(/~~([^~]+)~~/g, '<s>$1</s>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]);
}

/** Markdown в HTML (основное: заголовки, списки с вложенностью, цитаты, код, таблицы, ссылки). Сырой HTML внутри текста не выполняется. */
export function mdToHtml(src: string): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      i++;
      for (const c of code) out.push(`<p>${esc(c) || '<br>'}</p>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<p>* * *</p>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${mdToHtml(q.join('\n'))}</blockquote>`);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(`<table><tbody><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (listRe.test(line)) {
      // Список с вложенностью по отступу.
      const items: { depth: number; ordered: boolean; text: string }[] = [];
      while (i < lines.length && lines[i].trim() && (listRe.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        const m = listRe.exec(lines[i]);
        if (m) items.push({ depth: Math.floor(m[1].replace(/\t/g, '    ').length / 2), ordered: /\d/.test(m[2]), text: m[3] });
        else if (items.length) items[items.length - 1].text += ` ${lines[i].trim()}`;
        i++;
      }
      let html = '';
      const stack: boolean[] = [];
      let prev = -1;
      for (const it of items) {
        const d = Math.min(it.depth, prev + 1);
        while (stack.length > d + 1) html += `</li></${stack.pop() ? 'ol' : 'ul'}>`;
        if (stack.length === d + 1) html += '</li>';
        while (stack.length < d + 1) { stack.push(it.ordered); html += `<${it.ordered ? 'ol' : 'ul'}>`; }
        html += `<li>${inline(it.text)}`;
        prev = d;
      }
      while (stack.length) html += `</li></${stack.pop() ? 'ol' : 'ul'}>`;
      out.push(html);
      continue;
    }
    // Абзац: подряд идущие строки склеиваются через пробел.
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*>|\s*(```|~~~))/.test(lines[i]) && !listRe.test(lines[i])) buf.push(lines[i++].trim());
    out.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  return out.join('\n');
}

/** HTML в документ: разбор через DOMParser браузера и правила разбора схемы (те же, что при вставке). Скрипты, стили и встроенные объекты отбрасываются. */
export function htmlToDoc(html: string): { doc: PMNode; lossy: string[] } {
  const lossy: string[] = [];
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const dropped = dom.querySelectorAll('script, style, iframe, object, embed, link, meta, noscript, svg, canvas, video, audio, form, input, button, select, textarea');
  if (dropped.length) lossy.push(`элементы страницы, которых нет в тексте (скрипты, формы, видео и т. п.): ${dropped.length}`);
  dropped.forEach((n) => n.remove());
  let remote = 0;
  dom.querySelectorAll('img').forEach((img) => { const s = img.getAttribute('src') ?? ''; if (!s.startsWith('data:image/')) { remote++; img.replaceWith(dom.createTextNode(img.alt ? `[картинка: ${img.alt}]` : '')); } });
  if (remote) lossy.push(`картинки по ссылке (не встроены в файл): ${remote}`);
  const doc = PMDOMParser.fromSchema(schema).parse(dom.body);
  return { doc: doc.childCount ? doc : docOf([]), lossy };
}
