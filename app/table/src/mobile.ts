// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (Android, docs/07-android.md). На ПК все функции отдают то же, что platform.ts.

import { invoke } from '@tauri-apps/api/core';
import { setupCompactChrome } from '../../shared/src/compact-chrome';
import * as platform from '../../shared/src/platform';
import type { FileInfo } from '../../shared/src/platform';

export const isMobile = platform.isTauri && /Android/i.test(navigator.userAgent);

/** Имена файлов по адресам content://: из самого адреса имя не получить. */
const names = new Map<string, string>();

export const fileName = (path: string): string => names.get(path) ?? path.split(/[\\/]/).pop()!;

export async function inspectFile(path: string): Promise<FileInfo> {
  if (!isMobile) return platform.inspectFile(path);
  const info = await invoke<FileInfo>('content_inspect', { path });
  names.set(path, info.name);
  return info;
}

export async function readFile(path: string): Promise<Uint8Array> {
  if (!isMobile) return platform.readFile(path);
  return new Uint8Array(await invoke<ArrayBuffer>('content_read', { path }));
}

export function saveFile(path: string, bytes: Uint8Array, expectedModified: number, force = false): Promise<number> {
  if (!isMobile) return platform.saveFile(path, bytes, expectedModified, force);
  return invoke<number>('content_save', bytes, { headers: { path: encodeURIComponent(path) } });
}

/** Android понимает типы файлов, а не расширения: при открытии показываем все файлы. */
export async function pickOpen(dir?: string): Promise<string | null> {
  if (!isMobile) return platform.pickOpen(dir);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, directory: false, title: 'Открыть книгу' });
  return typeof path === 'string' ? path : null;
}

export async function pickSave(name: string): Promise<string | null> {
  if (!isMobile) return platform.pickSave(name);
  const { save } = await import('@tauri-apps/plugin-dialog');
  const file = fileName(name);
  const mime = /\.xlsm$/i.test(file) ? 'application/vnd.ms-excel.sheet.macroEnabled.12'
    : /\.csv$/i.test(file) ? 'text/csv'
      : /\.json$/i.test(file) ? 'application/json'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return save({ defaultPath: file, filters: [{ name: 'Файл', extensions: [mime] }], title: 'Сохранить как' });
}

/** Отступы под вырез камеры, правила mobile.css, панели в горизонтали, касания по У. Болту, уход в фон. */
export function setupMobile(onHide: () => void): void {
  document.documentElement.classList.add('android');
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onHide(); });
  setupCompactChrome({
    app: 'table', tabs: document.getElementById('tabs')!, ribbon: document.getElementById('ribbon')!,
    statusbar: document.querySelector<HTMLElement>('.statusbar')!, workArea: '#grid, .formula-bar, footer, .titlebar',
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
