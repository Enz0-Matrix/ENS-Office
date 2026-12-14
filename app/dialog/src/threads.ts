// SPDX-License-Identifier: AGPL-3.0-or-later
// Беседы из писем (ADR-037, docs/dialog-research.md, раздел 3): связи по Message-ID, In-Reply-To и References
// (схема JWZ в упрощённом виде), запасной путь: нормализованная тема и общие участники в окне 30 дней.
// Повторы по Message-ID убираются. Ничего не теряется: каждое письмо попадает ровно в одну беседу.

import type { Address, Conversation, Mail } from './mail';

const WINDOW_MS = 30 * 24 * 3600 * 1000;
// «Re:», «RE[2]:», «Отв:», «Ответ:» отрезаются; «Fwd:» и «Пересл.:» НЕ отрезаются (пересылка не продолжение ветки).
const RE_PREFIX = /^\s*((re|отв|ответ)\s*(\[\d+\])?\s*:\s*)+/i;

export const normalizeSubject = (s: string): string => s.replace(RE_PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase();

export function buildConversations(input: Mail[]): Conversation[] {
  // Повторы по Message-ID (копии в нескольких папках): остаётся первое.
  const seen = new Set<string>();
  const mails = input.filter((m) => !seen.has(m.id) && !!seen.add(m.id)).sort((a, b) => a.date - b.date);

  // Объединение по связям: узлы это Message-ID, в том числе тех писем, которых у нас нет.
  const uf = new Map<string, string>();
  const find = (x: string): string => {
    if (!uf.has(x)) uf.set(x, x);
    let r = x;
    while (uf.get(r) !== r) r = uf.get(r)!;
    uf.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) uf.set(rb, ra); };
  for (const m of mails) {
    find(m.id);
    for (const r of [...(m.inReplyTo ? [m.inReplyTo] : []), ...m.references]) union(m.id, r);
  }
  const groups = new Map<string, Mail[]>();
  for (const m of mails) { const k = find(m.id); (groups.get(k) ?? groups.set(k, []).get(k)!).push(m); }

  // Запасной путь: одиночные письма без связей присоединяются к беседе с той же темой и общим участником.
  const linked = (m: Mail) => !!m.inReplyTo || m.references.length > 0;
  const bySubject = new Set<string>();
  const list = [...groups.values()];
  const peopleOf = (g: Mail[]) => new Set(g.flatMap((m) => [m.from.addr, ...m.to.map((t) => t.addr)].map((a) => a.toLowerCase())));
  for (const g of list.slice()) {
    if (g.length !== 1 || linked(g[0])) continue;
    const m = g[0], subj = normalizeSubject(m.subject);
    if (!subj) continue;
    const mine = peopleOf(g);
    const target = list.find((o) => o !== g && o.length > 0 && normalizeSubject(o[0].subject) === subj
      && o.some((x) => Math.abs(x.date - m.date) <= WINDOW_MS) && [...peopleOf(o)].some((p) => mine.has(p)));
    if (target) { target.push(m); g.length = 0; bySubject.add(find(target[0].id)); }
  }

  return list.filter((g) => g.length > 0).map((g) => {
    g.sort((a, b) => a.date - b.date);
    const ids = new Set(g.map((m) => m.id));
    const parent = new Map<string, string>();
    for (const m of g) {
      // Родитель: In-Reply-To, если письмо у нас есть; иначе последняя известная ссылка из References.
      const cands = [...(m.inReplyTo ? [m.inReplyTo] : []), ...[...m.references].reverse()];
      const p = cands.find((c) => ids.has(c) && c !== m.id);
      if (p) parent.set(m.id, p);
    }
    const people = new Map<string, Address>();
    for (const m of g) for (const a of [m.from, ...m.to]) if (!people.has(a.addr.toLowerCase())) people.set(a.addr.toLowerCase(), a);
    return {
      id: g[0].id,
      subject: g[0].subject.replace(RE_PREFIX, '').trim() || g[0].subject,
      mails: g, parent,
      bySubject: bySubject.has(find(g[0].id)),
      last: g[g.length - 1].date,
      unread: g.filter((m) => m.unread).length,
      participants: [...people.values()],
    } satisfies Conversation;
  }).sort((a, b) => b.last - a.last);
}
