// SPDX-License-Identifier: AGPL-3.0-or-later
// Поиск по загруженным беседам: тема, участники, тексты писем, имена вложений. Нужны все слова запроса, регистр и «ё» не важны.
import type { Conversation, Mail } from './mail';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

// Приведённый текст письма считается один раз: на тысячах писем переводить всё заново на каждую букву слишком долго.
const cache = new WeakMap<Mail, string>();
function textOf(m: Mail): string {
  let t = cache.get(m);
  if (t === undefined) cache.set(m, (t = norm([m.subject, m.text, ...(m.attachments ?? []).map((a) => a.name)].join('\n'))));
  return t;
}

export function matches(c: Conversation, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const head = norm([c.subject, ...c.participants.flatMap((p) => [p.name, p.addr])].join('\n'));
  return words.every((w) => head.includes(w) || c.mails.some((m) => textOf(m).includes(w)));
}
