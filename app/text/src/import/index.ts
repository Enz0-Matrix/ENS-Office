// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие файла любого поддерживаемого формата (ADR-036): определение формата по содержимому, разбор, запасной путь.
// Правило «съедает всё, не падает»: сбой разбора даёт сначала то, что удалось прочесть, потом чистый текст, с предупреждением;
// окно ошибки только когда читать нечего или это формат другой программы.

import { docxMacros, type VbaModule } from '../macro/vbaproject';
import { importDocx, newMeta, type DocMeta } from '../docx';
import type { Node as PMNode } from 'prosemirror-model';
import { crudeDoc, crudeRtf, parasToDoc, salvageDocx, salvageOdt, type Para } from './crude';
import { FORMAT_NAMES, sniff, type Format } from './sniff';
import { importOdt } from './odt';
import { importRtf } from './rtf';
import { importDoc } from './doc';
import { decodeText, htmlToDoc, mdToHtml, txtToDoc } from './text';

export { sniff, FORMAT_NAMES, type Format };

export interface Opened {
  doc: PMNode;
  meta: DocMeta;
  /** Модули VBA из .docm/.dotm. */
  macros?: VbaModule[];
  /** Журнал версий из docx (только у настоящего docx). */
  history?: string;
  format: Format;
  /** Файл прочитан из другого формата или спасён: исходный файл нельзя считать «этим же документом», сохранение только «Сохранить как .docx». */
  converted: boolean;
  /** Сообщения для пользователя при открытии: что сделано и что не перенесено (отдельно от meta.lossy, которая блокирует перезапись исходника). */
  notes: string[];
}

/** Расширения для окна выбора файла. */
export const OPEN_EXTENSIONS = ['docx', 'docm', 'dotx', 'dotm', 'odt', 'doc', 'rtf', 'txt', 'md', 'markdown', 'html', 'htm'];

const OTHER_APP: Partial<Record<Format, string>> = {
  xlsx: 'Книги Excel открывает ENS-Table.', xls: 'Книги Excel открывает ENS-Table.', ods: 'Таблицы OpenDocument открывает ENS-Table.',
  pptx: 'Презентации открывает ENS-Slides.', ppt: 'Презентации открывает ENS-Slides.', odp: 'Презентации открывает ENS-Slides.',
  pdf: 'PDF этой программой не открывается.',
};

const short = (e: unknown) => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 160);

function withParas(paras: Para[], format: Format, notes: string[]): Opened {
  const meta = newMeta();
  return { doc: parasToDoc(paras), meta, format, converted: true, notes };
}

/** Открыть байты файла. Бросает ошибку только если читать нечего (пустой файл, формат другой программы, бинарный мусор). */
export function openAny(bytes: Uint8Array, fileName = ''): Opened {
  const format = sniff(bytes, fileName);
  const label = FORMAT_NAMES[format];
  if (format === 'empty') throw new Error('Файл пустой.');
  if (OTHER_APP[format] !== undefined) throw new Error(`Это ${label}. ${OTHER_APP[format]}`);

  if (format === 'docx') {
    try {
      const r = importDocx(bytes);
      const macros = docxMacros(bytes);
      const ext = /\.(docx|docm|dotm|dotx)$/i.exec(fileName)?.[1].toLowerCase();
      // Обычным .docx в этот файл писать нельзя: шаблон, макросы под чужим расширением или слишком большой проект.
      const converted = ext === 'dotm' || ext === 'dotx' || (!!macros && ext !== 'docm') || (ext === 'docm' && !!macros && !r.meta.macros);
      const notes: string[] = [];
      if (converted) {
        const what = macros ? 'Файл с макросами' : ext === 'docm' ? 'Файл .docm' : 'Шаблон Word';
        const keep = !macros ? 'сохранить можно как .docx.' : r.meta.macros ? 'сохранить вместе с макросами можно как .docm.' : 'сохранить можно как .docx. Макросы слишком велики и остаются только в исходном файле.';
        notes.push(`${what} открыт как новый документ: исходный файл не изменён, ${keep}`);
      }
      if (macros?.error) notes.push(`Прочитать макросы не удалось: ${macros.error}.${r.meta.macros ? ' В файле .docm они сохранятся без изменений.' : ''}`);
      return { doc: r.doc, meta: r.meta, history: r.history, format, converted, notes, macros: macros?.modules };
    } catch (e) {
      const paras = salvageDocx(bytes);
      if (paras) return withParas(paras, format, [`Файл повреждён или нестандартный (${short(e)}). Открыт только текст: ${paras.length} абзацев; оформление, таблицы и картинки не восстановлены. Исходный файл не изменён.`]);
      return fallbackText(bytes, format, `Файл .docx не читается (${short(e)})`);
    }
  }
  if (format === 'odt') {
    try {
      const r = importOdt(bytes);
      return { doc: r.doc, meta: r.meta, format, converted: true, notes: [`Документ OpenDocument (.odt) преобразован в документ ENS-Text; исходный файл не изменён, сохранить можно как .docx.${r.lossy.length ? ` Не перенесено: ${r.lossy.join('; ')}.` : ''}`] };
    } catch (e) {
      const paras = salvageOdt(bytes);
      if (paras) return withParas(paras, format, [`Файл .odt повреждён или нестандартный (${short(e)}). Открыт только текст и заголовки: ${paras.length} абзацев; оформление, таблицы и картинки не восстановлены. Исходный файл не изменён.`]);
      return fallbackText(bytes, format, 'Не удалось прочесть содержимое .odt');
    }
  }
  if (format === 'rtf') {
    try {
      const r = importRtf(bytes);
      if (r.doc.textContent.trim() || r.doc.childCount > 1) return { doc: r.doc, meta: r.meta, format, converted: true, notes: [`Документ RTF преобразован в документ ENS-Text; исходный файл не изменён, сохранить можно как .docx.${r.lossy.length ? ` Не перенесено: ${r.lossy.join('; ')}.` : ''}`] };
    } catch { /* запасной путь ниже */ }
    const paras = crudeRtf(bytes);
    if (paras.some((p) => p.text.trim())) return withParas(paras, format, ['Файл RTF повреждён или нестандартный: открыт только текст, без оформления, таблиц и картинок. Исходный файл не изменён.']);
    return fallbackText(bytes, format, 'В RTF не найден текст');
  }
  if (format === 'doc') {
    try {
      const r = importDoc(bytes);
      return { doc: r.doc, meta: r.meta, format, converted: true, notes: [`Документ Word 97–2003 (.doc) преобразован в документ ENS-Text; исходный файл не изменён, сохранить можно как .docx.${r.lossy.length ? ` Не перенесено: ${r.lossy.join('; ')}.` : ''}`] };
    } catch (e) {
      if (/парол/.test(String((e as Error).message))) throw e;
      const paras = crudeDoc(bytes);
      if (paras.length) return withParas(paras, format, [`Файл .doc повреждён или нестандартный (${short(e)}): найден только текст, без оформления, таблиц и картинок; возможны лишние обрывки. Проверьте результат. Исходный файл не изменён.`]);
      throw new Error('В файле .doc не найден текст.');
    }
  }
  if (format === 'html') {
    const { text, encoding } = decodeText(bytes);
    try {
      const { doc, lossy } = htmlToDoc(text);
      return { doc, meta: newMeta(), format, converted: true, notes: [`Страница HTML преобразована в документ${encoding !== 'UTF-8' ? ` (кодировка ${encoding})` : ''}.${lossy.length ? ` Не перенесено: ${lossy.join('; ')}.` : ''}`] };
    } catch (e) {
      return withParas(text.replace(/<[^>]+>/g, ' ').split(/\r?\n/).map((t) => ({ text: t.replace(/\s+/g, ' ').trim() })), format, [`Разбор HTML не удался (${short(e)}), открыт текст без оформления.`]);
    }
  }
  if (format === 'md') {
    const { text, encoding } = decodeText(bytes);
    const { doc, lossy } = htmlToDoc(mdToHtml(text));
    return { doc, meta: newMeta(), format, converted: true, notes: [`Текст Markdown преобразован в документ${encoding !== 'UTF-8' ? ` (кодировка ${encoding})` : ''}.${lossy.length ? ` Не перенесено: ${lossy.join('; ')}.` : ''}`] };
  }
  if (format === 'txt') {
    const { text, encoding } = decodeText(bytes);
    return { doc: txtToDoc(text), meta: newMeta(), format, converted: true, notes: [`Простой текст открыт как документ (кодировка ${encoding}). Оформления в файле нет; сохранить можно как .docx.`] };
  }
  // zip неизвестного содержимого, бинарные данные
  return fallbackText(bytes, format, `Формат файла не распознан (${label})`);
}

/** Последняя попытка: все читаемые строки файла как текст; если их почти нет, ошибка. */
function fallbackText(bytes: Uint8Array, format: Format, why: string): Opened {
  const { text } = decodeText(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
  const clean = text.replace(/[^\S\n\t]+/g, ' ');
  const letters = (clean.match(/[A-Za-zА-Яа-яЁё]/g) ?? []).length;
  if (clean.length < 20 || letters / clean.length < 0.5) throw new Error(`${why}, текста в файле не найдено.`);
  return { doc: txtToDoc(clean), meta: newMeta(), format, converted: true, notes: [`${why}. Открыто всё, что похоже на текст; оформления нет. Исходный файл не изменён.`] };
}
