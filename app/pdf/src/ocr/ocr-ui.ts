// SPDX-License-Identifier: AGPL-3.0-or-later
// Команда «Распознать»: вид листа не меняется, поверх картинки кладётся невидимый текст — его находит поиск и
// можно скопировать в другой программе. Всё распознанное — один шаг отмены.

import { call } from '../engine';
import type { DocInfo, OcrPage, Op } from '../engine-types';
import { startRecognizer, type Recognizer } from './recognize';

export interface OcrHost {
  sizes(): DocInfo['sizes'];
  current(): number;
  /** Тот же ли документ, что при запуске (другой файл или правка листов — результат не годится). */
  stamp(): unknown;
  idle(): Promise<void>;
  act(op: Op): Promise<void>;
  dialog(build: (box: HTMLElement, close: () => void) => void, onClose?: () => void): void;
  toast(text: string): void;
}

/** Сколько знаков текста на листе, чтобы не считать его сканом (номер или штамп поверх скана — ещё скан). */
const HAS_TEXT = 30;

export async function hasText(page: number): Promise<boolean> {
  const list = await call('objects', page);
  return list.reduce((n, o) => n + (o.text ?? '').trim().length, 0) > HAS_TEXT;
}

async function picture(host: OcrHost, page: number): Promise<HTMLCanvasElement> {
  const size = host.sizes()[page];
  // 250 точек на дюйм хватает для мелкого шрифта; большие листы — не больше 4000 точек по длинной стороне.
  const k = Math.min(250 / 72, 4000 / Math.max(size.w, size.h));
  const w = Math.round(size.w * k), h = Math.round(size.h * k);
  await host.idle();
  const data = await call('render', page, w, h);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
  return canvas;
}

export function recognizeDialog(host: OcrHost): void {
  host.dialog((box, close) => {
    const h = document.createElement('h2');
    h.textContent = 'Распознать скан';
    const p = document.createElement('p');
    p.textContent = 'Вид листа не изменится: поверх картинки добавится невидимый текст, чтобы работали поиск и копирование. Языки: русский и английский. Ошибки распознавания возможны.';
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const button = (text: string, onclick: () => void, primary = false) => {
      const b = document.createElement('button');
      b.textContent = text;
      if (primary) b.className = 'primary';
      b.onclick = onclick;
      actions.append(b);
    };
    button('Отмена', close);
    button('Этот лист', () => { close(); void run(host, [host.current()]); }, true);
    if (host.sizes().length > 1) button('Все листы', () => { close(); void run(host, host.sizes().map((_, i) => i)); });
    box.append(h, p, actions);
  });
}

async function run(host: OcrHost, pages: number[]): Promise<void> {
  const before = host.stamp();
  let stopped = false;
  let finished = false;
  let recognizer: Recognizer | null = null;
  let status!: HTMLElement;
  let bar!: HTMLProgressElement;
  let closeDialog = () => {};
  let cancel = () => {};
  const cancelled = new Promise<never>((_, no) => { cancel = () => no(new Error('отменено')); });
  cancelled.catch(() => {});
  host.dialog((box, close) => {
    closeDialog = close;
    const h = document.createElement('h2');
    h.textContent = 'Распознавание';
    status = document.createElement('p');
    status.setAttribute('aria-live', 'polite');
    status.textContent = 'Готовлю…';
    bar = document.createElement('progress');
    bar.max = pages.length;
    bar.className = 'dlg-field';
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const stop = document.createElement('button');
    stop.textContent = 'Остановить';
    stop.onclick = close;
    actions.append(stop);
    box.append(h, status, bar, actions);
  }, () => { if (!finished) { stopped = true; cancel(); } });
  const found: OcrPage[] = [];
  let skipped = 0, empty = 0, at = 0;
  try {
    const starting = startRecognizer((part) => { bar.value = at + part; });
    // Остановили во время загрузки: поток всё равно надо закрыть, когда он поднимется.
    void starting.then((r) => { if (stopped) void r.stop(); }, () => {});
    recognizer = await Promise.race([starting, cancelled]);
    for (at = 0; at < pages.length && !stopped; at++) {
      const page = pages[at];
      status.textContent = `Лист ${page + 1} (${at + 1} из ${pages.length})…`;
      bar.value = at;
      if (await hasText(page)) { skipped++; continue; }
      const words = await Promise.race([recognizer.words(await picture(host, page)), cancelled]);
      if (words.length) found.push({ page, words }); else empty++;
    }
  } catch (e) {
    if (!stopped) host.toast(`Распознать не удалось: ${(e as Error).message ?? e}`);
  } finally {
    finished = true;
    closeDialog();
    if (recognizer) void recognizer.stop().catch(() => {});
  }
  if (stopped) { host.toast('Распознавание остановлено, документ не изменён.'); return; }
  if (host.stamp() !== before) { host.toast('Пока шло распознавание, документ изменился: запустите ещё раз.'); return; }
  const parts = [
    found.length ? `Распознано листов: ${found.length}.` : '',
    skipped ? `Пропущено листов, где текст уже есть: ${skipped}.` : '',
    empty ? `Листов без распознанного текста: ${empty}.` : '',
  ].filter(Boolean).join(' ');
  if (found.length) await host.act({ t: 'ocr', pages: found });
  host.toast(parts);
}
