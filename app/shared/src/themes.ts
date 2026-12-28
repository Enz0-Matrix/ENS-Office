// Темы оформления: классическая (по умолчанию) и весёлые. Тема меняет только
// вид программы: оформление ячеек в книге и печать остаются как есть.
// Интерфейс красит CSS ([data-theme] в themes.css), сетку — GridTheme.

import { CLASSIC_GRID, type GridTheme } from './gridtheme';
import { applyThemeExtras, parseExtras, type ThemeExtras } from './themes-extras';
import { SEASON_JSON } from './themes-seasons-data';
import { saveSettings, settings } from './settings';
export { themeHasOptions, openThemeSettings } from './themes-extras';

export interface Theme {
  id: string;
  name: string;
  /** Короткая подпись в меню. */
  note: string;
  grid: Partial<GridTheme>;
  /** Тёмная или светлая основа (общие правила в themes2.css); у первых тем — свои правила. */
  tone?: 'light' | 'dark';
}

export const THEMES: Theme[] = [
  { id: 'classic', name: 'Классическая', note: 'нефритовая, спокойная', grid: {} },
  {
    id: 'clinic', name: 'Медицина', note: 'мятный и небесный, крестики и пластыри', tone: 'light',
    grid: {
      sheetBg: '#ffffff', gridLine: '#dcefed', headerBg: '#eaf7f5', headerLine: '#c8e6e3', headerText: '#4b7a76',
      cornerBg: '#d5efec', cornerLine: '#c8e6e3', headerActiveFill: '#ffd6e0', headerActiveText: '#c2185b',
      activeBorder: '#2a9d97', activeBorderInactive: '#8fd3cd', selectionFill: 'rgba(92,195,224,0.15)',
    },
  },
  {
    id: 'transport', name: 'Транспорт', note: 'асфальт с разметкой, указатели, светофор', tone: 'light',
    grid: {
      sheetBg: '#ffffff', gridLine: '#e1e6eb', headerBg: '#3a3f44', headerLine: '#555c63', headerText: '#e8e8e8',
      cornerBg: '#2b2f33', cornerLine: '#555c63', headerActiveFill: '#f2b705', headerActiveText: '#1d2733',
      activeBorder: '#0b5cad', activeBorderInactive: '#7fa6cf', selectionFill: 'rgba(11,92,173,0.12)',
    },
  },
  {
    id: 'teacher', name: 'Учительская', note: 'доска, тетрадь в клетку, красная ручка', tone: 'light',
    grid: {
      sheetBg: '#fffdf6', gridLine: '#d6e2f0', headerBg: '#2f4a3a', headerLine: '#466a55', headerText: '#f1efe3',
      cornerBg: '#243a2d', cornerLine: '#466a55', headerActiveFill: '#c62828', headerActiveText: '#ffffff',
      activeBorder: '#c62828', activeBorderInactive: '#d98b8b', selectionFill: 'rgba(198,40,40,0.10)',
    },
  },
  {
    id: 'bubbles', name: 'Детская', note: 'пастельные шарики, всё круглое и мягкое', tone: 'light',
    grid: {
      sheetBg: '#ffffff', gridLine: '#f6e3ee', headerBg: '#fff0f7', headerLine: '#f3d6e6', headerText: '#8a6f9e',
      cornerBg: '#ffe3f0', cornerLine: '#f3d6e6', headerActiveFill: '#ffd36e', headerActiveText: '#6b4a00',
      activeBorder: '#ff7aa8', activeBorderInactive: '#f7b7d2', selectionFill: 'rgba(143,211,255,0.20)',
    },
  },
  {
    id: 'dark', name: 'Тёмная', note: 'спокойная, для работы', tone: 'dark',
    grid: {
      sheetBg: '#1f2023', gridLine: '#34363b', headerBg: '#2b2d31', headerLine: '#3c3f45', headerText: '#b8bcc4',
      cornerBg: '#232427', cornerLine: '#3c3f45', headerActiveFill: '#33507a', headerActiveText: '#eaf2ff',
      activeBorder: '#5a9be0', activeBorderInactive: '#5b6270', selectionFill: 'rgba(90,155,224,0.20)', textColor: '#e6e8ec',
    },
  },
  {
    id: 'finance', name: 'Финансовая', note: 'строгая, синяя с золотой линией', tone: 'light',
    grid: {
      sheetBg: '#ffffff', gridLine: '#d9dee6', headerBg: '#e8edf3', headerLine: '#c3ccd8', headerText: '#2d3e56',
      cornerBg: '#d8dfe9', cornerLine: '#c3ccd8', headerActiveFill: '#c9d8ee', headerActiveText: '#14305c',
      activeBorder: '#1f3a68', activeBorderInactive: '#8da2c4', selectionFill: 'rgba(31,58,104,0.12)',
    },
  },
  {
    id: 'blueprint', name: 'Инженерная', note: 'синяя «синька», белые линии', tone: 'dark',
    grid: {
      sheetBg: '#14407a', gridLine: '#2c5b97', headerBg: '#0f3566', headerLine: '#2c5b97', headerText: '#cfe3ff',
      cornerBg: '#0c2b54', cornerLine: '#2c5b97', headerActiveFill: '#2f6fbf', headerActiveText: '#ffffff',
      activeBorder: '#ffffff', activeBorderInactive: '#9fc2ee', selectionFill: 'rgba(255,255,255,0.14)', textColor: '#f2f7ff',
    },
  },
];

// --- Свои темы из файла (без переустановки программы) ---
// Файл темы — JSON: имя, светлая/тёмная основа, цвета интерфейса (CSS-переменные),
// цвета сетки и, по желанию, свои CSS-правила. Хранится в настройках программы.
// Ссылки на интернет (url(http…), @import) вырезаются: программа работает без сети.

export interface CustomTheme {
  id: string;
  name: string;
  note: string;
  tone?: 'light' | 'dark';
  vars: Record<string, string>;
  grid: Record<string, string>;
  css?: string;
  /** Параметры, частицы, декор и «часы до даты» (themes-extras.ts, формат: themes/README.md). */
  extras?: ThemeExtras;
}

let custom: CustomTheme[] = [];

/** Темы, вшитые в программу из файлов `themes/seasons` (сезонные): тот же формат, что у загружаемых. */
const fileThemes: CustomTheme[] = Object.entries(SEASON_JSON).flatMap(([id, j]) => { const t = themeFromJson(j, id); return typeof t === 'string' ? [] : [t]; });
const themeCss = (t: CustomTheme): string => {
  const vars = Object.entries(t.vars).filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => `${k}: ${cssValue(v)};`).join(' ');
  // В правилах темы `{id}` заменяется на её номер: `[data-theme="{id}"] .titlebar { … }` (так темы из файлов не зависят от имени).
  return `:root[data-theme="${t.id}"] { ${vars} }\n${offlineCss(t.css ?? '').replaceAll('{id}', t.id)}`;
};
function injectFileThemes(): void {
  if (typeof document === 'undefined' || document.getElementById('ens-file-themes')) return;
  const el = document.createElement('style');
  el.id = 'ens-file-themes';
  el.textContent = fileThemes.map(themeCss).join('\n');
  document.head.append(el);
}

/** Тема из программы (встроенная в код или вшитая из файла), а не загруженная пользователем. */
export const isBuiltinTheme = (id: string): boolean => THEMES.some((t) => t.id === id) || fileThemes.some((t) => t.id === id);

/** Без сети: никаких внешних ссылок и импортов в CSS темы. */
function offlineCss(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)\s*(https?:|\/\/|ftp:)[^)]*\)/gi, 'none')
    .replace(/<\/?style[^>]*>/gi, '');
}

const cssValue = (v: string) => offlineCss(String(v)).replace(/[{};]/g, '');

/** Свои темы — в стиль страницы. */
export function setCustomThemes(list: CustomTheme[]): void {
  custom = list;
  let el = document.getElementById('ens-user-themes') as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = 'ens-user-themes';
    document.head.append(el);
  }
  el.textContent = list.map(themeCss).join('\n');
}

/** Какие встроенные темы скрыты из меню (настройка «Скрыть тему»); задаётся из main. */
let hiddenIds: string[] = [];
export const setHiddenThemes = (ids: string[]) => { hiddenIds = ids; };
const hiddenBuiltin = () => hiddenIds;

/** Все темы для меню: встроенные и свои. */
export function allThemes(): Theme[] {
  return [
    ...THEMES.filter((x) => !hiddenBuiltin().includes(x.id)),
    ...fileThemes.filter((x) => !hiddenBuiltin().includes(x.id)).map((t) => ({ id: t.id, name: t.name, note: t.note, tone: t.tone, grid: t.grid as Partial<GridTheme> })),
    ...custom.map((t) => ({ id: t.id, name: t.name, note: t.note || 'своя тема', tone: t.tone, grid: t.grid as Partial<GridTheme> })),
  ];
}

/**
 * Несколько файлов тем сразу (например, весь каталог `themes`): возвращает добавленные темы и тексты ошибок
 * по файлам. Одноимённая тема заменяется новой.
 */
export async function readThemeFiles(files: File[]): Promise<{ themes: CustomTheme[]; errors: string[] }> {
  const themes: CustomTheme[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const t = parseThemeFile(await file.text());
    if (typeof t === 'string') errors.push(`${file.name}: ${t}`); else themes.push(t);
  }
  return { themes, errors };
}

/** Файл темы → тема (или текст ошибки). */
export function parseThemeFile(text: string): CustomTheme | string {
  let j: Record<string, unknown>;
  try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return 'Файл темы — не JSON. Возьмите за основу «Сохранить копию темы».'; }
  return themeFromJson(j);
}

/** JSON темы → тема. `fixedId` у вшитых в программу тем из файлов (сезонные); у загруженных номер `user-<имя>`. */
export function themeFromJson(j: Record<string, unknown>, fixedId?: string): CustomTheme | string {
  const name = typeof j.name === 'string' ? j.name.trim().slice(0, 40) : '';
  if (!name) return 'В файле темы нет имени («name»).';
  const obj = (v: unknown) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, String(x)])) : {});
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'theme';
  return {
    id: fixedId ?? `user-${slug}`,
    name,
    note: typeof j.note === 'string' ? j.note.slice(0, 80) : '',
    tone: j.tone === 'dark' ? 'dark' : j.tone === 'light' ? 'light' : undefined,
    vars: obj(j.vars),
    grid: obj(j.grid),
    css: typeof j.css === 'string' ? j.css.slice(0, 200_000) : undefined,
    extras: parseExtras(j),
  };
}

/** Селекторы правила (через запятую вне скобок). */
function splitSelectors(sel: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Оформление встроенной темы из таблиц стилей страницы: переменные (правило `:root[data-theme="…"]`) и остальные правила,
 * где `[data-theme="номер"]` заменён на `[data-theme="{id}"]`; вместе с `@media` и нужными `@keyframes`.
 */
function pageThemeRules(id: string): { vars: Record<string, string>; css: string } {
  const needle = `[data-theme="${id}"]`;
  const vars: Record<string, string> = {};
  const out: string[] = [];
  const keyframes = new Map<string, string>();
  const walk = (rules: CSSRuleList, sink: string[]): void => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSStyleRule) {
        const sels = splitSelectors(r.selectorText).filter((x) => x.includes(needle));
        if (!sels.length) continue;
        if (sels.length === 1 && sels[0].replace(/\s/g, '') === `:root${needle}`) {
          for (let i = 0; i < r.style.length; i++) {
            const prop = r.style[i];
            if (prop.startsWith('--')) vars[prop] = r.style.getPropertyValue(prop).trim();
          }
          continue;
        }
        sink.push(`${sels.join(', ')} { ${r.style.cssText} }`.replaceAll(needle, '[data-theme="{id}"]'));
      } else if (r instanceof CSSMediaRule) {
        const inner: string[] = [];
        walk(r.cssRules, inner);
        if (inner.length) sink.push(`@media ${r.conditionText} { ${inner.join(' ')} }`);
      } else if (r instanceof CSSKeyframesRule) {
        keyframes.set(r.name, r.cssText);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode as HTMLElement | null;
    if (owner?.id === 'ens-user-themes' || owner?.id === 'ens-file-themes') continue;
    try { walk(sheet.cssRules, out); } catch { /* чужая таблица стилей: пропускаем */ }
  }
  const body = out.join('\n');
  const used = [...keyframes].filter(([name]) => body.includes(name)).map(([, text]) => text);
  return { vars, css: [...used, body].join('\n') };
}

/**
 * Образец файла темы: ТОЧНАЯ копия выбранной темы, которую можно править (цвета, правила, частицы, декор, параметры).
 * Раньше образец содержал только десяток цветов и пустой css: тема «Космос» после загрузки теряла звёзды, корабли, планету.
 */
export function themeTemplate(id: string): string {
  const t = themeById(id);
  const own = custom.find((x) => x.id === id) ?? fileThemes.find((x) => x.id === id);
  const base = { name: `${t.name} (копия)`, note: t.note || 'своя тема', tone: t.tone ?? 'light' };
  const grid = { ...CLASSIC_GRID, ...t.grid };
  if (own) {
    return JSON.stringify({ ...base, vars: own.vars, grid, css: own.css ?? '', ...(own.extras ?? {}) }, null, 2);
  }
  const page = pageThemeRules(id);
  const cs = getComputedStyle(document.documentElement);
  // у классической темы своих правил нет: берём основные цвета как они сейчас на странице
  const names = ['--accent', '--accent-dark', '--bg', '--panel', '--border', '--text', '--muted', '--hover', '--on-bg', '--status-bg', '--brand-bg'];
  const vars = Object.keys(page.vars).length ? page.vars : Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n).trim()]).filter(([, v]) => v));
  const css = page.css || '/* Свои правила, например: [data-theme="{id}"] .app-mark { color: gold; } */';
  return JSON.stringify({ ...base, vars, grid, css }, null, 2);
}

/**
 * Номера тем, которые были встроенными и ушли в файлы (`themes`), для сохранённых настроек: такая тема
 * открывается классической, а не ломает запуск. (Переименованные темы сохраняют прежний номер: «neon» → «Диско»,
 * «clinic» → «Медицина», «bubbles» → «Детская», старые настройки продолжают работать.)
 */
export const REMOVED_THEME_IDS = ['shell', 'armor', 'wasteland', 'neon', 'matrix', 'cosmos'];
/** Названия вынесенных из программы тем (для сообщения при сбросе на классическую). */
const REMOVED_THEME_NAMES: Record<string, string> = { shell: 'Панцири', armor: 'Броня', wasteland: 'Пустошь', neon: 'Диско', matrix: 'Матрица', cosmos: 'Космос' };

/**
 * Миграция настроек при обновлении (8.12.2026): у кого выбрана тема, ставшая отдельным файлом, и файл не загружен, включается
 * классическая, остальные настройки не трогаются. Вернёт текст сообщения (показать один раз) или null. Загруженный ранее файл остаётся.
 */
export function migrateRemovedTheme(): string | null {
  const id = settings.theme;
  if (!REMOVED_THEME_IDS.includes(id) || allThemes().some((t) => t.id === id)) return null;
  settings.theme = 'classic';
  saveSettings();
  return `Тема «${REMOVED_THEME_NAMES[id] ?? id}» теперь отдельный файл, скачайте со страницы выпуска (Вид, Тема, «Где взять темы…»).`;
}

export function themeById(id: string): Theme {
  return allThemes().find((t) => t.id === id) ?? THEMES[0];
}

/** Включить тему: атрибут для CSS и цвета сетки. */
export const systemReducesMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** motion — анимация темы включена; forced — включена вопреки «уменьшить движение» в системе. */
export function applyTheme(id: string, grid: { theme: GridTheme; render: () => void }, motion: boolean, forced = false): void {
  const t = themeById(id);
  const root = document.documentElement;
  if (t.id === 'classic') delete root.dataset.theme; else root.dataset.theme = t.id;
  root.toggleAttribute('data-theme-still', !motion);
  root.toggleAttribute('data-theme-forced', motion && forced);
  root.toggleAttribute('data-theme-light', t.tone === 'light');
  root.toggleAttribute('data-theme-dark', t.tone === 'dark');
  grid.theme = { ...CLASSIC_GRID, ...t.grid };
  // Цвета листа — для полей ввода, лежащих на нём (cell-editor): не цвета окна.
  root.style.setProperty('--sheet-bg', grid.theme.sheetBg);
  root.style.setProperty('--sheet-text', grid.theme.textColor ?? '#000');
  grid.render();
  const moving = motion && (forced || !systemReducesMotion());
  injectFileThemes();
  applyThemeExtras(t.id, (custom.find((c) => c.id === t.id) ?? fileThemes.find((c) => c.id === t.id))?.extras, moving);
}
