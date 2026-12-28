// SPDX-License-Identifier: AGPL-3.0-or-later
// Движок ENS-PDF: PDFium (WASM) в отдельном потоке, чтобы большие файлы не подвешивали окно (ADR-042).
// Все обращения к памяти WASM — только здесь; наружу уходят обычные объекты.

import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { FONT_FILES, substitute } from './fonts-subst';
import { fieldText, line, needsOwnLook, type Glyphs } from './form-look';
import { changes } from './linediff';
import { sweep } from './pdf-sweep';
import { joinLines, restyleEdit, words, wrap, type Styled } from './reflow';
import { isLine, vertices } from './shape-geom';
import { outline, widthAt } from './stroke';
import type { Api, DocInfo, FormField, InkStroke, ObjectOp, OcrWord, Op, PageObject, PageShape, Rect, Request, Shape } from './engine-types';

let P: WrappedPdfiumModule;
const ready = (async () => {
  P = await init({ wasmBinary: await (await fetch(wasmUrl)).arrayBuffer() });
  P.PDFiumExt_Init();
})();

// Массивы памяти есть у модуля Emscripten, но не описаны в типах пакета.
const M = () => P.pdfium as WrappedPdfiumModule['pdfium'] & { HEAPU8: Uint8Array; HEAP32: Int32Array; HEAPF32: Float32Array; HEAPF64: Float64Array };
const malloc = (n: number): number => {
  const p = M().wasmExports.malloc(n) as number;
  if (!p) throw new Error('не хватает памяти для этого файла');
  return p;
};
const free = (p: number): void => { M().wasmExports.free(p); };

/** `redacted` — в документе вымарывали: при записи выбрасываются объекты, на которые никто не ссылается. */
interface Doc { handle: number; data: number; formInfo: number; form: number; pages: Map<number, number>; fonts: Map<string, number>; redacted?: boolean }
let doc: Doc | null = null;

/** Исходный файл и файлы для вставки: по ним повторяется журнал. */
let source: { bytes: Uint8Array; password: string } | null = null;
const attached = new Map<number, { bytes: Uint8Array; password: string }>();

function closePages(): void {
  if (!doc) return;
  for (const page of doc.pages.values()) { P.FORM_OnBeforeClosePage(page, doc.form); P.FPDF_ClosePage(page); }
  doc.pages.clear();
}

function close(): void {
  if (!doc) return;
  closePages();
  P.PDFiumExt_ExitFormFillEnvironment(doc.form);
  P.PDFiumExt_CloseFormFillInfo(doc.formInfo);
  for (const f of doc.fonts.values()) P.FPDFFont_Close(f);
  P.FPDF_CloseDocument(doc.handle);
  free(doc.data);
  doc = null;
}

/** Открытые страницы держим, но не все: у большого документа память кончится. */
function page(i: number): number {
  const d = doc!;
  let p = d.pages.get(i);
  if (p) { d.pages.delete(i); d.pages.set(i, p); return p; }
  p = P.FPDF_LoadPage(d.handle, i);
  if (!p) throw new Error(`страница ${i + 1} не читается`);
  P.FORM_OnAfterLoadPage(p, d.form);
  d.pages.set(i, p);
  if (d.pages.size > 12) {
    const [k, old] = d.pages.entries().next().value!;
    P.FORM_OnBeforeClosePage(old, d.form);
    P.FPDF_ClosePage(old);
    d.pages.delete(k);
  }
  return p;
}

/** Открыть байты в памяти движка; null — нужен пароль. */
function load(bytes: Uint8Array, password: string): { handle: number; data: number } | null {
  const data = malloc(bytes.length);
  M().HEAPU8.set(bytes, data);
  const handle = P.FPDF_LoadMemDocument(data, bytes.length, password);
  if (handle) return { handle, data };
  const code = P.FPDF_GetLastError();
  free(data);
  if (code === 4) return null;
  throw new Error(code === 3 ? 'это не PDF или файл повреждён' : code === 5 ? 'защита файла не поддерживается' : `файл не открылся (код ${code})`);
}
const unload = (d: { handle: number; data: number }): void => { P.FPDF_CloseDocument(d.handle); free(d.data); };

function sizes(handle: number): DocInfo['sizes'] {
  const out: DocInfo['sizes'] = [];
  const size = malloc(8);
  for (let i = 0, n = P.FPDF_GetPageCount(handle); i < n; i++) {
    const ok = P.FPDF_GetPageSizeByIndexF(handle, i, size);
    out.push(ok ? { w: M().HEAPF32[size >> 2], h: M().HEAPF32[(size >> 2) + 1] } : { w: 595, h: 842 });
  }
  free(size);
  return out;
}

/** Замечания о выполненных действиях; забираются вместе с ответом. */
const notes = new Set<string>();
const info = (): DocInfo => {
  const note = [...notes].join(' ');
  notes.clear();
  return { sizes: sizes(doc!.handle), signatures: Math.max(0, P.FPDF_GetSignatureCount(doc!.handle)), xfa: P.FPDF_GetFormType(doc!.handle) >= 2, ...(note ? { note } : {}) };
};

/** Заменить открытый документ. */
function show(next: { handle: number; data: number }): void {
  close();
  const formInfo = P.PDFiumExt_OpenFormFillInfo();
  doc = { ...next, formInfo, form: P.PDFiumExt_InitFormFillEnvironment(next.handle, formInfo), pages: new Map(), fonts: new Map() };
}

/** Имена полей форм на странице и сами пометки-поля (подтип 20). */
function widgets(i: number, each: (annot: number, name: string) => void): void {
  const p = page(i);
  for (let k = 0, n = P.FPDFPage_GetAnnotCount(p); k < n; k++) {
    const a = P.FPDFPage_GetAnnot(p, k);
    if (P.FPDFAnnot_GetSubtype(a) === 20) {
      const len = P.FPDFAnnot_GetFormFieldName(doc!.form, a, 0, 0);
      const buf = malloc(len + 2);
      P.FPDFAnnot_GetFormFieldName(doc!.form, a, buf, len);
      each(a, M().UTF16ToString(buf));
      free(buf);
    }
    P.FPDFPage_CloseAnnot(a);
  }
}

/**
 * Значение поля формы живёт не только на листе, и после удаления листа осталось бы в файле. Поэтому перед удалением
 * поля удаляемых листов очищаются; поле, которое есть и на остающемся листе, не трогаем.
 */
function wipeFields(pages: Set<number>): void {
  const doomed: number[] = [];
  for (const i of pages) widgets(i, () => { if (!doomed.includes(i)) doomed.push(i); });
  if (!doomed.length) return;
  const kept = new Set<string>();
  for (let i = 0, n = P.FPDF_GetPageCount(doc!.handle); i < n; i++) if (!pages.has(i)) widgets(i, (_, name) => kept.add(name));
  const empty = malloc(2);
  M().HEAPU8.fill(0, empty, empty + 2);
  for (const i of doomed) {
    widgets(i, (a, name) => {
      if (kept.has(name)) return;
      P.FPDFAnnot_SetStringValue(a, 'V', empty);
      P.FPDFAnnot_SetStringValue(a, 'DV', empty);
      P.FPDFAnnot_SetAP(a, 0, 0);
    });
  }
  free(empty);
}

const ints = (list: number[]): number => {
  const p = malloc(list.length * 4);
  M().HEAP32.set(list, p >> 2);
  return p;
};

/** Метка ошибки: правка исказила бы страницу; окно спрашивает пользователя. */
const DISTORT = 'DISTORT';
const SIDE = 100000;

/** Точка страницы PDF → доли страницы на экране (поворот листа учтён самим PDFium). */
function toScreen(p: number, x: number, y: number): [number, number] {
  const pt = malloc(8);
  P.FPDF_PageToDevice(p, 0, 0, SIDE, SIDE, 0, x, y, pt, pt + 4);
  const out: [number, number] = [M().HEAP32[pt >> 2] / SIDE, M().HEAP32[(pt >> 2) + 1] / SIDE];
  free(pt);
  return out;
}

/** Сдвиг в долях экрана → сдвиг в координатах страницы. */
function toPage(p: number, dx: number, dy: number): [number, number] {
  const pt = malloc(32);
  P.FPDF_DeviceToPage(p, 0, 0, SIDE, SIDE, 0, 0, 0, pt, pt + 8);
  P.FPDF_DeviceToPage(p, 0, 0, SIDE, SIDE, 0, Math.round(dx * SIDE), Math.round(dy * SIDE), pt + 16, pt + 24);
  const d = M().HEAPF64;
  const k = pt >> 3;
  const out: [number, number] = [d[k + 2] - d[k], d[k + 3] - d[k + 1]];
  free(pt);
  return out;
}

/** Картинка страницы для сверки «до и после». */
function snapshot(p: number): Uint8Array {
  const w = 800;
  const h = Math.max(1, Math.min(2400, Math.round((w * P.FPDF_GetPageHeightF(p)) / P.FPDF_GetPageWidthF(p))));
  const bitmap = P.FPDFBitmap_Create(w, h, 1);
  P.FPDFBitmap_FillRect(bitmap, 0, 0, w, h, 0xffffffff);
  P.FPDF_RenderPageBitmap(bitmap, p, 0, 0, w, h, 0, 0x10);
  const at = P.FPDFBitmap_GetBuffer(bitmap);
  const out = M().HEAPU8.slice(at, at + w * h * 4);
  P.FPDFBitmap_Destroy(bitmap);
  return out;
}

const differs = (a: Uint8Array, b: Uint8Array): boolean => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48 && ++n > 20) return true;
  return false;
};

// ---------- текст ----------

/** Свободные шрифты для замены; читаются перед первой правкой текста. */
const fontFiles = new Map<string, Uint8Array>();
async function loadFontFiles(): Promise<void> {
  await Promise.all(FONT_FILES.filter((f) => !fontFiles.has(f)).map(async (f) => {
    const r = await fetch(new URL(`/fonts/${f}.ttf`, self.location.origin));
    if (!r.ok) throw new Error(`не найден шрифт ${f}`);
    fontFiles.set(f, new Uint8Array(await r.arrayBuffer()));
  }));
}

/** Строка из памяти PDFium: `read(буфер, размер)` отдаёт нужный размер в байтах. */
function readString(read: (buf: number, len: number) => number, utf16 = true): string {
  const len = read(0, 0);
  const buf = malloc(len + 2);
  M().HEAPU8.fill(0, buf, buf + len + 2);
  read(buf, len);
  const out = utf16 ? M().UTF16ToString(buf) : M().UTF8ToString(buf);
  free(buf);
  return out;
}

const textOf = (o: number, textPage: number): string => readString((b, n) => P.FPDFTextObj_GetText(o, textPage, b, n));
const fontName = (font: number): string => readString((b, n) => P.FPDFFont_GetBaseFontName(font, b, n), false);

/** Текст объектов страницы: textPage строится заново, чтобы видеть и только что сделанные изменения. */
function withText<T>(p: number, f: (textPage: number) => T): T {
  const textPage = P.FPDFText_LoadPage(p);
  try { return f(textPage); } finally { P.FPDFText_ClosePage(textPage); }
}

/** Четыре угла объекта (с учётом поворота) в координатах страницы. */
function quad(o: number): [number, number][] {
  const q = malloc(32);
  P.FPDFPageObj_GetRotatedBounds(o, q);
  const out = [0, 1, 2, 3].map((k): [number, number] => [M().HEAPF32[(q >> 2) + k * 2], M().HEAPF32[(q >> 2) + k * 2 + 1]]);
  free(q);
  return out;
}

function matrix(o: number): number[] {
  const m = malloc(24);
  P.FPDFPageObj_GetMatrix(o, m);
  const out = [...M().HEAPF32.subarray(m >> 2, (m >> 2) + 6)];
  free(m);
  return out;
}

interface Piece { i: number; o: number; text: string; from: number; to: number; size: number }

/** Куски строки по порядку вдоль строки; `from`, `to` — их начало и конец на этой оси. */
function pieces(p: number, objs: number[]): { list: Piece[]; u: [number, number]; text: string; spans: { start: number; end: number }[] } {
  return withText(p, (textPage) => {
    const first = P.FPDFPage_GetObject(p, objs[0]);
    const [a, b] = matrix(first);
    const n = Math.hypot(a, b) || 1;
    const u: [number, number] = [a / n, b / n];
    const list = objs.map((i): Piece => {
      const o = P.FPDFPage_GetObject(p, i);
      if (!o || P.FPDFPageObj_GetType(o) !== 1) throw new Error('это не строка текста');
      const along = quad(o).map(([x, y]) => x * u[0] + y * u[1]);
      const s = malloc(4);
      P.FPDFTextObj_GetFontSize(o, s);
      const [, , c, d] = matrix(o);
      const size = M().HEAPF32[s >> 2] * Math.hypot(c, d);
      free(s);
      return { i, o, text: textOf(o, textPage), from: Math.min(...along), to: Math.max(...along), size };
    }).sort((x, y) => x.from - y.from);
    // PDFium дописывает к куску «подразумеваемый» пробел, даже если следующий кусок сам начинается с пробела.
    list.forEach((x, k) => { if (/^\s/.test(list[k + 1]?.text ?? '')) x.text = x.text.trimEnd(); });
    let text = '';
    const spans = list.map((x, k) => {
      const prev = list[k - 1];
      // Куски нередко идут без пробела между ними, а на странице он виден как промежуток.
      if (prev && x.from - prev.to > 0.15 * x.size && !/\s$/.test(text) && !/^\s/.test(x.text)) text += ' ';
      const start = text.length;
      text += x.text;
      return { start, end: text.length };
    });
    return { list, u, text, spans };
  });
}

/**
 * Буквы, которые точно есть в шрифте: те, что уже набраны им в документе. Во вложенном подмножестве других букв
 * нет, а PDFium всё равно отвечает «успех» и оставляет пустые знаки.
 */
function hasLetters(name: string, need: Set<string>): boolean {
  const left = new Set(need);
  left.delete(' ');
  for (let i = 0, n = Math.min(P.FPDF_GetPageCount(doc!.handle), 300); i < n && left.size; i++) {
    const p = page(i);
    withText(p, (textPage) => {
      for (let k = 0, m = P.FPDFPage_CountObjects(p); k < m && left.size; k++) {
        const o = P.FPDFPage_GetObject(p, k);
        if (P.FPDFPageObj_GetType(o) === 1 && fontName(P.FPDFTextObj_GetFont(o)) === name) for (const ch of textOf(o, textPage)) left.delete(ch);
      }
    });
  }
  return !left.size;
}

function loadedFont(file: string): number {
  let font = doc!.fonts.get(file);
  if (!font) {
    const bytes = fontFiles.get(file)!;
    const data = malloc(bytes.length);
    M().HEAPU8.set(bytes, data);
    font = P.FPDFText_LoadFont(doc!.handle, data, bytes.length, 2, true);
    free(data);
    if (!font) throw new Error(`не удалось подключить шрифт ${file}`);
    doc!.fonts.set(file, font);
  }
  return font;
}

function setString(o: number, text: string): boolean {
  const buf = malloc((text.length + 1) * 2);
  M().stringToUTF16(text, buf, (text.length + 1) * 2);
  const ok = P.FPDFText_SetText(o, buf);
  free(buf);
  return !!ok;
}

/** Новый объект текста с цветом и положением прежнего, но другим шрифтом. */
function recreate(p: number, old: number, at: number, text: string, want?: string): number {
  const oldFont = P.FPDFTextObj_GetFont(old);
  const box = malloc(24);
  const traits = {
    name: fontName(oldFont),
    flags: P.FPDFFont_GetFlags(oldFont),
    weight: P.FPDFFont_GetWeight(oldFont),
    italicAngle: P.FPDFFont_GetItalicAngle(oldFont, box) ? M().HEAP32[box >> 2] : 0,
  };
  const { file, family } = substitute(traits, want);
  const size = P.FPDFTextObj_GetFontSize(old, box) ? M().HEAPF32[box >> 2] : 12;
  const o = P.FPDFPageObj_CreateTextObj(doc!.handle, loadedFont(file), size);
  setString(o, text);
  M().HEAPF32.set(matrix(old), box >> 2);
  P.FPDFPageObj_SetMatrix(o, box);
  for (const [get, set] of [[P.FPDFPageObj_GetFillColor, P.FPDFPageObj_SetFillColor], [P.FPDFPageObj_GetStrokeColor, P.FPDFPageObj_SetStrokeColor]] as const) {
    if (get(old, box, box + 4, box + 8, box + 12)) set(o, M().HEAP32[box >> 2], M().HEAP32[(box >> 2) + 1], M().HEAP32[(box >> 2) + 2], M().HEAP32[(box >> 2) + 3]);
  }
  P.FPDFTextObj_SetTextRenderMode(o, P.FPDFTextObj_GetTextRenderMode(old));
  free(box);
  P.FPDFPage_InsertObjectAtIndex(p, o, at);
  P.FPDFPage_RemoveObject(p, old);
  P.FPDFPageObj_Destroy(old);
  if (!want) notes.add(`Шрифт «${traits.name.replace(/^[A-Z]{6}\+/, '') || 'без названия'}» не содержит нужных букв: изменённое набрано шрифтом ${family}.`);
  return o;
}

/** Сменить текст объекта, сохранив его шрифт, а если нельзя — подобрав похожий. */
function retype(p: number, o: number, at: number, text: string): number {
  const font = P.FPDFTextObj_GetFont(o);
  const reuse = P.FPDFFont_GetIsEmbedded(font) === 1
    ? hasLetters(fontName(font), new Set(text))
    : [...text].every((c) => c.charCodeAt(0) < 256);
  // Проверка чтением: шрифт мог принять строку, но записать не те знаки.
  if (reuse && setString(o, text) && withText(p, (t) => textOf(o, t)).trim() === text.trim()) return o;
  return recreate(p, o, at, text);
}

function move(o: number, x: number, y: number): void {
  P.FPDFPageObj_Transform(o, 1, 0, 0, 1, x, y);
  // Обрезка (рамка картинки, градиента) едет вместе с объектом, иначе он «уедет из окошка».
  if (P.FPDFClipPath_CountPaths(P.FPDFPageObj_GetClipPath(o)) > 0) P.FPDFPageObj_TransformClipPath(o, 1, 0, 0, 1, x, y);
}

function remove(p: number, o: number): void {
  P.FPDFPage_RemoveObject(p, o);
  P.FPDFPageObj_Destroy(o);
}

function editLine(p: number, objs: number[], text: string): void {
  const line = pieces(p, objs);
  const { list, u } = line;
  const found = changes(line.text, text, line.spans);
  /** Конец объекта и его начало вдоль строки. */
  const along = (o: number) => quad(o).map(([x, y]) => x * u[0] + y * u[1]);
  let shift = 0; // насколько уехал вправо остаток строки из-за уже сделанных замен
  for (let k = 0; k < list.length; k++) {
    const c = found.find((x) => x.a === k);
    if (shift) move(list[k].o, u[0] * shift, u[1] * shift);
    if (!c) continue;
    const touched = list.slice(c.a, c.b + 1);
    const last = touched.at(-1)!;
    touched.slice(1).forEach((x) => remove(p, x.o));
    if (!c.text) {
      const next = list[c.b + 1];
      if (next) shift -= next.from - touched[0].from;
      remove(p, touched[0].o);
    } else {
      const head = touched[0].o;
      const index = [...Array(P.FPDFPage_CountObjects(p)).keys()].find((i) => P.FPDFPage_GetObject(p, i) === head)!;
      const o = retype(p, head, index, c.text);
      shift += Math.max(...along(o)) - (last.to + shift);
    }
    k = c.b;
  }
}

/** Цвет, кегль или шрифт строки. Кегль меняется растяжением всей строки от её начала — шрифт остаётся прежним. */
function restyle(p: number, op: Extract<ObjectOp, { t: 'restyle' }>): void {
  const { list, u } = pieces(p, op.objs);
  if (op.family) {
    // В свободных шрифтах есть латиница, кириллица и греческий; иероглифы и т. п. пропали бы.
    if (list.some((x) => /[\u2E80-\uD7FF\uF900-\uFAFF]/.test(x.text))) throw new Error('в этом шрифте нет знаков из строки: шрифт не изменён');
    const along = (o: number) => quad(o).map(([x, y]) => x * u[0] + y * u[1]);
    let shift = 0;
    for (const piece of list) {
      if (shift) move(piece.o, u[0] * shift, u[1] * shift);
      const end = Math.max(...along(piece.o));
      const index = pageObjects(p).indexOf(piece.o);
      piece.o = recreate(p, piece.o, index, piece.text, op.family);
      shift += Math.max(...along(piece.o)) - end;
    }
  }
  if (op.size) {
    const main = list.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    const k = op.size / main.size;
    const [, , , , x, y] = matrix(list[0].o);
    for (const { o } of list) {
      P.FPDFPageObj_Transform(o, k, 0, 0, k, x * (1 - k), y * (1 - k));
      if (P.FPDFClipPath_CountPaths(P.FPDFPageObj_GetClipPath(o)) > 0) P.FPDFPageObj_TransformClipPath(o, k, 0, 0, k, x * (1 - k), y * (1 - k));
    }
  }
  if (op.color) {
    const [r, g, b] = rgb(op.color);
    for (const { o } of list) {
      const mode = P.FPDFTextObj_GetTextRenderMode(o);
      P.FPDFPageObj_SetFillColor(o, r, g, b, 255);
      if (mode === 1 || mode === 2) P.FPDFPageObj_SetStrokeColor(o, r, g, b, 255);
    }
  }
}

// ---------- переверстка абзаца ----------

/** Куски абзаца по строкам (сверху вниз) и направление письма. */
function paragraphLines(p: number, objs: number[]): { lines: (ReturnType<typeof pieces> & { base: number; start: number; end: number })[]; u: [number, number]; v: [number, number] } {
  const [a, b] = matrix(P.FPDFPage_GetObject(p, objs[0]));
  const n = Math.hypot(a, b) || 1;
  const u: [number, number] = [a / n, b / n];
  const v: [number, number] = [u[1], -u[0]]; // вниз от строки
  const items = objs.map((i) => {
    const o = P.FPDFPage_GetObject(p, i);
    if (!o || P.FPDFPageObj_GetType(o) !== 1) throw new Error('это не абзац текста');
    const [, , c, d, e, f] = matrix(o);
    const s = malloc(4);
    P.FPDFTextObj_GetFontSize(o, s);
    const size = M().HEAPF32[s >> 2] * Math.hypot(c, d);
    free(s);
    return { i, base: e * v[0] + f * v[1], size };
  }).sort((x, y) => x.base - y.base);
  const groups: (typeof items)[] = [];
  for (const item of items) {
    const g = groups.at(-1);
    // Надстрочные и подстрочные куски остаются в своей строке.
    if (g && item.base - g[0].base < 0.6 * g[0].size) g.push(item); else groups.push([item]);
  }
  const lines = groups.map((g) => {
    const line = pieces(p, g.map((x) => x.i));
    const main = line.list.reduce((x, y) => (y.text.length > x.text.length ? y : x));
    const [, , , , e, f] = matrix(main.o);
    return { ...line, base: e * v[0] + f * v[1], start: matrix(line.list[0].o)[4] * u[0] + matrix(line.list[0].o)[5] * u[1], end: Math.max(...line.list.map((x) => x.to)) };
  });
  return { lines, u, v };
}

/** Текст абзаца с указанием, из какого куска каждый знак. */
function paragraphText(lines: ReturnType<typeof paragraphLines>['lines']): { styled: Styled; parts: Piece[] } {
  const parts = lines.flatMap((l) => l.list);
  let at = 0;
  const styled = joinLines(lines.map((l) => {
    const style: number[] = Array(l.text.length).fill(at);
    l.spans.forEach((span, k) => style.fill(at + k, span.start, span.end));
    l.spans.forEach((span, k) => { if (k && span.start > l.spans[k - 1].end) style[span.start - 1] = at + k - 1; });
    at += l.list.length;
    return { text: l.text, style };
  }));
  return { styled, parts };
}

/**
 * Новый текст абзаца: строки набираются заново в прежней ширине, с прежним шагом, отступом и выравниванием.
 * Оформление (шрифт, кегль, цвет) у каждого слова своё, как было.
 */
function reflow(p: number, op: Extract<ObjectOp, { t: 'reflow' }>): void {
  const { lines, u, v } = paragraphLines(p, op.objs);
  const { styled, parts } = paragraphText(lines);
  const next: Styled = { text: op.text.replace(/\r\n?/g, '\n'), style: [] };
  next.style = restyleEdit(styled, next.text);
  const old = new Set(parts.map((x) => x.o));

  // Оформление куска: шрифт прежний, если в нём есть все нужные буквы, иначе похожий свободный.
  const box = malloc(24);
  const looks = new Map<number, { font: number; size: number; m: number[]; fill: number[] | null; mode: number; replaced: boolean }>();
  const look = (k: number) => {
    let found = looks.get(k);
    if (found) return found;
    const o = parts[k].o;
    const own = P.FPDFTextObj_GetFont(o);
    const need = new Set([...next.text].filter((c, i) => next.style[i] === k && c !== '\n'));
    const keep = P.FPDFFont_GetIsEmbedded(own) === 1 ? hasLetters(fontName(own), need) : [...need].every((c) => c.charCodeAt(0) < 256);
    const size = P.FPDFTextObj_GetFontSize(o, box) ? M().HEAPF32[box >> 2] : 12;
    const fill = P.FPDFPageObj_GetFillColor(o, box, box + 4, box + 8, box + 12) ? [0, 1, 2, 3].map((j) => M().HEAP32[(box >> 2) + j]) : null;
    found = { font: own, size, m: matrix(o), fill, mode: P.FPDFTextObj_GetTextRenderMode(o), replaced: false };
    if (!keep) {
      const traits = {
        name: fontName(own), flags: P.FPDFFont_GetFlags(own), weight: P.FPDFFont_GetWeight(own),
        italicAngle: P.FPDFFont_GetItalicAngle(own, box) ? M().HEAP32[box >> 2] : 0,
      };
      const { file, family } = substitute(traits);
      found.font = loadedFont(file);
      found.replaced = true;
      notes.add(`В шрифте абзаца нет нужных букв: изменённое набрано шрифтом ${family}.`);
    }
    looks.set(k, found);
    return found;
  };

  const make = (text: string, k: number, x: number, y: number): number => {
    const s = look(k);
    const o = P.FPDFPageObj_CreateTextObj(doc!.handle, s.font, s.size);
    if (!o || !setString(o, text)) throw new Error('не удалось набрать абзац этим шрифтом');
    M().HEAPF32.set([...s.m.slice(0, 4), x, y], box >> 2);
    P.FPDFPageObj_SetMatrix(o, box);
    if (s.fill) P.FPDFPageObj_SetFillColor(o, s.fill[0], s.fill[1], s.fill[2], s.fill[3]);
    P.FPDFTextObj_SetTextRenderMode(o, s.mode);
    return o;
  };
  /** Правый край букв набранного от начала объекта. */
  const rights = new Map<string, number>();
  const right0 = (text: string, k: number): number => {
    const key = `${k}\u0000${text}`;
    let w = rights.get(key);
    if (w === undefined) {
      const o = make(text, k, 0, 0);
      w = Math.max(...quad(o).map(([x, y]) => x * u[0] + y * u[1]));
      P.FPDFPageObj_Destroy(o);
      rights.set(key, w);
    }
    return w;
  };
  // Точная ширина вместе с пробелами: на сколько сдвигается следующая за текстом буква. Букву берём из того же
  // куска: в подмножестве шрифта других может не быть.
  const letter = (k: number): string => /\p{L}|\p{N}/u.exec(parts[k].text)?.[0] ?? parts[k].text.trim()[0] ?? 'а';
  const measure = (text: string, k: number): number => right0(text + letter(k), k) - right0(letter(k), k);

  const paragraphs = words(next, measure);
  const probeStyle = next.style[Math.max(0, next.text.search(/\S/))] ?? 0;
  const space = measure(' ', probeStyle);

  const rest = lines.slice(1);
  const left = Math.min(...(rest.length ? rest : lines).map((l) => l.start));
  const indent = lines[0].start - left;
  const right = Math.max(...lines.map((l) => l.end));
  const full = lines.slice(0, -1);
  const spread = (list: number[]) => Math.max(...list) - Math.min(...list);
  const justify = full.length >= 2 && spread(full.map((l) => l.end)) < 1.5;
  const centered = !justify && lines.length >= 2 && spread(lines.map((l) => l.start)) > 3 && spread(lines.map((l) => (l.start + l.end) / 2)) < 2;
  const flushRight = !justify && !centered && lines.length >= 2 && spread(lines.map((l) => l.start)) > 3 && spread(lines.map((l) => l.end)) < 1.5;
  const middle = (Math.min(...lines.map((l) => l.start)) + right) / 2;
  const fullWidth = centered || flushRight ? right - Math.min(...lines.map((l) => l.start)) : right - left;
  const step = lines.length > 1 ? (lines.at(-1)!.base - lines[0].base) / (lines.length - 1) : lines[0].list[0].size * 1.2;

  const made: number[] = [];
  const laid = wrap(paragraphs, space, (n) => (n || centered || flushRight ? fullWidth : fullWidth - indent));
  laid.forEach((line, n) => {
    const natural = line.words.reduce((w, x) => w + x.width, 0) + space * Math.max(0, line.words.length - 1);
    let x = centered ? middle - natural / 2 : flushRight ? right - natural : left + (n ? 0 : indent);
    const stretch = justify && !line.last && line.words.length > 1 ? (right - x - natural) / (line.words.length - 1) : 0;
    const base = lines[0].base + n * step;
    const place = (text: string, k: number, at: number) => made.push(make(text, k, u[0] * at + v[0] * base, u[1] * at + v[1] * base));
    // Без растягивания соседние слова одного оформления — одним куском: так их проще править дальше.
    let run = '', style = -1, from = x;
    const flush = () => { if (run) place(run, style, from); run = ''; };
    line.words.forEach((word, i) => {
      if (i) { x += space + stretch; if (stretch) flush(); else run += ' '; }
      for (const r of word.runs) {
        if (r.style !== style || !run) { flush(); style = r.style; run = r.text; from = x; } else run += r.text;
        // От начала куска, а не суммой по словам: так погрешности не копятся.
        x = from + measure(run, style);
      }
    });
    flush();
  });
  free(box);

  const at = pageObjects(p).findIndex((o) => old.has(o));
  made.forEach((o, i) => P.FPDFPage_InsertObjectAtIndex(p, o, at + i));
  old.forEach((o) => remove(p, o));

  // Абзац вырос и лёг на то, что ниже, — сказать об этом.
  if (laid.length > lines.length) {
    const added = made.map(bounds);
    const hit = pageObjects(p).some((o) => !made.includes(o) && P.FPDFPageObj_GetType(o) === 1 && added.some((b) => touches(b, bounds(o))));
    notes.add(hit ? 'Абзац стал длиннее и наезжает на соседний текст.' : 'Абзац стал длиннее: проверьте, что ниже.');
  }
}

function addText(p: number, op: Extract<ObjectOp, { t: 'addtext' }>): void {
  const pt = malloc(16);
  P.FPDF_DeviceToPage(p, 0, 0, SIDE, SIDE, 0, Math.round(op.x * SIDE), Math.round(op.y * SIDE), pt, pt + 8);
  const [x, y] = [M().HEAPF64[pt >> 3], M().HEAPF64[(pt >> 3) + 1]];
  free(pt);
  const o = P.FPDFPageObj_CreateTextObj(doc!.handle, loadedFont('LiberationSans-Regular'), op.size);
  setString(o, op.text);
  P.FPDFPageObj_SetFillColor(o, 0, 0, 0, 255);
  // На повёрнутом листе надпись должна читаться так же прямо, как остальная страница на экране.
  const angle = (P.FPDFPage_GetRotation(p) * Math.PI) / 2;
  const [cos, sin] = [Math.round(Math.cos(angle)), Math.round(Math.sin(angle))];
  P.FPDFPageObj_Transform(o, cos, sin, -sin, cos, x, y);
  P.FPDFPage_InsertObject(p, o);
}

/**
 * Распознанные слова — невидимым текстом (режим 3) ровно поверх картинки: ширина подгоняется под слово на скане.
 * Вид листа сверяется до и после; изменился — лист не трогаем.
 */
function addWords(i: number, words: OcrWord[]): void {
  let p = page(i);
  const before = snapshot(p);
  const angle = (P.FPDFPage_GetRotation(p) * Math.PI) / 2;
  const [cos, sin] = [Math.round(Math.cos(angle)), Math.round(Math.sin(angle))];
  const [pw, ph] = [P.FPDF_GetPageWidthF(p), P.FPDF_GetPageHeightF(p)];
  const font = loadedFont('LiberationSans-Regular');
  const box = malloc(16);
  for (const word of words) {
    // Кегль — по высоте строки; `ph` — высота листа на экране (PDFium уже учёл поворот).
    const size = Math.max(2, word.h * ph * 0.85);
    const o = P.FPDFPageObj_CreateTextObj(doc!.handle, font, size);
    setString(o, word.text);
    P.FPDFTextObj_SetTextRenderMode(o, 3);
    const wide = P.FPDFPageObj_GetBounds(o, box, box + 4, box + 8, box + 12) ? M().HEAPF32[(box >> 2) + 2] - M().HEAPF32[box >> 2] : 0;
    if (wide > 0) P.FPDFPageObj_Transform(o, (word.w * pw) / wide, 0, 0, 1, 0, 0);
    const [x, y] = fromScreen(p, word.x, word.y);
    P.FPDFPageObj_Transform(o, cos, sin, -sin, cos, x, y);
    P.FPDFPage_InsertObject(p, o);
  }
  free(box);
  if (!P.FPDFPage_GenerateContent(p)) throw new Error('не удалось записать страницу');
  closePages();
  p = page(i);
  if (differs(before, snapshot(p))) throw new Error(`лист ${i + 1} устроен сложно: добавить распознанный текст без изменения вида не получилось`);
}

// ---------- перо ----------

/** Точка в долях страницы на экране → координаты страницы PDF. */
function fromScreen(p: number, x: number, y: number): [number, number] {
  const pt = malloc(16);
  P.FPDF_DeviceToPage(p, 0, 0, SIDE, SIDE, 0, Math.round(x * SIDE), Math.round(y * SIDE), pt, pt + 8);
  const out: [number, number] = [M().HEAPF64[pt >> 3], M().HEAPF64[(pt >> 3) + 1]];
  free(pt);
  return out;
}

/**
 * Штрих — стандартная пометка Ink: другие программы видят её и могут удалить. Толщину по нажиму обычная Ink не умеет,
 * поэтому внешний вид кладём свой (залитый контур), а ломаную записываем рядом.
 */
function addInk(p: number, op: Extract<ObjectOp, { t: 'ink' }>): void {
  const dots = op.points.map(([x, y, pressure]) => {
    const [px, py] = fromScreen(p, x, y);
    return { x: px, y: py, w: op.marker ? op.width : widthAt(op.width, pressure) };
  });
  const annot = P.FPDFPage_CreateAnnot(p, 15);
  if (!annot) throw new Error('не удалось добавить пометку');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(op.color.slice(i, i + 2), 16));
  const alpha = op.marker ? 115 : 255;
  const rect = malloc(16);
  const pad = Math.max(...dots.map((d) => d.w));
  // Порядок в FS_RECTF: слева, сверху, справа, снизу.
  M().HEAPF32.set([Math.min(...dots.map((d) => d.x)) - pad, Math.max(...dots.map((d) => d.y)) + pad, Math.max(...dots.map((d) => d.x)) + pad, Math.min(...dots.map((d) => d.y)) - pad], rect >> 2);
  P.FPDFAnnot_SetRect(annot, rect);
  free(rect);
  P.FPDFAnnot_SetColor(annot, 0, r, g, b, alpha);
  P.FPDFAnnot_SetBorder(annot, 0, 0, op.width);
  P.FPDFAnnot_SetFlags(annot, 4); // печатать вместе со страницей
  const line = malloc(dots.length * 8);
  M().HEAPF32.set(dots.flatMap((d) => [d.x, d.y]), line >> 2);
  P.FPDFAnnot_AddInkStroke(annot, line, dots.length);
  free(line);
  const path = P.FPDFPageObj_CreateNewPath(dots[0].x, dots[0].y);
  outline(dots, {
    move: (x, y) => { P.FPDFPath_MoveTo(path, x, y); },
    line: (x, y) => { P.FPDFPath_LineTo(path, x, y); },
    curve: (x1, y1, x2, y2, x, y) => { P.FPDFPath_BezierTo(path, x1, y1, x2, y2, x, y); },
    close: () => { P.FPDFPath_Close(path); },
  });
  P.FPDFPath_SetDrawMode(path, 2, false);
  P.FPDFPageObj_SetFillColor(path, r, g, b, alpha);
  if (op.marker) P.FPDFPageObj_SetBlendMode(path, 'Multiply');
  if (!P.FPDFAnnot_AppendObject(annot, path)) throw new Error('не удалось нарисовать пометку');
  P.FPDFPage_CloseAnnot(annot);
}

/** Есть ли на странице и пометки (штрихи, фигуры), и поля форм. */
function inkOverFields(p: number): boolean {
  let ink = false, field = false;
  for (let k = 0, n = P.FPDFPage_GetAnnotCount(p); k < n && !(ink && field); k++) {
    const a = P.FPDFPage_GetAnnot(p, k);
    const kind = P.FPDFAnnot_GetSubtype(a);
    if ([1, 4, 5, 6, 7, 13, 15].includes(kind)) ink = true;
    if (kind === 20) field = true;
    P.FPDFPage_CloseAnnot(a);
  }
  return ink && field;
}

/**
 * PDFium рисует поля форм поверх пометок, и написанное пером по полю пряталось бы под ним (другие программы
 * показывают штрих сверху). Возвращаем пиксели пометок наверх: это то, чем страница с пометками отличается от голой.
 */
function lift(p: number, out: Uint8Array, width: number, height: number): void {
  const draw = (flags: number): Uint8Array => {
    const bitmap = P.FPDFBitmap_Create(width, height, 1);
    P.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
    P.FPDF_RenderPageBitmap(bitmap, p, 0, 0, width, height, 0, flags);
    const at = P.FPDFBitmap_GetBuffer(bitmap);
    const pixels = M().HEAPU8.slice(at, at + width * height * 4);
    P.FPDFBitmap_Destroy(bitmap);
    return pixels;
  };
  const plain = draw(0x10), marked = draw(0x11);
  for (let i = 0; i < out.length; i += 4) {
    if (plain[i] !== marked[i] || plain[i + 1] !== marked[i + 1] || plain[i + 2] !== marked[i + 2]) out.set(marked.subarray(i, i + 3), i);
  }
}

// ---------- область ----------

/** Картинка куска листа: лист рисуется целиком и обрезается. Где на листе ничего нет — прозрачно. */
function cut(p: number, rect: Rect, dpi: number, flags: number): { pixels: Uint8Array; w: number; h: number } {
  const full = { w: Math.round((P.FPDF_GetPageWidthF(p) * dpi) / 72), h: Math.round((P.FPDF_GetPageHeightF(p) * dpi) / 72) };
  const bitmap = P.FPDFBitmap_Create(full.w, full.h, 1);
  if (!bitmap) throw new Error('область слишком велика');
  P.FPDFBitmap_FillRect(bitmap, 0, 0, full.w, full.h, 0x00ffffff);
  P.FPDF_RenderPageBitmap(bitmap, p, 0, 0, full.w, full.h, 0, flags);
  const x = Math.max(0, Math.round(rect.x * full.w)), y = Math.max(0, Math.round(rect.y * full.h));
  const w = Math.max(1, Math.min(full.w - x, Math.round(rect.w * full.w))), h = Math.max(1, Math.min(full.h - y, Math.round(rect.h * full.h)));
  const at = P.FPDFBitmap_GetBuffer(bitmap);
  const pixels = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) pixels.set(M().HEAPU8.subarray(at + ((y + row) * full.w + x) * 4, at + ((y + row) * full.w + x + w) * 4), row * w * 4);
  P.FPDFBitmap_Destroy(bitmap);
  return { pixels, w, h };
}

/** Прямоугольник экрана (доли листа) в координатах страницы. */
function userRect(p: number, r: Rect): { left: number; bottom: number; right: number; top: number } {
  const [x1, y1] = fromScreen(p, r.x, r.y);
  const [x2, y2] = fromScreen(p, r.x + r.w, r.y + r.h);
  return { left: Math.min(x1, x2), bottom: Math.min(y1, y2), right: Math.max(x1, x2), top: Math.max(y1, y2) };
}

type Box = ReturnType<typeof userRect>;
const bounds = (o: number): Box => {
  const b = malloc(16);
  P.FPDFPageObj_GetBounds(o, b, b + 4, b + 8, b + 12);
  const [left, bottom, right, top] = [0, 1, 2, 3].map((j) => M().HEAPF32[(b >> 2) + j]);
  free(b);
  return { left, bottom, right, top };
};
const touches = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
const within = (a: Box, b: Box) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.bottom >= b.bottom - 0.5 && a.top <= b.top + 0.5;

const pageObjects = (p: number): number[] => Array.from({ length: P.FPDFPage_CountObjects(p) }, (_, k) => P.FPDFPage_GetObject(p, k));

/** Стереть содержимое в прямоугольниках; пометки целиком внутри убираются, если `notes`. */
function wipe(p: number, rects: Rect[], stroke: Extract<ObjectOp, { t: 'wipe' }>['stroke'], removeNotes: boolean): void {
  const boxes = rects.map((r) => userRect(p, r));
  let cover = false;
  // Фигуры и заливки движок не режет: целиком внутри — удаляем, задетые частично — закрасим.
  for (const o of pageObjects(p)) {
    const kind = P.FPDFPageObj_GetType(o);
    if (kind !== 2 && kind !== 4 && kind !== 5) continue;
    const b = bounds(o);
    if (boxes.some((r) => within(b, r))) remove(p, o);
    else if (boxes.some((r) => touches(b, r))) cover = true;
  }
  const rect = malloc(16);
  for (const r of boxes) {
    M().HEAPF32.set([r.left, r.top, r.right, r.bottom], rect >> 2);
    P.EPDFText_RedactInRect(p, rect, true, false);
  }
  free(rect);
  if (cover) {
    const white = (path: number) => {
      P.FPDFPath_SetDrawMode(path, 2, false);
      P.FPDFPageObj_SetFillColor(path, 255, 255, 255, 255);
      P.FPDFPage_InsertObject(p, path);
    };
    if (stroke) {
      const dots = stroke.points.map(([x, y]) => { const [ux, uy] = fromScreen(p, x, y); return { x: ux, y: uy, w: stroke.width }; });
      const path = P.FPDFPageObj_CreateNewPath(dots[0].x, dots[0].y);
      outline(dots, {
        move: (x, y) => { P.FPDFPath_MoveTo(path, x, y); },
        line: (x, y) => { P.FPDFPath_LineTo(path, x, y); },
        curve: (x1, y1, x2, y2, x, y) => { P.FPDFPath_BezierTo(path, x1, y1, x2, y2, x, y); },
        close: () => { P.FPDFPath_Close(path); },
      });
      white(path);
    } else for (const r of boxes) white(P.FPDFPageObj_CreateNewRect(r.left, r.bottom, r.right - r.left, r.top - r.bottom));
  }
  if (!removeNotes) return;
  const q = malloc(16);
  for (let k = P.FPDFPage_GetAnnotCount(p) - 1; k >= 0; k--) {
    const a = P.FPDFPage_GetAnnot(p, k);
    const kind = P.FPDFAnnot_GetSubtype(a);
    const got = P.FPDFAnnot_GetRect(a, q);
    const [left, top, right, bottom] = [0, 1, 2, 3].map((j) => M().HEAPF32[(q >> 2) + j]);
    P.FPDFPage_CloseAnnot(a);
    // Поля форм не трогаем: их значения живут не только на листе.
    if (got && kind !== 20 && boxes.some((r) => within({ left, bottom, right, top }, r))) P.FPDFPage_RemoveAnnot(p, k);
  }
  free(q);
}

// Вставленный или перенесённый кусок помечен в самом файле: он «плавает» — двигается и удаляется один, не задевая
// того, что под ним.
const FLOAT = 'ENSFloat';

function isFloat(o: number): boolean {
  if (P.FPDFPageObj_GetType(o) !== 3) return false;
  const len = malloc(4);
  let found = false;
  for (let i = 0, n = P.FPDFPageObj_CountMarks(o); i < n && !found; i++) {
    const mark = P.FPDFPageObj_GetMark(o, i);
    found = readString((b, size) => { P.FPDFPageObjMark_GetName(mark, b, size, len); return M().HEAP32[len >> 2]; }) === FLOAT;
  }
  free(len);
  return found;
}

/** Место объекта на экране в долях листа. */
function onScreen(p: number, o: number): Rect {
  const b = bounds(o);
  const [x1, y1] = toScreen(p, b.left, b.top), [x2, y2] = toScreen(p, b.right, b.bottom);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

/** Плавающий кусок ровно в этой рамке (верхний из них), иначе 0. */
function floating(p: number, rect: Rect): number {
  const size = Math.max(P.FPDF_GetPageWidthF(p), P.FPDF_GetPageHeightF(p));
  const slack = 1.5 / size;
  return pageObjects(p).reverse().find((o) => {
    if (!isFloat(o)) return false;
    const r = onScreen(p, o);
    return Math.abs(r.x - rect.x) < slack && Math.abs(r.y - rect.y) < slack && Math.abs(r.w - rect.w) < slack && Math.abs(r.h - rect.h) < slack;
  }) ?? 0;
}

/** Картинка в прямоугольник листа, прямо на экране и на повёрнутом листе. */
function placeImage(p: number, r: Rect, pixels: Uint8Array, pw: number, ph: number, float = true): void {
  const bitmap = P.FPDFBitmap_Create(pw, ph, 1);
  if (!bitmap) throw new Error('картинка слишком велика');
  const at = P.FPDFBitmap_GetBuffer(bitmap), stride = P.FPDFBitmap_GetStride(bitmap);
  const heap = M().HEAPU8;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const s = (y * pw + x) * 4, d = at + y * stride + x * 4;
      heap[d] = pixels[s + 2]; heap[d + 1] = pixels[s + 1]; heap[d + 2] = pixels[s]; heap[d + 3] = pixels[s + 3];
    }
  }
  const image = P.FPDFPageObj_NewImageObj(doc!.handle);
  P.FPDFImageObj_SetBitmap(0, 0, image, bitmap);
  P.FPDFBitmap_Destroy(bitmap);
  // Матрица переводит единичный квадрат картинки (низ слева) в четырёхугольник на странице.
  const [ex, ey] = fromScreen(p, r.x, r.y + r.h);
  const [rx, ry] = fromScreen(p, r.x + r.w, r.y + r.h);
  const [tx, ty] = fromScreen(p, r.x, r.y);
  const m = malloc(24);
  M().HEAPF32.set([rx - ex, ry - ey, tx - ex, ty - ey, ex, ey], m >> 2);
  P.FPDFPageObj_SetMatrix(image, m);
  free(m);
  if (float) P.FPDFPageObj_AddMark(image, FLOAT);
  P.FPDFPage_InsertObject(p, image);
}

// ---------- вставленные объекты (стандартные пометки) ----------

const SHAPE_KEY = 'ENSShape';
const rgb = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];

function annotString(a: number, key: string): string {
  return readString((b, n) => P.FPDFAnnot_GetStringValue(a, key, b, n));
}
function setAnnotString(a: number, key: string, value: string): void {
  const buf = malloc((value.length + 1) * 2);
  M().stringToUTF16(value, buf, (value.length + 1) * 2);
  P.FPDFAnnot_SetStringValue(a, key, buf);
  free(buf);
}
const floats = (list: number[]): number => {
  const p = malloc(list.length * 4);
  M().HEAPF32.set(list, p >> 2);
  return p;
};
const setRect = (a: number, xs: number[], ys: number[], pad: number): void => {
  const r = floats([Math.min(...xs) - pad, Math.max(...ys) + pad, Math.max(...xs) + pad, Math.min(...ys) - pad]);
  P.FPDFAnnot_SetRect(a, r);
  free(r);
};

/** Выноска: стрелка, рамка и текст своим шрифтом (обычная FreeText-пометка не умеет кириллицу). */
function calloutLook(p: number, a: number, s: Shape): void {
  const [x1, y1] = [Math.min(s.a[0], s.b[0]), Math.min(s.a[1], s.b[1])];
  const [x2, y2] = [Math.max(s.a[0], s.b[0]), Math.max(s.a[1], s.b[1])];
  const tip = s.tip ?? s.a;
  const corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => fromScreen(p, x, y));
  const to = fromScreen(p, tip[0], tip[1]);
  const [r, g, b] = rgb(s.color);
  const stroked = (path: number, fill: boolean) => {
    P.FPDFPath_SetDrawMode(path, fill ? 2 : 0, true);
    P.FPDFPageObj_SetStrokeColor(path, r, g, b, 255);
    P.FPDFPageObj_SetStrokeWidth(path, s.width);
    if (fill) P.FPDFPageObj_SetFillColor(path, 255, 255, 255, 255);
    P.FPDFAnnot_AppendObject(a, path);
  };
  // От ближайшей к цели середины стороны.
  const mids = corners.map((c, i) => [(c[0] + corners[(i + 1) % 4][0]) / 2, (c[1] + corners[(i + 1) % 4][1]) / 2]);
  const from = mids.sort((u, v) => Math.hypot(u[0] - to[0], u[1] - to[1]) - Math.hypot(v[0] - to[0], v[1] - to[1]))[0];
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const head = (side: number): [number, number] => [to[0] - 10 * Math.cos(angle + side), to[1] - 10 * Math.sin(angle + side)];
  setRect(a, [...corners.map((c) => c[0]), to[0]], [...corners.map((c) => c[1]), to[1]], 12);
  const lead = P.FPDFPageObj_CreateNewPath(from[0], from[1]);
  P.FPDFPath_LineTo(lead, to[0], to[1]);
  const [l, rr] = [head(0.45), head(-0.45)];
  P.FPDFPath_MoveTo(lead, l[0], l[1]);
  P.FPDFPath_LineTo(lead, to[0], to[1]);
  P.FPDFPath_LineTo(lead, rr[0], rr[1]);
  stroked(lead, false);
  const box = P.FPDFPageObj_CreateNewPath(corners[0][0], corners[0][1]);
  for (const c of corners.slice(1)) P.FPDFPath_LineTo(box, c[0], c[1]);
  P.FPDFPath_Close(box);
  stroked(box, true);
  // Строки текста: по словам в ширину рамки, в повороте листа — как он виден на экране.
  const font = loadedFont('LiberationSans-Regular');
  const size = 11;
  const width = P.FPDFPage_GetRotation(p) % 2 ? Math.abs(corners[1][1] - corners[0][1]) : Math.abs(corners[1][0] - corners[0][0]);
  const perLine = Math.max(4, Math.floor((width - 8) / (size * 0.52)));
  const lines: string[] = [];
  for (const part of (s.text ?? '').split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      if (line && (line + ' ' + word).length > perLine) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  const rot = (P.FPDFPage_GetRotation(p) * Math.PI) / 2;
  const [cos, sin] = [Math.round(Math.cos(rot)), Math.round(Math.sin(rot))];
  const height = P.FPDFPage_GetRotation(p) % 2 ? Math.abs(corners[2][0] - corners[1][0]) : Math.abs(corners[2][1] - corners[1][1]);
  lines.forEach((text, i) => {
    if (!text) return;
    const o = P.FPDFPageObj_CreateTextObj(doc!.handle, font, size);
    setString(o, text);
    P.FPDFPageObj_SetFillColor(o, 0, 0, 0, 255);
    const down = 4 + size + i * size * 1.25;
    // Точка строки: от верхнего левого угла рамки вниз, в долях высоты на экране.
    const [ux, uy] = fromScreen(p, x1, y1 + ((y2 - y1) * down) / height);
    P.FPDFPageObj_Transform(o, cos, sin, -sin, cos, ux + 4 * cos, uy + 4 * sin);
    P.FPDFAnnot_AppendObject(a, o);
  });
}

function addShape(p: number, s: Shape): void {
  const subtype = s.kind === 'callout' ? 13 : s.kind === 'comment' ? 1 : isLine(s.kind) ? 4 : s.kind === 'rect' ? 5 : s.kind === 'ellipse' ? 6 : 7;
  const a = P.FPDFPage_CreateAnnot(p, subtype);
  if (!a) throw new Error('не удалось добавить объект');
  const at = fromScreen(p, s.a[0], s.a[1]), to = fromScreen(p, s.b[0], s.b[1]);
  const [r, g, b] = rgb(s.color);
  P.FPDFAnnot_SetFlags(a, 4); // печатать
  // Свои параметры — в координатах страницы: поворот листа их не портит.
  setAnnotString(a, SHAPE_KEY, JSON.stringify({ ...s, a: at, b: to, ...(s.tip ? { tip: fromScreen(p, s.tip[0], s.tip[1]) } : {}) }));
  if (s.text) setAnnotString(a, 'Contents', s.text);
  if (s.kind === 'callout') calloutLook(p, a, s);
  else {
    P.EPDFAnnot_SetColor(a, 0, r, g, b);
    if (s.fill) P.EPDFAnnot_SetColor(a, 1, ...rgb(s.fill));
    if (s.kind !== 'comment') P.FPDFAnnot_SetBorder(a, 0, 0, s.width);
    if (s.kind === 'comment') {
      const [x, y] = at;
      setRect(a, [x, x + 20], [y, y - 20], 0);
    } else if (isLine(s.kind)) {
      const ends = floats([...at, ...to]);
      setRect(a, [at[0], to[0]], [at[1], to[1]], 6 + s.width * 4);
      P.EPDFAnnot_SetLine(a, ends, ends + 8);
      P.EPDFAnnot_SetLineEndings(a, s.kind === 'arrow2' ? 4 : 0, s.kind === 'line' ? 0 : 4);
      free(ends);
    } else {
      setRect(a, [at[0], to[0]], [at[1], to[1]], 0);
      if (subtype === 7) {
        const x = Math.min(s.a[0], s.b[0]), y = Math.min(s.a[1], s.b[1]);
        const list = vertices(s.kind, x, y, Math.abs(s.b[0] - s.a[0]), Math.abs(s.b[1] - s.a[1])).map(([u, v]) => fromScreen(p, u, v));
        const buf = floats(list.flat());
        P.EPDFAnnot_SetVertices(a, buf, list.length);
        free(buf);
      }
    }
    if (!P.EPDFAnnot_GenerateAppearance(a)) throw new Error('не удалось нарисовать объект');
  }
  P.FPDFPage_CloseAnnot(a);
}

// ---------- поля форм ----------

/** Шрифт для контуров живёт в отдельном пустом документе: в файл пользователя он не попадает. */
let outlineFont = 0;
function glyphs(): Glyphs {
  if (!outlineFont) {
    const bytes = fontFiles.get('LiberationSans-Regular')!;
    const data = malloc(bytes.length);
    M().HEAPU8.set(bytes, data);
    outlineFont = P.FPDFText_LoadFont(P.FPDF_CreateNewDocument(), data, bytes.length, 2, true);
    free(data);
    if (!outlineFont) throw new Error('не удалось подключить шрифт для полей');
  }
  const num = (n: number) => Math.round(n * 1000) / 1000;
  return {
    width(ch, size) {
      const out = malloc(4);
      const ok = P.FPDFFont_GetGlyphWidth(outlineFont, ch.codePointAt(0)!, size, out);
      const w = ok ? M().HEAPF32[out >> 2] : 0;
      free(out);
      return w;
    },
    path(ch, x, y, size) {
      const path = P.FPDFFont_GetGlyphPath(outlineFont, ch.codePointAt(0)!, size);
      if (!path) return '';
      const xy = malloc(8);
      let out = '';
      let curve: string[] = [];
      for (let i = 0, n = P.FPDFGlyphPath_CountGlyphSegments(path); i < n; i++) {
        const s = P.FPDFGlyphPath_GetGlyphPathSegment(path, i);
        P.FPDFPathSegment_GetPoint(s, xy, xy + 4);
        // Точки контура приходят в долях кегля.
        const at = `${num(x + M().HEAPF32[xy >> 2] * size)} ${num(y + M().HEAPF32[(xy >> 2) + 1] * size)}`;
        const type = P.FPDFPathSegment_GetType(s);
        if (type === 1) { curve.push(at); if (curve.length === 3) { out += `${curve.join(' ')} c\n`; curve = []; } } else out += `${at} ${type === 2 ? 'm' : 'l'}\n`;
        if (P.FPDFPathSegment_GetClose(s)) out += 'h\n';
      }
      free(xy);
      return out;
    },
  };
}

function annotRect(a: number): { left: number; top: number; right: number; bottom: number } {
  const r = malloc(16);
  P.FPDFAnnot_GetRect(a, r);
  const [x1, y1, x2, y2] = [0, 1, 2, 3].map((j) => M().HEAPF32[(r >> 2) + j]);
  free(r);
  return { left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.max(y1, y2), bottom: Math.min(y1, y2) };
}

const FIELD_KINDS: Record<number, FormField['kind']> = { 2: 'check', 3: 'radio', 4: 'combo', 5: 'list', 6: 'text' };

function readField(a: number): Omit<FormField, 'x' | 'y' | 'w' | 'h' | 'k'> | null {
  const form = doc!.form;
  const kind = FIELD_KINDS[P.FPDFAnnot_GetFormFieldType(form, a)];
  if (!kind) return null; // кнопки и подписи не заполняются
  const flags = P.FPDFAnnot_GetFormFieldFlags(form, a);
  // Только чтение, невидимые и скрытые поля не предлагаем.
  if (flags & 1 || P.FPDFAnnot_GetFlags(a) & (2 | 32)) return null;
  const count = kind === 'combo' || kind === 'list' ? Math.max(0, P.FPDFAnnot_GetOptionCount(form, a)) : 0;
  const options = Array.from({ length: count }, (_, i) => readString((b, n) => P.FPDFAnnot_GetOptionLabel(form, a, i, b, n)));
  return {
    kind,
    name: readString((b, n) => P.FPDFAnnot_GetFormFieldName(form, a, b, n)),
    value: readString((b, n) => P.FPDFAnnot_GetFormFieldValue(form, a, b, n)),
    checked: (kind === 'check' || kind === 'radio') && !!P.FPDFAnnot_IsChecked(form, a),
    options,
    selected: options.map((_, i) => i).filter((i) => P.FPDFAnnot_IsOptionSelected(form, a, i)),
    multiline: kind === 'text' && !!(flags & 0x1000),
    password: kind === 'text' && !!(flags & 0x2000),
    edit: kind === 'combo' && !!(flags & 0x40000),
    multi: kind === 'list' && !!(flags & 0x200000),
  };
}

/** Заменить текст во внешнем виде поля контурами; фон и рамку, нарисованные PDFium, сохраняем. */
function ownLook(p: number, a: number): void {
  const f = readField(a);
  if (!f || f.kind === 'check' || f.kind === 'radio' || f.password) return;
  const shown = f.kind === 'list' ? f.options : [f.value];
  if (!shown.some(needsOwnLook)) return;
  const old = readString((b, n) => P.FPDFAnnot_GetAP(a, 0, b, n));
  const r = annotRect(a);
  // Повёрнуто ли поле само (не вместе с листом), видно по размеру фона в его прежнем виде.
  const [rw, rh] = [r.right - r.left, r.top - r.bottom];
  const bg = /(?:^|\n)0 0 ([\d.]+) ([\d.]+) re/.exec(old);
  const sideways = !!bg && Math.abs(rw - rh) > 1 && Math.abs(Number(bg[1]) - rh) < 1 && Math.abs(Number(bg[2]) - rw) < 1;
  const turn = sideways ? (P.FPDFPage_GetRotation(p) === 3 ? 3 : 1) : 0;
  const w = sideways ? rh : rw;
  const h = sideways ? rw : rh;
  const at = [`1 0 0 1 ${r.left} ${r.bottom}`, `0 1 -1 0 ${r.right} ${r.bottom}`, `-1 0 0 -1 ${r.right} ${r.top}`, `0 -1 1 0 ${r.left} ${r.top}`][turn];
  const start = old.indexOf('/Tx BMC'), end = old.lastIndexOf('EMC');
  const before = start >= 0 ? old.slice(0, start) : '';
  const after = start >= 0 && end > start ? old.slice(end + 3) : '';
  const inner = start >= 0 ? old.slice(start, end) : '';
  const color = [...inner.matchAll(/(?:[\d.]+ ){0,3}[\d.]+ (?:rg|g|k)\b/g)][0]?.[0] ?? '0 g';
  const size = Number(/([\d.]+) Tf/.exec(inner)?.[1] ?? 0);
  const g = glyphs();
  let body: string;
  if (f.kind === 'list') {
    const s = size || 12, step = s * 1.2;
    const first = Math.max(0, Math.min(f.selected[0] ?? 0, f.options.length - Math.floor(h / step)));
    body = f.options.slice(first).map((label, i) => {
      const on = f.selected.includes(first + i), y = h - (i + 1) * step;
      if (y + step < 0) return '';
      return `${on ? `0 0.2 0.45 rg\n1 ${y} ${w - 2} ${step} re\nf\n1 g\n` : `${color}\n`}${line(g, label, 2, y + s * 0.3, s)}`;
    }).join('');
  } else {
    const align = P.EPDFAnnot_GetTextAlignment(a);
    const max = malloc(4);
    const comb = P.FPDFAnnot_GetFormFieldFlags(doc!.form, a) & 0x1000000 && P.FPDFAnnot_GetNumberValue(a, 'MaxLen', max) ? M().HEAPF32[max >> 2] : 0;
    free(max);
    body = `${color}\n${fieldText(g, f.value, { w: f.kind === 'combo' ? w - h : w, h, size, align, multiline: f.multiline, cells: comb || undefined })}`;
  }
  const ap = `q\n${at} cm\n${before}/Tx BMC\nq\n1 1 ${w - 2} ${h - 2} re\nW n\n${body}Q\nEMC${after}\nQ\n`;
  const buf = malloc((ap.length + 1) * 2);
  M().stringToUTF16(ap, buf, (ap.length + 1) * 2);
  const ok = P.FPDFAnnot_SetAP(a, 0, buf);
  free(buf);
  if (!ok) throw new Error('не удалось нарисовать поле');
}

function fillField(op: Extract<ObjectOp, { t: 'field' }>): void {
  const p = page(op.page);
  const form = doc!.form;
  const a = P.FPDFPage_GetAnnot(p, op.annot);
  const f = a ? readField(a) : null;
  if (!f) throw new Error('поле не найдено');
  if (!P.FORM_SetFocusedAnnot(form, a)) throw new Error('это поле заполнить не удалось');
  if (op.text !== undefined) {
    const text = op.text.replace(/\r\n|\n/g, '\r\n');
    const buf = malloc((text.length + 1) * 2);
    M().stringToUTF16(text, buf, (text.length + 1) * 2);
    P.FORM_SelectAllText(form, p);
    P.FORM_ReplaceSelection(form, p, buf);
    free(buf);
  } else if (op.pick) {
    if (f.multi) for (let i = 0; i < f.options.length; i++) P.FORM_SetIndexSelected(form, p, i, op.pick.includes(i));
    else for (const i of op.pick) P.FORM_SetIndexSelected(form, p, i, true);
  } else {
    const r = annotRect(a);
    const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    P.FORM_OnLButtonDown(form, p, 0, x, y);
    P.FORM_OnLButtonUp(form, p, 0, x, y);
  }
  P.FORM_ForceToKillFocus(form);
  P.FPDFPage_CloseAnnot(a);
  if (f.kind === 'check' || f.kind === 'radio') return;
  // Одно поле может стоять на нескольких листах: вид нужен каждому.
  for (let i = 0, n = P.FPDF_GetPageCount(doc!.handle); i < n; i++) widgets(i, (w, name) => { if (name === f.name) ownLook(page(i), w); });
}

// ---------- вымарывание ----------

/** Страница картинкой, как на экране: с пометками и полями. */
function paint(p: number, width: number, height: number, flags: number): Uint8Array {
  const bitmap = P.FPDFBitmap_Create(width, height, 1);
  if (!bitmap) throw new Error('страница слишком велика');
  P.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
  P.FPDF_RenderPageBitmap(bitmap, p, 0, 0, width, height, 0, flags);
  if (flags & 1) P.FPDF_FFLDraw(doc!.form, bitmap, p, 0, 0, width, height, 0, flags);
  const at = P.FPDFBitmap_GetBuffer(bitmap);
  const out = M().HEAPU8.slice(at, at + width * height * 4);
  P.FPDFBitmap_Destroy(bitmap);
  return out;
}

/** Под прямоугольниками после удаления не должно быть видно ничего (край в пару точек не считается). */
function blank(p: number, rects: Rect[]): boolean {
  const w = 1200;
  const h = Math.max(1, Math.round((w * P.FPDF_GetPageHeightF(p)) / P.FPDF_GetPageWidthF(p)));
  const pixels = paint(p, w, h, 0x10);
  return rects.every((r) => {
    for (let y = Math.ceil(r.y * h) + 2; y < Math.floor((r.y + r.h) * h) - 2; y++) {
      for (let x = Math.ceil(r.x * w) + 2; x < Math.floor((r.x + r.w) * w) - 2; x++) {
        const i = (y * w + x) * 4;
        if (x >= 0 && y >= 0 && x < w && y < h && pixels[i] + pixels[i + 1] + pixels[i + 2] < 750) return false;
      }
    }
    return true;
  });
}

/** Удалить пометки и поля под прямоугольниками вместе с их значениями и внешним видом. */
function dropNotes(p: number, boxes: Box[]): void {
  const q = malloc(16);
  const empty = malloc(2);
  M().HEAPU8.fill(0, empty, empty + 2);
  for (let k = P.FPDFPage_GetAnnotCount(p) - 1; k >= 0; k--) {
    const a = P.FPDFPage_GetAnnot(p, k);
    const got = P.FPDFAnnot_GetRect(a, q);
    const [x1, y1, x2, y2] = [0, 1, 2, 3].map((j) => M().HEAPF32[(q >> 2) + j]);
    const hit = got && boxes.some((b) => touches({ left: Math.min(x1, x2), right: Math.max(x1, x2), bottom: Math.min(y1, y2), top: Math.max(y1, y2) }, b));
    if (hit) {
      if (P.FPDFAnnot_GetSubtype(a) === 20) {
        P.EPDFAnnot_SetFormFieldValue(doc!.form, a, empty);
        P.FPDFAnnot_SetStringValue(a, 'V', empty);
        P.FPDFAnnot_SetStringValue(a, 'DV', empty);
      }
      for (const key of ['Contents', 'RC', 'T', 'Subj']) if (P.FPDFAnnot_GetSubtype(a) !== 20 && P.FPDFAnnot_HasKey(a, key)) P.FPDFAnnot_SetStringValue(a, key, empty);
      for (const mode of [0, 1, 2]) P.FPDFAnnot_SetAP(a, mode, 0);
      notes.add('Пометки и поля под вымаранным удалены целиком.');
    }
    P.FPDFPage_CloseAnnot(a);
    if (hit) P.FPDFPage_RemoveAnnot(p, k);
  }
  free(q);
  free(empty);
}

const black = (p: number, r: Box): void => {
  const path = P.FPDFPageObj_CreateNewRect(r.left, r.bottom, r.right - r.left, r.top - r.bottom);
  P.FPDFPath_SetDrawMode(path, 2, false);
  P.FPDFPageObj_SetFillColor(path, 0, 0, 0, 255);
  P.FPDFPage_InsertObject(p, path);
};

/**
 * Надёжный путь для сложных листов: лист целиком заменяется новым с его картинкой, где под плашками уже чёрные
 * точки. Старый лист со всем содержимым удаляется.
 */
function flatten(i: number, rects: Rect[]): void {
  const p = page(i);
  const [pw, ph] = [P.FPDF_GetPageWidthF(p), P.FPDF_GetPageHeightF(p)];
  const k = Math.min(200 / 72, 4000 / Math.max(pw, ph));
  const w = Math.round(pw * k), h = Math.round(ph * k);
  const pixels = paint(p, w, h, 0x11);
  for (const r of rects) {
    const x1 = Math.max(0, Math.floor(r.x * w)), x2 = Math.min(w, Math.ceil((r.x + r.w) * w));
    for (let y = Math.max(0, Math.floor(r.y * h)); y < Math.min(h, Math.ceil((r.y + r.h) * h)); y++) {
      for (let x = x1; x < x2; x++) pixels.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  }
  wipeFields(new Set([i]));
  closePages();
  const fresh = P.FPDFPage_New(doc!.handle, i, pw, ph);
  placeImage(fresh, { x: 0, y: 0, w: 1, h: 1 }, pixels, w, h, false);
  P.FPDFPage_GenerateContent(fresh);
  P.FPDF_ClosePage(fresh);
  P.FPDFPage_Delete(doc!.handle, i + 1);
  notes.add(`Лист ${i + 1} устроен сложно и заменён изображением: текст на нём больше не ищется и не правится.`);
}

function redact(i: number, rects: Rect[]): void {
  let p = page(i);
  const boxes = rects.map((r) => userRect(p, r));
  doc!.redacted = true;
  dropNotes(p, boxes);
  const touched = pageObjects(p).filter((o) => boxes.some((b) => touches(bounds(o), b)));
  // Вложенный блок по краю не вырезать, а его содержимое остаётся в ресурсах листа: только картинкой.
  if (touched.some((o) => P.FPDFPageObj_GetType(o) === 5)) { flatten(i, rects); return; }
  // Линии и заливки движок не режет: задетые удаляются целиком, а не закрашиваются.
  const vector = touched.filter((o) => [2, 4].includes(P.FPDFPageObj_GetType(o)));
  if (vector.some((o) => !boxes.some((b) => within(bounds(o), b)))) notes.add('Линии и заливки, задетые краем, удалены целиком.');
  vector.forEach((o) => remove(p, o));
  const rect = malloc(16);
  for (const r of boxes) {
    M().HEAPF32.set([r.left, r.top, r.right, r.bottom], rect >> 2);
    P.EPDFText_RedactInRect(p, rect, true, false);
  }
  free(rect);
  if (!P.FPDFPage_GenerateContent(p)) throw new Error('не удалось записать страницу');
  closePages();
  p = page(i);
  if (!blank(p, rects)) { flatten(i, rects); return; }
  for (const r of boxes) black(p, r);
  if (!P.FPDFPage_GenerateContent(p)) throw new Error('не удалось записать страницу');
}

/**
 * PDFium после правки записывает содержимое страницы заново и изредка меняет соседнее. Поэтому сначала переписываем
 * страницу без изменений и сверяем картинки; отличаются — без согласия пользователя не правим.
 */
function change(op: ObjectOp): void {
  const p = page(op.page);
  // Пометки лежат поверх страницы: её содержимое не переписывается.
  if (op.t === 'ink') { addInk(p, op); closePages(); return; }
  if (op.t === 'shape') {
    if (op.replace !== undefined) P.FPDFPage_RemoveAnnot(p, op.replace);
    addShape(p, op.shape);
    closePages();
    return;
  }
  if (op.t === 'field') { fillField(op); closePages(); return; }
  if (op.t === 'unink') { for (const k of [...op.annots].sort((a, b) => b - a)) P.FPDFPage_RemoveAnnot(p, k); closePages(); return; }
  // Рамка стоит ровно на плавающем куске: переносим или удаляем только его.
  if (op.t === 'areamove' || (op.t === 'wipe' && !op.stroke && op.rects.length === 1)) {
    const piece = floating(p, op.t === 'areamove' ? op.rect : op.rects[0]);
    if (piece) {
      if (op.t === 'areamove') {
        const [x, y] = toPage(p, op.dx, op.dy);
        P.FPDFPage_RemoveObject(p, piece);
        move(piece, x, y);
        P.FPDFPage_InsertObject(p, piece); // взятое в руки ложится поверх остального
      } else remove(p, piece);
      if (!P.FPDFPage_GenerateContent(p)) throw new Error('не удалось записать страницу');
      closePages();
      return;
    }
  }
  if (op.t === 'image') placeImage(p, op.rect, op.pixels, op.pw, op.ph);
  else if (op.t !== 'addtext') {
    const boxes = op.t === 'wipe' || op.t === 'redact' ? op.rects.map((r) => userRect(p, r)) : op.t === 'areamove' ? [userRect(p, op.rect)] : null;
    const targets = boxes ? pageObjects(p).filter((o) => boxes.some((b) => touches(bounds(o), b))) : (op as { objs: number[] }).objs.map((i) => P.FPDFPage_GetObject(p, i));
    if (targets.some((o) => !o)) throw new Error('объект на странице не найден');
    if (!op.force && targets.length) {
      const before = snapshot(p);
      for (const o of targets) P.FPDFPageObj_Transform(o, 1, 0, 0, 1, 0, 0);
      P.FPDFPage_GenerateContent(p);
      closePages(); // сверяем то, что получится после открытия файла
      if (differs(before, snapshot(page(op.page)))) throw new Error(DISTORT);
      change({ ...op, force: true });
      return;
    }
    if (op.t === 'redact') { redact(op.page, op.rects); closePages(); return; }
    if (op.t === 'wipe') wipe(p, op.rects, op.stroke, true);
    else if (op.t === 'areamove') {
      const shot = cut(p, op.rect, 200, 0x10);
      wipe(p, [op.rect], undefined, false);
      placeImage(p, { x: op.rect.x + op.dx, y: op.rect.y + op.dy, w: op.rect.w, h: op.rect.h }, shot.pixels, shot.w, shot.h);
    } else if (op.t === 'erase') targets.forEach((o) => remove(p, o));
    else if (op.t === 'shift') {
      const [x, y] = toPage(p, op.dx, op.dy);
      targets.forEach((o) => move(o, x, y));
    } else if (op.t === 'restyle') restyle(p, op);
    else if (op.t === 'reflow') reflow(p, op);
    else editLine(p, op.objs, op.text);
  } else addText(p, op);
  if (!P.FPDFPage_GenerateContent(p)) throw new Error('не удалось записать страницу');
  closePages(); // номера объектов дальше читаются из записанного: так же, как при повторе журнала
}

function apply(op: Op): void {
  const handle = doc!.handle;
  const count = P.FPDF_GetPageCount(handle);
  switch (op.t) {
    case 'delete': {
      const set = new Set(op.pages);
      if (set.size >= count) throw new Error('нельзя удалить все листы');
      wipeFields(set);
      closePages();
      for (const i of [...set].sort((a, b) => b - a)) P.FPDFPage_Delete(handle, i);
      break;
    }
    case 'blank':
      closePages();
      P.FPDF_ClosePage(P.FPDFPage_New(handle, op.at, op.w, op.h));
      break;
    case 'insert': {
      const file = attached.get(op.file)!;
      const from = load(file.bytes, file.password)!;
      closePages();
      const n = P.FPDF_GetPageCount(from.handle);
      const ok = P.FPDF_ImportPagesByIndex(handle, from.handle, 0, 0, op.at);
      unload(from);
      if (!ok) throw new Error('не удалось вставить листы из этого файла');
      // Поля форм при переносе перестают быть полями: впечатываем их вид в страницу, чтобы значения не пропали.
      for (let i = op.at; i < op.at + n; i++) {
        let has = false;
        widgets(i, () => { has = true; });
        if (has) P.FPDFPage_Flatten(page(i), 0);
        closePages();
      }
      break;
    }
    case 'move': {
      closePages();
      const at = ints(op.pages);
      const ok = P.FPDF_MovePages(handle, at, op.pages.length, op.to);
      free(at);
      if (!ok) throw new Error('не удалось переставить листы');
      break;
    }
    case 'ocr':
      for (const x of op.pages) addWords(x.page, x.words);
      break;
    case 'rotate':
      for (const i of op.pages) { const p = page(i); P.FPDFPage_SetRotation(p, (P.FPDFPage_GetRotation(p) + op.by) % 4); }
      closePages(); // открытая страница помнит прежний поворот
      break;
    case 'erase':
    case 'shift':
    case 'text':
    case 'restyle':
    case 'reflow':
    case 'addtext':
    case 'ink':
    case 'shape':
    case 'unink':
    case 'wipe':
    case 'areamove':
    case 'redact':
    case 'image':
    case 'field':
      change(op);
      break;
  }
}

/** Документ движка в байтах PDF. */
function written(handle: number): Uint8Array {
  const writer = P.PDFiumExt_OpenFileWriter();
  try {
    if (!P.PDFiumExt_SaveAsCopy(handle, writer)) throw new Error('не удалось записать PDF');
    const n = P.PDFiumExt_GetFileWriterSize(writer);
    const at = malloc(n);
    P.PDFiumExt_GetFileWriterData(writer, at, n);
    const out = M().HEAPU8.slice(at, at + n);
    free(at);
    return out;
  } finally {
    P.PDFiumExt_CloseFileWriter(writer);
  }
}

const api: Api = {
  open(bytes, password) {
    const next = load(bytes, password);
    if (!next) return { needPassword: true }; // прежний открытый документ остаётся
    show(next);
    source = { bytes, password };
    attached.clear();
    return info();
  },

  create(w, h) {
    const handle = P.FPDF_CreateNewDocument();
    P.FPDF_ClosePage(P.FPDFPage_New(handle, 0, w, h));
    try { return written(handle); } finally { P.FPDF_CloseDocument(handle); }
  },

  edit(ops) {
    ops.forEach(apply);
    return info();
  },

  replay(ops) {
    show(load(source!.bytes, source!.password)!);
    ops.forEach(apply);
    return info();
  },

  attach(id, bytes, password) {
    const from = load(bytes, password);
    if (!from) return { needPassword: true };
    const out = { pages: P.FPDF_GetPageCount(from.handle), forms: P.FPDF_GetFormType(from.handle) > 0 };
    unload(from);
    attached.set(id, { bytes, password });
    return out;
  },

  render(i, width, height) {
    const p = page(i);
    const bitmap = P.FPDFBitmap_Create(width, height, 1);
    if (!bitmap) throw new Error('страница слишком велика для этого масштаба');
    try {
      P.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      const flags = 0x01 | 0x10; // пометки; порядок цветов RGBA
      P.FPDF_RenderPageBitmap(bitmap, p, 0, 0, width, height, 0, flags);
      P.FPDF_FFLDraw(doc!.form, bitmap, p, 0, 0, width, height, 0, flags); // поля форм с их значениями
      const at = P.FPDFBitmap_GetBuffer(bitmap);
      const out = M().HEAPU8.slice(at, at + width * height * 4);
      if (inkOverFields(p)) lift(p, out, width, height);
      return out.buffer;
    } finally {
      P.FPDFBitmap_Destroy(bitmap);
    }
  },

  /** Все вхождения строки на странице: прямоугольники в долях страницы (0…1), без учёта регистра. */
  findFrom(from, dir, count, query) {
    const n = P.FPDF_GetPageCount(doc!.handle);
    const what = malloc((query.length + 1) * 2);
    M().stringToUTF16(query, what, (query.length + 1) * 2);
    try {
      for (let step = 0; step < count; step++) {
        const i = (((from + dir * step) % n) + n) % n;
        // Только проверка: лист открывается без форм и сразу закрывается, в кэш листов не попадает.
        const p = P.FPDF_LoadPage(doc!.handle, i);
        if (!p) continue;
        const text = P.FPDFText_LoadPage(p);
        const find = P.FPDFText_FindStart(text, what, 0, 0);
        const found = !!P.FPDFText_FindNext(find);
        P.FPDFText_FindClose(find);
        P.FPDFText_ClosePage(text);
        P.FPDF_ClosePage(p);
        if (found) return { page: i, hits: api.find(i, query) };
      }
      return null;
    } finally { free(what); }
  },

  find(i, query) {
    const p = page(i);
    const text = P.FPDFText_LoadPage(p);
    const what = malloc((query.length + 1) * 2);
    M().stringToUTF16(query, what, (query.length + 1) * 2);
    const box = malloc(32);
    const pt = malloc(8);
    const out: Rect[][] = [];
    const find = P.FPDFText_FindStart(text, what, 0, 0);
    const SIDE = 100000;
    const device = (x: number, y: number): [number, number] => {
      P.FPDF_PageToDevice(p, 0, 0, SIDE, SIDE, 0, x, y, pt, pt + 4);
      return [M().HEAP32[pt >> 2] / SIDE, M().HEAP32[(pt >> 2) + 1] / SIDE];
    };
    while (P.FPDFText_FindNext(find)) {
      const n = P.FPDFText_CountRects(text, P.FPDFText_GetSchResultIndex(find), P.FPDFText_GetSchCount(find));
      const rects: Rect[] = [];
      for (let k = 0; k < n; k++) {
        if (!P.FPDFText_GetRect(text, k, box, box + 8, box + 16, box + 24)) continue;
        const [left, top, right, bottom] = [0, 1, 2, 3].map((j) => M().HEAPF64[(box >> 3) + j]);
        const [x1, y1] = device(left, top);
        const [x2, y2] = device(right, bottom);
        rects.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      }
      out.push(rects);
    }
    P.FPDFText_FindClose(find);
    P.FPDFText_ClosePage(text);
    free(what); free(box); free(pt);
    return out;
  },

  textParagraph(i, objs) {
    return paragraphText(paragraphLines(page(i), objs).lines).styled.text;
  },

  objects(i) {
    const p = page(i);
    const textPage = P.FPDFText_LoadPage(p);
    const box = malloc(16);
    const kinds: (PageObject['kind'] | undefined)[] = [undefined, 'text', 'path', 'image', 'shading', 'form'];
    const out: PageObject[] = [];
    for (let k = 0, n = P.FPDFPage_CountObjects(p); k < n; k++) {
      const o = P.FPDFPage_GetObject(p, k);
      const kind = kinds[P.FPDFPageObj_GetType(o)];
      if (!kind || !P.FPDFPageObj_GetBounds(o, box, box + 4, box + 8, box + 12)) continue;
      const [left, bottom, right, top] = [0, 1, 2, 3].map((j) => M().HEAPF32[(box >> 2) + j]);
      const [x1, y1] = toScreen(p, left, top);
      const [x2, y2] = toScreen(p, right, bottom);
      const item: PageObject = { i: k, kind, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      if (kind === 'text') {
        const len = P.FPDFTextObj_GetText(o, textPage, 0, 0);
        const buf = malloc(len + 2);
        P.FPDFTextObj_GetText(o, textPage, buf, len);
        item.text = M().UTF16ToString(buf);
        free(buf);
        const c = malloc(16);
        const [, , mc, md] = matrix(o);
        if (P.FPDFTextObj_GetFontSize(o, c)) item.size = M().HEAPF32[c >> 2] * Math.hypot(mc, md);
        if (P.FPDFPageObj_GetFillColor(o, c, c + 4, c + 8, c + 12)) item.color = `#${[0, 1, 2].map((j) => M().HEAP32[(c >> 2) + j].toString(16).padStart(2, '0')).join('')}`;
        free(c);
        item.font = fontName(P.FPDFTextObj_GetFont(o));
      }
      out.push(item);
    }
    free(box);
    P.FPDFText_ClosePage(textPage);
    return out;
  },

  textLine(i, objs) {
    return pieces(page(i), objs).text;
  },

  snap(i, rect, dpi) {
    const p = page(i);
    const piece = floating(p, rect);
    if (!piece) return cut(p, rect, dpi, 0x11);
    // Копия плавающего куска — только он сам, без того, что под ним.
    const others = pageObjects(p).filter((o) => o !== piece);
    others.forEach((o) => P.FPDFPageObj_SetIsActive(o, false));
    try { return cut(p, rect, dpi, 0x10); } finally { others.forEach((o) => P.FPDFPageObj_SetIsActive(o, true)); }
  },

  floats(i) {
    const p = page(i);
    return pageObjects(p).filter(isFloat).map((o) => onScreen(p, o));
  },

  shapes(i) {
    const p = page(i);
    const out: PageShape[] = [];
    const box = malloc(16);
    for (let k = 0, n = P.FPDFPage_GetAnnotCount(p); k < n; k++) {
      const a = P.FPDFPage_GetAnnot(p, k);
      const kind = P.FPDFAnnot_GetSubtype(a);
      const own = annotString(a, SHAPE_KEY);
      let shape: Shape | null = null, editable = false;
      if (own) {
        try {
          const s = JSON.parse(own) as Shape;
          shape = { ...s, a: toScreen(p, ...s.a), b: toScreen(p, ...s.b), ...(s.tip ? { tip: toScreen(p, ...s.tip) } : {}) };
          editable = true;
        } catch { /* чужие данные под тем же ключом */ }
      }
      // Пометки других программ (не штрихи, ссылки и поля): выделить и удалить.
      if (!shape && [1, 3, 4, 5, 6, 7, 8, 9, 13].includes(kind) && P.FPDFAnnot_GetRect(a, box)) {
        const [left, top, right, bottom] = [0, 1, 2, 3].map((j) => M().HEAPF32[(box >> 2) + j]);
        const names: Record<number, Shape['kind']> = { 1: 'comment', 4: 'line', 5: 'rect', 6: 'ellipse' };
        const [u, v] = [toScreen(p, left, top), toScreen(p, right, bottom)];
        shape = { kind: names[kind] ?? 'rect', a: [Math.min(u[0], v[0]), Math.min(u[1], v[1])], b: [Math.max(u[0], v[0]), Math.max(u[1], v[1])], color: '#000000', fill: '#000000', width: 1, text: annotString(a, 'Contents') };
      }
      P.FPDFPage_CloseAnnot(a);
      if (shape) out.push({ k, shape, editable });
    }
    free(box);
    return out;
  },

  inks(i) {
    const p = page(i);
    const out: InkStroke[] = [];
    const box = malloc(12);
    for (let k = 0, n = P.FPDFPage_GetAnnotCount(p); k < n; k++) {
      const a = P.FPDFPage_GetAnnot(p, k);
      if (P.FPDFAnnot_GetSubtype(a) === 15) {
        const width = P.FPDFAnnot_GetBorder(a, box, box + 4, box + 8) ? M().HEAPF32[(box >> 2) + 2] : 1;
        const paths: InkStroke['paths'] = [];
        for (let j = 0, m = P.FPDFAnnot_GetInkListCount(a); j < m; j++) {
          const count = P.FPDFAnnot_GetInkListPath(a, j, 0, 0);
          const buf = malloc(count * 8);
          P.FPDFAnnot_GetInkListPath(a, j, buf, count);
          paths.push(Array.from({ length: count }, (_, q) => toScreen(p, M().HEAPF32[(buf >> 2) + q * 2], M().HEAPF32[(buf >> 2) + q * 2 + 1])));
          free(buf);
        }
        out.push({ k, paths, width: width || 1 });
      }
      P.FPDFPage_CloseAnnot(a);
    }
    free(box);
    return out;
  },

  fields(i) {
    const p = page(i);
    const out: FormField[] = [];
    for (let k = 0, n = P.FPDFPage_GetAnnotCount(p); k < n; k++) {
      const a = P.FPDFPage_GetAnnot(p, k);
      const f = P.FPDFAnnot_GetSubtype(a) === 20 ? readField(a) : null;
      if (f) {
        const r = annotRect(a);
        const [x1, y1] = toScreen(p, r.left, r.top), [x2, y2] = toScreen(p, r.right, r.bottom);
        out.push({ k, ...f, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      }
      P.FPDFPage_CloseAnnot(a);
    }
    return out;
  },

  save() {
    const raw = written(doc!.handle);
    // После вымарывания убираем и то, на что файл больше не ссылается; миниатюры листов и дерево разметки (в нём
    // бывает копия текста) выбрасываем совсем.
    const out = doc!.redacted ? sweep(raw, ['/Thumb', '/PieceInfo', '/StructTreeRoot']) : raw;
    // Круг «сохранить — открыть»: не отдаём файл, который не читается или потерял листы.
    const check = load(out, source!.password);
    const same = check && JSON.stringify(sizes(check.handle)) === JSON.stringify(sizes(doc!.handle));
    if (check) unload(check);
    if (!same) throw new Error('проверка записанного файла не прошла, копия не создана');
    return out;
  },
};

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, method, args } = e.data;
  try {
    await ready;
    if ((method === 'edit' || method === 'replay') && (args[0] as Op[]).some((o) => o.t === 'text' || o.t === 'addtext' || o.t === 'field' || o.t === 'reflow' || o.t === 'ocr' || (o.t === 'restyle' && o.family) || (o.t === 'shape' && o.shape.kind === 'callout'))) await loadFontFiles();
    const result = (api[method] as (...a: unknown[]) => unknown)(...args);
    const move = result instanceof ArrayBuffer ? [result] : result instanceof Uint8Array ? [result.buffer] : (result as { pixels?: Uint8Array })?.pixels ? [(result as { pixels: Uint8Array }).pixels.buffer] : [];
    self.postMessage({ id, result }, { transfer: move as Transferable[] });
  } catch (x) {
    self.postMessage({ id, error: String((x as Error).message ?? x) });
  }
};
