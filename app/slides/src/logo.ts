// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Slides для общего каркаса заставки (`app/shared/src/splash.ts`) в едином стиле значков ENS-Office:
// тёмная «чертёжная» подложка, светлая буква E (здесь на экране доски), жёлтая перекладина и метка «показ», три опоры.
// Запуск: части влетают с разных сторон и складываются в значок. «Задумчивость»: части по очереди чуть отходят и возвращаются.
// Только CSS и SVG (Chromium 128). Цвета не зависят от акцента интерфейса: значки всех редакторов одного цвета.
import type { LogoSpec } from '../../shared/src/splash';

/** Часть логотипа: класс, смещение откуда влетает (в единицах viewBox), поворот и номер в лесенке задержек. */
const PARTS = [
  { c: 'board', fx: 0, fy: 16, fr: -6, i: 0 },
  { c: 'bar', fx: -24, fy: -6, fr: 0, i: 1 },
  { c: 'e', fx: 20, fy: -10, fr: 0, i: 2 },
  { c: 'leg1', fx: -16, fy: 22, fr: -10, i: 3 },
  { c: 'leg2', fx: 0, fy: 24, fr: 0, i: 4 },
  { c: 'leg3', fx: 16, fy: 22, fr: 10, i: 5 },
  { c: 'tag', fx: -14, fy: -16, fr: -20, i: 6 },
] as const;

const partVars = PARTS.map((p) => `.ens-logo .${p.c}{--fx:${p.fx}px;--fy:${p.fy}px;--fr:${p.fr}deg;--i:${p.i}}`).join('');

export const slidesLogo: LogoSpec = {
  name: 'ENS-Slides',
  viewBox: '0 0 64 64',
  durationMs: 1500,
  svg:
    '<rect class="p board" x="11" y="14" width="42" height="28" rx="2" fill="#eef4ff"/>'
    + '<rect class="p bar" x="9" y="11" width="46" height="3.2" rx="1.6" fill="#ffc21a"/>'
    + '<path class="p e" d="M26 20H40M26 20V36M26 28H38M26 36H40" stroke="#14325e" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
    + '<g stroke="#8fb8f0" stroke-width="1.8" stroke-linecap="round" fill="none">'
    + '<line class="p leg1" x1="32" y1="43" x2="23" y2="57"/>'
    + '<line class="p leg2" x1="32" y1="43" x2="32" y2="57"/>'
    + '<line class="p leg3" x1="32" y1="43" x2="41" y2="57"/>'
    + '</g>'
    + '<g class="p tag"><rect x="9" y="3" width="9" height="6" rx="1.4" fill="none" stroke="#ffc21a" stroke-width="1.2"/><path d="M12.4 4.6v2.8l2.6-1.4z" fill="#ffc21a"/></g>',
  css: `${partVars}
.ens-logo .ens-logo-plate{background:
  repeating-linear-gradient(0deg,rgba(143,184,240,.10) 0 1px,transparent 1px 8px),
  repeating-linear-gradient(90deg,rgba(143,184,240,.10) 0 1px,transparent 1px 8px),
  radial-gradient(ellipse at 50% 40%,#1b4177 0%,#0f2a4d 70%,#0a1d38 100%);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 10px 26px rgba(0,0,0,.34)}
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
