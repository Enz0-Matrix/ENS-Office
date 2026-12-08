// SPDX-License-Identifier: AGPL-3.0-or-later
// Чистое ядро заставки и логотипа без обращения к окну браузера: типы, общий CSS и сборка разметки.
// Его подключают и сам интерфейс (splash.ts), и сборка редактора (vite-shared.ts: ранняя заставка в index.html до загрузки скриптов).

/** Логотип редактора: рисунок и анимация. Подложку, рамку, тень и подпись рисует каркас. */
export interface LogoSpec {
  /** Название редактора, например «ENS-Table». По нему же называется стиль логотипа; `@keyframes` называйте с префиксом редактора (`ens-logo-text-*`), чтобы редакторы не пересекались. */
  name: string;
  /** Подпись под логотипом (по умолчанию `name`). */
  caption?: string;
  /** `viewBox` рисунка, любой (например «0 0 64 80» или «0 0 64 64»). От него зависит соотношение сторон подложки. */
  viewBox: string;
  /** Длительность одного прохода анимации, мс (по умолчанию 1400). Доступна в css как `var(--ens-dur)`; по ней же считается время заставки. */
  durationMs?: number;
  /** Содержимое SVG внутри `viewBox`: фигуры с классами, без собственной подложки. */
  svg: string;
  /**
   * Правила и `@keyframes` анимации, только на классах внутри `.ens-logo`, без `@property`.
   * Движение пишется с префиксом `.ens-logo[data-motion="full"]`, тогда при `soft` и `none` его нет.
   * Фаза: `.ens-logo[data-phase="start"]` (заставка при запуске, один проход, после него рисунок остаётся собранным до закрытия:
   * каркас ставит `animation-fill-mode: both`) и `.ens-logo[data-phase="think"]` (окно «задумчивость», цикл).
   * Переменные на `.ens-logo`: `--ens-dur` (длительность прохода, например `1400ms`), `--ens-iter` (`1` для start, `infinite` для think);
   * используйте их так: `animation: ens-logo-x-draw var(--ens-dur) ease-in-out var(--ens-iter)`. Свою лесенку задержек задавайте через `--i` на частях.
   */
  css: string;
  /** Мягкий вариант для `prefers-reduced-motion` (мерцание без движения), префикс `.ens-logo[data-motion="soft"]`. Без него весь рисунок мягко пульсирует; пустая строка `''` значит «совсем без анимации». */
  softCss?: string;
}

/** Движение: полное, мягкое (в системе «уменьшить движение») или никакого. */
export type Motion = 'full' | 'soft' | 'none';
/** Фаза: заставка при запуске (один проход) или «задумчивость» (цикл). */
export type Phase = 'start' | 'think';

export const systemReducesMotion = (): boolean => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/** Какое движение показывать сейчас: система просит уменьшить, значит мягкое (`none`, если у логотипа `softCss: ''`). */
export function currentMotion(spec?: LogoSpec): Motion {
  if (!systemReducesMotion()) return 'full';
  return spec?.softCss === '' ? 'none' : 'soft';
}

export const BASE_CSS = `
.ens-logo{position:relative;display:inline-block;line-height:0;text-align:center}
.ens-logo-plate{position:relative;display:block;margin:0 auto;border-radius:18%/14%;overflow:hidden;
  background:
    radial-gradient(ellipse at 50% 50%,transparent 55%,rgba(0,0,0,.40) 100%),
    linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,0) 42%),
    linear-gradient(155deg,color-mix(in srgb,var(--accent,#2b7a6b) 62%,#0b1b33),color-mix(in srgb,var(--accent-dark,#1d5a4f) 80%,#000));
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),inset 0 1px 0 rgba(255,255,255,.38),0 10px 26px rgba(0,0,0,.34),0 0 22px color-mix(in srgb,var(--accent,#2b7a6b) 38%,transparent)}
[data-theme-dark] .ens-logo-plate{box-shadow:inset 0 0 0 1px rgba(255,255,255,.26),inset 0 1px 0 rgba(255,255,255,.30),0 12px 30px rgba(0,0,0,.6),0 0 30px color-mix(in srgb,var(--accent,#2b7a6b) 55%,transparent)}
.ens-logo-art{display:block;width:100%;height:100%}
.ens-logo-name{display:block;margin-top:10px;font:600 13px/1.2 "Segoe UI",system-ui,sans-serif;letter-spacing:.4px;color:var(--text,#242424)}
@keyframes ens-logo-soft{0%,100%{opacity:.62}50%{opacity:1}}
.ens-logo[data-motion="soft"] .ens-logo-art{animation:ens-logo-soft 3.2s ease-in-out infinite}
.ens-logo[data-phase="start"] *{animation-fill-mode:both!important}
.ens-splash{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;pointer-events:none;
  background:radial-gradient(ellipse at 50% 45%,color-mix(in srgb,var(--bg,#f3f3f3) 96%,transparent),color-mix(in srgb,var(--bg,#f3f3f3) 88%,var(--accent,#2b7a6b)));
  opacity:0;transition:opacity .28s ease}
.ens-splash.on{opacity:1}
.ens-splash .ens-logo{transform:scale(.94);transition:transform .5s cubic-bezier(.2,.7,.2,1)}
.ens-splash.on .ens-logo{transform:scale(1)}
.ens-splash[data-motion="soft"] .ens-logo,.ens-splash[data-motion="none"] .ens-logo{transform:none;transition:none}
.ens-busy{position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:14px "Segoe UI",system-ui,sans-serif}
.ens-busy-box{background:var(--panel,#fff);color:var(--text,#242424);min-width:380px;max-width:560px;padding:22px 26px;border-radius:10px;
  box-shadow:0 0 0 1px var(--border,#d6d6d6),0 10px 34px rgba(0,0,0,.42)}
.ens-busy-box h2{margin:8px 0 6px;font-size:15px;text-align:center}
.ens-busy-bar{height:8px;background:rgba(128,128,128,.3);border-radius:4px;overflow:hidden}
.ens-busy-bar>div{height:100%;width:0;background:var(--accent,#217346);transition:width .2s}
.ens-busy-row{display:flex;justify-content:space-between;align-items:center;margin-top:12px}
@media (prefers-reduced-motion:reduce){.ens-splash,.ens-splash .ens-logo{transition:none}}`;

export const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/**
 * Разметка логотипа: подложка, рисунок редактора и подпись.
 * `size` это ширина подложки в пикселях (при `side: 'height'` высота), вторая сторона берётся из `viewBox`.
 */
export function logoHtml(spec: LogoSpec, opts: { size?: number; side?: 'width' | 'height'; motion?: Motion; phase?: Phase; caption?: boolean } = {}): string {
  const size = opts.size ?? 96;
  const [, , w, h] = spec.viewBox.split(/\s+/).map(Number);
  const width = opts.side === 'height' ? Math.round(size * (w / h)) : size;
  const height = opts.side === 'height' ? size : Math.round(size * (h / w));
  const motion = opts.motion ?? currentMotion(spec);
  const phase = opts.phase ?? 'think';
  const iter = phase === 'start' ? '1' : 'infinite';
  const caption = spec.caption ?? spec.name;
  return `<span class="ens-logo" data-motion="${motion}" data-phase="${phase}" role="img" aria-label="${caption}" style="--ens-dur:${spec.durationMs ?? 1400}ms;--ens-iter:${iter}">`
    + `<span class="ens-logo-plate" style="width:${width}px;height:${height}px">`
    + `<svg class="ens-logo-art" viewBox="${spec.viewBox}" aria-hidden="true">${spec.svg}</svg></span>`
    + (opts.caption === false ? '' : `<span class="ens-logo-name">${caption}</span>`)
    + `</span>`;
}

