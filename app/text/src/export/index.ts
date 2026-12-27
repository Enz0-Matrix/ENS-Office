// SPDX-License-Identifier: AGPL-3.0-or-later
// «Сохранить как» в разные форматы (ADR-036): реестр писателей, список того, что формат не сохраняет, и окно выбора.
// Рабочий формат остаётся .docx; odt, rtf и pdf это экспорт: документ после него не считается сохранённым и не привязывается к файлу.

import type { Node as PMNode } from 'prosemirror-model';
import type { DocMeta } from '../docx';

export type ExportFormat = 'docx' | 'docm' | 'odt' | 'rtf' | 'pdf';

export interface Exporter {
  format: Exclude<ExportFormat, 'docx' | 'docm' | 'pdf'>;
  /** Собрать файл. Бросает ошибку, если собрать нельзя; документ при этом не меняется. */
  build(doc: PMNode, meta: DocMeta, name: string): Uint8Array;
  /** Что этот формат не сохраняет, по возможностям документа (список строк для окна). */
  losses(f: Features): string[];
}

export const FORMAT_INFO: Record<ExportFormat, { label: string; ext: string; mime: string; hint: string }> = {
  docx: { label: 'Документ Word (.docx)', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', hint: 'Рабочий формат программы: сохраняет всё.' },
  docm: { label: 'Документ Word с макросами (.docm)', ext: 'docm', mime: 'application/vnd.ms-word.document.macroEnabled.12', hint: 'Всё, что и .docx, плюс макросы документа.' },
  odt: { label: 'Документ OpenDocument (.odt)', ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', hint: 'Для LibreOffice, Р7-Офис и других программ. Документ в программе останется в .docx.' },
  rtf: { label: 'Текст с форматированием (.rtf)', ext: 'rtf', mime: 'application/rtf', hint: 'Простой обменный формат для старых программ. Документ в программе останется в .docx.' },
  pdf: { label: 'PDF (через печать)', ext: 'pdf', mime: 'application/pdf', hint: 'Откроется системная печать: выберите принтер «Сохранить как PDF» (Chromium и WebView2 это умеют). Файл пишет система, вид страниц тот же, что при печати.' },
};

const registry = new Map<Exporter['format'], Exporter>();
export const registerExporter = (e: Exporter): void => { registry.set(e.format, e); };
export const exporterFor = (f: ExportFormat): Exporter | undefined => (f === 'odt' || f === 'rtf' ? registry.get(f) : undefined);
/** Форматы, доступные в окне: docx и pdf всегда, odt и rtf когда писатель подключён. */
export const availableFormats = (macros = false): ExportFormat[] => [...(macros ? (['docm'] as const) : []), 'docx', ...(registry.has('odt') ? (['odt'] as const) : []), ...(registry.has('rtf') ? (['rtf'] as const) : []), 'pdf'];

/** Что есть в документе (для списка «не сохраняется»). */
export interface Features {
  comments: number; revisions: number; frames: number; math: number; toc: number; floatImages: number; editableObjects: number;
  formulaCells: number; footnotes: number; sectionBreaks: number; watermark: boolean; columns: boolean; bookmarks: number; fields: number;
  flags: number; citations: number; images: number; tables: number;
}

export function scanFeatures(doc: PMNode, meta: DocMeta): Features {
  const f: Features = { comments: 0, revisions: 0, frames: 0, math: 0, toc: 0, floatImages: 0, editableObjects: 0, formulaCells: 0, footnotes: 0, sectionBreaks: 0, watermark: !!meta.watermark, columns: !!(meta.page.cols && meta.page.cols > 1), bookmarks: 0, fields: 0, flags: 0, citations: 0, images: 0, tables: 0 };
  doc.descendants((n) => {
    switch (n.type.name) {
      case 'frame': f.frames++; break;
      case 'math': f.math++; break;
      case 'toc': f.toc++; break;
      case 'footnote': f.footnotes++; break;
      case 'section_break': f.sectionBreaks++; break;
      case 'bookmark': f.bookmarks++; break;
      case 'field': f.fields++; break;
      case 'cite': case 'biblio': f.citations++; break;
      case 'table': f.tables++; break;
      case 'image': f.images++; if (n.attrs.float) f.floatImages++; if (n.attrs.shape || n.attrs.diagram || n.attrs.fx) f.editableObjects++; break;
      case 'table_cell': if (n.attrs.formula) f.formulaCells++; break;
      default: break;
    }
    if (n.attrs && (n.attrs as { flag?: string }).flag) f.flags++;
    if (n.attrs && ((n.attrs as { rev?: unknown }).rev || (n.attrs as { fmtRev?: unknown }).fmtRev)) f.revisions++;
    for (const m of n.marks) { if (m.type.name === 'comment') f.comments++; if (m.type.name === 'ins' || m.type.name === 'del' || m.type.name === 'fmtRev') f.revisions++; }
  });
  return f;
}

/** Общие потери формата, которого у нас нет в docx: всё, что не пишется ни одним из экспортёров. */
export function exportLosses(format: ExportFormat, doc: PMNode, meta: DocMeta): string[] {
  if (format === 'docm') return [];
  const macros = meta.macros ? ['макросы VBA'] : [];
  if (format === 'docx') return macros;
  const f = scanFeatures(doc, meta);
  if (format === 'pdf') return ['PDF пишет система: редактировать его в ENS-Text нельзя; метки на полях и примечания в печать не попадают.'];
  const e = exporterFor(format);
  return e ? [...macros, ...e.losses(f)] : macros;
}
