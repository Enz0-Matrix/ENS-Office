// SPDX-License-Identifier: AGPL-3.0-or-later
// Встроенный просмотр вложений: PDF (pdf.js) и список файлов ZIP. Только чтение: на диск пишется
// лишь то, что пользователь сам сохранит. Содержимое вложения чужое: ничего из него не исполняется.
import { ask, askText } from './ask';
import { unzipSync } from 'fflate';
import { drawNotes, notesToPdf, type Frame, type Note, type Tool } from './pdf-notes';

export const VIEWABLE = /\.(pdf|zip)$/i;
/** Предел распакованного файла из архива: защита от «бомбы». */
const UNPACK_LIMIT = 70 * 1024 * 1024;
/** Страниц PDF за один раз. */
const PAGES = 10;

export interface ViewerHost {
  /** Сохранить байты: сам спрашивает место. Возвращает false, если отказались. */
  save: (name: string, data: Uint8Array) => Promise<boolean>;
  /** Сохранить и открыть ответ на письмо с этим файлом во вложении (если просмотр открыт из письма). */
  reply?: (name: string, data: Uint8Array) => Promise<boolean>;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};
const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.ceil(n / 1024))} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`);

/** Имена без пометки UTF-8 fflate читает как latin1; в архивах из Windows это обычно CP866. */
export function zipName(raw: string): string {
  if ([...raw].some((c) => c.charCodeAt(0) > 255)) return raw;
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  if (bytes.every((b) => b < 128)) return raw;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('ibm866').decode(bytes); }
}

interface Entry { raw: string; name: string; size: number }
function zipList(data: Uint8Array): Entry[] {
  const out: Entry[] = [];
  unzipSync(data, { filter: (f) => { if (!f.name.endsWith('/')) out.push({ raw: f.name, name: zipName(f.name), size: f.originalSize }); return false; } });
  return out;
}
function zipFile(data: Uint8Array, e: Entry): Uint8Array {
  if (e.size > UNPACK_LIMIT) throw new Error('файл в архиве больше 70 МБ');
  const got = unzipSync(data, { filter: (f) => f.name === e.raw })[e.raw];
  if (!got) throw new Error('не удалось распаковать (возможно, архив с паролем)');
  return got;
}

const TOOLS: [Tool, string][] = [['mark', 'Выделить'], ['pen', 'Карандаш'], ['text', 'Надпись']];

interface Sheet { frame: Frame; layer: HTMLCanvasElement; notes: Note[] }

/** Панель пометок: инструменты, отмена, сохранение копии с пометками. */
function noteBar(name: string, data: Uint8Array, sheets: Map<number, Sheet>, host: ViewerHost, fail: (e: unknown) => void) {
  const bar = el('div', 'dlg-notes');
  let tool: Tool | null = null;
  const history: number[] = [];
  const buttons = TOOLS.map(([id, label]) => {
    const b = el('button', 'dlg-btn dlg-tool', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', 'false');
    b.onclick = () => {
      tool = tool === id ? null : id;
      buttons.forEach((x, i) => x.setAttribute('aria-pressed', String(TOOLS[i][0] === tool)));
      bar.parentElement?.classList.toggle('dlg-drawing', !!tool);
    };
    return b;
  });
  const undo = el('button', 'dlg-btn', 'Отменить пометку');
  const keep = el('button', 'dlg-btn', 'Сохранить с пометками…');
  const send = el('button', 'dlg-btn', 'Ответить с этим файлом');
  send.hidden = !host.reply;
  const enable = (): void => { undo.disabled = keep.disabled = send.disabled = history.length === 0; };
  undo.onclick = () => {
    const sheet = sheets.get(history.pop() ?? 0);
    if (sheet) { sheet.notes.pop(); drawNotes(sheet.layer, sheet.notes); }
    enable();
  };
  const out = async (btn: HTMLButtonElement, give: (file: string, bytes: Uint8Array) => Promise<boolean>): Promise<void> => {
    btn.disabled = true;
    try {
      const layers = [...sheets].filter(([, s]) => s.notes.length).map(([page, s]) => ({ page, frame: s.frame, canvas: s.layer }));
      await give(name.replace(/\.pdf$/i, '') + ' (с пометками).pdf', await notesToPdf(data, layers));
    } catch (e) { fail(`Пометки не сохранены: ${String((e as Error).message ?? e)}`); }
    enable();
  };
  keep.onclick = () => void out(keep, host.save);
  send.onclick = () => void out(send, host.reply!);
  bar.append(...buttons, undo, keep, send);
  enable();

  /** Рисование на слое страницы выбранным инструментом. */
  const attach = (page: number, sheet: Sheet): void => {
    const layer = sheet.layer;
    let live: Extract<Note, { points: unknown }> | null = null;
    const at = (e: PointerEvent): [number, number] => { const r = layer.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    const add = (n: Note): void => { sheet.notes.push(n); history.push(page); drawNotes(layer, sheet.notes); enable(); };
    layer.onpointerdown = (e) => {
      if (!tool || e.button !== 0) return;
      e.preventDefault();
      if (tool === 'text') {
        const point = at(e);
        void askText('Текст пометки').then((text) => { if (text?.trim()) add({ tool: 'text', at: point, text: text.trim() }); });
        return;
      }
      layer.setPointerCapture(e.pointerId);
      live = { tool, points: [at(e)] };
      add(live);
    };
    layer.onpointermove = (e) => { if (live) { live.points.push(at(e)); drawNotes(layer, sheet.notes); } };
    layer.onpointerup = layer.onpointercancel = () => { live = null; };
  };
  return { bar, attach, changed: () => history.length > 0 };
}

async function showPdf(body: HTMLElement, data: Uint8Array, name: string, host: ViewerHost, fail: (e: unknown) => void, setDirty: (f: () => boolean) => void): Promise<void> {
  // Сборка legacy: обычная требует браузер новее, чем на РЕД ОС 7. Грузится только при первом PDF.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  // pdf.js забирает буфер себе, поэтому даём копию: исходные байты нужны для «Сохранить».
  const doc = await pdfjs.getDocument({ data: data.slice() }).promise;
  const sheets = new Map<number, Sheet>();
  const notes = noteBar(name, data, sheets, host, fail);
  setDirty(notes.changed);
  const more = el('button', 'dlg-btn');
  more.type = 'button';
  let shown = 0;
  const next = async (): Promise<void> => {
    more.disabled = true;
    for (const end = Math.min(doc.numPages, shown + PAGES); shown < end;) {
      const page = await doc.getPage(++shown);
      const viewport = page.getViewport({ scale: 1.3 * (window.devicePixelRatio || 1) });
      const canvas = el('canvas', 'dlg-page');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.setAttribute('aria-label', `Страница ${shown} из ${doc.numPages}`);
      const wrap = el('div', 'dlg-sheet');
      const layer = el('canvas', 'dlg-layer');
      layer.width = canvas.width;
      layer.height = canvas.height;
      wrap.append(canvas, layer);
      body.insertBefore(wrap, more);
      await page.render({ canvas, viewport }).promise;
      // Видимый левый нижний угол страницы в координатах PDF: учитывает поворот и обрезку.
      const [x, y] = viewport.convertToPdfPoint(0, viewport.height);
      const sheet: Sheet = { layer, notes: [], frame: { x, y, width: viewport.width / viewport.scale, height: viewport.height / viewport.scale, rotate: viewport.rotation } };
      sheets.set(shown, sheet);
      notes.attach(shown, sheet);
    }
    more.disabled = false;
    more.hidden = shown >= doc.numPages;
    more.textContent = `Показать ещё (${shown} из ${doc.numPages})`;
  };
  more.onclick = () => void next();
  body.replaceChildren(more);
  body.before(notes.bar);
  await next();
}

export function openViewer(name: string, data: Uint8Array, host: ViewerHost): void {
  const back = el('div', 'dlg-modal dlg-viewer-back');
  const box = el('section', 'dlg-form dlg-viewer');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', name);
  const head = el('header');
  const save = el('button', 'dlg-btn', 'Сохранить…');
  const close = el('button', 'dlg-btn', 'Закрыть');
  const err = el('p', 'dlg-err');
  const body = el('div', 'dlg-viewer-body', 'Открываю…');
  err.hidden = true;
  const fail = (e: unknown): void => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  const keep = async (btn: HTMLButtonElement, file: string, get: () => Uint8Array): Promise<void> => {
    err.hidden = true;
    try { if (await host.save(file, get())) btn.textContent = 'Сохранено'; } catch (e) { fail(e); }
  };
  save.onclick = () => void keep(save, name, () => data);
  let dirty = (): boolean => false;
  let saved = false;
  const leave = async (): Promise<void> => { if (!dirty() || saved || await ask('Пометки не сохранены. Закрыть без сохранения?', 'Закрыть')) back.remove(); };
  close.onclick = () => void leave();
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); void leave(); } });
  head.append(el('h2', '', name), save, close);
  box.append(head, err, body);
  back.append(box);
  document.body.append(back);
  close.focus();

  if (/\.pdf$/i.test(name)) {
    const track: ViewerHost = {
      save: async (f, b) => { const ok = await host.save(f, b); saved ||= ok; return ok; },
      reply: host.reply && (async (f, b) => { const ok = await host.reply!(f, b); if (ok) { saved = true; back.remove(); } return ok; }),
    };
    showPdf(body, data, name, track, fail, (f) => { dirty = f; }).catch((e) => { body.textContent = ''; fail(`PDF не открылся: ${String((e as Error).message ?? e)}`); });
    return;
  }
  try {
    const list = zipList(data);
    body.replaceChildren(...list.map((e) => {
      const row = el('div', 'dlg-zip-row');
      // Из пути внутри архива для сохранения берётся только имя файла.
      const file = e.name.split(/[\\/]/).pop() || 'файл';
      row.append(el('span', 'dlg-att-name', e.name), el('span', 'dlg-att-size', size(e.size)));
      if (VIEWABLE.test(file)) {
        const view = el('button', 'dlg-btn dlg-zip-open', 'Открыть');
        view.onclick = () => { try { openViewer(file, zipFile(data, e), host); } catch (x) { fail(x); } };
        row.append(view);
      }
      const b = el('button', 'dlg-btn dlg-zip-save', 'Сохранить…');
      b.onclick = () => void keep(b, file, () => zipFile(data, e));
      row.append(b);
      return row;
    }));
    if (!list.length) body.textContent = 'Архив пуст';
  } catch (e) { body.textContent = ''; fail(`Архив не открылся: ${String((e as Error).message ?? e)}`); }
}
