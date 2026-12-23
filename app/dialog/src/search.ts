// SPDX-License-Identifier: AGPL-3.0-or-later
// Поиск по загруженным беседам: тема, участники, тексты писем, имена вложений. Нужны все слова запроса, регистр и «ё» не важны.
import type { Conversation } from './mail';

const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е');

export function matches(c: Conversation, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const all = norm([
    c.subject,
    ...c.participants.flatMap((p) => [p.name, p.addr]),
    ...c.mails.flatMap((m) => [m.subject, m.text, ...(m.attachments ?? []).map((a) => a.name)]),
  ].join('\n'));
  return words.every((w) => all.includes(w));
}
