// SPDX-License-Identifier: AGPL-3.0-or-later
// События макросов (ADR-039, этап 2.5): Workbook_Open (и Auto_Open), Worksheet_Change, Workbook_SheetChange.
// Срабатывают только при разрешённых макросах. Изменения, сделанные самим макросом или событием,
// новых событий не вызывают. Правка пользователя и то, что сделало событие, отменяются одним Ctrl+Z.
import type { Area, Model } from './engine';
import { macrosAllowed } from './macro-bar';
import { isMacroRunning, parseProject, runMacro, type RunHost } from './macro-run';
import { readFileModules as readModules, type VbaModule } from './macro-viewer';
import type { Module } from '../../shared/src/vba/ast';
import type { Rect } from './vba/excel';

export interface EventHost {
  run: RunHost;
  path(): string | undefined;
  selection(): Rect & { sheet: number };
}

interface Handlers {
  modules: VbaModule[];
  open: { module: string; name: string } | null;
  autoOpen: { module: string; name: string } | null;
  sheetChange: { module: string; name: string } | null;
  /** Обработчик Worksheet_Change по номеру листа. */
  bySheet: Map<number, { module: string; name: string }>;
}

const cache = new WeakMap<Model, Handlers>();
const watched = new WeakSet<Model>();
const opened = new WeakSet<Model>();

/** Код книги изменён: обработчики найти заново. */
export const forgetHandlers = (m: Model): void => { cache.delete(m); };

const proc = (m: Module, name: string) => m.procedures.find((p) => p.name.toLowerCase() === name.toLowerCase());

/** Найти обработчики в проекте: модуль книги по процедурам Workbook_*, модули листов по codeName. */
export function findHandlers(modules: VbaModule[], codeNames: string[]): Handlers {
  const out: Handlers = { modules, open: null, autoOpen: null, sheetChange: null, bySheet: new Map() };
  for (const m of parseProject(modules).modules) {
    const isDocument = modules.find((x) => x.name === m.name)?.kind === 'document';
    const ref = (name: string) => (proc(m, name) ? { module: m.name, name: proc(m, name)!.name } : null);
    if (isDocument) {
      out.open ??= ref('Workbook_Open');
      out.sheetChange ??= ref('Workbook_SheetChange');
      const sheet = codeNames.findIndex((c) => c !== '' && c.toLowerCase() === m.name.toLowerCase());
      const change = ref('Worksheet_Change');
      if (sheet >= 0 && change) out.bySheet.set(sheet, change);
    } else out.autoOpen ??= ref('Auto_Open');
  }
  return out;
}

function handlers(m: Model): Handlers {
  let h = cache.get(m);
  if (!h) cache.set(m, h = findHandlers(readModules(m).modules, m.sheetCodeNames?.() ?? []));
  return h;
}

/** Книга открыта и макросы разрешены (полоса включена, доверенная папка, «включить все»). */
export function bookOpened(m: Model, host: EventHost): void {
  if (!macrosAllowed(m, host.path()).ok || host.run.model() !== m) return;
  watch(m, host);
  if (opened.has(m)) return;
  opened.add(m);
  setTimeout(() => {
    if (host.run.model() !== m) return;
    void (async () => {
      const h = handlers(m);
      if (h.open) await runMacro(host.run, h.modules, h.open, { me: 'workbook' });
      if (h.autoOpen) await runMacro(host.run, h.modules, h.autoOpen, { me: 'workbook' });
    })();
  }, 0);
}

interface Change { sheet: number; rect: Rect }

const union = (a: Rect, b: Rect): Rect => ({ r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) });
const ofArea = (a: Area): Change => ({ sheet: a.sheet, rect: { r1: a.row, c1: a.column, r2: a.row + a.height - 1, c2: a.column + a.width - 1 } });

/** Что меняет вызов движка (по его аргументам). */
function targetOf(method: string, args: unknown[], sel: Rect & { sheet: number }): Change | null {
  const a = args as number[];
  switch (method) {
    case 'setUserInput': return { sheet: a[0], rect: { r1: a[1], c1: a[2], r2: a[1], c2: a[2] } };
    case 'rangeClearContents': return { sheet: a[0], rect: { r1: a[1], c1: a[2], r2: a[3], c2: a[4] } };
    case 'pasteCsvText': return ofArea(args[0] as Area);
    case 'autoFillRows': { const s = ofArea(args[0] as Area); return { sheet: s.sheet, rect: { ...s.rect, r1: s.rect.r2 + 1, r2: a[1] } }; }
    case 'autoFillColumns': { const s = ofArea(args[0] as Area); return { sheet: s.sheet, rect: { ...s.rect, c1: s.rect.c2 + 1, c2: a[1] } }; }
    default: return { sheet: sel.sheet, rect: { r1: sel.r1, c1: sel.c1, r2: sel.r2, c2: sel.c2 } };
  }
}

const METHODS = ['setUserInput', 'rangeClearContents', 'pasteCsvText', 'autoFillRows', 'autoFillColumns', 'pasteFromClipboard', 'pasteFromOtherBook', 'pasteValues', 'pasteValueTexts'] as const;

/** Следить за правками пользователя в этой книге (оборачиваются только методы, меняющие значения). */
function watch(m: Model, host: EventHost): void {
  if (watched.has(m)) return;
  const h = handlers(m);
  if (!h.sheetChange && !h.bySheet.size) return;
  watched.add(m);
  let pending: Change[] = [];
  let mark = 0;
  const flush = () => {
    const changes = pending;
    const from = mark;
    pending = [];
    if (host.run.model() !== m || !macrosAllowed(m, host.path()).ok) return;
    const bySheet = new Map<number, Rect>();
    for (const c of changes) { const r = bySheet.get(c.sheet); bySheet.set(c.sheet, r ? union(r, c.rect) : c.rect); }
    void (async () => {
      const h = handlers(m);
      for (const [sheet, rect] of bySheet) {
        const own = h.bySheet.get(sheet);
        if (own) await runMacro(host.run, h.modules, own, { me: { sheet }, target: { sheet, rect }, undoMark: from });
        if (h.sheetChange) await runMacro(host.run, h.modules, h.sheetChange, { me: 'workbook', target: { sheet, rect }, withSheet: true, undoMark: from });
      }
    })();
  };
  const bag = m as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const method of METHODS) {
    const original = bag[method];
    if (typeof original !== 'function') continue;
    bag[method] = (...args: unknown[]) => {
      if (isMacroRunning()) return original.apply(m, args);
      const before = pending.length ? mark : m.undoMark();
      const result = original.apply(m, args);
      const change = targetOf(method, args, host.selection());
      if (change) {
        if (!pending.length) { mark = before; setTimeout(flush, 0); }
        pending.push(change);
      }
      return result;
    };
  }
}
