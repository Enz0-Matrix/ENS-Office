// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Slides для общего каркаса заставки (`app/shared/src/splash.ts`): тот же рисунок, что значок приложения
// (`src-tauri/icons/app-icon.svg`, чертёж пользователя): буква E из элементов презентации (стойка, три миниатюры слайдов,
// строки текста с жёлтой меткой-курсором, полоса-плеер с «play»), овал-«мысль» слева сверху, подпись «ENS» и «SLIDES».
// Запуск: семь частей лежат россыпью; курсор-стрелка по очереди берёт каждую (нажал), перетаскивает на место (отпустил), части
// складываются в логотип, курсор уходит, в конце «магия» (вспышка и искры). «Задумчивость»: курсор снова берёт части, вытягивает
// и возвращает. «Уменьшить движение»: логотип стоит собранным. Только CSS и SVG (Chromium 128); цвета не зависят от акцента.
import type { LogoSpec } from '../../shared/src/splash';

const LIGHT = '#E9F2FC';
const AMBER = '#FFB300';

/** Части: разметка, середина в готовом положении (f) и «россыпью» (s) в координатах рисунка, поворот россыпи, градусы. */
const PIECES = [
  { c: 'e1', f: [177, 190], s: [446, 205], r: 14, svg: `<rect class="e e1" x="158" y="70" width="38" height="240" rx="8" fill="${LIGHT}"/>` }, // стойка
  { c: 'e2', f: [230, 96], s: [52, 290], r: -20, svg: `<rect class="e e2" x="204" y="70" width="52" height="52" rx="6" fill="${LIGHT}"/>` }, // миниатюры слайдов
  { c: 'e3', f: [288, 96], s: [372, 352], r: 24, svg: `<rect class="e e3" x="262" y="70" width="52" height="52" rx="6" fill="${LIGHT}"/>` },
  { c: 'e4', f: [346, 96], s: [60, 190], r: 16, svg: `<rect class="e e4" x="320" y="70" width="52" height="52" rx="6" fill="${LIGHT}"/>` },
  {
    c: 'e5', f: [286, 186], s: [140, 308], r: -9, // строки текста с жёлтой меткой-курсором
    svg: `<g class="e e5"><rect x="204" y="156" width="164" height="11" rx="5" fill="${LIGHT}"/><rect x="204" y="177" width="164" height="11" rx="5" fill="${LIGHT}"/><rect x="204" y="198" width="104" height="11" rx="5" fill="${LIGHT}"/><rect x="316" y="194" width="7" height="22" rx="3" fill="${AMBER}"/></g>`,
  },
  {
    c: 'e6', f: [286, 284], s: [380, 24], r: -10, // полоса-плеер с «play»
    svg: `<g class="e e6"><rect x="207" y="261" width="158" height="46" rx="8" fill="none" stroke="${LIGHT}" stroke-width="7"/><path d="M270 272l26 12-26 12z" fill="${AMBER}"/></g>`,
  },
  {
    c: 'e7', f: [104.5, 67], s: [432, 424], r: 18, // овал-«мысль» с иконкой презентации и двумя кружками-хвостиками
    svg: `<g class="e e7"><g transform="translate(-10 -12)"><ellipse cx="112" cy="66" rx="50" ry="29" fill="#16355A" stroke="${AMBER}" stroke-width="4"/><rect x="85" y="57" width="16" height="13" rx="3" fill="none" stroke="${AMBER}" stroke-width="3"/><rect x="106" y="54" width="20" height="4" rx="2" fill="${AMBER}"/><rect x="106" y="62" width="20" height="4" rx="2" fill="${AMBER}"/><rect x="106" y="70" width="12" height="4" rx="2" fill="${AMBER}"/><path d="M134 55l14 8-14 8z" fill="${AMBER}"/><circle cx="152" cy="104" r="5" fill="${AMBER}"/><circle cx="166" cy="120" r="3" fill="${AMBER}"/></g></g>`,
  },
] as const;
const N = PIECES.length;
const W = 11; // окно одной части в проходе запуска, %: подход 6, перетаскивание 3,5, отпускание 1,5
const SIZE = 5600; // мс, один проход (заставка держится на 0,6 с дольше, чтобы «магия» закончилась)
const EASE = 'cubic-bezier(.4,0,.2,1)';
const f1 = (v: number) => Math.round(v * 10) / 10;
const rel = (p: (typeof PIECES)[number]) => [p.s[0] - p.f[0], p.s[1] - p.f[1]] as const;

/** Курсор: ключевые кадры (доля прохода, x, y, масштаб, прозрачность). Остриё стрелки в точке (0,0) её рисунка. */
type K = [number, number, number, number, number];
const cursorStart = (): K[] => {
  const out: K[] = [[0, 470, 470, 1, 0], [7, 470, 470, 1, 0], [9, 470, 470, 1, 1]];
  PIECES.forEach((p, k) => {
    const T = 6 + W * k;
    out.push([T + 6, p.s[0], p.s[1], 0.82, 1]); // дошёл до части и «нажал»
    out.push([T + 9.5, p.f[0], p.f[1], 0.82, 1]); // перетащил
    out.push([T + 11, p.f[0], p.f[1], 1, 1]); // отпустил
  });
  out.push([88, 470, 470, 1, 0]); // ушёл
  out.push([100, 470, 470, 1, 0]);
  return out.filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0]);
};
const cursorThink = (): K[] => {
  const last = PIECES[N - 1];
  const out: K[] = [[0, last.f[0], last.f[1], 1, 1]];
  PIECES.forEach((p, k) => {
    const T = (100 / N) * k;
    const [dx, dy] = rel(p);
    out.push([T + 4, p.f[0], p.f[1], 1, 1]);
    out.push([T + 5.5, p.f[0], p.f[1], 0.82, 1]);
    out.push([T + 8.5, p.f[0] + dx * 0.4, p.f[1] + dy * 0.4, 0.82, 1]);
    out.push([T + 11.5, p.f[0], p.f[1], 0.82, 1]);
    out.push([T + 13, p.f[0], p.f[1], 1, 1]);
  });
  out.push([100, last.f[0], last.f[1], 1, 1]);
  return out.filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0]);
};
const cursorFrames = (name: string, ks: K[]) =>
  `@keyframes ${name}{${ks.map(([t, x, y, s, o]) => `${f1(t)}%{transform:translate(${f1(x)}px,${f1(y)}px) scale(${s});opacity:${o};animation-timing-function:${EASE}}`).join('')}}`;

/** Часть: лежит россыпью, ждёт курсор, едет на место вместе с ним. */
const pieceStart = (k: number) => {
  const p = PIECES[k];
  const [dx, dy] = rel(p);
  const T = 6 + W * k;
  const away = `translate(${f1(dx)}px,${f1(dy)}px) rotate(${p.r}deg)`;
  return `@keyframes ens-logo-slides-${p.c}{0%{transform:${away};opacity:0}5%,${T + 6}%{transform:${away};opacity:1;animation-timing-function:${EASE}}${T + 9.5}%,100%{transform:none;opacity:1}}`;
};
const pieceThink = (k: number) => {
  const p = PIECES[k];
  const [dx, dy] = rel(p);
  const T = (100 / N) * k;
  const out = `translate(${f1(dx * 0.4)}px,${f1(dy * 0.4)}px) rotate(${f1(p.r * 0.4)}deg)`;
  return `@keyframes ens-logo-slides-think-${p.c}{0%,${f1(T + 5.5)}%{transform:none;animation-timing-function:${EASE}}${f1(T + 8.5)}%{transform:${out};animation-timing-function:${EASE}}${f1(T + 11.5)}%,100%{transform:none}}`;
};

const SPARKS = [[70, 70], [446, 78], [452, 322], [62, 332], [256, 38]];
const spark = (i: number) =>
  `<path class="spark" style="--i:${i};--x:${SPARKS[i][0]}px;--y:${SPARKS[i][1]}px" d="M0-30L8-8L30 0L8 8L0 30L-8 8L-30 0L-8-8Z" fill="#ffe27a"/>`;

export const slidesLogo: LogoSpec = {
  name: 'ENS-Slides',
  viewBox: '0 0 512 512',
  durationMs: SIZE,
  svg:
    `<g transform="translate(256 250) scale(.9) translate(-256 -244)">${PIECES.map((p) => p.svg).join('')}`
    // курсор-стрелка (остриё в начале координат), по умолчанию скрыт: показывается только в анимации
    + '<g class="cur"><path d="M0 0L0 69L18 53L30 80L44 73L32 47L55 47Z" fill="#fff" stroke="#0a1d38" stroke-width="7" stroke-linejoin="round"/></g></g>'
    + '<text x="256" y="395" text-anchor="middle" font-family="Montserrat, DejaVu Sans, Liberation Sans, Arial, sans-serif" font-weight="700" font-size="64" letter-spacing="8" fill="#fff">ENS</text>'
    + `<text x="256" y="432" text-anchor="middle" font-family="DejaVu Sans Mono, Liberation Mono, monospace" font-weight="700" font-size="22" letter-spacing="9" fill="${AMBER}">SLIDES</text>`
    + '<rect class="flash" x="140" y="52" width="232" height="270" rx="22" fill="#fff"/>'
    + SPARKS.map((_, i) => spark(i)).join(''),
  css: `
.ens-logo .ens-logo-plate{background:
  repeating-linear-gradient(0deg,rgba(95,163,224,.16) 0 1px,transparent 1px 8px),
  repeating-linear-gradient(90deg,rgba(95,163,224,.16) 0 1px,transparent 1px 8px),
  radial-gradient(ellipse at 50% 40%,#1D4672 0%,#0B1B30 100%);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 10px 26px rgba(0,0,0,.34)}
.ens-logo .e,.ens-logo .flash{transform-box:fill-box;transform-origin:center}
.ens-logo .cur,.ens-logo .flash,.ens-logo .spark{opacity:0}
.ens-logo .spark{transform:translate(var(--x,0px),var(--y,0px))}
${PIECES.map((_, k) => pieceStart(k)).join('')}
${PIECES.map((_, k) => pieceThink(k)).join('')}
${cursorFrames('ens-logo-slides-cur', cursorStart())}
${cursorFrames('ens-logo-slides-cur-think', cursorThink())}
@keyframes ens-logo-slides-flash{0%,90%{opacity:0}93%{opacity:.4}100%{opacity:0}}
@keyframes ens-logo-slides-spark{0%,90%{opacity:0;transform:var(--t) scale(0)}95%{opacity:1;transform:var(--t) scale(1.25) rotate(25deg)}100%{opacity:0;transform:var(--t) scale(.3) rotate(70deg)}}
${PIECES.map((p) => `.ens-logo[data-motion="full"][data-phase="start"] .${p.c}{animation:ens-logo-slides-${p.c} var(--ens-dur) linear var(--ens-iter)}`).join('\n')}
.ens-logo[data-motion="full"][data-phase="start"] .cur{animation:ens-logo-slides-cur var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .flash{animation:ens-logo-slides-flash var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .spark{--t:translate(var(--x,0px),var(--y,0px));animation:ens-logo-slides-spark calc(var(--ens-dur) * .5) ease-out calc(var(--ens-dur) * .46 + var(--i) * var(--ens-dur) * .006) var(--ens-iter)}
${PIECES.map((p) => `.ens-logo[data-motion="full"][data-phase="think"] .${p.c}{animation:ens-logo-slides-think-${p.c} var(--ens-dur) linear var(--ens-iter)}`).join('\n')}
.ens-logo[data-motion="full"][data-phase="think"] .cur{animation:ens-logo-slides-cur-think var(--ens-dur) linear var(--ens-iter)}`,
  // «Уменьшить движение»: логотип стоит собранным, без анимации (пустая строка).
  softCss: '',
};
