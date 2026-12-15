// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Slides для общего каркаса заставки (`app/shared/src/splash.ts`) в едином стиле значков ENS-Office:
// тёмная «чертёжная» подложка, доска-экран с буквой E на штативе, жёлтая перекладина и метка «показ».
// Запуск: четыре части буквы E лежат на доске россыпью; курсор-стрелка по очереди берёт каждую (нажал), перетаскивает на место
// (отпустил), части складываются в E, курсор уходит, и в конце «магия»: вспышка и искры.
// «Задумчивость»: курсор снова берёт части по очереди, чуть вытягивает и возвращает на место.
// «Уменьшить движение»: логотип стоит собранным (без движения). Только CSS и SVG (Chromium 128); цвета не зависят от акцента.
import type { LogoSpec } from '../../shared/src/splash';

/** Части буквы E: серединa в готовом положении (F), середина «россыпью» (S) в единицах viewBox 64×64, поворот россыпи. */
const PIECES = [
  { c: 'e1', line: [26, 20, 26, 36], f: [26, 28], s: [44, 24], r: 18 }, // стойка
  { c: 'e2', line: [26, 20, 40, 20], f: [33, 20], s: [17, 36], r: -14 }, // верхняя перекладина
  { c: 'e3', line: [26, 28, 38, 28], f: [32, 28], s: [45, 37], r: 28 }, // средняя
  { c: 'e4', line: [26, 36, 40, 36], f: [33, 36], s: [20, 19], r: 10 }, // нижняя
] as const;

const SIZE = 3800; // мс, один проход (заставка держится на 0,6 с дольше, чтобы «магия» успела закончиться)
const EASE = 'cubic-bezier(.4,0,.2,1)';
const f1 = (v: number) => Math.round(v * 10) / 10;
const rel = (p: (typeof PIECES)[number]) => [p.s[0] - p.f[0], p.s[1] - p.f[1]] as const;

/** Курсор: ключевые кадры (доля прохода, x, y, масштаб, прозрачность). Остриё стрелки в точке (0,0) её рисунка. */
type K = [number, number, number, number, number];
const cursorStart = (): K[] => {
  const out: K[] = [[0, 56, 54, 1, 0], [7, 56, 54, 1, 0], [9, 56, 54, 1, 1]];
  PIECES.forEach((p, k) => {
    const T = 6 + 21 * k;
    out.push([T + 9 + 2, p.s[0], p.s[1], 0.82, 1]); // дошёл до части и «нажал»
    out.push([T + 19, p.f[0], p.f[1], 0.82, 1]); // перетащил
    out.push([T + 21, p.f[0], p.f[1], 1, 1]); // отпустил
  });
  out.push([93, 58, 58, 1, 0]); // ушёл
  out.push([100, 58, 58, 1, 0]);
  return out.sort((a, b) => a[0] - b[0]).filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0]);
};
const cursorThink = (): K[] => {
  const out: K[] = [];
  const last = PIECES[PIECES.length - 1];
  out.push([0, last.f[0], last.f[1], 1, 1]);
  PIECES.forEach((p, k) => {
    const T = 25 * k;
    const [dx, dy] = rel(p);
    out.push([T + 8, p.f[0], p.f[1], 1, 1]);
    out.push([T + 10, p.f[0], p.f[1], 0.82, 1]);
    out.push([T + 15, p.f[0] + dx * 0.5, p.f[1] + dy * 0.5, 0.82, 1]);
    out.push([T + 20, p.f[0], p.f[1], 0.82, 1]);
    out.push([T + 22, p.f[0], p.f[1], 1, 1]);
  });
  out.push([100, last.f[0], last.f[1], 1, 1]);
  return out.filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0]);
};
const cursorFrames = (name: string, ks: K[]) =>
  `@keyframes ${name}{${ks.map(([t, x, y, s, o]) => `${f1(t)}%{transform:translate(${f1(x)}px,${f1(y)}px) scale(${s});opacity:${o};animation-timing-function:${EASE}}`).join('')}}`;

/** Часть E: лежит россыпью, ждёт курсор, едет на место вместе с ним. */
const pieceStart = (k: number) => {
  const p = PIECES[k];
  const [dx, dy] = rel(p);
  const T = 6 + 21 * k;
  const away = `translate(${f1(dx)}px,${f1(dy)}px) rotate(${p.r}deg)`;
  return `@keyframes ens-logo-slides-${p.c}{0%{transform:${away};opacity:0}5%,${T + 11}%{transform:${away};opacity:1;animation-timing-function:${EASE}}${T + 19}%,100%{transform:none;opacity:1}}`;
};
const pieceThink = (k: number) => {
  const p = PIECES[k];
  const [dx, dy] = rel(p);
  const T = 25 * k;
  const out = `translate(${f1(dx * 0.5)}px,${f1(dy * 0.5)}px) rotate(${f1(p.r * 0.5)}deg)`;
  return `@keyframes ens-logo-slides-think-${p.c}{0%,${T + 10}%{transform:none;animation-timing-function:${EASE}}${T + 15}%{transform:${out};animation-timing-function:${EASE}}${T + 20}%,100%{transform:none}}`;
};

const SPARKS = [[13, 13], [52, 12], [53, 43], [11, 42], [32, 9]];
const spark = (i: number) => `<path class="spark" style="--i:${i};--x:${SPARKS[i][0]}px;--y:${SPARKS[i][1]}px" d="M0-4L1-1L4 0L1 1L0 4L-1 1L-4 0L-1-1Z" fill="#ffe27a"/>`;

export const slidesLogo: LogoSpec = {
  name: 'ENS-Slides',
  viewBox: '0 0 64 64',
  durationMs: SIZE,
  svg:
    '<rect class="b board" x="11" y="14" width="42" height="28" rx="2" fill="#eef4ff"/>'
    + '<rect class="b bar" x="9" y="11" width="46" height="3.2" rx="1.6" fill="#ffc21a"/>'
    + '<g stroke="#8fb8f0" stroke-width="1.8" stroke-linecap="round" fill="none" class="b">'
    + '<line x1="32" y1="43" x2="23" y2="57"/><line x1="32" y1="43" x2="32" y2="57"/><line x1="32" y1="43" x2="41" y2="57"/></g>'
    + '<g class="b tag"><rect x="9" y="3" width="9" height="6" rx="1.4" fill="none" stroke="#ffc21a" stroke-width="1.2"/><path d="M12.4 4.6v2.8l2.6-1.4z" fill="#ffc21a"/></g>'
    + `<g stroke="#14325e" stroke-width="3.4" stroke-linecap="round" fill="none">${PIECES.map((p) => `<line class="e ${p.c}" x1="${p.line[0]}" y1="${p.line[1]}" x2="${p.line[2]}" y2="${p.line[3]}"/>`).join('')}</g>`
    + '<rect class="flash" x="11" y="14" width="42" height="28" rx="2" fill="#fff"/>'
    + SPARKS.map((_, i) => spark(i)).join('')
    // курсор-стрелка (остриё в начале координат), по умолчанию скрыт: показывается только в анимации
    + '<g class="cur"><path d="M0 0L0 9.2L2.4 7.1L4 10.6L5.9 9.7L4.3 6.3L7.4 6.3Z" fill="#fff" stroke="#0a1d38" stroke-width="1" stroke-linejoin="round"/></g>',
  css: `
.ens-logo .ens-logo-plate{background:
  repeating-linear-gradient(0deg,rgba(143,184,240,.10) 0 1px,transparent 1px 8px),
  repeating-linear-gradient(90deg,rgba(143,184,240,.10) 0 1px,transparent 1px 8px),
  radial-gradient(ellipse at 50% 40%,#1b4177 0%,#0f2a4d 70%,#0a1d38 100%);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 10px 26px rgba(0,0,0,.34)}
.ens-logo .e,.ens-logo .board,.ens-logo .tag,.ens-logo .flash{transform-box:fill-box;transform-origin:center}
.ens-logo .cur,.ens-logo .flash,.ens-logo .spark{opacity:0}
.ens-logo .spark{transform:translate(var(--x,0px),var(--y,0px))}
${PIECES.map((_, k) => pieceStart(k)).join('')}
${PIECES.map((_, k) => pieceThink(k)).join('')}
${cursorFrames('ens-logo-slides-cur', cursorStart())}
${cursorFrames('ens-logo-slides-cur-think', cursorThink())}
@keyframes ens-logo-slides-base{0%{opacity:0}5%,100%{opacity:1}}
@keyframes ens-logo-slides-flash{0%,92%{opacity:0}94.5%{opacity:.4}100%{opacity:0}}
@keyframes ens-logo-slides-pulse{0%,92%{transform:none}95%{transform:scale(1.05)}100%{transform:none}}
@keyframes ens-logo-slides-spark{0%,92%{opacity:0;transform:var(--t) scale(0)}95%{opacity:1;transform:var(--t) scale(1.25) rotate(25deg)}100%{opacity:0;transform:var(--t) scale(.3) rotate(70deg)}}
.ens-logo[data-motion="full"][data-phase="start"] .b{animation:ens-logo-slides-base var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .board{animation:ens-logo-slides-base var(--ens-dur) linear var(--ens-iter),ens-logo-slides-pulse var(--ens-dur) ease-in-out var(--ens-iter)}
${PIECES.map((p) => `.ens-logo[data-motion="full"][data-phase="start"] .${p.c}{animation:ens-logo-slides-${p.c} var(--ens-dur) linear var(--ens-iter)}`).join('\n')}
.ens-logo[data-motion="full"][data-phase="start"] .cur{animation:ens-logo-slides-cur var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .flash{animation:ens-logo-slides-flash var(--ens-dur) linear var(--ens-iter)}
.ens-logo[data-motion="full"][data-phase="start"] .spark{--t:translate(var(--x,0px),var(--y,0px));animation:ens-logo-slides-spark calc(var(--ens-dur) * .5) ease-out calc(var(--ens-dur) * .46 + var(--i) * var(--ens-dur) * .006) var(--ens-iter)}
${PIECES.map((p) => `.ens-logo[data-motion="full"][data-phase="think"] .${p.c}{animation:ens-logo-slides-think-${p.c} var(--ens-dur) linear var(--ens-iter)}`).join('\n')}
.ens-logo[data-motion="full"][data-phase="think"] .cur{animation:ens-logo-slides-cur-think var(--ens-dur) linear var(--ens-iter)}`,
  // «Уменьшить движение»: логотип стоит собранным, без анимации (пустая строка).
  softCss: '',
};
