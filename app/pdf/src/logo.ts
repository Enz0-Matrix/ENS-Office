// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-PDF в общем синем «чертёжном» стиле пакета: буква E из стойки и трёх листов-перекладин, перо правки
// и подпись «ENS» и «PDF». Только CSS и SVG (Chromium 128).

import type { LogoSpec } from '../../shared/src/splash';

const LIGHT = '#E9F2FC';
const AMBER = '#FFB300';
const bar = (cls: string, y: number, w: number) =>
  `<g class="p ${cls}"><path d="M204 ${y}h${w - 18}l18 18v40H204z" fill="${LIGHT}"/><path d="M${204 + w - 18} ${y}v18h18z" fill="#9dbfe4"/>`
  + `<path d="M218 ${y + 22}h${w - 56}M218 ${y + 38}h${w - 40}" stroke="#16355A" stroke-width="6" stroke-linecap="round"/></g>`;

export const pdfLogo: LogoSpec = {
  name: 'ENS-PDF',
  viewBox: '0 0 512 512',
  durationMs: 1800,
  svg:
    `<rect class="p a" x="140" y="70" width="46" height="250" rx="8" fill="${LIGHT}"/>`
    + bar('b', 70, 170) + bar('c', 166, 130) + bar('d', 262, 170)
    + `<g class="p e"><g transform="translate(372 232) rotate(40)"><rect x="-13" y="-112" width="26" height="96" rx="6" fill="${AMBER}"/><path d="M-13-16h26L0 18z" fill="#ffe27a"/></g></g>`
    + '<text x="256" y="395" text-anchor="middle" font-family="Montserrat, DejaVu Sans, Liberation Sans, Arial, sans-serif" font-weight="700" font-size="64" letter-spacing="8" fill="#fff">ENS</text>'
    + `<text x="256" y="434" text-anchor="middle" font-family="DejaVu Sans Mono, Liberation Mono, monospace" font-weight="700" font-size="26" letter-spacing="12" fill="${AMBER}">PDF</text>`,
  css: `
.ens-logo .ens-logo-plate{background:
  repeating-linear-gradient(0deg,rgba(95,163,224,.16) 0 1px,transparent 1px 8px),
  repeating-linear-gradient(90deg,rgba(95,163,224,.16) 0 1px,transparent 1px 8px),
  radial-gradient(ellipse at 50% 40%,#1D4672 0%,#0B1B30 100%);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 10px 26px rgba(0,0,0,.34)}
@keyframes ens-logo-pdf-in{0%{opacity:0;transform:translate(var(--dx),var(--dy))}100%{opacity:1;transform:none}}
.ens-logo[data-motion="full"] .p{animation:ens-logo-pdf-in calc(var(--ens-dur) * .45) cubic-bezier(.2,.7,.2,1) calc(var(--ens-dur) * var(--d)) both}
.ens-logo .a{--dx:-90px;--dy:0px;--d:0}
.ens-logo .b{--dx:90px;--dy:-60px;--d:.12}
.ens-logo .c{--dx:120px;--dy:0px;--d:.24}
.ens-logo .d{--dx:90px;--dy:60px;--d:.36}
.ens-logo .e{--dx:70px;--dy:-110px;--d:.55}`,
  softCss: '',
};
