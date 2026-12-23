// SPDX-License-Identifier: AGPL-3.0-or-later
// Поиск и замена Word для макросов: обычный поиск, коды ^p ^m ^13 ^t, подстановочные знаки. Документ разворачивается
// в строку, как его видит Word: знак абзаца «\r», разрыв страницы «\f», конец ячейки «\u0007», строки «\v».
import type { Node as PMNode } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { VbaError } from '../../../shared/src/vba/values';
import { schema } from '../schema';

export interface FindOptions { text: string; wildcards: boolean; matchCase: boolean; wholeWord: boolean }

interface Ch { from: number; to: number; pb?: number }
export interface Linear { s: string; map: Ch[] }

export function linearize(doc: PMNode): Linear {
  const blocks: { node: PMNode; pos: number; parent: PMNode | null }[] = [];
  doc.descendants((node, pos, parent) => { if (node.isTextblock) blocks.push({ node, pos, parent }); return !node.isTextblock; });
  let s = '';
  const map: Ch[] = [];
  const put = (c: string, m: Ch) => { s += c; map.push(m); };
  blocks.forEach((b, k) => {
    const start = b.pos + 1;
    if (b.node.attrs.pageBreakBefore) put('\f', { from: start, to: start, pb: b.pos });
    b.node.forEach((child, off) => {
      const at = start + off;
      if (child.isText) for (let i = 0; i < child.text!.length; i++) put(child.text![i], { from: at + i, to: at + i + 1 });
      else put(child.type.name === 'hard_break' ? '\v' : '\ufffc', { from: at, to: at + child.nodeSize });
    });
    const end = start + b.node.content.size;
    const next = blocks[k + 1];
    // Соседние абзацы одного контейнера можно объединить; на границе таблицы или списка знак не удаляется.
    if (next && next.parent === b.parent && next.pos === b.pos + b.node.nodeSize) put('\r', { from: end, to: next.pos + 1 });
    else put(next ? '\u0007' : '\r', { from: end, to: end });
  });
  return { s, map };
}

const esc = (c: string) => c.replace(/[.*+?^${}()|[\]\\\-/]/g, '\\$&');
const CODES: Record<string, string> = { p: '\r', m: '\f', t: '\t', l: '\v', '13': '\r', '12': '\f', '11': '\v', '9': '\t', '^': '^' };

/** Разобрать «^x» в начале строки: знак и длина кода. */
function code(src: string, i: number): { c: string; len: number } | null {
  if (src[i] !== '^') return null;
  const m = /^\^(\d+|.)/.exec(src.slice(i));
  if (!m) return null;
  const c = CODES[m[1].toLowerCase()] ?? (/^\d+$/.test(m[1]) ? String.fromCharCode(Number(m[1])) : null);
  if (c === null) throw new VbaError(5, `Неизвестный код поиска «^${m[1]}»`);
  return { c, len: m[0].length };
}

export function toRegExp(o: FindOptions): RegExp {
  const t = o.text;
  if (!t) throw new VbaError(5, 'Пустая строка поиска');
  if (t.length > 255) throw new VbaError(5854, 'Строка поиска длиннее 255 знаков');
  let re = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    const k = code(t, i);
    if (k) { re += esc(k.c); i += k.len - 1; continue; }
    if (!o.wildcards) { re += esc(c); continue; }
    if (c === '\\' && i + 1 < t.length) { re += esc(t[++i]); continue; }
    if (c === '?') re += '[\\s\\S]';
    else if (c === '*') re += '[\\s\\S]*?';
    else if (c === '@') re += '+';
    else if (c === '<') re += '(?<![\\p{L}\\p{N}])';
    else if (c === '>') re += '(?![\\p{L}\\p{N}])';
    else if (c === '(' || c === ')') re += c;
    else if (c === '{') {
      const m = /^\{(\d+)([;,]?)(\d*)\}/.exec(t.slice(i));
      if (!m) throw new VbaError(5, 'Неверное повторение в фигурных скобках');
      re += `{${m[1]}${m[2] ? `,${m[3]}` : ''}}`;
      i += m[0].length - 1;
    } else if (c === '[') {
      const end = t.indexOf(']', i + 1);
      if (end < 0) throw new VbaError(5, 'Не закрыта квадратная скобка');
      let body = t.slice(i + 1, end);
      const not = body.startsWith('!');
      if (not) body = body.slice(1);
      let cls = '';
      for (let j = 0; j < body.length; j++) {
        const kk = code(body, j);
        if (kk) { cls += esc(kk.c); j += kk.len - 1; } else if (body[j] === '-' && j > 0 && j < body.length - 1) cls += '-';
        else cls += esc(body[j] === '\\' && j + 1 < body.length ? body[++j] : body[j]);
      }
      re += `[${not ? '^' : ''}${cls}]`;
      i = end;
    } else re += esc(c);
  }
  if (o.wholeWord && !o.wildcards) re = `(?<![\\p{L}\\p{N}])${re}(?![\\p{L}\\p{N}])`;
  // С подстановочными знаками Word всегда различает регистр.
  return new RegExp(re, o.wildcards || o.matchCase ? 'gu' : 'giu');
}

/** Все совпадения внутри [from, to) позиций документа (последний знак абзаца документа не входит). */
export function findAll(lin: Linear, re: RegExp, from: number, to: number, limit = 100_000): RegExpExecArray[] {
  const out: RegExpExecArray[] = [];
  re.lastIndex = 0;
  let start = lin.map.findIndex((m) => m.from >= from);
  if (start < 0) return out;
  re.lastIndex = start;
  for (let m = re.exec(lin.s); m && out.length < limit; m = re.exec(lin.s)) {
    if (!m[0].length) { re.lastIndex++; continue; }
    const a = lin.map[m.index], b = lin.map[m.index + m[0].length - 1];
    const lastMark = m.index + m[0].length === lin.s.length && lin.s.endsWith('\r');
    if (b.to > to && !lastMark) break;
    // Последний знак абзаца и границы ячеек удалить нельзя.
    if (lastMark || (/\u0007/.test(m[0]) && a.from !== b.to)) continue;
    out.push(m);
  }
  return out;
}

/** Что вставить вместо совпадения: ^p и \r — новый абзац, ^& — найденное, \1…\9 — группы (с подстановочными знаками). */
export function replacement(rep: string, m: RegExpExecArray, wildcards: boolean): string {
  let out = '';
  for (let i = 0; i < rep.length; i++) {
    if (rep.startsWith('^&', i)) { out += m[0]; i++; continue; }
    const k = code(rep, i);
    if (k) { out += k.c; i += k.len - 1; continue; }
    if (wildcards && rep[i] === '\\' && /\d/.test(rep[i + 1] ?? '')) { out += m[Number(rep[++i])] ?? ''; continue; }
    out += rep[i];
  }
  return out;
}

/** Заменить совпадение; `insert` вставляет текст с переводами строк. Позиции остальных (раньше по тексту) не меняются. */
export function replaceMatch(tr: Transform, lin: Linear, m: RegExpExecArray, text: string, insert: (pos: number, text: string) => void): void {
  const first = lin.map[m.index], last = lin.map[m.index + m[0].length - 1];
  for (let i = m.index; i < m.index + m[0].length; i++) {
    const pb = lin.map[i].pb;
    if (pb === undefined) continue;
    const node = tr.doc.nodeAt(pb);
    if (node) tr.setNodeMarkup(pb, undefined, { ...node.attrs, pageBreakBefore: false });
  }
  const from = first.from, to = last.to;
  const marks = from < tr.doc.content.size ? tr.doc.resolve(Math.min(from + 1, to)).marks() : [];
  if (to > from) tr.delete(from, to);
  if (!text) return;
  if (!/[\r\n]/.test(text)) tr.replaceWith(from, from, schema.text(text, marks));
  else insert(from, text);
}
