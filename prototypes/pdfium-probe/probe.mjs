// SPDX-License-Identifier: AGPL-3.0-or-later
import { init } from '@embedpdf/pdfium';
import fs from 'node:fs';
const wasmBinary = fs.readFileSync('node_modules/@embedpdf/pdfium/dist/pdfium.wasm');
const P = await init({ wasmBinary }); P.PDFiumExt_Init();
const M = P.pdfium, mal = (n) => M.wasmExports.malloc(n);
const bytes = (u8) => { const p = mal(u8.length); M.HEAPU8.set(u8, p); return p; };
const wstr = (s) => { const p = mal((s.length + 1) * 2); M.stringToUTF16(s, p, (s.length + 1) * 2); return p; };
const open = (f) => { const b = fs.readFileSync(f); return P.FPDF_LoadMemDocument(bytes(b), b.length, ''); };
const save = (doc, f) => { const w = P.PDFiumExt_OpenFileWriter(); P.PDFiumExt_SaveAsCopy(doc, w);
  const n = P.PDFiumExt_GetFileWriterSize(w), p = mal(n); P.PDFiumExt_GetFileWriterData(w, p, n); fs.writeFileSync(f, M.HEAPU8.slice(p, p + n)); P.PDFiumExt_CloseFileWriter(w); return n; };
const textOf = (o, tp) => { const n = P.FPDFTextObj_GetText(o, tp, 0, 0); const p = mal(n + 2); P.FPDFTextObj_GetText(o, tp, p, n); return M.UTF16ToString(p); };
const objs = (page) => { const tp = P.FPDFText_LoadPage(page); return Array.from({ length: P.FPDFPage_CountObjects(page) }, (_, i) => { const o = P.FPDFPage_GetObject(page, i); const t = P.FPDFPageObj_GetType(o); return { o, t, text: t === 1 ? textOf(o, tp) : '' }; }); };
const info = (o) => { const f = P.FPDFTextObj_GetFont(o); const p = mal(128); P.FPDFFont_GetBaseFontName(f, p, 128); return { font: M.UTF8ToString(p), embedded: P.FPDFFont_GetIsEmbedded(f) }; };

let d = open('lo.pdf'), pg = P.FPDF_LoadPage(d, 0);
let list = objs(pg);
console.log('объектов', list.length); for (const x of list) console.log(' ', x.t, JSON.stringify(x.text), x.t === 1 ? JSON.stringify(info(x.o)) : '');
const t = list.filter((x) => x.t === 1);
// A: SetText буквами из подмножества; B: буквами, которых в нём нет
console.log('A', P.FPDFText_SetText(t[0].o, wstr('Договор 51')), 'B', P.FPDFText_SetText(t[1].o, wstr('Щука жёлтая ЭЮЯ Zqx')));
// C: новый объект со своим встроенным шрифтом (CID)
const ttf = fs.readFileSync('/usr/share/fonts/truetype/crosextra/Carlito-Regular.ttf');
const font = P.FPDFText_LoadFont(d, bytes(ttf), ttf.length, 2, true);
const nt = P.FPDFPageObj_CreateTextObj(d, font, 14); P.FPDFText_SetText(nt, wstr('Новая строка: Щётка, объём №5')); P.FPDFPageObj_Transform(nt, 1, 0, 0, 1, 72, 300); P.FPDFPage_InsertObject(pg, nt);
// D: переместить и удалить объект
P.FPDFPageObj_Transform(t[t.length - 1].o, 1, 0, 0, 1, 100, -50);
console.log('gen', P.FPDFPage_GenerateContent(pg));
console.log('size', fs.statSync('lo.pdf').size, '->', save(d, 'lo-out.pdf'));

d = open('std.pdf');
const before = P.FPDF_GetPageCount(d);
const nd = P.FPDF_CreateNewDocument(); 
P.FPDFPage_New(d, 2, 300, 300);
const idx = bytes(new Uint8Array(new Int32Array([2]).buffer)); console.log('move', P.FPDF_MovePages(d, idx, 1, 0));
pg = P.FPDF_LoadPage(d, 1); P.FPDFPage_SetRotation(pg, 1);
// чернила: у аннотации Ink одна толщина на весь штрих, нажим придётся рисовать своим видом
const an = P.FPDFPage_CreateAnnot(pg, 15); const pts = new Float32Array([10,10,50,60,90,20]); P.FPDFAnnot_SetRect(an, bytes(new Uint8Array(new Float32Array([0,100,100,0]).buffer))); P.FPDFAnnot_SetColor(an, 0, 255,0,0,255); P.FPDFAnnot_SetBorder(an,0,0,3);
console.log('ink', P.FPDFAnnot_AddInkStroke(an, bytes(new Uint8Array(pts.buffer)), 3), 'pages', before, '->', P.FPDF_GetPageCount(d));
P.FPDFPage_Delete(d, 0);
save(d, 'std-out.pdf');
