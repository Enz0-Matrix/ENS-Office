// SPDX-License-Identifier: AGPL-3.0-or-later
// Какие куски текста проверять как слова. Без DOM и словарей: чистая разбивка.

export interface Word {
  /** Слово так, как его проверяет словарь (без мягких переносов, апостроф прямой). */
  text: string;
  /** Позиции в исходной строке. */
  from: number;
  to: number;
  lang: 'ru' | 'en';
}

// Кусок без пробелов, в котором слова не проверяются: адреса сайтов и почты, пути, имена файлов.
const SKIP_CHUNK = /@|:\/\/|^www\.|\\|\/[^/]*\/|\p{L}\.(?:ru|рф|com|org|net|su|docx?|xlsx?|pptx?|pdf|txt|jpe?g|png|zip|exe)(?![\p{L}])/iu;
const WORD = /[\p{L}\p{M}\p{N}_\u00AD\u200B]+(?:[-'’‑][\p{L}\p{M}\p{N}_\u00AD\u200B]+)*/gu;

export function words(line: string): Word[] {
  const out: Word[] = [];
  for (const chunk of line.matchAll(/\S+/g)) {
    if (SKIP_CHUNK.test(chunk[0])) continue;
    for (const m of chunk[0].matchAll(WORD)) {
      const text = m[0].replace(/[\u00AD\u200B]/g, '').replace(/’/g, "'").replace(/‑/g, '-');
      // Номера, обозначения («РСУ-3», «1С»), одиночные буквы и сокращения ЗАГЛАВНЫМИ не проверяем (как в Word).
      if (text.length < 2 || /[\p{N}_]/u.test(text) || text === text.toUpperCase()) continue;
      const from = chunk.index + m.index;
      out.push({ text, from, to: from + m[0].length, lang: /[а-яё]/i.test(text) ? 'ru' : 'en' });
    }
  }
  return out;
}
