// SPDX-License-Identifier: AGPL-3.0-or-later
// Область анимации (справа) и действия вкладки «Анимация»: список эффектов слайда, порядок перетаскиванием, запуск, параметры,
// просмотр на слайде. Данные правит anim-edit.ts через `host.edit` (один эффект = один шаг отмены).

import type { Pres } from './model';
import { pickSound, playSound } from './sound';
import { fxTarget, playEffect } from './anim';
import { CLASS_NAME, CLASS_ORDER, DIRS, PRESETS, START_NAME, dirsOf, effectName, move, newEffect, presetOf, rows, setRows, type FxRow, type PresetInfo } from './anim-edit';
import { fxLength, type AnimEffect, type Obj, type Slide } from './model';

export interface AnimHost {
  pres(): Pres;
  slide(): Slide;
  /** Выделенные объекты слайда. */
  selection(): number[];
  selectObj(id: number): void;
  objName(id: number): string;
  /** Номера непустых абзацев надписи объекта (пусто — текста нет). */
  paragraphs(id: number): number[];
  /** Изменить презентацию одним шагом отмены. */
  edit(fn: () => void): void;
  /** Элемент слайда на экране редактора (для просмотра) и размер слайда в пикселях. */
  canvasSlide(): { el: HTMLElement; w: number; h: number } | null;
  redraw(): void;
  /** Обновить поля вкладки «Анимация» по выбранному эффекту. */
  refreshUi(): void;
  toast(text: string): void;
}

let host: AnimHost;
let pane: HTMLElement | null = null;
let list: HTMLElement | null = null;
let current = -1;
let timers: number[] = [];
let dragFrom = -1;

const CLASS_GLYPH: Record<AnimEffect['cls'], string> = { entr: '★', emph: '✦', exit: '✖', path: '➜' };
const START_SHORT: Record<AnimEffect['start'], string> = { click: 'Щелчок', with: 'С пред.', after: 'После' };

/** Слайд, чьи эффекты сейчас показаны в области (при смене слайда выбор сбрасывается). */
let shownSlide: Slide | null = null;

export function initAnimPanel(h: AnimHost): void {
  host = h;
  const work = document.getElementById('work');
  if (!work) return;
  pane = document.createElement('aside');
  pane.id = 'animpane';
  pane.className = 'animpane';
  pane.hidden = true;
  pane.setAttribute('aria-label', 'Область анимации');
  work.append(pane);
}

export const paneOpen = (): boolean => !!pane && !pane.hidden;

export function togglePane(open?: boolean): void {
  if (!pane) return;
  pane.hidden = open === undefined ? !pane.hidden : !open;
  if (!pane.hidden) renderPane();
}

export const selectedRow = (): FxRow | undefined => (host ? rows(host.slide())[current] : undefined);

/** Перерисовать область и привести выбор в порядок; вызывается после любой правки, смены слайда и выделения. */
export function renderPane(): void {
  if (!host) return;
  stopPreview();
  const slide = host.slide();
  if (shownSlide !== slide) { shownSlide = slide; current = -1; }
  const all = rows(slide);
  if (current >= all.length) current = all.length - 1;
  // Выделили объект на слайде: подсвечиваем его первый эффект.
  const sel = host.selection();
  if (sel.length === 1 && (current < 0 || all[current]?.fx.id !== sel[0])) {
    const k = all.findIndex((r) => r.fx.id === sel[0]);
    if (k >= 0) current = k;
  }
  if (!pane || pane.hidden) return;
  pane.replaceChildren();
  const head = document.createElement('div');
  head.className = 'ap-head';
  head.innerHTML = '<b>Область анимации</b>';
  const close = document.createElement('button');
  close.className = 'ap-x';
  close.title = 'Закрыть (Alt+Shift+A)';
  close.setAttribute('aria-label', 'Закрыть область анимации');
  close.textContent = '×';
  close.onclick = () => togglePane(false);
  head.append(close);
  const play = document.createElement('button');
  play.className = 'ap-play';
  play.textContent = '▶ Просмотр';
  play.title = 'Воспроизвести анимации слайда (Ctrl+Alt+P)';
  play.onclick = () => preview();
  const chosen = all[current]?.fx;
  let soundRow: HTMLElement | null = null;
  if (chosen) {
    soundRow = document.createElement('label');
    soundRow.className = 'sp-row';
    const s = document.createElement('select');
    s.dataset.k = 'fx.sound';
    s.add(new Option('Без звука', 'none'));
    s.add(new Option('Звук из файла…', 'file'));
    if (chosen.sound) s.add(new Option(`♪ ${chosen.sound.name}`, 'cur'));
    s.value = chosen.sound ? 'cur' : 'none';
    s.onchange = () => {
      if (s.value === 'none') patch((r) => { delete r.fx.sound; });
      else if (s.value === 'file') { s.value = chosen.sound ? 'cur' : 'none'; pickSound(host.pres(), (snd) => { patch((r) => { r.fx.sound = snd; }); playSound(host.pres(), snd); }, host.toast); }
    };
    soundRow.append('Звук эффекта', s);
  }
  list = document.createElement('div');
  list.className = 'ap-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Эффекты слайда');
  if (!all.length) {
    const empty = document.createElement('p');
    empty.className = 'ap-empty';
    empty.textContent = 'На слайде нет анимаций. Выделите объект и выберите эффект на вкладке «Анимация».';
    list.append(empty);
  }
  const total = Math.max(1000, ...all.map((r) => r.fx.delay + fxLength(r.fx)));
  const mainCount = slide.steps?.filter((x) => x.trigger == null).length ?? 0;
  all.forEach((r, i) => {
    if (r.fx.trigger != null && r.fx.trigger !== all[i - 1]?.fx.trigger) {
      const h = document.createElement('div');
      h.className = 'ap-trig';
      h.textContent = `Триггер: ${host.objName(r.fx.trigger)}`;
      list!.append(h);
    }
    const row = document.createElement('div');
    row.className = `ap-row${i === current ? ' on' : ''} cls-${r.fx.cls}`;
    row.draggable = true;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(i === current));
    row.tabIndex = 0;
    const clickMark = r.fx.start === 'click' ? `<i class="ap-n">${r.fx.trigger == null ? r.step + 1 : r.step - mainCount + 1}</i>` : '<i class="ap-n"></i>';
    row.innerHTML = `${clickMark}<i class="ap-ic" title="${CLASS_NAME[r.fx.cls]}">${CLASS_GLYPH[r.fx.cls]}</i><span class="ap-t"><b></b><small></small></span><em class="ap-st" title="${START_NAME[r.fx.start]}">${START_SHORT[r.fx.start]}</em><span class="ap-bar"><i style="left:${(r.fx.delay / total) * 100}%;width:${Math.max(2, (fxLength(r.fx) / total) * 100)}%"></i></span>`;
    row.querySelector('b')!.textContent = host.objName(r.fx.id) + (r.fx.para == null ? '' : `: абзац ${r.fx.para + 1}`);
    row.querySelector('small')!.textContent = effectName(r.fx) + (r.fx.dur ? `, ${(r.fx.dur / 1000).toLocaleString('ru-RU')} с` : '');
    row.onclick = () => { current = i; host.selectObj(r.fx.id); renderPane(); host.refreshUi(); };
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Delete') { e.preventDefault(); removeSelected(); }
      else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveSelected(-1); }
      else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveSelected(1); }
      else if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); current = i - 1; host.selectObj(all[i - 1].fx.id); renderPane(); host.refreshUi(); list?.querySelectorAll<HTMLElement>('.ap-row')[i - 1]?.focus(); }
      else if (e.key === 'ArrowDown' && i < all.length - 1) { e.preventDefault(); current = i + 1; host.selectObj(all[i + 1].fx.id); renderPane(); host.refreshUi(); list?.querySelectorAll<HTMLElement>('.ap-row')[i + 1]?.focus(); }
    });
    row.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); row.classList.add('drag'); });
    row.addEventListener('dragend', () => { dragFrom = -1; row.classList.remove('drag'); });
    row.addEventListener('dragover', (e) => { if (dragFrom >= 0) { e.preventDefault(); row.classList.add('over'); } });
    row.addEventListener('dragleave', () => row.classList.remove('over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = dragFrom;
      dragFrom = -1;
      if (from < 0 || from === i) return;
      host.edit(() => setRows(host.slide(), move(rows(host.slide()), from, i)));
      current = i;
    });
    list!.append(row);
  });
  pane.append(head, play, list);
  if (soundRow) pane.append(soundRow);
  const del = document.createElement('div');
  del.className = 'ap-foot';
  del.textContent = 'Перетащите строку, чтобы изменить порядок. Del удаляет, Alt+↑/↓ двигает.';
  pane.append(del);
}

// ---------- действия вкладки «Анимация» ----------

/** Применить эффект из галереи к выделенному объекту: заменяет выбранный эффект того же объекта, иначе добавляет новый в конец. */
export function applyPreset(p: PresetInfo, forceAdd = false): void {
  const ids = host.selection();
  if (!ids.length) { host.toast('Выделите объект на слайде, чтобы добавить анимацию.'); return; }
  host.edit(() => {
    const s = host.slide();
    const all = rows(s);
    const cur = current >= 0 ? all[current] : undefined;
    if (!forceAdd && cur && ids.includes(cur.fx.id)) {
      // Замена: сохраняем запуск и задержку, класс, пресет и длительность новые.
      const fx = newEffect(cur.fx.id, p, cur.fx.start);
      if (cur.fx.para != null) fx.para = cur.fx.para;
      if (cur.fx.trigger != null) fx.trigger = cur.fx.trigger;
      all[current] = { fx, own: cur.own, step: cur.step };
      setRows(s, all);
      return;
    }
    const added = ids.map((id, i) => ({ fx: newEffect(id, p, i === 0 ? 'click' : 'with'), own: 0, step: 0 }));
    // Новый эффект идёт после выбранного (как «Добавить анимацию» в PowerPoint), иначе в конец.
    const at = current >= 0 ? current + 1 : all.length;
    all.splice(at, 0, ...added);
    setRows(s, all);
    current = at;
  });
}

export function removeSelected(): void {
  if (current < 0) return;
  const idx = current;
  host.edit(() => { const all = rows(host.slide()); all.splice(idx, 1); setRows(host.slide(), all); });
  current = Math.min(idx, rows(host.slide()).length - 1);
  renderPane();
}

export function moveSelected(delta: number): void {
  if (current < 0) return;
  const from = current, to = current + delta;
  const all = rows(host.slide());
  if (to < 0 || to >= all.length) return;
  host.edit(() => setRows(host.slide(), move(rows(host.slide()), from, to)));
  current = to;
  renderPane();
}

function patch(fn: (r: FxRow) => void): void {
  if (current < 0) { host.toast('Сначала выберите эффект в области анимации или выделите объект с анимацией.'); return; }
  const idx = current;
  host.edit(() => { const all = rows(host.slide()); if (all[idx]) { fn(all[idx]); setRows(host.slide(), all); } });
}

export const setStart = (v: AnimEffect['start']): void => patch((r) => { r.fx.start = v; });
export const setDuration = (ms: number): void => patch((r) => { r.fx.dur = Math.max(0, ms); });
export const setDelay = (ms: number): void => patch((r) => { r.own = Math.max(0, ms); });
export const setDirection = (sub: number): void => patch((r) => { if (presetOf(r.fx)?.dir) r.fx.sub = sub; });

export const setPath = (path: string): void => patch((r) => { if (r.fx.cls === 'path') r.fx.path = path; });
export const setColor = (c: string): void => patch((r) => { if (r.fx.color && c) r.fx.color = c.toUpperCase(); });
export const currentColor = (): string | null => selectedRow()?.fx.color ?? null;

/** «Весь объект» или «По абзацам» для выбранного эффекта (как «Параметры эффектов» PowerPoint). */
export function setBuild(byPara: boolean): void {
  const r = selectedRow();
  if (!r) return;
  const { id, cls } = r.fx;
  const paras = host.paragraphs(id);
  if (byPara && !paras.length) { host.toast('В этом объекте нет текста.'); return; }
  const same = (x: FxRow) => x.fx.id === id && x.fx.cls === cls;
  if (byPara === (r.fx.para != null)) return;
  host.edit(() => {
    const all = rows(host.slide());
    const at = all.findIndex(same);
    const first = all[at];
    const next: FxRow[] = byPara
      ? paras.map((para, i) => ({ ...first, fx: { ...first.fx, para, start: i ? 'click' : first.fx.start }, own: i ? 0 : first.own }))
      : [{ ...first, fx: { ...first.fx, para: undefined } }];
    const rest = all.filter((x) => !same(x));
    rest.splice(all.slice(0, at).filter((x) => !same(x)).length, 0, ...next);
    setRows(host.slide(), rest);
    current = rest.indexOf(next[0]);
  });
}
/** 'all' | 'para' для выбранного эффекта; null — у объекта нет текста. */
export function currentBuild(): string | null {
  const f = selectedRow()?.fx;
  return f && host.paragraphs(f.id).length ? (f.para == null ? 'all' : 'para') : null;
}

/** Запуск щелчком по объекту (триггер) или обычный порядок слайда (без аргумента). */
export function setTrigger(id?: number): void {
  patch((r) => {
    if (id == null) delete r.fx.trigger; else r.fx.trigger = id;
    r.fx.start = 'click';
  });
  // Эффект переехал в конец списка или группы: держим его выбранным.
  if (current >= 0) renderPane();
}
export const currentTrigger = (): string | null => { const f = selectedRow()?.fx; return f ? String(f.trigger ?? 0) : null; };

/** «Анимировать текст»: всё сразу, по словам или по буквам. */
export const setIterate = (v: string): void => patch((r) => { if (v === 'lt' || v === 'wd') r.fx.iterate = { type: v, gap: 0.1 }; else delete r.fx.iterate; });
export const currentIterate = (): string | null => { const f = selectedRow()?.fx; return f && host.paragraphs(f.id).length ? f.iterate?.type ?? 'all' : null; };

/** Сглаживание из списка: none, in (мягкое начало), out (мягкое окончание), both. */
export const setSmooth = (v: string): void => patch((r) => {
  delete r.fx.accel; delete r.fx.decel;
  if (v === 'in') r.fx.accel = 1; else if (v === 'out') r.fx.decel = 1; else if (v === 'both') Object.assign(r.fx, { accel: 0.5, decel: 0.5 });
});
export const setRepeat = (n: number): void => patch((r) => { if (n === 1) delete r.fx.repeat; else r.fx.repeat = n; });
export const setAutoRev = (on: boolean): void => patch((r) => { if (on) r.fx.autoRev = true; else delete r.fx.autoRev; });
export const setRewind = (on: boolean): void => patch((r) => { if (on) r.fx.rewind = true; else delete r.fx.rewind; });
export function currentSettings(): { smooth: string; repeat: string; autoRev: string; rewind: string } | null {
  const f = selectedRow()?.fx;
  return f ? { smooth: f.accel && f.decel ? 'both' : f.accel ? 'in' : f.decel ? 'out' : 'none', repeat: String(f.repeat ?? 1), autoRev: f.autoRev ? '1' : '0', rewind: f.rewind ? '1' : '0' } : null;
}

/** Значения для лент (выбранный эффект): начало, длительность, задержка, сторона. */
export function currentValues(): { start: string; dur: string; delay: string; dir: string } | null {
  const r = selectedRow();
  if (!r) return null;
  return { start: r.fx.start, dur: String(r.fx.dur), delay: String(r.own), dir: presetOf(r.fx)?.dir ? String(r.fx.sub) : '' };
}

// ---------- просмотр ----------

export function stopPreview(): void {
  if (!timers.length) return;
  timers.forEach((t) => clearTimeout(t));
  timers = [];
  host.redraw();
}

/** Воспроизвести анимации слайда на экране редактора: шаг за шагом, затем вернуть слайд в прежний вид. */
export function preview(): void {
  stopPreview();
  const slide = host.slide();
  const target = host.canvasSlide();
  if (!target || !slide.steps?.length) { host.toast('На слайде нет анимаций.'); return; }
  // Объекты и абзацы, чей первый эффект — вход, до него скрыты.
  const seen = new Set<string>();
  for (const r of rows(slide)) {
    const key = `${r.fx.id}:${r.fx.para ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const e = r.fx.cls === 'entr' ? fxTarget(target.el, r.fx) : null;
    if (e) e.style.visibility = 'hidden';
  }
  let at = 300;
  for (const st of slide.steps) {
    const fxs = st.fx ?? [];
    const length = Math.max(0, ...fxs.map((f) => f.delay + fxLength(f)));
    timers.push(window.setTimeout(() => { for (const f of fxs) { const e = fxTarget(target.el, f); if (e) playEffect(e, f, target.w, target.h); } }, at));
    at += length + 500;
  }
  timers.push(window.setTimeout(() => { timers = []; host.redraw(); }, at + 400));
}

/** Варианты «Параметров эффектов» выбранного эффекта. */
export const currentDirs = (): { value: number; label: string }[] => { const r = selectedRow(); return r ? dirsOf(presetOf(r.fx)) : []; };

export { CLASS_NAME, CLASS_ORDER, DIRS, PRESETS, START_NAME };
export type { Obj };
