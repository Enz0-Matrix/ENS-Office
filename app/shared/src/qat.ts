// SPDX-License-Identifier: AGPL-3.0-or-later
// Панель быстрого доступа (ADR-043, этап 3), общая для всех редакторов: состав и порядок кнопок в заголовке окна.
// Штатные кнопки приложения (из index.html, с data-qa) не пересоздаются: у них своя логика (неактивность,
// «область отмены»). Они только переставляются и прячутся; добавленные пользователем кнопки создаются здесь.
import { allCommands, command, keyLabel, run } from './commands';
import { ICONS } from './icons';
import type { RibbonItem, RibbonTab } from './ribbon';
import { findItem, ICONS_OFF_RIBBON } from './ribbon-layout';

/** Больше кнопок в заголовке окна не помещается. */
export const QAT_MAX = 15;

export interface Qat {
  /** Команды штатных кнопок по порядку. */
  readonly defaults: string[];
  /** Команды на панели сейчас. */
  current(): string[];
  /** undefined — панель по умолчанию. */
  apply(list: string[] | undefined): void;
  /** Нажатое состояние у добавленных переключателей. */
  refresh(): void;
  label(id: string): string;
  /** Можно ли вынести команду на панель (спискам нужен выбор значения, кнопкой их не вызвать). */
  allowed(id: string): boolean;
}

const iconOf = (name: string): string => ICONS[`${name}_20`] ?? ICONS[`${name}_24`] ?? '';

export function quickAccess(tabs: RibbonTab[], colorOf: (kind: 'fill' | 'font') => string): Qat {
  const bar = document.querySelector<HTMLElement>('.quick-access');
  const own = [...(bar?.querySelectorAll<HTMLButtonElement>(':scope > button[data-qa]') ?? [])];
  const byId = new Map(own.map((b) => [b.dataset.qa!, b]));
  const defaults = own.map((b) => b.dataset.qa!);
  let list: string[] | undefined;
  let added: HTMLButtonElement[] = [];
  const item = (id: string): RibbonItem | undefined => findItem(id, tabs);

  const label = (id: string): string => {
    const found = item(id);
    return (found && 'label' in found ? found.label : undefined) ?? command(id)?.label ?? byId.get(id)?.getAttribute('aria-label') ?? id;
  };
  const allowed = (id: string): boolean => byId.has(id)
    || (!!command(id) && !id.endsWith(':menu') && item(id)?.type !== 'select');

  function create(id: string): HTMLButtonElement {
    const found = item(id);
    const b = document.createElement('button');
    b.className = 'qa qa-added';
    b.dataset.qa = id;
    const keys = command(id)?.keys?.length ? ` (${keyLabel(command(id)!.keys![0])})` : '';
    b.title = `${label(id)}${keys}`;
    b.setAttribute('aria-label', label(id));
    const svg = iconOf((found && 'icon' in found ? found.icon : undefined) ?? ICONS_OFF_RIBBON[id] ?? '');
    // Без значка — первая буква названия: одинаковые значки-заглушки не различить.
    if (svg) b.innerHTML = svg;
    else b.textContent = label(id).charAt(0).toUpperCase();
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => run(id, found?.type === 'color' ? colorOf(found.kind) : undefined));
    return b;
  }

  function refresh(): void {
    for (const b of added) b.classList.toggle('on', !!command(b.dataset.qa!)?.checked?.());
  }

  function apply(next: string[] | undefined): void {
    list = next;
    if (!bar) return;
    for (const b of added) b.remove();
    added = [];
    for (const b of own) b.hidden = !!next;
    for (const b of own) bar.append(b);
    for (const id of new Set(next ?? [])) {
      let b = byId.get(id);
      if (!b) {
        if (!allowed(id)) continue;
        b = create(id);
        added.push(b);
      }
      b.hidden = false;
      bar.append(b);
    }
    refresh();
  }

  return { defaults, current: () => (list ? list.filter(allowed) : [...defaults]), apply, refresh, label, allowed };
}

/** Окно «Панель быстрого доступа»: слева команды, справа кнопки панели по порядку. Действует после «ОК». */
export function openQatCustomize(qat: Qat, save: (list: string[] | undefined) => void): void {
  if (document.querySelector('.ribcust')) return;
  let draft = qat.current();
  let chosen = '';
  let at = 0;
  const returnTo = document.activeElement as HTMLElement | null;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  };
  const overlay = el('div', 'overlay');
  const box = el('div', 'modal ribcust qatcust');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Панель быстрого доступа');
  box.tabIndex = -1;
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Найти команду';
  search.setAttribute('aria-label', 'Найти команду');
  const source = el('div', 'ribcust-list source');
  const tree = el('div', 'ribcust-list tree');
  const note = el('p', 'ribcust-note');
  const button = (text: string, fn: () => void, className = ''): HTMLButtonElement => {
    const b = el('button', className, text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  const move = (step: number): void => {
    const to = at + step;
    if (to < 0 || to >= draft.length) return;
    [draft[at], draft[to]] = [draft[to], draft[at]];
    at = to;
    render();
  };
  const add = button('Добавить ▶', () => {
    if (!chosen || draft.includes(chosen) || draft.length >= QAT_MAX) return;
    at = draft.length ? at + 1 : 0;
    draft.splice(at, 0, chosen);
    render();
  }, 'add');
  const up = button('▲ Выше', () => move(-1), 'up');
  const down = button('▼ Ниже', () => move(1), 'down');
  const remove = button('Удалить', () => {
    draft.splice(at, 1);
    at = Math.max(0, Math.min(at, draft.length - 1));
    render();
  }, 'remove');

  const row = (id: string, on: boolean, select: () => void): HTMLElement => {
    const r = el('div', `ribcust-row${on ? ' on' : ''}`);
    r.tabIndex = 0;
    r.setAttribute('role', 'option');
    r.setAttribute('aria-selected', String(on));
    r.dataset.id = id;
    r.append(el('span', '', qat.label(id)));
    const go = (): void => { select(); render(); };
    r.addEventListener('click', go);
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return r;
  };

  function renderSource(): void {
    const q = search.value.trim().toLowerCase();
    const top = source.scrollTop;
    source.replaceChildren();
    const ids = [...new Set([...qat.defaults, ...allCommands().map((c) => c.id)])]
      .filter((id) => qat.allowed(id) && id !== 'view.ribbonCustomize' && id !== 'view.qatCustomize')
      .filter((id) => !q || [qat.label(id), command(id)?.label ?? '', ...(command(id)?.keywords ?? [])].some((w) => w.toLowerCase().includes(q)))
      .sort((a, b) => qat.label(a).localeCompare(qat.label(b), 'ru'));
    for (const id of ids) {
      const r = row(id, chosen === id, () => { chosen = id; });
      r.addEventListener('dblclick', () => add.click());
      source.append(r);
    }
    source.scrollTop = top;
  }

  function render(): void {
    const held = box.contains(document.activeElement);
    const top = tree.scrollTop;
    tree.replaceChildren(...draft.map((id, i) => row(id, i === at, () => { at = i; })));
    tree.scrollTop = top;
    renderSource();
    if (held && !box.contains(document.activeElement)) box.focus();
    up.disabled = at <= 0;
    down.disabled = at >= draft.length - 1;
    remove.disabled = !draft.length;
    add.disabled = !chosen || draft.includes(chosen) || draft.length >= QAT_MAX;
    note.textContent = draft.length >= QAT_MAX ? `На панели не больше ${QAT_MAX} кнопок.` : 'Кнопки панели стоят в заголовке окна, слева.';
  }

  const close = (): void => {
    overlay.remove();
    returnTo?.focus?.();
  };
  const reset = button('Сбросить', () => { draft = [...qat.defaults]; at = 0; render(); }, 'reset');
  reset.title = 'Панель по умолчанию (применится после «ОК»)';
  const ok = button('ОК', () => { save(draft.join() === qat.defaults.join() ? undefined : draft); close(); }, 'primary ok');

  const left = el('div', 'ribcust-col');
  left.append(search, source);
  const mid = el('div', 'ribcust-mid');
  mid.append(add);
  const right = el('div', 'ribcust-col');
  const tools = el('div', 'ribcust-buttons');
  tools.append(up, down, remove);
  right.append(tree, tools);
  const cols = el('div', 'ribcust-cols');
  cols.append(left, mid, right);
  const foot = el('div', 'ribcust-foot');
  foot.append(reset, button('Отмена', close, 'cancel'), ok);
  box.append(el('h2', '', 'Панель быстрого доступа'), cols, note, foot);
  overlay.append(box);
  search.addEventListener('input', renderSource);
  // Пока окно открыто, клавиши не доходят до редактора.
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  document.body.append(overlay);
  render();
  box.focus();
}
