// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: окно формы VBA. Рисует состояние `FormObj` и передаёт действия пользователя исполнителю.
// Окно не пересоздаётся между событиями, поэтому фокус и щелчки не теряются.

import type { ControlObj, FormEvent, FormObj } from '../../shared/src/vba/userform';

/** Системные цвета Windows, которыми пользуются формы. */
const SYSTEM: Record<number, string> = { 5: '#ffffff', 8: '#000000', 15: '#f0f0f0', 18: '#000000', 17: '#6d6d6d' };
const color = (c: string | undefined, fallback: string): string => (!c ? fallback : c.startsWith('system:') ? SYSTEM[Number(c.slice(7))] ?? fallback : c);
const LOC = { decimal: ',' };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};

/** Строка списка: столбцы выровнены по ширинам пробелами, столбцы нулевой ширины служебные. */
function columns(c: ControlObj, row: string[]): string {
  return row.map((text, i) => {
    const width = c.columnWidths[i];
    if (width === 0) return '';
    // Пробел около четверти кегля: столько их нужно, чтобы следующий столбец начался вовремя.
    if (!width || width < 0) return `${text}    `;
    const size = c.font?.size ?? 8;
    return text + '\u00a0'.repeat(Math.max(1, Math.round((width - measure(text, size)) / (size * 0.28))));
  }).join('');
}

const ruler = document.createElement('canvas').getContext('2d');
/** Ширина текста в пунктах. */
function measure(text: string, size: number): number {
  if (!ruler) return text.length * size * 0.55;
  ruler.font = `${size}pt Tahoma, sans-serif`;
  return ruler.measureText(text).width * 0.75;
}

/** Картинка фоном: как есть (по центру), растянутая или вписанная. */
const ALIGN = ['left top', 'right top', 'center', 'left bottom', 'right bottom'];

function picture(target: HTMLElement, url: string, mode: number | undefined, align: number | undefined): void {
  Object.assign(target.style, {
    backgroundImage: `url("${url}")`, backgroundRepeat: 'no-repeat', backgroundPosition: ALIGN[align ?? 2] ?? 'center',
    backgroundSize: mode === 1 ? '100% 100%' : mode === 3 ? 'contain' : 'auto',
  });
}

export class FormView {
  readonly element: HTMLElement;
  private form: FormObj;
  private queue: FormEvent[] = [];
  private waiting: ((e: FormEvent) => void) | null = null;
  private updates: (() => void)[] = [];
  private static lists = 0;

  constructor(form: FormObj) {
    this.form = form;
    const box = el('div', 'vba-form');
    box.dataset.form = form.def.name;
    const title = el('div', 'vba-form-title');
    const caption = el('span');
    const close = el('button', 'vba-form-close', '✕');
    close.type = 'button';
    close.title = 'Закрыть';
    close.addEventListener('click', () => this.emit({ control: '', event: 'close' }));
    title.append(caption, close);
    const body = el('div', 'vba-form-body');
    box.append(title, body);
    this.updates.push(() => {
      caption.textContent = form.caption;
      body.style.width = `${form.width}pt`;
      body.style.height = `${form.height}pt`;
      body.style.backgroundColor = color(form.backColor, '#f0f0f0');
      if (form.def.picture) picture(body, form.def.picture, form.def.pictureSize, form.def.pictureAlign);
    });
    for (const c of form.controls) body.append(this.build(c));
    this.element = el('div', 'vba-form-layer');
    this.element.append(box);
  }

  private emit(event: FormEvent): void {
    const resolve = this.waiting;
    if (resolve) { this.waiting = null; resolve(event); } else this.queue.push(event);
  }

  /** Следующее действие пользователя. */
  next(): Promise<FormEvent> {
    this.sync();
    const ready = this.queue.shift();
    return ready ? Promise.resolve(ready) : new Promise((resolve) => { this.waiting = resolve; });
  }

  sync(): void {
    for (const update of this.updates) update();
    this.element.hidden = !this.form.visible;
    if (this.form.focus) {
      this.element.querySelector<HTMLElement>(`[data-control="${CSS.escape(this.form.focus)}"] input, [data-control="${CSS.escape(this.form.focus)}"] textarea`)?.focus();
      this.form.focus = '';
    }
  }

  /** Значение изменено вводом: исполнителю нужно выполнить `Change`, если такие события есть. */
  private typed(c: ControlObj, apply: () => void, event = ''): void {
    apply();
    if (this.form.pending.length || event) this.emit({ control: c.def.name, event });
  }

  private build(c: ControlObj): HTMLElement {
    const box = el('div', `vba-control vba-${c.vbaType.toLowerCase()}`);
    box.dataset.control = c.def.name;
    this.updates.push(() => {
      box.hidden = !c.visible;
      box.title = c.tip;
      Object.assign(box.style, { left: `${c.left}pt`, top: `${c.top}pt`, width: `${c.width}pt`, height: `${c.height}pt` });
      if (c.foreColor) box.style.color = color(c.foreColor, '#000');
      const font = c.font;
      box.style.outline = c.border ? `1px solid ${color(c.borderColor, '#646464')}` : '';
      box.style.outlineOffset = '-1px';
      if (c.align) box.style.textAlign = c.align;
      if (font) Object.assign(box.style, { fontFamily: `"${font.name}", Tahoma, sans-serif`, fontSize: `${font.size}pt`, fontWeight: font.bold ? 'bold' : 'normal', fontStyle: font.italic ? 'italic' : 'normal', textAlign: c.align ?? font.align ?? '' });
    });
    const paint = (target: HTMLElement, fallback: string) => this.updates.push(() => { target.style.backgroundColor = c.transparent ? 'transparent' : color(c.backColor, fallback); });
    // Картинка элемента: у кнопки над подписью, у остальных фоном.
    if (c.def.picture && c.vbaType !== 'CommandButton') this.updates.push(() => picture(box, c.def.picture!, c.def.pictureSize, c.def.pictureAlign));
    const off = (target: HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement) => this.updates.push(() => { target.disabled = !c.enabled; });
    switch (c.vbaType) {
      case 'CommandButton': {
        const button = el('button');
        button.type = 'button';
        button.addEventListener('click', () => this.emit({ control: c.def.name, event: 'Click' }));
        const image = c.def.picture ? el('img') : null;
        if (image) { image.src = c.def.picture!; image.alt = ''; }
        this.updates.push(() => { button.replaceChildren(...(image ? [image] : []), c.caption); });
        paint(button, '#e8e8e8');
        off(button);
        box.append(button);
        break;
      }
      case 'Label': case 'Image': {
        this.updates.push(() => { box.textContent = c.caption; });
        paint(box, 'transparent');
        box.addEventListener('click', () => { if (c.enabled) this.emit({ control: c.def.name, event: 'Click' }); });
        break;
      }
      case 'TextBox': {
        const input = c.def.multiline ? el('textarea') : el('input');
        const commit = () => this.typed(c, () => c.setValue(input.value, LOC));
        input.addEventListener('input', commit);
        input.addEventListener('dblclick', () => this.emit({ control: c.def.name, event: 'DblClick' }));
        this.updates.push(() => { if (input instanceof HTMLInputElement) input.type = c.passwordChar ? 'password' : 'text'; if (input.value !== c.text) input.value = c.text; input.readOnly = c.locked; });
        paint(input, '#ffffff');
        off(input);
        box.append(input);
        break;
      }
      case 'ComboBox': {
        const input = el('input');
        const list = el('datalist');
        list.id = `vba-list-${++FormView.lists}`;
        input.setAttribute('list', list.id);
        input.addEventListener('change', () => this.typed(c, () => c.setValue(input.value, LOC)));
        let drawn = '';
        this.updates.push(() => {
          if (input.value !== c.text) input.value = c.text;
          const now = JSON.stringify(c.items);
          if (now !== drawn) { drawn = now; list.replaceChildren(...c.items.map((row) => { const o = el('option'); o.value = row[0] ?? ''; return o; })); }
        });
        paint(input, '#ffffff');
        off(input);
        box.append(input, list);
        break;
      }
      case 'ListBox': {
        const select = el('select');
        select.size = 4;
        select.multiple = !!c.def.multiSelect;
        select.addEventListener('change', () => this.typed(c, () => {
          if (!c.def.multiSelect) { c.select(select.selectedIndex); return; }
          c.marked.clear();
          for (const o of select.selectedOptions) c.marked.add(o.index);
        }, c.def.multiSelect ? 'Change' : ''));
        select.addEventListener('dblclick', () => this.emit({ control: c.def.name, event: 'DblClick' }));
        let drawn = '';
        this.updates.push(() => {
          const now = JSON.stringify([c.items, c.columnWidths]);
          // Столбцы нулевой ширины служебные: их не показываем.
          if (now !== drawn) { drawn = now; select.replaceChildren(...c.items.map((row) => el('option', '', columns(c, row)))); }
          if (!c.def.multiSelect) select.selectedIndex = c.selected;
          else for (const o of select.options) o.selected = c.marked.has(o.index);
        });
        paint(select, '#ffffff');
        off(select);
        box.append(select);
        break;
      }
      case 'CheckBox': case 'OptionButton': case 'ToggleButton': {
        const label = el('label');
        const input = el('input');
        input.type = c.vbaType === 'OptionButton' ? 'radio' : 'checkbox';
        const text = el('span');
        input.addEventListener('change', () => this.typed(c, () => { if (!c.locked) c.setValue(input.checked, LOC); }));
        this.updates.push(() => { input.checked = c.checked; text.textContent = c.caption; });
        off(input);
        label.append(input, text);
        box.append(label);
        break;
      }
      case 'SpinButton': {
        // Широкий счётчик лежит на боку: слева уменьшить, справа увеличить.
        const flat = c.width > c.height;
        box.classList.toggle('vba-flat', flat);
        const arrows = flat ? [[-1, 'SpinDown', '◀'], [1, 'SpinUp', '▶']] as const : [[1, 'SpinUp', '▲'], [-1, 'SpinDown', '▼']] as const;
        for (const [sign, event, mark] of arrows) {
          const button = el('button', '', mark);
          button.type = 'button';
          button.addEventListener('click', () => this.typed(c, () => c.setValue(c.number + sign, LOC), event));
          off(button);
          box.append(button);
        }
        break;
      }
      case 'ScrollBar': {
        const input = el('input');
        input.type = 'range';
        input.addEventListener('input', () => this.typed(c, () => c.setValue(Number(input.value), LOC)));
        this.updates.push(() => { input.min = String(c.min); input.max = String(c.max); input.value = String(c.number); });
        off(input);
        box.append(input);
        break;
      }
      case 'Frame': {
        const legend = el('span', 'vba-frame-caption');
        const inner = el('div', 'vba-inner');
        this.updates.push(() => { legend.textContent = c.caption; legend.hidden = !c.caption; });
        for (const child of c.children) inner.append(this.build(child));
        box.append(legend, inner);
        break;
      }
      case 'MultiPage': {
        const tabs = el('div', 'vba-tabs');
        const pages = el('div', 'vba-pages');
        c.children.forEach((page, i) => {
          const tab = el('button');
          tab.type = 'button';
          tab.addEventListener('click', () => this.typed(c, () => c.setValue(i, LOC), 'Change'));
          const sheet = el('div', 'vba-page vba-inner');
          for (const child of page.children) sheet.append(this.build(child));
          this.updates.push(() => {
            tab.textContent = page.caption;
            tab.hidden = !page.visible;
            tab.disabled = !page.enabled;
            tab.classList.toggle('active', c.number === i);
            sheet.hidden = c.number !== i;
          });
          tabs.append(tab);
          pages.append(sheet);
        });
        // Без страниц это обычная полоса вкладок.
        box.append(tabs, pages);
        break;
      }
      default: box.textContent = c.caption;
    }
    return box;
  }
}
