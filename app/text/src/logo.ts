// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Text для общей заставки (app/shared/src/splash.ts): каллиграфическую букву «Е» пишет перо.
// Только CSS и SVG: штрих прорисовывается свойством stroke-dashoffset, перо идёт по тому же пути через offset-path
// (Chromium 55 и новее, на РЕД ОС 7 есть). Движение включено только при data-motion="full"; в мягком режиме
// («уменьшить движение» в системе) логотип стоит собранным и мягко мерцает, перо не показывается.

import type { LogoSpec } from '../../shared/src/splash';

/** Путь буквы «Е»: верхняя петля, перемычка, нижний завиток. Один штрих, его же повторяет перо. */
const E_PATH = 'M47 15 C41 9 25 8 21 19 C17 30 30 31 39 29 C29 32 15 37 19 46 C23 55 40 55 49 45';

/** Время одного прохода, мс: письмо занимает примерно три четверти, затем пауза на готовой букве. */
const DURATION = 2400;

export const textLogo: LogoSpec = {
  name: 'ENS-Text',
  caption: 'ENS-Text',
  viewBox: '0 0 64 64',
  durationMs: DURATION,
  svg:
    // Сетка тетради на подложке, тонкая: подложка у каркаса общая, сетка задаёт «бумагу» текстового редактора.
    '<g class="ens-text-grid" stroke="rgba(255,255,255,.10)" stroke-width=".5">'
    + Array.from({ length: 7 }, (_, i) => `<path d="M${(i + 1) * 8} 0V64M0 ${(i + 1) * 8}H64"/>`).join('')
    + '</g>'
    // Пузырёк «T» (как в значке программы): появляется, когда буква дописана.
    + '<g class="ens-text-bubble"><ellipse cx="14" cy="12" rx="6" ry="4.4" fill="none" stroke="#f0a43a" stroke-width="1.2"/>'
    + '<text x="14" y="13.9" text-anchor="middle" font-size="5.6" font-family="Georgia,serif" fill="#f0a43a">T</text></g>'
    // Буква «Е» одним штрихом.
    + `<path class="ens-text-e" d="${E_PATH}" pathLength="100" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
    // Подпись «TEXT» под буквой.
    + '<text class="ens-text-sub" x="32" y="61" text-anchor="middle" font-size="6.4" font-weight="700" letter-spacing="2" font-family="Segoe UI,Arial,sans-serif" fill="#fff">TEXT</text>'
    // Перо: остриё в начале координат, наклонено; едет по пути E_PATH.
    + '<g class="ens-text-pen"><path d="M0 0 L-3.4 -10.5 L-1.2 -11.8 L2.4 -1.6 Z" fill="#ffd9a0" stroke="#7a4a12" stroke-width=".6" stroke-linejoin="round"/>'
    + '<path d="M-1.2 -11.8 L-0.6 -17 L1.8 -16.3 L2.4 -1.6" fill="#f0a43a" stroke="#7a4a12" stroke-width=".6" stroke-linejoin="round"/></g>',
  css: `
.ens-logo .ens-text-pen{opacity:0;offset-path:path("${E_PATH}");offset-rotate:0deg;offset-distance:0%}
.ens-logo .ens-text-bubble,.ens-logo .ens-text-sub{opacity:1}
@keyframes ens-logo-text-draw{0%{stroke-dashoffset:100}78%,100%{stroke-dashoffset:0}}
@keyframes ens-logo-text-pen{0%{offset-distance:0%;opacity:0}4%{opacity:1}78%{offset-distance:100%;opacity:1}86%,100%{offset-distance:100%;opacity:0}}
@keyframes ens-logo-text-show{0%,70%{opacity:0}90%,100%{opacity:1}}
@keyframes ens-logo-text-sub{0%,60%{opacity:0;transform:translateY(2px)}85%,100%{opacity:1;transform:none}}
.ens-logo[data-motion="full"] .ens-text-e{stroke-dasharray:100;animation:ens-logo-text-draw var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-text-pen{animation:ens-logo-text-pen var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-text-bubble{animation:ens-logo-text-show var(--ens-dur) ease-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-text-sub{animation:ens-logo-text-sub var(--ens-dur) ease-out var(--ens-iter)}
`,
};
