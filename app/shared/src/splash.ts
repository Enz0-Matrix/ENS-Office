// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий каркас логотипа: подложка (мягкий градиент, виньетка, тонкая рамка и свечение, тень, скруглённые углы, светлая и тёмная тема),
// управление анимацией и два режима: короткая заставка при запуске (`showStartupSplash`) и окно «задумчивость» с процентами и отменой
// (`busyOverlay`). Каждый редактор подставляет СВОЙ логотип (`LogoSpec`: рисунок SVG и анимацию), каркас у всех один.
// Только CSS и SVG, ничего нового в Chromium 128 не требуется (`color-mix` есть с Chromium 111).
import { settings } from './settings';
import { BASE_CSS, currentMotion, logoHtml, slug, type LogoSpec, type Motion, type Phase } from './splash-core';
export { currentMotion, systemReducesMotion } from './splash-core';
export type { LogoSpec, Motion, Phase } from './splash-core';

const injected = new Set<string>();
function injectCss(id: string, css: string): void {
  if (injected.has(id) || document.getElementById(id)) { injected.add(id); return; }
  const el = document.createElement('style');
  el.id = id;
  el.textContent = css;
  document.head.append(el);
  injected.add(id);
}

/** Разметка логотипа с подключением его CSS на странице. Параметры те же, что у `logoHtml`. */
export function logoMarkup(spec: LogoSpec, opts: Parameters<typeof logoHtml>[1] = {}): string {
  injectCss('ens-logo-base', BASE_CSS);
  injectCss(`ens-logo-${slug(spec.name)}`, `${spec.css}\n${spec.softCss ?? ''}`);
  return logoHtml(spec, opts);
}

/** Показывается ли заставка при запуске (настройка «Параметры → Показывать заставку при запуске», по умолчанию да). */
export const splashEnabled = (): boolean => settings.startupSplash !== false;

/**
 * Заставка при запуске: логотип плавно появляется и уходит сама через настройку `startupSplashSeconds` (по умолчанию 3 с от начала загрузки).
 * Работу не задерживает: не перехватывает мышь, закрывается по любому нажатию клавиши или кнопки мыши.
 * При `prefers-reduced-motion` без движения: только мягкая смена прозрачности. Если заставка отключена в настройках, ничего не показывает.
 */
export function showStartupSplash(spec: LogoSpec, opts: { durationMs?: number } = {}): Promise<void> {
  const early = document.getElementById('ens-early');
  if (!splashEnabled() || !document.body) { early?.remove(); return Promise.resolve(); }
  const motion = currentMotion(spec);
  // Ранняя заставка уже на экране (её кладёт сборка в index.html до загрузки скриптов, `earlySplash` в vite-shared.ts):
  // берём её и оживляем, а не рисуем вторую. Иначе создаём заставку здесь.
  const el = early ?? document.createElement('div');
  el.removeAttribute('id');
  el.className = 'ens-splash';
  el.setAttribute('data-motion', motion);
  el.innerHTML = logoMarkup(spec, { size: 112, side: 'height', motion, phase: 'start' });
  if (!early) document.body.append(el);
  // Общая длительность считается от начала загрузки страницы, а не от появления скриптов: настройка «длительность заставки».
  const total = Math.min(10, Math.max(1, Number(settings.startupSplashSeconds) || 3)) * 1000;
  const wait = opts.durationMs ?? Math.max(early ? 900 : total, total - (early ? performance.now() : 0));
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
    window.setTimeout(finish, wait);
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
