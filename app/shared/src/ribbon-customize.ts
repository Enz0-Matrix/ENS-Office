// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Настроить ленту» (ADR-043, этап 2), общее для всех редакторов: порядок и скрытие вкладок и групп,
// свои вкладки и группы, готовые виды, сброс, запись в файл и чтение из файла. Правки идут в черновик и действуют только после «ОК».
import { allCommands, command } from './commands';
import type { RibbonOptions, RibbonTab } from './ribbon';
import { findItem, fromDraft, parseLayout, toDraft, type DraftGroup, type DraftTab, type RibbonLayout } from './ribbon-layout';
import { presetLayout, RIBBON_PRESETS, type RibbonPreset } from './ribbon-presets';
import { saveJsonFile } from './save-text';

/** Настоящая настройка занимает единицы килобайт: большее не читаем. */
const IMPORT_LIMIT = 256 * 1024;

/** Что выделено в дереве: вкладка, группа в ней или команда своей группы. */
interface Pick { tab: DraftTab; group?: DraftGroup; index?: number }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
};

export function openRibbonCustomize(host: { app: RibbonOptions['app']; tabs: RibbonTab[]; layout: RibbonLayout; save: (layout: RibbonLayout) => void }): void {
  if (document.querySelector('.ribcust')) return;
  let draft = toDraft(host.tabs, host.layout);
  let pick: Pick | null = draft.length ? { tab: draft[0] } : null;
  let chosen = '';
  /** Панель быстрого доступа здесь не редактируется, но приходит из файла вместе с лентой. */
  let qat = host.layout.qat;
  /** Ответ на экспорт или импорт: держится до следующего действия. */
  let message = '';
  const returnTo = document.activeElement as HTMLElement | null;

  const overlay = el('div', 'overlay');
  const box = el('div', 'modal ribcust');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Настроить ленту');
  box.tabIndex = -1;

  const commandLabel = (id: string): string => {
    const item = findItem(id, host.tabs);
    return (item && 'label' in item ? item.label : undefined) ?? command(id)?.label ?? id;
  };

  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Найти команду';
  search.setAttribute('aria-label', 'Найти команду');
  const source = el('div', 'ribcust-list source');
  const tree = el('div', 'ribcust-list tree');
  const note = el('p', 'ribcust-note');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 40;
  name.setAttribute('aria-label', 'Название своей вкладки или группы');

  const presets = RIBBON_PRESETS[host.app];
  /** Своя группа из заготовки (не тронутая пользователем): при смене вида она не переносится. */
  const fromPreset = (g: DraftGroup): boolean => presets.some((p) => Object.values(p.groups).flat()
    .some((x) => typeof x !== 'string' && x.name === g.name && x.commands.join() === g.commands.join()));
  /** Черновик выбранного вида; свои вкладки и группы пользователя остаются. */
  const withOwn = (preset: RibbonPreset | undefined): DraftTab[] => {
    const next = toDraft(host.tabs, preset ? presetLayout(preset) : { version: 1 });
    for (const tab of draft) {
      if (tab.custom) next.push(tab);
      else next.find((t) => t.id === tab.id)?.groups.push(...tab.groups.filter((g) => g.custom && !fromPreset(g)));
    }
    return next;
  };
  const same = (a: DraftTab[], b: DraftTab[]): boolean => JSON.stringify(fromDraft(host.tabs, a)) === JSON.stringify(fromDraft(host.tabs, b));
  const view = el('select');
  view.setAttribute('aria-label', 'Вид ленты');
  view.add(new Option('по умолчанию', 'default'));
  for (const p of presets) view.add(new Option(p.label, p.id));
  const mine = new Option('своя настройка', 'own');
  mine.disabled = true;
  view.add(mine);
  view.addEventListener('change', () => {
    draft = withOwn(presets.find((p) => p.id === view.value));
    pick = draft.length ? { tab: draft[0] } : null;
    render();
  });

  const button = (label: string, run: () => void, className = ''): HTMLButtonElement => {
    const b = el('button', className, label);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };

  /** Список, в котором стоит выделенное, и место в нём. */
  const place = (): { list: unknown[]; at: number } | null => {
    if (!pick) return null;
    if (pick.index !== undefined) return { list: pick.group!.commands, at: pick.index };
    if (pick.group) return { list: pick.tab.groups, at: pick.tab.groups.indexOf(pick.group) };
    return { list: draft, at: draft.indexOf(pick.tab) };
  };
  const move = (step: number): void => {
    const p = place();
    if (!p || p.at + step < 0 || p.at + step >= p.list.length) return;
    [p.list[p.at], p.list[p.at + step]] = [p.list[p.at + step], p.list[p.at]];
    if (pick!.index !== undefined) pick!.index += step;
    render();
  };
  const addGroup = (tab: DraftTab, after?: DraftGroup): void => {
    const group: DraftGroup = { name: 'Новая группа', hidden: false, custom: true, commands: [] };
    tab.groups.splice(after ? tab.groups.indexOf(after) + 1 : tab.groups.length, 0, group);
    pick = { tab, group };
  };
  const newTab = button('Новая вкладка', () => {
    let n = 1;
    while (draft.some((t) => t.id === `custom.${n}`)) n++;
    const tab: DraftTab = { id: `custom.${n}`, label: 'Новая вкладка', hidden: false, custom: true, groups: [] };
    draft.splice(pick ? draft.indexOf(pick.tab) + 1 : draft.length, 0, tab);
    addGroup(tab);
    render();
  });
  const newGroup = button('Новая группа', () => { if (pick) { addGroup(pick.tab, pick.group); render(); } });
  const up = button('▲ Выше', () => move(-1), 'up');
  const down = button('▼ Ниже', () => move(1), 'down');
  const remove = button('Удалить', () => {
    const p = place();
    if (!p) return;
    p.list.splice(p.at, 1);
    if (pick!.index !== undefined) pick = { tab: pick!.tab, group: pick!.group };
    else if (pick!.group) pick = { tab: pick!.tab };
    else pick = draft.length ? { tab: draft[Math.max(0, p.at - 1)] } : null;
    render();
  }, 'remove');
  const add = button('Добавить ▶', () => {
    const group = pick?.group;
    if (!group?.custom || !chosen || group.commands.includes(chosen)) return;
    group.commands.splice(pick!.index === undefined ? group.commands.length : pick!.index + 1, 0, chosen);
    pick = { tab: pick!.tab, group, index: group.commands.indexOf(chosen) };
    render();
  }, 'add');

  name.addEventListener('input', () => {
    if (!pick || pick.index !== undefined) return;
    const value = name.value.trim();
    if (pick.group?.custom) pick.group.name = value || 'Новая группа';
    else if (!pick.group && pick.tab.custom) pick.tab.label = value || 'Новая вкладка';
    renderTree();
  });

  function row(level: number, label: string, on: boolean, select: () => void, shown?: { hidden: boolean }): HTMLElement {
    const r = el('div', `ribcust-row l${level}${on ? ' on' : ''}${shown?.hidden ? ' off' : ''}`);
    r.tabIndex = 0;
    r.setAttribute('role', 'treeitem');
    r.setAttribute('aria-selected', String(on));
    if (shown) {
      const check = el('input');
      check.type = 'checkbox';
      check.checked = !shown.hidden;
      check.setAttribute('aria-label', `Показывать «${label}»`);
      check.addEventListener('click', (e) => e.stopPropagation());
      check.addEventListener('change', () => { shown.hidden = !check.checked; select(); render(); });
      r.append(check);
    }
    r.append(el('span', '', label));
    const go = (): void => { select(); render(); };
    r.addEventListener('click', go);
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return r;
  }

  function renderTree(): void {
    const top = tree.scrollTop;
    tree.replaceChildren();
    for (const tab of draft) {
      tree.append(row(0, tab.custom ? `${tab.label} (своя)` : tab.label, pick?.tab === tab && !pick.group, () => { pick = { tab }; }, tab));
      for (const group of tab.groups) {
        tree.append(row(1, group.custom ? `${group.name} (своя)` : group.name, pick?.group === group && pick.index === undefined, () => { pick = { tab, group }; }, group));
        group.commands.forEach((id, index) => {
          tree.append(row(2, commandLabel(id), pick?.group === group && pick.index === index, () => { pick = { tab, group, index }; }));
        });
      }
    }
    tree.scrollTop = top;
  }

  function renderSource(): void {
    const q = search.value.trim().toLowerCase();
    const top = source.scrollTop;
    source.replaceChildren();
    const list = allCommands()
      .filter((c) => !c.id.endsWith(':menu') && c.id !== 'view.ribbonCustomize')
      .map((c) => ({ id: c.id, label: commandLabel(c.id), words: [c.label, ...(c.keywords ?? [])] }))
      .filter((c) => !q || [c.label, ...c.words].some((w) => w.toLowerCase().includes(q)))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
    for (const c of list) {
      const r = row(0, c.label, chosen === c.id, () => { chosen = c.id; });
      r.dataset.id = c.id;
      r.addEventListener('dblclick', () => add.click());
      source.append(r);
    }
    source.scrollTop = top;
  }

  function render(): void {
    view.value = [undefined, ...presets].find((p) => same(draft, withOwn(p)))?.id ?? (same(draft, withOwn(undefined)) ? 'default' : 'own');
    // Перерисовка убирает строку с фокусом: возвращаем его в окно, чтобы клавиши не уходили в документ.
    const held = box.contains(document.activeElement);
    renderTree();
    renderSource();
    if (held && !box.contains(document.activeElement)) box.focus();
    const p = place();
    const own = !!pick && pick.index === undefined && (pick.group ? pick.group.custom : pick.tab.custom);
    name.disabled = !own;
    name.value = !own ? '' : pick!.group ? pick!.group.name : pick!.tab.label;
    up.disabled = !p || p.at === 0;
    down.disabled = !p || p.at === p.list.length - 1;
    remove.disabled = !(own || pick?.index !== undefined);
    newGroup.disabled = !pick;
    add.disabled = !pick?.group?.custom || !chosen || pick.group.commands.includes(chosen);
    note.textContent = message || (draft.length && draft.every((t) => t.hidden)
      ? 'Все вкладки скрыть нельзя: пока скрыты все, они будут показаны.'
      : 'Команды добавляются только в свои группы. Встроенные вкладки и группы можно скрыть и переставить.');
    message = '';
  }

  const close = (): void => {
    overlay.remove();
    returnTo?.focus?.();
  };
  const reset = button('Сбросить', () => {
    draft = toDraft(host.tabs, { version: 1 });
    pick = draft.length ? { tab: draft[0] } : null;
    render();
  }, 'reset');
  reset.title = 'Лента по умолчанию (применится после «ОК»)';
  const ok = button('ОК', () => { host.save(fromDraft(host.tabs, draft, qat)); close(); }, 'primary ok');
  const say = (text: string): void => { message = text; render(); };
  const exportFile = button('Экспорт…', () => {
    const text = JSON.stringify({ app: host.app, ...fromDraft(host.tabs, draft, qat) }, null, 2);
    void saveJsonFile(`ens-${host.app}-ribbon.json`, text, 'Куда сохранить настройку ленты').then(
      (where) => { if (where !== null) say(`Настройка сохранена: ${where}`); },
      (e) => say(`Не удалось сохранить: ${String(e)}`),
    );
  }, 'export');
  exportFile.title = 'Записать настройку ленты и панели быстрого доступа в файл';
  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  file.addEventListener('change', () => {
    const chosenFile = file.files?.[0];
    file.value = ''; // тот же файл можно выбрать ещё раз
    if (!chosenFile) return;
    void (chosenFile.size > IMPORT_LIMIT ? Promise.resolve('') : chosenFile.text()).then((text) => {
      const layout = parseLayout(text);
      if (!layout) { say(`«${chosenFile.name}» — не файл настройки ленты. Ничего не изменено.`); return; }
      draft = toDraft(host.tabs, layout);
      qat = layout.qat;
      pick = draft.length ? { tab: draft[0] } : null;
      const from = String((JSON.parse(text) as { app?: unknown }).app ?? host.app);
      say(`Загружено из «${chosenFile.name}»${from === host.app ? '' : ' (настройка другого редактора: незнакомое пропущено)'}. Нажмите «ОК», чтобы применить.`);
    }, (e) => say(`Не удалось прочитать файл: ${String(e)}`));
  });
  const importFile = button('Импорт…', () => file.click(), 'import');
  importFile.title = 'Заменить настройку ленты и панели быстрого доступа настройкой из файла';

  const left = el('div', 'ribcust-col');
  left.append(search, source);
  const mid = el('div', 'ribcust-mid');
  mid.append(add);
  const right = el('div', 'ribcust-col');
  const tools = el('div', 'ribcust-buttons');
  tools.append(up, down, newTab, newGroup, remove);
  right.append(name, tree, tools);
  const cols = el('div', 'ribcust-cols');
  cols.append(left, mid, right);
  const foot = el('div', 'ribcust-foot');
  foot.append(reset, exportFile, importFile, file, button('Отмена', close, 'cancel'), ok);
  const viewRow = el('label', 'ribcust-view', 'Вид ленты');
  viewRow.append(view);
  box.append(el('h2', '', 'Настроить ленту'), viewRow, cols, note, foot);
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
