// SPDX-License-Identifier: AGPL-3.0-or-later
// Настройка ленты и панели быстрого доступа (ADR-043): расположение это данные поверх ленты приложения.
// Здесь только модель: наложить настройку на вкладки по умолчанию и разобрать сохранённый или присланный файл.
// Пустая настройка даёт ленту по умолчанию без изменений (те же объекты).
import type { RibbonGroup, RibbonItem, RibbonTab } from './ribbon';

export interface LayoutGroup {
  /** Название группы: по нему узнаётся своя группа приложения. */
  name: string;
  hidden?: boolean;
  /** Группа пользователя: только в ней можно выбирать команды (как в MS Office). */
  custom?: boolean;
  commands?: string[];
}
export interface LayoutTab {
  id: string;
  hidden?: boolean;
  custom?: boolean;
  /** Название своей вкладки. */
  label?: string;
  groups?: LayoutGroup[];
}
export interface RibbonLayout {
  version: 1;
  tabs?: LayoutTab[];
  /** Команды панели быстрого доступа по порядку; нет — панель по умолчанию. */
  qat?: string[];
}

export const EMPTY_LAYOUT: RibbonLayout = { version: 1 };

const LIMITS = { tabs: 40, groups: 30, commands: 60, label: 40 };
const COMMAND = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * Порядок: перечисленное в настройке идёт в её порядке; чего в ней нет (появилось в новой версии программы),
 * встаёт после своего соседа по умолчанию.
 */
function merge<D, S>(defaults: D[], saved: S[], key: (d: D) => string, savedKey: (s: S) => string | null): ({ item: D; setting?: S } | { item?: undefined; setting: S })[] {
  const byKey = new Map(defaults.map((d) => [key(d), d]));
  const out: ({ item: D; setting?: S } | { item?: undefined; setting: S })[] = [];
  const used = new Set<string>();
  for (const s of saved) {
    const k = savedKey(s);
    if (k === null) out.push({ setting: s });
    else if (byKey.has(k) && !used.has(k)) { used.add(k); out.push({ item: byKey.get(k)!, setting: s }); }
  }
  defaults.forEach((d, i) => {
    if (used.has(key(d))) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const found = out.findIndex((x) => x.item === defaults[j]);
      if (found >= 0) { at = found + 1; break; }
    }
    out.splice(at, 0, { item: d });
  });
  return out;
}

/** Кнопка для своей группы: копия кнопки этой команды из ленты приложения, иначе обычная кнопка. */
function itemFor(command: string, tabs: RibbonTab[], fallbackIcon: string): RibbonItem {
  for (const tab of tabs) {
    for (const group of tab.groups) {
      const found = group.items.find((i) => 'command' in i && i.command === command);
      if (found) return found;
    }
  }
  return { type: 'medium', command, icon: fallbackIcon };
}

function applyGroups(tab: RibbonTab | undefined, saved: LayoutGroup[], all: RibbonTab[], known: (id: string) => boolean, icon: string): RibbonGroup[] {
  const out: RibbonGroup[] = [];
  for (const { item, setting } of merge(tab?.groups ?? [], saved, (g) => g.name, (g) => (g.custom ? null : g.name))) {
    if (setting?.hidden) continue;
    if (item) out.push(item);
    else if (setting.custom) out.push({ name: setting.name, items: (setting.commands ?? []).filter(known).map((c) => itemFor(c, all, icon)) });
  }
  return out;
}

/**
 * Лента с настройкой. `known` отсеивает команды, которых в этом приложении нет. Контекстные вкладки не
 * настраиваются. Скрыть все обычные вкладки нельзя: тогда скрытие вкладок не действует.
 */
export function applyLayout(defaults: RibbonTab[], layout: RibbonLayout, known: (id: string) => boolean = () => true, fallbackIcon = 'settings'): RibbonTab[] {
  if (!layout.tabs?.length) return defaults;
  const normal = defaults.filter((t) => !t.context);
  const merged = merge(normal, layout.tabs, (t) => t.id, (t) => (t.custom ? null : t.id));
  const build = (withHidden: boolean): RibbonTab[] => merged.flatMap(({ item, setting }) => {
    if (setting?.hidden && !withHidden) return [];
    if (item) return [setting?.groups?.length ? { ...item, groups: applyGroups(item, setting.groups, defaults, known, fallbackIcon) } : item];
    if (!setting.custom) return [];
    return [{ id: setting.id, label: setting.label || 'Новая вкладка', groups: applyGroups(undefined, setting.groups ?? [], defaults, known, fallbackIcon) }];
  });
  const shown = build(false);
  return [...(shown.length ? shown : build(true)), ...defaults.filter((t) => t.context)];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, LIMITS.label) || undefined : undefined);
const commands = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && COMMAND.test(c)).slice(0, LIMITS.commands) : []);
const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject).slice(0, max) : []);

/** Разобрать сохранённую или импортированную настройку; чужое и лишнее отбрасывается. `null` — это не она. */
export function parseLayout(source: string): RibbonLayout | null {
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { return null; }
  if (!isObject(raw) || raw.version !== 1) return null;
  const tabs = list(raw.tabs, LIMITS.tabs).flatMap((t): LayoutTab[] => {
    const id = typeof t.id === 'string' && COMMAND.test(t.id) ? t.id : null;
    if (!id) return [];
    const groups = list(t.groups, LIMITS.groups).flatMap((g): LayoutGroup[] => {
      const name = text(g.name);
      if (!name) return [];
      return [{ name, ...(g.hidden === true ? { hidden: true } : {}), ...(g.custom === true ? { custom: true, commands: commands(g.commands) } : {}) }];
    });
    const label = text(t.label);
    return [{ id, ...(t.hidden === true ? { hidden: true } : {}), ...(t.custom === true ? { custom: true } : {}), ...(label ? { label } : {}), ...(groups.length ? { groups } : {}) }];
  });
  return { version: 1, ...(tabs.length ? { tabs } : {}), ...(Array.isArray(raw.qat) ? { qat: commands(raw.qat) } : {}) };
}
