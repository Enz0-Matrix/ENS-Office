// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, документы из макроса: правка абзацев `word/document.xml` на месте. Всё, кроме изменяемых
// абзацев, остаётся в файле как было (стили, колонтитулы, картинки, таблицы).

export interface Span { start: number; end: number }

/** Абзацы `<w:p>` по порядку, в том числе в таблицах. Вложенные (в надписях) входят во внешний. */
export function paragraphs(xml: string): Span[] {
  const out: Span[] = [];
  const tag = /<w:p(?=[\s/>])[^>]*?(\/?)>|<\/w:p>/g;
  let depth = 0;
  let start = 0;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    if (m[0] === '</w:p>') {
      if (depth && !--depth) out.push({ start, end: tag.lastIndex });
    } else if (m[1]) {
      if (!depth) out.push({ start: m.index, end: tag.lastIndex });
    } else if (!depth++) start = m.index;
  }
  return out;
}

const decode = (s: string): string => s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (_m, e: string) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  : ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[e.toLowerCase()]));
// Управляющие знаки в XML недопустимы.
const encode = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

/** Видимый текст абзаца: табуляция `\t`, разрыв строки `\u000b`, как в Word. */
export function textOf(paragraph: string): string {
  let out = '';
  for (const m of paragraph.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)) out += m[1] !== undefined ? decode(m[1]) : m[0] === '<w:tab/>' ? '\t' : '\u000b';
  return out;
}

const run = (text: string, rPr: string): string => {
  if (!text) return '';
  const body = text.split(/(\t|\u000b)/).map((part) => (part === '\t' ? '<w:tab/>' : part === '\u000b' ? '<w:br/>' : part ? `<w:t xml:space="preserve">${encode(part)}</w:t>` : '')).join('');
  return `<w:r>${rPr}${body}</w:r>`;
};

/** Свойства абзаца и первого его фрагмента: новый текст оформляется так же. */
function shape(paragraph: string): { open: string; pPr: string; rPr: string } {
  const open = /^<w:p(?=[\s/>])[^>]*?\/?>/.exec(paragraph)![0].replace(/\/>$/, '>').replace(/\s(w14:paraId|w14:textId)="[^"]*"/g, '');
  const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>|<w:pPr\/>/.exec(paragraph)?.[0] ?? '';
  const after = paragraph.slice(paragraph.indexOf(pPr) + pPr.length);
  const rPr = /<w:r(?=[\s>])[^>]*>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)/.exec(after)?.[1] ?? /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(pPr)?.[0] ?? '';
  return { open, pPr, rPr };
}

const lines = (text: string): string[] => text.split(/\r\n|\r|\n/);

/** Заменить текст абзаца `n` (с нуля); перевод строки делит его на несколько одинаково оформленных. */
export function setParagraph(xml: string, n: number, text: string): string {
  const at = paragraphs(xml)[n];
  const source = xml.slice(at.start, at.end);
  const { open, pPr, rPr } = shape(source);
  const parts = lines(text);
  // Завершающий перевод строки в Word это конец того же абзаца.
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  // Разрыв раздела хранится в абзаце: он должен остаться у последнего.
  const section = /<w:sectPr[\s\S]*?<\/w:sectPr>|<w:sectPr[^>]*\/>/.exec(pPr)?.[0] ?? '';
  const plain = section ? pPr.replace(section, '') : pPr;
  const built = parts.map((line, i) => `${open}${i === parts.length - 1 ? pPr : plain}${run(line, rPr)}</w:p>`).join('');
  return xml.slice(0, at.start) + built + xml.slice(at.end);
}

/** `InsertAfter` абзаца: вставка новых абзацев следом, оформленных как этот. */
export function insertAfter(xml: string, n: number, text: string): string {
  const at = paragraphs(xml)[n];
  const { open, pPr, rPr } = shape(xml.slice(at.start, at.end));
  const parts = lines(text);
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  const plain = pPr.replace(/<w:sectPr[\s\S]*?<\/w:sectPr>|<w:sectPr[^>]*\/>/, '');
  const built = parts.map((line) => `${open}${plain}${run(line, rPr)}</w:p>`).join('');
  return xml.slice(0, at.end) + built + xml.slice(at.end);
}
