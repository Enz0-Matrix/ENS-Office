// SPDX-License-Identifier: AGPL-3.0-or-later
// Служебные строки `Attribute` модуля VBA: редактор их не показывает (как Excel), но при сохранении они
// возвращаются на место: заголовок модуля, сочетания клавиш и описания процедур.

const ATTRIBUTE = /^[ \t]*Attribute[ \t]+([^ \t=.]+)/;
const PROC = /^[ \t]*(?:(?:Public|Private|Friend|Static)[ \t]+)*(?:Sub|Function|Property[ \t]+(?:Get|Let|Set))[ \t]+([^\s(]+)/i;

/** Текст модуля без служебных строк. */
export const visibleSource = (source: string): string => source.replace(/^[ \t]*Attribute [^\n]*(\n|$)/gm, '');

/** Вернуть служебные строки из `original` в отредактированный текст. */
export function mergeAttributes(original: string, edited: string): string {
  const lines = original.split('\n');
  const header: string[] = [];
  let i = 0;
  while (i < lines.length && ATTRIBUTE.test(lines[i])) header.push(lines[i++]);
  // Остальные строки привязаны к имени процедуры или переменной.
  const named = new Map<string, string[]>();
  for (; i < lines.length; i++) {
    const m = ATTRIBUTE.exec(lines[i]);
    if (m) named.set(m[1].toLowerCase(), [...(named.get(m[1].toLowerCase()) ?? []), lines[i]]);
  }
  const out: string[] = [];
  const body = visibleSource(edited).split('\n');
  for (let k = 0; k < body.length; k++) {
    out.push(body[k]);
    const name = PROC.exec(body[k])?.[1] ?? /^[ \t]*(?:Public|Private|Dim)[ \t]+(?:WithEvents[ \t]+)?([^\s(,]+)/i.exec(body[k])?.[1];
    const found = name ? named.get(name.replace(/[$%&!#@]$/, '').toLowerCase()) : undefined;
    if (!found) continue;
    // Объявление процедуры может продолжаться на следующих строках через « _».
    while (/[ \t]_[ \t]*$/.test(body[k]) && k + 1 < body.length) out.push(body[++k]);
    out.push(...found);
    named.delete(name!.replace(/[$%&!#@]$/, '').toLowerCase());
  }
  return [...header, ...out].join('\n');
}
