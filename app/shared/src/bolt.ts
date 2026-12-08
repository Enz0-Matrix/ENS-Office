// SPDX-License-Identifier: AGPL-3.0-or-later
// Помощник (выключен по умолчанию) для всех редакторов ENS-Office: «У. Болт» (болт-спринтер, скептик и социофоб, больше всего любит, когда его кладут)
// и ещё четыре персонажа на выбор в «Параметрах» (helpers.ts: Фенёк-Пенёк, Капибара, Удюдюка, Цветок). Живёт в углу окна, не трогает данные. Рисунок — свой (SVG + CSS).
// Что именно он подсказывает, решает редактор: boltComplain(ключ, текст), свои реплики — configureBolt.

import { saveSettings, settings } from './settings';

import { characterById, type Character } from './helpers';

/** Реплики «от скуки», свои для редактора: `idle` в голосе «У. Болта» (только у него), `tips` нейтральные подсказки (их говорит любой персонаж). */
let APP_IDLE: string[] = [];
let APP_TIPS: string[] = [];

export function configureBolt(opts: { idle: string[]; tips?: string[] }): void {
  APP_IDLE = opts.idle;
  APP_TIPS = opts.tips ?? [];
}

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

/** Текущий персонаж (настройка «Помощник» в «Параметрах», по умолчанию «У. Болт»). */
let who: Character = characterById(settings.helperCharacter);
/** Реплики «от скуки»: свои у персонажа и подсказки редактора; у «У. Болта» ещё его собственные от редактора. */
const idleLines = (): string[] => [...who.idle, ...(who.id === 'bolt' ? APP_IDLE : []), ...APP_TIPS];

let root: HTMLElement | null = null;
let builtFor = '';
let bubble: HTMLElement;
let lying = false;
let bubbleTimer = 0;
let idleTimer = 0;
let lastKey = '';

function say(text: string, ms = 9000): void {
  if (!root) return;
  bubble.textContent = text;
  bubble.classList.remove('below', 'left');
  bubble.hidden = false;
  // у края окна облачко открывается в другую сторону, а не уезжает за экран
  const r = bubble.getBoundingClientRect();
  if (r.top < 0) bubble.classList.add('below');
  if (r.left < 0) bubble.classList.add('left');
  clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => (bubble.hidden = true), ms);
}

/** Помощник лёг или встал (двойной щелчок): ENS-Table по настройке защищает лист. */
export let onBoltLay: (down: boolean) => void = () => {};
export function setOnBoltLay(fn: (down: boolean) => void): void { onBoltLay = fn; }

function lay(down: boolean, byUser = false): void {
  lying = down;
  if (byUser) onBoltLay(down);
  root!.classList.toggle('lying', down);
  say(pick(down ? who.laid : who.stood), 5000);
}

function scheduleIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if (root && bubble.hidden && !lying) say(pick(idleLines()), 7000);
    scheduleIdle();
  }, 150_000 + Math.random() * 150_000);
}

function build(): void {
  who = characterById(settings.helperCharacter);
  builtFor = who.id;
  root = document.createElement('div');
  root.className = `bolt bolt-${who.id}`;
  root.innerHTML = `<div class="bolt-bubble" hidden></div><div class="bolt-body" title="${who.name}. ${who.layHint}">${who.svg}</div><button class="bolt-x" title="Убрать помощника (вернуть: Файл → Параметры)">✕</button>`;
  bubble = root.querySelector('.bolt-bubble')!;
  document.body.append(root);
  const body = root.querySelector<HTMLElement>('.bolt-body')!;
  root.querySelector('.bolt-x')!.addEventListener('click', () => { settings.helper = false; boltApply(); saveSettings(); });
  body.addEventListener('dblclick', () => lay(!lying, true));
  body.addEventListener('click', () => { if (!bubble.hidden) bubble.hidden = true; else say(pick(idleLines()), 6000); });
  let drag: { dx: number; dy: number; moved: boolean } | null = null;
  body.addEventListener('pointerdown', (e) => {
    const r = root!.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    body.setPointerCapture(e.pointerId);
  });
  body.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // щелчок с дрожанием руки — не перетаскивание (раньше помощник «убегал» и ложился)
    const r = root!.getBoundingClientRect();
    if (!drag.moved && Math.hypot(e.clientX - (r.left + drag.dx), e.clientY - (r.top + drag.dy)) < 4) return;
    drag.moved = true;
    root!.style.left = `${Math.max(0, Math.min(innerWidth - 80, e.clientX - drag.dx))}px`;
    root!.style.top = `${Math.max(0, Math.min(innerHeight - 100, e.clientY - drag.dy))}px`;
    root!.style.right = root!.style.bottom = 'auto';
  });
  body.addEventListener('pointerup', () => {
    // ложится и встаёт только по двойному щелчку; перетаскивание лишь переносит
    drag = null;
  });
  scheduleIdle();
  say(who.hello, 6000);
}

/** Включить или выключить помощника по настройке. */
export function boltApply(): void {
  // Сменили персонажа: пересобрать (место на экране не теряем).
  if (root && settings.helper && builtFor !== characterById(settings.helperCharacter).id) {
    const { left, top, right, bottom } = root.style;
    clearTimeout(bubbleTimer); clearTimeout(idleTimer); root.remove(); root = null; lying = false; lastKey = '';
    build();
    Object.assign(root!.style, { left, top, right, bottom });
    return;
  }
  if (settings.helper && !root) build();
  else if (!settings.helper && root) { clearTimeout(bubbleTimer); clearTimeout(idleTimer); root.remove(); root = null; lastKey = ''; }
}

/** Есть ли помощник на экране. */
export const boltShown = (): boolean => !!root;

/**
 * Пожаловаться на ошибку в месте key (ячейка, абзац): один раз, пока пользователь не ушёл на другое место.
 * text = null — на этом месте ошибки нет (следующий заход на прежнее место снова даст подсказку).
 */
export function boltComplain(key: string, text: string | null): void {
  if (!root || text === null) { if (text === null) lastKey = ''; return; }
  if (key === lastKey) return;
  lastKey = key;
  if (lying) lay(false);
  say(`${pick(who.openers)} ${text}`, 14000);
}
