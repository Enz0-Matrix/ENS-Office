// SPDX-License-Identifier: AGPL-3.0-or-later
// «Папки для бесед»: какие папки загружать вместе с «Входящими» и «Отправленными», отдельно для каждого ящика.
import type { Folder } from './backend';
import { folderTitle, sortFolders } from './folders-ui';

const KEY = 'ens-dialog.sync';
const all = (): Record<string, string[]> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
export const loadSync = (account: string): string[] => all()[account] ?? [];
export function saveSync(account: string, paths: string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...all(), [account]: paths })); } catch { /* действуют до закрытия */ }
}
/** «Входящие» и «Отправленные» загружаются всегда. */
export const always = (f: Folder): boolean => f.special === 'inbox' || f.special === 'sent';

export function syncDialog(folders: Folder[], chosen: string[], apply: (paths: string[]) => void): void {
  if (document.querySelector('.dlg-sync')) return;
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = '<form class="dlg-form dlg-sync" role="dialog" aria-label="Папки для бесед"><h2>Папки для бесед</h2><p class="dlg-hint">Письма отмеченных папок загружаются сразу и входят в беседы. Чем больше папок, тем дольше загрузка.</p><div class="dlg-sync-list"></div><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Отмена</button><button type="submit" class="dlg-btn primary">Сохранить</button></div></form>';
  const list = box.querySelector('.dlg-sync-list')!;
  for (const f of sortFolders(folders)) {
    const row = document.createElement('label');
    row.className = 'dlg-inline';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.value = f.path;
    c.checked = always(f) || chosen.includes(f.path);
    c.disabled = always(f);
    row.append(c, f.special ? folderTitle(f) : f.name);
    list.append(row);
  }
  const close = () => box.remove();
  box.querySelector<HTMLElement>('[data-f="close"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  box.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault();
    const paths = [...list.querySelectorAll<HTMLInputElement>('input:checked:not(:disabled)')].map((c) => c.value);
    close();
    apply(paths);
  };
  document.body.append(box);
  box.querySelector<HTMLElement>('[data-f="close"]')!.focus();
}
