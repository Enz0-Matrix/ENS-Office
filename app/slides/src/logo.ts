// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Slides для общего каркаса заставки (`app/shared/src/splash.ts`): лист, четыре строки текста, метка с «плюсом».
// Запуск: части влетают с разных сторон и складываются в логотип. «Задумчивость»: части по очереди чуть отходят и возвращаются.
// Только CSS и SVG (Chromium 128). Рисунок в координатах 64×64 повторяет `src-tauri/icons/app-icon.svg` без своей подложки.
import type { LogoSpec } from '../../shared/src/splash';

/** Часть логотипа: класс, смещение откуда влетает (в единицах viewBox), поворот и номер в лесенке задержек. */
const PARTS = [
  { c: 'sheet', fx: 0, fy: 14, fr: -8, i: 0 },
  { c: 'l1', fx: -22, fy: -4, fr: 0, i: 1 },
  { c: 'l2', fx: 24, fy: -2, fr: 0, i: 2 },
  { c: 'l3', fx: -24, fy: 4, fr: 0, i: 3 },
  { c: 'l4', fx: 22, fy: 6, fr: 0, i: 4 },
  { c: 'tag', fx: 18, fy: 24, fr: 40, i: 5 },
  { c: 'plus', fx: 0, fy: -20, fr: 0, i: 6 },
] as const;

const partVars = PARTS.map((p) => `.ens-logo .${p.c}{--fx:${p.fx}px;--fy:${p.fy}px;--fr:${p.fr}deg;--i:${p.i}}`).join('');

export const slidesLogo: LogoSpec = {
  name: 'ENS-Slides',
  viewBox: '0 0 64 64',
  durationMs: 1500,
  svg:
    '<rect class="p sheet" x="14" y="12" width="36" height="40" rx="2.5" fill="#fff"/>'
    + '<g stroke="#2b579a" stroke-width="1.75" stroke-linecap="round" fill="none">'
    + '<line class="p l1" x1="18" y1="22" x2="46" y2="22"/>'
    + '<line class="p l2" x1="18" y1="28" x2="46" y2="28"/>'
    + '<line class="p l3" x1="18" y1="34" x2="46" y2="34"/>'
    + '<line class="p l4" x1="18" y1="40" x2="34" y2="40"/>'
    + '</g>'
    + '<rect class="p tag" x="36" y="37" width="10" height="10" rx="1.5" fill="#1f3f73"/>'
    + '<path class="p plus" d="M39 40h4M41 40v5" stroke="#fff" stroke-width="1.75" stroke-linecap="round" fill="none"/>',
  css: `${partVars}
.ens-logo .p{transform-box:fill-box;transform-origin:center}
@keyframes ens-logo-slides-in{
  0%{transform:translate(var(--fx),var(--fy)) rotate(var(--fr)) scale(.55);opacity:0}
  55%{opacity:1}
  100%{transform:none;opacity:1}}
@keyframes ens-logo-slides-think{
  0%,100%{transform:none}
  30%{transform:translate(calc(var(--fx) * .16),calc(var(--fy) * .16)) rotate(calc(var(--fr) * .18)) scale(.94)}
  60%{transform:none}}
.ens-logo[data-motion="full"][data-phase="start"] .p{
  animation:ens-logo-slides-in calc(var(--ens-dur) * .55) cubic-bezier(.2,.8,.25,1) calc(var(--i) * var(--ens-dur) * .075) var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="think"] .p{
  animation:ens-logo-slides-think var(--ens-dur) ease-in-out calc(var(--i) * var(--ens-dur) * .06) var(--ens-iter)}`,
};
