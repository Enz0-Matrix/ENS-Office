// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Dialog для общей заставки (app/shared/src/splash.ts). Единый стиль значков ENS-Office: тёмный «чертёжный»
// фон с сеткой, светлая буква E, янтарные детали. Буква E у Dialog составлена из «пузырей беседы»: ствол и три плеча,
// в среднем плече печатают три точки. Янтарный конверт с хвостиком точек в углу (как «мысль» у Text и Table).
// Цвет значка один для всех приложений (синий чертёж), цвет интерфейса (малиновый) на значок не влияет:
// плиту красят переменные --accent на самом .ens-logo. Только CSS и SVG.

import type { LogoSpec } from '../../shared/src/splash';

const DURATION = 2400;

export const dialogLogo: LogoSpec = {
  name: 'ENS-Dialog',
  caption: 'ENS-Dialog',
  viewBox: '0 0 64 64',
  durationMs: DURATION,
  svg: '<g stroke="rgba(255,255,255,.10)" stroke-width=".5"><path d="M8 0V64M0 8H64"/><path d="M16 0V64M0 16H64"/><path d="M24 0V64M0 24H64"/><path d="M32 0V64M0 32H64"/><path d="M40 0V64M0 40H64"/><path d="M48 0V64M0 48H64"/><path d="M56 0V64M0 56H64"/></g><g class="ens-dlg-env"><rect class="ens-dlg-envb" x="5" y="5" width="12" height="8.4" rx="1.6" pathLength="100" fill="none" stroke="#ffb300" stroke-width="1.3"/><path class="ens-dlg-envf" d="M5.8 6.4 L11 10.4 L16.2 6.4" pathLength="100" fill="none" stroke="#ffb300" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="17" r="1.15" fill="#ffb300"/><circle cx="14.6" cy="19.6" r=".7" fill="#ffb300"/></g><rect class="ens-dlg-stem" x="19" y="12" width="8" height="35" rx="3" fill="#e8f0fc"/><rect class="ens-dlg-arm a1" x="30" y="12" width="19" height="8" rx="4" fill="#e8f0fc"/><rect class="ens-dlg-arm a2" x="30" y="25.5" width="15" height="8" rx="4" fill="#e8f0fc"/><rect class="ens-dlg-arm a3" x="30" y="39" width="19" height="8" rx="4" fill="#e8f0fc"/><circle class="ens-dlg-dot d1" cx="34.2" cy="29.5" r="1.3" fill="#1f3f73"/><circle class="ens-dlg-dot d2" cx="37.8" cy="29.5" r="1.3" fill="#1f3f73"/><circle class="ens-dlg-dot d3" cx="41.4" cy="29.5" r="1.3" fill="#1f3f73"/><text class="ens-dlg-sub" x="32" y="60" text-anchor="middle" font-size="6.2" font-weight="700" letter-spacing="1.6" font-family="Segoe UI,Arial,sans-serif" fill="#ffb300">DIALOG</text>',
  css: `
.ens-logo{--accent:#2b579a;--accent-dark:#1f3f73}
.ens-logo .ens-dlg-stem,.ens-logo .ens-dlg-arm{transform-box:fill-box}
.ens-logo .ens-dlg-stem{transform-origin:50% 100%}
.ens-logo .ens-dlg-arm{transform-origin:0 50%}
@keyframes ens-logo-dlg-draw{0%{stroke-dashoffset:100}40%,100%{stroke-dashoffset:0}}
@keyframes ens-logo-dlg-stem{0%{transform:scaleY(0)}30%,100%{transform:scaleY(1)}}
@keyframes ens-logo-dlg-arm1{0%,25%{transform:scaleX(0)}45%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-arm2{0%,38%{transform:scaleX(0)}58%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-arm3{0%,51%{transform:scaleX(0)}71%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-dotshow{0%,58%{opacity:0}66%,100%{opacity:1}}
@keyframes ens-logo-dlg-dot{0%,66%{transform:translateY(0)}73%{transform:translateY(-1.6px)}80%,100%{transform:translateY(0)}}
@keyframes ens-logo-dlg-sub{0%,65%{opacity:0;transform:translateY(2px)}88%,100%{opacity:1;transform:none}}
.ens-logo[data-motion="full"] .ens-dlg-envb,.ens-logo[data-motion="full"] .ens-dlg-envf{stroke-dasharray:100;animation:ens-logo-dlg-draw var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-stem{animation:ens-logo-dlg-stem var(--ens-dur) cubic-bezier(.2,.8,.3,1) var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-arm.a1{animation:ens-logo-dlg-arm1 var(--ens-dur) cubic-bezier(.2,.8,.3,1.2) var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-arm.a2{animation:ens-logo-dlg-arm2 var(--ens-dur) cubic-bezier(.2,.8,.3,1.2) var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-arm.a3{animation:ens-logo-dlg-arm3 var(--ens-dur) cubic-bezier(.2,.8,.3,1.2) var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-dot{transform-box:fill-box;animation:ens-logo-dlg-dotshow var(--ens-dur) linear var(--ens-iter),ens-logo-dlg-dot var(--ens-dur) ease-in-out var(--ens-iter)}
.ens-logo[data-motion="full"] .ens-dlg-dot.d2{animation-delay:0s,.08s}
.ens-logo[data-motion="full"] .ens-dlg-dot.d3{animation-delay:0s,.16s}
.ens-logo[data-motion="full"] .ens-dlg-sub{animation:ens-logo-dlg-sub var(--ens-dur) ease-out var(--ens-iter)}
`,
};
