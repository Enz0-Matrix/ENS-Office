// SPDX-License-Identifier: AGPL-3.0-or-later
// Ctrl+колесо и Ctrl+плюс, минус, 0 меняют масштаб документа, а не всего окна (меню, ленты, панелей), во всех
// редакторах. Браузерный масштаб страницы гасится даже там, где менять нечего (показ слайдов, окна, боковые панели).

export interface ZoomTarget {
  /** Крупнее (1) или мельче (−1). */
  step(dir: 1 | -1): void;
  /** Обычный масштаб (Ctrl+0). */
  reset(): void;
}

/** Щелчок колеса мыши даёт около 100; тачпад шлёт мелкие порции — копим их до этого порога. */
const NOTCH = 50;

export function installZoom(target: ZoomTarget): void {
  let sum = 0;
  // Слушаем на window последними: кто уже обработал событие сам (сетка, лист), отменил его — второй раз не масштабируем.
  window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    const handled = e.defaultPrevented;
    e.preventDefault();
    if (handled || !e.deltaY) return;
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (Math.sign(d) !== Math.sign(sum)) sum = 0;
    sum += d;
    if (Math.abs(sum) < NOTCH) return;
    sum = 0;
    target.step(d < 0 ? 1 : -1);
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const dir = e.code === 'Equal' || e.code === 'NumpadAdd' ? 1 : e.code === 'Minus' || e.code === 'NumpadSubtract' ? -1 : e.code === 'Digit0' || e.code === 'Numpad0' ? 0 : null;
    if (dir === null) return;
    e.preventDefault();
    if (dir) target.step(dir); else target.reset();
  });
}
