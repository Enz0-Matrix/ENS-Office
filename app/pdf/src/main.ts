// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-PDF 0.0.1: открыть, листать, поиск, листы, объекты на странице, правка текста, перо, маркер и ластик, сохранение
// (docs/10-ens-pdf-plan.md). На диске (Tauri, РЕД ОС 7) — desktop.ts, в браузере — скачивание копии. Лента, темы,
// помощник и «Что-то не так» — общий код (app/shared).

import { initAppWindow } from '../../shared/src/appwindow';
import '../../shared/src/styles.css';
import './pdf.css';
import './icons';
import { allCommands, handleKey, matchScore, register, run } from '../../shared/src/commands';
import { boltApply, configureBolt } from '../../shared/src/bolt';
import { fileMenuOpen, initFileMenu, rememberFile, showFileMenu } from './backstage';
import { configureEggs, showCredits } from '../../shared/src/eggs';
import { loadFonts } from '../../shared/src/fonts';
import * as platform from '../../shared/src/platform';
import { installInputMenu } from '../../shared/src/input-menu';
import { installZoom } from '../../shared/src/zoom';
import { installProblemReport } from '../../shared/src/problem-report';
import { icon, onRibbonDrawn, renderRibbon, type RibbonTab } from '../../shared/src/ribbon';
import { showStartupSplash } from '../../shared/src/splash';
import { Area } from './area-ui';
import { initContextMenu } from './context-menu';
import { Forms } from './forms-ui';
import * as desktop from './desktop';
import { isMobile } from '../../shared/src/mobile';
import { call } from './engine';
import type { DocInfo, ObjectOp, Op, PageObject, Rect, ShapeKind } from './engine-types';
import { pdfLogo } from './logo';
import { exportImages } from './export-images';
import { NAMES } from './shape-geom';
import { Objects } from './objects-ui';
import { recognizeDialog } from './ocr/ocr-ui';
import { Pen, type Tool } from './pen-ui';
import { printDocument } from './print';
import { Shapes } from './shapes-ui';
import { initWhatsNew, showWhatsNew, type WhatsNewConfig } from '../../shared/src/whats-new';
import { bindThemeUi, initThemes, themeDialog } from './themes-ui';
import { APP_VERSION } from './version';
import { cssWidth, mark, Pages } from './viewer';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

configureEggs({ name: 'ENS-PDF', version: APP_VERSION });
configureBolt({ idle: ['PDF придумали, чтобы его не правили. А ты правишь.', 'Подпись пером? Расписывайся разборчиво. Хотя кого я учу.'] });

// ---------- состояние ----------

interface Open { name: string; bytes: Uint8Array; info: DocInfo }
let doc: Open | null = null;
/** Номер открытого документа: долгая работа (распознавание) не должна попасть в другой файл. */
let docId = 0;
let zoom: number | 'width' = 'width';
let current = 0;
/** Журнал действий с листами и отменённое (для повтора). Исходные байты не меняются. */
let done: Op[] = [];
let undone: Op[] = [];
/** Последнее действие в момент сохранения: по нему видно, есть ли несохранённое. */
let saved: Op | null = null;
/** Выделенные миниатюры (номера листов) и начало выделения для Shift. */
const selected = new Set<number>();
let anchor = 0;
/** Восстановленный после сбоя документ не сохранён, даже если действий над ним ещё не было. */
let restored = false;
const dirty = (): boolean => restored || (done.at(-1) ?? null) !== saved;

const pagesEl = $('pages');
const thumbsEl = $('thumbs');

/** Масштаб «по ширине»: по самой широкой странице. */
function scale(): number {
  if (zoom !== 'width') return zoom;
  const widest = Math.max(...(doc?.info.sizes.map((s) => s.w) ?? [595]));
  return Math.max(0.1, (pagesEl.clientWidth - 32) / cssWidth(widest, 1));
}

function sheet(i: number, cls: string): HTMLElement {
  const frame = document.createElement('div');
  frame.className = cls;
  frame.setAttribute('role', 'img');
  frame.setAttribute('aria-label', `Страница ${i + 1}`);
  return frame;
}

const view = new Pages(pagesEl, () => { const k = scale(); return (w) => cssWidth(w, k); }, (i) => { const f = sheet(i, 'sheet'); return { el: f, frame: f }; }, (i, frame) => void forms.decorate(i, frame).catch(() => { /* документ уже сменили */ }));
const thumbs = new Pages(thumbsEl, () => () => 120, (i) => {
  const el = document.createElement('button');
  el.className = 'thumb';
  const frame = sheet(i, 'sheet');
  el.append(frame, String(i + 1));
  el.addEventListener('click', (e) => { pick(i, e); goPage(i); });
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    if (!selected.has(i)) pick(i);
    e.dataTransfer!.setData('text/x-ens-pages', '1');
  });
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('text/x-ens-pages')) return;
    e.preventDefault();
    markDrop(el, e);
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
  el.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types.includes('text/x-ens-pages')) return;
    e.preventDefault();
    e.stopPropagation();
    moveSelected(i + (markDrop(el, e) ? 1 : 0));
    el.classList.remove('drop-before', 'drop-after');
  });
  return { el, frame };
});

const forms = new Forms({ act: (op) => void act(op, []) });

// ---------- выделение и действия с листами ----------

function pick(i: number, e?: MouseEvent): void {
  if (e?.shiftKey) {
    selected.clear();
    for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) selected.add(k);
  } else if (e && (e.ctrlKey || e.metaKey)) {
    if (!selected.delete(i)) selected.add(i);
    anchor = i;
  } else {
    selected.clear();
    selected.add(i);
    anchor = i;
  }
  showSelection();
}

function showSelection(): void {
  thumbsEl.querySelectorAll('.thumb').forEach((t, i) => {
    t.classList.toggle('selected', selected.has(i));
    t.setAttribute('aria-pressed', String(selected.has(i)));
  });
}

/** Листы, над которыми работает команда: выделенные, а без выделения — текущий. */
const targets = (): number[] => (selected.size ? [...selected].sort((a, b) => a - b) : [current]);

function markDrop(el: HTMLElement, e: DragEvent): boolean {
  const after = e.clientY > el.getBoundingClientRect().top + el.offsetHeight / 2;
  el.classList.toggle('drop-after', after);
  el.classList.toggle('drop-before', !after);
  return after;
}

/** Переставить выделенные листы так, чтобы они встали перед листом `before` (номер в нынешнем порядке). */
function moveSelected(before: number): void {
  const pages = targets();
  const to = before - pages.filter((p) => p < before).length;
  if (pages.every((p, k) => p === to + k)) return;
  void act({ t: 'move', pages, to }, pages.map((_, k) => to + k));
}

/** Действия идут строго по одному: пока движок занят, следующее ждёт. */
let busy: Promise<void> = Promise.resolve();
const serial = (f: () => Promise<void>): Promise<void> => (busy = busy.then(f).catch((e) => toast(String((e as Error).message ?? e))));

/** Показать новое состояние документа после действия. */
function refresh(info: DocInfo, select: number[]): void {
  doc!.info = info;
  closeFind();
  objects.reset();
  shapes.reset();
  current = Math.max(0, Math.min(select[0] ?? current, info.sizes.length - 1));
  selected.clear();
  for (const i of select) if (i < info.sizes.length) selected.add(i);
  anchor = current;
  view.load(info.sizes, true);
  thumbs.load(info.sizes, true);
  showSelection();
  goPage(current);
  showPosition();
  showName();
}

function act(op: Op, select: number[]): Promise<void> {
  return serial(async () => {
    if (!doc) return;
    let info: DocInfo;
    try {
      info = await call('edit', [op]);
    } catch (e) {
      // Действие могло выполниться наполовину: возвращаемся к состоянию до него.
      const back = await call('replay', done);
      if (isObjectOp(op)) applied(op, back, []); else refresh(back, []);
      pagesEl.querySelectorAll('.ink-layer.sent').forEach((l) => l.remove());
      if (isObjectOp(op) && (e as Error).message === 'DISTORT') { askDistort(op); return; }
      throw e;
    }
    if (!done.length && doc.info.signatures) notice('В файле есть электронная подпись: после изменений она станет недействительной. Исходный файл не тронут.');
    // Страницу уже сверили: при повторе журнала (отмена) проверять заново незачем.
    done.push(isObjectOp(op) ? { ...op, force: true } : op);
    undone = [];
    applied(op, info, select);
  });
}

function undo(): void {
  void serial(async () => {
    const op = done.at(-1);
    if (!op) return;
    const info = await call('replay', done.slice(0, -1));
    done.pop();
    undone.push(op);
    applied(op, info, []);
    objects.clear();
  });
}

function redo(): void {
  void serial(async () => {
    const op = undone.at(-1);
    if (!op) return;
    const info = await call('edit', [op]);
    undone.pop();
    done.push(op);
    applied(op, info, []);
    objects.clear();
  });
}

function deletePages(): void {
  if (!doc) return;
  const pages = targets();
  if (pages.length >= doc.info.sizes.length) { toast('Нельзя удалить все листы: в документе должен остаться хотя бы один.'); return; }
  void act({ t: 'delete', pages }, [pages[0]]);
  toast(pages.length === 1 ? `Лист ${pages[0] + 1} удалён. Вернуть: Ctrl+Z.` : `Удалено листов: ${pages.length}. Вернуть: Ctrl+Z.`);
}

function rotatePages(by: 1 | 3): void {
  if (!doc) return;
  const pages = targets();
  void act({ t: 'rotate', pages, by }, pages);
}

function nudge(dir: 1 | -1): void {
  if (!doc) return;
  const pages = targets();
  if (dir < 0 ? pages[0] === 0 : pages.at(-1) === doc.info.sizes.length - 1) return;
  moveSelected(dir < 0 ? pages[0] - 1 : pages.at(-1)! + 2);
}

function blankPage(): void {
  if (!doc) return;
  const after = targets().at(-1)!;
  const { w, h } = doc.info.sizes[after];
  void act({ t: 'blank', at: after + 1, w, h }, [after + 1]);
}

let fileId = 0;
async function insertFile(f: File): Promise<void> {
  if (!doc) return;
  const at = targets().at(-1)! + 1;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const id = ++fileId;
  try {
    let password = '';
    let got = await call('attach', id, bytes, password);
    for (let tries = 0; 'needPassword' in got; tries++) {
      const p = await askPassword(f.name, tries > 0);
      if (p === null) return;
      password = p;
      got = await call('attach', id, bytes, password);
    }
    const { pages, forms } = got;
    await act({ t: 'insert', at, file: id }, Array.from({ length: pages }, (_, k) => at + k));
    if (forms) notice('Во вставленном файле есть поля форм: на вставленных листах они стали обычным изображением, заполнить их уже нельзя.');
  } catch (e) {
    toast(`«${f.name}»: ${(e as Error).message}`);
  }
}

// ---------- объекты на странице ----------

/** Списки «Шрифт», «Кегль», «Цвет» показывают выделенное; чего нет в списке — заголовок списка. */
let textSel: PageObject | undefined;
function showTextStyle(): void {
  const set = (command: string, v: string) => {
    const s = document.querySelector<HTMLSelectElement>(`select[data-command="${command}"]`);
    if (s) s.value = [...s.options].some((o) => o.value === v) ? v : '';
  };
  const font = (textSel?.font ?? '').replace(/^[A-Z]{6}\+/, '').replace(/[- ,].*$/, '');
  set('text.font', textSel?.font ? font : '');
  set('text.size', textSel?.size ? String(Math.round(textSel.size)) : '');
  set('text.color', textSel?.color ?? '');
}

const objects = new Objects({
  root: pagesEl,
  frame: (i) => view.frame(i),
  size: (i) => doc!.info.sizes[i],
  act: (op) => void act(op, []),
  status: (text) => { $('status-sel').textContent = text; },
  toast: (text) => toast(text),
  selected: (list) => { textSel = list.find((o) => o.kind === 'text'); showTextStyle(); },
});

const isObjectOp = (op: Op): op is ObjectOp => ['erase', 'shift', 'text', 'reflow', 'restyle', 'addtext', 'ink', 'unink', 'wipe', 'redact', 'areamove', 'image', 'shape', 'field'].includes(op.t);

const area = new Area({
  root: pagesEl,
  frame: (i) => view.frame(i),
  size: (i) => doc!.info.sizes[i],
  current: () => current,
  act: (op) => void act(op, []),
  status: (text) => { $('status-sel').textContent = text; },
  toast: (text) => toast(text),
});

const shapes = new Shapes({
  root: pagesEl,
  frame: (i) => view.frame(i),
  size: (i) => doc!.info.sizes[i],
  free: () => !!doc && !pen.tool && !area.on && !objects.on,
  act: (op) => void act(op, []),
  status: (text) => { $('status-sel').textContent = text; },
  changed: () => shapeLamps(),
  ask: askText,
});

function shapeLamps(): void {
  for (const k of ['line', 'arrow', 'rect', 'ellipse', 'callout', 'comment'] as const) lamp(`shape.${k}`, shapes.tool === k);
  const value = (command: string, v: string) => { const s = document.querySelector<HTMLSelectElement>(`select[data-command="${command}"]`); if (s) s.value = v; };
  value('shape.color', shapes.style.color);
  value('shape.fill', shapes.style.fill);
  value('shape.width', String(shapes.style.width));
}

/** Вымарать выделенную область. Без выделения — включить «Область» и подсказать. */
function redactArea(): void {
  if (!doc) return;
  const s = area.selection;
  if (!s) {
    if (!area.on) toggleArea(true);
    toast('Обведите то, что нужно вымарать, и нажмите «Вымарать» ещё раз.');
    return;
  }
  dialog((box, close) => {
    const h = document.createElement('h2');
    h.textContent = 'Вымарать выделенное?';
    const p = document.createElement('p');
    p.textContent = 'Всё под рамкой будет удалено из документа, а не просто закрашено. Исходный файл не меняется; до закрытия программы можно отменить (Ctrl+Z).';
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const no = document.createElement('button');
    no.textContent = 'Отмена';
    no.onclick = close;
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = 'Вымарать';
    ok.onclick = () => {
      close();
      area.clear();
      void act({ t: 'redact', page: s.page, rects: [s.rect] }, []).then(() => {
        if (done.at(-1)?.t === 'redact') notice(`${$('notice').hidden ? '' : `${$('notice').querySelector('span')!.textContent} `}Сохраните под новым именем. Сведения о файле, закладки, вложения и то же самое на других листах проверьте отдельно.`);
      });
    };
    actions.append(no, ok);
    box.append(h, p, actions);
  });
}

/** Выбрать инструмент вставки: остальные режимы выключаются. */
function useShape(kind: ShapeKind): void {
  if (!doc) return;
  const next = shapes.tool === kind ? null : kind;
  setTool(null);
  if (objects.on) toggleSelectMode(false);
  if (area.on) toggleArea(false);
  shapes.setTool(next);
  shapeLamps();
  if (next) toast(next === 'comment' ? 'Щёлкните место для комментария.' : next === 'callout' ? 'Протяните от того, на что указываете, к месту для подписи.' : 'Протяните по листу. С Shift — ровные фигуры.');
}

/** Текст комментария или выноски. */
function askText(title: string, value: string, done: (text: string) => void): void {
  dialog((box, close) => {
    const h = document.createElement('h2');
    h.textContent = title;
    const input = document.createElement('textarea');
    input.className = 'dlg-field';
    input.rows = 4;
    input.value = value;
    input.setAttribute('aria-label', title);
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const no = document.createElement('button');
    no.textContent = 'Отмена';
    no.onclick = close;
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = 'Готово';
    ok.onclick = () => { close(); done(input.value); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ok.click(); });
    actions.append(no, ok);
    box.append(h, input, actions);
    queueMicrotask(() => input.focus());
  });
}

function toggleArea(on = !area.on): void {
  if (on && !doc) return;
  if (on) { if (objects.on) toggleSelectMode(false); if (pen.tool) setTool(null); shapes.setTool(null); shapes.clear(); shapeLamps(); }
  area.setMode(on);
  lamp('area.mode', on);
  if (on) toast('Обведите область рамкой. Тащите её, чтобы перенести; Ctrl+C, Ctrl+X, Ctrl+V; Delete — стереть.');
}
/** Действия с областью включают режим сами. */
function areaDo(f: () => unknown): void {
  if (!doc) return;
  if (!area.on) toggleArea(true);
  void Promise.resolve(f()).catch((e) => toast(String((e as Error).message ?? e)));
}

const pen = new Pen({ root: pagesEl, size: (i) => doc!.info.sizes[i], act: (op) => void act(op, []) });

/** Включённым показываем кнопку выбранного инструмента. */
function lamp(command: string, on: boolean): void {
  document.querySelectorAll(`[data-command="${command}"]`).forEach((b) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
}

function setTool(tool: Tool | null): void {
  if (tool && !doc) return;
  if (tool && objects.on) toggleSelectMode(false);
  if (tool && area.on) toggleArea(false);
  if (tool) { shapes.setTool(null); shapes.clear(); shapeLamps(); }
  pen.setTool(tool);
  for (const t of ['pen', 'marker', 'eraser', 'wipe'] as const) lamp(`ink.${t}`, tool === t);
}
/** Повторное нажатие на инструмент выключает его. */
const useTool = (tool: Tool): void => setTool(pen.tool === tool ? null : tool);

/** После действия: объекты меняют только свою страницу, действия с листами — всю ленту. */
function applied(op: Op, info: DocInfo, select: number[]): void {
  if (!isObjectOp(op)) { refresh(info, select); return; }
  doc!.info = info;
  closeFind();
  view.redraw(op.page);
  thumbs.redraw(op.page);
  objects.reset(op.t === 'shift' || op.t === 'restyle');
  area.redraw();
  shapes.reset();
  // Временный штрих или подсветка ластика уходят, когда готова новая картинка страницы.
  view.frame(op.page)?.querySelectorAll('.ink-layer.sent').forEach((l) => l.classList.add('stale'));
  showName();
  if (info.note) notice(info.note);
}

function toggleSelectMode(on = !objects.on): void {
  if (on && !doc) return;
  if (on && pen.tool) setTool(null);
  if (on && area.on) toggleArea(false);
  if (on) { shapes.setTool(null); shapes.clear(); shapeLamps(); }
  objects.setMode(on);
  lamp('obj.mode', on);
  if (on) toast('Щёлкните строку, картинку или фигуру. Двойной щелчок — изменить текст. Двигать: мышью или стрелками, удалить: Delete.');
}

/** Спросить, менять ли страницу, если при перезаписи изменится и другое. */
function askDistort(op: ObjectOp): void {
  dialog((box, close) => {
    const h = document.createElement('h2');
    h.textContent = 'Страница может исказиться';
    const p = document.createElement('p');
    p.textContent = 'Эта страница устроена сложно: после правки изменится вид и других её частей. Исходный файл не тронут, правку можно отменить (Ctrl+Z).';
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const no = document.createElement('button');
    no.className = 'primary';
    no.textContent = 'Не менять';
    no.onclick = close;
    const ok = document.createElement('button');
    ok.textContent = 'Всё равно изменить';
    ok.onclick = () => { close(); void act({ ...op, force: true }, []); };
    actions.append(ok, no);
    box.append(h, p, actions);
  });
}

// ---------- окна и сообщения ----------

let toastTimer = 0;
function toast(text: string, ms = 6000): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function notice(text: string): void {
  const n = $('notice');
  const span = document.createElement('span');
  span.textContent = text;
  const ok = document.createElement('button');
  ok.textContent = 'Понятно';
  ok.onclick = () => { n.hidden = true; };
  n.replaceChildren(span, ok);
  n.hidden = !text;
}

function dialog(build: (box: HTMLElement, close: () => void) => void, onClose?: () => void): void {
  const ov = $('dialog');
  const box = document.createElement('div');
  box.className = 'modal small';
  box.setAttribute('role', 'dialog');
  const close = () => { ov.hidden = true; ov.replaceChildren(); document.removeEventListener('keydown', onKey, true); onClose?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  build(box, close);
  ov.replaceChildren(box);
  ov.hidden = false;
  box.querySelector<HTMLElement>('input, button.primary')?.focus();
}

/** Пароль к файлу; null — отказались. Пароль нигде не сохраняется. */
function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((done) => {
    let value: string | null = null;
    dialog((box, close) => {
      const h = document.createElement('h2');
      h.textContent = 'Файл защищён паролем';
      const p = document.createElement('p');
      p.textContent = wrong ? 'Пароль не подошёл, попробуйте ещё раз.' : name;
      const input = document.createElement('input');
      input.type = 'password';
      input.className = 'dlg-field';
      input.setAttribute('aria-label', 'Пароль');
      const actions = document.createElement('div');
      actions.className = 'dlg-actions';
      const cancel = document.createElement('button');
      cancel.textContent = 'Отмена';
      cancel.onclick = close;
      const ok = document.createElement('button');
      ok.className = 'primary';
      ok.textContent = 'Открыть';
      ok.onclick = () => { value = input.value; close(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
      actions.append(cancel, ok);
      box.append(h, p, input, actions);
    }, () => done(value));
  });
}

// ---------- открыть и сохранить ----------

function showName(): void {
  const mark = dirty() ? ' *' : '';
  $('doc-name').textContent = `${doc!.name}${mark}`;
  document.title = `${doc!.name}${mark} — ENS-PDF`;
  desktop.touch();
}

/** Есть несохранённые изменения — спросить, прежде чем их бросить. */
function confirmDiscard(): Promise<boolean> {
  if (!dirty()) return Promise.resolve(true);
  return new Promise((answer) => {
    let yes = false;
    dialog((box, close) => {
      const h = document.createElement('h2');
      h.textContent = 'Изменения не сохранены';
      const p = document.createElement('p');
      p.textContent = `Открыть другой файл, не сохранив изменения в «${doc!.name}»?`;
      const actions = document.createElement('div');
      actions.className = 'dlg-actions';
      const no = document.createElement('button');
      no.className = 'primary';
      no.textContent = 'Отмена';
      no.onclick = close;
      const ok = document.createElement('button');
      ok.textContent = 'Открыть без сохранения';
      ok.onclick = () => { yes = true; close(); };
      actions.append(ok, no);
      box.append(h, p, actions);
    }, () => answer(yes));
  });
}

/** true — документ открыт. */
async function openBytes(bytes: Uint8Array, name: string): Promise<boolean> {
  if (!await confirmDiscard()) return false;
  await busy;
  try {
    let password = '';
    let info = await call('open', bytes, password);
    for (let tries = 0; 'needPassword' in info; tries++) {
      const p = await askPassword(name, tries > 0);
      if (p === null) return false;
      password = p;
      info = await call('open', bytes, password);
    }
    doc = { name, bytes, info };
    docId++;
  } catch (e) {
    toast(`«${name}»: ${(e as Error).message}`);
    return false;
  }
  const { info } = doc;
  current = 0;
  done = [];
  undone = [];
  saved = null;
  restored = false;
  selected.clear();
  anchor = 0;
  closeFind();
  forms.reset();
  objects.reset();
  setTool(null);
  area.clear();
  shapes.setTool(null);
  shapes.reset();
  showName();
  const warn: string[] = [];
  if (info.signatures) warn.push('В файле есть электронная подпись. Эта версия не проверяет её; копия, сохранённая программой, совпадает с исходным файлом.');
  if (info.xfa) warn.push('Это форма XFA: такие поля программа не показывает и не заполняет.');
  notice(warn.join(' '));
  view.load(info.sizes);
  thumbs.load(info.sizes);
  showPosition();
  return true;
}

/** Текущее состояние документа: без изменений это исходные байты (подпись и всё содержимое сохраняются). */
async function currentBytes(): Promise<Uint8Array> {
  await busy;
  return done.length ? call('save') : doc!.bytes;
}

function markSaved(name?: string): void {
  if (name) doc!.name = name;
  saved = done.at(-1) ?? null;
  restored = false;
  showName();
}

/** Браузер писать в файл не умеет: скачивается копия. */
async function download(): Promise<void> {
  await busy; // только что принятое поле формы уже должно быть в журнале
  const changed = done.length > 0;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([await currentBytes() as BlobPart], { type: 'application/pdf' }));
  a.download = doc!.name.replace(/\.pdf$/i, '') + (changed ? ' (изменён).pdf' : ' (копия).pdf');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  markSaved();
}

function save(as = false): void {
  if (!doc) return;
  // Незаконченная правка строки должна попасть в файл.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  void (desktop.isDesktop ? (as ? desktop.saveAs() : desktop.save()) : download()).catch((e) => toast(String((e as Error).message ?? e)));
}

/** Перетащенный в окно файл: пути на диске у него нет. */
async function openFile(f: File): Promise<void> {
  if (await openBytes(new Uint8Array(await f.arrayBuffer()), f.name)) desktop.forgetPath();
}

function openCommand(): void {
  if (desktop.isDesktop) void desktop.open(); else $<HTMLInputElement>('file-input').click();
}

/** «Создать»: пустой лист A4. Он нигде не сохранён, пока пользователь этого не сделал. */
async function newDocument(landscape: boolean): Promise<void> {
  const bytes = await call('create', landscape ? 842 : 595, landscape ? 595 : 842);
  if (!await openBytes(bytes, 'Документ1.pdf')) return;
  desktop.forgetPath();
  restored = true;
  showName();
}

const WHATS_NEW: WhatsNewConfig = { app: 'pdf', title: 'ENS-PDF', version: APP_VERSION, notes: import.meta.glob('../../../docs/releases/pdf-v[0-9]*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string> };

// ---------- листание и масштаб ----------

function goPage(i: number): void {
  if (!doc) return;
  const frame = view.frame(Math.max(0, Math.min(i, doc.info.sizes.length - 1)));
  if (frame) pagesEl.scrollTop += frame.getBoundingClientRect().top - pagesEl.getBoundingClientRect().top - 8;
}

function showPosition(): void {
  $('status-page').textContent = doc ? `Страница ${current + 1} из ${doc.info.sizes.length}` : '';
  $('zoom-val').textContent = `${Math.round(scale() * 100)}%`;
  thumbsEl.querySelectorAll('.thumb').forEach((t, i) => t.classList.toggle('active', i === current));
}

pagesEl.addEventListener('scroll', () => {
  if (!doc) return;
  const middle = pagesEl.getBoundingClientRect().top + pagesEl.clientHeight / 2;
  // Двоичный поиск: листы идут по порядку, а их могут быть тысячи.
  let lo = 0, hi = doc.info.sizes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (view.frame(mid)!.getBoundingClientRect().bottom < middle) lo = mid + 1; else hi = mid;
  }
  if (lo === current) return;
  current = lo;
  showPosition();
  thumbsEl.querySelector('.thumb.active')?.scrollIntoView({ block: 'nearest' });
});

function setZoom(z: number | 'width'): void {
  if (!doc) return;
  const at = current;
  zoom = z === 'width' ? z : Math.max(0.1, Math.min(5, z));
  view.layout();
  goPage(at);
  showPosition();
}
pagesEl.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(scale() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
}, { passive: false });

// ---------- поиск по документу ----------

const findInput = $<HTMLInputElement>('find-input');
let found: { query: string; page: number; hits: Rect[][]; k: number } | null = null;
let finding = 0;

function clearMarks(): void {
  pagesEl.querySelectorAll('.hit').forEach((e) => e.remove());
}

function closeFind(): void {
  $('find').hidden = true;
  $('find-count').textContent = '';
  finding++;
  found = null;
  clearMarks();
}

/** Следующее (dir = 1) или предыдущее вхождение, с переходом по страницам по кругу. */
async function find(dir: 1 | -1): Promise<void> {
  const query = findInput.value;
  if (!doc || !query) return;
  const ticket = ++finding;
  const n = doc.info.sizes.length;
  const same = found?.query === query;
  if (same && found!.hits[found!.k + dir]) found!.k += dir;
  else {
    const from = same ? found!.page : current;
    let next: typeof found = null;
    // Листы без совпадения движок пропускает сам, пачками: так не гоняется сообщение на каждый лист.
    for (let step = same ? 1 : 0; step <= n && !next; step += 100) {
      const start = (((from + dir * step) % n) + n) % n;
      $('find-count').textContent = `Ищу… стр. ${start + 1}`;
      const got = await call('findFrom', start, dir, Math.min(100, n - step + 1), query);
      if (ticket !== finding) return;
      if (got) next = { query, page: got.page, hits: got.hits, k: dir > 0 ? 0 : got.hits.length - 1 };
    }
    found = next;
  }
  clearMarks();
  if (!found) { $('find-count').textContent = 'Не найдено'; return; }
  $('find-count').textContent = `Стр. ${found.page + 1}: ${found.k + 1} из ${found.hits.length}`;
  const frame = view.frame(found.page)!;
  mark(frame, found.hits, found.k);
  frame.querySelector('.hit.current')?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); void find(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') closeFind();
});
$('find-next').onclick = () => void find(1);
$('find-prev').onclick = () => void find(-1);
$('find-close').onclick = closeFind;

// ---------- команды и лента ----------

register(
  { id: 'file.open', label: 'Открыть', keys: ['Ctrl+KeyO'], keywords: ['open', 'pdf', 'файл'], run: openCommand },
  { id: 'file.save', label: desktop.isDesktop ? 'Сохранить' : 'Сохранить копию', keys: ['Ctrl+KeyS'], keywords: ['save', 'копия'], run: () => save() },
  { id: 'file.saveAs', label: 'Сохранить как', keys: ['Ctrl+Shift+KeyS'], keywords: ['другое имя'], run: () => save(true) },
  { id: 'edit.find', label: 'Найти', keys: ['Ctrl+KeyF'], keywords: ['поиск', 'find', 'текст'], run: () => { if (!doc) return; $('find').hidden = false; findInput.focus(); findInput.select(); } },
  { id: 'ocr.run', label: 'Распознать скан', keywords: ['ocr', 'скан', 'текст с картинки', 'поиск в скане'], run: () => {
    if (!doc) return;
    recognizeDialog({
      sizes: () => doc!.info.sizes,
      current: () => current,
      // Журнал и документ не менялись — результат ещё годится.
      stamp: () => `${doc?.name}|${done.length}|${undone.length}|${docId}`,
      idle: async () => { await busy; },
      act: (op) => act(op, [current]),
      dialog,
      toast: (text) => toast(text),
    });
  } },
  { id: 'edit.undo', label: 'Отменить', keys: ['Ctrl+KeyZ'], keywords: ['undo', 'назад'], run: undo },
  { id: 'edit.redo', label: 'Повторить', keys: ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'], keywords: ['redo'], run: redo },
  { id: 'obj.mode', label: 'Выделить объекты', keywords: ['переместить', 'удалить текст', 'картинку', 'правка', 'выбор'], run: () => toggleSelectMode() },
  { id: 'obj.text', label: 'Изменить текст', keywords: ['правка', 'исправить', 'редактировать', 'опечатка'], run: () => { if (!objects.on) toggleSelectMode(true); else void objects.edit(); } },
  { id: 'text.font', label: 'Шрифт текста', keywords: ['гарнитура', 'изменить шрифт'], run: (v) => { if (v) objects.restyle({ family: v }); showTextStyle(); } },
  { id: 'text.size', label: 'Кегль текста', keywords: ['размер шрифта', 'крупнее', 'мельче'], run: (v) => { if (v) objects.restyle({ size: Number(v) }); else showTextStyle(); } },
  { id: 'text.color', label: 'Цвет текста', keywords: ['покрасить', 'красный'], run: (v) => { if (v) objects.restyle({ color: v }); else showTextStyle(); } },
  { id: 'obj.paragraph', label: 'Изменить абзац', keywords: ['перенос', 'переверстать', 'правка текста'], run: () => { if (!objects.on) toggleSelectMode(true); else void objects.editParagraph(); } },
  { id: 'obj.addText', label: 'Новая надпись', keywords: ['добавить текст', 'вписать', 'печатать'], run: () => { if (!doc) return; if (!objects.on) toggleSelectMode(true); objects.setPlacing(true); toast('Щёлкните место на странице, где начать надпись.'); } },
  { id: 'obj.delete', label: 'Удалить объект', keywords: ['стереть', 'убрать текст', 'картинку'], run: () => objects.erase() },
  { id: 'ink.pen', label: 'Перо', keywords: ['стилус', 'рисовать', 'от руки', 'комментарий', 'подписать'], run: () => useTool('pen') },
  { id: 'ink.marker', label: 'Маркер', keywords: ['выделить цветом', 'подчеркнуть', 'фломастер'], run: () => useTool('marker') },
  { id: 'ink.eraser', label: 'Ластик', keywords: ['стереть штрих', 'пометку'], run: () => useTool('eraser') },
  ...(['line', 'arrow', 'arrow2', 'rect', 'ellipse', 'triangle', 'diamond', 'star', 'callout', 'comment'] as const).map((k) => ({
    id: `shape.${k}`, label: NAMES[k], keywords: ['вставить', 'фигура', k === 'comment' ? 'заметка' : 'нарисовать'], run: () => useShape(k),
  })),
  { id: 'shape.color', label: 'Цвет контура', run: (v) => { if (v) shapes.restyle({ color: v }); } },
  { id: 'shape.fill', label: 'Заливка фигуры', run: (v) => { shapes.restyle({ fill: v ?? '' }); } },
  { id: 'shape.width', label: 'Толщина контура', run: (v) => { if (v) shapes.restyle({ width: Number(v) }); } },
  { id: 'insert.picture', label: 'Рисунок', keywords: ['картинка', 'изображение', 'печать', 'подпись', 'вставить'], run: () => { if (doc) $<HTMLInputElement>('image-input').click(); } },
  { id: 'ink.wipe', label: 'Стиратель', keywords: ['стереть всё', 'замазать', 'убрать лишнее', 'ластик'], run: () => useTool('wipe') },
  { id: 'area.redact', label: 'Вымарать', keywords: ['замазать', 'скрыть', 'конфиденциально', 'персональные данные', 'чёрным'], run: redactArea },
  { id: 'area.mode', label: 'Выделить область', keywords: ['рамка', 'фрагмент', 'кусок', 'снимок'], run: () => toggleArea() },
  { id: 'edit.copy', label: 'Копировать', run: () => areaDo(() => area.copy()) },
  { id: 'edit.cut', label: 'Вырезать', run: () => areaDo(() => area.cut()) },
  { id: 'edit.paste', label: 'Вставить', run: () => areaDo(() => area.paste()) },
  { id: 'ink.color', label: 'Цвет пера', run: (v) => { if (v) { pen.color = v; setTool('pen'); } } },
  { id: 'ink.width', label: 'Толщина пера', run: (v) => { if (v) pen.width = Number(v); } },
  { id: 'page.delete', label: 'Удалить лист', keywords: ['страницу', 'убрать'], run: deletePages },
  { id: 'page.left', label: 'Повернуть влево', keywords: ['ориентация', 'лист', 'страница'], run: () => rotatePages(3) },
  { id: 'page.right', label: 'Повернуть вправо', keywords: ['ориентация', 'альбомная', 'книжная'], run: () => rotatePages(1) },
  { id: 'page.up', label: 'Лист выше', keywords: ['переместить', 'поменять местами', 'порядок'], run: () => nudge(-1) },
  { id: 'page.down', label: 'Лист ниже', keywords: ['переместить', 'поменять местами', 'порядок'], run: () => nudge(1) },
  { id: 'page.blank', label: 'Пустой лист', keywords: ['добавить', 'вставить страницу'], run: blankPage },
  { id: 'page.insert', label: 'Листы из файла', keywords: ['добавить', 'вставить', 'объединить', 'склеить'], run: () => { if (doc) $<HTMLInputElement>('insert-input').click(); } },
  { id: 'file.exportImages', label: 'Листы в картинки', keywords: ['экспорт', 'png', 'jpg', 'jpeg', 'изображения', 'сохранить как рисунок'], run: () => {
    if (!doc) return;
    exportImages({
      name: () => doc!.name,
      sizes: () => doc!.info.sizes,
      current: () => current,
      selected: () => [...selected].sort((a, b) => a - b),
      // Через ту же очередь, что и действия: картинка не должна сниматься посреди правки.
      render: async (page, w, h) => { await busy; return call('render', page, w, h); },
      dialog,
      toast: (text) => toast(text),
    });
  } },
  { id: 'file.new', label: 'Создать', keys: ['Ctrl+KeyN'], keywords: ['новый', 'пустой', 'документ'], run: (v) => void newDocument(v === 'landscape').catch((e) => toast(String((e as Error).message ?? e))) },
  { id: 'file.print', label: 'Печать', keys: ['Ctrl+KeyP'], keywords: ['print', 'принтер'], run: () => {
    if (!doc) return;
    if (isMobile) { toast('Печать на телефоне пока недоступна.'); return; }
    void printDocument({ sizes: doc.info.sizes, render: async (i, w, h) => { await busy; return call('render', i, w, h); }, area: $('print-area'), toast: (t) => toast(t) }).catch((e) => toast(String((e as Error).message ?? e)));
  } },
  { id: 'file.menu', label: 'Файл: создать, открыть, сохранить, печать, параметры', keys: ['Alt+KeyF'], keywords: ['настройки', 'сведения', 'последние', 'избранное'], run: () => showFileMenu() },
  { id: 'help.whatsNew', label: 'Что нового', keywords: ['версия', 'изменения'], run: () => { showWhatsNew(WHATS_NEW, true); } },
  { id: 'view.zoomIn', label: 'Увеличить масштаб', keys: ['Ctrl+Equal'], run: () => setZoom(scale() * 1.2) },
  { id: 'view.zoomOut', label: 'Уменьшить масштаб', keys: ['Ctrl+Minus'], run: () => setZoom(scale() / 1.2) },
  { id: 'view.width', label: 'По ширине окна', keys: ['Ctrl+Digit0'], run: () => setZoom('width') },
  { id: 'view.actual', label: 'Настоящий размер', run: () => setZoom(1) },
  { id: 'view.theme', label: 'Тема оформления', keywords: ['theme', 'тема', 'оформление'], run: () => themeDialog() },
  { id: 'help.about', label: 'О программе', keywords: ['версия', 'авторы', 'лицензия'], run: () => showCredits() },
);

// Порядок «Главной» общий для пакета (ADR-040): первой «Отмена»; открыть и сохранить — в меню «Файл» и наверху.
const TABS: RibbonTab[] = [
  { id: 'home', label: 'Главная', groups: [
    { name: 'Отмена', items: [{ type: 'medium', command: 'edit.undo', icon: 'arrow_undo' }, { type: 'medium', command: 'edit.redo', icon: 'arrow_redo' }] },
    { name: 'Буфер обмена', items: [{ type: 'large', command: 'edit.paste', icon: 'clipboard_paste', label: 'Вставить' }, { type: 'small', command: 'edit.cut', icon: 'cut' }, { type: 'small', command: 'edit.copy', icon: 'copy' }] },
    { name: 'Объекты', items: [{ type: 'large', command: 'area.mode', icon: 'area', label: 'Область' }, { type: 'large', command: 'obj.mode', icon: 'select_object', label: 'Выделить' }, { type: 'large', command: 'obj.text', icon: 'text_edit', label: 'Изменить текст' }, { type: 'large', command: 'obj.paragraph', icon: 'paragraph', label: 'Абзац' }, { type: 'large', command: 'obj.addText', icon: 'text_add', label: 'Надпись' }, { type: 'large', command: 'obj.delete', icon: 'delete', label: 'Удалить' }, { type: 'large', command: 'area.redact', icon: 'redact', label: 'Вымарать' }] },
    { name: 'Текст', items: [
      { type: 'select', command: 'text.font', options: [['', 'Шрифт'], ['LiberationSans', 'Liberation Sans'], ['LiberationSerif', 'Liberation Serif'], ['LiberationMono', 'Liberation Mono'], ['Carlito', 'Carlito']].map(([value, label]) => ({ value, label })), width: 130 },
      { type: 'select', command: 'text.size', options: ['', '8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72'].map((v) => ({ value: v, label: v || 'Кегль' })), width: 76 },
      { type: 'select', command: 'text.color', options: [['', 'Цвет'], ['#000000', 'Чёрный'], ['#c62828', 'Красный'], ['#1f3fbf', 'Синий'], ['#2e7d32', 'Зелёный'], ['#ef6c00', 'Оранжевый'], ['#757575', 'Серый'], ['#ffffff', 'Белый']].map(([value, label]) => ({ value, label })), width: 96 },
    ] },
    { name: 'Редактирование', items: [{ type: 'large', command: 'edit.find', icon: 'search', label: 'Найти' }, { type: 'large', command: 'ocr.run', icon: 'ocr', label: 'Распознать' }] },
  ] },
  { id: 'insert', label: 'Вставка', groups: [
    { name: 'Изображения', items: [{ type: 'large', command: 'insert.picture', icon: 'image', label: 'Рисунок' }] },
    { name: 'Фигуры', items: [{ type: 'large', command: 'shape.line', icon: 'line', label: 'Линия' }, { type: 'large', command: 'shape.arrow', icon: 'arrow_line', label: 'Стрелка' }, { type: 'large', command: 'shape.rect', icon: 'rect', label: 'Рамка' }, { type: 'large', command: 'shape.ellipse', icon: 'ellipse', label: 'Овал' },
      { type: 'menu', icon: 'shapes', label: 'Ещё', items: ['arrow2', 'triangle', 'diamond', 'star'].map((k) => ({ command: `shape.${k}` })) }] },
    { name: 'Текст и заметки', items: [{ type: 'large', command: 'obj.addText', icon: 'text_add', label: 'Надпись' }, { type: 'large', command: 'shape.callout', icon: 'callout', label: 'Выноска' }, { type: 'large', command: 'shape.comment', icon: 'comment', label: 'Комментарий' }] },
    { name: 'Вид фигуры', items: [
      { type: 'select', command: 'shape.color', options: [['#c62828', 'Красный'], ['#1f3fbf', 'Синий'], ['#111111', 'Чёрный'], ['#2e7d32', 'Зелёный'], ['#ef6c00', 'Оранжевый']].map(([value, label]) => ({ value, label })), width: 130 },
      { type: 'select', command: 'shape.fill', options: [['', 'Без заливки'], ['#ffffff', 'Белая'], ['#fff59d', 'Жёлтая'], ['#c8e6c9', 'Зелёная'], ['#bbdefb', 'Голубая']].map(([value, label]) => ({ value, label })), width: 130 },
      { type: 'select', command: 'shape.width', options: [['1', 'Тонкая'], ['2', 'Обычная'], ['4', 'Толстая'], ['6', 'Жирная']].map(([value, label]) => ({ value, label })), width: 130 },
    ] },
  ] },
  { id: 'draw', label: 'Рисование', groups: [
    { name: 'Инструменты', items: [{ type: 'large', command: 'ink.pen', icon: 'pen', label: 'Перо' }, { type: 'large', command: 'ink.marker', icon: 'marker', label: 'Маркер' }, { type: 'large', command: 'ink.eraser', icon: 'eraser', label: 'Ластик' }, { type: 'large', command: 'ink.wipe', icon: 'wipe', label: 'Стиратель' }] },
    { name: 'Вид линии', items: [
      { type: 'select', command: 'ink.color', options: [['#1f3fbf', 'Синий'], ['#111111', 'Чёрный'], ['#c62828', 'Красный'], ['#2e7d32', 'Зелёный']].map(([value, label]) => ({ value, label })), width: 110 },
      { type: 'select', command: 'ink.width', options: [['1', 'Тонкая'], ['1.6', 'Обычная'], ['3', 'Толстая'], ['5', 'Жирная']].map(([value, label]) => ({ value, label })), width: 110 },
    ] },
  ] },
  { id: 'pages', label: 'Листы', groups: [
    { name: 'Добавить', items: [{ type: 'large', command: 'page.blank', icon: 'page_add', label: 'Пустой лист' }, { type: 'large', command: 'page.insert', icon: 'page_insert', label: 'Из файла' }] },
    { name: 'Поворот', items: [{ type: 'large', command: 'page.left', icon: 'rotate_left', label: 'Влево' }, { type: 'large', command: 'page.right', icon: 'rotate_right', label: 'Вправо' }] },
    { name: 'Порядок', items: [{ type: 'large', command: 'page.up', icon: 'page_up', label: 'Выше' }, { type: 'large', command: 'page.down', icon: 'page_down', label: 'Ниже' }] },
    { name: 'Удаление', items: [{ type: 'large', command: 'page.delete', icon: 'delete', label: 'Удалить' }] },
  ] },
  { id: 'view', label: 'Вид', groups: [
    { name: 'Масштаб', items: [{ type: 'large', command: 'view.width', icon: 'zoom_fit', label: 'По ширине' }, { type: 'large', command: 'view.zoomIn', icon: 'zoom_in', label: 'Крупнее' }, { type: 'large', command: 'view.zoomOut', icon: 'zoom_out', label: 'Мельче' }] },
    { name: 'Оформление', items: [{ type: 'large', command: 'view.theme', icon: 'paint_brush', label: 'Тема' }] },
    { name: 'Экспорт', items: [{ type: 'large', command: 'file.print', icon: 'pdf', label: 'Печать и PDF' }, { type: 'large', command: 'file.exportImages', icon: 'image', label: 'В картинки' }] },
  ] },
];
renderRibbon($('tabs'), $('ribbon'), showFileMenu, TABS, { app: 'pdf' });
// Лента перерисовывается при смене вкладки: возвращаем подсветку включённого и значения списков.
onRibbonDrawn(() => {
  lamp('obj.mode', objects.on);
  lamp('area.mode', area.on);
  shapeLamps();
  for (const t of ['pen', 'marker', 'eraser', 'wipe'] as const) lamp(`ink.${t}`, pen.tool === t);
  const value = (command: string, v: string) => { const s = document.querySelector<HTMLSelectElement>(`select[data-command="${command}"]`); if (s) s.value = v; };
  showTextStyle();
  value('ink.color', pen.color);
  value('ink.width', String(pen.width));
});

$('qa-open').innerHTML = icon('folder_open', 20);
$('qa-save').innerHTML = icon('save', 20);
$('qa-open').onclick = () => run('file.open');
$('qa-save').onclick = () => run('file.save');
$('qa-undo').innerHTML = icon('arrow_undo', 20);
$('qa-redo').innerHTML = icon('arrow_redo', 20);
$('qa-undo').onclick = () => run('edit.undo');
$('qa-redo').onclick = () => run('edit.redo');
$('zoom-in').onclick = () => run('view.zoomIn');
$('zoom-out').onclick = () => run('view.zoomOut');
$('zoom-val').onclick = () => run('view.width');

const search = $<HTMLInputElement>('search');
search.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = search.value.trim();
  const best = allCommands().map((c) => ({ c, s: Math.max(matchScore(q, c.label), ...(c.keywords ?? []).map((k) => matchScore(q, k))) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0];
  if (best) { search.value = ''; search.blur(); best.c.run(); }
});
register({ id: 'ui.search', label: 'Поиск команд', keys: ['Alt+KeyQ'], run: () => search.focus() });
document.addEventListener('keydown', (e) => {
  if (!$('dialog').hidden) return;
  // За открытым меню «Файл» страницы не трогаем: действуют только «открыть» и «сохранить».
  if (fileMenuOpen() && !((e.ctrlKey || e.metaKey) && ['KeyO', 'KeyS'].includes(e.code))) return;
  // В полях ввода отмена и удаление относятся к тексту поля, а не к листам.
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
  if (typing && (e.ctrlKey || e.metaKey) && ['KeyZ', 'KeyY'].includes(e.code)) return;
  if (!typing && e.code === 'Delete' && thumbsEl.contains(e.target as Node)) { e.preventDefault(); run('page.delete'); return; }
  if (!typing && pen.tool && e.code === 'Escape') { e.preventDefault(); setTool(null); return; }
  if (!typing && !(e.target instanceof HTMLTextAreaElement)) {
    if (e.code === 'Escape' && (shapes.tool || shapes.selected)) { e.preventDefault(); shapes.setTool(null); shapes.clear(); shapeLamps(); return; }
    if (shapes.selected && !thumbsEl.contains(e.target as Node)) {
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); if (!e.repeat) shapes.remove(); return; }
      const a = arrows[e.code];
      if (a && !e.ctrlKey && !e.altKey) { e.preventDefault(); const step = e.shiftKey ? 10 : 1; if (!e.repeat) shapes.nudge(a[0] * step, a[1] * step); return; }
    }
  }
  if (!typing && area.on) {
    const ctrl = e.ctrlKey || e.metaKey;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.code === 'Escape') { e.preventDefault(); if (area.selected) area.clear(); else toggleArea(false); return; }
    if (ctrl && e.code === 'KeyV' && area.canPaste) { e.preventDefault(); run('edit.paste'); return; }
    if (area.selected && !thumbsEl.contains(e.target as Node)) {
      if (ctrl && e.code === 'KeyC') { e.preventDefault(); run('edit.copy'); return; }
      if (ctrl && e.code === 'KeyX') { e.preventDefault(); run('edit.cut'); return; }
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); if (!e.repeat) area.erase(); return; }
      const a = arrows[e.code];
      if (a && !ctrl && !e.altKey) { e.preventDefault(); const step = e.shiftKey ? 10 : 1; if (!e.repeat) area.nudge(a[0] * step, a[1] * step); return; }
    }
  }
  if (!typing && objects.on) {
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.code === 'Enter' && objects.selection && pagesEl.contains(e.target as Node)) { e.preventDefault(); void objects.edit(); return; }
    if (e.code === 'Escape') { e.preventDefault(); objects.setPlacing(false); if (objects.selection) objects.clear(); else toggleSelectMode(false); return; }
    if (objects.selection && !thumbsEl.contains(e.target as Node)) {
      if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); if (!e.repeat) objects.erase(); return; }
      const a = arrows[e.code];
      const step = e.shiftKey ? 10 : 1;
      if (a && !e.ctrlKey && !e.altKey) { e.preventDefault(); if (!e.repeat) objects.nudge(a[0] * step, a[1] * step); return; }
    }
  }
  handleKey(e);
});
const imageInput = $<HTMLInputElement>('image-input');
imageInput.addEventListener('change', () => {
  const f = imageInput.files?.[0];
  imageInput.value = '';
  if (f) void area.pasteImage(f).catch(() => toast(`Не удалось прочитать рисунок «${f.name}».`));
  if (f && !area.on) toggleArea(true);
});
const insertInput = $<HTMLInputElement>('insert-input');
insertInput.addEventListener('change', () => { const f = insertInput.files?.[0]; if (f) void insertFile(f); insertInput.value = ''; });
window.addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });

const input = $<HTMLInputElement>('file-input');
input.addEventListener('change', () => { const f = input.files?.[0]; if (f) void openFile(f); input.value = ''; });
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  void openFile(f);
});
thumbsEl.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('text/x-ens-pages')) e.preventDefault(); });
thumbsEl.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.types.includes('text/x-ens-pages') || !doc) return;
  e.preventDefault();
  moveSelected(doc.info.sizes.length);
});

/** Своя шапка вместо системной, как в остальных программах ENS-Office: «Свернуть», «Развернуть», «Закрыть». */
async function setupWindowButtons(): Promise<void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const win = getCurrentWindow();
  const box = $('window-buttons');
  box.hidden = false;
  box.querySelector('[data-win="minimize"]')!.addEventListener('click', () => void win.minimize());
  box.querySelector('[data-win="maximize"]')!.addEventListener('click', () => void win.toggleMaximize());
  box.querySelector('[data-win="close"]')!.addEventListener('click', () => void win.close());
}

// ---------- запуск ----------

const empty = document.createElement('div');
empty.className = 'empty';
const openButton = document.createElement('button');
openButton.textContent = 'Открыть PDF…';
openButton.onclick = () => run('file.open');
empty.append(Object.assign(document.createElement('p'), { textContent: 'Перетащите PDF в окно или откройте его.' }), openButton);
pagesEl.append(empty);

installProblemReport({ app: 'ENS-PDF', version: APP_VERSION, extra: () => ({ zoom: $('zoom-val').textContent, pages: doc?.info.sizes.length }) });
initAppWindow();
bindThemeUi(dialog, (text) => toast(text));
initThemes();
await loadFonts();
// В установленной программе перезагрузка страницы теряет открытый документ, а «код страницы» ни к чему (как в ENS-Dialog).
// Отменяется только действие браузера: сами сочетания дальше доходят до программы.
if (desktop.isDesktop) addEventListener('keydown', (e) => {
  if (e.code === 'F5' || ((e.ctrlKey || e.metaKey) && (e.code === 'KeyR' || e.code === 'KeyU'))) e.preventDefault();
}, true);
installInputMenu();
installZoom({ step: (d) => setZoom(scale() * (d > 0 ? 1.2 : 1 / 1.2)), reset: () => setZoom('width') });
initContextMenu({
  open: () => !!doc,
  pickPage: (i) => { if (!selected.has(i)) pick(i); },
  area: () => (area.on ? area.selection : null),
  eraseArea: () => area.erase(),
  canPaste: () => area.canPaste,
  objects: () => objects.on && !!objects.selection,
  removeObjects: () => objects.erase(),
  shape: () => shapes.selected,
  removeShape: () => shapes.remove(),
});
initFileMenu({
  info: () => (doc ? { title: doc.name, path: desktop.path(), dirty: dirty(), pages: doc.info.sizes.length, signed: doc.info.signatures > 0 } : null),
  isDesktop: desktop.isDesktop,
  openPath: (path) => void desktop.openPath(path),
});
boltApply();
initWhatsNew(WHATS_NEW);
showPosition();
if (platform.isTauri && !isMobile) void setupWindowButtons();
void desktop.start({
  name: () => doc?.name ?? '',
  dirty,
  signed: () => !!doc?.info.signatures,
  bytes: currentBytes,
  openBytes,
  saved: markSaved,
  remember: rememberFile,
  restored: () => { restored = true; showName(); },
  toast: (text) => toast(text),
  notice: (text, actions) => {
    const n = $('notice');
    const span = document.createElement('span');
    span.textContent = text;
    n.replaceChildren(span, ...actions.map((a) => { const b = document.createElement('button'); b.textContent = a.label; b.onclick = () => { n.hidden = true; a.run(); }; return b; }));
    n.hidden = false;
  },
});
let width = pagesEl.clientWidth;
new ResizeObserver(() => {
  if (pagesEl.clientWidth === width) return;
  width = pagesEl.clientWidth;
  if (zoom === 'width') { view.layout(); showPosition(); }
}).observe(pagesEl);
if (!navigator.webdriver || new URLSearchParams(location.search).has('splash')) void showStartupSplash(pdfLogo, { durationMs: (pdfLogo.durationMs ?? 1800) + 600 });
