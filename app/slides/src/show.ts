// SPDX-License-Identifier: AGPL-3.0-or-later
// Показ презентации (docs/09-ens-slides-plan.md, раздел 4): во весь экран, клавиши как в PowerPoint, шаги анимаций
// как в PowerPoint (что появляется на каждом щелчке; эффект — упрощённое выцветание, раздел 4.3), переходы
// «Выцветание», «Сдвиг», остальные — растворением. Режим докладчика — второе окно, связь через BroadcastChannel.

import type { Pres, Slide } from './model';
import { renderSlide } from './render';
import { playEffect, fxTarget, hideParagraphs, doneSteps } from './anim';
import { playTransition } from './trfx';
import { playSound, stopSounds } from './sound';

export const CHANNEL = 'ens-slides-show';
export type ShowMsg =
  | { t: 'state'; index: number; step: number; ended: boolean }
  | { t: 'pres'; pres: Pres; index: number; step: number }
  | { t: 'go'; index: number; step?: number }
  | { t: 'next' } | { t: 'prev' } | { t: 'end' } | { t: 'hello' };

/** Объекты, скрытые до шага step (появятся позже) и уже исчезнувшие. */
export function hiddenAt(slide: Slide, step: number, fired: Map<number, number> = new Map()): Set<number> {
  const out = new Set<number>();
  const steps = slide.steps ?? [];
  const done = doneSteps(steps, step, fired);
  steps.forEach((s, i) => { if (!done[i]) s.show.forEach((id) => out.add(id)); });
  steps.forEach((s, i) => { if (done[i]) s.hide.forEach((id) => out.add(id)); });
  // Объект, который и появляется, и исчезает, до появления скрыт.
  return out;
}

/** Щелчки по порядку слайда; шаги триггеров считаются отдельно. */
const stepCount = (s: Slide) => s.steps?.filter((x) => x.trigger == null).length ?? 0;

export interface Show { stop(): void; state(): { index: number; step: number } }

export function startShow(pres: Pres, from: number, onEnd: (last: number) => void, opts: { presenter?: boolean } = {}): Show {
  const root = document.createElement('div');
  root.className = 'show';
  root.tabIndex = -1;
  const stage = document.createElement('div');
  stage.className = 'show-stage';
  root.append(stage);
  document.body.append(root);
  let index = Math.max(0, Math.min(from, pres.slides.length - 1));
  let step = 0;
  let ended = false;
  let stopped = false;
  let black: 'black' | 'white' | null = null;
  let typed = '';
  /** Сколько щелчков уже сделано по каждому триггеру на этом слайде. */
  const fired = new Map<number, number>();
  const chan = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;

  const fit = (el: HTMLElement) => {
    const k = Math.min(window.innerWidth / (pres.w / 9525), window.innerHeight / (pres.h / 9525));
    el.style.transform = `translate(-50%, -50%) scale(${k})`;
  };

  let lastIndex = -1;
  function draw(transition = false): void {
    clearTimeout(advTimer);
    if (index !== lastIndex) fired.clear();
    const prev = stage.querySelector<HTMLElement>('.show-slide');
    stage.replaceChildren();
    if (ended) {
      const end = document.createElement('div');
      end.className = 'show-end';
      end.textContent = 'Конец показа слайдов. Щёлкните, чтобы выйти.';
      stage.append(end);
    } else {
      const slide = pres.slides[index];
      const el = renderSlide(pres, slide, { hidden: hiddenAt(slide, step, fired) });
      el.classList.add('show-slide');
      hideParagraphs(el, slide.steps, step, fired);
      fit(el);
      const before = lastIndex >= 0 && lastIndex < index ? pres.slides[lastIndex] : null;
      if (transition && slide.trSound) playSound(pres, slide.trSound);
      // Переход запущен — автопереход отсчитывается после него (armAdvance).
      if (!(transition && prev && playTransition(stage, prev, el, before, slide, armAdvance))) {
        stage.append(el);
        armAdvance();
      }
    }
    lastIndex = ended ? -1 : index;
    root.dataset.cover = black ?? '';
    chan?.postMessage({ t: 'state', index, step, ended } satisfies ShowMsg);
  }

  /** Автопереход (advTm): через заданное время после появления слайда показ листает дальше. */
  let advTimer = 0;
  function armAdvance(): void {
    clearTimeout(advTimer);
    // Первый шаг анимации стартует сам («после предыдущего» без щелчка).
    if (!ended && !black && step === 0 && pres.slides[index].steps?.[0]?.auto) { step = 1; revealStep(); }
    if (ended || black || stopped) return;
    const s = pres.slides[index];
    if (s.advTm == null) return;
    const at = index;
    advTimer = window.setTimeout(() => {
      if (stopped || ended || black || index !== at) return;
      if (index < pres.slides.length - 1) { index++; step = 0; draw(true); } else { ended = true; draw(); }
    }, Math.max(0, s.advTm));
  }

  /** Появление объектов шага — выцветанием поверх уже показанного (без перерисовки слайда). */
  function revealStep(at = step - 1): void {
    const slide = pres.slides[index];
    const s = slide.steps?.[at];
    const el = stage.querySelector('.show-slide');
    if (!s || !el) { draw(); return; }
    if (s.fx?.length) {
      // Эффекты с настоящими временами (пресеты PowerPoint): каждый на своём объекте.
      for (const f of s.fx) {
        const o = fxTarget(el, f);
        if (o) playEffect(o, f, pres.w / 9525, pres.h / 9525);
        if (f.sound) playSound(pres, f.sound, f.delay);
      }
      chan?.postMessage({ t: 'state', index, step, ended } satisfies ShowMsg);
      return;
    }
    for (const id of s.show) {
      const o = el.querySelector<HTMLElement>(`:scope > .obj[data-id="${id}"]`);
      if (o) { o.style.visibility = ''; o.classList.add('fx-in'); }
    }
    for (const id of s.hide) {
      const o = el.querySelector<HTMLElement>(`:scope > .obj[data-id="${id}"]`);
      if (o) { o.classList.add('fx-out'); setTimeout(() => { o.style.visibility = 'hidden'; }, 480); }
    }
    chan?.postMessage({ t: 'state', index, step, ended } satisfies ShowMsg);
  }

  function next(): void {
    if (black) { black = null; draw(); return; }
    if (ended) { stop(); return; }
    const slide = pres.slides[index];
    if (step < stepCount(slide)) { step++; revealStep(); return; }
    if (index < pres.slides.length - 1) { index++; step = 0; draw(true); return; }
    ended = true;
    draw();
  }

  function prev(): void {
    if (ended) { ended = false; step = stepCount(pres.slides[index]); draw(); return; }
    if (step > 0) { step--; draw(); return; }
    if (index > 0) { index--; step = stepCount(pres.slides[index]); draw(); }
  }

  function go(i: number, s = 0): void {
    ended = false;
    index = Math.max(0, Math.min(i, pres.slides.length - 1));
    step = Math.max(0, Math.min(s, stepCount(pres.slides[index])));
    draw(true);
  }

  function onKey(e: KeyboardEvent): void {
    const k = e.key;
    if (/^\d$/.test(k)) { typed += k; return; }
    if (k === 'Enter' && typed) { go(Number(typed) - 1); typed = ''; e.preventDefault(); return; }
    typed = '';
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N', 'т', 'Т'].includes(k)) { e.preventDefault(); next(); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P', 'з', 'З'].includes(k)) { e.preventDefault(); prev(); }
    else if (k === 'Home') go(0);
    else if (k === 'End') go(pres.slides.length - 1);
    else if (k === 'b' || k === 'B' || k === 'и' || k === 'И' || k === '.') { black = black === 'black' ? null : 'black'; draw(); }
    else if (k === 'w' || k === 'W' || k === 'ц' || k === 'Ц' || k === ',') { black = black === 'white' ? null : 'white'; draw(); }
    else if (k === 'Escape' || k === '-') { e.preventDefault(); stop(); }
  }

  const onResize = () => { const el = stage.querySelector<HTMLElement>('.show-slide'); if (el) fit(el); };
  /** Щелчок по объекту-триггеру запускает его следующий шаг (после последнего — снова с первого) и не листает. */
  function fireTrigger(target: HTMLElement): boolean {
    const id = Number(target.closest<HTMLElement>('.obj')?.dataset.id);
    const own = (pres.slides[index]?.steps ?? []).flatMap((s, i) => (!ended && !black && s.trigger === id ? [i] : []));
    if (!own.length) return false;
    let n = fired.get(id) ?? 0;
    if (n >= own.length) { n = 0; fired.delete(id); draw(); }
    fired.set(id, n + 1);
    revealStep(own[n]);
    return true;
  }

  const onClick = (e: MouseEvent) => { if ((e.target as HTMLElement).closest('a')) return; if (fireTrigger(e.target as HTMLElement)) return; if (!ended && pres.slides[index].advClick === false) return; next(); };
  const onContext = (e: MouseEvent) => { e.preventDefault(); prev(); };
  root.addEventListener('click', onClick);
  root.addEventListener('contextmenu', onContext);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  if (chan) chan.onmessage = (e: MessageEvent<ShowMsg>) => {
    const m = e.data;
    if (m.t === 'next') next();
    else if (m.t === 'prev') prev();
    else if (m.t === 'go') go(m.index, m.step);
    else if (m.t === 'end') stop();
    else if (m.t === 'hello') chan.postMessage({ t: 'pres', pres, index, step } satisfies ShowMsg);
  };
  if (root.requestFullscreen && !opts.presenter) root.requestFullscreen().catch(() => { /* окно без полноэкранного режима: показ во всё окно */ });
  draw();
  root.focus();

  function stop(): void {
    stopSounds();
    if (stopped) return;
    stopped = true;
    clearTimeout(advTimer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    chan?.postMessage({ t: 'end' } satisfies ShowMsg);
    chan?.close();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    root.remove();
    onEnd(index);
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !stopped && !opts.presenter && root.isConnected && root.dataset.fs === '1') stop(); else if (document.fullscreenElement === root) root.dataset.fs = '1'; });
  return { stop, state: () => ({ index, step }) };
}

/** Окно докладчика: текущий и следующий слайд, заметки, таймер, кнопки. Открывается в отдельном окне (?presenter). */
export function presenterView(): void {
  document.body.className = 'presenter';
  document.body.innerHTML = `<div class="pv-top"><span id="pv-timer">00:00:00</span><span id="pv-num"></span><button id="pv-prev">◀ Назад</button><button id="pv-next">Далее ▶</button><button id="pv-end">Завершить показ</button></div>
    <div class="pv-main"><div class="pv-cur" id="pv-cur"></div><div class="pv-side"><div class="pv-label">Следующий слайд</div><div class="pv-next" id="pv-nextslide"></div><div class="pv-label">Заметки</div><div class="pv-notes" id="pv-notes"></div></div></div>`;
  const chan = new BroadcastChannel(CHANNEL);
  let pres: Pres | null = null;
  let index = 0, step = 0;
  const t0 = Date.now();
  setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    document.getElementById('pv-timer')!.textContent = [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
  }, 1000);
  const put = (host: HTMLElement, i: number, st: number) => {
    host.replaceChildren();
    if (!pres || i >= pres.slides.length) { host.textContent = i >= (pres?.slides.length ?? 0) ? 'Конец показа' : ''; return; }
    const el = renderSlide(pres, pres.slides[i], { hidden: hiddenAt(pres.slides[i], st) });
    const k = host.clientWidth / (pres.w / 9525);
    el.style.transform = `scale(${k})`;
    el.style.transformOrigin = '0 0';
    hideParagraphs(el, pres.slides[i].steps, st);
    host.style.height = `${(pres.h / 9525) * k}px`;
    host.append(el);
  };
  const draw = () => {
    if (!pres) return;
    put(document.getElementById('pv-cur')!, index, step);
    put(document.getElementById('pv-nextslide')!, index + 1, 0);
    document.getElementById('pv-notes')!.textContent = pres.slides[index]?.notes || '(заметок нет)';
    document.getElementById('pv-num')!.textContent = `Слайд ${index + 1} из ${pres.slides.length}${pres.slides[index]?.steps?.length ? ` · шаг ${step} из ${pres.slides[index].steps!.length}` : ''}`;
  };
  chan.onmessage = (e: MessageEvent<ShowMsg>) => {
    const m = e.data;
    if (m.t === 'pres') { pres = m.pres; index = m.index; step = m.step; draw(); }
    if (m.t === 'state') { index = m.index; step = m.step; draw(); }
    if (m.t === 'end') window.close();
  };
  chan.postMessage({ t: 'hello' } satisfies ShowMsg);
  document.getElementById('pv-next')!.onclick = () => chan.postMessage({ t: 'next' } satisfies ShowMsg);
  document.getElementById('pv-prev')!.onclick = () => chan.postMessage({ t: 'prev' } satisfies ShowMsg);
  document.getElementById('pv-end')!.onclick = () => chan.postMessage({ t: 'end' } satisfies ShowMsg);
  window.addEventListener('keydown', (e) => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) chan.postMessage({ t: 'next' } satisfies ShowMsg);
    if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) chan.postMessage({ t: 'prev' } satisfies ShowMsg);
    if (e.key === 'Escape') chan.postMessage({ t: 'end' } satisfies ShowMsg);
  });
  window.addEventListener('resize', draw);
}
