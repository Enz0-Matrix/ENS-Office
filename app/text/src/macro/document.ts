// SPDX-License-Identifier: AGPL-3.0-or-later
// Макросы открытого документа и разрешение на их запуск (ADR-039: уровни и жёлтая полоса, как в Office).
// Сами по себе (AutoOpen, Document_Open) макросы не выполняются никогда.
import { fillMacroBar } from '../../../shared/src/macro/bar';
import { activeSecurity, currentPolicy, initPolicy } from '../../../shared/src/macro/policy';
import { decideMacros, setMacroProfile } from '../../../shared/src/macro/security';
import { openMacroSecurity } from '../../../shared/src/macro/security-ui';
import { breakpoints } from '../../../shared/src/macro/debug-ui';
import type { VbaModule } from './vbaproject';

setMacroProfile({ key: 'ens-text.macroSecurity', ofFile: 'документа', files: 'Документы' });

interface State { modules: VbaModule[]; path?: string; enabled: boolean; answered: boolean }
let state: State | null = null;

/** Новый документ в окне: макросы прежнего забываются вместе с разрешением. */
export function setDocumentMacros(modules: VbaModule[] | undefined, path?: string): void {
  breakpoints().clear();
  state = modules?.length ? { modules, path, enabled: false, answered: false } : null;
  updateBar();
}

export const documentMacros = (): VbaModule[] => state?.modules ?? [];

/** Можно ли выполнять макрос: из документа — по уровням, политике и ответу в полосе; из файла .bas — если уровень не запрещает все. */
export function macrosAllowed(source: 'document' | 'file'): { ok: true } | { ok: false; why: string } {
  if (!currentPolicy()) return { ok: false, why: 'Политика организации ещё не прочитана.' };
  const sec = activeSecurity();
  const d = decideMacros(sec, source === 'document' ? state?.path : undefined);
  if (d.kind === 'on') return { ok: true };
  if (sec.level === 'disableAll') return { ok: false, why: 'Макросы отключены параметрами безопасности.' };
  if (sec.level === 'signedOnly') return { ok: false, why: 'Разрешены только подписанные макросы, а подпись пока не проверяется.' };
  // Свой модуль .bas пользователь открывает сам и подтверждает запуск: полоса нужна только макросам из документа.
  return source === 'file' || state?.enabled ? { ok: true } : { ok: false, why: 'Макросы документа выключены. Нажмите «Включить содержимое».' };
}

export function enableDocumentMacros(): void {
  if (state) { state.enabled = true; state.answered = true; }
  updateBar();
}

export function openSecurity(): void {
  void initPolicy().then(() => openMacroSecurity(() => {}, updateBar));
}

function updateBar(): void {
  const bar = document.getElementById('macro-bar');
  if (!bar) return;
  bar.hidden = true;
  if (!state || state.answered) return;
  if (!currentPolicy()) { void initPolicy().then(updateBar); return; }
  const decision = decideMacros(activeSecurity(), state.path);
  if (decision.kind !== 'ask') return;
  const own = state;
  fillMacroBar(bar, {
    message: `Макросы отключены. В документе есть макросы: сами по себе они не выполняются.${decision.note ? ` ${decision.note}` : ''}`,
    onEnable: decision.canEnable === false ? null : enableDocumentMacros,
    enableTitle: 'Разрешить запуск макросов этого документа, пока он открыт',
    onKeepOff: () => { own.answered = true; bar.hidden = true; },
    onOptions: openSecurity,
  });
}
