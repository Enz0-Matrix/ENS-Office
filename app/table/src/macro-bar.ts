// SPDX-License-Identifier: AGPL-3.0-or-later
// Жёлтая полоса о макросах (ADR-039, этап 0.1): как в Microsoft Office, макросы по умолчанию выключены.
// «Включить содержимое» разрешает запуск макросов книги на время сеанса (`macrosAllowed`): сами по себе,
// при открытии, макросы не выполняются. Исходный файл не трогаем.
import type { Model } from './engine';
import { decideMacros } from './macro-security';
import { activeSecurity, currentPolicy, initPolicy } from './macro-policy';
import { openMacroSecurity } from './macro-security-ui';

/** Книги, для которых пользователь уже ответил на сеансе (включил или отказался). */
const answered = new WeakSet<Model>();
/** Книги, для которых пользователь нажал «Включить содержимое». */
const enabled = new WeakSet<Model>();

/** Можно ли сейчас исполнять макросы книги: по уровням, политике и ответу пользователя. */
export function macrosAllowed(m: Model, filePath?: string): { ok: true } | { ok: false; why: string } {
  if (!currentPolicy()) return { ok: false, why: 'Политика организации ещё не прочитана.' };
  const d = decideMacros(activeSecurity(), filePath);
  if (d.kind === 'on') return { ok: true };
  if (d.kind === 'off-silent') return { ok: false, why: 'Макросы отключены параметрами безопасности.' };
  if (d.canEnable === false) return { ok: false, why: 'Разрешены только подписанные макросы, а подпись пока не проверяется.' };
  return enabled.has(m) ? { ok: true } : { ok: false, why: 'Макросы выключены. Нажмите «Включить содержимое» в жёлтой полосе.' };
}

export interface MacroBarHost {
  /** Подсказка внизу экрана. */
  toast(text: string, ms?: number): void;
  /** Макросы книги стали разрешены: пора запустить Workbook_Open и следить за изменениями. */
  onAllowed?(m: Model): void;
  /** Разрешение могло измениться (настройки безопасности). */
  onSecurity?(m: Model): void;
}

/** В книге есть макросы (части vbaProject.bin). Старый движок: нет. */
export function bookHasMacros(m: Model): boolean {
  try { return m.hasMacros?.() ?? false; } catch { return false; }
}

/** Последняя книга, для которой просили полосу: ответ политики может прийти позже открытия. */
let lastBook: Model | null = null;

/** Показать или скрыть полосу для открытой книги. */
export function updateMacroBar(m: Model, host: MacroBarHost, filePath?: string): void {
  const bar = document.getElementById('macro-bar');
  if (!bar) return;
  lastBook = m;
  // Пока политика организации не прочитана, макросы не считаются разрешёнными: ждём и решаем заново.
  if (!currentPolicy()) {
    bar.hidden = true;
    void initPolicy().then(() => { if (lastBook === m) updateMacroBar(m, host, filePath); });
    return;
  }
  host.onSecurity?.(m);
  if (!bookHasMacros(m) || answered.has(m)) { bar.hidden = true; return; }
  const decision = decideMacros(activeSecurity(), filePath);
  if (decision.kind !== 'ask') {
    bar.hidden = true;
    if (decision.kind === 'on') host.onAllowed?.(m);
    if (decision.kind === 'on') host.toast(decision.why === 'trusted-location' ? 'Книга из доверенного расположения: макросы включены.' : 'Включены все макросы.', 6000);
    return;
  }
  bar.replaceChildren();
  const icon = document.createElement('span');
  icon.className = 'macro-bar-icon';
  icon.textContent = '⚠';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'macro-bar-text';
  text.append(Object.assign(document.createElement('b'), { textContent: 'Предупреждение системы безопасности. ' }),
    `Макросы отключены. В книге есть макросы: они сохранятся в файле без изменений и не будут выполняться.${decision.note ? ` ${decision.note}` : ''}`);
  const on = document.createElement('button');
  on.id = 'macro-bar-enable';
  on.textContent = 'Включить содержимое';
  on.title = 'Включить макросы для этой книги на время сеанса';
  const off = document.createElement('button');
  off.id = 'macro-bar-keep-off';
  off.textContent = 'Не включать';
  off.title = 'Оставить макросы выключенными и скрыть полосу';
  on.addEventListener('click', () => {
    answered.add(m);
    enabled.add(m);
    bar.hidden = true;
    host.onAllowed?.(m);
    host.toast('Макросы книги включены на время сеанса. Запуск: вкладка «Разработчик», «Макросы».', 6000);
  });
  off.addEventListener('click', () => { answered.add(m); bar.hidden = true; });
  const opts = document.createElement('button');
  opts.id = 'macro-bar-options';
  opts.textContent = 'Параметры…';
  opts.title = 'Центр управления безопасностью: уровни макросов и доверенные расположения';
  opts.addEventListener('click', () => openMacroSecurity(() => {}, () => updateMacroBar(m, host, filePath)));
  bar.append(icon, text, ...(decision.canEnable === false ? [] : [on]), off, opts);
  bar.hidden = false;
}
