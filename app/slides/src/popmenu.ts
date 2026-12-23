// SPDX-License-Identifier: AGPL-3.0-or-later
// Всплывающее меню программы: под кнопкой ленты и по правому щелчку.

export type MenuItem = { label: string; run: () => void; disabled?: boolean } | '-';

export function popMenu(x: number, y: number, items: MenuItem[]): void {
  document.querySelector('.list-menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'ribbon-menu list-menu';
  menu.setAttribute('role', 'menu');
  for (const it of items) {
    if (it === '-') { menu.append(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.className = 'ribbon-menu-item';
    b.setAttribute('role', 'menuitem');
    b.textContent = it.label;
    b.disabled = !!it.disabled;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.onclick = () => { menu.remove(); it.run(); };
    menu.append(b);
  }
  document.body.append(menu);
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
  const close = (e: Event) => {
    if (e.type === 'mousedown' && menu.contains(e.target as Node)) return;
    if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
    menu.remove();
    removeEventListener('mousedown', close, true);
    removeEventListener('keydown', close, true);
  };
  setTimeout(() => { addEventListener('mousedown', close, true); addEventListener('keydown', close, true); }, 0);
}
