// SPDX-License-Identifier: AGPL-3.0-or-later
// Заполнение полей форм прямо на листе: щелчок по тексту открывает ввод, по флажку и переключателю — отмечает,
// по списку — показывает свой список (системный на РЕД ОС 7 встаёт не там). Enter — принять, Esc — отказаться,
// Tab — следующее поле. Значение меняется действием журнала: его можно отменить.

import { placePopup } from '../../shared/src/place';
import { call } from './engine';
import type { FormField, ObjectOp } from './engine-types';

export interface FormHost {
  act(op: ObjectOp): void;
}

export class Forms {
  private popup: HTMLElement | null = null;
  /** Поле, на которое вернуть фокус после перерисовки листа (и открыть ввод, если пришли по Tab). */
  private next: { page: number; k: number; open: boolean } | null = null;

  constructor(private host: FormHost) {
    document.addEventListener('pointerdown', (e) => { if (this.popup && !this.popup.contains(e.target as Node)) this.closeList(); }, true);
  }

  /** Лист нарисован: положить поверх полей прозрачные кнопки. */
  async decorate(page: number, frame: HTMLElement): Promise<void> {
    const list = await call('fields', page);
    // Открытый ввод не трогаем: его содержимое пропало бы.
    if (!frame.isConnected || frame.querySelector('.field-edit')) return;
    frame.querySelector('.field-layer')?.remove();
    if (!list.length) return;
    const layer = document.createElement('div');
    layer.className = 'field-layer';
    for (const f of list) layer.append(this.button(page, f));
    frame.append(layer);
    const n = this.next;
    if (n?.page !== page) return;
    this.next = null;
    const b = layer.querySelector<HTMLElement>(`[data-field="${n.k}"]`);
    b?.focus({ preventScroll: true });
    if (n.open && b?.dataset.typed) b.click();
  }

  reset(): void {
    this.next = null;
    this.closeList();
  }

  private button(page: number, f: FormField): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'field';
    b.dataset.field = String(f.k);
    b.setAttribute('aria-label', f.name);
    b.title = f.name;
    Object.assign(b.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
    const typed = f.kind === 'text' || f.edit;
    if (typed) b.dataset.typed = '1';
    if (f.kind === 'check' || f.kind === 'radio') {
      b.setAttribute('role', f.kind === 'check' ? 'checkbox' : 'radio');
      b.setAttribute('aria-checked', String(f.checked));
    }
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', () => {
      if (typed) this.edit(page, f, b);
      else if (f.kind === 'check' || f.kind === 'radio') { this.next = { page, k: f.k, open: false }; this.host.act({ t: 'field', page, annot: f.k }); }
      else this.openList(page, f, b);
    });
    return b;
  }

  private edit(page: number, f: FormField, b: HTMLButtonElement): void {
    const input = document.createElement(f.multiline ? 'textarea' : 'input');
    input.className = 'field-edit';
    if (input instanceof HTMLInputElement) input.type = f.password ? 'password' : 'text';
    const was = f.value.replace(/\r\n|\r/g, '\n');
    input.value = was;
    input.setAttribute('aria-label', f.name);
    input.style.cssText = b.style.cssText;
    // Поле боком (повёрнутый лист): вводить удобнее по горизонтали.
    const sideways = b.offsetHeight > b.offsetWidth * 2;
    if (sideways) Object.assign(input.style, { width: `${Math.max(200, b.offsetHeight)}px`, height: `${f.multiline ? 80 : 24}px` });
    input.style.fontSize = sideways ? '13px' : `${Math.max(9, Math.min(16, b.offsetHeight * (f.multiline ? 0.3 : 0.65)))}px`;
    let over = false;
    const finish = (keep: boolean) => {
      if (over) return;
      over = true;
      const value = input.value;
      input.remove();
      if (keep && value !== was) this.host.act({ t: 'field', page, annot: f.k, text: value });
    };
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); b.focus(); }
      else if (e.key === 'Enter' && (!f.multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); this.next = { page, k: f.k, open: false }; const same = input.value === was; finish(true); if (same) b.focus(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const all = [...b.parentElement!.querySelectorAll<HTMLElement>('.field')];
        const to = all[(all.indexOf(b) + (e.shiftKey ? all.length - 1 : 1)) % all.length];
        const changed = input.value !== was;
        // После изменения лист перерисуется: фокус перейдёт тогда.
        if (changed) this.next = { page, k: Number(to.dataset.field), open: true };
        finish(true);
        if (!changed) { to.focus(); if (to.dataset.typed) to.click(); }
      }
    });
    b.after(input);
    input.focus({ preventScroll: true });
    input.select();
  }

  private closeList(): void {
    this.popup?.remove();
    this.popup = null;
  }

  private openList(page: number, f: FormField, b: HTMLButtonElement): void {
    this.closeList();
    const list = document.createElement('div');
    list.className = 'sel-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', f.name);
    const chosen = new Set(f.selected);
    f.options.forEach((label, i) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `sel-row${chosen.has(i) ? ' on' : ''}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(chosen.has(i)));
      row.textContent = label;
      row.addEventListener('click', () => {
        if (f.multi && !chosen.delete(i)) chosen.add(i);
        this.closeList();
        this.next = { page, k: f.k, open: false };
        this.host.act({ t: 'field', page, annot: f.k, pick: f.multi ? [...chosen] : [i] });
      });
      list.append(row);
    });
    list.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const rows = [...list.querySelectorAll<HTMLButtonElement>('.sel-row')];
      const i = rows.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') { e.preventDefault(); this.closeList(); b.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
    });
    document.body.append(list);
    this.popup = list;
    const r = b.getBoundingClientRect();
    list.style.minWidth = `${Math.round(r.width)}px`;
    placePopup(list, r);
    (list.querySelector<HTMLElement>('.sel-row.on') ?? list.querySelector<HTMLElement>('.sel-row'))?.focus();
  }
}
