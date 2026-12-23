// SPDX-License-Identifier: AGPL-3.0-or-later
// «Связи»: дерево писем беседы, кто кому отвечал.
import type { Conversation, Mail } from './mail';

const DEPTH = 6;

export function renderTree(c: Conversation, time: (ms: number) => string, pick: (id: string) => void): HTMLElement {
  const kids = new Map<string, Mail[]>();
  const roots: Mail[] = [];
  const byId = new Map(c.mails.map((m) => [m.id, m]));
  for (const m of c.mails) {
    const p = c.parent.get(m.id);
    if (p && byId.has(p)) (kids.get(p) ?? kids.set(p, []).get(p)!).push(m);
    else roots.push(m);
  }
  const who = (m: Mail) => (m.mine ? 'Вы' : m.from.name || m.from.addr);
  const node = (m: Mail): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dlg-node${c.guessed.has(m.id) ? ' guess' : ''}`;
    b.dataset.id = m.id;
    const title = document.createElement('b');
    const to = m.to.map((a) => a.name || a.addr).join(', ');
    title.textContent = `${who(m)} → ${to || 'без адресата'} · ${time(m.date)}`;
    const par = byId.get(c.parent.get(m.id) ?? '');
    const link = document.createElement('span');
    link.textContent = par ? `${c.guessed.has(m.id) ? 'вероятно, ' : ''}ответ на письмо: ${who(par)}, ${time(par.date)}` : m === c.mails[0] ? 'начало беседы' : 'отдельное письмо: на что отвечает, неизвестно';
    const snip = document.createElement('span');
    snip.textContent = m.text.split('\n').find((l) => l.trim() && !l.startsWith('>'))?.slice(0, 100) ?? '';
    b.append(title, link, snip);
    b.onclick = () => pick(m.id);
    return b;
  };
  // Каждый ответ сдвигается под своё письмо; глубже DEPTH отступ не растёт, порядок сохраняется.
  const add = (ul: HTMLUListElement, m: Mail, depth: number): void => {
    const li = document.createElement('li');
    li.append(node(m));
    ul.append(li);
    const next = kids.get(m.id);
    if (!next) return;
    let to = ul;
    if (depth < DEPTH) { to = document.createElement('ul'); li.append(to); }
    for (const k of next) add(to, k, depth + 1);
  };
  const top = document.createElement('ul');
  for (const m of roots) add(top, m, 0);
  const box = document.createElement('div');
  box.className = 'dlg-tree';
  box.append(top);
  return box;
}
