// SPDX-License-Identifier: AGPL-3.0-or-later
// «Сохранить как рисунок»: картинка из документа записывается отдельным файлом. Общий код для всех редакторов:
// разбор адреса data:, имя по умолчанию, расширение по типу, окно «Сохранить как» (в программе для компьютера)
// или скачивание (в браузере). Только Chromium 128.

import { isDesktop, pickSave, saveFile } from './platform';

export type ImageExt = 'png' | 'jpg' | 'gif' | 'webp' | 'svg' | 'bmp';

export interface ImageFile {
  bytes: Uint8Array;
  mime: string;
  ext: ImageExt;
}

const BY_MIME: Record<string, ImageExt> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
};
const MIME_OF: Record<ImageExt, string> = {
  png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
};

/** Разобрать адрес картинки вида `data:image/png;base64,...`. Другие адреса (сеть, blob) не разбираются: null. */
export function parseImageSrc(src: string): ImageFile | null {
  const m = /^data:([^;,]+)((?:;[^;,]+)*?),(.*)$/s.exec(src);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = BY_MIME[mime];
  if (!ext) return null;
  const base64 = /;base64/i.test(m[2]);
  try {
    if (base64) {
      const bin = atob(m[3].replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { bytes, mime: MIME_OF[ext], ext };
    }
    return { bytes: new TextEncoder().encode(decodeURIComponent(m[3])), mime: MIME_OF[ext], ext };
  } catch {
    return null;
  }
}

/** Имя файла по умолчанию: из подписи рисунка (alt) без запрещённых в именах знаков, иначе «Рисунок». */
export function defaultImageName(alt: string | null | undefined, ext: ImageExt, fallback = 'Рисунок'): string {
  const base = String(alt ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim();
  return `${base || fallback}.${ext}`;
}

export type SaveImageResult = 'saved' | 'cancelled' | 'unsupported';

/**
 * Записать картинку отдельным файлом. В программе для компьютера открывается окно «Сохранить как» (замена файла
 * подтверждается самим окном системы), в браузере файл скачивается. `unsupported`: адрес картинки не data:.
 */
export async function saveImageAs(src: string, opts: { alt?: string | null; name?: string } = {}): Promise<SaveImageResult> {
  const file = parseImageSrc(src);
  if (!file) return 'unsupported';
  const name = opts.name ?? defaultImageName(opts.alt, file.ext);
  if (isDesktop) {
    const path = await pickSave(name);
    if (!path) return 'cancelled';
    await saveFile(path, file.bytes, 0, true);
    return 'saved';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mime }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'saved';
}
