// SPDX-License-Identifier: AGPL-3.0-or-later
// «Листы в картинки»: формат, разрешение, диапазон. Одна страница — общим «Сохранить как рисунок»
// (app/shared/src/save-image.ts, как в ENS-Text), несколько — в выбранную папку (в браузере скачиваются по очереди).

import * as platform from '../../shared/src/platform';
import { isMobile } from '../../shared/src/mobile';
import { saveImageAs } from '../../shared/src/save-image';

export interface ExportHost {
  name(): string;
  /** Размеры страниц в пунктах. */
  sizes(): { w: number; h: number }[];
  current(): number;
  selected(): number[];
  render(page: number, width: number, height: number): Promise<ArrayBuffer>;
  dialog(build: (box: HTMLElement, close: () => void) => void): void;
  toast(text: string): void;
}

/** «1-3, 5» → [0, 1, 2, 4]; null — записано непонятно или таких листов нет. */
export function parseRange(text: string, count: number): number[] | null {
  const out = new Set<number>();
  for (const part of text.split(/[,;]/)) {
    const m = /^\s*(\d+)\s*(?:[-–—]\s*(\d+)\s*)?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (a < 1 || b < a || b > count) return null;
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

/** Больше этой стороны браузер картинку не соберёт. */
const MAX_SIDE = 10000;

export function pixels(size: { w: number; h: number }, dpi: number): { w: number; h: number } {
  let w = (size.w * dpi) / 72, h = (size.h * dpi) / 72;
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

interface Choice { pages: number[]; dpi: number; jpeg: boolean; quality: number }

async function picture(host: ExportHost, page: number, c: Choice): Promise<Blob> {
  const { w, h } = pixels(host.sizes()[page], c.dpi);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(await host.render(page, w, h)), w, h), 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, c.jpeg ? 'image/jpeg' : 'image/png', c.quality));
  canvas.width = canvas.height = 0; // память большой картинки освобождаем сразу
  if (!blob) throw new Error('не удалось собрать картинку: уменьшите разрешение');
  return blob;
}

const dataUrl = (blob: Blob) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(blob); });

async function run(host: ExportHost, c: Choice, stopped: () => boolean): Promise<number> {
  if (isMobile) { host.toast('Выгрузка в картинки на телефоне пока недоступна.'); return 0; }
  const base = host.name().replace(/\.pdf$/i, '');
  const ext = c.jpeg ? 'jpg' : 'png';
  const digits = String(host.sizes().length).length;
  const nameOf = (page: number) => `${base} - лист ${String(page + 1).padStart(digits, '0')}.${ext}`;
  if (c.pages.length === 1) {
    if (platform.isDesktop) platform.setDialogProfile({ app: 'ENS-PDF', open: 'Открыть PDF', filters: [{ name: 'Картинки', extensions: [ext] }] });
    try {
      return await saveImageAs(await dataUrl(await picture(host, c.pages[0], c)), { name: nameOf(c.pages[0]) }) === 'saved' ? 1 : 0;
    } finally {
      if (platform.isDesktop) platform.setDialogProfile({ app: 'ENS-PDF', open: 'Открыть PDF', filters: [{ name: 'Документы PDF', extensions: ['pdf'] }, { name: 'Все файлы', extensions: ['*'] }] });
    }
  }
  let folder = '';
  const taken = new Set<string>();
  if (platform.isDesktop) {
    const picked = await platform.pickFolder('Папка для картинок');
    if (!picked) return 0;
    folder = picked;
    for (const e of await platform.listDir(folder)) taken.add(e.name.toLowerCase());
  }
  const slash = folder.includes('\\') ? '\\' : '/';
  let done = 0;
  for (const page of c.pages) {
    if (stopped()) break;
    host.toast(`Картинки: ${done + 1} из ${c.pages.length}…`);
    const blob = await picture(host, page, c);
    if (platform.isDesktop) {
      // Чужие файлы в папке не затираем: добавляем номер.
      let name = nameOf(page);
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = nameOf(page).replace(`.${ext}`, ` (${n}).${ext}`);
      taken.add(name.toLowerCase());
      await platform.saveFile(`${folder}${slash}${name}`, new Uint8Array(await blob.arrayBuffer()), 0, true);
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nameOf(page);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      await new Promise((r) => setTimeout(r, 150)); // подряд без паузы браузер часть скачиваний теряет
    }
    done++;
  }
  return done;
}

/** Запомненный выбор — на время работы программы. */
const last = { format: 'png', dpi: 150, quality: 92, range: 'all' };

export function exportImages(host: ExportHost): void {
  host.dialog((box, close) => {
    const count = host.sizes().length;
    box.innerHTML = `<h2>Листы в картинки</h2>
      <label class="dlg-row">Формат <select name="format"><option value="png">PNG (без потерь)</option><option value="jpeg">JPEG (меньше файл)</option></select></label>
      <label class="dlg-row quality">Качество JPEG <input name="quality" type="range" min="50" max="100" step="1"><output></output></label>
      <label class="dlg-row">Разрешение <select name="dpi"><option value="96">96 — для экрана</option><option value="150">150 — обычное</option><option value="300">300 — для печати</option><option value="600">600 — максимальное</option></select></label>
      <label class="dlg-row">Листы <select name="range"><option value="all">Все</option><option value="current">Текущий</option><option value="selected">Выделенные</option><option value="custom">Диапазон…</option></select></label>
      <label class="dlg-row custom">Номера <input name="pages" placeholder="например: 1-3, 5" autocomplete="off"></label>
      <p class="export-note bs-muted" role="status"></p>
      <div class="dlg-actions"><button name="cancel">Отмена</button><button name="ok" class="primary">Сохранить</button></div>`;
    const el = <T extends HTMLElement = HTMLInputElement>(name: string) => box.querySelector<T>(`[name="${name}"]`)!;
    const format = el<HTMLSelectElement>('format'), dpi = el<HTMLSelectElement>('dpi'), range = el<HTMLSelectElement>('range');
    const quality = el('quality'), custom = el('pages'), ok = el<HTMLButtonElement>('ok');
    format.value = last.format;
    dpi.value = String(last.dpi);
    quality.value = String(last.quality);
    range.value = last.range === 'selected' && !host.selected().length ? 'all' : last.range;
    range.querySelector<HTMLOptionElement>('[value="selected"]')!.disabled = !host.selected().length;
    const pages = (): number[] | null => range.value === 'all' ? [...Array(count).keys()]
      : range.value === 'current' ? [host.current()] : range.value === 'selected' ? host.selected() : parseRange(custom.value, count);
    const update = () => {
      box.querySelector<HTMLElement>('.quality')!.hidden = format.value !== 'jpeg';
      box.querySelector<HTMLElement>('.custom')!.hidden = range.value !== 'custom';
      box.querySelector('output')!.textContent = `${quality.value}%`;
      const list = pages();
      ok.disabled = !list;
      const p = list && pixels(host.sizes()[list[0]], Number(dpi.value));
      box.querySelector('.export-note')!.textContent = list && p
        ? `Картинок: ${list.length}. Первая — ${p.w}×${p.h} точек.${list.length > 1 && platform.isDesktop ? ' Дальше спросим папку.' : ''}`
        : `Укажите номера листов от 1 до ${count}.`;
    };
    box.addEventListener('input', update);
    box.addEventListener('change', update);
    el<HTMLButtonElement>('cancel').onclick = close;
    ok.onclick = async () => {
      const choice: Choice = { pages: pages()!, dpi: Number(dpi.value), jpeg: format.value === 'jpeg', quality: Number(quality.value) / 100 };
      Object.assign(last, { format: format.value, dpi: choice.dpi, quality: Number(quality.value), range: range.value });
      let stop = false;
      ok.disabled = true;
      el<HTMLButtonElement>('cancel').textContent = 'Остановить';
      el<HTMLButtonElement>('cancel').onclick = () => { stop = true; close(); };
      try {
        const n = await run(host, choice, () => stop || !box.isConnected);
        if (n) host.toast(n === 1 ? 'Картинка сохранена.' : `Сохранено картинок: ${n}.`);
      } catch (e) {
        host.toast(String((e as Error).message ?? e));
      }
      if (box.isConnected) close();
    };
    update();
  });
}
