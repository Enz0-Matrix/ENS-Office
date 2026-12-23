// SPDX-License-Identifier: AGPL-3.0-or-later
// Отчёт о скорости: пользователь включает запись, выполняет медленные действия, получает файл .json.
// В отчёте НЕТ содержимого ячеек, имён листов, имён файлов и значений: только длительности, размеры, счётчики, версия и окружение,
// поэтому файл можно присылать. Запись замедляет программу совсем немного (замеры вокруг вызовов движка и отрисовки).
import type { Model, PerfBookStats } from './engine';
import { traceCommands } from '../../shared/src/problem-report';
import { lastRecalc } from './recalc-open';
import { lastOpenCurve, lastOpenStages } from './open-xlsx';

export interface PerfHost {
  model: () => Model;
  /** Сетка: отрисовка (`draw`) замеряется. */
  grid: object;
  version: string;
  /** Что известно только интерфейсу: оболочка, лента, число фильтров и т. п. (без значений). */
  extra: () => Record<string, unknown>;
  /** Сохранить текст как файл; ответ — куда записано или `null`. */
  save: (name: string, text: string) => Promise<string | null>;
  toast: (text: string) => void;
}

interface Agg { n: number; total: number; max: number }
interface Slow { name: string; ms: number; at: number }

const SLOW_MS = 30;

function round(x: number): number { return Math.round(x * 10) / 10; }

function top(map: Map<string, Agg>, count = 40): Record<string, { calls: number; totalMs: number; maxMs: number }> {
  const out: Record<string, { calls: number; totalMs: number; maxMs: number }> = {};
  [...map.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, count)
    .forEach(([k, v]) => { out[k] = { calls: v.n, totalMs: round(v.total), maxMs: round(v.max) }; });
  return out;
}

/** Время последнего открытия книги по шагам (мс): пишется всегда, в отчёт попадает последнее (там нет имён и путей). */
export interface OpenStats { bytes: number; readMs: number; parseMs: number; setModelMs: number; trackMs: number; afterOpenMs: number; linksMs: number; totalMs: number }
let lastOpen: OpenStats | null = null;
export function noteOpen(stats: OpenStats): void { lastOpen = stats; }

let active = false;
export const perfRecording = (): boolean => active;

/** Записать отчёт: `seconds` секунд или до нажатия «Остановить». */
export async function recordPerfReport(h: PerfHost, seconds = 90): Promise<void> {
  if (active) { h.toast('Запись скорости уже идёт.'); return; }
  active = true;
  const t0 = performance.now();
  const engineAgg = new Map<string, Agg>(), gridAgg = new Map<string, Agg>();
  const slow: Slow[] = [];
  const restore: (() => void)[] = [];
  const note = (agg: Map<string, Agg>, name: string, ms: number): void => {
    const a = agg.get(name) ?? { n: 0, total: 0, max: 0 };
    a.n++; a.total += ms; if (ms > a.max) a.max = ms;
    agg.set(name, a);
    if (ms >= SLOW_MS && slow.length < 200) slow.push({ name, ms: round(ms), at: round(performance.now() - t0) });
  };

  // Замеры вокруг методов движка (класс из WebAssembly): число вызовов, сумма и максимум по каждому методу.
  const model = h.model();
  const proto = Object.getPrototypeOf(model) as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(proto)) {
    const orig = proto[name];
    if (typeof orig !== 'function' || name === 'constructor' || name === 'free' || name.startsWith('__') || name === 'perfStats') continue;
    proto[name] = function (this: unknown, ...args: unknown[]) {
      const t = performance.now();
      try { return (orig as (...a: unknown[]) => unknown).apply(this, args); } finally { note(engineAgg, name, performance.now() - t); }
    };
    restore.push(() => { proto[name] = orig; });
  }
  // Перерисовка сетки.
  const grid = h.grid as unknown as Record<string, unknown>;
  const drawOrig = grid.draw as (() => void) | undefined; // сама отрисовка (render только ставит её в очередь кадра)
  if (typeof drawOrig === 'function') {
    grid.draw = function (this: unknown) {
      const t = performance.now();
      try { return drawOrig.call(this); } finally { note(gridAgg, 'draw', performance.now() - t); }
    };
    restore.push(() => { delete grid.draw; });
  }

  // Команды (кнопки, сочетания, меню): сколько выполнялись и когда появился кадр.
  const commandAgg = new Map<string, Agg>(), frameAgg = new Map<string, Agg>();
  restore.push(traceCommands((c, _arg, ms, frameMs) => { note(commandAgg, c.id, ms); note(frameAgg, c.id, frameMs); }));

  // Долгие задачи, события ввода (время от нажатия до отрисовки), кадры.
  const longtasks: { ms: number; at: number }[] = [];
  const events: { type: string; ms: number; processingMs: number; delayMs: number; at: number }[] = [];
  const observers: PerformanceObserver[] = [];
  const observe = (type: string, opts: PerformanceObserverInit, fn: (e: PerformanceEntry) => void): void => {
    try {
      const o = new PerformanceObserver((list) => list.getEntries().forEach(fn));
      o.observe({ type, ...opts });
      observers.push(o);
    } catch { /* этот вид записей в окне недоступен */ }
  };
  observe('longtask', {}, (e) => { if (longtasks.length < 300) longtasks.push({ ms: round(e.duration), at: round(e.startTime - t0) }); });
  observe('event', { durationThreshold: 16 } as PerformanceObserverInit, (e) => {
    const ev = e as PerformanceEntry & { processingStart: number; processingEnd: number };
    if (events.length < 300) events.push({ type: e.name, ms: round(e.duration), processingMs: round(ev.processingEnd - ev.processingStart), delayMs: round(ev.processingStart - e.startTime), at: round(e.startTime - t0) });
  });
  let frames = 0, slowFrames = 0, maxGap = 0, last = performance.now(), raf = 0;
  const tick = (): void => {
    const now = performance.now(), gap = now - last;
    last = now; frames++;
    if (gap > 50) slowFrames++;
    if (gap > maxGap) maxGap = gap;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const mem = (): number | null => { const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; return m ? Math.round(m.usedJSHeapSize / 1048576) : null; };
  const heapStart = mem();
  // Сколько ячеек обработала отрисовка за кадр: на листе с фильтром это было всё скрытое, а не видимое окно.
  const ds = (h.grid as { drawStats?: { frames: number; cells: number; maxCells: number } }).drawStats;
  const ds0 = ds ? { ...ds } : null;
  if (ds) ds.maxCells = 0;

  // Баннер с остановкой.
  const bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:100000;background:#a4262c;color:#fff;padding:8px 14px;border-radius:6px;font:13px sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center');
  const label = document.createElement('span');
  const stop = document.createElement('button');
  stop.textContent = 'Остановить и сохранить';
  stop.setAttribute('style', 'padding:3px 10px;border:0;border-radius:4px;cursor:pointer');
  bar.append(label, stop);
  document.body.append(bar);
  let finished: () => void = () => {};
  const done = new Promise<void>((res) => { finished = res; });
  stop.addEventListener('click', () => finished());
  const timer = window.setInterval(() => {
    const left = Math.max(0, Math.round(seconds - (performance.now() - t0) / 1000));
    label.textContent = `● Запись скорости: ${left} с. Выполните медленные действия.`;
    if (left <= 0) finished();
  }, 500);
  label.textContent = `● Запись скорости: ${seconds} с. Выполните медленные действия.`;

  await done;

  window.clearInterval(timer);
  cancelAnimationFrame(raf);
  observers.forEach((o) => o.disconnect());
  restore.forEach((r) => r());
  bar.remove();
  active = false;
  const duration = (performance.now() - t0) / 1000;

  let book: PerfBookStats | { error: string } = { error: 'нет' };
  const t1 = performance.now();
  try { book = model.perfStats?.() ?? { error: 'движок без perfStats' }; } catch (e) { book = { error: String(e) }; }
  const statsMs = round(performance.now() - t1);

  const report = {
    format: 'ens-table-perf/1',
    privacy: 'Содержимого ячеек, имён листов и файлов, значений и путей в отчёте нет.',
    app: { name: 'ENS-Table', version: h.version },
    createdAt: new Date().toISOString(),
    recordedSeconds: round(duration),
    environment: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      cores: navigator.hardwareConcurrency,
      deviceMemoryGB: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
      devicePixelRatio: window.devicePixelRatio,
      screen: `${screen.width}x${screen.height}`,
      window: `${window.innerWidth}x${window.innerHeight}`,
      jsHeapMB: { start: heapStart, end: mem() },
      ...h.extra(),
    },
    lastOpen: lastOpen && lastOpenStages ? { ...lastOpen, stages: lastOpenStages, curve: lastOpenCurve } : lastOpen,
    recalcAfterOpen: lastRecalc(),
    book,
    bookStatsMs: statsMs,
    commands: top(commandAgg),
    commandsToFrame: top(frameAgg),
    engineCalls: top(engineAgg),
    grid: top(gridAgg),
    drawCells: ds && ds0 ? { frames: ds.frames - ds0.frames, cells: ds.cells - ds0.cells, perFrame: ds.frames > ds0.frames ? Math.round((ds.cells - ds0.cells) / (ds.frames - ds0.frames)) : 0, maxPerFrame: ds.maxCells } : null,
    frames: { count: frames, over50ms: slowFrames, maxGapMs: round(maxGap) },
    longTasks: { count: longtasks.length, totalMs: round(longtasks.reduce((s, x) => s + x.ms, 0)), top: [...longtasks].sort((a, b) => b.ms - a.ms).slice(0, 30) },
    inputEvents: [...events].sort((a, b) => b.ms - a.ms).slice(0, 60),
    slowCalls: slow.slice(0, 120),
    note: `Вызовы дольше ${SLOW_MS} мс перечислены в slowCalls; суммы по методам — в engineCalls и grid.`,
  };
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  try {
    const where = await h.save(`ens-table-perf-${stamp}.json`, JSON.stringify(report, null, 2));
    h.toast(where ? `Отчёт о скорости сохранён: ${where}` : 'Сохранение отчёта отменено.');
  } catch (e) {
    h.toast(`Отчёт не сохранён: ${String(e)}`);
  }
}
