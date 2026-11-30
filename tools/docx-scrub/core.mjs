// SPDX-License-Identifier: AGPL-3.0-or-later
// docx-scrub: ядро. Обезличивает .docx для публичных образцов вёрстки (например, из Р7-Офис), не меняя разметку.
//
// Что делает: буквы текста → «х» (заглавные «Х»), цифры → «0»; имена авторов правок и примечаний → «Автор»;
// docProps/core.xml и custom.xml стираются; в app.xml остаются Application, AppVersion и т. п., а Company, Manager,
// HyperlinkBase и списки заголовков очищаются; settings.xml и styles.xml не трогаются; внешние ссылки в .rels заменяются
// заглушкой; рисунки, миниатюра, встроенные файлы и настройки принтера заменяются заглушками.
// Работает и в Node 22 (CLI, тесты), и в браузере (страница tools/docx-scrub.html): только DecompressionStream и Blob.
// Не гарантирует полного обезличивания: результат надо просмотреть глазами (см. report.warnings).

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- сжатие ----------
async function pipe(data, stream) {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
}
const inflateRaw = (d) => pipe(d, new DecompressionStream('deflate-raw'));
const deflateRaw = (d) => pipe(d, new CompressionStream('deflate-raw'));

// ---------- zip: чтение и запись ----------
/** Читает zip: [{ name, data }] с распакованными данными. ZIP64 и шифрование не поддерживаются. */
export async function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && dv.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Это не zip-файл (не найден конец архива). Нужен .docx.');
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Повреждён каталог архива.');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const el = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl));
    if (flags & 1) throw new Error('Файл зашифрован паролем: сначала снимите пароль.');
    if (dv.getUint32(off, true) !== 0x04034b50) throw new Error('Повреждён заголовок записи в архиве.');
    const ds = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = bytes.subarray(ds, ds + csize);
    if (name.endsWith('/')) { p += 46 + nl + el + cl; continue; }
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`Способ сжатия ${method} в «${name}» не поддерживается.`);
    out.push({ name, data });
    p += 46 + nl + el + cl;
  }
  return out;
}

/** Пишет zip (deflate, имена в UTF-8). */
export async function writeZip(files, date = new Date()) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const packed = f.data.length > 64 ? await deflateRaw(f.data) : null;
    const useDeflate = packed && packed.length < f.data.length;
    const body = useDeflate ? packed : f.data;
    const method = useDeflate ? 8 : 0;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, method, true);
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, body.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, method, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, body.length, true);
    ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((n, x) => n + x.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true);
  eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(eocd.buffer)];
  const res = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of all) { res.set(x, o); o += x.length; }
  return res;
}

// ---------- заглушки ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** Серый квадрат 1×1 (проверено Pillow). Размер на странице задаёт разметка документа, не сама картинка. */
const PNG_1X1 = b64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGM4AQAAygDJmcpdfgAAAABJRU5ErkJggg==');
const JPG_1X1 = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APSK/9k=');
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---------- замена текста ----------
/** Буквы → «х»/«Х», цифры → «0»; XML-сущности (&amp; &#1234;) не трогаем. */
export function maskText(s) {
  return s.replace(/&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);|(\p{Lu})|(\p{L})|(\p{Nd})/gu, (m, u, l, d) => (u ? 'Х' : l ? 'х' : d ? '0' : m));
}

/** Теги, содержимое которых — текст документа. */
const TEXT_TAGS = ['w:t', 'w:delText', 'a:t', 'm:t', 'c:v', 'dgm:t'];
const TEXT_RE = new RegExp(`(<(${TEXT_TAGS.join('|')})(?:\\s[^>]*)?>)([^<]*)(</\\2>)`, 'g');
/** Атрибуты, значение которых — имя человека. */
const NAME_ATTR_RE = /(\s(?:w:author|w15:author|w:initials|w16:author)=)(["'])(.*?)\2/g;
/** Идентификаторы пользователей. */
const ID_ATTR_RE = /(\s(?:w15:userId|w15:providerId|w16cid:userId)=)(["'])(.*?)\2/g;
/** Атрибуты с произвольным текстом (альтернативный текст рисунков, подсказки, надпись WordArt). */
const FREE_ATTR_RE = /(\s(?:descr|title|w:tooltip|string)=)(["'])(.*?)\2/g;

function scrubXmlText(xml, stat) {
  let out = xml.replace(TEXT_RE, (m, open, tag, text, close) => {
    const masked = maskText(text);
    if (masked !== text) stat.textRuns++;
    return open + masked + close;
  });
  out = out.replace(NAME_ATTR_RE, (m, a, q, v) => { stat.attrs++; return `${a}${q}${/initials/.test(a) ? 'А' : 'Автор'}${q}`; });
  out = out.replace(ID_ATTR_RE, (m, a, q) => { stat.attrs++; return `${a}${q}x${q}`; });
  out = out.replace(FREE_ATTR_RE, (m, a, q, v) => { const mv = maskText(v); if (mv !== v) stat.attrs++; return `${a}${q}${mv}${q}`; });
  return out;
}

function scrubRels(xml, stat) {
  return xml.replace(/<Relationship\b[^>]*?TargetMode="External"[^>]*?\/?>/g, (tag) => {
    stat.rels++;
    return tag.replace(/(\sTarget=)(["'])(.*?)\2/, '$1$2https://example.invalid/$2');
  });
}

const CORE_EMPTY = `${XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>`;
const CUSTOM_EMPTY = `${XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>`;

function scrubApp(xml) {
  return xml
    .replace(/<(Company|Manager|HyperlinkBase)>[^<]*<\/\1>/g, '<$1></$1>')
    .replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/g, '')
    .replace(/<HeadingPairs>[\s\S]*?<\/HeadingPairs>/g, '');
}

const isXml = (n) => /\.xml$/i.test(n);
/** Части с текстом документа (не стили, настройки, шрифты, нумерацию и тему). */
function isTextPart(n) {
  if (!/^word\/.*\.xml$/i.test(n)) return false;
  return !/^word\/(styles|stylesWithEffects|settings|webSettings|fontTable|numbering|theme\/[^/]+|_rels\/.*|customXml\/.*)\.xml$/i.test(n) && !/\.rels$/i.test(n);
}

/**
 * Обезличивает .docx. Возвращает { bytes, report }.
 * report: { textRuns, attrs, rels, images, removed[], warnings[], parts }.
 */
export async function scrubDocx(input) {
  const files = await readZip(input);
  if (!files.some((f) => f.name === 'word/document.xml')) throw new Error('В архиве нет word/document.xml: это не документ Word (.docx).');
  const stat = { textRuns: 0, attrs: 0, rels: 0, images: 0, parts: files.length, removed: [], warnings: [] };
  const out = [];
  const warn = (s) => stat.warnings.push(s);
  for (const f of files) {
    const n = f.name;
    let data = f.data;
    if (n === 'docProps/core.xml') { data = enc.encode(CORE_EMPTY); stat.removed.push('docProps/core.xml (автор, даты, название)'); }
    else if (n === 'docProps/custom.xml') { data = enc.encode(CUSTOM_EMPTY); stat.removed.push('docProps/custom.xml (свои свойства)'); }
    else if (n === 'docProps/app.xml') data = enc.encode(scrubApp(dec.decode(data)));
    else if (/^docProps\/thumbnail\.(jpe?g|png)$/i.test(n)) { data = /png$/i.test(n) ? PNG_1X1 : JPG_1X1; stat.removed.push(`${n} (миниатюра)`); }
    else if (/^word\/media\//i.test(n)) {
      const ext = (n.split('.').pop() || '').toLowerCase();
      if (ext === 'png') data = PNG_1X1;
      else if (ext === 'jpg' || ext === 'jpeg') data = JPG_1X1;
      else { data = PNG_1X1; warn(`Рисунок «${n}» формата .${ext} заменён заглушкой PNG под прежним именем: проверьте, что документ открывается.`); }
      stat.images++;
    }
    else if (/^word\/(embeddings|activeX|printerSettings)\//i.test(n) || /^word\/vbaProject\.bin$/i.test(n) || /^word\/vbaData\.xml$/i.test(n)) {
      data = new Uint8Array(0);
      stat.removed.push(`${n} (встроенный файл или настройки принтера)`);
    }
    else if (/^customXml\/item\d*\.xml$/i.test(n)) { data = enc.encode(`${XML_DECL}<root/>`); stat.removed.push(`${n} (пользовательские данные)`); }
    else if (/\.rels$/i.test(n)) data = enc.encode(scrubRels(dec.decode(data), stat));
    else if (isTextPart(n)) {
      const xml = dec.decode(data);
      data = enc.encode(scrubXmlText(xml, stat));
      const fields = (xml.match(/<w:instrText\b|<w:fldSimple\b/g) || []).length;
      if (fields) warn(`«${n}»: полей (коды полей не меняются, там могут быть адреса и имена): ${fields}.`);
    }
    else if (n === 'word/settings.xml') {
      let s = dec.decode(data);
      // Переменные документа — чужие данные, на вёрстку не влияют: убираем, остальное в settings.xml не трогаем.
      if (/<w:docVars\b/.test(s)) {
        s = s.replace(/<w:docVars\b[\s\S]*?<\/w:docVars>|<w:docVars\b[^>]*\/>/g, '');
        data = enc.encode(s);
        stat.removed.push('word/settings.xml: переменные документа (w:docVars); остальное оставлено как есть');
      }
      for (const [re, what] of [[/<w:attachedTemplate\b/, 'присоединённый шаблон (ссылка заменена заглушкой в .rels)'], [/<w:dataSource\b/, 'источник данных слияния'], [/<w:documentProtection\b/, 'защита документа']]) {
        if (re.test(s)) warn(`word/settings.xml оставлен как есть, но в нём есть: ${what}. Проверьте вручную.`);
      }
    }
    out.push({ name: n, data });
  }
  if (!out.some((f) => f.name === 'docProps/core.xml')) warn('В файле не было docProps/core.xml.');
  const bytes = await writeZip(out);
  return { bytes, report: stat };
}

/** Текст документа для предпросмотра результата (первые n знаков). */
export async function previewText(bytes, n = 400) {
  const files = await readZip(bytes);
  const doc = files.find((f) => f.name === 'word/document.xml');
  if (!doc) return '';
  const xml = dec.decode(doc.data);
  const text = (xml.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) || []).map((x) => x.replace(/<[^>]+>/g, '')).join(' ');
  return text.slice(0, n);
}
