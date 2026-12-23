// SPDX-License-Identifier: AGPL-3.0-or-later
// Беседы из писем (ADR-037, docs/dialog-research.md, раздел 3): связи по Message-ID, In-Reply-To и References
// (схема JWZ в упрощённом виде), запасной путь: нормализованная тема и общие участники в окне 30 дней.
// Повторы по Message-ID убираются. Ничего не теряется: каждое письмо попадает ровно в одну беседу.

import type { Address, Conversation, Mail } from './mail';

const WINDOW_MS = 30 * 24 * 3600 * 1000;
// «Re:», «RE[2]:», «Отв:», «Ответ:» отрезаются; «Fwd:» и «Пересл.:» НЕ отрезаются (пересылка не продолжение ветки).
// Пометки внешней почты вроде «[EXTERNAL]» в начале темы тоже не считаются.
const RE_PREFIX = /^\s*(\[(external|внешн[а-я]*)\]\s*)?((re|aw|sv|отв|ответ)\s*(\[\d+\]|\(\d+\))?\s*[:：]\s*)+/i;

export const normalizeSubject = (s: string): string => s.replace(RE_PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Thread-Index от Outlook и Exchange: 22 байта начала беседы и по 5 байт на каждый ответ. Пустая строка: заголовка нет или он испорчен. */
function threadIndex(m: Mail): string {
  const v = m.headers?.find((h) => h.name.toLowerCase() === 'thread-index')?.value.replace(/\s+/g, '');
  if (!v) return '';
  try { const b = atob(v); return b.length >= 22 && (b.length - 22) % 5 === 0 ? b : ''; } catch { return ''; }
}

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
    const ti = threadIndex(m);
    if (ti) union(m.id, `ti:${ti.slice(0, 22)}`);
  }
  const groups = new Map<string, Mail[]>();
  for (const m of mails) { const k = find(m.id); (groups.get(k) ?? groups.set(k, []).get(k)!).push(m); }

  // Запасной путь: одиночное письмо без связей (или ветка, у начала которой тема «Re:», а связей нет)
  // присоединяется к беседе с той же темой и общим участником.
  const linked = (m: Mail) => !!m.inReplyTo || m.references.length > 0 || !!threadIndex(m);
  const bySubject = new Set<string>();
  const list = [...groups.values()];
  const peopleOf = (g: Mail[]) => new Set(g.flatMap((m) => [m.from.addr, ...m.to.map((t) => t.addr)].map((a) => a.toLowerCase())));
  for (const g of list.slice()) {
    if (!g.length) continue;
    const m = g.reduce((a, b) => (b.date < a.date ? b : a));
    if (linked(m) || (g.length > 1 && !RE_PREFIX.test(m.subject))) continue;
    const subj = normalizeSubject(m.subject);
    if (!subj) continue;
    const mine = peopleOf(g);
    const target = list.find((o) => o !== g && o.length > 0 && normalizeSubject(o[0].subject) === subj
      && o.some((x) => Math.abs(x.date - m.date) <= WINDOW_MS) && [...peopleOf(o)].some((p) => mine.has(p)));
    if (target) { target.push(...g); g.length = 0; bySubject.add(find(target[0].id)); }
  }

  return list.filter((g) => g.length > 0).map((g) => {
    g.sort((a, b) => a.date - b.date);
    const ids = new Set(g.map((m) => m.id));
    const parent = new Map<string, string>();
    const guessed = new Set<string>();
    const byIndex = new Map(g.map((m) => [threadIndex(m), m.id] as const).filter(([k]) => k));
    for (const [i, m] of g.entries()) {
      // Родитель: In-Reply-To, если письмо у нас есть; иначе последняя известная ссылка из References.
      const cands = [...(m.inReplyTo ? [m.inReplyTo] : []), ...[...m.references].reverse()];
      let p = cands.find((c) => ids.has(c) && c !== m.id);
      // Outlook и Exchange без References: ближайший предок по Thread-Index.
      const ti = threadIndex(m);
      for (let n = ti.length - 5; !p && n >= 22; n -= 5) p = byIndex.get(ti.slice(0, n));
      // Заголовков связи нет, но тема «Re:»: предполагаем последнее более раннее письмо от одного из адресатов.
      if (!p && RE_PREFIX.test(m.subject)) {
        const to = new Set(m.to.map((a) => a.addr.toLowerCase()));
        const earlier = g.slice(0, i).reverse().find((x) => x.date < m.date && to.has(x.from.addr.toLowerCase()));
        if (earlier) { p = earlier.id; guessed.add(m.id); }
      }
      // Подделанные или испорченные ссылки не должны замыкать кольцо.
      for (let x: string | undefined = p, n = 0; x && n <= g.length; x = parent.get(x), n++) if (x === m.id) { p = undefined; guessed.delete(m.id); break; }
      if (p) parent.set(m.id, p);
    }
    const people = new Map<string, Address>();
    for (const m of g) for (const a of [m.from, ...m.to]) if (!people.has(a.addr.toLowerCase())) people.set(a.addr.toLowerCase(), a);
    return {
      id: g[0].id,
      subject: g[0].subject.replace(RE_PREFIX, '').trim() || g[0].subject,
      mails: g, parent, guessed,
      bySubject: bySubject.has(find(g[0].id)),
      last: g[g.length - 1].date,
      unread: g.filter((m) => m.unread).length,
      participants: [...people.values()],
    } satisfies Conversation;
  }).sort((a, b) => b.last - a.last);
}
