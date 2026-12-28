// SPDX-License-Identifier: AGPL-3.0-or-later
// Правый щелчок: меню программы вместо меню браузера. В окне РЕД ОС 7 у браузерного есть «Назад» и «Обновить», а
// «Обновить» уносит несохранённый документ. В полях ввода — общее меню (input-menu), на ленте — общее меню ленты.

import { run } from '../../shared/src/commands';
import { hideInputMenu, showItemsMenu, textField, type ExtraItem } from '../../shared/src/input-menu';

export interface ContextHost {
  open(): boolean;
  /** Щелчок по миниатюре: выделить этот лист, если он не среди выделенных. */
  pickPage(i: number): void;
  area(): { page: number; rect: { x: number; y: number; w: number; h: number } } | null;
  eraseArea(): void;
  canPaste(): boolean;
  objects(): boolean;
  removeObjects(): void;
  shape(): boolean;
  removeShape(): void;
}

const cmd = (label: string, id: string, arg?: string): ExtraItem => [label, () => run(id, arg)];

function items(host: ContextHost, e: MouseEvent): ExtraItem[] {
  const t = e.target as HTMLElement;
  if (t.closest('#dialog, .backstage, .pdf-backstage')) return [];
  if (!host.open()) return t.closest('#pages, #thumbs') ? [cmd('Открыть…', 'file.open'), cmd('Создать', 'file.new')] : [];
  const thumb = t.closest('.thumb');
  if (thumb) {
    host.pickPage([...thumb.parentElement!.children].indexOf(thumb));
    return [cmd('Повернуть влево', 'page.left'), cmd('Повернуть вправо', 'page.right'), cmd('Лист выше', 'page.up'), cmd('Лист ниже', 'page.down'),
      cmd('Пустой лист', 'page.blank'), cmd('Листы из файла…', 'page.insert'), cmd('Удалить лист', 'page.delete')];
  }
  if (!t.closest('#pages')) return [];
  const out: ExtraItem[] = [];
  const sheet = t.closest<HTMLElement>('.sheet');
  const area = host.area();
  if (area && sheet && Number(sheet.dataset.sheet) === area.page) {
    const r = sheet.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, a = area.rect;
    if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) {
      out.push(cmd('Вырезать', 'edit.cut'), cmd('Копировать', 'edit.copy'), ['Удалить', () => host.eraseArea()], cmd('Вымарать…', 'area.redact'));
    }
  }
  if (host.objects()) out.push(cmd('Изменить текст', 'obj.text'), cmd('Изменить абзац', 'obj.paragraph'), ['Удалить', () => host.removeObjects()]);
  if (host.shape()) out.push(['Удалить фигуру', () => host.removeShape()]);
  if (host.canPaste()) out.push(cmd('Вставить', 'edit.paste'));
  out.push(cmd('Выделить область', 'area.mode'), cmd('Выделить объекты', 'obj.mode'), cmd('Найти…', 'edit.find'));
  return out;
}

export function initContextMenu(host: ContextHost): void {
  // На window: сначала отрабатывают общие меню полей ввода и ленты.
  window.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || textField(e.target)) return;
    e.preventDefault();
    const list = items(host, e);
    if (list.length) showItemsMenu(list, e.clientX, e.clientY); else hideInputMenu();
  });
}
