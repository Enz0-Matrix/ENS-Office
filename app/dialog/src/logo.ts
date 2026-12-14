// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Dialog для общей заставки (app/shared/src/splash.ts): конверт, из него выглядывает пузырь беседы,
// три точки «печатают». Только CSS и SVG. Движение включено при data-motion="full"; в мягком режиме
// («уменьшить движение» в системе) логотип стоит собранным и мягко мерцает.

import type { LogoSpec } from '../../shared/src/splash';

const DURATION = 2200;

export const dialogLogo: LogoSpec = {
  name: 'ENS-Dialog',
  caption: 'ENS-Dialog',
  viewBox: '0 0 64 64',
  durationMs: DURATION,
  svg:
    '<rect class="ens-dlg-body" x="9" y="24" width="40" height="28" rx="4" pathLength="100" fill="none" stroke="#fff" stroke-width="3"/>'
    + '<path class="ens-dlg-flap" d="M10 27 L29 42 L48 27" pathLength="100" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<g class="ens-dlg-bubble"><path d="M34 8h20a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-9l-6 5v-5h-5a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z" fill="#ffc857"/>'
    + '<circle class="ens-dlg-dot d1" cx="38" cy="17" r="1.9" fill="#1f6f8b"/><circle class="ens-dlg-dot d2" cx="44" cy="17" r="1.9" fill="#1f6f8b"/><circle class="ens-dlg-dot d3" cx="50" cy="17" r="1.9" fill="#1f6f8b"/></g>',
  css: `
.ens-logo .ens-dlg-bubble{transform-box:fill-box;transform-origin:20% 100%}
@keyframes ens-logo-dlg-draw{0%{stroke-dashoffset:100}45%,100%{stroke-dashoffset:0}}
@keyframes ens-logo-dlg-flap{0%,30%{stroke-dashoffset:100}55%,100%{stroke-dashoffset:0}}
@keyframes ens-logo-dlg-pop{0%,50%{opacity:0;transform:scale(.3)}68%{opacity:1;transform:scale(1.12)}80%,100%{opacity:1;transform:scale(1)}}
@keyframes ens-logo-dlg-dot{0%,70%{transform:translateY(0)}77%{transform:translateY(-3px)}84%,100%{transform:translateY(0)}}
.ens-logo[data-motion="full"] .ens-dlg-body{stroke-dasharray:100;animation:ens-logo-dlg-draw var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-flap{stroke-dasharray:100;animation:ens-logo-dlg-flap var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-bubble{animation:ens-logo-dlg-pop var(--ens-dur) ease-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-dot{transform-box:fill-box;animation:ens-logo-dlg-dot var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-dot.d2{animation-delay:.09s}
.ens-logo[data-motion="full"] .ens-dlg-dot.d3{animation-delay:.18s}
`,
};
