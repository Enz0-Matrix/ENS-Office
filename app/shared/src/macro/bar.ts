// SPDX-License-Identifier: AGPL-3.0-or-later
// Жёлтая полоса о макросах, как в Microsoft Office: общая для редакторов (ADR-039, ADR-047).

export interface MacroBarContent {
  /** Текст после «Предупреждение системы безопасности». */
  message: string;
  /** null — включить нельзя (только подписанные). */
  onEnable: (() => void) | null;
  enableTitle: string;
  onKeepOff: () => void;
  onOptions: () => void;
}

export function fillMacroBar(bar: HTMLElement, c: MacroBarContent): void {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>) => Object.assign(document.createElement(tag), props);
  const icon = make('span', { className: 'macro-bar-icon', textContent: '⚠' });
  icon.setAttribute('aria-hidden', 'true');
  const text = make('span', { className: 'macro-bar-text' });
  text.append(make('b', { textContent: 'Предупреждение системы безопасности. ' }), c.message);
  const button = (id: string, textContent: string, title: string, run: () => void) => {
    const b = make('button', { id, textContent, title, type: 'button' });
    b.addEventListener('click', run);
    return b;
  };
  bar.replaceChildren(icon, text,
    ...(c.onEnable ? [button('macro-bar-enable', 'Включить содержимое', c.enableTitle, c.onEnable)] : []),
    button('macro-bar-keep-off', 'Не включать', 'Оставить макросы выключенными и скрыть полосу', c.onKeepOff),
    button('macro-bar-options', 'Параметры…', 'Центр управления безопасностью: уровни макросов и доверенные расположения', c.onOptions));
  bar.hidden = false;
}
