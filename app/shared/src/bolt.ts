// SPDX-License-Identifier: AGPL-3.0-or-later
// «У. Болт» — необязательный помощник (выключен по умолчанию) для всех редакторов ENS-Office.
// Болт-спринтер, скептик и саркастичный социофоб: подсказывает по ошибкам и больше всего любит,
// когда его кладут. Живёт в углу окна, не трогает данные. Рисунок — свой (SVG + CSS).
// Что именно он подсказывает, решает редактор: boltComplain(ключ, текст), свои реплики — configureBolt.

import { saveSettings, settings } from './settings';

const OPENERS = ['Опять?', 'Ну вот.', 'Я так и знал.', 'Не смотри на меня.', 'Хм.'];
/** Общие реплики; редактор добавляет свои через configureBolt. */
let IDLE = [
  'Если что — я не здесь.',
  'Сохраняйся почаще. Я серьёзно. Мне всё равно, но тебе будет не всё равно.',
  'Положи меня, пожалуйста. Мне так спокойнее.',
];
const IDLE_BASE = IDLE;

/** Реплики «от скуки», свои для редактора (ENS-Table: про формулы, ENS-Text: про текст). */
export function configureBolt(opts: { idle: string[] }): void {
  IDLE = [...IDLE_BASE, ...opts.idle];
}
const LAID = ['Ну, положили — и ладно.', 'Вот теперь хорошо.', 'Горизонтально — значит, правильно.', 'Спасибо. Не ожидал.'];
const STOOD = ['Опять стоять…', 'Ладно, постою.', 'Вертикально. Как неудобно.'];

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

const SVG = `<svg viewBox="0 0 80 120" width="72" height="108" aria-hidden="true">
  <polygon points="14,4 66,4 76,22 66,40 14,40 4,22" fill="#8a96a3" stroke="#4a5560" stroke-width="3" stroke-linejoin="round"/>
  <rect x="26" y="40" width="28" height="70" rx="3" fill="#a7b2bd" stroke="#4a5560" stroke-width="3"/>
  <g stroke="#4a5560" stroke-width="2.5"><line x1="26" y1="54" x2="54" y2="60"/><line x1="26" y1="70" x2="54" y2="76"/><line x1="26" y1="86" x2="54" y2="92"/><line x1="26" y1="102" x2="54" y2="108"/></g>
  <circle cx="28" cy="22" r="7" fill="#fff" stroke="#4a5560" stroke-width="2"/><circle cx="52" cy="22" r="7" fill="#fff" stroke="#4a5560" stroke-width="2"/>
  <circle class="bolt-pupil" cx="30" cy="24" r="3" fill="#222"/><circle class="bolt-pupil" cx="50" cy="24" r="3" fill="#222"/>
  <path d="M19 15 L36 19" stroke="#4a5560" stroke-width="3" stroke-linecap="round"/><path d="M61 15 L44 19" stroke="#4a5560" stroke-width="3" stroke-linecap="round"/>
  <path d="M30 34 Q40 30 50 34" fill="none" stroke="#4a5560" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

let root: HTMLElement | null = null;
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
  say(pick(down ? LAID : STOOD), 5000);
}

function scheduleIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if (root && bubble.hidden && !lying) say(pick(IDLE), 7000);
    scheduleIdle();
  }, 150_000 + Math.random() * 150_000);
}

function build(): void {
  root = document.createElement('div');
  root.className = 'bolt';
  root.innerHTML = `<div class="bolt-bubble" hidden></div><div class="bolt-body" title="У. Болт. Перетащите — перенести; двойной щелчок — уложить или поставить">${SVG}</div><button class="bolt-x" title="Убрать помощника (вернуть: Файл → Параметры)">✕</button>`;
  bubble = root.querySelector('.bolt-bubble')!;
  document.body.append(root);
  const body = root.querySelector<HTMLElement>('.bolt-body')!;
  root.querySelector('.bolt-x')!.addEventListener('click', () => { settings.helper = false; boltApply(); saveSettings(); });
  body.addEventListener('dblclick', () => lay(!lying, true));
  body.addEventListener('click', () => { if (!bubble.hidden) bubble.hidden = true; else say(pick(IDLE), 6000); });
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
  say('Ну, привет. Я У. Болт. Не обращай на меня внимания.', 6000);
}

/** Включить или выключить помощника по настройке. */
export function boltApply(): void {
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
  say(`${pick(OPENERS)} ${text}`, 14000);
}
