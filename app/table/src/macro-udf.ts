// SPDX-License-Identifier: AGPL-3.0-or-later
// Подключение функций VBA к формулам книги (ADR-039, UDF): только при разрешённых макросах.
import type { Model } from './engine';
import { macrosAllowed } from './macro-bar';
import { parseProject } from './macro-run';
import { readFileModules as readModules } from './macro-viewer';
import { udfHandler, udfNames } from './vba/udf';

export interface UdfHost {
  model(): Model;
  path(): string | undefined;
  decimal(): string;
  refresh(): void;
  toast(text: string, ms?: number): void;
}

const registered = new WeakSet<Model>();

/** Код книги изменён: подключить функции заново. */
export function reloadUserFunctions(m: Model, host: UdfHost): void {
  if (registered.delete(m)) m.setUserFunctions?.([], () => undefined);
  syncUserFunctions(m, host);
}

/** Привести подключение функций в соответствие с тем, разрешены ли макросы книги сейчас. */
export function syncUserFunctions(m: Model, host: UdfHost): void {
  if (!m.setUserFunctions || host.model() !== m) return;
  const allowed = macrosAllowed(m, host.path()).ok;
  if (!allowed) {
    if (registered.delete(m)) { m.setUserFunctions([], () => undefined); host.refresh(); }
    return;
  }
  if (registered.has(m)) return;
  const { modules } = readModules(m);
  const project = parseProject(modules).modules;
  const documents = new Set(modules.filter((x) => x.kind === 'document').map((x) => x.name));
  const functions = udfNames(project, documents);
  if (!functions.length) return;
  registered.add(m);
  const handler = udfHandler(project, functions, host.decimal(), (why) => host.toast(why, 12000));
  m.setUserFunctions(functions.map((f) => f.name), handler as (name: string, args: unknown[]) => unknown);
  m.evaluate();
  host.refresh();
}
