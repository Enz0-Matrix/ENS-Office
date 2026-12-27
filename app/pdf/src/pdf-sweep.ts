// SPDX-License-Identifier: AGPL-3.0-or-later
// Уборка после вымарывания. Записывая файл, PDFium сохраняет и объекты, на которые больше никто не ссылается:
// внешний вид удалённой пометки, старое содержимое — вместе с тем, что вымарывали. Здесь из записанного файла
// выбрасывается всё, до чего нельзя добраться от корня документа. Номера объектов не меняются, поэтому
// защищённый паролем файл остаётся читаемым. Рассчитано только на то, как пишет PDFium: таблица xref, без
// потоков объектов. Встретили другое — ошибка, и файл не отдаётся.

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

interface Found { nums: number[]; end: number }

/**
 * Ссылки «N G R» в словаре объекта, начиная с `from` и до конца объекта или начала потока. Строки и комментарии
 * пропускаются. Ключи из `drop` вместе со ссылкой за ними затираются пробелами прямо в `bytes`.
 */
function refs(bytes: Uint8Array, from: number, to: number, drop: string[]): Found {
  const nums: number[] = [];
  const tokens: { text: string; at: number }[] = [];
  let i = from;
  while (i < to) {
    const c = bytes[i];
    if (SPACE.has(c)) { i++; continue; }
    if (c === 37) { while (i < to && bytes[i] !== 10 && bytes[i] !== 13) i++; continue; }
    if (c === 40) {
      for (let depth = 0; i < to; i++) {
        if (bytes[i] === 92) i++;
        else if (bytes[i] === 40) depth++;
        else if (bytes[i] === 41 && !--depth) { i++; break; }
      }
      tokens.push({ text: '()', at: i });
      continue;
    }
    if (c === 60 && bytes[i + 1] === 60) { tokens.push({ text: '<<', at: i }); i += 2; continue; }
    if (c === 60) { while (i < to && bytes[i] !== 62) i++; i++; tokens.push({ text: '<>', at: i }); continue; }
    if (DELIM.has(c) && c !== 47) { i++; tokens.push({ text: String.fromCharCode(c), at: i - 1 }); continue; }
    const at = i++;
    while (i < to && !SPACE.has(bytes[i]) && !DELIM.has(bytes[i])) i++;
    const text = String.fromCharCode(...bytes.subarray(at, Math.min(i, at + 40)));
    if (text === 'stream' || text === 'endobj' || text === 'startxref') break;
    tokens.push({ text, at });
    const n = tokens.length;
    if (text === 'R' && n >= 3) {
      const key = tokens[n - 4];
      if (key && drop.includes(key.text)) bytes.fill(32, key.at, i);
      else nums.push(Number(tokens[n - 3].text));
    }
  }
  return { nums, end: i };
}

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

function lastIndex(bytes: Uint8Array, word: string): number {
  const w = ascii(word);
  for (let i = bytes.length - w.length; i >= 0; i--) if (w.every((c, k) => bytes[i + k] === c)) return i;
  return -1;
}

/** Файл без недостижимых объектов; `drop` — ключи словарей (с «/»), чьё содержимое тоже выбросить. */
export function sweep(source: Uint8Array, drop: string[]): Uint8Array {
  const bytes = source.slice();
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  const bad = (): never => { throw new Error('не удалось очистить файл от вымаранного, копия не создана'); };
  const startxref = lastIndex(bytes, 'startxref');
  const xref = Number(/startxref\s+(\d+)/.exec(text(startxref, bytes.length))?.[1] ?? bad());
  if (text(xref, xref + 4) !== 'xref') bad();
  const trailer = lastIndex(bytes, 'trailer');
  if (trailer < xref) bad();
  const offsets = new Map<number, number>();
  let next = 0;
  for (const row of text(xref + 4, trailer).split(/[\r\n]+/)) {
    const head = /^(\d+) (\d+)\s*$/.exec(row);
    if (head) { next = Number(head[1]); continue; }
    const entry = /^(\d{10}) (\d{5}) ([nf])/.exec(row);
    if (!entry) continue;
    if (entry[3] === 'n') offsets.set(next, Number(entry[1]));
    next++;
  }
  // Объект занимает место до следующего по порядку в файле.
  const order = [...offsets.values()].sort((a, b) => a - b);
  const ends = new Map(order.map((at, i) => [at, order[i + 1] ?? xref]));
  const root = refs(bytes, trailer + 7, startxref, []).nums;
  const live = new Set<number>();
  const queue = [...root];
  while (queue.length) {
    const n = queue.pop()!;
    const at = offsets.get(n);
    if (at === undefined || live.has(n)) continue;
    if (!new RegExp(`^${n} \\d+ obj`).test(text(at, at + 24))) bad();
    live.add(n);
    for (const m of refs(bytes, at, ends.get(at)!, drop).nums) queue.push(m);
  }
  const parts: Uint8Array[] = [bytes.subarray(0, order[0] ?? xref)];
  let size = parts[0].length;
  const top = Math.max(0, ...live) + 1;
  const rows = Array.from({ length: top }, () => '0000000000 65535 f\r\n');
  for (const n of [...live].sort((a, b) => a - b)) {
    const at = offsets.get(n)!;
    const part = bytes.subarray(at, ends.get(at)!);
    rows[n] = `${String(size).padStart(10, '0')} 00000 n\r\n`;
    parts.push(part);
    size += part.length;
  }
  const dict = text(trailer, startxref).replace(/\/Size\s+\d+/, `/Size ${top}`);
  parts.push(ascii(`xref\r\n0 ${top}\r\n${rows.join('')}`), Uint8Array.from(dict, (c) => c.charCodeAt(0)), ascii(`startxref\r\n${size}\r\n%%EOF\r\n`));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
