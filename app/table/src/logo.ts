// SPDX-License-Identifier: AGPL-3.0-or-later
// Логотип ENS-Table для общего каркаса (app/shared/src/splash.ts): буква «E» из ячеек таблицы и жёлтая рамка активной ячейки.
// Ячейки «зажигаются» по очереди, рамка идёт по ним. Подложку, тень, подпись и режим «уменьшить движение» делает каркас.
import type { LogoSpec } from '../../shared/src/splash';

const CELLS: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2], [1, 2], [2, 2], [0, 3], [0, 4], [1, 4], [2, 4]];

const cells = CELLS.map(([x, y], i) => `<rect class="c" x="${2 + x * 20}" y="${4 + y * 16}" width="17" height="13" rx="2.5" style="animation-delay:${(i * 0.2).toFixed(2)}s"/>`).join('');

export const tableLogo: LogoSpec = {
  name: 'ENS-Table',
  viewBox: '0 0 64 80',
  durationMs: 2200,
  svg: `${cells}<rect class="f" x="1" y="3" width="19" height="15" rx="3"/>`,
  css: `
.ens-logo .c{fill:#eef4ff;opacity:.9}
.ens-logo .f{fill:none;stroke:#ffc21a;stroke-width:2.2;filter:drop-shadow(0 0 2px rgba(255,194,26,.7))}
.ens-logo[data-motion="full"] .c{opacity:.3;animation:ens-t-cell var(--ens-dur) ease-in-out infinite}
.ens-logo[data-motion="full"] .f{animation:ens-t-frame var(--ens-dur) steps(1,end) infinite}
@keyframes ens-t-cell{0%,100%{opacity:.3}18%{opacity:1}40%{opacity:.3}}
@keyframes ens-t-frame{${CELLS.map(([x, y], i) => `${Math.round((i * 100) / CELLS.length)}%{transform:translate(${x * 20}px,${y * 16}px)}`).join('')}}`,
  // Мягкий вариант: рамка стоит, ячейки по очереди мерцают без движения.
  softCss: `
.ens-logo[data-motion="soft"] .ens-logo-art{animation:none}
.ens-logo[data-motion="soft"] .c{animation:ens-t-soft 3.2s ease-in-out infinite}
@keyframes ens-t-soft{0%,100%{opacity:.55}50%{opacity:1}}`,
};
