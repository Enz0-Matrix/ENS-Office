// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (Android, docs/07-android.md), общий слой редакторов. На ПК все функции отдают то же, что platform.ts.

import { invoke } from '@tauri-apps/api/core';
import { setupCompactChrome, type CompactChromeOptions } from './compact-chrome';
import * as platform from './platform';
import type { FileInfo } from './platform';
import './mobile.css';

export const isMobile = platform.isTauri && /Android/i.test(navigator.userAgent);

/** Файл из системного окна Android. Обычные пути (копии в папке программы) читает и пишет platform.ts. */
const isContent = (path: string) => isMobile && path.startsWith('content://');

/** Имена файлов по адресам content://: из самого адреса имя не получить. */
const names = new Map<string, string>();

export const fileName = (path: string): string => names.get(path) ?? path.split(/[\\/]/).pop()!;

export async function inspectFile(path: string): Promise<FileInfo> {
  if (!isContent(path)) return platform.inspectFile(path);
  const info = await invoke<FileInfo>('content_inspect', { path });
  names.set(path, info.name);
  return info;
}

export async function readFile(path: string): Promise<Uint8Array> {
  if (!isContent(path)) return platform.readFile(path);
  return new Uint8Array(await invoke<ArrayBuffer>('content_read', { path }));
}

export function saveFile(path: string, bytes: Uint8Array, expectedModified: number, force = false): Promise<number> {
  if (!isContent(path)) return platform.saveFile(path, bytes, expectedModified, force);
  return invoke<number>('content_save', bytes, { headers: { path: encodeURIComponent(path) } });
}

const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  csv: 'text/csv',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  pdf: 'application/pdf',
  eml: 'message/rfc822',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip',
};

/** Android понимает типы файлов, а не расширения: при открытии показываем все файлы. */
export async function pickOpen(dir?: string, title = 'Открыть книгу'): Promise<string | null> {
  if (!isMobile) return platform.pickOpen(dir);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, directory: false, title });
  return typeof path === 'string' ? path : null;
}

export async function pickSave(name: string): Promise<string | null> {
  if (!isMobile) return platform.pickSave(name);
  const { save } = await import('@tauri-apps/plugin-dialog');
  const file = fileName(name);
  const mime = MIME[/\.([a-z]+)$/i.exec(file)?.[1].toLowerCase() ?? ''] ?? 'application/octet-stream';
  return save({ defaultPath: file, filters: [{ name: 'Файл', extensions: [mime] }], title: 'Сохранить как' });
}

export interface MobileOptions extends Pick<CompactChromeOptions, 'app' | 'workArea'> {
  /** Уход приложения в фон: записать всё для восстановления. */
  onHide: () => void;
}

/** Отступы под вырез камеры, правила mobile.css, панели в горизонтали, касания по У. Болту, уход в фон. */
export function setupMobile({ onHide, ...chrome }: MobileOptions): void {
  document.documentElement.classList.add('android');
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onHide(); });
  setupCompactChrome({
    ...chrome, tabs: document.getElementById('tabs')!, ribbon: document.getElementById('ribbon')!,
    statusbar: document.querySelector<HTMLElement>('.statusbar')!,
  });
  // Палец при касании дрожит: до 10 px это не перетаскивание, иначе Болт «убегает».
  let start: { x: number; y: number } | null = null;
  window.addEventListener('pointerdown', (e) => {
    start = (e.target as Element).closest?.('.bolt-body') ? { x: e.clientX, y: e.clientY } : null;
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10) e.stopPropagation();
    else start = null;
  }, true);
  window.addEventListener('pointerup', () => (start = null), true);
}
