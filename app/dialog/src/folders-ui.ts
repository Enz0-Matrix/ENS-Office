// SPDX-License-Identifier: AGPL-3.0-or-later
// Список папок ящика: Входящие, Черновики, Отправленные и др. по ролям, затем свои; вложенные с отступом; счётчики непрочитанных.
import type { Folder } from './backend';

const ROLE_NAME: Record<string, string> = { inbox: 'Входящие', drafts: 'Черновики', sent: 'Отправленные', archive: 'Архив', junk: 'Спам', trash: 'Корзина' };
const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash'];

/** Название папки для показа: у стандартных папок русское по роли, у своих имя как на сервере без родителя. */
export function folderTitle(f: Folder): string {
  if (f.special && ROLE_NAME[f.special]) return ROLE_NAME[f.special];
  const parts = f.delim ? f.name.split(f.delim) : [f.name];
  return parts[parts.length - 1] || f.name;
}

/** Глубина вложенности (0 у верхнего уровня). */
export const folderDepth = (f: Folder): number => (f.delim && !f.special ? Math.max(0, f.name.split(f.delim).length - 1) : 0);

/** Порядок: стандартные по ролям, затем остальные по имени (так вложенные идут сразу за родителем). */
export function sortFolders(list: Folder[]): Folder[] {
  const rank = (f: Folder) => { const i = f.special ? ROLE_ORDER.indexOf(f.special) : -1; return i < 0 ? 100 : i; };
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ru'));
}

export function renderFolders(box: HTMLElement, folders: Folder[], current: string, onSelect: (f: Folder) => void): void {
  box.replaceChildren(...sortFolders(folders).map((f) => {
    const b = document.createElement('button');
    b.className = `dlg-folder${f.path === current ? ' on' : ''}`;
    b.dataset.path = f.path;
    b.title = f.name;
    b.style.paddingLeft = `${12 + folderDepth(f) * 14}px`;
    const n = document.createElement('span'); n.className = 'dlg-folder-name'; n.textContent = folderTitle(f);
    b.append(n);
    if (f.unseen) { const u = document.createElement('i'); u.className = 'dlg-unread'; u.textContent = String(f.unseen); b.append(u); }
    b.onclick = () => onSelect(f);
    return b;
  }));
}
