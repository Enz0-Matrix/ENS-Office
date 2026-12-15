// SPDX-License-Identifier: AGPL-3.0-or-later
// Свой выпадающий список вместо системного окна <select> (на РЕД ОС 7 и в Windows его положение и вид задаёт ОС
// и «съезжает» при масштабе экрана и в маленьком окне). Сам <select> остаётся источником значения и команд.
import { placePopup } from './place';

let box: HTMLDivElement | null = null;
let owner: HTMLSelectElement | null = null;

export function closeSelectList(): void {
  box?.remove();
  box = null;
  owner?.setAttribute('aria-expanded', 'false');
  owner = null;
}

export function openSelectList(sel: HTMLSelectElement): void {
  const reopen = owner === sel;
  closeSelectList();
  if (reopen) return;
  const list = document.createElement('div');
  list.className = 'sel-list';
  list.setAttribute('role', 'listbox');
  const opts = [...sel.options];
  for (const o of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `sel-row${o.value === sel.value ? ' on' : ''}`;
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(o.value === sel.value));
    b.textContent = o.textContent;
    b.dataset.value = o.value;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      sel.value = o.value;
      closeSelectList();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    list.append(b);
  }
  document.body.append(list);
  box = list;
  owner = sel;
  sel.setAttribute('aria-expanded', 'true');
  const r = sel.getBoundingClientRect();
  list.style.minWidth = `${Math.round(r.width)}px`;
  placePopup(list, r);
  list.querySelector<HTMLElement>('.sel-row.on')?.scrollIntoView({ block: 'nearest' });
  list.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll<HTMLButtonElement>('.sel-row')];
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); closeSelectList(); sel.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
  });
  (list.querySelector<HTMLElement>('.sel-row.on') ?? list.querySelector<HTMLElement>('.sel-row'))?.focus();
}

/** Заменить системное окно списка на своё. */
export function ownSelectList(sel: HTMLSelectElement): void {
  sel.setAttribute('aria-haspopup', 'listbox');
  sel.addEventListener('mousedown', (e) => { e.preventDefault(); sel.focus(); openSelectList(sel); });
  sel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); openSelectList(sel); }
  });
}

document.addEventListener('mousedown', (e) => {
  if (box && !box.contains(e.target as Node) && e.target !== owner) closeSelectList();
}, true);
window.addEventListener('resize', closeSelectList);
