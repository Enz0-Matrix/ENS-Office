// SPDX-License-Identifier: AGPL-3.0-or-later
// Обезличивание документа (ADR-021, этап 2): обход текста ENS-Text и подстановка псевдонимов.
//
// Обходим: абзацы и ячейки таблиц, колонтитулы, сноски, примечания (текст, ответы, авторы), исправления (авторы),
// адреса ссылок, подложку. Исходный документ не меняется: результат строится как новый документ ProseMirror и
// новые метаданные, из которых exportDocx пишет отдельный файл. История версий и свойства исходного файла
// (автор, «кем изменён») в новый файл не попадают: exportDocx пишет свои.
// Не обходим: формулы, текст внутри рисунков, EXIF картинок (об этом честно говорит окно).

import type { Mark, Node as PMNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { Anonymizer, type Finding, type Item, type Rules } from '../../shared/src/anonymize';
import type { DocMeta, HfDoc } from './docx';
import { schema } from './schema';

const PLACEHOLDER = '￼';
const SLOTS = ['header', 'footer', 'firstHeader', 'firstFooter'] as const;

/** Откуда взят элемент: для подписи в окне. */
export const KIND_LABEL: Record<string, string> = {
  text: 'Текст',
  header: 'Колонтитул',
  footnote: 'Сноска',
  comment: 'Примечание',
  author: 'Автор правки или примечания',
  link: 'Адрес ссылки',
  watermark: 'Подложка',
};

type JsonNode = { type?: string; text?: string; content?: JsonNode[]; marks?: unknown[]; [k: string]: unknown };

/** Блоки JSON, у которых среди детей есть текст или вставки (абзацы, ячейки внутри таблиц и т. п.). */
function jsonBlocks(nodes: JsonNode[] | undefined, out: JsonNode[] = []): JsonNode[] {
  for (const n of nodes ?? []) {
    if (!Array.isArray(n.content)) continue;
    if (n.content.some((c) => c.type === 'text')) out.push(n);
    else jsonBlocks(n.content, out);
  }
  return out;
}

const blockText = (b: JsonNode) => (b.content ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : PLACEHOLDER)).join('');

/** Подставляет псевдонимы в текстовые узлы блока JSON (находки не выходят за границы блока). */
function rewriteJsonBlock(b: JsonNode, finds: Finding[], alias: Map<string, string>): void {
  const out: JsonNode[] = [];
  let c0 = 0;
  for (const child of b.content ?? []) {
    if (child.type !== 'text') {
      out.push(child);
      c0 += 1;
      continue;
    }
    const text = child.text ?? '';
    const c1 = c0 + text.length;
    let cursor = c0;
    let res = '';
    for (const f of finds) {
      if (f.end <= c0 || f.start >= c1) continue;
      const s = Math.max(f.start, c0);
      const e = Math.min(f.end, c1);
      res += text.slice(cursor - c0, s - c0);
      if (f.start >= c0) res += alias.get(f.key) ?? f.original;
      cursor = e;
    }
    res += text.slice(cursor - c0);
    if (res) out.push({ ...child, text: res });
    c0 = c1;
  }
  b.content = out;
}

/** Подстановка в обычную строку. */
function spliceString(text: string, finds: Finding[], alias: Map<string, string>): string {
  let res = '';
  let pos = 0;
  for (const f of [...finds].sort((a, b) => a.start - b.start)) {
    if (f.start < pos) continue;
    res += text.slice(pos, f.start) + (alias.get(f.key) ?? f.original);
    pos = f.end;
  }
  return res + text.slice(pos);
}

interface Seg { t0: number; len: number; pos: number; text: boolean }

export interface Collected {
  items: Item[];
  /** Какого рода каждый элемент: ключ — id элемента. */
  where: Map<string, string>;
  /** Что не обходится (для окна). */
  notCovered: string[];
  /** Строит обезличенный документ по выбранным находкам. Псевдонимы заносятся в таблицу соответствия an.mapping. */
  build: (selected: Finding[], an: Anonymizer, document: string) => { doc: PMNode; meta: DocMeta; replaced: number };
}

interface CommentInfo { id: number; author: string; text: string; replies: { author: string; date: string; text: string }[] }

/** Собирает всё, что надо искать, и запоминает, как подставить найденное. */
export function collect(doc: PMNode, meta: DocMeta): Collected {
  const items: Item[] = [];
  const where = new Map<string, string>();
  const add = (id: string, kind: string, text: string, hint?: Item['hint']) => {
    if (!text.trim()) return;
    items.push({ id, kind: kind === 'author' ? 'author' : 'text', text, hint });
    where.set(id, kind);
  };

  // --- основной текст
  const blocks = new Map<string, { pos: number; segs: Seg[] }>();
  const footnotes = new Map<string, { pos: number; blocks: JsonNode[]; content: JsonNode[] }>();
  const authors = new Set<string>();
  const comments = new Map<number, CommentInfo>();
  const links = new Set<string>();

  const noteMark = (m: Mark) => {
    if (m.type === schema.marks.comment) {
      const a = m.attrs as { id: number; author: string; text: string; replies: { author: string; date: string; text: string }[] };
      if (!comments.has(a.id)) comments.set(a.id, { id: a.id, author: a.author, text: a.text, replies: a.replies ?? [] });
    } else if (m.type === schema.marks.ins || m.type === schema.marks.del || m.type === schema.marks.fmtRev) {
      const au = String(m.attrs.author ?? '');
      if (au) authors.add(au);
    } else if (m.type === schema.marks.link) {
      links.add(String(m.attrs.href ?? ''));
    }
  };

  doc.descendants((node, pos) => {
    const rev = node.attrs?.rev as { author?: string } | null | undefined;
    if (rev?.author) authors.add(rev.author);
    const fmt = node.attrs?.fmtRev as { author?: string } | null | undefined;
    if (fmt?.author) authors.add(fmt.author);
    if (node.isTextblock) {
      let text = '';
      const segs: Seg[] = [];
      const late: (() => void)[] = [];
      node.forEach((child, off) => {
        const p = pos + 1 + off;
        if (child.isText) {
          segs.push({ t0: text.length, len: child.text!.length, pos: p, text: true });
          text += child.text;
          for (const m of child.marks) noteMark(m);
        } else {
          segs.push({ t0: text.length, len: 1, pos: p, text: false });
          text += PLACEHOLDER;
          if (child.type === schema.nodes.footnote) {
            const content = JSON.parse(JSON.stringify(child.attrs.content ?? [])) as JsonNode[];
            const bl = jsonBlocks(content);
            footnotes.set(`f:${p}`, { pos: p, blocks: bl, content });
            late.push(() => bl.forEach((b, i) => add(`f:${p}:${i}`, 'footnote', blockText(b))));
          }
        }
      });
      if (text.trim()) {
        const id = `b:${pos}`;
        blocks.set(id, { pos, segs });
        add(id, 'text', text);
      }
      late.forEach((f) => f());
      return false;
    }
    return true;
  });

  // --- колонтитулы (копия: исходные метаданные не трогаем)
  const hf = { ...meta.hf };
  for (const slot of SLOTS) {
    const d = meta.hf[slot];
    if (!d) continue;
    const clone = JSON.parse(JSON.stringify(d)) as JsonNode;
    hf[slot] = clone as HfDoc;
    jsonBlocks(clone.content).forEach((b, i) => add(`h:${slot}:${i}`, 'header', blockText(b)));
  }
  const hfBlocks = new Map<string, JsonNode>();
  for (const slot of SLOTS) {
    const d = hf[slot] as JsonNode | null;
    if (d) jsonBlocks(d.content).forEach((b, i) => hfBlocks.set(`h:${slot}:${i}`, b));
  }
  if (meta.watermark) add('w:0', 'watermark', meta.watermark);

  // --- авторы, примечания, ссылки
  for (const au of authors) add(`a:${au}`, 'author', au, 'fio');
  for (const c of comments.values()) {
    if (c.author) add(`a:${c.author}`, 'author', c.author, 'fio');
    add(`c:${c.id}`, 'comment', c.text);
    c.replies.forEach((r, i) => {
      if (r.author) add(`a:${r.author}`, 'author', r.author, 'fio');
      add(`r:${c.id}:${i}`, 'comment', r.text);
    });
  }
  for (const href of links) add(`l:${href}`, 'link', href);

  // авторы могли добавиться дважды (из исправлений и из примечаний): оставляем первый элемент
  const seen = new Set<string>();
  const uniq = items.filter((it) => (seen.has(it.id) ? false : (seen.add(it.id), true)));

  const notCovered = ['формулы', 'текст внутри рисунков и надписей-рисунков', 'метаданные картинок (EXIF)', 'имена вложенных файлов'];

  const build: Collected['build'] = (selected, an, document) => {
    // Псевдонимы выдаём в порядке просмотра, чтобы нумерация совпала с показанной в окне.
    const alias = new Map<string, string>();
    for (const f of selected) alias.set(f.key, an.commit(f, document));
    const byItem = new Map<string, Finding[]>();
    for (const f of selected) (byItem.get(f.itemId) ?? byItem.set(f.itemId, []).get(f.itemId)!).push(f);
    const textOf = new Map(uniq.map((it) => [it.id, it.text]));
    const authorAlias = (name: string): string => {
      const f = byItem.get(`a:${name}`)?.[0];
      return f ? alias.get(f.key) ?? name : name;
    };
    const str = (id: string, fallback: string): string => {
      const fs = byItem.get(id);
      return fs ? spliceString(textOf.get(id) ?? fallback, fs, alias) : fallback;
    };

    // колонтитулы
    for (const [id, b] of hfBlocks) {
      const fs = byItem.get(id);
      if (fs) rewriteJsonBlock(b, fs.sort((x, y) => x.start - y.start), alias);
    }
    // Тексты макросов не проверяются на личные данные: в обезличенный документ они не переходят.
    const newMeta: DocMeta = { ...meta, macros: undefined, hf, watermark: meta.watermark ? str('w:0', meta.watermark) : meta.watermark };

    // Строим на транзакции отдельного состояния: документ в окне редактора не трогаем.
    const t = EditorState.create({ doc }).tr;

    // 1) метки (примечания, исправления, ссылки): позиции не меняются
    const newComments = new Map<number, Record<string, unknown>>();
    for (const c of comments.values()) {
      newComments.set(c.id, {
        author: c.author ? authorAlias(c.author) : c.author,
        text: str(`c:${c.id}`, c.text),
        replies: c.replies.map((r, i) => ({ ...r, author: r.author ? authorAlias(r.author) : r.author, text: str(`r:${c.id}:${i}`, r.text) })),
      });
    }
    const markFix = (m: Mark): Mark | null => {
      if (m.type === schema.marks.comment) return schema.marks.comment.create({ ...m.attrs, ...newComments.get(m.attrs.id as number) });
      if (m.type === schema.marks.ins || m.type === schema.marks.del || m.type === schema.marks.fmtRev) {
        const au = String(m.attrs.author ?? '');
        return au && authorAlias(au) !== au ? m.type.create({ ...m.attrs, author: authorAlias(au) }) : null;
      }
      if (m.type === schema.marks.link) {
        const href = String(m.attrs.href ?? '');
        const nh = str(`l:${href}`, href);
        return nh !== href ? schema.marks.link.create({ href: nh }) : null;
      }
      return null;
    };
    doc.descendants((node, pos) => {
      if (node.isTextblock || node.isInline) {
        if (node.isText) {
          for (const m of node.marks) {
            const nm = markFix(m);
            if (nm && !nm.eq(m)) {
              t.removeMark(pos, pos + node.nodeSize, m);
              t.addMark(pos, pos + node.nodeSize, nm);
            }
          }
        }
        return node.isTextblock;
      }
      const rev = node.attrs?.rev as { author?: string } | null | undefined;
      if (rev?.author && authorAlias(rev.author) !== rev.author) t.setNodeMarkup(pos, undefined, { ...node.attrs, rev: { ...rev, author: authorAlias(rev.author) } });
      return true;
    });
    // абзацы с исправлением знака абзаца: узел-textblock тоже может нести rev
    doc.descendants((node, pos) => {
      const rev = node.attrs?.rev as { author?: string } | null | undefined;
      if (node.isTextblock && rev?.author && authorAlias(rev.author) !== rev.author) t.setNodeMarkup(pos, undefined, { ...node.attrs, rev: { ...rev, author: authorAlias(rev.author) } });
      return !node.isTextblock;
    });

    // Диаграмма из Word несёт вложенную книгу с любыми скрытыми данными: в копию она не идёт, диаграмма строится заново.
    doc.descendants((node, pos) => {
      const dg = node.type === schema.nodes.image ? node.attrs.diagram as { orig?: unknown } | null : null;
      if (dg?.orig) t.setNodeMarkup(t.mapping.map(pos), undefined, { ...node.attrs, diagram: { ...dg, orig: undefined } });
      return true;
    });
    // Авторы исправлений оформления абзацев.
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const fmt = node.attrs.fmtRev as { author?: string } | null;
      if (fmt?.author && authorAlias(fmt.author) !== fmt.author) t.setNodeMarkup(pos, undefined, { ...t.doc.nodeAt(pos)!.attrs, fmtRev: { ...fmt, author: authorAlias(fmt.author) } });
      return false;
    });

    // 2) текст и сноски — от конца к началу, чтобы позиции не сдвигались
    type Op = { pos: number; run: () => void };
    const ops: Op[] = [];
    let replaced = 0;
    for (const [id, bl] of blocks) {
      const fs = byItem.get(id);
      if (!fs) continue;
      for (const f of fs) {
        const from = posAt(bl.segs, f.start, false);
        const to = posAt(bl.segs, f.end - 1, true);
        if (from === null || to === null) continue;
        replaced++;
        ops.push({ pos: from, run: () => {
          const marks = t.doc.nodeAt(from)?.marks ?? [];
          t.replaceWith(from, to, schema.text(alias.get(f.key) ?? f.original, marks));
        } });
      }
    }
    for (const [fid, fn] of footnotes) {
      let changed = false;
      fn.blocks.forEach((b, i) => {
        const fs = byItem.get(`${fid}:${i}`);
        if (!fs) return;
        rewriteJsonBlock(b, fs.sort((x, y) => x.start - y.start), alias);
        replaced += fs.length;
        changed = true;
      });
      if (changed) ops.push({ pos: fn.pos, run: () => { t.setNodeMarkup(fn.pos, undefined, { ...t.doc.nodeAt(fn.pos)!.attrs, content: fn.content }); } });
    }
    ops.sort((a, b) => b.pos - a.pos).forEach((o) => o.run());
    for (const [id, fs] of byItem) if (id.startsWith('h:') || id.startsWith('w:') || id.startsWith('a:') || id.startsWith('c:') || id.startsWith('r:') || id.startsWith('l:')) replaced += fs.length;
    return { doc: t.doc, meta: newMeta, replaced };
  };

  return { items: uniq, where, notCovered, build };
}

/** Позиция документа для смещения в тексте абзаца. end=true: позиция после символа. Только внутри текстовых узлов. */
function posAt(segs: Seg[], off: number, end: boolean): number | null {
  for (const s of segs) {
    if (off >= s.t0 && off < s.t0 + s.len) return s.text ? s.pos + (off - s.t0) + (end ? 1 : 0) : null;
  }
  return null;
}

export { Anonymizer };
export type { Rules };
