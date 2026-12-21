// SPDX-License-Identifier: AGPL-3.0-or-later
// Жёлтая полоса о макросах (ADR-039, этап 0.1): как в Microsoft Office, макросы по умолчанию выключены.
// Пока исполнителя VBA нет (этап 2), «Включить содержимое» только запоминает выбор на сеанс: макросы
// сохраняются в файле без изменений, но не выполняются. Исходный файл не трогаем.
import type { Model } from './engine';
import { decideMacros } from './macro-security';
import { activeSecurity, currentPolicy, initPolicy } from './macro-policy';
import { openMacroSecurity } from './macro-security-ui';

/** Книги, для которых пользователь уже ответил на сеансе (включил или отказался). */
const answered = new WeakSet<Model>();

export interface MacroBarHost {
  /** Подсказка внизу экрана. */
  toast(text: string, ms?: number): void;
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
  if (!bookHasMacros(m) || answered.has(m)) { bar.hidden = true; return; }
  const decision = decideMacros(activeSecurity(), filePath);
  if (decision.kind !== 'ask') {
    bar.hidden = true;
    if (decision.kind === 'on') host.toast(decision.why === 'trusted-location' ? 'Книга из доверенного расположения: макросы включены (исполнитель макросов ещё не готов, они только сохраняются).' : 'Включены все макросы (исполнитель макросов ещё не готов, они только сохраняются).', 6000);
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
    bar.hidden = true;
    host.toast('Содержимое включено, но исполнитель макросов ещё не готов: макросы только сохраняются в файле.', 6000);
  });
  off.addEventListener('click', () => { answered.add(m); bar.hidden = true; });
  const opts = document.createElement('button');
  opts.id = 'macro-bar-options';
  opts.textContent = 'Параметры…';
  opts.title = 'Центр управления безопасностью: уровни макросов и доверенные расположения';
  opts.addEventListener('click', () => openMacroSecurity(() => {}, () => updateMacroBar(m, host, filePath)));
  bar.append(icon, text, on, off, opts);
  bar.hidden = false;
}
