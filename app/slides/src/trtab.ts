// SPDX-License-Identifier: AGPL-3.0-or-later
// Вкладка «Переходы», как в PowerPoint: просмотр, галерея, «Параметры эффектов», время и смена слайдов.

import { pickSound, playSound } from './sound';
import type { RibbonTab, RibbonGroup } from '../../shared/src/ribbon';
import type { Command } from '../../shared/src/commands';
import type { Pres, Slide } from './model';
import { EMU_PER_PX } from './model';
import { renderSlide } from './render';
import { playTransition } from './trfx';
import { GROUP_NAME, TRANSITION_LIST, durationOf, findTransition, optionIndex, transitionOf, type TrEntry, type TrGroup } from './transitions';

export interface TrHost {
  pres(): Pres;
  index(): number;
  /** Изменить презентацию одним шагом отмены. */
  edit(fn: () => void): void;
  /** Холст редактора и его масштаб (для просмотра перехода). */
  canvas(): HTMLElement;
  toast(text: string): void;
}

let host: TrHost;
export const initTransitionTab = (h: TrHost): void => { host = h; };

const slide = (): Slide => host.pres().slides[host.index()];

function setSound(v: string): void {
  if (v === 'file') { pickSound(host.pres(), (s) => { setTiming((sl) => { sl.trSound = s; }); playSound(host.pres(), s); }, host.toast); refreshTransitionTab(); return; }
  setTiming((s) => { if (v === 'none') delete s.trSound; else if (v === 'loop' && s.trSound) s.trSound = { ...s.trSound, loop: !s.trSound.loop || undefined }; });
}
const current = (): TrEntry | undefined => findTransition(slide().transition, slide().trArgs);

/** Выбрать переход из галереи (null — «Нет») и сразу показать его, как PowerPoint. */
export function setTransition(id: string | null): void {
  const t = TRANSITION_LIST.find((x) => x.id === id);
  if (id && !t) return;
  if (t && current()?.id === t.id) { preview(); return; }
  host.edit(() => {
    const s = slide();
    delete s.trArgs;
    delete s.trSpd;
    delete s.trDur;
    if (!t) { delete s.transition; return; }
    const { el, args } = transitionOf(t);
    s.transition = el;
    if (Object.keys(args).length) s.trArgs = args;
    s.trDur = t.dur;
  });
  preview();
}

function setOption(i: number): void {
  const t = current();
  if (!t?.options?.[i]) return;
  host.edit(() => {
    const s = slide();
    const { el, args } = transitionOf(t, i);
    s.transition = el;
    if (Object.keys(args).length) s.trArgs = args; else delete s.trArgs;
  });
  preview();
}

function setTiming(fn: (s: Slide) => void): void { host.edit(() => fn(slide())); }

function applyToAll(): void {
  const from = slide();
  host.edit(() => {
    for (const s of host.pres().slides) {
      if (s === from) continue;
      for (const k of ['transition', 'trArgs', 'trDur', 'trSpd', 'trSound', 'advClick', 'advTm'] as const) {
        const v = from[k];
        if (v === undefined) delete s[k];
        else (s as unknown as Record<string, unknown>)[k] = typeof v === 'object' ? { ...v } : v;
      }
    }
  });
  host.toast('Переход и время смены применены ко всем слайдам.');
}

/** Показать переход на холсте редактора: прежний слайд сменяется текущим. */
export function preview(): void {
  const canvas = host.canvas();
  canvas.querySelector('.tr-preview')?.remove();
  const pres = host.pres(), i = host.index(), s = pres.slides[i];
  if (!s.transition) return;
  const target = canvas.querySelector<HTMLElement>(':scope > .slide');
  if (!target) return;
  const r = target.getBoundingClientRect(), c = canvas.getBoundingClientRect();
  const stage = document.createElement('div');
  stage.className = 'tr-preview';
  stage.dataset.slide = s.id;
  Object.assign(stage.style, { left: `${r.left - c.left + canvas.scrollLeft}px`, top: `${r.top - c.top + canvas.scrollTop}px`, width: `${r.width}px`, height: `${r.height}px` });
  const k = r.width / (pres.w / EMU_PER_PX);
  const view = (of: Slide | null): HTMLElement => {
    const el = of ? renderSlide(pres, of) : document.createElement('div');
    el.classList.add('show-slide');
    if (of) el.style.transform = `translate(-50%, -50%) scale(${k})`;
    return el;
  };
  const prev = i > 0 ? pres.slides[i - 1] : null;
  const from = view(prev), to = view(s);
  stage.append(from);
  canvas.append(stage);
  if (s.trSound) playSound(pres, s.trSound);
  if (!playTransition(stage, from, to, prev, s, () => stage.remove())) stage.remove();
}

// ---------- лента ----------

const secs = (ms: number): string => `${(ms / 1000).toLocaleString('ru-RU')} с`;
const DURATIONS = [100, 250, 500, 700, 1000, 1200, 1500, 2000, 3000, 4000, 6000];
const ADVANCE = [0, 1000, 2000, 3000, 5000, 10000, 15000, 30000, 60000];
const GROUPS: TrGroup[] = ['subtle', 'exciting', 'dynamic'];

export const TRANSITION_COMMANDS: Command[] = [
  { id: 'tr.preview', label: 'Просмотр перехода', keywords: ['переход', 'просмотр'], run: () => { if (!slide().transition) host.toast('У слайда нет перехода.'); else preview(); } },
  { id: 'tr.none', label: 'Без перехода', keywords: ['переход', 'убрать', 'нет'], run: () => setTransition(null) },
  { id: 'tr.kind', label: 'Переход к этому слайду', run: (v) => setTransition(v && v !== 'none' && v !== 'other' ? v : v === 'none' ? null : 'other') },
  ...TRANSITION_LIST.map((t) => ({ id: `tr.set.${t.id}`, label: t.name, keywords: ['переход', GROUP_NAME[t.group].toLowerCase()], run: () => setTransition(t.id) })),
  { id: 'tr.opt', label: 'Параметры эффектов', run: (v) => setOption(Number(v)) },
  { id: 'tr.dur', label: 'Длительность перехода', run: (v) => { const n = Number(v); if (n > 0 && slide().transition) setTiming((s) => { s.trDur = n; delete s.trSpd; }); } },
  { id: 'tr.onClick', label: 'Менять слайд по щелчку', keywords: ['переход', 'щелчок'], checked: () => !!host && slide().advClick !== false, run: () => setTiming((s) => { if (s.advClick === false) delete s.advClick; else s.advClick = false; }) },
  { id: 'tr.adv', label: 'Менять слайд после', run: (v) => setTiming((s) => { if (v === 'off') delete s.advTm; else s.advTm = Number(v); }) },
  { id: 'tr.sound', label: 'Звук перехода', keywords: ['звук', 'переход'], run: (v) => setSound(v ?? 'file') },
  { id: 'tr.all', label: 'Применить ко всем слайдам', keywords: ['переход', 'все слайды'], run: () => applyToAll() },
];

const gallery: RibbonGroup = { name: 'Переход к этому слайду', items: [
  { type: 'large', command: 'tr.none', icon: 'tr_none', label: 'Нет' },
  ...GROUPS.map((g) => ({ type: 'menu' as const, icon: `tr_${g}`, label: GROUP_NAME[g], items: TRANSITION_LIST.filter((t) => t.group === g).map((t) => ({ command: `tr.set.${t.id}`, label: t.name })) })),
  { type: 'select', command: 'tr.kind', width: 180, options: [{ value: 'none', label: 'Нет' }, ...TRANSITION_LIST.map((t) => ({ value: t.id, label: t.name })), { value: 'other', label: 'Другой (из файла)' }] },
  { type: 'select', command: 'tr.opt', width: 180, options: [{ value: '0', label: 'Параметры эффектов' }] },
] };

export const TRANSITION_TAB: RibbonTab = { id: 'trans', label: 'Переходы', groups: [
  { name: 'Просмотр', items: [{ type: 'large', command: 'tr.preview', icon: 'play', label: 'Просмотр' }] },
  gallery,
  { name: 'Время показа слайдов', items: [
    { type: 'select', command: 'tr.dur', width: 165, options: DURATIONS.map((v) => ({ value: String(v), label: `Длительность ${secs(v)}` })) },
    { type: 'select', command: 'tr.sound', width: 165, options: [{ value: 'none', label: 'Без звука' }, { value: 'file', label: 'Звук из файла…' }, { value: 'loop', label: 'Повторять до следующего' }] },
    { type: 'large', command: 'tr.onClick', icon: 'tr_click', label: 'По щелчку' },
    { type: 'select', command: 'tr.adv', width: 165, options: [{ value: 'off', label: 'Не менять самому' }, ...ADVANCE.map((v) => ({ value: String(v), label: `После ${secs(v)}` }))] },
    { type: 'large', command: 'tr.all', icon: 'tr_all', label: 'Применить ко всем' },
  ] },
] };

/** Значения полей вкладки по текущему слайду. */
export function refreshTransitionTab(): void {
  if (!host) return;
  const s = slide(), t = current();
  const field = (cmd: string) => document.querySelector<HTMLSelectElement>(`select[data-command="${cmd}"]`);
  const set = (cmd: string, value: string, label?: string) => {
    const el = field(cmd);
    if (!el) return;
    if (![...el.options].some((x) => x.value === value)) el.add(new Option(label ?? value, value));
    el.value = value;
  };
  set('tr.kind', t?.id ?? (s.transition ? 'other' : 'none'));
  const opt = field('tr.opt');
  if (opt) {
    const list = t?.options ?? [];
    opt.replaceChildren(...(list.length ? list.map((v, i) => new Option(v.label, String(i))) : [new Option('Без параметров', '0')]));
    opt.value = String(t && list.length ? optionIndex(t, s.transition!, s.trArgs) : 0);
    opt.disabled = !list.length;
  }
  const ms = s.trDur ?? (s.trSpd ? durationOf(undefined, s.trSpd) : t?.dur ?? durationOf());
  set('tr.dur', String(ms), `Длительность ${secs(ms)}`);
  const dur = field('tr.dur');
  if (dur) dur.disabled = !s.transition;
  const sound = field('tr.sound');
  if (sound) {
    sound.querySelector('option[value="cur"]')?.remove();
    if (s.trSound) sound.add(new Option(`♪ ${s.trSound.name}${s.trSound.loop ? ' (по кругу)' : ''}`, 'cur'));
    sound.value = s.trSound ? 'cur' : 'none';
  }
  set('tr.adv', s.advTm == null ? 'off' : String(s.advTm), s.advTm == null ? undefined : `После ${secs(s.advTm)}`);
}
