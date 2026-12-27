// SPDX-License-Identifier: AGPL-3.0-or-later
// Срезы сводных таблиц: панели с кнопками значений поля. Щелчок оставляет одно значение, Ctrl+щелчок
// добавляет или убирает. Фильтр записывается в саму сводную (его видит и Excel); сами панели —
// пометкой в её описании и показываются снова при открытии в ENS-Table.

import './slicers.css';
import { apply, areaOf, confirmForeign, existing, pivotAt, pivotsOf, reopen, type PivotHost } from './pivot-ui';
import { itemsOf, keyOf, parsePivot, BLANK, type Source, type Spec } from './pivot';

const MAX_ITEMS = 1000;

/** Перестраивает сводную с новым фильтром; false — не получилось (причина показана). */
async function change(host: PivotHost, index: number, edit: (spec: Spec, source: Source) => Spec): Promise<boolean> {
  const found = existing(host, index);
  if (typeof found === 'string') { host.toast(`Срез здесь не работает: ${found}.`); return false; }
  const data = reopen(host.model(), found.info, found.parsed);
  if (typeof data === 'string') { host.toast(`Срез здесь не работает: ${data}.`); return false; }
  if (!await confirmForeign(found.parsed)) return false;
  const no = await apply(host, {
    source: { sheet: data.sheet, area: data.area }, spec: edit(data.spec, data.source), replace: index, name: found.parsed.name,
    target: { sheet: host.sheet(), row: found.area.r1, column: found.area.c1 },
  });
  if (no) host.toast(no);
  return !no;
}

/** Поле среза должно стоять в макете: иначе отбор было бы нечем показать ни здесь, ни в Excel. */
function placed(spec: Spec, field: number): Spec {
  if (spec.rows.includes(field) || spec.cols.includes(field)) return spec;
  const page = spec.filters.find((f) => f.field === field);
  return page ? spec : { ...spec, filters: [...spec.filters, { field, item: null }] };
}

/** Снятые значения поля; выбор одного значения в фильтре отчёта переводится в них же. */
function hiddenOf(spec: Spec, source: Source, field: number): Set<string> {
  const page = spec.filters.find((f) => f.field === field);
  if (page?.item) return new Set(itemsOf(source, field).map(keyOf).filter((k) => k !== page.item));
  return new Set(spec.hidden[field] ?? []);
}

function withHidden(spec: Spec, field: number, off: Set<string>): Spec {
  const hidden = { ...spec.hidden };
  if (off.size) hidden[field] = [...off]; else delete hidden[field];
  return { ...spec, hidden, filters: spec.filters.map((f) => (f.field === field ? { field, item: null } : f)) };
}

/** Команда «Срез»: меню полей сводной под курсором. */
export function addSlicer(host: PivotHost, menu: (items: { label: string; run: () => void }[]) => void, changed: () => void): void {
  const model = host.model(), s = host.selection();
  const index = pivotAt(model, host.sheet(), s.row, s.column);
  if (index < 0) { host.toast('Поставьте курсор внутрь сводной таблицы.'); return; }
  const found = existing(host, index);
  const data = typeof found === 'string' ? found : reopen(model, found.info, found.parsed);
  if (typeof data === 'string') { host.toast(`Срез здесь не работает: ${data}.`); return; }
  const free = data.source.headers.map((name, field) => ({ name, field }))
    .filter(({ field }) => !data.spec.slicers?.includes(field) && !data.spec.groups?.[field]?.length);
  if (!free.length) { host.toast('Срезы уже есть для всех полей.'); return; }
  menu(free.map(({ name, field }) => ({
    label: name,
    run: () => { void change(host, index, (spec) => ({ ...placed(spec, field), slicers: [...(spec.slicers ?? []), field] })).then(changed); },
  })));
}

/** Показывает панели срезов всех сводных открытого листа. */
export function syncSlicers(host: PivotHost, container: HTMLElement): void {
  let box = container.querySelector<HTMLElement>(':scope > .slicers');
  const model = host.model(), sheet = host.sheet();
  const panels: HTMLElement[] = [];
  for (const [index, info] of pivotsOf(model, sheet).entries()) {
    if (!info.xml.includes('<!--ens-slicers:')) continue;
    // Удалённая (стёртая) сводная панелей не показывает.
    const a = areaOf(info);
    if (model.getCellContent(sheet, info.location[0], info.location[1]) === '' && model.getCellContent(sheet, a.r2, a.c1) === '') continue;
    const parsed = parsePivot(info.xml, info.definition);
    const data = typeof parsed === 'string' ? parsed : reopen(model, info, parsed);
    if (typeof data === 'string') continue;
    for (const field of data.spec.slicers ?? []) panels.push(panel(host, container, index, field, data.spec, data.source));
  }
  if (!panels.length) { box?.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.className = 'slicers';
    container.append(box);
  }
  box.replaceChildren(...panels);
}

function panel(host: PivotHost, container: HTMLElement, index: number, field: number, spec: Spec, source: Source): HTMLElement {
  const name = source.headers[field];
  const off = hiddenOf(spec, source, field);
  const items = itemsOf(source, field);
  const root = document.createElement('section');
  root.className = 'slicer';
  root.setAttribute('aria-label', `Срез «${name}»`);
  const head = document.createElement('header');
  const title = document.createElement('b');
  title.textContent = name;
  const button = (text: string, label: string, run: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', run);
    return b;
  };
  const redo = () => syncSlicers(host, container);
  const apply_ = (edit: (spec: Spec, source: Source) => Spec) => { void change(host, index, edit).then(redo); };
  const clear = button('⌫', 'Снять фильтр', () => apply_((s) => withHidden(s, field, new Set())));
  clear.disabled = !off.size;
  head.append(title, clear, button('✕', 'Убрать срез', () => apply_((s) => ({ ...withHidden(s, field, new Set()), slicers: (s.slicers ?? []).filter((f) => f !== field) }))));
  const list = document.createElement('div');
  list.className = 'slicer-items';
  for (const v of items.slice(0, MAX_ITEMS)) {
    const key = keyOf(v), on = !off.has(key);
    const b = button(v.t === 'm' ? BLANK : v.text, v.t === 'm' ? BLANK : v.text, () => {});
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', (e) => {
      const many = e.ctrlKey || e.metaKey;
      apply_((s, src) => {
        const now = hiddenOf(s, src, field);
        const keys = itemsOf(src, field).map(keyOf);
        let next: Set<string>;
        if (many) {
          next = new Set(now);
          if (!next.delete(key)) next.add(key);
          if (next.size >= keys.length) next = now; // хотя бы одно значение остаётся
        } else {
          // Щелчок по единственному выбранному возвращает все.
          const only = !now.has(key) && now.size === keys.length - 1;
          next = new Set(only ? [] : keys.filter((k) => k !== key));
        }
        return withHidden(s, field, next);
      });
    });
    list.append(b);
  }
  if (items.length > MAX_ITEMS) list.append(`…ещё ${items.length - MAX_ITEMS}`);
  root.append(head, list);
  return root;
}
