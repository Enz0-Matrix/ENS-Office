// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий каркас логотипа: подложка (мягкий градиент, виньетка, тонкая рамка и свечение, тень, скруглённые углы, светлая и тёмная тема),
// управление анимацией и два режима: короткая заставка при запуске (`showStartupSplash`) и окно «задумчивость» с процентами и отменой
// (`busyOverlay`). Каждый редактор подставляет СВОЙ логотип (`LogoSpec`: рисунок SVG и анимацию), каркас у всех один.
// Только CSS и SVG, ничего нового в Chromium 128 не требуется (`color-mix` есть с Chromium 111).
import { settings } from './settings';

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

const BASE_CSS = `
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

const injected = new Set<string>();
function injectCss(id: string, css: string): void {
  if (injected.has(id) || document.getElementById(id)) { injected.add(id); return; }
  const el = document.createElement('style');
  el.id = id;
  el.textContent = css;
  document.head.append(el);
  injected.add(id);
}

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/**
 * Разметка логотипа: подложка, рисунок редактора и подпись.
 * `size` это ширина подложки в пикселях (при `side: 'height'` высота), вторая сторона берётся из `viewBox`.
 */
export function logoMarkup(spec: LogoSpec, opts: { size?: number; side?: 'width' | 'height'; motion?: Motion; phase?: Phase; caption?: boolean } = {}): string {
  injectCss('ens-logo-base', BASE_CSS);
  injectCss(`ens-logo-${slug(spec.name)}`, `${spec.css}\n${spec.softCss ?? ''}`);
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

/** Показывается ли заставка при запуске (настройка «Параметры → Показывать заставку при запуске», по умолчанию да). */
export const splashEnabled = (): boolean => settings.startupSplash !== false;

/**
 * Короткая заставка при запуске: логотип плавно появляется, держится `durationMs` и уходит сама.
 * Работу не задерживает: не перехватывает мышь, закрывается по любому нажатию клавиши или кнопки мыши.
 * При `prefers-reduced-motion` без движения: только мягкая смена прозрачности. Если заставка отключена в настройках, ничего не показывает.
 */
export function showStartupSplash(spec: LogoSpec, opts: { durationMs?: number } = {}): Promise<void> {
  if (!splashEnabled() || !document.body) return Promise.resolve();
  const motion = currentMotion(spec);
  const el = document.createElement('div');
  el.className = 'ens-splash';
  el.setAttribute('data-motion', motion);
  el.innerHTML = logoMarkup(spec, { size: 112, side: 'height', motion, phase: 'start' });
  document.body.append(el);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', finish, true);
      window.removeEventListener('pointerdown', finish, true);
      el.classList.remove('on');
      window.setTimeout(() => {
        el.remove();
        // Для проверок в тестах: событие и признак, что заставка закончилась.
        (window as unknown as { __ensSplashDone?: boolean }).__ensSplashDone = true;
        window.dispatchEvent(new CustomEvent('ens-splash-end'));
        resolve();
      }, 320);
    };
    window.addEventListener('keydown', finish, true);
    window.addEventListener('pointerdown', finish, true);
    requestAnimationFrame(() => el.classList.add('on'));
    // Один проход анимации логотипа и короткая пауза на собранном рисунке.
    window.setTimeout(finish, opts.durationMs ?? (spec.durationMs ?? 1400) + 300);
  });
}

export interface BusyOverlay {
  /** Строка состояния и доля 0..1 (`null` значит «неизвестно», полоса приглушена). */
  update(text: string, fraction: number | null): void;
  close(): void;
  /** Разрешается, когда нажата «Отмена». */
  cancelled: Promise<void>;
}

/** Окно «задумчивость»: логотип, заголовок, строка состояния, полоса, время и кнопка «Отмена». */
export function busyOverlay(spec: LogoSpec, opts: { title: string; name?: string; cancelLabel?: string; size?: number }): BusyOverlay {
  const el = document.createElement('div');
  el.className = 'ens-busy';
  el.innerHTML = `<div class="ens-busy-box" role="dialog" aria-live="polite">
    ${logoMarkup(spec, { size: opts.size ?? 64, side: 'height', caption: false, phase: 'think' })}
    <h2></h2>
    <div data-f="name" style="opacity:.8;margin-bottom:10px;word-break:break-all"></div>
    <div data-f="text" style="margin-bottom:8px"></div>
    <div class="ens-busy-bar"><div data-f="bar"></div></div>
    <div class="ens-busy-row"><span data-f="time" style="opacity:.7"></span><button data-f="cancel" style="padding:5px 16px"></button></div></div>`;
  const q = <T extends HTMLElement>(f: string) => el.querySelector<T>(`[data-f="${f}"]`)!;
  el.querySelector('h2')!.textContent = opts.title;
  q('name').textContent = opts.name ?? '';
  q('name').hidden = !opts.name;
  q('cancel').textContent = opts.cancelLabel ?? 'Отмена';
  document.body.append(el);
  const t0 = performance.now();
  const timer = window.setInterval(() => { q('time').textContent = `${Math.round((performance.now() - t0) / 1000)} с`; }, 500);
  const cancelled = new Promise<void>((res) => q('cancel').addEventListener('click', () => res()));
  return {
    update: (text, fraction) => {
      q('text').textContent = text;
      q('bar').style.width = fraction === null ? '100%' : `${Math.round(fraction * 100)}%`;
      q('bar').style.opacity = fraction === null ? '.4' : '1';
    },
    close: () => { window.clearInterval(timer); el.remove(); },
    cancelled,
  };
}
