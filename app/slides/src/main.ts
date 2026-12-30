// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Slides 0.8.1: редактор презентаций. Слева миниатюры, в центре слайд, снизу заметки; лента и команды — общий код
// (app/shared, ADR-003, ADR-016). Модель — model.ts, вид — render.ts, текст — textedit.ts (ProseMirror), PPTX — pptx-*.ts.

import { initAppWindow } from '../../shared/src/appwindow';
import '../../shared/src/styles.css';
import './slides.css';
import './icons';
import { allCommands, handleKey, matchScore, register, run } from '../../shared/src/commands';
import { configureEggs, confetti } from '../../shared/src/eggs';
import { attachFontPicker, missingFonts, missingFontsText } from '../../shared/src/font-picker';
import { loadFonts } from '../../shared/src/fonts';
import { caseRuns, caseText, clearRuns, clearText, flagActive, hasText, runsOf, sizeRuns, sizeText, toggleFlag, toggleFlagRuns, type CaseMode, type Flag } from './textformat';
import { initFileMenu, rememberFile, showFileMenu } from './backstage';
import { boltSlide } from './bolt-slides';
import { initContextMenu } from './context';
import { popMenu } from './popmenu';
import { boltApply } from '../../shared/src/bolt';
import { chartSimplified } from './chartpatch';
import { chartForm } from './chartedit';
import { align, distribute, drawGuides, sameSize, shift, snapDrag, snapResize } from './arrange';
import { dragCrop } from './objformat';
import { dragHandle, drawHandles } from './handles';
import { initShapePanel, renderShapePane, shapePaneOpen, toggleShapePane } from './shapepanel';
import * as platform from '../../shared/src/platform';
import { fileName, inspectFile, isMobile, pickOpen, pickSave, readFile, saveFile, setupMobile } from '../../shared/src/mobile';
import { installInputMenu } from '../../shared/src/input-menu';
import { installZoom } from '../../shared/src/zoom';
import { openCheck } from '../../shared/src/proof/check-ui';
import { dictContent } from '../../shared/src/proof/dict-ui';
import { initSpelling, misspelledWords, proofEnabled, spellMenu, toggleSpelling } from './spelling';
import { installProblemReport } from '../../shared/src/problem-report';
import { showStartupSplash } from '../../shared/src/splash';
import { TRANSITION_COMMANDS, TRANSITION_TAB, initTransitionTab, refreshTransitionTab } from './trtab';
import { FONT_SIZES, FONTS, icon, onRibbonDrawn, refreshContextTabs, renderRibbon, type RibbonTab } from '../../shared/src/ribbon';
import { GEOMS, shapePath } from './geometry';
import { EMU_PER_PX, contentSlide, newPres, newSlideId, nextObjId, para, presFonts, snapshot, titleSlide, type Obj, type Pres, type Slide } from './model';
import { exportPptx } from './pptx-write';
import { importPptx } from './pptx-read';
import { importOdp } from './odp-read';
import { importPpt } from './ppt-read';
import * as desktop from './desktop';
import { bindThemeUi, initThemes, themeDialog } from './themes-ui';
import * as ap from './animpanel';
import { drawPathEditor } from './pathedit';
import { clearRecovery, listRecovery, saveRecovery } from './recovery';
import { slidesLogo } from './logo';
import { renderObj, renderSlide, fitTable } from './render';
import { presenterView, startShow, type Show } from './show';
import { currentStyle, markActive, marks, paragraphAttr, pmRedo, pmUndo, setParagraph, setStyle, startEditing, toggle, type TextSession } from './textedit';
import { APP_VERSION } from './version';
import { done as painterDone, initPainter, paintObject, paintText, painterOn, sampleObject, sampleText, togglePainter } from './painter';
import { initWhatsNew, showWhatsNew, type WhatsNewConfig } from '../../shared/src/whats-new';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

if (new URLSearchParams(location.search).has('presenter')) {
  presenterView();
  throw new Error('окно докладчика'); // дальше — код главного окна
}

configureEggs({ name: 'ENS-Slides', version: APP_VERSION });
platform.setDialogProfile({ app: 'ENS-Slides', open: 'Открыть презентацию', filters: [{ name: 'Презентации PowerPoint', extensions: ['pptx'] }, { name: 'Презентации OpenDocument', extensions: ['odp'] }, { name: 'PowerPoint 97–2003', extensions: ['ppt', 'pps', 'pot'] }, { name: 'Все файлы', extensions: ['*'] }] });

// ---------- состояние ----------

let pres: Pres = newPres();
let cur = 0;
const sel = new Set<number>();
let undoStack: { slides: string; cur: number }[] = [];
let redoStack: { slides: string; cur: number }[] = [];
let dirty = false;
let docId = `d${Date.now().toString(36)}`;
/** Путь файла на диске (настольная версия) и его время изменения при открытии. */
/** Имя без расширения презентации. */
const baseName = (name: string) => name.replace(/\.(pptx|odp|ppt|pps|pot)$/i, '');
let file: { path?: string; modified?: number; name: string } = { name: 'Презентация1.pptx' };
let zoom: number | 'fit' = 'fit';
let editing: { id: number; session: TextSession; slide: number } | null = null;
let show: Show | null = null;
let insertMode: { kind: 'text' } | { kind: 'shape'; geom: string } | null = null;
let clipboard: Obj[] = [];

const slide = (): Slide => pres.slides[cur];
const findObj = (id: number, list: Obj[] = slide().objs): Obj | undefined => list.find((o) => o.id === id);

/** Запомнить состояние для отмены (до изменения). */
function checkpoint(): void {
  undoStack.push({ slides: snapshot(pres), cur });
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}

function changed(): void {
  dirty = true;
  scheduleRecovery();
  renderAll();
}

/** Изменить презентацию одним шагом отмены. */
function edit(fn: () => void): void {
  finishEditing();
  checkpoint();
  fn();
  changed();
}

function restore(s: { slides: string; cur: number }): void {
  pres.slides = JSON.parse(s.slides);
  cur = Math.min(s.cur, pres.slides.length - 1);
  sel.clear();
}

function undo(): void {
  if (editing) { finishEditing(); }
  const s = undoStack.pop();
  if (!s) return;
  redoStack.push({ slides: snapshot(pres), cur });
  restore(s);
  changed();
}

function redo(): void {
  finishEditing();
  const s = redoStack.pop();
  if (!s) return;
  undoStack.push({ slides: snapshot(pres), cur });
  restore(s);
  changed();
}

// ---------- отрисовка ----------

const stage = $('stage');
const canvas = $('canvas');
/** Объект в режиме «Обрезка» (ручки режут рисунок, а не тянут). */
let cropId: number | null = null;
let scale = 1;

function fitScale(): number {
  const w = stage.clientWidth - 48, h = stage.clientHeight - 48;
  return Math.max(0.1, Math.min(w / (pres.w / EMU_PER_PX), h / (pres.h / EMU_PER_PX)));
}

function renderAll(): void {
  renderThumbs();
  renderCanvas();
  renderStatus();
}

function renderCanvas(): void {
  if (!slide()) return;
  scale = zoom === 'fit' ? fitScale() : zoom;
  const el = renderSlide(pres, slide(), { hints: true, editing: editing?.id });
  el.style.transform = `scale(${scale})`;
  canvas.style.width = `${(pres.w / EMU_PER_PX) * scale}px`;
  canvas.style.height = `${(pres.h / EMU_PER_PX) * scale}px`;
  // Идущий просмотр перехода этого же слайда переживает перерисовку холста (смена размера окна и ленты).
  const running = canvas.querySelector<HTMLElement>(':scope > .tr-preview');
  canvas.replaceChildren(el);
  if (running?.dataset.slide === slide().id) canvas.append(running);
  if (editing) {
    const o = findObj(editing.id);
    const host = el.querySelector<HTMLElement>(`:scope > .obj[data-id="${editing.id}"]`);
    if (o && host) {
      host.classList.add('editing');
      const box = document.createElement('div');
      box.className = 'txt';
      host.append(box);
      // Переставить живой редактор в новый DOM слайда (тот же EditorView, его состояние не теряется).
      box.append(editing.session.view.dom);
      const ins = o.text?.insets ?? [91440, 45720, 91440, 45720];
      box.style.padding = `${ins[1] / EMU_PER_PX}px ${ins[2] / EMU_PER_PX}px ${ins[3] / EMU_PER_PX}px ${ins[0] / EMU_PER_PX}px`;
      box.classList.add(`anchor-${o.text?.anchor ?? 't'}`);
      box.style.pointerEvents = 'auto';
    }
  }
  drawSelection();
  $('zoom-val').textContent = `${Math.round(scale * 100)}%`;
  ($('notes') as HTMLTextAreaElement).value = slide().notes;
}

function drawSelection(): void {
  canvas.querySelectorAll('.sel-box, .handle').forEach((e) => e.remove());
  const one = sel.size === 1;
  for (const id of sel) {
    const o = findObj(id);
    if (!o) continue;
    const box = document.createElement('div');
    box.className = `sel-box${one ? '' : ' multi'}`;
    const k = scale / EMU_PER_PX;
    Object.assign(box.style, { left: `${o.x * k}px`, top: `${o.y * k}px`, width: `${o.w * k}px`, height: `${o.h * k}px`, transform: o.rot ? `rotate(${o.rot}deg)` : '' });
    canvas.append(box);
    if (one && !editing) {
      const cropping = cropId === o.id && o.kind === 'pic';
      if (cropping) box.classList.add('cropping');
      drawHandles(canvas, o, k, cropping);
    }
  }
  drawPath();
}

function renderThumbs(): void {
  const host = $('thumbs');
  const tw = 150, k = tw / (pres.w / EMU_PER_PX);
  host.replaceChildren(...pres.slides.map((s, i) => {
    const t = document.createElement('div');
    t.className = `thumb${i === cur ? ' active' : ''}`;
    t.draggable = true;
    t.dataset.i = String(i);
    const num = document.createElement('div');
    num.className = 'num';
    num.textContent = String(i + 1);
    const frame = document.createElement('div');
    frame.className = 'frame';
    frame.style.width = `${tw}px`;
    frame.style.height = `${(pres.h / EMU_PER_PX) * k}px`;
    const el = renderSlide(pres, s);
    el.style.transform = `scale(${k})`;
    frame.append(el);
    if (s.steps?.length || s.transition) {
      const m = document.createElement('span');
      m.className = 'mark';
      m.textContent = '★';
      m.title = 'На слайде есть анимации или переход';
      frame.append(m);
    }
    t.append(num, frame);
    t.addEventListener('click', () => { goSlide(i); });
    t.addEventListener('dragstart', (e) => { e.dataTransfer?.setData('text/x-ens-slide', String(i)); });
    t.addEventListener('dragover', (e) => { e.preventDefault(); t.classList.add('drop-before'); });
    t.addEventListener('dragleave', () => t.classList.remove('drop-before'));
    t.addEventListener('drop', (e) => {
      e.preventDefault();
      t.classList.remove('drop-before');
      const from = Number(e.dataTransfer?.getData('text/x-ens-slide'));
      if (Number.isFinite(from) && from !== i) moveSlide(from, i > from ? i - 1 : i);
    });
    return t;
  }));
  host.querySelector('.thumb.active')?.scrollIntoView({ block: 'nearest' });
}

function renderStatus(): void {
  $('status-slide').textContent = `Слайд ${cur + 1} из ${pres.slides.length}`;
  $('status-saved').textContent = dirty ? 'Есть несохранённые изменения' : 'Сохранено';
  const n = sel.size;
  $('status-sel').textContent = n ? `Выделено объектов: ${n}` : '';
  const mark = dirty ? ' *' : '';
  const title = baseName(file.name);
  $('doc-name').textContent = `${title}${mark}`;
  document.title = `${title}${mark} — ENS-Slides`;
  refreshRibbon();
  boltSlide(slide());
}

function goSlide(i: number): void {
  finishEditing();
  cur = Math.max(0, Math.min(i, pres.slides.length - 1));
  sel.clear();
  renderAll();
}

// ---------- слайды ----------

function addSlide(after = cur, s: Slide = contentSlide()): void {
  edit(() => { pres.slides.splice(after + 1, 0, s); cur = after + 1; sel.clear(); });
}

function duplicateSlide(): void {
  const copy: Slide = { ...JSON.parse(JSON.stringify(slide())), id: newSlideId() };
  addSlide(cur, copy);
}

function deleteSlide(): void {
  if (pres.slides.length === 1) { edit(() => { pres.slides[0] = titleSlide(); sel.clear(); }); return; }
  edit(() => { pres.slides.splice(cur, 1); cur = Math.min(cur, pres.slides.length - 1); sel.clear(); });
}

function moveSlide(from: number, to: number): void {
  if (to < 0 || to >= pres.slides.length || from === to) return;
  edit(() => { const [s] = pres.slides.splice(from, 1); pres.slides.splice(to, 0, s); cur = to; });
}

// ---------- объекты ----------

const DEFAULT_W = 3048000, DEFAULT_H = 1524000;

function center(w: number, h: number) { return { x: Math.round((pres.w - w) / 2), y: Math.round((pres.h - h) / 2) }; }

function addObj(o: Omit<Obj, 'id'>, startEdit = false): void {
  let id = 0;
  edit(() => { id = nextObjId(slide()); slide().objs.push({ ...o, id } as Obj); sel.clear(); sel.add(id); });
  if (startEdit) beginEditing(id, false);
}

function insertTextBox(at?: { x: number; y: number; w: number; h: number }): void {
  const w = at?.w ?? 4572000, h = at?.h ?? 461665;
  const p = at ?? { ...center(w, h), w, h };
  addObj({ kind: 'text', name: 'Надпись', x: p.x, y: p.y, w: Math.max(w, 457200), h, text: { paras: [para('')], autofit: 'shape', defSize: 18, wrap: true } }, true);
}

function insertShape(geom: string, at?: { x: number; y: number; w: number; h: number }): void {
  const line = geom === 'line';
  const w = at?.w ?? DEFAULT_W, h = at?.h ?? (line ? 0 : DEFAULT_H);
  const p = at ?? { ...center(w, h), w, h };
  const label = GEOMS.find((g) => g.id === geom)?.label ?? 'Фигура';
  addObj({
    kind: 'shape', geom, name: label, x: p.x, y: p.y, w, h,
    fill: line ? null : '#4472C4', line: { color: line ? '#4472C4' : '#2F528F', width: line ? 19050 : 12700 },
    ...(line ? {} : { text: { paras: [para('', { align: 'ctr' })], anchor: 'ctr' as const, defSize: 18, defColor: '#FFFFFF' } }),
  });
}

function insertPictureFile(f: File): void {
  const r = new FileReader();
  r.onload = () => {
    const url = String(r.result);
    const img = new Image();
    img.onload = () => {
      const key = `img${Date.now().toString(36)}`;
      pres.media[key] = url;
      let w = img.naturalWidth * EMU_PER_PX, h = img.naturalHeight * EMU_PER_PX;
      const k = Math.min(1, (pres.w * 0.8) / w, (pres.h * 0.8) / h);
      w *= k; h *= k;
      addObj({ kind: 'pic', name: f.name, media: key, ...center(w, h), w: Math.round(w), h: Math.round(h) });
    };
    img.onerror = () => toast(`Не удалось прочитать рисунок «${f.name}».`);
    img.src = url;
  };
  r.readAsDataURL(f);
}

function insertTable(rows: number, cols: number): void {
  const w = Math.round(pres.w * 0.8), rh = 370840;
  const colW = Math.round(w / cols);
  addObj({
    kind: 'table', name: 'Таблица', ...center(w, rh * rows), w, h: rh * rows,
    table: { cols: Array(cols).fill(colW), firstRow: true, bandRow: true, rows: Array.from({ length: rows }, () => ({ h: rh, cells: Array.from({ length: cols }, () => ({ text: { paras: [para('')], defSize: 18 } })) })) },
  });
}

function deleteSelection(): void {
  if (!sel.size) return;
  edit(() => { slide().objs = slide().objs.filter((o) => !sel.has(o.id)); sel.clear(); });
}

function copySelection(cut = false): void {
  clipboard = slide().objs.filter((o) => sel.has(o.id)).map((o) => JSON.parse(JSON.stringify(o)));
  if (cut) deleteSelection();
}

function paste(): void {
  if (!clipboard.length) return;
  edit(() => {
    sel.clear();
    for (const o of clipboard) {
      const id = nextObjId(slide());
      const copy: Obj = { ...JSON.parse(JSON.stringify(o)), id, x: o.x + 182880, y: o.y + 182880 };
      slide().objs.push(copy);
      sel.add(id);
    }
    clipboard = clipboard.map((o) => ({ ...o, x: o.x + 182880, y: o.y + 182880 }));
  });
}

function arrange(front: boolean): void {
  if (!sel.size) return;
  edit(() => {
    const picked = slide().objs.filter((o) => sel.has(o.id));
    const rest = slide().objs.filter((o) => !sel.has(o.id));
    slide().objs = front ? [...rest, ...picked] : [...picked, ...rest];
  });
}

function setFill(color: string): void {
  if (editing) return;
  const list = slide().objs.filter((o) => sel.has(o.id) && (o.kind === 'shape' || o.kind === 'text'));
  if (!list.length) { toast('Выделите фигуру или надпись.'); return; }
  edit(() => list.forEach((o) => { o.fill = color || null; }));
}

// ---------- текст ----------

const canHaveText = (o: Obj) => (o.kind === 'text' || (o.kind === 'shape' && o.geom !== 'line'));

function beginEditing(id: number, selectAll: boolean, typed?: string): void {
  const o = findObj(id);
  if (!o || !canHaveText(o)) return;
  finishEditing();
  o.text ??= { paras: [para('', { align: 'ctr' })], anchor: 'ctr', defSize: 18 };
  sel.clear();
  sel.add(id);
  const host = document.createElement('div');
  const session = startEditing(host, o.text, { selectAll, onChange: () => { desktop.touch(); if (!dirty) { dirty = true; renderStatus(); } } });
  editing = { id, session, slide: cur };
  renderCanvas();
  session.view.focus();
  if (typed) session.view.dispatch(session.view.state.tr.insertText(typed));
  refreshRibbon();
}

function finishEditing(): void {
  if (!editing) return;
  const { id, session, slide: si } = editing;
  editing = null;
  const paras = session.finish();
  if (paras) {
    const s = pres.slides[si];
    const o = s && findObj(id, s.objs);
    if (o?.text) {
      undoStack.push({ slides: snapshot(pres), cur: si });
      redoStack = [];
      o.text.paras = paras;
      if (o.text.autofit === 'norm') delete o.text.fontScale;
      dirty = true;
      scheduleRecovery();
    }
  }
  renderAll();
}

/** Применить к тексту: если идёт правка — к выделенному тексту, иначе — ко всему тексту выделенных объектов. */
function textCmd(inEdit: (v: TextSession['view']) => void, whole: (o: Obj) => void): void {
  if (editing) { inEdit(editing.session.view); return; }
  const list = slide().objs.filter((o) => sel.has(o.id) && o.text);
  if (!list.length) return;
  edit(() => list.forEach(whole));
}

const allRuns = (o: Obj) => (o.text?.paras ?? []).flatMap((p) => p.runs);

function toggleWhole(o: Obj, key: 'b' | 'i' | 'u'): void {
  const runs = allRuns(o);
  const on = runs.length > 0 && runs.every((r) => r[key] ?? (key === 'b' && o.text?.defBold));
  runs.forEach((r) => { r[key] = !on; });
  if (!runs.length && o.text) { if (key === 'b') o.text.defBold = !o.text.defBold; }
}

// ---------- «Шрифт» и специальная вставка ----------

/** Команда шрифта: в тексте — по выделению, иначе по всему тексту выделенных объектов. */
function fontCmd(inEdit: (v: TextSession['view']) => void, whole: (o: Obj) => void): void {
  if (editing) { inEdit(editing.session.view); return; }
  const list = slide().objs.filter((o) => sel.has(o.id) && hasText(o));
  if (!list.length) { toast('Выделите текст или объект с текстом.'); return; }
  edit(() => list.forEach(whole));
}
const flagCmd = (f: Flag): void => fontCmd((v) => toggleFlag(v, f), (o) => toggleFlagRuns(runsOf(o), f));
const sizeCmd = (dir: 1 | -1): void => fontCmd((v) => sizeText(v, dir, findObj(editing!.id)?.text?.defSize ?? 18), (o) => sizeRuns(o, dir));
const caseCmd = (m: CaseMode): void => fontCmd((v) => caseText(v, m), (o) => caseRuns(o, m));

function fontDialog(): void {
  const view0 = editing?.session.view;
  const first = view0 ? undefined : slide().objs.filter((o) => sel.has(o.id)).flatMap(runsOf)[0];
  const cur = view0 ? currentStyle(view0) : { font: first?.font ?? null, size: first?.size ?? null };
  const has = (f: Flag) => (view0 ? flagActive(view0, f) : f === 'strike' ? !!first?.strike : first?.base === f);
  dialog((box, close) => {
    box.innerHTML = `<h3>Шрифт</h3><div class="dlg-row"><label for="f-name">Шрифт</label><select id="f-name"><option value="">(не менять)</option></select></div>
      <div class="dlg-row"><label for="f-size">Размер</label><input id="f-size" type="number" min="1" max="400"></div>
      <div class="dlg-row"><label><input id="f-strike" type="checkbox"> Зачёркнутый</label><label><input id="f-sup" type="checkbox"> Надстрочный</label><label><input id="f-sub" type="checkbox"> Подстрочный</label></div>
      <div class="dlg-actions"><button class="primary">ОК</button><button>Отмена</button></div>`;
    const q = <T extends HTMLElement>(id: string) => box.querySelector<T>(id)!;
    const name = q<HTMLSelectElement>('#f-name'), size = q<HTMLInputElement>('#f-size');
    for (const f of FONTS) name.add(new Option(f.label, f.value));
    name.value = cur.font ?? '';
    size.value = cur.size ? String(cur.size) : '';
    const flags = (['strike', 'sup', 'sub'] as const).map((f) => { const el = q<HTMLInputElement>(`#f-${f}`); el.checked = has(f); return { f, el, was: el.checked }; });
    for (const x of flags) x.el.onchange = () => { if (x.el.checked && x.f !== 'strike') for (const y of flags) if (y.f !== x.f && y.f !== 'strike') y.el.checked = false; };
    const [ok, cancel] = box.querySelectorAll('button');
    ok.onclick = () => {
      close();
      const n = name.value && name.value !== cur.font ? name.value : '';
      const s = Number(size.value) > 0 && Number(size.value) !== cur.size ? Number(size.value) : 0;
      if (n) run('format.fontName', n);
      if (s) run('format.fontSize', String(s));
      // Сначала снимаем, потом ставим: над- и подстрочный исключают друг друга.
      for (const x of [...flags].sort((a, b) => Number(a.el.checked) - Number(b.el.checked))) {
        const now = editing ? flagActive(editing.session.view, x.f) : runsOf(slide().objs.find((o) => sel.has(o.id))!).every((r) => (x.f === 'strike' ? !!r.strike : r.base === x.f));
        if (x.el.checked !== x.was && x.el.checked !== now) flagCmd(x.f);
      }
    };
    cancel.onclick = close;
  });
}

/** Специальная вставка: объекты как есть или только текст из буфера обмена. */
async function pasteText(): Promise<void> {
  let text = '';
  try { text = await platform.readText(); } catch { /* буфер недоступен */ }
  if (!text) { toast('В буфере обмена нет текста.'); return; }
  if (editing) { const v = editing.session.view; v.dispatch(v.state.tr.insertText(text.replace(/\r?\n/g, ' '))); v.focus(); return; }
  edit(() => {
    const id = nextObjId(slide());
    slide().objs.push({ id, kind: 'text', name: `Надпись ${id}`, x: pres.w / 8, y: pres.h / 3, w: (pres.w * 3) / 4, h: pres.h / 4, text: { paras: text.split(/\r?\n/).map((line) => para(line)), anchor: 't', defSize: 18, autofit: 'shape' } });
    sel.clear();
    sel.add(id);
  });
}
function pasteSpecialDialog(): void {
  if (editing) { void pasteText(); return; }
  dialog((box, close) => {
    box.innerHTML = `<h3>Специальная вставка</h3><div class="dlg-actions"><button class="primary">Объекты как есть</button><button>Только текст</button><button>Отмена</button></div>`;
    const [objects, plain, cancel] = box.querySelectorAll('button');
    objects.onclick = () => { close(); paste(); };
    plain.onclick = () => { close(); void pasteText(); };
    cancel.onclick = close;
  });
}

// ---------- мышь на слайде ----------

function slidePoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / scale) * EMU_PER_PX, y: ((e.clientY - r.top) / scale) * EMU_PER_PX };
}

function topObjAt(target: EventTarget | null): Obj | undefined {
  const el = (target as HTMLElement | null)?.closest?.('.slide > .obj') as HTMLElement | null;
  return el ? findObj(Number(el.dataset.id)) : undefined;
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement;
  if (editing && target.closest('.obj.editing')) return; // курсор в тексте — работает ProseMirror
  const start = slidePoint(e);
  if (insertMode) { e.preventDefault(); dragCreate(e, start); return; }
  const handle = target.closest<HTMLElement>('.handle');
  if (handle) { e.preventDefault(); dragResize(e, handle.dataset.h!, start); return; }
  const o = topObjAt(target);
  finishEditing();
  if (o?.id !== cropId) cropId = null;
  if (o && painterOn()) {
    e.preventDefault();
    edit(() => { const it = findObj(o.id); if (it) paintObject(it); });
    painterDone();
    sel.clear(); sel.add(o.id);
    drawSelection();
    renderStatus();
    return;
  }
  if (!o) {
    if (!e.shiftKey && !e.ctrlKey) sel.clear();
    drawSelection();
    renderStatus();
    marquee(e, start);
    return;
  }
  if (e.shiftKey || e.ctrlKey) { if (sel.has(o.id)) sel.delete(o.id); else sel.add(o.id); }
  else if (!sel.has(o.id)) { sel.clear(); sel.add(o.id); }
  drawSelection();
  renderStatus();
  dragMove(e, start);
});

canvas.addEventListener('dblclick', (e) => {
  const o = topObjAt(e.target);
  if (o?.chart) chartDialog(o.id);
  else if (o && canHaveText(o)) beginEditing(o.id, false);
});

function track(e: PointerEvent, move: (p: { x: number; y: number }, ev: PointerEvent) => void, up: (moved: boolean) => void): void {
  const start = { x: e.clientX, y: e.clientY };
  let moved = false;
  const onMove = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
    moved = true;
    move(slidePoint(ev), ev);
  };
  const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); up(moved); };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

const slideBox = () => ({ left: 0, top: 0, w: pres.w, h: pres.h });
/** Расстояние примагничивания: 6 px экрана, в EMU. */
const snapTolerance = () => (6 / scale) * EMU_PER_PX;

/** Выровнять, распределить или уравнять выделенные объекты. */
function arrangeSelected(fn: (list: Obj[]) => void, min = 1): void {
  if (editing) return;
  const list = slide().objs.filter((o) => sel.has(o.id));
  if (list.length < min) { toast(min > 1 ? 'Выделите несколько объектов (Ctrl+щелчок).' : 'Выделите объект.'); return; }
  edit(() => fn(slide().objs.filter((o) => sel.has(o.id))));
}

function dragMove(e: PointerEvent, start: { x: number; y: number }): void {
  const picked = slide().objs.filter((o) => sel.has(o.id));
  const orig = picked.map((o) => ({ o, x: o.x, y: o.y, kids: o.children?.map((c) => ({ c, x: c.x, y: c.y })) }));
  let before: string | null = null;
  const others = slide().objs.filter((o) => !sel.has(o.id));
  track(e, (p, ev) => {
    before ??= snapshot(pres);
    let dx = p.x - start.x, dy = p.y - start.y;
    if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    for (const r of orig) {
      r.o.x = Math.round(r.x + dx); r.o.y = Math.round(r.y + dy);
      r.kids?.forEach((k) => { k.c.x = Math.round(k.x + dx); k.c.y = Math.round(k.y + dy); });
    }
    // Alt отключает примагничивание.
    const snap = ev.altKey || !picked.length ? null : snapDrag(picked, others, slideBox(), snapTolerance());
    if (snap) picked.forEach((o) => shift(o, ev.shiftKey && !dx ? 0 : snap.dx, ev.shiftKey && !dy ? 0 : snap.dy));
    renderCanvas();
    drawGuides(canvas, snap?.guides ?? [], scale / EMU_PER_PX);
  }, (moved) => {
    drawGuides(canvas, [], 1);
    if (!moved || !before) return;
    undoStack.push({ slides: before, cur });
    redoStack = [];
    changed();
  });
}

function dragResize(e: PointerEvent, h: string, start: { x: number; y: number }): void {
  const o = findObj([...sel][0]);
  if (!o) return;
  let before: string | null = null;
  const base: Obj = JSON.parse(JSON.stringify(o));
  track(e, (p, ev) => {
    before ??= snapshot(pres);
    if (cropId === o.id && o.kind === 'pic') { dragCrop(o, base, h, p.x - start.x, p.y - start.y); renderCanvas(); return; }
    // Каждый шаг перетаскивания считается от исходной таблицы: иначе растянутые строки накапливались бы.
    if (base.table) o.table = structuredClone(base.table);
    dragHandle(o, base, h, start, p, ev.shiftKey);
    if (o.kind === 'group' && base.children && h !== 'rot') {
      const sx = base.w ? o.w / base.w : 1, sy = base.h ? o.h / base.h : 1;
      o.children = base.children.map((c) => ({ ...c, x: Math.round(o.x + (c.x - base.x) * sx), y: Math.round(o.y + (c.y - base.y) * sy), w: Math.round(c.w * sx), h: Math.round(c.h * sy) }));
    }
    if (o.text?.autofit === 'norm') delete o.text.fontScale;
    const snaps = !ev.altKey && !o.rot && /^[nsew]{1,2}$/.test(h) && o.kind !== 'group' && !(ev.shiftKey || o.kind === 'pic');
    const guides = snaps ? snapResize(o, h, slide().objs.filter((x) => x.id !== o.id), slideBox(), snapTolerance()) : [];
    if (o.table) {
      fitTable(pres, o);
      // Тянут верхнюю сторону, а ниже высоты текста таблица не сжимается: на месте остаётся нижний край.
      if (h.includes('n') && !o.rot) o.y = base.y + base.h - o.h;
    }
    renderCanvas();
    drawGuides(canvas, guides, scale / EMU_PER_PX);
  }, (moved) => {
    drawGuides(canvas, [], 1);
    if (!moved || !before) return;
    undoStack.push({ slides: before, cur });
    redoStack = [];
    changed();
  });
}

/** Выбранный объект для вкладки «Формат». */
const single = (): Obj | undefined => (sel.size === 1 && !editing ? findObj([...sel][0]) : undefined);
/** «Размер и положение» — в боковой области, объект остаётся виден. */
function sizeDialog(): void {
  if (!sel.size) { toast('Выделите объект.'); return; }
  closeChartPane();
  toggleShapePane(true);
  document.getElementById('sp-size')?.scrollIntoView();
  refreshRibbon();
}
function toggleCrop(): void {
  const o = single();
  if (!o || o.kind !== 'pic') { toast('Выделите рисунок, чтобы обрезать его.'); return; }
  cropId = cropId === o.id ? null : o.id;
  if (cropId !== null) toast('Обрезка: тяните ручки рамки. Esc — закончить.', 3000);
  drawSelection();
  refreshRibbon();
}
function turnBy(deg: number): void {
  const o = single();
  if (o) edit(() => { const it = findObj(o.id)!; const a = ((((it.rot ?? 0) + deg) % 360) + 360) % 360; if (a) it.rot = a; else delete it.rot; });
}
function flip(k: 'flipH' | 'flipV'): void {
  const o = single();
  if (o) edit(() => { const it = findObj(o.id)!; if (it[k]) delete it[k]; else it[k] = true; });
}

function dragCreate(e: PointerEvent, start: { x: number; y: number }): void {
  const mode = insertMode!;
  insertMode = null;
  canvas.classList.remove('insert-mode');
  let rect: { x: number; y: number; w: number; h: number } | undefined;
  const box = document.createElement('div');
  box.className = 'marquee';
  canvas.append(box);
  track(e, (p) => {
    rect = mode.kind === 'shape' && mode.geom === 'line'
      ? { x: start.x, y: start.y, w: p.x - start.x, h: p.y - start.y }
      : { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    const k = scale / EMU_PER_PX;
    Object.assign(box.style, { left: `${Math.min(start.x, p.x) * k}px`, top: `${Math.min(start.y, p.y) * k}px`, width: `${Math.abs(p.x - start.x) * k}px`, height: `${Math.abs(p.y - start.y) * k}px` });
  }, (moved) => {
    box.remove();
    const at = moved && rect && (Math.abs(rect.w) > 20000 || Math.abs(rect.h) > 20000) ? rect : undefined;
    const fallback = { x: start.x, y: start.y, w: mode.kind === 'text' ? 4572000 : DEFAULT_W, h: mode.kind === 'text' ? 461665 : mode.geom === 'line' ? 0 : DEFAULT_H };
    if (mode.kind === 'text') insertTextBox(at ?? fallback);
    else insertShape(mode.geom, at ?? fallback);
  });
}

function marquee(e: PointerEvent, start: { x: number; y: number }): void {
  const box = document.createElement('div');
  box.className = 'marquee';
  canvas.append(box);
  track(e, (p) => {
    const k = scale / EMU_PER_PX;
    Object.assign(box.style, { left: `${Math.min(start.x, p.x) * k}px`, top: `${Math.min(start.y, p.y) * k}px`, width: `${Math.abs(p.x - start.x) * k}px`, height: `${Math.abs(p.y - start.y) * k}px` });
    const x1 = Math.min(start.x, p.x), x2 = Math.max(start.x, p.x), y1 = Math.min(start.y, p.y), y2 = Math.max(start.y, p.y);
    sel.clear();
    for (const o of slide().objs) if (o.x >= x1 && o.y >= y1 && o.x + o.w <= x2 && o.y + o.h <= y2) sel.add(o.id);
    drawSelection();
    canvas.append(box);
  }, () => { box.remove(); renderStatus(); });
}

// ---------- клавиатура ----------

document.addEventListener('keydown', (e) => {
  if (show) return;
  // Esc — выйти из надписи (у ProseMirror Esc занят «выделить родителя», поэтому раньше проверки ниже).
  if (editing && e.key === 'Escape') { e.preventDefault(); const id = editing.id; finishEditing(); sel.add(id); drawSelection(); return; }
  if (e.defaultPrevented) return; // клавишу уже обработал редактор текста (ProseMirror)
  const t = e.target as HTMLElement;
  const inField = t.matches('input, textarea, select') || (!!t.closest('.ProseMirror'));
  if (e.key === 'Escape' && cropId !== null) { cropId = null; drawSelection(); refreshRibbon(); return; }
  if (e.key === 'Escape' && insertMode) { insertMode = null; canvas.classList.remove('insert-mode'); return; }
  if (!inField && (e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.code;
    if (k === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (k === 'KeyY' || (k === 'KeyZ' && e.shiftKey)) { e.preventDefault(); redo(); return; }
  }
  // В тексте и полях ввода Ctrl+A/C/X/V/Z/Y работают как обычно (текст, а не объекты слайда).
  const textKey = (e.ctrlKey || e.metaKey) && !e.altKey && ['KeyA', 'KeyC', 'KeyX', 'KeyV', 'KeyZ', 'KeyY', 'KeyD'].includes(e.code);
  if (inField && textKey) return;
  if (t.matches('input, textarea, select') && !e.ctrlKey && !e.metaKey && !/^F\d+$/.test(e.key)) return;
  if (handleKey(e)) return;
  if (inField) return;
  const one = sel.size === 1 ? findObj([...sel][0]) : undefined;
  if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size) { e.preventDefault(); deleteSelection(); return; }
  if ((e.key === 'Delete') && !sel.size && document.activeElement?.closest('#thumbs')) { deleteSlide(); return; }
  if (e.key.startsWith('Arrow') && sel.size) {
    e.preventDefault();
    const step = e.ctrlKey ? 9525 : 76200;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    edit(() => slide().objs.filter((o) => sel.has(o.id)).forEach((o) => { o.x += dx; o.y += dy; o.children?.forEach((c) => { c.x += dx; c.y += dy; }); }));
    return;
  }
  if (!sel.size && (e.key === 'PageDown' || e.key === 'ArrowDown')) { e.preventDefault(); goSlide(cur + 1); return; }
  if (!sel.size && (e.key === 'PageUp' || e.key === 'ArrowUp')) { e.preventDefault(); goSlide(cur - 1); return; }
  if (one && canHaveText(one) && (e.key === 'F2' || e.key === 'Enter')) { e.preventDefault(); beginEditing(one.id, e.key === 'F2'); return; }
  if (one && canHaveText(one) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); beginEditing(one.id, false, e.key); }
});

window.addEventListener('resize', () => { if (zoom === 'fit') renderCanvas(); });
$('notes').addEventListener('change', () => { const v = ($('notes') as HTMLTextAreaElement).value; if (v !== slide().notes) edit(() => { slide().notes = v; }); });

// ---------- файлы ----------

function toast(text: string, ms = 6000): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout((t as HTMLElement & { timer?: number }).timer);
  (t as HTMLElement & { timer?: number }).timer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function showNotice(text: string, actions: { label: string; run: () => void }[] = [{ label: 'Понятно', run: hideNotice }]): void {
  const n = $('notice');
  const span = document.createElement('span');
  span.textContent = text;
  n.replaceChildren(span, ...actions.map((a) => { const b = document.createElement('button'); b.textContent = a.label; b.onclick = a.run; return b; }));
  n.hidden = false;
}
function hideNotice(): void { $('notice').hidden = true; }

/** Предупредить о шрифтах, которых нет ни в системе, ни в программе (общий font-picker.ts). */
async function warnFonts(p: Pres): Promise<void> {
  const list = await missingFonts(presFonts(p));
  if (p !== pres || !list.length) return;
  const text = missingFontsText(list, 'презентации');
  const n = $('notice');
  if (!n.hidden) n.firstElementChild?.append(` ${text}`);
  else showNotice(text);
}

function load(next: Pres, name: string, path?: string, modified?: number): void {
  finishEditing();
  if (show) { show.stop(); show = null; }
  void clearRecovery(docId);
  void desktop.forget(docId);
  docId = `d${Date.now().toString(36)}`;
  pres = next;
  cur = 0;
  sel.clear();
  undoStack = [];
  redoStack = [];
  dirty = false;
  file = { name, path, modified };
  hideNotice();
  if (pres.meta.source === 'odp' || pres.meta.source === 'ppt') {
    const lost = pres.meta.lossy.length ? ` Не переносится: ${pres.meta.lossy.join('; ')}.` : '';
    showNotice(`Открыта презентация ${pres.meta.source === 'odp' ? 'OpenDocument (.odp)' : 'PowerPoint 97–2003 (.ppt)'}.${lost} Исходный файл не изменится: «Сохранить» запишет новый файл .pptx.`);
  } else if (pres.meta.lossy.length) {
    showNotice(`ENS-Slides ${APP_VERSION} пока не переносит из этого файла: ${pres.meta.lossy.join('; ')}. Исходный файл не изменится: «Сохранить» запишет новый файл рядом.`);
  } else if (pres.meta.source === 'pptx') {
    showNotice('Презентация открыта. Эта версия ENS-Slides записывает файл заново, поэтому «Сохранить» создаёт новый файл, а исходный не трогает.');
  }
  renderAll();
  void warnFonts(pres);
}

function openBytes(bytes: Uint8Array, name: string, path?: string, modified?: number): void {
  try {
    const { pres: p } = (isCfb(bytes) ? importPpt : /\.odp$/i.test(name) || isOdp(bytes) ? importOdp : importPptx)(bytes, baseName(name));
    // Телефон: открытое считается копией, «Сохранить» спросит, куда записать новый файл.
    load(p, name, isMobile ? undefined : path, isMobile ? undefined : modified);
    if (path) rememberFile(path);
  } catch (err) {
    alertDialog('Не удалось открыть файл', `«${name}»: ${err instanceof Error ? err.message : String(err)}. Открытая презентация не изменилась.`);
  }
}

/** Составной файл (CFB): старый двоичный формат .ppt. */
const isCfb = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** Первая часть архива ODF — несжатый mimetype: по нему узнаём .odp с чужим расширением. */
const isOdp = (b: Uint8Array) => new TextDecoder().decode(b.subarray(0, 100)).includes('opendocument.presentation');

async function confirmDiscard(): Promise<boolean> {
  if (!dirty) return true;
  return platform.ask('Есть несохранённые изменения. Продолжить без сохранения?', 'Продолжить', 'Отмена');
}

/** Открыть из «Последних» и «Избранного». */
async function openByPath(path: string): Promise<void> {
  if (!(await confirmDiscard())) return;
  try {
    const info = await inspectFile(path);
    openBytes(await readFile(path), info.name, path, info.modified_ms);
  } catch (err) { alertDialog('Не удалось открыть файл', String(err)); }
}

async function openFile(): Promise<void> {
  if (!(await confirmDiscard())) return;
  if (platform.isDesktop) {
    const path = await pickOpen(undefined, 'Открыть презентацию');
    if (!path) return;
    try {
      const info = await inspectFile(path);
      if (info.kind !== 'pptx' && !/\.(odp|ppt|pps|pot)$/i.test(info.name)) { alertDialog('Не удалось открыть файл', `«${info.name}» — не презентация (.pptx, .ppt или .odp).`); return; }
      openBytes(await readFile(path), info.name, path, info.modified_ms);
    } catch (err) { alertDialog('Не удалось открыть файл', String(err)); }
    return;
  }
  $('file-input').click();
}

$('file-input').addEventListener('change', async () => {
  const input = $('file-input') as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (f) openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
});
$('image-input').addEventListener('change', () => {
  const input = $('image-input') as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (f) insertPictureFile(f);
});

/** Имя нового файла рядом с исходным: «Отчёт (ENS-Slides).pptx» — исходный файл не перезаписывается. */
const copyName = (name: string) => (pres.meta.source === 'new' ? name : name.replace(/(\.(pptx|odp|ppt|pps|pot))?$/i, ' (ENS-Slides).pptx'));

async function save(as = false): Promise<void> {
  finishEditing();
  // Правило проекта: неподдерживаемое не пропадает молча.
  if (pres.slides.some((s) => s.objs.some((o) => o.chart && chartSimplified(o.chart)))) {
    const q = 'Изменённые диаграммы сохранятся с упрощённым оформлением и новой книгой Excel (только таблица данных, без формул и других листов). Сохранить?';
    if (!(await platform.ask(q, 'Сохранить', 'Отмена'))) return;
  }
  let bytes: Uint8Array;
  try {
    bytes = exportPptx(pres);
    importPptx(bytes); // проверка: собранный файл читается обратно (ADR-005)
  } catch (err) {
    alertDialog('Не удалось сохранить', `Файл не собран: ${err instanceof Error ? err.message : String(err)}. Презентация не потеряна — попробуйте ещё раз или сохраните копию.`);
    return;
  }
  const opened = pres.meta.source !== 'new' && !!file.path && !as;
  if (platform.isDesktop) {
    const target = !as && file.path && pres.meta.source === 'new' ? file.path : await pickSave(copyName(isMobile ? file.name : file.path ?? file.name));
    if (!target) return;
    if (/\.(odp|ppt|pps|pot)$/i.test(target)) { alertDialog('Сохранение', 'ENS-Slides пока сохраняет только в .pptx: выберите имя с расширением .pptx.'); return; }
    if (opened && target === file.path) { alertDialog('Сохранение', 'Поверх исходного файла эта версия не сохраняет: выберите другое имя.'); return; }
    try {
      if (isMobile) await inspectFile(target).catch(() => {}); // имя по адресу content://
      const m = await saveFile(target, bytes, target === file.path ? (file.modified ?? 0) : 0);
      file = { path: target, modified: m, name: fileName(target) };
      pres.meta.source = 'new';
      rememberFile(target);
    } catch (err) {
      alertDialog('Не удалось сохранить', `${String(err)}. Попробуйте «Сохранить как…» в другую папку.`);
      return;
    }
  } else {
    const name = copyName(file.name);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    file.name = name;
    pres.meta.source = 'new';
  }
  dirty = false;
  void clearRecovery(docId);
  void desktop.forget(docId);
  renderStatus();
  toast(`Сохранено: ${file.name}`);
  if (!localStorage.getItem('ens-slides.firstSave')) { try { localStorage.setItem('ens-slides.firstSave', '1'); } catch { /* без хранилища */ } confetti(); }
}

async function newFile(): Promise<void> {
  if (!(await confirmDiscard())) return;
  load(newPres(), 'Презентация1.pptx');
}

/** Встроенный шаблон: свой .pptx из public/templates; открывается как новая презентация, «Сохранить» просит имя. */
async function newFromTemplate(id: string, title: string): Promise<void> {
  if (!(await confirmDiscard())) return;
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}templates/${id}.pptx`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { pres: p } = importPptx(new Uint8Array(await r.arrayBuffer()), title);
    p.meta.source = 'new';
    p.meta.title = title;
    load(p, `${title}.pptx`);
  } catch (err) {
    alertDialog('Не удалось создать из шаблона', `${err instanceof Error ? err.message : String(err)}. Открытая презентация не изменилась.`);
  }
}

function printPdf(): void {
  if (isMobile) { toast('Печать и PDF на телефоне пока недоступны.'); return; }
  finishEditing();
  const area = $('print-area');
  const w = pres.w / EMU_PER_PX, h = pres.h / EMU_PER_PX;
  area.replaceChildren(...pres.slides.map((s) => renderSlide(pres, s)));
  let st = document.getElementById('print-page') as HTMLStyleElement | null;
  if (!st) { st = document.createElement('style'); st.id = 'print-page'; document.head.append(st); }
  st.textContent = `@page { size: ${w}px ${h}px; margin: 0; }`;
  const done = () => { area.replaceChildren(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

// ---------- восстановление после сбоя ----------

let recoveryTimer = 0;
function scheduleRecovery(): void {
  clearTimeout(recoveryTimer);
  desktop.touch();
  recoveryTimer = window.setTimeout(() => {
    if (desktop.isLocal) void desktop.persist();
    else if (dirty) void saveRecovery({ id: docId, name: file.name, savedAt: Date.now(), pres });
  }, 1500);
}

async function offerRecovery(): Promise<void> {
  const list = (await listRecovery()).sort((a, b) => b.savedAt - a.savedAt);
  if (!list.length) return;
  const r = list[0];
  const when = new Date(r.savedAt).toLocaleString('ru-RU');
  showNotice(`Найдена несохранённая презентация «${baseName(r.name)}» (${when}). Восстановить её?`, [
    { label: 'Восстановить', run: () => { const old = r.id; load(r.pres, r.name); dirty = true; docId = old; renderStatus(); hideNotice(); } },
    { label: 'Удалить копию', run: () => { list.forEach((x) => void clearRecovery(x.id)); hideNotice(); } },
  ]);
}

window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); } });
// В оболочке Tauri beforeunload не спрашивает: перед закрытием окна с несохранёнными изменениями — свой вопрос.
// Копия для восстановления после сбоя остаётся в любом случае (scheduleRecovery).
/** Своя шапка вместо системной (как в ENS-Text и ENS-Table): кнопки «Свернуть», «Развернуть», «Закрыть». */
async function setupWindowButtons(): Promise<void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const win = getCurrentWindow();
  const box = $('window-buttons');
  box.hidden = false;
  const max = box.querySelector<HTMLButtonElement>('[data-win="maximize"]')!;
  const sync = async () => {
    const on = await win.isMaximized().catch(() => false);
    max.title = on ? 'Свернуть в окно' : 'Развернуть';
    max.innerHTML = on
      ? '<svg viewBox="0 0 10 10"><rect x="0.5" y="2.5" width="7" height="7"/><path d="M2.5 2.5V0.5h7v7h-2"/></svg>'
      : '<svg viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9"/></svg>';
  };
  box.querySelector('[data-win="minimize"]')!.addEventListener('click', () => void win.minimize());
  max.addEventListener('click', () => void win.toggleMaximize());
  box.querySelector('[data-win="close"]')!.addEventListener('click', () => void win.close());
  await win.onResized(() => void sync());
  await sync();
}

// Android может убить приложение в фоне; копии для восстановления пишутся по ходу правок (recovery.ts).
if (isMobile) setupMobile({ app: 'slides', workArea: '#work, footer, .titlebar', onHide: () => {} });
else if (platform.isTauri) {
  void setupWindowButtons();
  void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested(async (ev) => {
    if (!dirty) return;
    if (!(await platform.ask('Есть несохранённые изменения. Закрыть ENS-Slides без сохранения?', 'Закрыть', 'Отмена'))) ev.preventDefault();
  })).catch(() => { /* окно без API Tauri */ });
}

// ---------- окна ----------

function dialog(build: (box: HTMLElement, close: () => void) => void): void {
  const ov = $('dialog');
  const box = document.createElement('div');
  box.className = 'modal small';
  const close = () => { ov.hidden = true; ov.replaceChildren(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  build(box, close);
  ov.replaceChildren(box);
  ov.hidden = false;
  box.querySelector<HTMLElement>('input, button.primary')?.focus();
}

function alertDialog(title: string, text: string): void {
  dialog((box, close) => {
    box.innerHTML = `<h3></h3><p></p><div class="dlg-actions"><button class="primary">Понятно</button></div>`;
    box.querySelector('h3')!.textContent = title;
    box.querySelector('p')!.textContent = text;
    box.querySelector('button')!.onclick = close;
  });
}

function tableDialog(): void {
  dialog((box, close) => {
    box.innerHTML = `<h3>Вставка таблицы</h3><div class="dlg-row"><label for="t-cols">Число столбцов</label><input id="t-cols" type="number" min="1" max="20" value="5"></div>
      <div class="dlg-row"><label for="t-rows">Число строк</label><input id="t-rows" type="number" min="1" max="50" value="4"></div><div class="dlg-actions"><button class="primary">ОК</button><button>Отмена</button></div>`;
    const [ok, cancel] = box.querySelectorAll('button');
    ok.onclick = () => {
      const c = Math.max(1, Math.min(20, Number((box.querySelector('#t-cols') as HTMLInputElement).value) || 1));
      const r = Math.max(1, Math.min(50, Number((box.querySelector('#t-rows') as HTMLInputElement).value) || 1));
      close();
      insertTable(r, c);
    };
    cancel.onclick = close;
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
  });
}

let chartPane: HTMLElement | null = null;
function closeChartPane(): void { chartPane?.remove(); chartPane = null; }

/** Данные и оформление диаграммы — в боковой области: диаграмма видна и меняется по «Применить». */
function chartDialog(id?: number): void {
  const o = findObj(id ?? [...sel][0]);
  if (!o?.chart) { toast('Выделите диаграмму.'); return; }
  closeChartPane();
  toggleShapePane(false);
  const box = document.createElement('aside');
  box.id = 'chartpane';
  box.className = 'animpane chartpane';
  box.setAttribute('aria-label', 'Диаграмма');
  $('work').append(box);
  chartPane = box;
  const slideId = slide().id, objId = o.id;
  const fill = (): void => {
    const now = slide().objs.length ? findObj(objId) : undefined;
    if (!now?.chart) { closeChartPane(); return; }
    const collect = chartForm(box, now.chart);
    const [ok, cancel] = box.querySelectorAll<HTMLButtonElement>('.dlg-actions button');
    ok.textContent = 'Применить';
    cancel.textContent = 'Закрыть';
    ok.onclick = () => {
      if (slide().id !== slideId) { closeChartPane(); return; }
      const next = collect();
      edit(() => { const it = findObj(objId); if (it) it.chart = next; });
      fill();
    };
    cancel.onclick = closeChartPane;
  };
  fill();
}

function shapeMenu(at: string | undefined): void {
  const [x, y] = (at ?? '200,160').split(',').map(Number);
  const menu = document.createElement('div');
  menu.className = 'shape-menu';
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  for (const g of GEOMS) {
    const b = document.createElement('button');
    b.title = g.label;
    const { d, open } = shapePath(g.id, 30, g.id === 'line' ? 24 : 22);
    b.innerHTML = `<svg width="30" height="24" viewBox="-1 -1 32 26"><path d="${d}" fill="${open ? 'none' : '#DDEBF7'}" stroke="#2F75B5" stroke-width="1.2"/></svg>`;
    b.onclick = () => { menu.remove(); startInsert({ kind: 'shape', geom: g.id }); };
    menu.append(b);
  }
  document.body.append(menu);
  setTimeout(() => document.addEventListener('mousedown', (e) => { if (!menu.contains(e.target as Node)) menu.remove(); }, { once: true }), 0);
}

/** Короткое меню под кнопкой ленты («Вставить», «Регистр»). */
function listMenu(at: string | undefined, anchor: string, items: [string, string, string?][]): void {
  const r = document.querySelector(`[data-command="${anchor}"]`)?.getBoundingClientRect();
  const [x, y] = at ? at.split(',').map(Number) : [r?.left ?? 200, (r?.bottom ?? 158) + 2];
  popMenu(x, y, items.map(([label, id, arg]) => ({ label, run: () => run(id, arg) })));
}

function startInsert(mode: NonNullable<typeof insertMode>): void {
  finishEditing();
  insertMode = mode;
  canvas.classList.add('insert-mode');
  toast(mode.kind === 'text' ? 'Щёлкните или растяните рамку на слайде, чтобы вставить надпись.' : 'Щёлкните или растяните фигуру на слайде.', 3000);
}

function startShowAt(i: number, presenter = false): void {
  finishEditing();
  if (presenter) {
    const w = window.open(`${location.pathname}?presenter=1`, 'ens-slides-presenter', 'width=1100,height=700');
    if (!w) toast('Окно докладчика не открылось: разрешите всплывающие окна для ENS-Slides.');
  }
  show = startShow(pres, i, (last) => { show = null; cur = last; renderAll(); }, { presenter: false });
}

// Кисть в тексте: отпустили мышь после выделения — формат применяется.
document.addEventListener('mouseup', (e) => {
  if (!painterOn() || !editing || !(e.target instanceof Node) || !editing.session.view.dom.contains(e.target)) return;
  setTimeout(() => { if (editing) paintText(editing.session.view); }, 0);
});

const WHATS_NEW: WhatsNewConfig = { app: 'slides', title: 'ENS-Slides', version: APP_VERSION, notes: import.meta.glob('../../../docs/releases/slides-v[0-9]*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string> };

// ---------- команды и лента ----------

const view = () => editing?.session.view;

register(
  { id: 'file.new', label: 'Создать', keys: ['Ctrl+KeyN'], run: () => void newFile() },
  { id: 'file.tpl.odna-mysl', label: 'Создать из шаблона «Одна мысль»', keywords: ['шаблон'], run: () => void newFromTemplate('odna-mysl', 'Одна мысль') },
  { id: 'file.tpl.dannye', label: 'Создать из шаблона «Данные говорят»', keywords: ['шаблон'], run: () => void newFromTemplate('dannye', 'Данные говорят') },
  { id: 'file.tpl.istoriya', label: 'Создать из шаблона «История»', keywords: ['шаблон'], run: () => void newFromTemplate('istoriya', 'История') },
  { id: 'file.tpl.priyomy', label: 'Создать из шаблона «Приёмы анимации»', keywords: ['шаблон', 'анимация', '3d', 'прокрутка', 'демо'], run: () => void newFromTemplate('priyomy', 'Приёмы анимации') },
  { id: 'file.open', label: 'Открыть', keys: ['Ctrl+KeyO'], run: () => void openFile() },
  { id: 'file.save', label: 'Сохранить', keys: ['Ctrl+KeyS'], run: () => void save() },
  { id: 'file.saveAs', label: 'Сохранить как', keys: ['F12'], run: () => void save(true) },
  { id: 'file.print', label: 'Печать и PDF', keywords: ['pdf', 'экспорт'], keys: ['Ctrl+KeyP'], run: printPdf },
  { id: 'help.about', label: 'О программе', run: () => showFileMenu('info') },
  { id: 'file.backstage', label: 'Файл: создать, открыть, сохранить, параметры', keywords: ['файл', 'настройки', 'параметры', 'сведения', 'последние', 'избранное'], keys: ['Alt+KeyF'], run: () => showFileMenu('info') },
  { id: 'edit.delete', label: 'Удалить объект', run: () => deleteSelection() },
  { id: 'help.whatsNew', label: 'Что нового', keywords: ['новое', 'изменения', 'версия', 'whats new'], run: () => { showWhatsNew(WHATS_NEW, true); } },
  { id: 'edit.paste:menu', label: 'Вставить: выбрать', run: (at) => listMenu(at, 'edit.paste', [['Вставить', 'edit.paste'], ['Только текст', 'edit.pasteText'], ['Специальная вставка…', 'edit.pasteSpecial']]) },
  { id: 'edit.pasteText', label: 'Вставить только текст', keywords: ['без форматирования'], run: () => void pasteText() },
  { id: 'format.caseMenu', label: 'Регистр', keywords: ['прописные', 'строчные'], run: () => listMenu(undefined, 'format.caseMenu', [['Как в предложениях', 'format.case', 'sentence'], ['все строчные', 'format.case', 'lower'], ['ВСЕ ПРОПИСНЫЕ', 'format.case', 'upper'], ['Каждое Слово С Прописной', 'format.case', 'title'], ['иЗМЕНИТЬ рЕГИСТР', 'format.case', 'toggle']]) },
  { id: 'chart.edit', label: 'Данные и оформление диаграммы…', keywords: ['диаграмма', 'график', 'данные'], run: () => chartDialog() },
  { id: 'format.shape', label: 'Формат фигуры…', keywords: ['заливка', 'контур', 'прозрачность', 'стрелка', 'тень', 'градиент'], run: () => { toggleShapePane(); refreshRibbon(); }, checked: () => shapePaneOpen() },
  { id: 'format.size', label: 'Размер и положение…', keywords: ['угол', 'поворот', 'ширина', 'высота', 'обрезка'], run: () => sizeDialog() },
  { id: 'format.crop', label: 'Обрезка', keywords: ['обрезать', 'рисунок'], run: () => toggleCrop(), checked: () => cropId !== null && sel.has(cropId) },
  { id: 'format.rotateRight', label: 'Повернуть вправо на 90°', run: () => turnBy(90) },
  { id: 'format.rotateLeft', label: 'Повернуть влево на 90°', run: () => turnBy(-90) },
  { id: 'format.flipH', label: 'Отразить слева направо', run: () => flip('flipH') },
  { id: 'format.flipV', label: 'Отразить сверху вниз', run: () => flip('flipV') },
  { id: 'format.strike', label: 'Зачёркнутый', keywords: ['зачеркнуть'], run: () => flagCmd('strike'), checked: () => !!view() && flagActive(view()!, 'strike') },
  { id: 'format.superscript', label: 'Надстрочный', keys: ['Ctrl+Shift+Equal'], run: () => flagCmd('sup'), checked: () => !!view() && flagActive(view()!, 'sup') },
  { id: 'format.subscript', label: 'Подстрочный', keys: ['Ctrl+Equal'], run: () => (view() || sel.size ? flagCmd('sub') : run('view.zoomIn')), checked: () => !!view() && flagActive(view()!, 'sub') },
  { id: 'format.highlight', label: 'Цвет выделения', keywords: ['маркер'], run: (c) => fontCmd((v) => setStyle(v, { hl: c || null }), (o) => runsOf(o).forEach((r) => { if (c) r.hl = c; else delete r.hl; })) },
  { id: 'format.clear', label: 'Очистить форматирование', keys: ['Ctrl+Space'], run: () => fontCmd(clearText, clearRuns) },
  { id: 'format.sizeUp', label: 'Увеличить размер шрифта', keys: ['Ctrl+Shift+Period'], run: () => sizeCmd(1) },
  { id: 'format.sizeDown', label: 'Уменьшить размер шрифта', keys: ['Ctrl+Shift+Comma'], run: () => sizeCmd(-1) },
  { id: 'format.case', label: 'Регистр: следующий вариант', keywords: ['регистр', 'прописные', 'строчные', 'капс'], keys: ['Shift+F3'], run: (m) => caseCmd((m || 'cycle') as CaseMode) },
  { id: 'format.fontDialog', label: 'Шрифт…', keys: ['Ctrl+KeyT'], run: () => fontDialog() },
  { id: 'edit.pasteSpecial', label: 'Специальная вставка…', keywords: ['только текст', 'без форматирования'], keys: ['Ctrl+Alt+KeyV'], run: () => pasteSpecialDialog() },
  { id: 'format.painter', label: 'Формат по образцу', keywords: ['painter', 'кисть', 'копировать формат'], checked: () => painterOn(), run: () => togglePainter(() => {
    const v = view();
    if (v) return sampleText(v);
    const o = sel.size === 1 ? findObj([...sel][0]) : undefined;
    return o ? sampleObject(o) : null;
  }) },
  { id: 'edit.undo', label: 'Отменить', run: () => { const v = view(); if (v && pmUndo(v.state, v.dispatch)) return; undo(); } },
  { id: 'edit.redo', label: 'Повторить', run: () => { const v = view(); if (v && pmRedo(v.state, v.dispatch)) return; redo(); } },
  { id: 'edit.copy', label: 'Копировать', keys: ['Ctrl+KeyC'], run: () => copySelection() },
  { id: 'edit.cut', label: 'Вырезать', keys: ['Ctrl+KeyX'], run: () => copySelection(true) },
  { id: 'edit.paste', label: 'Вставить', keys: ['Ctrl+KeyV'], run: paste },
  { id: 'edit.duplicate', label: 'Дублировать', keys: ['Ctrl+KeyD'], run: () => { copySelection(); paste(); } },
  { id: 'edit.selectAll', label: 'Выделить все', keys: ['Ctrl+KeyA'], run: () => { if (editing) return; sel.clear(); slide().objs.forEach((o) => sel.add(o.id)); drawSelection(); renderStatus(); } },
  { id: 'slide.new', label: 'Создать слайд', keys: ['Ctrl+KeyM'], run: () => addSlide() },
  { id: 'slide.duplicate', label: 'Дублировать слайд', run: duplicateSlide },
  { id: 'slide.delete', label: 'Удалить слайд', run: deleteSlide },
  { id: 'slide.up', label: 'Слайд выше', run: () => moveSlide(cur, cur - 1) },
  { id: 'slide.down', label: 'Слайд ниже', run: () => moveSlide(cur, cur + 1) },
  { id: 'format.bold', label: 'Полужирный', keys: ['Ctrl+KeyB'], run: () => textCmd((v) => toggle(v, 'strong'), (o) => toggleWhole(o, 'b')), checked: () => !!view() && markActive(view()!, marks.strong) },
  { id: 'format.italic', label: 'Курсив', keys: ['Ctrl+KeyI'], run: () => textCmd((v) => toggle(v, 'em'), (o) => toggleWhole(o, 'i')), checked: () => !!view() && markActive(view()!, marks.em) },
  { id: 'format.underline', label: 'Подчёркнутый', keys: ['Ctrl+KeyU'], run: () => textCmd((v) => toggle(v, 'underline'), (o) => toggleWhole(o, 'u')), checked: () => !!view() && markActive(view()!, marks.underline) },
  { id: 'format.fontName', label: 'Шрифт', run: (f) => { if (f) textCmd((v) => setStyle(v, { font: f }), (o) => { allRuns(o).forEach((r) => { r.font = f; }); if (o.text) o.text.defFont = f; }); } },
  { id: 'format.fontSize', label: 'Размер шрифта', run: (s) => { const n = Number(s); if (n > 0) textCmd((v) => setStyle(v, { size: n }), (o) => { allRuns(o).forEach((r) => { r.size = n; }); if (o.text) { o.text.defSize = n; delete o.text.fontScale; } }); } },
  { id: 'format.fontColor', label: 'Цвет текста', run: (c) => textCmd((v) => setStyle(v, { color: c || undefined }), (o) => { allRuns(o).forEach((r) => { if (c) r.color = c; else delete r.color; }); }) },
  { id: 'format.fill', label: 'Заливка фигуры', run: (c) => setFill(c ?? '') },
  ...(['l', 'ctr', 'r', 'just'] as const).map((a) => ({
    id: `para.align.${a}`, label: { l: 'По левому краю', ctr: 'По центру', r: 'По правому краю', just: 'По ширине' }[a], keys: [{ l: 'Ctrl+KeyL', ctr: 'Ctrl+KeyE', r: 'Ctrl+KeyR', just: 'Ctrl+KeyJ' }[a]],
    run: () => textCmd((v) => setParagraph(v, { align: a === 'l' ? null : a }), (o) => o.text?.paras.forEach((p) => { if (a === 'l') delete p.align; else p.align = a; })),
    checked: () => !!view() && (paragraphAttr<string>(view()!, 'align') ?? 'l') === a,
  })),
  { id: 'para.bullets', label: 'Маркеры', run: () => textCmd((v) => setParagraph(v, { bullet: paragraphAttr(v, 'bullet') === '•' ? null : '•' }), (o) => { const on = o.text?.paras.every((p) => p.bullet === '•'); o.text?.paras.forEach((p) => { p.bullet = on ? null : '•'; }); }), checked: () => !!view() && paragraphAttr(view()!, 'bullet') === '•' },
  { id: 'para.numbers', label: 'Нумерация', run: () => textCmd((v) => setParagraph(v, { bullet: paragraphAttr(v, 'bullet') === 'arabicPeriod' ? null : 'arabicPeriod' }), (o) => { const on = o.text?.paras.every((p) => p.bullet === 'arabicPeriod'); o.text?.paras.forEach((p) => { p.bullet = on ? null : 'arabicPeriod'; }); }), checked: () => !!view() && paragraphAttr(view()!, 'bullet') === 'arabicPeriod' },
  { id: 'insert.text', label: 'Надпись', run: () => startInsert({ kind: 'text' }) },
  { id: 'insert.shape', label: 'Фигуры', run: () => startInsert({ kind: 'shape', geom: 'rect' }) },
  { id: 'insert.shape:menu', label: 'Фигуры: выбрать', run: (at) => shapeMenu(at) },
  ...GEOMS.map((g) => ({ id: `insert.shape.${g.id}`, label: `Фигура: ${g.label}`, run: () => insertShape(g.id) })),
  { id: 'insert.picture', label: 'Рисунок', run: () => $('image-input').click() },
  { id: 'insert.table', label: 'Таблица', run: tableDialog },
  ...(([['left', 'Выровнять по левому краю'], ['center', 'Выровнять по центру'], ['right', 'Выровнять по правому краю'], ['top', 'Выровнять по верхнему краю'], ['middle', 'Выровнять по середине'], ['bottom', 'Выровнять по нижнему краю']] as const)
    .map(([m, label]) => ({ id: `arrange.align.${m}`, label, keywords: ['выравнивание', 'объект', 'слайд'], run: () => arrangeSelected((l) => align(l, m, slideBox())) }))),
  { id: 'arrange.distributeX', label: 'Распределить по горизонтали', keywords: ['равные отступы', 'интервалы'], run: () => arrangeSelected((l) => distribute(l, 'x', slideBox())) },
  { id: 'arrange.distributeY', label: 'Распределить по вертикали', keywords: ['равные отступы', 'интервалы'], run: () => arrangeSelected((l) => distribute(l, 'y', slideBox())) },
  { id: 'arrange.sameW', label: 'Одинаковая ширина', keywords: ['равные размеры'], run: () => arrangeSelected((l) => sameSize(l, 'w'), 2) },
  { id: 'arrange.sameH', label: 'Одинаковая высота', keywords: ['равные размеры'], run: () => arrangeSelected((l) => sameSize(l, 'h'), 2) },
  { id: 'arrange.front', label: 'На передний план', run: () => arrange(true) },
  { id: 'arrange.back', label: 'На задний план', run: () => arrange(false) },
  { id: 'show.start', label: 'С начала', keys: ['F5'], run: () => startShowAt(0) },
  { id: 'show.current', label: 'С текущего слайда', keys: ['Shift+F5'], run: () => startShowAt(cur) },
  { id: 'show.presenter', label: 'Режим докладчика', keys: ['Alt+F5'], run: () => startShowAt(cur, true) },
  { id: 'anim.preview', label: 'Просмотр анимации', keywords: ['анимация', 'просмотр', 'воспроизвести'], keys: ['Ctrl+Alt+KeyP'], run: () => ap.preview() },
  { id: 'anim.pane', label: 'Область анимации', keywords: ['анимация', 'область', 'эффекты'], keys: ['Alt+Shift+KeyA'], run: () => { ap.togglePane(); refreshRibbon(); } },
  { id: 'anim.remove', label: 'Удалить анимацию', keywords: ['анимация', 'убрать'], run: () => ap.removeSelected() },
  { id: 'anim.up', label: 'Анимацию раньше', run: () => ap.moveSelected(-1) },
  { id: 'anim.down', label: 'Анимацию позже', run: () => ap.moveSelected(1) },
  { id: 'anim.start', label: 'Начало анимации', run: (v) => { if (v === 'click' || v === 'with' || v === 'after') ap.setStart(v); } },
  { id: 'anim.dur', label: 'Длительность анимации', run: (v) => { const n = Number(v); if (n >= 0) ap.setDuration(n); } },
  { id: 'anim.delay', label: 'Задержка анимации', run: (v) => { const n = Number(v); if (n >= 0) ap.setDelay(n); } },
  { id: 'anim.color', label: 'Цвет эффекта анимации', keywords: ['анимация', 'цвет'], run: (c) => ap.setColor(c ?? '') },
  { id: 'anim.dir', label: 'Сторона анимации', run: (v) => { const n = Number(v); if (n > 0) ap.setDirection(n); } },
  { id: 'anim.trigger', label: 'Триггер анимации', keywords: ['анимация', 'триггер', 'по щелчку на объект'], run: (v) => ap.setTrigger(Number(v) || undefined) },
  { id: 'anim.build', label: 'Анимация по абзацам', keywords: ['анимация', 'абзацы', 'по пунктам'], run: (v) => ap.setBuild(v === 'para') },
  { id: 'anim.iterate', label: 'Анимировать текст по буквам или словам', keywords: ['анимация', 'по буквам', 'по словам'], run: (v) => ap.setIterate(v ?? 'all') },
  { id: 'anim.smooth', label: 'Сглаживание анимации', run: (v) => ap.setSmooth(v ?? 'none') },
  { id: 'anim.repeat', label: 'Повторение анимации', run: (v) => { const n = Number(v); if (n) ap.setRepeat(n); } },
  { id: 'anim.autoRev', label: 'Анимация в обратном порядке', run: (v) => ap.setAutoRev(v === '1') },
  { id: 'anim.rewind', label: 'Перемотка анимации назад', run: (v) => ap.setRewind(v === '1') },
  ...ap.PRESETS.map((p, i) => ({ id: `anim.set.${i}`, label: p.name, keywords: ['анимация', ap.CLASS_NAME[p.cls].toLowerCase()], run: () => ap.applyPreset(p) })),
  ...ap.PRESETS.map((p, i) => ({ id: `anim.add.${i}`, label: `${ap.CLASS_NAME[p.cls]}: ${p.name}`, keywords: ['анимация', 'добавить'], run: () => ap.applyPreset(p, true) })),
  ...TRANSITION_COMMANDS,
  { id: 'view.spelling', label: 'Проверка орфографии', keywords: ['орфография', 'ошибки', 'правописание', 'подчёркивание'], checked: () => proofEnabled(), run: () => { toggleSpelling(view()); refreshRibbon(); } },
  { id: 'review.dictionary', label: 'Словарь…', keywords: ['словарь', 'орфография', 'фамилия', 'не подчёркивать', 'исключения'], run: () => dialog(dictContent) },
  { id: 'view.punctuation', label: 'Проверить запятые и ошибки…', keywords: ['запятые', 'пунктуация', 'грамматика', 'проверка текста', 'модуль'], run: () => { void openCheck('Проверяются надпись, которую вы сейчас правите, и заметки этого слайда.'); } },
  { id: 'view.theme', label: 'Тема оформления', keywords: ['theme', 'тема', 'оформление', 'сезон', 'гирлянда'], run: () => themeDialog() },
  { id: 'view.zoomIn', label: 'Увеличить', run: () => { zoom = Math.min(4, (zoom === 'fit' ? scale : zoom) * 1.2); renderCanvas(); } },
  { id: 'view.zoomOut', label: 'Уменьшить', run: () => { zoom = Math.max(0.1, (zoom === 'fit' ? scale : zoom) / 1.2); renderCanvas(); } },
  { id: 'view.fit', label: 'По размеру окна', run: () => { zoom = 'fit'; renderCanvas(); } },
);

const secs = (ms: number): string => `${(ms / 1000).toLocaleString('ru-RU')} с`;

const TABS: RibbonTab[] = [
  { id: 'home', label: 'Главная', groups: [
    { name: 'Буфер обмена', items: [{ type: 'split', command: 'edit.paste', icon: 'clipboard_paste', label: 'Вставить', large: true }, { type: 'small', command: 'edit.cut', icon: 'cut' }, { type: 'small', command: 'edit.copy', icon: 'copy' }, { type: 'small', command: 'format.painter', icon: 'paint_brush' }] },
    { name: 'Слайды', items: [{ type: 'large', command: 'slide.new', icon: 'slide_add', label: 'Создать слайд' }, { type: 'small', command: 'slide.duplicate', icon: 'slide_dup' }, { type: 'small', command: 'slide.delete', icon: 'delete' }, { type: 'small', command: 'slide.up', icon: 'up' }, { type: 'small', command: 'slide.down', icon: 'down' }] },
    // Три ряда расставляет slides.css: название и размер; начертание; цвета, очистка, регистр, окно «Шрифт» (ADR-040).
    { name: 'Шрифт', items: [
      { type: 'select', command: 'format.fontName', options: FONTS, width: 140 }, { type: 'select', command: 'format.fontSize', options: FONT_SIZES, width: 56 },
      { type: 'small', command: 'format.sizeUp', icon: 'font_increase' }, { type: 'small', command: 'format.sizeDown', icon: 'font_decrease' },
      { type: 'small', command: 'format.bold', icon: 'text_bold' }, { type: 'small', command: 'format.italic', icon: 'text_italic' }, { type: 'small', command: 'format.underline', icon: 'text_underline' }, { type: 'small', command: 'format.strike', icon: 'text_strike' },
      { type: 'small', command: 'format.superscript', icon: 'text_sup' }, { type: 'small', command: 'format.subscript', icon: 'text_sub' },
      { type: 'color', command: 'format.highlight', icon: 'highlight', kind: 'fill' }, { type: 'color', command: 'format.fontColor', icon: 'text_color', kind: 'font' },
      { type: 'small', command: 'format.clear', icon: 'clear_format' }, { type: 'small', command: 'format.caseMenu', icon: 'text_change_case' }, { type: 'small', command: 'format.fontDialog', icon: 'text_font' },
    ] },
    { name: 'Абзац', items: [{ type: 'small', command: 'para.bullets', icon: 'bullets' }, { type: 'small', command: 'para.numbers', icon: 'numbers' }, { type: 'small', command: 'para.align.l', icon: 'text_align_left' }, { type: 'small', command: 'para.align.ctr', icon: 'text_align_center' }, { type: 'small', command: 'para.align.r', icon: 'text_align_right' }, { type: 'small', command: 'para.align.just', icon: 'text_align_justify' }] },
    { name: 'Рисование', items: [{ type: 'split', command: 'insert.shape', icon: 'shapes' }, { type: 'color', command: 'format.fill', icon: 'paint_bucket', kind: 'fill' }, { type: 'small', command: 'arrange.front', icon: 'arrange_front' }, { type: 'small', command: 'arrange.back', icon: 'arrange_back' }] },
  ] },
  { id: 'insert', label: 'Вставка', groups: [
    { name: 'Слайды', items: [{ type: 'large', command: 'slide.new', icon: 'slide_add', label: 'Создать слайд' }] },
    { name: 'Таблицы', items: [{ type: 'large', command: 'insert.table', icon: 'table', label: 'Таблица' }] },
    { name: 'Изображения', items: [{ type: 'large', command: 'insert.picture', icon: 'image', label: 'Рисунок' }] },
    { name: 'Иллюстрации', items: [{ type: 'split', command: 'insert.shape', icon: 'shapes' }] },
    { name: 'Текст', items: [{ type: 'large', command: 'insert.text', icon: 'text_box', label: 'Надпись' }] },
  ] },
  TRANSITION_TAB,
  { id: 'anim', label: 'Анимация', groups: [
    { name: 'Просмотр', items: [{ type: 'large', command: 'anim.preview', icon: 'play', label: 'Просмотр' }] },
    { name: 'Эффект', items: ap.CLASS_ORDER.map((cls) => ({ type: 'menu' as const, icon: `anim_${cls}`, label: ap.CLASS_NAME[cls], items: ap.PRESETS.map((p, i) => ({ p, i })).filter((x) => x.p.cls === cls).map(({ p, i }) => ({ command: `anim.set.${i}`, label: p.name })) })) },
    { name: 'Параметры', items: [{ type: 'select', command: 'anim.color', options: [['#F28C28', 'Мандариновый'], ['#C00000', 'Красный'], ['#FFC000', 'Жёлтый'], ['#00B050', 'Зелёный'], ['#0070C0', 'Синий'], ['#7030A0', 'Фиолетовый'], ['#000000', 'Чёрный'], ['#FFFFFF', 'Белый']].map(([value, label]) => ({ value, label })), width: 140 }, { type: 'select', command: 'anim.dir', options: ap.DIRS.map((d) => ({ value: String(d.value), label: d.label })), width: 140 }, { type: 'select', command: 'anim.build', options: [{ value: 'all', label: 'Весь объект' }, { value: 'para', label: 'По абзацам' }], width: 140 }, { type: 'select', command: 'anim.trigger', options: [{ value: '0', label: 'Без триггера' }], width: 140 }] },
    { name: 'Время показа', items: [
      { type: 'select', command: 'anim.start', options: (['click', 'with', 'after'] as const).map((v) => ({ value: v, label: ap.START_NAME[v] })), width: 140 },
      { type: 'select', command: 'anim.dur', options: [0, 250, 500, 750, 1000, 1500, 2000, 3000, 5000].map((v) => ({ value: String(v), label: `Длит. ${secs(v)}` })), width: 140 },
      { type: 'select', command: 'anim.delay', options: [0, 250, 500, 1000, 2000, 3000].map((v) => ({ value: String(v), label: `Задержка ${secs(v)}` })), width: 140 },
    ] },
    { name: 'Повторение и сглаживание', items: [
      { type: 'select', command: 'anim.iterate', options: [{ value: 'all', label: 'Текст целиком' }, { value: 'wd', label: 'По словам' }, { value: 'lt', label: 'По буквам' }], width: 140 },
      { type: 'select', command: 'anim.smooth', options: [{ value: 'none', label: 'Без сглаживания' }, { value: 'in', label: 'Мягкое начало' }, { value: 'out', label: 'Мягкое окончание' }, { value: 'both', label: 'Мягко с обеих сторон' }], width: 140 },
      { type: 'select', command: 'anim.repeat', options: [{ value: '1', label: 'Без повтора' }, ...[2, 3, 4, 5, 10].map((n) => ({ value: String(n), label: `Повторов: ${n}` })), { value: '-1', label: 'До конца слайда' }], width: 140 },
      { type: 'select', command: 'anim.autoRev', options: [{ value: '0', label: 'Только вперёд' }, { value: '1', label: 'И в обратном порядке' }], width: 140 },
      { type: 'select', command: 'anim.rewind', options: [{ value: '0', label: 'Оставить как есть' }, { value: '1', label: 'Перемотать назад' }], width: 140 },
    ] },
    { name: 'Порядок', items: [{ type: 'small', command: 'anim.up', icon: 'up' }, { type: 'small', command: 'anim.down', icon: 'down' }, { type: 'small', command: 'anim.remove', icon: 'delete' }] },
    { name: 'Расширенная анимация', items: [
      { type: 'menu', icon: 'anim', label: 'Добавить', items: ap.PRESETS.map((p, i) => ({ command: `anim.add.${i}`, label: `${ap.CLASS_NAME[p.cls]}: ${p.name}` })) },
      { type: 'large', command: 'anim.pane', icon: 'anim_pane', label: 'Область анимации' },
    ] },
  ] },
  { id: 'show', label: 'Слайд-шоу', groups: [
    { name: 'Начать слайд-шоу', items: [{ type: 'large', command: 'show.start', icon: 'play', label: 'С начала' }, { type: 'large', command: 'show.current', icon: 'slide_text', label: 'С текущего слайда' }] },
    { name: 'Мониторы', items: [{ type: 'large', command: 'show.presenter', icon: 'presenter', label: 'Режим докладчика' }] },
  ] },
  { id: 'format', label: 'Формат объекта', context: { color: 'var(--accent)', when: () => sel.size > 0 && !editing }, groups: [
    { name: 'Расстановка', items: [
      { type: 'menu', icon: 'align_middle', label: 'Выровнять', items: [...(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map((m) => ({ command: `arrange.align.${m}`, label: { left: 'По левому краю', center: 'По центру', right: 'По правому краю', top: 'По верхнему краю', middle: 'По середине', bottom: 'По нижнему краю' }[m] })), { command: 'arrange.distributeX', label: 'Распределить по горизонтали' }, { command: 'arrange.distributeY', label: 'Распределить по вертикали' }, { command: 'arrange.sameW', label: 'Одинаковая ширина' }, { command: 'arrange.sameH', label: 'Одинаковая высота' }] },
    ] },
    { name: 'Стили фигуры', items: [{ type: 'large', command: 'format.shape', icon: 'paint_brush', label: 'Формат фигуры' }, { type: 'color', command: 'format.fill', icon: 'paint_bucket', kind: 'fill' }] },
    { name: 'Размер', items: [{ type: 'large', command: 'format.crop', icon: 'crop', label: 'Обрезка' }, { type: 'large', command: 'format.size', icon: 'size', label: 'Размер и положение' }] },
    { name: 'Поворот', items: [{ type: 'large', command: 'format.rotateLeft', icon: 'rot_left', label: 'Влево 90°' }, { type: 'large', command: 'format.rotateRight', icon: 'rot_right', label: 'Вправо 90°' }, { type: 'large', command: 'format.flipH', icon: 'flip_h', label: 'Отразить по горизонтали' }, { type: 'large', command: 'format.flipV', icon: 'flip_v', label: 'Отразить по вертикали' }] },
  ] },
  { id: 'view', label: 'Вид', groups: [
    { name: 'Правописание', items: [{ type: 'large', command: 'view.spelling', icon: 'checkmark', label: 'Орфография' }, { type: 'large', command: 'view.punctuation', icon: 'checkmark', label: 'Запятые' }, { type: 'large', command: 'review.dictionary', icon: 'book_open', label: 'Словарь' }] },
    { name: 'Масштаб', items: [{ type: 'large', command: 'view.fit', icon: 'zoom_fit', label: 'По размеру окна' }] },
    { name: 'Оформление', items: [{ type: 'large', command: 'view.theme', icon: 'paint_brush', label: 'Тема' }] },
    { name: 'Экспорт', items: [{ type: 'large', command: 'file.print', icon: 'pdf', label: 'Печать и PDF' }] },
  ] },
];

/** Точки пути выбранного эффекта — на слайде, пока открыта область анимации. */
function drawPath(): void {
  canvas.querySelector('.path-edit')?.remove();
  const row = ap.selectedRow(), o = single();
  if (!ap.paneOpen() || !row || row.fx.cls !== 'path' || !row.fx.path || !o || o.id !== row.fx.id) return;
  const k = scale / EMU_PER_PX;
  drawPathEditor(canvas, row.fx.path, [(o.x + o.w / 2) * k, (o.y + o.h / 2) * k], [pres.w * k, pres.h * k], (path) => ap.setPath(path));
}

let refreshRibbonToggles: () => void = () => {};
function refreshRibbon(): void {
  refreshRibbonToggles();
  const v = view();
  const o = sel.size === 1 ? findObj([...sel][0]) : undefined;
  let font: string | null = null, size: number | null = null;
  if (v) ({ font, size } = currentStyle(v));
  const first = o?.text?.paras.flatMap((p) => p.runs)[0];
  font ??= first?.font ?? o?.text?.defFont ?? null;
  size ??= first?.size ?? o?.text?.defSize ?? null;
  const setSel = (cmd: string, value: string | null) => {
    const s = document.querySelector<HTMLSelectElement>(`select[data-command="${cmd}"]`);
    if (!s || value == null) return;
    if (![...s.options].some((x) => x.value === value)) s.add(new Option(value, value));
    s.value = value;
  };
  renderShapePane();
  // Анимация: область и значения полей вкладки по выбранному эффекту.
  ap.renderPane();
  drawPath();
  const av = ap.currentValues();
  const setAnim = (cmd: string, value: string | null, label?: (v: string) => string) => {
    const s = document.querySelector<HTMLSelectElement>(`select[data-command="${cmd}"]`);
    if (!s || value == null) return;
    if (![...s.options].some((x) => x.value === value)) s.add(new Option(label ? label(value) : value, value));
    s.value = value;
  };
  const st = ap.currentSettings();
  for (const k of ['smooth', 'repeat', 'autoRev', 'rewind'] as const) {
    setAnim(`anim.${k}`, st?.[k] ?? null, (v) => (k === 'repeat' ? `Повторов: ${v}` : v));
    document.querySelector<HTMLSelectElement>(`select[data-command="anim.${k}"]`)?.toggleAttribute('disabled', !st);
  }
  const trig = ap.currentTrigger();
  const trigSel = document.querySelector<HTMLSelectElement>('select[data-command="anim.trigger"]');
  if (trigSel) {
    trigSel.replaceChildren(new Option('Без триггера', '0'), ...slide().objs.map((x) => new Option(`По щелчку: ${x.name ?? `объект ${x.id}`}`, String(x.id))));
    trigSel.value = trig ?? '0';
    trigSel.disabled = trig == null;
  }
  const iter = ap.currentIterate();
  setAnim('anim.iterate', iter);
  document.querySelector<HTMLSelectElement>('select[data-command="anim.iterate"]')?.toggleAttribute('disabled', !iter);
  const build = ap.currentBuild();
  setAnim('anim.build', build);
  document.querySelector<HTMLSelectElement>('select[data-command="anim.build"]')?.toggleAttribute('disabled', !build);
  setAnim('anim.start', av?.start ?? null);
  setAnim('anim.dur', av?.dur ?? null, (v) => `Длит. ${secs(Number(v))}`);
  setAnim('anim.delay', av?.delay ?? null, (v) => `Задержка ${secs(Number(v))}`);
  const dirs = ap.currentDirs();
  const dirSel = document.querySelector<HTMLSelectElement>('select[data-command="anim.dir"]');
  if (dirSel && dirs.length) dirSel.replaceChildren(...dirs.map((d) => new Option(d.label, String(d.value))));
  setAnim('anim.dir', av?.dir || null);
  // Цветовым эффектам сторона не нужна: вместо неё показываем цвет.
  const color = ap.currentColor();
  setAnim('anim.color', color);
  for (const [cmd, show] of [['anim.color', !!color], ['anim.dir', !color]] as const) {
    const s = document.querySelector<HTMLElement>(`select[data-command="${cmd}"]`);
    if (s) s.style.display = show ? '' : 'none';
  }
  for (const c of ['anim.start', 'anim.dur', 'anim.delay', 'anim.dir']) document.querySelector<HTMLSelectElement>(`select[data-command="${c}"]`)?.toggleAttribute('disabled', !av || (c === 'anim.dir' && !av.dir));
  refreshContextTabs();
  refreshTransitionTab();
  setSel('format.fontName', font);
  setSel('format.fontSize', size != null ? String(Math.round(size * 10) / 10) : null);
}

initPainter(() => refreshRibbon(), (t) => toast(t));
initWhatsNew(WHATS_NEW);

initShapePanel({
  objs: () => {
    const flat = (o: Obj): Obj[] => (o.kind === 'group' ? (o.children ?? []).flatMap(flat) : [o]);
    return editing ? [] : slide().objs.filter((o) => sel.has(o.id)).flatMap(flat);
  },
  top: () => (editing ? [] : slide().objs.filter((o) => sel.has(o.id))),
  edit: (fn) => edit(fn),
});
ap.initAnimPanel({
  pres: () => pres,
  slide: () => slide(),
  selection: () => [...sel],
  selectObj: (id) => { sel.clear(); sel.add(id); drawSelection(); },
  paragraphs: (id) => findObj(id)?.text?.paras.flatMap((p, i) => (p.runs.some((r) => r.text) ? [i] : [])) ?? [],
  objName: (id) => { const o = findObj(id); return o?.name ?? (o?.kind === 'pic' ? `Рисунок ${id}` : o?.kind === 'table' ? `Таблица ${id}` : o?.kind === 'text' ? `Надпись ${id}` : `Объект ${id}`); },
  edit: (fn) => edit(fn),
  canvasSlide: () => { const el = canvas.querySelector<HTMLElement>(':scope > .slide'); return el ? { el, w: pres.w / EMU_PER_PX, h: pres.h / EMU_PER_PX } : null; },
  redraw: () => renderAll(),
  refreshUi: () => refreshRibbon(),
  toast: (t) => toast(t),
});
initTransitionTab({ pres: () => pres, index: () => cur, edit: (fn) => edit(fn), canvas: () => canvas, toast: (t) => toast(t) });
refreshRibbonToggles = renderRibbon($('tabs'), $('ribbon'), () => showFileMenu('info'), TABS, { app: 'slides' });
onRibbonDrawn(() => { refreshRibbon(); attachFontPicker({ recentKey: 'ens-slides.recentFonts' }); });
document.addEventListener('selectionchange', () => { if (editing) refreshRibbon(); });

$('qa-save').innerHTML = icon('save', 20);
$('qa-undo').innerHTML = icon('arrow_undo', 20);
$('qa-redo').innerHTML = icon('arrow_redo', 20);
$('qa-show').innerHTML = icon('play', 20) || '▶';
$('qa-save').onclick = () => run('file.save');
$('qa-undo').onclick = () => run('edit.undo');
$('qa-redo').onclick = () => run('edit.redo');
$('qa-show').onclick = () => run('show.start');
$('zoom-in').onclick = () => run('view.zoomIn');
$('zoom-out').onclick = () => run('view.zoomOut');
$('zoom-val').onclick = () => run('view.fit');

// Поиск команд (Alt+Q).
const search = $('search') as HTMLInputElement;
search.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = search.value.trim();
  const best = allCommands().map((c) => ({ c, s: Math.max(matchScore(q, c.label), ...(c.keywords ?? []).map((k) => matchScore(q, k))) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0];
  if (best) { search.value = ''; search.blur(); best.c.run(); }
});
register({ id: 'ui.search', label: 'Поиск команд', keys: ['Alt+KeyQ'], run: () => search.focus() });

// Перетаскивание презентации (.pptx, .ppt, .odp) или рисунка в окно.
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  if (/\.(pptx|odp|ppt|pps|pot)$/i.test(f.name)) void confirmDiscard().then(async (ok) => { if (ok) openBytes(new Uint8Array(await f.arrayBuffer()), f.name); });
  else if (f.type.startsWith('image/')) insertPictureFile(f);
});

// ---------- запуск ----------

installProblemReport({ app: 'ENS-Slides', version: APP_VERSION, extra: () => ({ zoom: document.getElementById('zoom-val')?.textContent }) });
initAppWindow();
bindThemeUi(dialog, (text) => toast(text));
initThemes();
await loadFonts();
// Шрифт догрузился — высоты строк таблиц считаются заново.
document.fonts.addEventListener('loadingdone', () => renderAll());
installInputMenu();
// В показе слайдов масштаб не меняется, но и окно браузера не масштабируется.
installZoom({ step: (d) => { if (!show) run(d > 0 ? 'view.zoomIn' : 'view.zoomOut'); }, reset: () => { if (!show) { zoom = 'fit'; renderCanvas(); } } });
initContextMenu({
  pickObject: (id) => { if (editing) finishEditing(); if (!sel.has(id)) { sel.clear(); sel.add(id); drawSelection(); renderStatus(); } },
  pickSlide: (i) => { if (i !== cur) goSlide(i); },
  editObject: (id) => beginEditing(id, false),
  canEdit: (id) => { const o = findObj(id); return !!o && canHaveText(o); },
  spelling: (x, y) => spellMenu(view(), x, y),
});
initSpelling(view);
initFileMenu({
  info: () => ({ title: baseName(file.name), path: file.path ?? '', dirty, slides: pres.slides.length }),
  isDesktop: platform.isDesktop,
  openPath: (path) => void openByPath(path),
});
boltApply();
renderAll();
new ResizeObserver(() => { if (zoom === 'fit') renderCanvas(); }).observe(stage);
// Заставка с логотипом: не мешает работе (закрывается сама или по нажатию). В автотестах (WebDriver) только с ?splash=1.
if (!navigator.webdriver || new URLSearchParams(location.search).has('splash')) void showStartupSplash(slidesLogo, { durationMs: (slidesLogo.durationMs ?? 3000) + 600 });
if (desktop.isLocal) {
  void desktop.start({
    id: () => docId, name: () => baseName(file.name), path: () => file.path, modified: () => file.modified, dirty: () => dirty,
    bytes: () => exportPptx(pres),
    openPath: async (path) => {
      try { const info = await inspectFile(path); openBytes(await readFile(path), info.name, path, info.modified_ms); }
      catch (err) { alertDialog('Не удалось открыть файл', `${String(err)}`); }
    },
    restored: (bytes, title) => { const { pres: p } = importPptx(bytes, title); load(p, `${title}.pptx`); dirty = true; desktop.touch(); renderStatus(); },
    notice: (text, actions) => showNotice(text, actions.map((a) => ({ label: a.label, run: () => { hideNotice(); a.run(); } }))),
  });
} else void offerRecovery();
if (platform.isTauri) {
  void platform.startupFile().then(async (path) => {
    if (!path) return;
    try { const info = await inspectFile(path); openBytes(await readFile(path), info.name, path, info.modified_ms); } catch (err) { alertDialog('Не удалось открыть файл', String(err)); }
  });
}

// Для автоматических проверок (Playwright).
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).ens = {
    pres: () => pres, misspelled: misspelledWords, cur: () => cur, sel: () => [...sel], importPptx, importOdp, importPpt, openBytes, exportPptx, load, run, editing: () => editing?.id ?? null,
    isDirty: () => dirty, undoDepth: () => undoStack.length, goSlide, renderObj,
  };
}
