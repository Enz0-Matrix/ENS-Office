// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Dialog для общей заставки (app/shared/src/splash.ts). Единый стиль значков ENS-Office: тёмный «чертёжный»
// фон с сеткой, светлая буква E, янтарные детали. У Dialog буква E составлена из «пузырей беседы», а её части это
// магистрали (дороги: ствол и три плеча с пунктиром), по которым ездят письма, документы, сообщения, картинки и звук.
// Заставка при запуске: буква вырастает, грузы собираются по дорогам и остаются на своих местах (значок в статике выглядит так же).
// «Задумчивость»: грузы бегут по магистрали по кругу (появились, проехали, исчезли). «Уменьшить движение»: статичный значок.
// Цвет значка один для всех приложений (синий чертёж), цвет интерфейса (ягодный) на значок не влияет: плиту красят переменные
// --accent на самом .ens-logo. Только CSS и SVG (offset-path, Chromium 55 и новее; на Chromium 128 есть), без скриптов.

import type { LogoSpec } from '../../shared/src/splash';

const DURATION = 2600;

export const dialogLogo: LogoSpec = {
  name: 'ENS-Dialog',
  caption: 'ENS-Dialog',
  viewBox: '0 0 64 64',
  durationMs: DURATION,
  svg: '<g stroke="rgba(255,255,255,.10)" stroke-width=".5"><path d="M8 0V64M0 8H64"/><path d="M16 0V64M0 16H64"/><path d="M24 0V64M0 24H64"/><path d="M32 0V64M0 32H64"/><path d="M40 0V64M0 40H64"/><path d="M48 0V64M0 48H64"/><path d="M56 0V64M0 56H64"/></g><rect class="ens-dlg-stem" x="19" y="12" width="8" height="35" rx="3" fill="#e8f0fc"/><rect class="ens-dlg-arm a1" x="26" y="12" width="23" height="8" rx="4" fill="#e8f0fc"/><rect class="ens-dlg-arm a2" x="26" y="25.5" width="19" height="8" rx="4" fill="#e8f0fc"/><rect class="ens-dlg-arm a3" x="26" y="39" width="23" height="8" rx="4" fill="#e8f0fc"/><path class="ens-dlg-road" d="M49 16H23V43H49M23 29.5H45" fill="none" stroke="#1f3f73" stroke-opacity=".38" stroke-width=".55" stroke-linecap="round" stroke-dasharray="1.3 1.3"/><g class="ens-dlg-p p1 m" style="--k:0;--rest:10%"><rect x="-2.7" y="-1.9" width="5.4" height="3.8" rx=".6" fill="#ffb300" stroke="#1f3f73" stroke-width=".45" stroke-linejoin="round"/><path d="M-2.5 -1.5 L0 .5 L2.5 -1.5" fill="none" stroke="#1f3f73" stroke-width=".45" stroke-linejoin="round"/></g><g class="ens-dlg-p p2 m" style="--k:1;--rest:38%"><path d="M-2 -2.7 H.8 L2.3 -1.2 V2.7 H-2 Z" fill="#ffb300" stroke="#1f3f73" stroke-width=".45" stroke-linejoin="round"/><path d="M-1 -.4 H1.3 M-1 .9 H1.3" stroke="#1f3f73" stroke-width=".4" fill="none"/></g><g class="ens-dlg-p p3 m" style="--k:2;--rest:64%"><path d="M-2.7 -2.1 H2.7 a.6.6 0 0 1 .6 .6 V1 a.6.6 0 0 1 -.6 .6 H-.6 L-2 3 V1.6 H-2.7 a.6.6 0 0 1 -.6 -.6 V-1.5 a.6.6 0 0 1 .6 -.6 Z" fill="#ffb300" stroke="#1f3f73" stroke-width=".45" stroke-linejoin="round"/></g><g class="ens-dlg-p p4 m" style="--k:3;--rest:90%"><rect x="-2.7" y="-2.1" width="5.4" height="4.2" rx=".7" fill="#ffb300" stroke="#1f3f73" stroke-width=".45" stroke-linejoin="round"/><path d="M-.9 -1.1 L1.3 0 L-.9 1.1 Z" fill="#1f3f73"/></g><g class="ens-dlg-p p5 s" style="--k:0;--rest:80%"><path d="M-2.2 .9 V-.9 M-.75 1.7 V-1.7 M.75 2.3 V-2.3 M2.2 1.3 V-1.3" fill="none" stroke="#ffb300" stroke-width="1.15" stroke-linecap="round"/><path d="M-2.2 .9 V-.9 M-.75 1.7 V-1.7 M.75 2.3 V-2.3 M2.2 1.3 V-1.3" fill="none" stroke="#1f3f73" stroke-width=".35" stroke-linecap="round" opacity=".55"/></g><text class="ens-dlg-sub" x="32" y="60" text-anchor="middle" font-size="6.2" font-weight="700" letter-spacing="1.6" font-family="Segoe UI,Arial,sans-serif" fill="#ffb300">DIALOG</text>',
  css: `
.ens-logo{--accent:#2b579a;--accent-dark:#1f3f73}
.ens-logo .ens-dlg-stem,.ens-logo .ens-dlg-arm{transform-box:fill-box}
.ens-logo .ens-dlg-stem{transform-origin:50% 100%}
.ens-logo .ens-dlg-arm{transform-origin:0 50%}
.ens-logo .ens-dlg-p{offset-rotate:0deg;offset-distance:var(--rest)}
.ens-logo .ens-dlg-p.m{offset-path:path("M49 16H23V43H49")}
.ens-logo .ens-dlg-p.s{offset-path:path("M23 29.5H45")}
@keyframes ens-logo-dlg-stem{0%{transform:scaleY(0)}28%,100%{transform:scaleY(1)}}
@keyframes ens-logo-dlg-arm1{0%,18%{transform:scaleX(0)}38%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-arm2{0%,30%{transform:scaleX(0)}48%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-arm3{0%,40%{transform:scaleX(0)}58%,100%{transform:scaleX(1)}}
@keyframes ens-logo-dlg-road{0%,50%{opacity:0}70%,100%{opacity:1}}
@keyframes ens-logo-dlg-sub{0%,70%{opacity:0;transform:translateY(2px)}92%,100%{opacity:1;transform:none}}
@keyframes ens-logo-dlg-in{0%{offset-distance:0%;opacity:0}12%{opacity:1}100%{offset-distance:var(--rest);opacity:1}}
@keyframes ens-logo-dlg-flow{0%{offset-distance:0%;opacity:0}9%{opacity:1}91%{opacity:1}100%{offset-distance:100%;opacity:0}}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-stem{animation:ens-logo-dlg-stem var(--ens-dur) cubic-bezier(.2,.8,.3,1) var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-arm.a1{animation:ens-logo-dlg-arm1 var(--ens-dur) cubic-bezier(.2,.8,.3,1.15) var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-arm.a2{animation:ens-logo-dlg-arm2 var(--ens-dur) cubic-bezier(.2,.8,.3,1.15) var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-arm.a3{animation:ens-logo-dlg-arm3 var(--ens-dur) cubic-bezier(.2,.8,.3,1.15) var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-road{animation:ens-logo-dlg-road var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-sub{animation:ens-logo-dlg-sub var(--ens-dur) ease-out var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-p{animation:ens-logo-dlg-in calc(var(--ens-dur) * .55) cubic-bezier(.3,.7,.3,1) calc(var(--ens-dur) * (.38 + var(--k) * .07)) both}
.ens-logo[data-motion="full"][data-phase="start"] .ens-dlg-p.s{animation-delay:calc(var(--ens-dur) * .62)}
.ens-logo[data-motion="full"][data-phase="think"] .ens-dlg-p.m{animation:ens-logo-dlg-flow calc(var(--ens-dur) * 1.5) linear infinite;animation-delay:calc(var(--ens-dur) * var(--k) * -.375)}
.ens-logo[data-motion="full"][data-phase="think"] .ens-dlg-p.s{animation:ens-logo-dlg-flow calc(var(--ens-dur) * .9) linear infinite;animation-delay:calc(var(--ens-dur) * -.3)}
`,
};
