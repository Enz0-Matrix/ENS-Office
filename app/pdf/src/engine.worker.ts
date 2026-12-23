// SPDX-License-Identifier: AGPL-3.0-or-later
// Движок ENS-PDF: PDFium (WASM) в отдельном потоке, чтобы большие файлы не подвешивали окно (ADR-042).
// Все обращения к памяти WASM — только здесь; наружу уходят обычные объекты.

import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import type { Api, DocInfo, Op, Rect, Request } from './engine-types';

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

interface Doc { handle: number; data: number; formInfo: number; form: number; pages: Map<number, number> }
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

const info = (): DocInfo => ({ sizes: sizes(doc!.handle), signatures: Math.max(0, P.FPDF_GetSignatureCount(doc!.handle)), xfa: P.FPDF_GetFormType(doc!.handle) >= 2 });

/** Заменить открытый документ. */
function show(next: { handle: number; data: number }): void {
  close();
  const formInfo = P.PDFiumExt_OpenFormFillInfo();
  doc = { ...next, formInfo, form: P.PDFiumExt_InitFormFillEnvironment(next.handle, formInfo), pages: new Map() };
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
    case 'rotate':
      for (const i of op.pages) { const p = page(i); P.FPDFPage_SetRotation(p, (P.FPDFPage_GetRotation(p) + op.by) % 4); }
      closePages(); // открытая страница помнит прежний поворот
      break;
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
      return M().HEAPU8.slice(at, at + width * height * 4).buffer;
    } finally {
      P.FPDFBitmap_Destroy(bitmap);
    }
  },

  /** Все вхождения строки на странице: прямоугольники в долях страницы (0…1), без учёта регистра. */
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

  save() {
    const writer = P.PDFiumExt_OpenFileWriter();
    try {
      if (!P.PDFiumExt_SaveAsCopy(doc!.handle, writer)) throw new Error('не удалось записать PDF');
      const n = P.PDFiumExt_GetFileWriterSize(writer);
      const at = malloc(n);
      P.PDFiumExt_GetFileWriterData(writer, at, n);
      const out = M().HEAPU8.slice(at, at + n);
      free(at);
      // Круг «сохранить — открыть»: не отдаём файл, который не читается или потерял листы.
      const check = load(out, source!.password);
      const same = check && JSON.stringify(sizes(check.handle)) === JSON.stringify(sizes(doc!.handle));
      if (check) unload(check);
      if (!same) throw new Error('проверка записанного файла не прошла, копия не создана');
      return out;
    } finally {
      P.PDFiumExt_CloseFileWriter(writer);
    }
  },
};

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, method, args } = e.data;
  try {
    await ready;
    const result = (api[method] as (...a: unknown[]) => unknown)(...args);
    const move = result instanceof ArrayBuffer ? [result] : result instanceof Uint8Array ? [result.buffer] : [];
    self.postMessage({ id, result }, { transfer: move as Transferable[] });
  } catch (x) {
    self.postMessage({ id, error: String((x as Error).message ?? x) });
  }
};
