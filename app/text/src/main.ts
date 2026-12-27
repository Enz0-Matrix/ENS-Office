// ENS-Text: текстовый редактор ENS-Office. Лента, команды, файлы, восстановление.

import '../../shared/src/styles.css';
import './text.css';
import './icons';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import { unzipSync, zipSync } from 'fflate';
import { redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import {
  addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, isInTable, mergeCells, splitCell,
} from 'prosemirror-tables';
import { DOMParser as PMDOMParser, type Node as PMNode } from 'prosemirror-model';
import { register, run, handleKey } from '../../shared/src/commands';
import { FONT_SIZES, FONTS, lastColor, onRibbonDrawn, refreshContextTabs, renderRibbon, type RibbonTab } from '../../shared/src/ribbon';
import { showStartupSplash, busyOverlay, type BusyOverlay } from '../../shared/src/splash';
import { textLogo } from './logo';
import { fontStack, loadFonts, OFFICE_FONTS } from '../../shared/src/fonts';
import { ICONS } from '../../shared/src/icons';
import { APP_VERSION } from './version';
import { closeWhatsNew, initWhatsNew, parseNotes, showWhatsNew, type WhatsNewConfig } from '../../shared/src/whats-new';
import { boltApply } from '../../shared/src/bolt';
import { configureEggs, maybeConfetti } from '../../shared/src/eggs';
import { boltTextPlugin } from './bolt-text';
import { trackPlugin } from './track';
import { schema } from './schema';
import {
  clearFormatting, createState, insertField, currentLevel, currentStyle, fmtActive, findKey, findStep, indent, insertImage, insertPageBreak, insertColumnBreak, insertTable, linkAt,
  listKind, markActive, paraAttr, replaceAll, replaceMatch, setLink, setParaAttrs, setStyle, setTextStyle, toggle, toggleList, toggles,
} from './editor';
import { A4, exportDocx, importDocx, newMeta, type DocMeta, type HfDoc, type PageSetup } from './docx';
import { clearRecovery, listRecovery, saveRecovery, type RecoveryRecord } from './recovery';
import * as desktop from './desktop';
import { isMobile } from '../../shared/src/mobile';
import * as V from './versions';
import { askNamedVersion, fmtWhen, openHistory, type HistoryHost } from './history-ui';
import { saveSettings, settings } from '../../shared/src/settings';
import { osUserName } from '../../shared/src/platform';
import { installInputMenu } from '../../shared/src/input-menu';
import { openCheck } from '../../shared/src/proof/check-ui';
import { initSpelling, misspelledWords, proofEnabled, proofView, spellAttributes, toggleSpelling } from './spelling';
import { installProblemReport } from '../../shared/src/problem-report';
import { copyText, readText } from '../../shared/src/platform';
import { dialog, el, setRestoreFocus, toast } from './ui';
import { runMacro } from './macro/run';
import { openMacros } from './macro/ui';
import { openSecurity, setDocumentMacros } from './macro/document';
import { projectModules } from './macro/vbaproject';
import { initPolicy } from '../../shared/src/macro/policy';
import { initPainter, painterOn, togglePainter } from './painter';
import { deadlineDialog, nameDialog, sumDialog } from './russian-ui';
import { dateRu } from './russian';
import { mergeDialog } from './merge-ui';
import { brokenXrefs, refreshXrefPages, setXrefPages, setXrefWarning, xrefDialog, xrefPlugin } from './xref';

import { chartDialog, iconsDialog, schemeDialog as diagramSchemeDialog, shapeDialog, shapeFormatDialog, imageFxDialog, editDiagram, videoDialog } from './graphics';
import { mathDialog, mathPlugin, symbolsDialog } from './symbols-ui';
import {
  alignCells, applyLook, cellMarginsDialog, currentLook, cycleDirection, DEFAULT_LOOK, pen, penPlugin, repeatHeaderOn, selectPart,
  setAutofit, setRepeatHeader, sortDialog, TABLE_STYLES, toTextDialog, type Look,
} from './table-design';
import { biblioViews, numbering, refreshBiblio, setBiblioResize, formatSource } from './biblio';
import { insertBiblio, sourcesDialog } from './biblio-ui';
import { outlineOpen, renderOutline, sections, toggleOutline } from './outline';
import { addComment, closeComments, deleteThread, gotoThread, listThreads, openComments, panelOpen, renderComments, threadAt } from './comments';
import { gotoNote, insertNote, listNotes, renderNote } from './footnotes';
import { findFigureList, insertFigureList, findToc, insertToc, refreshTocs, setPageResolver, tocViews } from './toc';
import { captionDialog } from './captions-ui';
import { listCaptions } from './captions';
import { bookmarkDialog } from './bookmarks-ui';
import { gotoBookmark, isHidden, listBookmarks } from './bookmarks';
import { compareDialog, compareSides, goRevision, resolveAll, resolveOne, REV_VIEW_LABEL, type RevView } from './compare-ui';
import { listRevisions } from './compare';
import { compatDialog } from './compat-ui';
import { readabilityDialog } from './readability-ui';
import { anonymizeDialog } from './anonymize-ui';
import { saveTemplateDialog, templatesDialog, type TemplateHost } from './templates-ui';
import { journalDialog, wizardDialog } from './forms-ui';
import { initThemes, themeDialog } from './themes-ui';
import { checkDialog, formatSearchDialog, renderInspector, toggleInspector } from './inspector-ui';
import type { CheckHost } from './checks';
import { applyScheme, continueList, convertManual, currentStart, setListStart } from './listtools';
import { PRESETS, presetOf, type Scheme } from './numbering';
import { schemeDialog } from './lists-ui';
import { describe as describeTypo, liveQuotes, typograph } from './typograph';
import { focusKey, jumpFlag, listFlags, toggleFlag } from './editor';
import { openStylesGallery } from './styles-gallery';
import { openAny } from './import';
import { applyHeadingStyles } from './heading-styles';
import { exporterFor, exportLosses, FORMAT_INFO, type ExportFormat } from './export';
import { chooseSaveFormat } from './export/save-as-ui';
import { fontDialog } from './font-dialog';
import './export/odt';
import './export/rtf';
import { allCommands, matchScore } from '../../shared/src/commands';
import { PX, geometry, layout, pageBoxes, pageCount, pagination, paginationControl, disablePagination, replan, stats as pagStats, type PageBox } from './pagination';
import { sectionAt, sectionsOf, sectionsSig } from './sections';
import { placeFloats, type Float } from './floats';
import { frameViews } from './frameview';
import { createSaveReminder } from '../../shared/src/save-reminder';
import { initTableMove, updateTableMove } from './table-move';
import { hideContextMenu, initContextMenu } from './contextmenu';
import { tabsPlugin, tabShifts, setTabStep } from './tabs';
import { hiddenMarksOn, hiddenMarksPlugin, setHiddenMarks } from './marks';
import { BUILTIN_WORDS, addWords, dictPlugin, removeWord, userWords } from './dict';
import { initFileMenu, rememberFile, showFileMenu } from './backstage-ui';
import { attachFontPicker, missingFonts, missingFontsText } from '../../shared/src/font-picker';
import { formulasPlugin } from './table-formulas';
import { isSpreadsheetHtml, parseSpreadsheetHtml, parseTsv, tableNode, type PastedTable } from './paste-special';
import { guessTotals, readXlsx } from './xlsx-import';
import { changeCase, type CaseMode } from './textcase';
import { popMenu } from './popmenu';
import { builtInTemplates } from './templates';
import { initRuler, rulerPreviewPlugin, rulerVisible, setRulerVisible, updateRuler } from './ruler';
import { bordersDialog, clearFill, setCellsAttr, equalColumns, equalRows, fitTable, setTableWrap, setValign, tableAt, tableDialog as tablePropsDialog } from './tables-ui';
import {
  addCaption, alignImage, arrangeImage, clearCrop, deleteImage, flipImage, rotateImage, saveImageFile, fitImageWidth, imageDialog, initImageTools, radiusDialog, insertTextBox, isCropMode, replaceImage, resetImageSize,
  scaleImage, selectFrame, selectNextImage, selectedImage as imgSelected, setCropMode, updateOverlay,
} from './images-ui';
import { hfFor, measureHf, openHfEditor, renderHf, setHf, type HfKind, type HfSession } from './hf';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- состояние документа

let meta: DocMeta = newMeta();
// Та же формула, что metaKey() ниже (она объявлена позже): иначе новый документ сразу считается изменённым.
let savedMeta = JSON.stringify(meta.page) + JSON.stringify(meta.defaults) + JSON.stringify(meta.hf) + JSON.stringify([!!meta.hyphenate, meta.watermark ?? '', !!meta.trackChanges]);
let docName = 'Документ1';
let savedDoc: PMNode = schema.nodes.doc.createAndFill()!;
const docId = `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let zoom = 1;
/** Открытый для правки колонтитул (если есть). Команды форматирования действуют на него, а не на основной текст. */
let hfSession: HfSession | null = null;

function emptyDoc(): PMNode {
  return schema.nodes.doc.createAndFill()!;
}

const metaKey = () => JSON.stringify(meta.page) + JSON.stringify(meta.defaults) + JSON.stringify(meta.hf) + JSON.stringify([!!meta.hyphenate, meta.watermark ?? '', !!meta.trackChanges]);
const isDirty = () => !view.state.doc.eq(savedDoc) || metaKey() !== savedMeta;


// ---------------------------------------------------------------- версии, журнал, защита от потерь

/** История версий и журнал изменений: хранятся в самом файле (customXml), в снимке восстановления и здесь. */
let hist: V.History = V.emptyHistory();
let histRev = 0;
let histCache = { rev: -1, text: '' };
let osUser = '';
void osUserName().then((n) => { osUser = n; });
const me = () => settings.userName.trim() || osUser || 'Пользователь';
let lastSnapDoc: PMNode | null = null;
let lastVersionAt = Date.now();
let dirtySince = 0;
const saveReminder = createSaveReminder({
  minutes: () => settings.saveReminderMinutes,
  isDirty: () => isDirty(),
  dirtySince: () => dirtySince,
  noticeBusy: () => !$('notice').hidden,
  showNotice: (text, actions) => showNotice(text, actions),
  hideNotice: () => hideNotice(),
  save: () => run('file.save'),
});
let lastSavedAt = 0;

const histText = (): string => {
  if (histCache.rev !== histRev) histCache = { rev: histRev, text: V.serialize(hist) };
  return histCache.text;
};

/** Записать версию (если содержимое изменилось с последней). Та же версия получает новый вид (автоверсия → сохранение, именная). */
function snap(kind: V.VersionKind, label = ''): V.Version | null {
  const hash = V.docHash(view.state.doc, meta);
  const last = hist.versions[hist.versions.length - 1];
  if (last && last.hash === hash) {
    if (kind === 'named' || kind === 'save') {
      last.kind = kind === 'save' && last.kind === 'named' ? 'named' : kind;
      last.t = Date.now();
      last.u = me();
      if (label) last.label = label;
      histRev++;
      return last;
    }
    return null;
  }
  const v = V.addVersion(hist, view.state.doc, meta, { u: me(), kind, label });
  lastSnapDoc = view.state.doc;
  lastVersionAt = Date.now();
  V.trim(hist);
  histRev++;
  return v;
}

let saveToken: { versions: V.Version[]; log: V.LogEntry[] } | null = null;

/** Собирает docx для записи на диск: версия «Сохранение», запись в журнале, история внутри файла. Проверяет файл чтением. */
function buildDocx(name: string, docm = false): Uint8Array {
  const plain = exportDocx(view.state.doc, meta, name);
  const back = importDocx(plain); // проверка: только что собранный файл должен читаться
  const hash = V.docHash(back.doc, back.meta);
  saveToken = { versions: hist.versions.map((v) => ({ ...v })), log: [...hist.log] };
  const prevBase = hist.versions[hist.versions.length - 1];
  const v = snap('save') ?? hist.versions[hist.versions.length - 1];
  const idx = hist.versions.indexOf(v);
  const base = hist.versions[idx - 1] ?? (prevBase !== v ? prevBase : undefined);
  const ch = V.summarize(hist, base?.blocks ?? [], v.blocks, base?.words ?? 0, v.words);
  if (base && JSON.stringify(base.meta) !== JSON.stringify(v.meta)) ch.notes.push('изменены параметры страницы или колонтитулы');
  const last = hist.log[hist.log.length - 1];
  const changed = ch.added || ch.removed || ch.changed || ch.notes.length;
  if (changed || !last) V.addLog(hist, { u: me(), t: Date.now(), app: `ENS-Text ${APP_VERSION}`, kind: 'save', ch, h: hash });
  else { last.h = hash; last.t = Date.now(); }
  histRev++;
  return exportDocx(view.state.doc, meta, name, histText(), docm);
}

/** Запись на диск не удалась: версия и запись журнала «Сохранение» не должны остаться. */
function rollbackSave(): void {
  if (!saveToken) return;
  hist.versions = saveToken.versions;
  hist.log = saveToken.log;
  V.collect(hist);
  saveToken = null;
  histRev++;
}

/** Файл записан: отметка «когда сохранено», «последнее открытие» для вопроса «что изменилось». */
function afterSaved(key: string): void {
  // Пасхалка: первый сохранённый документ на 100+ страниц — конфетти (один раз навсегда).
  maybeConfetti(pageCount(view), 100);
  saveToken = null;
  lastSavedAt = Date.now();
  dirtySince = 0;
  markOpened(key);
}

function markOpened(key: string): void {
  if (!key) return;
  rememberFile(key);
  const all = { ...settings.lastOpened, [key]: Date.now() };
  const keys = Object.keys(all).sort((a, b) => all[b] - all[a]).slice(0, 200);
  settings.lastOpened = Object.fromEntries(keys.map((k) => [k, all[k]]));
  saveSettings();
}

/** Открыт файл: прочитать историю, заметить правку в другой программе, предложить показать, что изменилось. */
function adoptHistory(raw: string, info: { key: string; mtime?: number }): { text: string; buttons: { label: string; run: () => void }[] } | null {
  hist = V.parse(raw);
  histRev++;
  lastSnapDoc = view.state.doc;
  const hash = V.docHash(view.state.doc, meta);
  const last = hist.log[hist.log.length - 1];
  const since = settings.lastOpened[info.key] ?? 0;
  markOpened(info.key);
  let outside: V.Version | null = null;
  if (last && last.h !== hash) {
    const prev = hist.versions[hist.versions.length - 1];
    outside = snap('outside', 'Состояние файла при открытии') ?? null;
    const ch = V.summarize(hist, prev?.blocks ?? [], outside?.blocks ?? [], prev?.words ?? 0, outside?.words ?? 0);
    V.addLog(hist, { u: 'неизвестно', t: info.mtime ?? Date.now(), app: 'другая программа', kind: 'outside', ch, h: hash });
  } else if (!hist.versions.length) {
    snap('open', 'Версия при первом открытии');
  }
  const fresh = hist.log.filter((e) => e.kind === 'save' && e.t > since && e.u !== me());
  if (outside) {
    return {
      text: 'Файл менялся в другой программе после последнего сохранения в ENS-Text. Прежняя версия сохранена в истории.',
      buttons: [{ label: 'Что изменилось', run: () => showHistory('versions', outside!.id, 'previous') }],
    };
  }
  if (since && fresh.length) {
    const who = [...new Set(fresh.map((e) => e.u))].join(', ');
    const base = [...hist.versions].reverse().find((v) => v.t <= since) ?? hist.versions[0];
    return {
      text: `С вашего прошлого открытия документ сохраняли: ${who} (${fresh.length}).`,
      buttons: [{ label: 'Что изменилось', run: () => showHistory('versions', base?.id) }],
    };
  }
  return null;
}

function showHistory(tab: 'versions' | 'disk' = 'versions', select?: string, against?: 'current' | 'previous'): void {
  openHistory(historyHost, tab, select, against);
}

const historyHost: HistoryHost = {
  history: () => hist,
  doc: () => view.state.doc,
  meta: () => meta,
  user: me,
  docName: () => docName,
  saveNamed(label) { snap('named', label); updateUi(); },
  restore(v) {
    snap('before', `Перед возвратом к версии от ${fmtWhen(v.t)}`);
    const d = V.versionDoc(hist, v);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, d.content));
    const vm = V.versionMeta(v);
    meta.page = vm.page;
    meta.defaults = vm.defaults;
    meta.hf = vm.hf;
    hfPx = { header: measureHf(meta.hf, meta.page, 'header'), footer: measureHf(meta.hf, meta.page, 'footer') };
    applyPage();
    replan(view);
    updateUi();
    toast('Документ возвращён к выбранной версии. Отменить можно Ctrl+Z.');
  },
  revert(range, nodes) {
    snap('before', 'Перед возвратом фрагмента');
    const doc = view.state.doc;
    const offs: number[] = [];
    doc.forEach((_n, off) => offs.push(off));
    const at = (i: number) => (i >= offs.length ? doc.content.size : offs[i]);
    const insert = nodes.length || range[1] < doc.childCount || range[0] > 0 ? nodes : [schema.nodes.paragraph.create()];
    view.dispatch(view.state.tr.replaceWith(at(range[0]), at(range[1]), insert));
  },
  openCopy: (path) => { void desktop.openCopy(path); },
  compare: (v) => openCompare(v.id),
};

setInterval(() => {
  // Автоверсия: раз в N минут, если с последней версии документ менялся.
  if (view.state.doc !== lastSnapDoc && isDirty() && Date.now() - lastVersionAt >= Math.max(1, settings.autosaveMinutes) * 60_000) { snap('auto'); updateUi(); }
  saveReminder.tick();
  updateSavedStatus();
}, 20_000);

function updateSavedStatus(): void {
  const el2 = $('status-saved');
  if (isDirty()) {
    const m = dirtySince ? Math.floor((Date.now() - dirtySince) / 60_000) : 0;
    el2.textContent = m >= 1 ? `Не сохранено ${m} мин` : 'Есть несохранённые изменения';
    el2.className = m >= Math.max(1, settings.saveReminderMinutes || 10) ? 'warn' : '';
  } else {
    el2.textContent = lastSavedAt ? `Сохранено в ${new Date(lastSavedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '';
    el2.className = '';
  }
}

// ---------------------------------------------------------------- страница

/** Измеренная высота колонтитулов, px: если они выше поля страницы, текст начинается ниже (как в Word). */
let hfPx = { header: 0, footer: 0 };

/** Страница с учётом колонтитулов: top и bottom — где на самом деле начинается и кончается текст. */
function effOf(p: PageSetup): PageSetup {
  const hf = meta.hf;
  return {
    ...p,
    top: hfPx.header ? Math.max(p.top, hf.headerDist + hfPx.header / PX) : p.top,
    bottom: hfPx.footer ? Math.max(p.bottom, hf.footerDist + hfPx.footer / PX) : p.bottom,
  };
}

const effPage = (): PageSetup => effOf(meta.page);

/** Раздел, в котором стоит курсор, и его параметры страницы. */
const curSection = () => sectionAt(sectionsOf(view.state.doc, meta.page), view.state.selection.from);
const curPage = (): PageSetup => curSection().page;

/** Колонтитулы изменились: перемерить; если поля текста сдвинулись — пересчитать страницы. */
function refreshHf(): void {
  const before = JSON.stringify([effPage().top, effPage().bottom]);
  hfPx = { header: measureHf(meta.hf, meta.page, 'header'), footer: measureHf(meta.hf, meta.page, 'footer') };
  if (before !== JSON.stringify([effPage().top, effPage().bottom])) {
    applyPage();
    replan(view);
  } else {
    paintHf();
  }
}

function applyPage(): void {
  setTabStep(meta.tabStep);
  const p = meta.page;
  const e = effPage();
  const sheet = $('sheet');
  // Разделы с разными размерами: лист на экране по самой широкой странице, у блоков свои боковые поля (см. pagination.ts).
  const secs = sectionsOf(view.state.doc, meta.page);
  lastSecSig = sectionsSig(secs);
  sheet.style.width = `${Math.max(...secs.map((x) => x.page.w))}pt`;
  if (secs.length > 1) {
    const first = effOf(secs[0].page), lastE = effOf(secs[secs.length - 1].page);
    view.dom.style.padding = `${first.top}pt 0 ${lastE.bottom}pt 0`;
  } else view.dom.style.padding = `${e.top}pt ${e.right}pt ${e.bottom}pt ${e.left}pt`;
  // Перенос слов: браузер расставляет переносы по словарю языка (lang="ru" у текста).
  view.dom.classList.toggle('hyphenate', !!meta.hyphenate);
  // Расстояние от края листа до текста: им ограничен выступ первой строки (schema.ts, paraStyle).
  view.dom.style.setProperty('--pl', `${secs.length > 1 ? 0 : e.left}pt`);
  drawPapers(pageCount(view));
  const d = meta.defaults;
  const root = document.documentElement.style;
  root.setProperty('--doc-font', fontStack(d.font));
  root.setProperty('--doc-size', `${d.size}pt`);
  root.setProperty('--doc-line', d.line === 1 ? 'normal' : String((d.line * 1.15).toFixed(3)));
  root.setProperty('--doc-after', `${d.after}pt`);
  root.setProperty('--doc-before', `${d.before}pt`);
  applyHeadingStyles(view.dom as HTMLElement, meta.headingStyles);
  // Печать идёт по нашей вёрстке: поля уже внутри страницы, поэтому у листа бумаги полей нет.
  let st = document.getElementById('print-page') as HTMLStyleElement | null;
  if (!st) { st = document.createElement('style'); st.id = 'print-page'; document.head.append(st); }
  st.textContent = `@page { size: ${p.w}pt ${p.h}pt; margin: 0; }`;
}

/** Листы-подложки: по одному на страницу; положение, ширина и высота — как у расчёта разрывов (у разделов они разные). */
function drawPapers(pages: number, boxes: PageBox[] = pageBoxes(view)): void {
  // Страницы перестроены — ссылки «с. N» могли сдвинуться (после отрисовки, вне текущей транзакции).
  setTimeout(() => refreshXrefPages(view), 0);
  // Страницы перестроены — номера страниц в оглавлении могли сдвинуться (после отрисовки, вне транзакции).
  scheduleTocRefresh();
  const g = geometry(effPage());
  const list: PageBox[] = boxes.length === pages ? boxes
    : Array.from({ length: pages }, (_, i) => ({ top: i * g.P, H: g.H, W: meta.page.w * PX, page: meta.page, eff: effPage() }));
  const pageW = Math.max(...list.map((b) => b.W));
  // Листы рядами: подложка шире листа, текст (поток) остаётся шириной в лист у левого края.
  const sheetW = layout.perRow > 1 ? Math.max(...list.map((b) => (b.left ?? 0) + pageW)) : pageW;
  $('sheet').style.width = `${sheetW}px`;
  view.dom.style.width = layout.perRow > 1 ? `${pageW}px` : '';
  const papers = $('papers');
  const wm = meta.watermark?.trim() ?? '';
  const sig = `${layout.gap}|${sheetW}|${wm}|${list.map((b) => `${Math.round(b.left ?? 0)}:${Math.round(b.top)}:${b.W}:${b.H}:${b.cols?.sep ? `${b.cols.x.join('/')}:${b.sepH}:${b.sepTop ?? 0}:${b.eff.top}:${b.sepLeft ?? b.page.left}` : ''}:${b.notes ? JSON.stringify(b.notes) : ''}`).join(',')}`;
  if (papers.dataset.sig !== sig) {
    papers.replaceChildren(...list.map((b) => {
      const d = document.createElement('div');
      d.className = 'paper';
      d.style.cssText = `top:${b.top}px;height:${b.H}px;left:${(b.left ?? 0) + (pageW - b.W) / 2}px;right:auto;width:${b.W}px`;
      if (b.cols?.sep && b.sepH) {
        // Линия между колонками — посередине промежутка, высотой по самой длинной колонке листа.
        for (let k = 1; k < b.cols.n; k++) {
          const ln = document.createElement('div');
          ln.className = 'col-sep';
          ln.style.cssText = `left:${(b.sepLeft ?? b.page.left) * PX + b.cols.x[k] - b.cols.gap / 2}px;top:${b.eff.top * PX + (b.sepTop ?? 0)}px;height:${b.sepH}px`;
          d.append(ln);
        }
      }
      for (const a of b.notes ?? []) {
        // Сноски внизу страницы: линия-разделитель и тексты по порядку (как в Word).
        const area = document.createElement('div');
        area.className = 'fn-area';
        area.style.cssText = `left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${a.h}px`;
        area.append(Object.assign(document.createElement('div'), { className: 'fn-sep' }), ...a.list.map((n) => renderNote(n.label, n.content)));
        d.append(area);
      }
      if (wm) {
        // Подложка: по центру листа под 45°, размер — по длине надписи и диагонали листа.
        const w = document.createElement('div');
        w.className = 'watermark';
        w.textContent = wm;
        const diag = Math.hypot(b.W, b.H);
        w.style.fontSize = `${Math.max(24, Math.min(160, (diag * 0.62) / Math.max(4, [...wm].length) * 1.6))}px`;
        d.append(w);
      }
      return d;
    }));
    papers.dataset.sig = sig;
  }
  const last = list[list.length - 1];
  const total = last.top + last.H;
  $('sheet').style.minHeight = `${total}px`;
  $('sheet').style.setProperty('--sheet-h', `${total}px`);
  view.dom.style.minHeight = `${total}px`;
  paintHf(pages, list);
  updatePageStatus(pages);
  layoutFloats();
  updateRuler();
}

/** Плавающие рисунки основного текста: положение считается после вёрстки страниц и после каждой правки. */
let floatRaf = 0;
function layoutFloats(): void {
  cancelAnimationFrame(floatRaf);
  floatRaf = requestAnimationFrame(() => {
    const dom = view.dom as HTMLElement;
    const scale = dom.getBoundingClientRect().width / (dom.offsetWidth || 1) || 1;
    // Если у рамок с обтеканием сменились поля, строки вокруг них перераскладываются — страницы считаем заново.
    if (placeFloats({ root: dom, boxes: pageBoxes(view), sheetW: dom.offsetWidth, scale })) replan(view);
    updateOverlay();
  });
}

/** Колонтитулы на листах: свои на каждой странице (номер страницы подставляется). */
function paintHf(pages = pageCount(view), boxes: PageBox[] = pageBoxes(view)): void {
  const papers = $('papers');
  [...papers.children].forEach((paper, i) => {
    const pg = boxes[i]?.page ?? meta.page;
    paper.querySelectorAll('.hf').forEach((e) => e.remove());
    for (const kind of ['header', 'footer'] as const) {
      if (hfSession && hfSession.kind === kind && hfSession.pageIndex === i) continue; // здесь идёт правка
      const e = renderHf(hfFor(meta.hf, kind, i), kind, i + 1, pages);
      if (!e) continue;
      e.style.left = `${pg.left}pt`;
      e.style.right = `${pg.right}pt`;
      if (kind === 'header') e.style.top = `${meta.hf.headerDist}pt`;
      else e.style.bottom = `${meta.hf.footerDist}pt`;
      paper.append(e);
      if (boxes[i] && e.querySelector('img.fl-behind, img.fl-front, .frame-box.fr')) {
        const sc = e.getBoundingClientRect().width / (e.offsetWidth || 1) || 1;
        placeFloats({ root: e, boxes: [], sheetW: 0, scale: sc, fixed: { box: boxes[i], originX: -e.offsetLeft, originY: -e.offsetTop } });
      }
    }
  });
}

/** Страница (с 1), на которой стоит курсор (или позиция pos). */
function currentPage(n = pageCount(view), pos = view.state.selection.head): number {
  try {
    const box = view.dom.getBoundingClientRect();
    const scale = box.width / (view.dom as HTMLElement).offsetWidth || 1;
    const c = view.coordsAtPos(pos);
    const y = (c.top - box.top) / scale + 1;
    const x = (c.left - box.left) / scale + 1;
    const boxes = pageBoxes(view);
    if (boxes.length) { let idx = 0; for (let i = 0; i < boxes.length; i++) if (boxes[i].top <= y && (boxes[i].left ?? 0) <= x) idx = i; return Math.min(n, idx + 1); }
    return Math.min(n, Math.max(1, Math.floor(y / geometry(effPage()).P) + 1));
  } catch {
    return 1; // вид ещё не готов
  }
}

/** «Страница X из N» по положению курсора. */
function updatePageStatus(pages = pageCount(view)): void {
  $('status-page').textContent = `Страница ${currentPage(pages)} из ${pages}`;
}

/** Режим просмотра: обычный, «Одна страница», «Несколько страниц» (листы рядами), «По ширине». */
type ViewMode = 'normal' | 'one' | 'multi' | 'width';
let viewMode: ViewMode = 'normal';

/** Место для листов на экране (без полос прокрутки и отступов), px. */
function deskRoom(): { w: number; h: number } {
  const d = $('desk');
  return { w: Math.max(200, d.clientWidth - 48), h: Math.max(200, d.clientHeight - 32) };
}

/** Сколько листов помещается в ряд при масштабе z (в режиме «Несколько страниц» — не меньше двух). */
function rowFit(z: number): number {
  const b = pageBoxes(view);
  const W = b.length ? Math.max(...b.map((x) => x.W)) : meta.page.w * PX;
  return Math.max(2, Math.floor((deskRoom().w / z + layout.gap) / (W + layout.gap)));
}

function setPerRow(k: number): void {
  if (layout.perRow === k) return;
  layout.perRow = k;
  view.dom.classList.toggle('pg-grid', k > 1);
  replan(view);
}

function setViewMode(mode: ViewMode): void {
  const b = pageBoxes(view);
  const W = b.length ? Math.max(...b.map((x) => x.W)) : meta.page.w * PX;
  const H = b.length ? Math.max(...b.map((x) => x.H)) : meta.page.h * PX;
  const room = deskRoom();
  viewMode = mode;
  if (mode === 'multi') {
    // Как в Word: две страницы рядом целиком; при меньшем масштабе в ряд встаёт больше листов.
    const z = Math.min((room.w - layout.gap) / (2 * W), room.h / H);
    setZoom(z, true);
    setPerRow(rowFit(zoom));
  } else {
    setPerRow(1);
    if (mode === 'one') setZoom(Math.min(room.w / W, room.h / H), true);
    else if (mode === 'width') setZoom(room.w / W, true);
  }
  // Первый лист (при «Одна страница» — текущий) в начале окна.
  requestAnimationFrame(() => scrollToPage(mode === 'one' ? currentPage() - 1 : -1));
  updateUi();
}

// Окно изменило размер: «Одна страница» и «По ширине» вписываются заново, «Несколько страниц» перестраивает ряды.
let fitTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer);
  fitTimer = window.setTimeout(() => {
    if (viewMode === 'multi') setPerRow(rowFit(zoom));
    else if (viewMode === 'one' || viewMode === 'width') setViewMode(viewMode);
  }, 150);
});

/** Прокрутить так, чтобы лист i (-1 — оставить по вертикали) был вверху окна. */
function scrollToPage(i: number): void {
  if (i < 0) return;
  const b = pageBoxes(view)[i];
  if (!b) return;
  const desk = $('desk');
  const sheet = $('sheet').getBoundingClientRect();
  desk.scrollTop += sheet.top + b.top * zoom - desk.getBoundingClientRect().top - 8;
}

function setZoom(z: number, fromMode = false): void {
  // Ручная смена масштаба выключает «Одна страница» и «По ширине»; «Несколько страниц» перестраивает ряды.
  if (!fromMode && viewMode !== 'multi') viewMode = 'normal';
  zoom = Math.min(3, Math.max(0.1, Math.round(z * 100) / 100));
  if (!fromMode && viewMode === 'multi') setPerRow(rowFit(zoom));
  ($('sheet-wrap').style as CSSStyleDeclaration & { zoom: string }).zoom = String(zoom);
  $('zoom-val').textContent = `${Math.round(zoom * 100)}%`;
  updateOverlay();
  updateRuler();
  updateTableMove();
}

// ---------------------------------------------------------------- редактор

let tocTimer = 0;
function scheduleTocRefresh(): void {
  if (tocTimer) return;
  tocTimer = window.setTimeout(() => { tocTimer = 0; refreshTocs(); }, 0);
}

const paginationPlugin = pagination(() => meta.page, effOf, (n, boxes) => drawPapers(n, boxes));
let lastSecSig = '';
let liveQuotesOn = (() => { try { return localStorage.getItem('ens-text.liveQuotes') !== '0'; } catch { return true; } })();
const quotesPlugin = liveQuotes(() => liveQuotesOn);

// Перекрёстные ссылки: номер страницы цели и предупреждение, если цель удалили.
setXrefPages((pos) => currentPage(pageCount(view), Math.min(pos + 1, view.state.doc.content.size)));
setXrefWarning((n) => toast(`Удалена цель перекрёстной ссылки: ссылок без цели — ${n}. Вернуть — Ctrl+Z; список — в окне «Перекрёстная ссылка».`));

setBiblioResize(() => replan(view));
// Оглавление: номер страницы заголовка и перестройка страниц, если оглавление выросло или уменьшилось.
setPageResolver((pos) => currentPage(pageCount(view), Math.min(pos + 1, view.state.doc.content.size)), () => replan(view), () => view.state.doc);

let pendingCaretScroll = false;
let docDirty = false;
/** «Несколько страниц»: показать курсор, прокрутив окно минимально (поле 48 px). */
function revealCaret(): void {
  if (!pendingCaretScroll) return;
  pendingCaretScroll = false;
  const desk = $('desk');
  const r = desk.getBoundingClientRect();
  const c = view.coordsAtPos(view.state.selection.head);
  const margin = 48;
  if (c.top < r.top + margin) desk.scrollTop += c.top - (r.top + margin);
  else if (c.bottom > r.bottom - margin) desk.scrollTop += c.bottom - (r.bottom - margin);
  if (c.left < r.left + margin) desk.scrollLeft += c.left - (r.left + margin);
  else if (c.left > r.right - margin) desk.scrollLeft += c.left - (r.right - margin);
}
paginationControl.onSettled = revealCaret;

/** Режим «Исправления»: признак хранится в документе (meta), автор — имя из параметров. */
const trackingPlugin = trackPlugin({
  enabled: () => !!meta.trackChanges,
  author: () => me(),
  onUntracked: () => toast('Изменение столбцов и ячеек таблицы в исправлениях не отмечается.'),
});

const view = new EditorView($('sheet'), {
  state: createState(emptyDoc(), [trackingPlugin, boltTextPlugin, paginationPlugin, quotesPlugin, rulerPreviewPlugin, tabsPlugin, hiddenMarksPlugin, dictPlugin, formulasPlugin, penPlugin, mathPlugin, xrefPlugin]),
  nodeViews: { ...frameViews, ...biblioViews, ...tocViews },
  editable: () => !hfSession,
  attributes: spellAttributes('Текст документа'),
  // «Несколько страниц»: сразу после правки (Enter) вёрстка рядов ещё не пересчитана, и курсор стоит в «сыром» месте на тысячи
  // пикселей ниже; стандартная прокрутка ProseMirror уносила туда окно (страницы прыгали). Откладываем прокрутку до конца
  // пересчёта страниц и двигаем окно минимально, только если курсор вышел из поля зрения.
  handleScrollToSelection() {
    if (viewMode !== 'multi') return false;
    pendingCaretScroll = true;
    // Без правки текста вёрстка актуальна: прокручиваем сразу. После правки ждём конец пересчёта (запасной срок 600 мс).
    if (!docDirty) revealCaret();
    else window.setTimeout(revealCaret, 600);
    return true;
  },
  dispatchTransaction(tr) {
    const before = view.state;
    docDirty = tr.docChanged;
    view.updateState(before.apply(tr));
    afterChange(tr.docChanged);
  },
  handlePaste(v, event) {
    const cd = event.clipboardData;
    // «Специальная вставка» ждала Ctrl+V: вставляем выбранным способом.
    if (pendingPaste && cd) {
      const mode = pendingPaste;
      pendingPaste = null;
      pasteAs(mode, cd.getData('text/html'), cd.getData('text/plain'));
      return true;
    }
    const files = [...(cd?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { void insertImageFile(files[0]); return true; }
    // Таблица из Excel/Calc: вставляем таблицей, формулы — живыми (пересчитываются).
    const html = cd?.getData('text/html') ?? '';
    if (html && isSpreadsheetHtml(html)) return pasteAs('table', html, cd?.getData('text/plain') ?? '');
    return false;
  },
  handleDrop(v, event) {
    const xlsx = [...(event.dataTransfer?.files ?? [])].find((f) => /\.xlsx$/i.test(f.name));
    if (xlsx) { void insertXlsxFile(xlsx); return true; }
    const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return false;
    void insertImageFile(files[0]);
    return true;
  },
  handleClick(v, pos, event) {
    if (!event.ctrlKey && !event.metaKey) return false;
    const $pos = v.state.doc.resolve(pos);
    // Щелчок у самого начала ссылки: позиция ещё «до» неё, метку берём у знака справа.
    const link = schema.marks.link.isInSet($pos.marks()) ?? schema.marks.link.isInSet($pos.nodeAfter?.marks ?? []);
    if (!link) return false;
    openHref(link.attrs.href as string);
    return true;
  },
});

let statsTimer = 0;
let recoveryTimer = 0;

/** Выделен ли рисунок: лента сама показывает вкладку «Рисунок», а когда рисунок отпущен, возвращается к «Главной». */
let imageTabOn = false;
function syncImageTab(): void {
  const on = !!imgSelected() && !hfSession;
  if (on === imageTabOn) return;
  imageTabOn = on;
  // Вкладка «Формат рисунка» (или «Формат фигуры») открывается сама, если была открыта «Главная»; когда объект отпущен,
  // лента возвращается на прежнюю вкладку сама (ADR-024).
  const active = document.querySelector('#tabs .tab.active')?.textContent;
  const o = imgSelected();
  const id = o && (o.frame || String(o.node.attrs.alt ?? '').startsWith('Фигура')) ? 'shape' : 'picture';
  refreshContextTabs(on && active === 'Главная' ? id : undefined);
}

// Пока нажат Ctrl, ссылки в тексте показывают «руку»: видно, что Ctrl+щелчок откроет ссылку (как в Word).
const ctrlHeld = (e: KeyboardEvent | MouseEvent) => document.body.classList.toggle('ctrl-held', e.ctrlKey || e.metaKey);
document.addEventListener('keydown', ctrlHeld, true);
document.addEventListener('keyup', ctrlHeld, true);
document.addEventListener('mousemove', ctrlHeld, { passive: true });
window.addEventListener('blur', () => document.body.classList.remove('ctrl-held'));

// ---------------------------------------------------------------- регистр и межстрочный интервал

const ribbonButton = (id: string): HTMLElement | null => document.querySelector(`#ribbon [data-command="${id}"]`);

function applyCase(mode: CaseMode): void {
  const v = active();
  const tr = changeCase(v.state, mode);
  if (tr) v.dispatch(tr.scrollIntoView());
  v.focus();
}

function caseMenu(): void {
  const at = ribbonButton('format.caseMenu') ?? { x: 200, y: 120 };
  popMenu(at, [
    { label: 'Как в предложениях.', run: () => applyCase('sentence') },
    { label: 'все строчные', run: () => applyCase('lower') },
    { label: 'ВСЕ ПРОПИСНЫЕ', run: () => applyCase('upper') },
    { label: 'Начинать С Прописных', run: () => applyCase('title') },
    { label: 'иЗМЕНИТЬ рЕГИСТР', run: () => applyCase('toggle') },
    '-',
    { label: 'По кругу', keys: 'Shift+F3', run: () => applyCase('cycle') },
  ], 'case-menu');
}

function lineSpacingMenu(): void {
  const st = active().state;
  const line = paraAttr<number>(st, 'line') ?? meta.defaults.line ?? 1;
  const before = paraAttr<number>(st, 'before') ?? 0, after = paraAttr<number>(st, 'after') ?? meta.defaults.after ?? 0;
  const at = ribbonButton('para.lineMenu') ?? { x: 400, y: 120 };
  popMenu(at, [
    ...[1, 1.15, 1.5, 2, 2.5, 3].map((x) => ({ label: x.toLocaleString('ru-RU', { minimumFractionDigits: 1 }), checked: Math.abs(line - x) < 0.01, run: () => run('para.line', String(x)) })),
    '-',
    before ? { label: 'Удалить интервал перед абзацем', run: () => dispatchCmd(setParaAttrs({ before: 0 })) } : { label: 'Добавить интервал перед абзацем', run: () => dispatchCmd(setParaAttrs({ before: 12 })) },
    after ? { label: 'Удалить интервал после абзаца', run: () => dispatchCmd(setParaAttrs({ after: 0 })) } : { label: 'Добавить интервал после абзаца', run: () => dispatchCmd(setParaAttrs({ after: 8 })) },
  ], 'line-menu');
}

// ---------------------------------------------------------------- специальная вставка и формулы таблиц

type PasteMode = 'keep' | 'text' | 'table' | 'values';
/** Способ, выбранный в «Специальной вставке», пока ждём Ctrl+V (если буфер нельзя прочитать напрямую). */
let pendingPaste: PasteMode | null = null;

/** Вставить содержимое буфера выбранным способом. true — вставлено. */
function pasteAs(mode: PasteMode, html: string, text: string): boolean {
  const v = active();
  if (mode === 'text' || mode === 'keep') {
    if (mode === 'keep' && html) {
      const dom = new DOMParser().parseFromString(html, 'text/html').body;
      const slice = PMDOMParser.fromSchema(schema).parseSlice(dom);
      v.dispatch(v.state.tr.replaceSelection(slice).scrollIntoView());
    } else v.dispatch(v.state.tr.insertText(text).scrollIntoView());
    v.focus();
    return true;
  }
  const t = (html && isSpreadsheetHtml(html) ? parseSpreadsheetHtml(html) : null) ?? parseTsv(text) ?? (html ? parseSpreadsheetHtml(html) : null);
  if (!t) { toast('В буфере нет таблицы: вставьте как текст.'); return false; }
  if (mode === 'values') for (const c of t.rows.flat()) if (c) c.formula = null;
  // Excel отдаёт в буфер только значения: итоговые строку и столбец делаем формулами =SUM(ABOVE)/=SUM(LEFT).
  const guessed = mode === 'table' && !t.withFormulas ? guessTotals(t) : 0;
  insertPastedTable(t);
  toast(guessed
    ? `Excel передаёт через буфер только числа. Итоги (${guessed}) распознаны и стали формулами — пересчитаются. Все формулы как в Excel: Вставка → «Из Excel» (файл .xlsx).`
    : mode === 'table' && t.withFormulas
      ? `Таблица вставлена с формулами (${t.withFormulas}): поменяйте число — итоги пересчитаются. Формула ячейки — правый щелчок → «Формула…».`
      : 'Таблица вставлена значениями. С формулами: Вставка → «Из Excel» (файл .xlsx).');
  return true;
}

function insertPastedTable(t: PastedTable): void {
  const v = active();
  v.dispatch(v.state.tr.replaceSelectionWith(tableNode(schema, t)).scrollIntoView());
  v.focus();
}

/** Таблица из файла .xlsx: формулы из файла, проверенные пересчётом. Несколько листов — выбрать лист. */
async function insertXlsxFile(file: File): Promise<void> {
  let sheets;
  try { sheets = readXlsx(new Uint8Array(await file.arrayBuffer())).filter((x) => x.table.rows.length); }
  catch { toast('Не удалось прочитать файл Excel (.xlsx).'); return; }
  if (!sheets.length) { toast('В книге Excel нет данных.'); return; }
  const put = (sh: (typeof sheets)[number]) => {
    if (sh.table.rows.length * (sh.table.rows[0]?.length ?? 0) > 5000) { toast('Лист слишком большой для таблицы в тексте (больше 5000 ячеек).'); return; }
    insertPastedTable(sh.table);
    const f = sh.table.withFormulas;
    toast(`Таблица «${sh.name}» вставлена${f ? `, формул: ${f} — пересчитываются` : ''}.${sh.dropped ? ` Значениями оставлены ${sh.dropped} (функции или ссылки, которых в тексте нет).` : ''}`);
  };
  if (sheets.length === 1) { put(sheets[0]); return; }
  dialog((box, close) => {
    box.append(
      el('h2', { textContent: 'Какой лист вставить?' }),
      el('div', { class: 'paste-opts' }, ...sheets.map((sh) => el('button', { class: 'sheet-pick', textContent: `${sh.name} — ${sh.table.rows.length}×${sh.table.rows[0]?.length ?? 0}`, onclick: () => { close(); put(sh); } }))),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close })),
    );
  });
}

function pasteSpecialDialog(): void {
  dialog((box, close) => {
    const opts: [PasteMode, string, string][] = [
      ['keep', 'С исходным форматированием', 'Как есть: шрифты, жирный, таблицы, ссылки'],
      ['text', 'Только текст', 'Без оформления, в стиле текущего абзаца'],
      ['table', 'Таблица с формулами', 'Из Excel или ENS-Table: значения и формулы, итоги пересчитываются'],
      ['values', 'Таблица значениями', 'Таблица без формул: только числа и текст'],
    ];
    const radios = opts.map(([v, label, hint], i) => {
      const r = el('input', { type: 'radio', name: 'paste-mode', value: v, checked: i === 0 });
      return el('label', { class: 'paste-opt' }, r, el('span', {}, el('b', { textContent: label }), el('br'), el('small', { textContent: hint })));
    });
    const go = async () => {
      const mode = (box.querySelector<HTMLInputElement>('input[name=paste-mode]:checked')?.value ?? 'keep') as PasteMode;
      close();
      // Сначала пробуем прочитать буфер сами; если окно программы не даёт — ждём Ctrl+V.
      // В Chromium 128 (РЕД ОС 7) read() без разрешения не отклоняется, а ждёт ответа на запрос и может не завершиться:
      // через 600 мс включаем запасной путь (Ctrl+V). Если чтение всё же завершится позже, а Ctrl+V ещё не нажат — вставляем сами.
      let fallback = false;
      const wait = () => {
        pendingPaste = mode;
        fallback = true;
        toast('Нажмите Ctrl+V — вставка выбранным способом.');
        active().focus();
      };
      const timer = setTimeout(wait, 600);
      try {
        const items = await navigator.clipboard.read();
        clearTimeout(timer);
        let html = '', text = '';
        for (const it of items) {
          if (it.types.includes('text/html')) html = await (await it.getType('text/html')).text();
          if (it.types.includes('text/plain')) text = await (await it.getType('text/plain')).text();
        }
        if (!html && !text) throw new Error('пусто');
        if (fallback) { if (pendingPaste !== mode) return; pendingPaste = null; }
        pasteAs(mode, html, text);
      } catch {
        clearTimeout(timer);
        if (!fallback) wait();
      }
    };
    box.append(
      el('h2', { textContent: 'Специальная вставка' }),
      el('div', { class: 'paste-opts' }, ...radios),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Вставить', onclick: () => void go() })),
    );
  });
}

/** «Формула…» для ячейки таблицы, как в Word: =SUM(ABOVE), =A2*B2, =СУММ(B2:B5). Пусто — убрать формулу. */
function formulaDialog(): void {
  const v = active();
  const $f = v.state.selection.$from;
  let d = $f.depth;
  while (d > 0 && $f.node(d).type !== schema.nodes.table_cell && $f.node(d).type !== schema.nodes.table_header) d--;
  if (!d) { toast('Поставьте курсор в ячейку таблицы.'); return; }
  const pos = $f.before(d);
  const cell = $f.node(d);
  dialog((box, close) => {
    const input = el('input', { type: 'text', value: (cell.attrs.formula as string | null) ?? '=SUM(ABOVE)' });
    const go = () => {
      let f = input.value.trim();
      if (f && !f.startsWith('=')) f = `=${f}`;
      close();
      v.dispatch(v.state.tr.setNodeMarkup(pos, undefined, { ...cell.attrs, formula: f || null }));
      v.focus();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(
      el('h2', { textContent: 'Формула' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Формула' }), input),
      el('p', { textContent: 'Как в Word: =SUM(ABOVE) — сумма чисел выше, =SUM(LEFT) — левее, =A2*B2, =СУММ(B2:B5), СРЗНАЧ, МИН, МАКС, ОКРУГЛ. Столбцы — A, B, C…, строки — 1, 2, 3… Пустое поле убирает формулу.' }),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Применить', onclick: go })),
    );
    input.select();
  });
}

/** Открыть адрес ссылки: в оболочке — системной программой, в браузере — новой вкладкой. */
function openHref(href: string): void {
  // Ссылка внутри документа: переход к закладке.
  if (href.startsWith('#')) {
    if (!gotoBookmark(view, href.slice(1))) toast(`Закладки «${href.slice(1)}» в документе нет. Список ссылок без цели — в окне «Закладка».`);
    return;
  }
  if (desktop.isDesktop) {
    desktop.openTarget(href).catch((e) => toast(String((e as Error)?.message ?? e)));
    return;
  }
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
}

function afterChange(docChanged: boolean): void {
  if (docChanged) refreshBiblio();
  renderOutline();
  renderComments();
  if (docChanged) refreshTocs();
  // Меню закрывается только при правке документа: служебные транзакции (пересчёт страниц) его не трогают.
  if (docChanged) hideContextMenu();
  updateUi();
  updateOverlay();
  updateTableMove();
  updateRuler();
  syncImageTab();
  renderInspector(inspectorSource, inspectorActions);
  if (docChanged) {
    layoutFloats();
    // Появился, исчез или изменился раздел: перестроить поля и листы.
    if (sectionsSig(sectionsOf(view.state.doc, meta.page)) !== lastSecSig) queueMicrotask(() => { applyPage(); replan(view); updateUi(); });
    clearTimeout(statsTimer);
    statsTimer = window.setTimeout(updateStats, 250);
    scheduleRecovery();
  } else {
    updateSelStats();
  }
}

const countWords = (text: string): number => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) ?? []).length;
const wordCount = (): number => countWords(view.state.doc.textBetween(0, view.state.doc.content.size, '\n', ' '));

function updateStats(): void {
  const text = view.state.doc.textBetween(0, view.state.doc.content.size, '\n', ' ');
  const words = countWords(text);
  $('status-words').textContent = `Слов: ${words}  ·  Знаков: ${text.replace(/\n/g, '').length}`;
  updateSelStats();
}

function updateSelStats(): void {
  updatePageStatus();
  const { from, to, empty } = view.state.selection;
  if (empty) { $('status-sel').textContent = ''; return; }
  const text = view.state.doc.textBetween(from, to, '\n', ' ');
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) ?? []).length;
  $('status-sel').textContent = `Выделено слов: ${words}  ·  знаков: ${text.replace(/\n/g, '').length}`;
}

// ---------------------------------------------------------------- команды

const active = (): EditorView => hfSession?.view ?? view;

const dispatchCmd = (cmd: (s: EditorState, d?: typeof view.dispatch) => boolean): void => {
  cmd(active().state, active().dispatch);
  active().focus();
};

const ALIGN_LABEL = { left: 'По левому краю', center: 'По центру', right: 'По правому краю', justify: 'По ширине' } as const;
const FORMAT_LABEL: Record<string, string> = {
  bold: 'Полужирный', italic: 'Курсив', underline: 'Подчёркнутый', strike: 'Зачёркнутый', superscript: 'Надстрочный', subscript: 'Подстрочный',
};
const FORMAT_KEYS: Record<string, string[]> = { bold: ['Ctrl+KeyB'], italic: ['Ctrl+KeyI'], underline: ['Ctrl+KeyU'] };

for (const name of Object.keys(toggles)) {
  register({
    id: `format.${name}`, label: FORMAT_LABEL[name], keys: FORMAT_KEYS[name],
    run: () => dispatchCmd(toggle(name)),
    checked: () => markActive(view.state, toggles[name]),
  });
}
register({ id: 'format.superscript', label: 'Надстрочный', keys: ['Ctrl+Shift+Equal'], run: () => dispatchCmd(toggle('superscript')), checked: () => markActive(view.state, toggles.superscript) });
register({ id: 'format.subscript', label: 'Подстрочный', keys: ['Ctrl+Equal'], run: () => dispatchCmd(toggle('subscript')), checked: () => markActive(view.state, toggles.subscript) });

register(
  { id: 'edit.undo', label: 'Отменить', keys: ['Ctrl+KeyZ'], run: () => { undo(active().state, active().dispatch); active().focus(); } },
  { id: 'edit.redo', label: 'Повторить', keys: ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'], run: () => { redo(active().state, active().dispatch); active().focus(); } },
  {
    id: 'clipboard.pasteSpecial', label: 'Специальная вставка…', keywords: ['вставить', 'вставка', 'без форматирования', 'только текст', 'excel', 'таблица', 'формулы'], keys: ['Ctrl+Alt+KeyV'],
    run: () => pasteSpecialDialog(),
  },
  { id: 'table.formula', label: 'Формула в ячейке…', keywords: ['формула', 'сумма', 'итог', 'посчитать', 'sum'], run: () => formulaDialog() },
  {
    id: 'clipboard.paste', label: 'Вставить (Ctrl+V)',
    run: () => {
      active().focus();
      // Chromium 128 (РЕД ОС 7): readText() без разрешения может не завершиться; через 600 мс просим Ctrl+V и поздний ответ не используем (иначе двойная вставка).
      let late = false;
      const hint = () => toast('Браузер не дал доступ к буферу обмена — нажмите Ctrl+V');
      const timer = setTimeout(() => { late = true; hint(); }, 600);
      (desktop.isDesktop ? readText() : navigator.clipboard.readText()).then((t) => {
        clearTimeout(timer);
        if (!late && t) active().dispatch(active().state.tr.insertText(t).scrollIntoView());
      }).catch(() => { clearTimeout(timer); if (!late) hint(); });
    },
  },
  { id: 'clipboard.paste:menu', label: 'Вставить: параметры вставки', run: (v) => {
    const [x, y] = String(v ?? '').split(',').map(Number);
    popMenu({ x: x || 100, y: y || 120 }, [
      { label: 'Вставить', keys: 'Ctrl+V', run: () => run('clipboard.paste') },
      { label: 'Специальная вставка…', keys: 'Ctrl+Alt+V', run: () => run('clipboard.pasteSpecial') },
    ], 'paste-menu');
  } },
  { id: 'tools.macroSecurity', label: 'Безопасность макросов…', keywords: ['макрос', 'vba', 'уровень', 'доверенные', 'центр управления'], run: () => openSecurity() },
  { id: 'tools.macros', label: 'Макросы…', keys: ['Alt+F8'], keywords: ['макрос', 'vba', 'bas', 'автоматизация'], run: () => openMacros({
    currentDoc: () => view.state.doc,
    applySteps: (steps) => { const tr = view.state.tr; for (const s of steps) tr.step(s); view.dispatch(tr.scrollIntoView()); view.focus(); },
    openNew: (doc, name) => void guardUnsaved(() => newFromWizard(doc, newMeta(), name)),
    openBytes: (bytes, name) => openAny(bytes, name).doc,
  }) },
  { id: 'clipboard.cut', label: 'Вырезать (Ctrl+X)', run: () => { active().focus(); document.execCommand('cut'); } },
  { id: 'help.whatsNew', label: 'Что нового', keywords: ['новое', 'изменения', 'версия', 'whats new'], run: () => { showWhatsNew(WHATS_NEW, true); } },
  { id: 'clipboard.copy', label: 'Копировать (Ctrl+C)', run: () => { active().focus(); document.execCommand('copy'); } },
  { id: 'format.painter', label: 'Формат по образцу', keywords: ['painter', 'кисть', 'копировать формат'], checked: () => painterOn(), run: () => togglePainter(active()) },
  { id: 'format.fontDialog', label: 'Шрифт…', keys: ['Ctrl+KeyD'], keywords: ['шрифт', 'эффекты', 'тень', 'контур', 'прописные', 'малые прописные', 'рельеф', 'гравировка', 'видоизменение'], run: () => fontDialog(view) },
  { id: 'format.fontName', label: 'Шрифт', run: (v) => v && dispatchCmd(setTextStyle({ font: v })) },
  { id: 'format.fontSize', label: 'Размер шрифта', run: (v) => v && dispatchCmd(setTextStyle({ size: parseFloat(v) })) },
  { id: 'format.fontColor', label: 'Цвет текста', run: (v) => dispatchCmd(setTextStyle({ color: v || null })) },
  { id: 'format.highlight', label: 'Цвет выделения', run: (v) => dispatchCmd(setTextStyle({ bg: v || null })) },
  { id: 'format.clear', label: 'Очистить форматирование', keys: ['Ctrl+Space'], run: () => dispatchCmd(clearFormatting) },
  { id: 'format.sizeUp', label: 'Увеличить размер шрифта', keys: ['Ctrl+Shift+Period'], run: () => stepSize(1) },
  { id: 'format.sizeDown', label: 'Уменьшить размер шрифта', keys: ['Ctrl+Shift+Comma'], run: () => stepSize(-1) },
);

function stepSize(dir: 1 | -1): void {
  const sizes = FONT_SIZES.map((o) => +o.value);
  const cur = currentStyle(active().state).size ?? meta.defaults.size;
  const next = dir > 0 ? sizes.find((s) => s > cur) : [...sizes].reverse().find((s) => s < cur);
  if (next) dispatchCmd(setTextStyle({ size: next }));
}

for (const a of ['left', 'center', 'right', 'justify'] as const) {
  register({
    id: `align.${a}`, label: ALIGN_LABEL[a], keys: [{ left: 'Ctrl+KeyL', center: 'Ctrl+KeyE', right: 'Ctrl+KeyR', justify: 'Ctrl+KeyJ' }[a]],
    run: () => dispatchCmd(setParaAttrs({ align: a === 'left' ? null : a })),
    checked: () => (paraAttr<string>(active().state, 'align') ?? 'left') === a,
  });
}
register(
  { id: 'list.bullet', label: 'Маркированный список', keys: ['Ctrl+Shift+KeyL'], run: () => dispatchCmd(toggleList(schema.nodes.bullet_list)), checked: () => listKind(active().state) === 'bullet' },
  { id: 'list.ordered', label: 'Нумерованный список', run: () => dispatchCmd(toggleList(schema.nodes.ordered_list)), checked: () => listKind(active().state) === 'ordered' },
  { id: 'indent.inc', label: 'Увеличить отступ', keys: ['Ctrl+KeyM'], run: () => dispatchCmd(indent(1)) },
  { id: 'indent.dec', label: 'Уменьшить отступ', keys: ['Ctrl+Shift+KeyM'], run: () => dispatchCmd(indent(-1)) },
  { id: 'para.line', label: 'Межстрочный интервал', run: (v) => dispatchCmd(setParaAttrs({ line: v && v !== '1' ? parseFloat(v) : null })) },
  { id: 'para.lineMenu', label: 'Интервал между строками и абзацами', keywords: ['межстрочный', 'интервал', 'полуторный', 'двойной', 'перед абзацем', 'после абзаца'], run: () => lineSpacingMenu() },
  { id: 'format.case', label: 'Регистр: следующий вариант', keywords: ['регистр', 'прописные', 'строчные', 'caps', 'капс'], keys: ['Shift+F3'], run: () => applyCase('cycle') },
  { id: 'format.caseMenu', label: 'Регистр', keywords: ['регистр', 'прописные', 'заглавные', 'строчные', 'caps lock', 'капс', 'как в предложении'], run: () => caseMenu() },
  { id: 'format.caseUpper', label: 'Регистр: ВСЕ ПРОПИСНЫЕ', keywords: ['заглавные', 'капс'], run: () => applyCase('upper') },
  { id: 'format.caseLower', label: 'Регистр: все строчные', run: () => applyCase('lower') },
  { id: 'format.caseSentence', label: 'Регистр: Как в предложениях', run: () => applyCase('sentence') },
  { id: 'format.caseTitle', label: 'Регистр: Начинать С Прописных', run: () => applyCase('title') },
  { id: 'format.caseToggle', label: 'Регистр: иЗМЕНИТЬ рЕГИСТР (после Caps Lock)', keywords: ['caps lock', 'инверсия'], run: () => applyCase('toggle') },
  { id: 'para.after', label: 'Интервал после абзаца', run: (v) => dispatchCmd(setParaAttrs({ after: v === '' || v === undefined ? null : parseFloat(v) })) },
  { id: 'styles.gallery', label: 'Галерея стилей', keywords: ['стили', 'стиль', 'заголовок', 'название', 'цитата', 'оформление', 'создать стиль'], run: () => openStylesGallery(active(), document.querySelector<HTMLElement>('#ribbon [data-command="styles.gallery"]')) },
  { id: 'para.style', label: 'Стиль абзаца', run: (v) => dispatchCmd(setStyle(+(v ?? 0))) },
  { id: 'edit.find', label: 'Найти', keys: ['Ctrl+KeyF'], run: () => openFind(false) },
  { id: 'edit.replace', label: 'Заменить', keys: ['Ctrl+KeyH'], run: () => openFind(true) },
  { id: 'insert.table', label: 'Таблица', run: () => tableDialog() },
  { id: 'insert.image', label: 'Рисунок', run: () => $('image-input').click() },
  { id: 'diagram.edit', label: 'Изменить диаграмму или схему…', keywords: ['диаграмма', 'схема', 'изменить', 'данные', 'правка', 'график', 'гистограмма'], run: () => editDiagram(view) },
  { id: 'image.radius', label: 'Скругление углов рисунка…', keywords: ['рисунок', 'скругление', 'углы', 'радиус', 'скруглить'], run: () => radiusDialog() },
  { id: 'image.effects', label: 'Эффекты рисунка (яркость, обрезка по фигуре, рамка, тень)…', keywords: ['рисунок', 'эффекты', 'яркость', 'контраст', 'тень', 'отражение', 'свечение', 'рамка', 'обрезка по фигуре', 'сглаживание'], run: () => imageFxDialog(view) },
  { id: 'shape.format', label: 'Формат фигуры (заливка, контур, тень)…', keywords: ['фигура', 'заливка', 'контур', 'тень', 'свечение', 'эффекты', 'прозрачность'], run: () => shapeFormatDialog(view) },
  { id: 'insert.shape', label: 'Фигура…', keywords: ['фигура', 'прямоугольник', 'овал', 'стрелка', 'звезда', 'выноска'], run: () => shapeDialog(view) },
  { id: 'insert.icon', label: 'Значки…', keywords: ['значок', 'иконка', 'пиктограмма'], run: () => iconsDialog(view) },
  { id: 'insert.chart', label: 'Диаграмма…', keywords: ['диаграмма', 'график', 'гистограмма', 'круговая', 'chart'], run: () => chartDialog(view) },
  { id: 'insert.scheme', label: 'Схема (SmartArt)…', keywords: ['схема', 'smartart', 'процесс', 'оргструктура', 'иерархия', 'блок-схема'], run: () => diagramSchemeDialog(view) },
  { id: 'insert.video', label: 'Видео из интернета…', keywords: ['видео', 'ролик', 'youtube', 'rutube', 'ссылка'], run: () => videoDialog(view) },
  { id: 'insert.excel', label: 'Таблица из Excel (.xlsx) с формулами', keywords: ['excel', 'xlsx', 'эксель', 'формулы', 'импорт'], run: () => $('xlsx-input').click() },
  { id: 'insert.link', label: 'Гиперссылка', keys: ['Ctrl+KeyK'], run: () => linkDialog() },
  { id: 'insert.symbol', label: 'Символ…', keywords: ['символ', 'знак', 'спецсимвол', 'рубль', 'градус', 'стрелка', 'кавычки'], run: () => symbolsDialog(view) },
  { id: 'insert.equation', label: 'Формула…', keywords: ['формула', 'уравнение', 'дробь', 'корень', 'степень', 'latex', 'математика'], keys: ['Alt+Equal'], run: () => mathDialog(view) },
  { id: 'biblio.sources', label: 'Источники и ссылка на источник…', keywords: ['литература', 'источник', 'библиография', 'гост 7.0.100', 'ссылка', 'цитата', 'список литературы'], keys: ['Ctrl+Alt+KeyL'], run: () => sourcesDialog(view) },
  { id: 'biblio.insert', label: 'Список литературы', keywords: ['список литературы', 'библиография', 'источники', 'гост'], run: () => insertBiblio(view) },
  { id: 'insert.footnote', label: 'Вставить сноску', keywords: ['сноска', 'footnote', 'примечание внизу страницы'], keys: ['Ctrl+Alt+KeyF'], run: () => insertNote(view, false) },
  { id: 'insert.endnote', label: 'Вставить концевую сноску', keywords: ['концевая сноска', 'endnote', 'примечание в конце'], keys: ['Ctrl+Alt+KeyD'], run: () => insertNote(view, true) },
  { id: 'note.next', label: 'Следующая сноска', keywords: ['сноска', 'перейти'], run: () => { if (!gotoNote(view, 1)) toast('Сносок нет.'); } },
  {
    id: 'insert.figures', label: 'Список иллюстраций (рисунков, таблиц)', keywords: ['список иллюстраций', 'перечень рисунков', 'перечень таблиц', 'список рисунков'],
    run: (v) => {
      if (!v) return;
      const have = findFigureList(view.state.doc, v);
      if (have) { view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, have.pos)).scrollIntoView()); toast('Такой список уже есть — он обновляется сам.'); }
      else view.dispatch(insertFigureList(view.state, v));
      setSelect('insert.figures', '');
      view.focus();
    },
  },
  {
    id: 'insert.toc', label: 'Оглавление', keywords: ['оглавление', 'содержание', 'toc', 'заголовки', 'номера страниц'],
    run: (v) => {
      const levels = Number(v) || 3;
      const have = findToc(view.state.doc);
      // Оглавление уже есть: меняем число уровней и показываем его, второе не вставляем.
      if (have) { const tr = view.state.tr.setNodeMarkup(have.pos, undefined, { levels: Number(v) || have.node.attrs.levels }); view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, have.pos)).scrollIntoView()); }
      else view.dispatch(insertToc(view.state, levels));
      setSelect('insert.toc', '');
      view.focus();
    },
  },
  { id: 'insert.caption', label: 'Вставить название (подпись)…', keywords: ['подпись', 'название', 'рисунок', 'таблица', 'формула', 'нумерация', 'seq', 'caption'], run: () => captionDialog(view) },
  { id: 'insert.xref', label: 'Перекрёстная ссылка…', keywords: ['перекрёстная ссылка', 'см. рисунок', 'ссылка на таблицу', 'ссылка на раздел', 'ref'], run: () => xrefDialog(view) },
  { id: 'insert.bookmark', label: 'Закладка…', keywords: ['закладка', 'bookmark', 'якорь', 'перейти', 'метка места'], keys: ['Ctrl+Shift+F5'], run: () => bookmarkDialog(view) },
  { id: 'insert.sumWords', label: 'Сумма прописью', keywords: ['сумма', 'рубли', 'копейки', 'число словами'], run: () => sumDialog(active) },
  { id: 'insert.nameCases', label: 'ФИО и должность по падежам', keywords: ['склонение', 'падеж', 'фио', 'должность', 'кому'], run: () => nameDialog(active) },
  { id: 'insert.deadline', label: 'Срок в рабочих днях', keywords: ['срок', 'рабочие дни', 'календарь', 'праздники', 'дедлайн'], run: () => deadlineDialog(active) },
  { id: 'insert.dateRu', label: 'Дата «29» октября 2026 г.', keywords: ['дата', 'сегодня'], run: () => { const v = active(); v.dispatch(v.state.tr.insertText(dateRu(new Date())).scrollIntoView()); v.focus(); } },
  { id: 'insert.sectionBreak', label: 'Разрыв раздела (со следующей страницы)', keywords: ['раздел', 'ориентация', 'альбомная', 'книжная', 'страница'], run: () => insertSectionBreak() },
  { id: 'insert.sectionContinuous', label: 'Разрыв раздела (на текущей странице)', keywords: ['раздел', 'колонки', 'текущая страница', 'непрерывный'], run: () => insertSectionBreak(true) },
  { id: 'insert.pageBreak', label: 'Разрыв страницы', run: () => dispatchCmd(insertPageBreak) },
  { id: 'insert.columnBreak', label: 'Разрыв колонки', keywords: ['колонка', 'столбец текста', 'следующая колонка'], keys: ['Ctrl+Shift+Enter'], run: () => dispatchCmd(insertColumnBreak) },
  { id: 'layout.columns', label: 'Колонки', keywords: ['колонки', 'две колонки', 'три колонки', 'газетные колонки', 'столбцы текста'], run: () => columnsMenu() },
  { id: 'layout.columnsDialog', label: 'Другие колонки…', keywords: ['колонки', 'ширина колонок', 'промежуток', 'разделитель'], run: () => columnsDialog() },
  { id: 'table.rowBefore', label: 'Вставить строку выше', run: () => dispatchCmd(addRowBefore) },
  { id: 'table.rowAfter', label: 'Вставить строку ниже', run: () => dispatchCmd(addRowAfter) },
  { id: 'table.colBefore', label: 'Вставить столбец слева', run: () => dispatchCmd(addColumnBefore) },
  { id: 'table.colAfter', label: 'Вставить столбец справа', run: () => dispatchCmd(addColumnAfter) },
  { id: 'table.delRow', label: 'Удалить строку', run: () => dispatchCmd(deleteRow) },
  { id: 'table.delCol', label: 'Удалить столбец', run: () => dispatchCmd(deleteColumn) },
  { id: 'table.delete', label: 'Удалить таблицу', run: () => dispatchCmd(deleteTable) },
  { id: 'table.merge', label: 'Объединить ячейки', run: () => dispatchCmd(mergeCells) },
  { id: 'table.split', label: 'Разделить ячейку', run: () => dispatchCmd(splitCell) },
  { id: 'table.borders', label: 'Границы таблицы', run: () => toggleBorders() },
  { id: 'table.borderDialog', label: 'Границы и заливка…', keywords: ['таблица', 'границы', 'заливка', 'линии', 'цвет ячейки'], run: () => bordersDialog(() => view) },
  { id: 'table.props', label: 'Свойства таблицы…', keywords: ['таблица', 'ширина столбцов', 'высота строки', 'положение таблицы'], run: () => tablePropsDialog(() => view, () => (curPage().w - curPage().left - curPage().right) * PX) },
  { id: 'table.equalCols', label: 'Выровнять ширину столбцов', keywords: ['таблица', 'столбцы'], run: () => equalColumns(view) },
  { id: 'table.equalRows', label: 'Выровнять высоту строк', keywords: ['таблица', 'строки'], run: () => equalRows(view) },
  { id: 'table.fit', label: 'Таблица по ширине текста', keywords: ['таблица', 'по ширине'], run: () => fitTable(view, (curPage().w - curPage().left - curPage().right) * PX) },
  { id: 'table.valign', label: 'Выравнивание в ячейке по вертикали', keywords: ['таблица', 'ячейка', 'вверху', 'по центру', 'внизу'], run: (v) => { if (v) setValign(view, v); setSelect('table.valign', ''); view.focus(); } },
  { id: 'table.wrap', label: 'Положение таблицы: в тексте / обтекание', keywords: ['таблица', 'обтекание', 'плавающая', 'справа', 'слева'], run: (v) => { if (v) setTableWrap(view, v as 'inline' | 'left' | 'right'); setSelect('table.wrap', ''); view.focus(); } },
  { id: 'table.fillClear', label: 'Убрать заливку ячеек', keywords: ['таблица', 'заливка'], run: () => clearFill(view) },
  // Конструктор таблиц
  {
    id: 'table.style', label: 'Стиль таблицы', keywords: ['таблица', 'стиль', 'оформление', 'чередование', 'заголовок'],
    run: (v) => { if (v) { const look = { ...(currentLook(view.state) ?? DEFAULT_LOOK), style: v }; const tr = applyLook(view.state, look); if (tr) view.dispatch(tr); } setSelect('table.style', ''); view.focus(); },
  },
  ...(['header', 'total', 'banded', 'firstCol'] as const).map((k) => ({
    id: `table.look.${k}`,
    label: { header: 'Строка заголовка', total: 'Строка итогов', banded: 'Чередование строк', firstCol: 'Первый столбец' }[k],
    keywords: ['таблица', 'стиль', 'параметры стиля'],
    checked: () => !!currentLook(view.state)?.[k],
    run: () => { const cur: Look = currentLook(view.state) ?? { ...DEFAULT_LOOK, style: 'grid', header: false, banded: false }; const tr = applyLook(view.state, { ...cur, [k]: !cur[k] }); if (tr) view.dispatch(tr); view.focus(); },
  })),
  { id: 'table.shade', label: 'Заливка ячеек', keywords: ['таблица', 'заливка', 'цвет ячейки'], run: (v) => { setCellsAttr(view, 'cells', 'background', v || null); view.focus(); } },
  { id: 'table.penDraw', label: 'Нарисовать границы (перо)', keywords: ['таблица', 'перо', 'рисовать', 'граница', 'раскраска границ'], checked: () => pen.mode === 'draw', run: () => { pen.mode = pen.mode === 'draw' ? 'off' : 'draw'; view.dispatch(view.state.tr); updateUi(); if (pen.mode === 'draw') toast('Щёлкайте по границам ячеек — они рисуются выбранным пером. Esc или кнопка — выход.'); } },
  { id: 'table.penErase', label: 'Ластик границ', keywords: ['таблица', 'ластик', 'стереть', 'граница'], checked: () => pen.mode === 'erase', run: () => { pen.mode = pen.mode === 'erase' ? 'off' : 'erase'; view.dispatch(view.state.tr); updateUi(); if (pen.mode === 'erase') toast('Щёлкайте по границам — они стираются. Esc или кнопка — выход.'); } },
  { id: 'table.penStyle', label: 'Тип линии пера', run: (v) => { if (v) { const [s2, w] = v.split(':'); pen.s = s2 as typeof pen.s; pen.w = Number(w); } } },
  { id: 'table.penColor', label: 'Цвет пера', run: (v) => { if (v) pen.c = v; } },
  { id: 'table.grid', label: 'Отобразить сетку', keywords: ['таблица', 'сетка', 'невидимые границы'], checked: () => !document.documentElement.hasAttribute('data-hide-grid'), run: () => { document.documentElement.toggleAttribute('data-hide-grid'); updateUi(); } },
  // Макет
  { id: 'table.selCell', label: 'Выделить ячейку', keywords: ['таблица', 'выделить'], run: () => { selectPart(view, 'cell'); view.focus(); } },
  { id: 'table.selRow', label: 'Выделить строку', keywords: ['таблица', 'выделить'], run: () => { selectPart(view, 'row'); view.focus(); } },
  { id: 'table.selCol', label: 'Выделить столбец', keywords: ['таблица', 'выделить'], run: () => { selectPart(view, 'col'); view.focus(); } },
  { id: 'table.selAll', label: 'Выделить таблицу', keywords: ['таблица', 'выделить'], run: () => { selectPart(view, 'table'); view.focus(); } },
  { id: 'table.cellAlign', label: 'Выравнивание в ячейке', keywords: ['таблица', 'выравнивание', 'по центру'], run: (v) => { if (v) { const [h, va] = v.split('-') as ['left' | 'center' | 'right', 'top' | 'middle' | 'bottom']; const tr = alignCells(view.state, h, va); if (tr) view.dispatch(tr); } setSelect('table.cellAlign', ''); view.focus(); } },
  { id: 'table.textDir', label: 'Направление текста', keywords: ['таблица', 'направление', 'повернуть текст', 'вертикально'], run: () => { const tr = cycleDirection(view.state); if (tr) view.dispatch(tr); view.focus(); } },
  { id: 'table.margins', label: 'Поля ячеек…', keywords: ['таблица', 'поля ячейки', 'отступы'], run: () => cellMarginsDialog(view) },
  { id: 'table.sort', label: 'Сортировка…', keywords: ['таблица', 'сортировка', 'упорядочить', 'по алфавиту'], run: () => sortDialog(view) },
  { id: 'table.repeatHeader', label: 'Повторять строку заголовка', keywords: ['таблица', 'заголовок', 'на каждой странице', 'шапка'], checked: () => repeatHeaderOn(view.state), run: () => { const tr = setRepeatHeader(view.state); if (tr) view.dispatch(tr); view.focus(); } },
  { id: 'table.toText', label: 'Преобразовать в текст…', keywords: ['таблица', 'в текст', 'преобразовать'], run: () => toTextDialog(view) },
  { id: 'table.autofit', label: 'Автоподбор', keywords: ['таблица', 'автоподбор', 'по содержимому', 'по ширине окна', 'фиксированная'], run: (v) => {
    if (v === 'window') fitTable(view, (curPage().w - curPage().left - curPage().right) * PX);
    else if (v === 'content' || v === 'fixed') { const tr = setAutofit(view.state, v); if (tr) view.dispatch(tr); }
    setSelect('table.autofit', ''); view.focus();
  } },
  { id: 'view.marks', label: 'Отобразить все знаки', keywords: ['скрытые символы', 'непечатаемые', 'знаки абзаца', 'пробелы', 'табуляция', '¶'], keys: ['Ctrl+Shift+Digit8'], checked: () => hiddenMarksOn(view.state), run: () => { setHiddenMarks(view, !hiddenMarksOn(view.state)); updateUi(); view.focus(); } },
  { id: 'view.ruler', label: 'Линейка', keywords: ['линейка', 'поля', 'отступы', 'границы'], checked: () => rulerVisible(), run: () => { setRulerVisible(!rulerVisible()); updateUi(); } },
  { id: 'insert.textbox', label: 'Надпись', keywords: ['надпись', 'текстовое поле', 'рамка', 'врезка'], run: () => insertTextBox() },
  { id: 'frame.select', label: 'Выделить надпись', keywords: ['надпись', 'выделить рамку'], run: () => selectFrame() },
  { id: 'image.format', label: 'Формат рисунка…', keywords: ['рисунок', 'размер', 'обрезка', 'положение', 'описание', 'логотип'], run: () => void imageDialog() },
  { id: 'image.grow', label: 'Рисунок крупнее на 10%', keywords: ['рисунок', 'увеличить'], run: () => scaleImage(1.1) },
  { id: 'image.shrink', label: 'Рисунок мельче на 10%', keywords: ['рисунок', 'уменьшить'], run: () => scaleImage(1 / 1.1) },
  { id: 'image.reset', label: 'Исходный размер рисунка', keywords: ['рисунок', 'сбросить размер'], run: () => void resetImageSize() },
  { id: 'image.fit', label: 'Рисунок по ширине текста', keywords: ['рисунок', 'по ширине', 'вписать'], run: () => fitImageWidth() },
  { id: 'image.crop', label: 'Обрезка рисунка', keywords: ['рисунок', 'обрезка', 'кадрировать'], checked: () => isCropMode(), run: () => setCropMode(!isCropMode()) },
  { id: 'image.cropReset', label: 'Убрать обрезку', keywords: ['рисунок', 'обрезка', 'сбросить'], run: () => clearCrop() },
  { id: 'image.next', label: 'Следующий рисунок', keywords: ['рисунок', 'выбрать', 'перейти'], run: () => selectNextImage() },
  { id: 'image.front', label: 'Рисунок на передний план', keywords: ['рисунок', 'перед текстом'], run: () => arrangeImage(true) },
  { id: 'image.back', label: 'Рисунок на задний план', keywords: ['рисунок', 'за текстом'], run: () => arrangeImage(false) },
  { id: 'image.rotateRight', label: 'Повернуть рисунок на 90° по часовой', keywords: ['рисунок', 'фигура', 'повернуть', 'поворот'], run: () => rotateImage(90) },
  { id: 'image.rotateLeft', label: 'Повернуть рисунок на 90° против часовой', keywords: ['рисунок', 'фигура', 'повернуть', 'поворот'], run: () => rotateImage(-90) },
  { id: 'image.flipH', label: 'Отразить рисунок слева направо', keywords: ['рисунок', 'фигура', 'отразить', 'отражение', 'зеркало'], run: () => flipImage('h') },
  { id: 'image.flipV', label: 'Отразить рисунок сверху вниз', keywords: ['рисунок', 'фигура', 'отразить', 'отражение', 'зеркало'], run: () => flipImage('v') },
  { id: 'image.align', label: 'Выровнять рисунок на странице', keywords: ['рисунок', 'выровнять'], run: (v) => { if (v) alignImage(v); setSelect('image.align', ''); } },
  { id: 'image.alignLeft', label: 'Рисунок: по левому краю страницы', keywords: ['рисунок', 'выровнять', 'слева'], run: () => alignImage('left') },
  { id: 'image.alignCenter', label: 'Рисунок: по центру страницы', keywords: ['рисунок', 'выровнять', 'центр'], run: () => alignImage('center') },
  { id: 'image.alignRight', label: 'Рисунок: по правому краю страницы', keywords: ['рисунок', 'выровнять', 'справа'], run: () => alignImage('right') },
  { id: 'image.alignWidth', label: 'Рисунок: по ширине текста', keywords: ['рисунок', 'выровнять', 'по ширине', 'растянуть'], run: () => fitImageWidth() },
  { id: 'image.alignTop', label: 'Рисунок: вверху страницы', keywords: ['рисунок', 'выровнять', 'вверху'], run: () => alignImage('top') },
  { id: 'image.alignMiddle', label: 'Рисунок: посередине страницы по высоте', keywords: ['рисунок', 'выровнять', 'посередине'], run: () => alignImage('middle') },
  { id: 'image.alignBottom', label: 'Рисунок: внизу страницы', keywords: ['рисунок', 'выровнять', 'внизу'], run: () => alignImage('bottom') },
  { id: 'image.saveAs', label: 'Сохранить как рисунок…', keywords: ['рисунок', 'фигура', 'сохранить', 'файл', 'png', 'jpg', 'экспорт'], run: () => { void saveImageFile(); } },
  { id: 'image.replace', label: 'Заменить рисунок…', keywords: ['рисунок', 'заменить'], run: () => replaceImage() },
  { id: 'image.caption', label: 'Подпись к рисунку', keywords: ['рисунок', 'подпись', 'название'], run: () => addCaption() },
  { id: 'image.delete', label: 'Удалить рисунок', keywords: ['рисунок', 'удалить'], run: () => deleteImage() },
  { id: 'image.wrap', label: 'Обтекание рисунка', keywords: ['рисунок', 'логотип', 'за текстом', 'перед текстом', 'обтекание', 'в тексте'], run: (v) => setImageWrap(v ?? 'inline') },
  { id: 'page.size', label: 'Размер страницы', run: (v) => setPageSize(v ?? 'a4') },
  { id: 'page.orientation', label: 'Ориентация', run: (v) => setOrientation(v === 'landscape') },
  { id: 'page.margins', label: 'Поля', run: (v) => setMargins(v ?? 'normal') },
  { id: 'view.outline', label: 'Структура (область навигации)', keywords: ['структура', 'навигация', 'заголовки', 'главы', 'оглавление', 'переместить главу'], keys: ['Ctrl+Alt+KeyN'], checked: () => outlineOpen(), run: () => { toggleOutline(view); updateUi(); } },
  { id: 'view.zoomIn', label: 'Увеличить масштаб', run: () => setZoom(zoom + 0.1) },
  { id: 'view.zoomOut', label: 'Уменьшить масштаб', run: () => setZoom(zoom - 0.1) },
  { id: 'view.zoomReset', label: 'Масштаб 100%', run: () => setZoom(1) },
  { id: 'view.onePage', label: 'Одна страница', keywords: ['масштаб', 'страница целиком', 'вписать'], checked: () => viewMode === 'one', run: () => setViewMode('one') },
  { id: 'view.multiPage', label: 'Несколько страниц', keywords: ['масштаб', 'страницы рядом', 'две страницы', 'рядами'], checked: () => viewMode === 'multi', run: () => setViewMode('multi') },
  { id: 'view.pageWidth', label: 'По ширине страницы', keywords: ['масштаб', 'по ширине', 'вписать'], checked: () => viewMode === 'width', run: () => setViewMode('width') },
  {
    id: 'list.scheme', label: 'Нумерация пунктов',
    run: (v) => {
      if (!v) return;
      if (v === 'custom') { schemeDialog(currentScheme(), (s) => { dispatchCmd(applyScheme(s)); }); setSelect('list.scheme', ''); return; }
      dispatchCmd(applyScheme(PRESETS.find((p) => p.id === v)?.scheme ?? null));
    },
  },
  { id: 'list.restart', label: 'Начать нумерацию заново', run: () => { if (!setListStart(1)(active().state, active().dispatch)) toast('Поставьте курсор в нумерованный список'); active().focus(); } },
  { id: 'list.startAt', label: 'Начать нумерацию с…', run: () => startAtDialog() },
  { id: 'list.continue', label: 'Продолжить нумерацию предыдущего списка', run: () => { if (!continueList(active().state, active().dispatch)) toast('Выше нет нумерованного списка, который можно продолжить'); active().focus(); } },
  {
    id: 'list.fromManual', label: 'Номера, набранные вручную, в список',
    run: () => {
      snap('before', 'Перед преобразованием ручных номеров в список');
      const n = convertManual(active().state, (tr) => active().dispatch(tr));
      toast(n ? `Преобразовано пунктов: ${n}. Отменить можно Ctrl+Z.` : 'Ручной нумерации не найдено: нужны подряд идущие абзацы вида «1. …», «1.1 …», «а) …».');
      active().focus();
    },
  },
  {
    id: 'typo.apply', label: 'Типограф: кавычки, тире, неразрывные пробелы', keywords: ['типограф', 'кавычки', 'ёлочки', 'тире', 'пробелы', 'typography'],
    run: () => {
      const { tr, report } = typograph(active().state);
      if (report.total) { snap('before', 'Перед типографом'); active().dispatch(tr); }
      toast(describeTypo(report));
      active().focus();
    },
  },
  {
    id: 'typo.live', label: 'Кавычки «ёлочки» при наборе', checked: () => liveQuotesOn,
    run: () => { liveQuotesOn = !liveQuotesOn; try { localStorage.setItem('ens-text.liveQuotes', liveQuotesOn ? '1' : '0'); } catch { /* без памяти браузера */ } updateUi(); },
  },
  { id: 'mark.red', label: 'Метка «проверить» (красная)', keywords: ['метка', 'флажок', 'проверить'], keys: ['Ctrl+Alt+KeyR'], run: () => dispatchCmd(toggleFlag('red')) },
  { id: 'mark.green', label: 'Метка «готово» (зелёная)', keywords: ['метка', 'флажок', 'готово'], keys: ['Ctrl+Alt+KeyG'], run: () => dispatchCmd(toggleFlag('green')) },
  { id: 'mark.next', label: 'К следующей метке', keys: ['Ctrl+Alt+ArrowDown'], run: () => dispatchCmd(jumpFlag(1)) },
  { id: 'mark.prev', label: 'К предыдущей метке', keys: ['Ctrl+Alt+ArrowUp'], run: () => dispatchCmd(jumpFlag(-1)) },
  { id: 'mark.list', label: 'Список меток', run: () => flagsDialog() },
  {
    id: 'view.focusPara', label: 'Фокус абзаца', keywords: ['фокус', 'читать', 'вычитка'], keys: ['Ctrl+Shift+KeyK'],
    checked: () => !!focusKey.getState(view.state),
    run: () => { view.dispatch(view.state.tr.setMeta(focusKey, !focusKey.getState(view.state))); updateUi(); },
  },
  { id: 'review.findFormat', label: 'Поиск по форматированию', keywords: ['найти', 'шрифт', 'размер', 'курсив', 'жирный', 'стиль', 'формат'], run: () => formatSearchDialog(inspectorSource) },
  { id: 'review.mergeCopies', label: 'Объединить копии без сети', keywords: ['слияние', 'конфликт', 'основа', 'коллега', 'копии'], run: () => mergeDialog({ create: (doc, m, name) => { void guardUnsaved(() => { desktop.detach(); newFromWizard(doc, m, name); }); } }) },
  {
    id: 'comment.new', label: 'Создать примечание', keywords: ['примечание', 'комментарий', 'comment', 'рецензирование', 'замечание'], keys: ['Ctrl+Alt+KeyM'],
    run: () => {
      const tr = addComment(view.state, me());
      if (!tr) { toast('Выделите текст, к которому относится примечание.'); return; }
      view.dispatch(tr);
      const id = listThreads(view.state.doc).reduce((m, t) => Math.max(m, t.id), 0);
      openComments(view, me, id);
    },
  },
  { id: 'comment.next', label: 'Следующее примечание', keywords: ['примечание', 'комментарий'], run: () => { if (!gotoThread(view, 1)) toast('Примечаний нет.'); else openComments(view, me); view.focus(); } },
  { id: 'comment.prev', label: 'Предыдущее примечание', keywords: ['примечание', 'комментарий'], run: () => { if (!gotoThread(view, -1)) toast('Примечаний нет.'); else openComments(view, me); view.focus(); } },
  {
    id: 'comment.delete', label: 'Удалить примечание', keywords: ['примечание', 'комментарий', 'удалить'],
    run: () => { const t = threadAt(view.state); if (!t) { toast('Курсор не в тексте с примечанием.'); return; } const tr = deleteThread(view.state, t.id); if (tr) view.dispatch(tr); view.focus(); },
  },
  {
    id: 'comment.deleteAll', label: 'Удалить все примечания', keywords: ['примечания', 'комментарии', 'удалить все'],
    run: () => { const n = listThreads(view.state.doc).length; const tr = deleteThread(view.state, 'all'); if (tr) { view.dispatch(tr); toast(`Удалено примечаний: ${n}. Отменить — Ctrl+Z.`); } else toast('Примечаний нет.'); view.focus(); },
  },
  { id: 'comment.pane', label: 'Панель примечаний', keywords: ['примечания', 'комментарии', 'показать'], checked: () => panelOpen(), run: () => { if (panelOpen()) closeComments(); else openComments(view, me); updateUi(); } },
  { id: 'review.compare', label: 'Сравнить документы…', keywords: ['сравнение', 'сравнить', 'различия', 'было', 'стало', 'исправления', 'редакции', 'версии'], run: () => openCompare() },
  {
    id: 'rev.track', label: 'Исправления', keywords: ['отслеживать', 'запись исправлений', 'рецензирование', 'правки'], keys: ['Ctrl+Shift+KeyE'],
    checked: () => !!meta.trackChanges,
    run: () => { meta.trackChanges = !meta.trackChanges || undefined; metaChanged(); toast(meta.trackChanges ? 'Исправления записываются.' : 'Запись исправлений выключена.'); active().focus(); },
  },
  { id: 'rev.next', label: 'Следующее исправление', keywords: ['исправление', 'правка', 'рецензирование'], run: () => { goRevision(active(), 1); active().focus(); } },
  { id: 'rev.prev', label: 'Предыдущее исправление', keywords: ['исправление', 'правка', 'рецензирование'], run: () => { goRevision(active(), -1); active().focus(); } },
  { id: 'rev.accept', label: 'Принять исправление', keywords: ['принять', 'правка', 'рецензирование'], keys: ['Ctrl+Alt+KeyA'], run: () => { resolveOne(active(), true); active().focus(); } },
  { id: 'rev.reject', label: 'Отклонить исправление', keywords: ['отклонить', 'правка', 'рецензирование'], keys: ['Ctrl+Alt+KeyX'], run: () => { resolveOne(active(), false); active().focus(); } },
  { id: 'rev.acceptAll', label: 'Принять все исправления', keywords: ['принять все', 'правки'], run: () => { snap('before', 'Перед принятием всех исправлений'); resolveAll(active(), true); active().focus(); } },
  { id: 'rev.rejectAll', label: 'Отклонить все исправления', keywords: ['отклонить все', 'правки'], run: () => { snap('before', 'Перед отклонением всех исправлений'); resolveAll(active(), false); active().focus(); } },
  { id: 'rev.view', label: 'Показ исправлений', keywords: ['было', 'стало', 'исходный', 'пометки'], run: (v) => setRevView((v as RevView) ?? 'markup') },
  { id: 'review.spelling', label: 'Проверка орфографии', keywords: ['орфография', 'ошибки', 'правописание', 'подчёркивание'], checked: () => proofEnabled(), run: () => { toggleSpelling(); updateUi(); } },
  { id: 'review.punctuation', label: 'Проверить запятые и ошибки…', keywords: ['запятые', 'пунктуация', 'грамматика', 'проверка текста', 'модуль'], run: () => { void openCheck(); } },
  { id: 'review.dictionary', label: 'Словарь…', keywords: ['словарь', 'орфография', 'фамилия', 'не подчёркивать', 'исключения'], run: () => dictDialog() },
  { id: 'review.check', label: 'Проверка оформления (ГОСТ)', keywords: ['гост', 'оформление', 'проверка', 'поля', 'шрифт', 'интервал'], run: () => checkDialog(checkHost, (l) => { snap('before', l); }, () => view) },
  { id: 'review.compat', label: 'Совместимость с Word', keywords: ['word', 'ворд', 'расхождения', 'плывёт', 'вёрстка', 'отправка', 'шрифты'], run: () => compatDialog({ view: () => view, meta: () => meta, pages: () => pageCount(view) }) },
  { id: 'review.anonymize', label: 'Обезличить документ…', keywords: ['обезличивание', 'персональные данные', 'фио', 'телефон', 'паспорт', 'снилс', 'инн', 'скрыть', 'анонимизация', 'псевдоним'], run: () => anonymizeDialog({ doc: () => view.state.doc, meta: () => meta, name: () => docName }) },
  { id: 'review.readability', label: 'Читаемость', keywords: ['читаемость', 'канцеляризмы', 'повторы', 'время чтения', 'длинные предложения', 'флеш', 'стиль'], run: () => readabilityDialog({ view: () => view }) },
  { id: 'view.night', label: 'Ночной лист', keywords: ['тёмный', 'ночь', 'ночной', 'чтение', 'тема листа'], checked: () => nightSheet, run: () => setNightSheet(!nightSheet) },
  { id: 'review.inspector', label: 'Рентген форматирования', keywords: ['формат', 'инспектор', 'откуда'], keys: ['Ctrl+Alt+KeyI'], run: () => toggleInspector(inspectorSource, inspectorActions) },
  { id: 'view.theme', label: 'Тема оформления', keywords: ['theme', 'тема', 'оформление', 'пустошь', 'матрица'], run: () => themeDialog() },
  { id: 'ver.history', label: 'История версий', keys: ['Ctrl+Alt+KeyH'], run: () => showHistory() },
  { id: 'ver.named', label: 'Записать именную версию', run: () => askNamedVersion(historyHost) },
  { id: 'ver.disk', label: 'Копии на диске', run: () => showHistory('disk') },
  { id: 'ver.reminder', label: 'Напоминать о сохранении', run: (v) => { settings.saveReminderMinutes = Math.max(0, parseInt(v ?? '10', 10) || 0); saveSettings(); saveReminder.reset(); } },
  { id: 'hf.editHeader', label: 'Верхний колонтитул', run: () => openHf('header') },
  { id: 'hf.editFooter', label: 'Нижний колонтитул', run: () => openHf('footer') },
  { id: 'hf.close', label: 'Закрыть колонтитулы', run: () => closeHf() },
  { id: 'hf.page', label: 'Номер страницы (поле)', run: () => dispatchCmd(insertField('page')) },
  { id: 'hf.pages', label: 'Число страниц (поле)', run: () => dispatchCmd(insertField('pages')) },
  { id: 'hf.differentFirst', label: 'Особый колонтитул первой страницы', checked: () => meta.hf.differentFirst, run: () => { closeHf(); meta.hf.differentFirst = !meta.hf.differentFirst; refreshHf(); updateUi(); scheduleRecovery(); } },
  { id: 'insert.pageNumber', label: 'Номер страницы', run: (v) => { if (v) insertPageNumber(v); setSelect('insert.pageNumber', ''); } },
  { id: 'file.wizard', label: 'Служебный документ (мастер)…', keywords: ['письмо', 'приказ', 'акт', 'протокол', 'гост', 'реквизиты', 'бланк'], run: () => void guardUnsaved(() => wizardDialog(newFromWizard)) },
  { id: 'file.templates', label: 'Создать из шаблона…', keywords: ['шаблон', 'бланк', 'служебная записка', 'заявление', 'доверенность', 'отчёт', 'мои шаблоны'], run: () => void guardUnsaved(() => templatesDialog(templateHost)) },
  { id: 'file.saveTemplate', label: 'Сохранить как мой шаблон…', keywords: ['шаблон', 'мой', 'личный', 'бланк'], run: () => saveTemplateDialog(templateHost) },
  { id: 'file.journal', label: 'Журнал регистрации…', keywords: ['номер', 'исходящий', 'регистрация'], run: () => journalDialog() },
  { id: 'file.new', label: 'Создать', keys: ['Ctrl+KeyN'], run: () => (desktop.isDesktop ? void desktop.newWindow() : void guardUnsaved(newDocument)) },
  { id: 'file.open', label: 'Открыть', keys: ['Ctrl+KeyO'], run: () => (desktop.isDesktop ? void desktop.openDialog() : void guardUnsaved(() => $('file-input').click())) },
  { id: 'file.save', label: 'Сохранить', keys: ['Ctrl+KeyS'], run: () => void save() },
  { id: 'file.saveAs', label: 'Сохранить как', keys: ['Ctrl+Shift+KeyS'], run: () => void save(true) },
  { id: 'file.history', label: 'История версий', run: () => showHistory() },
  {
    id: 'layout.hyphenation', label: 'Перенос слов', keywords: ['перенос', 'расстановка переносов', 'дефис', 'hyphenation'],
    checked: () => !!meta.hyphenate,
    run: () => { meta.hyphenate = !meta.hyphenate || undefined; metaChanged(); toast(meta.hyphenate ? 'Перенос слов включён: длинные слова переносятся по слогам.' : 'Перенос слов выключен.'); },
  },
  { id: 'layout.watermark', label: 'Подложка…', keywords: ['подложка', 'водяной знак', 'черновик', 'образец', 'копия', 'watermark'], run: () => watermarkDialog() },
  { id: 'file.menu', label: 'Файл: создать, открыть, сохранить, печать, параметры', keywords: ['файл', 'file', 'параметры', 'настройки', 'options'], keys: ['Alt+KeyF'], run: () => showFileMenu() },
  { id: 'file.options', label: 'Параметры', keywords: ['настройки', 'параметры', 'имя', 'напоминание', 'типограф'], run: () => showFileMenu('options') },
  {
    id: 'file.close', label: 'Закрыть документ', keywords: ['закрыть', 'close'],
    // Документ закрывается, окно остаётся с пустым документом (как «Закрыть» в Word). Файл на диске забывается,
    // чтобы следующее «Сохранить» не записало пустой документ поверх него.
    run: () => void guardUnsaved(() => { if (desktop.isDesktop) desktop.detach(); newDocument(); }),
  },
  { id: 'file.print', label: 'Печать', keys: ['Ctrl+KeyP'], run: () => void printDocument() },
);

/** Схема многоуровневого списка у выделения (самого внешнего списка). */
function currentScheme(): Scheme | null {
  const { $from } = active().state.selection;
  for (let d = 1; d <= $from.depth; d++) {
    const n = $from.node(d);
    if (n.type === schema.nodes.ordered_list || n.type === schema.nodes.bullet_list) return (n.attrs.scheme as Scheme | null) ?? null;
  }
  return null;
}

function startAtDialog(): void {
  const cur = currentStart(active().state);
  if (cur == null) { toast('Поставьте курсор в нумерованный список'); return; }
  dialog((box, close) => {
    const n = el('input', { type: 'number', value: String(cur), min: '1' });
    const go = () => { close(); setListStart(+n.value || 1)(active().state, active().dispatch); active().focus(); };
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(el('h2', { textContent: 'Начать нумерацию с' }), el('div', { class: 'dlg-row' }, el('label', { textContent: 'Номер' }), n),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Применить', onclick: go })));
  });
}

const inspectorSource = () => ({ view: active(), defaults: meta.defaults });
const inspectorActions = {
  resetPara: () => { dispatchCmd(setParaAttrs({ align: null, indent: null, first: null, before: null, after: null, line: null })); },
  resetChars: () => { dispatchCmd(clearFormatting); },
};

/** Помощник проверки оформления: действия над документом, страницей и колонтитулами. */
const checkHost: CheckHost = {
  state: () => view.state,
  dispatch: (tr) => view.dispatch(tr),
  meta: () => meta,
  changePage: (p) => changePage(p),
  setDefaults: (d) => { Object.assign(meta.defaults, d); applyPage(); replan(view); updateUi(); },
  pageNumbers: (where, align, skipFirst) => {
    closeHf();
    const hasField = (j: HfDoc) => !!j && JSON.stringify(j).includes('"type":"field"');
    const para = schema.nodes.paragraph.create({ align: align === 'left' ? null : align }, schema.nodes.field.create({ kind: 'page' }));
    const mk = (): HfDoc => schema.nodes.doc.create(null, [para]).toJSON() as HfDoc;
    const other = where === 'header' ? 'footer' : 'header';
    if (!hasField(where === 'header' ? meta.hf.header : meta.hf.footer)) setHf(meta.hf, where, false, mk());
    void other;
    if (skipFirst) {
      meta.hf.differentFirst = true;
      const first = where === 'header' ? meta.hf.firstHeader : meta.hf.firstFooter;
      if (hasField(first)) setHf(meta.hf, where, true, null);
    }
    refreshHf();
    updateUi();
    scheduleRecovery();
  },
};

function flagsDialog(): void {
  dialog((box, close) => {
    const flags = listFlags(view.state.doc);
    box.append(el('h2', { textContent: 'Метки в документе' }),
      el('p', { textContent: 'Красная — проверить, зелёная — готово. Метки ставит двойной щелчок на левом поле (Shift — зелёная) или Ctrl+Alt+R / Ctrl+Alt+G. В файл .docx и в печать метки не попадают.' }));
    if (!flags.length) box.append(el('p', { textContent: 'Меток нет.' }));
    for (const f of flags) {
      box.append(el('button', {
        class: 'flag-row', textContent: `${f.flag === 'red' ? '🔴' : '🟢'}  ${f.text || '(пустой абзац)'}`,
        onclick: () => { close(); view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, f.pos + 1)).scrollIntoView()); view.focus(); },
      }));
    }
    box.append(el('div', { class: 'dlg-actions' }, el('button', { class: 'primary', textContent: 'Закрыть', onclick: close })));
  });
}

/** Поиск команд в заголовке окна (Alt+Q): по-русски и по-английски, с терпимостью к опечаткам — общий поиск с ENS-Table. */
function initCommandSearch(): void {
  const input = $('search') as HTMLInputElement;
  const box = document.createElement('div');
  box.className = 'search-results';
  box.hidden = true;
  document.body.append(box);
  let hits: { id: string; label: string; keys?: string }[] = [];
  let on = 0;
  const render = () => {
    box.replaceChildren(...hits.map((h, i) => {
      const b = document.createElement('button');
      b.className = i === on ? 'on' : '';
      const l = document.createElement('span');
      l.textContent = h.label;
      const k = document.createElement('span');
      k.className = 'k';
      k.textContent = h.keys ?? '';
      b.append(l, k);
      b.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
      return b;
    }));
    box.hidden = !hits.length;
    const r = input.getBoundingClientRect();
    box.style.left = `${r.left}px`;
    box.style.top = `${r.bottom + 4}px`;
  };
  const choose = (i: number) => {
    const h = hits[i];
    box.hidden = true;
    input.value = '';
    input.blur();
    if (h) setTimeout(() => run(h.id), 0);
  };
  input.addEventListener('input', () => {
    const q = input.value.trim();
    hits = q ? allCommands()
      .map((c) => ({ c, score: Math.max(matchScore(q, c.label), ...(c.keywords ?? []).map((k) => matchScore(q, k) * 0.9)) }))
      .filter((x) => x.score > 0 && !x.c.id.includes(':menu'))
      .sort((a, b) => b.score - a.score)
      .slice(0, 9)
      .map(({ c }) => ({ id: c.id, label: c.label, keys: c.keys?.[0]?.replace(/Key|Digit/g, '').replaceAll('+', '+') })) : [];
    on = 0;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { on = Math.min(hits.length - 1, on + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { on = Math.max(0, on - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { choose(on); e.preventDefault(); }
    else if (e.key === 'Escape') { box.hidden = true; input.value = ''; input.blur(); view.focus(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  register({ id: 'search.focus', label: 'Поиск команд', keys: ['Alt+KeyQ'], run: () => { input.focus(); input.select(); } });
}

// ---------------------------------------------------------------- вкладки ленты

const PAGE_SIZES = [
  { value: 'a4', label: 'A4' }, { value: 'a5', label: 'A5' }, { value: 'a3', label: 'A3' },
  { value: 'letter', label: 'Letter' }, { value: 'legal', label: 'Legal' },
];
const MARGINS = [
  { value: 'normal', label: 'Поля: обычные' }, { value: 'narrow', label: 'Поля: узкие' },
  { value: 'moderate', label: 'Поля: средние' }, { value: 'wide', label: 'Поля: широкие' },
];
const STYLES = [
  { value: '0', label: 'Обычный' }, { value: '1', label: 'Заголовок 1' }, { value: '2', label: 'Заголовок 2' }, { value: '3', label: 'Заголовок 3' },
  { value: '4', label: 'Заголовок 4' }, { value: '5', label: 'Заголовок 5' }, { value: '6', label: 'Заголовок 6' },
];

const TOC_OPTIONS = [
  { value: '', label: 'Оглавление…' },
  { value: '3', label: 'Уровни 1–3' }, { value: '2', label: 'Уровни 1–2' }, { value: '1', label: 'Только уровень 1' }, { value: '4', label: 'Уровни 1–4' },
];

const PAGE_NUMBER_POSITIONS = [
  { value: '', label: 'Номер страницы…' },
  { value: 'footer-center', label: 'Внизу, по центру' }, { value: 'footer-right', label: 'Внизу, справа' }, { value: 'footer-left', label: 'Внизу, слева' },
  { value: 'header-center', label: 'Вверху, по центру' }, { value: 'header-right', label: 'Вверху, справа' }, { value: 'header-left', label: 'Вверху, слева' },
];

const TABS: RibbonTab[] = [
  {
    id: 'home', label: 'Главная',
    groups: [
      { name: 'Отмена', items: [{ type: 'medium', command: 'edit.undo', icon: 'arrow_undo' }, { type: 'medium', command: 'edit.redo', icon: 'arrow_redo' }] },
      {
        name: 'Буфер обмена',
        items: [
          { type: 'split', command: 'clipboard.paste', icon: 'clipboard_paste', label: 'Вставить', large: true },
          { type: 'small', command: 'clipboard.cut', icon: 'cut' },
          { type: 'small', command: 'clipboard.copy', icon: 'copy' },
          { type: 'small', command: 'format.painter', icon: 'paint_brush' },
        ],
      },
      {
        name: 'Шрифт',
        items: [
          { type: 'select', command: 'format.fontName', options: FONTS, width: 150 },
          { type: 'select', command: 'format.fontSize', options: FONT_SIZES, width: 56 },
          { type: 'small', command: 'format.sizeUp', icon: 'text_size_up' },
          { type: 'small', command: 'format.sizeDown', icon: 'text_size_down' },
          { type: 'small', command: 'format.caseMenu', icon: 'text_change_case' },
          { type: 'small', command: 'format.bold', icon: 'text_bold' },
          { type: 'small', command: 'format.italic', icon: 'text_italic' },
          { type: 'small', command: 'format.underline', icon: 'text_underline' },
          { type: 'small', command: 'format.strike', icon: 'text_strike' },
          { type: 'small', command: 'format.subscript', icon: 'text_sub' },
          { type: 'small', command: 'format.superscript', icon: 'text_sup' },
          { type: 'color', command: 'format.highlight', icon: 'highlight', kind: 'fill' },
          { type: 'color', command: 'format.fontColor', icon: 'text_color', kind: 'font' },
          { type: 'small', command: 'format.clear', icon: 'clear_format' },
          { type: 'small', command: 'format.fontDialog', icon: 'text_font' },
        ],
      },
      {
        name: 'Абзац',
        items: [
          { type: 'small', command: 'list.bullet', icon: 'text_bullet_list' },
          { type: 'small', command: 'list.ordered', icon: 'text_number_list' },
          { type: 'small', command: 'indent.dec', icon: 'text_indent_less' },
          { type: 'small', command: 'indent.inc', icon: 'text_indent_more' },
          { type: 'small', command: 'view.marks', icon: 'paragraph' },
          { type: 'small', command: 'align.left', icon: 'text_align_left' },
          { type: 'small', command: 'align.center', icon: 'text_align_center' },
          { type: 'small', command: 'align.right', icon: 'text_align_right' },
          { type: 'small', command: 'align.justify', icon: 'text_align_justify' },
          { type: 'small', command: 'para.lineMenu', icon: 'line_spacing' },
        ],
      },
      { name: 'Стили', items: [{ type: 'large', command: 'styles.gallery', icon: 'text_font', label: 'Стили' }, { type: 'select', command: 'para.style', options: STYLES, width: 130 }] },
      {
        name: 'Нумерация',
        items: [
          { type: 'select', command: 'list.scheme', width: 190, options: [{ value: '', label: 'Схема нумерации…' }, ...PRESETS.map((p) => ({ value: p.id, label: p.name })), { value: 'custom', label: 'Настроить…' }] },
          { type: 'medium', command: 'list.restart', icon: 'arrow_counterclockwise' },
          { type: 'medium', command: 'list.startAt', icon: 'text_number_list' },
          { type: 'medium', command: 'list.continue', icon: 'text_number_list_ltr_rotate_270' },
          { type: 'medium', command: 'list.fromManual', icon: 'wand' },
        ],
      },
      {
        name: 'Редактирование',
        items: [
          { type: 'medium', command: 'edit.find', icon: 'search' },
          { type: 'medium', command: 'edit.replace', icon: 'arrow_sort' },
        ],
      },
    ],
  },
  {
    id: 'insert', label: 'Вставка',
    groups: [
      {
        name: 'Страницы',
        items: [{ type: 'large', command: 'insert.pageBreak', icon: 'page_break', label: 'Разрыв страницы' }],
      },
      {
        name: 'Таблицы',
        items: [{ type: 'menu', icon: 'table', label: 'Таблица', items: [{ command: 'insert.table', icon: 'table' }, { command: 'insert.excel', icon: 'excel_table' }] }],
      },
      {
        name: 'Иллюстрации',
        items: [
          { type: 'large', command: 'insert.image', icon: 'image', label: 'Рисунок' },
          { type: 'menu', icon: 'shapes', label: 'Фигуры', items: [{ command: 'insert.shape', icon: 'shapes' }, { command: 'insert.textbox', icon: 'text_box' }, { command: 'insert.scheme', icon: 'flowchart' }, { command: 'insert.chart', icon: 'chart_bar' }] },
          { type: 'menu', icon: 'emoji', label: 'Ещё', items: [{ command: 'insert.icon', icon: 'emoji' }, { command: 'insert.video', icon: 'video' }] },
        ],
      },
      {
        name: 'Ссылки и сноски',
        items: [
          { type: 'menu', icon: 'link', label: 'Ссылки', items: [{ command: 'insert.link', icon: 'link' }, { command: 'insert.bookmark', icon: 'bookmark' }, { command: 'insert.xref', icon: 'link_square' }, { command: 'insert.caption', icon: 'image_text' }] },
          { type: 'menu', icon: 'note_add', label: 'Сноски', items: [{ command: 'insert.footnote', icon: 'note_add' }, { command: 'insert.endnote', icon: 'note_add' }, { command: 'note.next', icon: 'arrow_down' }] },
          { type: 'select', command: 'insert.toc', options: TOC_OPTIONS, width: 130 },
          { type: 'select', command: 'insert.figures', options: [{ value: '', label: 'Список иллюстраций…' }, { value: 'Рисунок', label: 'Перечень рисунков' }, { value: 'Таблица', label: 'Перечень таблиц' }, { value: 'Формула', label: 'Перечень формул' }], width: 150 },
        ],
      },
      {
        name: 'Текст',
        items: [
          { type: 'menu', icon: 'math_formula', label: 'Символы', items: [{ command: 'insert.equation', icon: 'math_formula' }, { command: 'insert.symbol', icon: 'symbols' }] },
          { type: 'menu', icon: 'book_open', label: 'Литература', items: [{ command: 'biblio.sources', icon: 'book_open' }, { command: 'biblio.insert', icon: 'document_text' }] },
          { type: 'menu', icon: 'calculator', label: 'По-русски', items: [{ command: 'insert.sumWords', icon: 'calculator' }, { command: 'insert.nameCases', icon: 'person' }, { command: 'insert.dateRu', icon: 'calendar_ltr' }, { command: 'insert.deadline', icon: 'calendar_ltr' }] },
        ],
      },
      {
        name: 'Колонтитулы',
        items: [
          { type: 'large', command: 'hf.editHeader', icon: 'header', label: 'Верхний колонтитул' },
          { type: 'large', command: 'hf.editFooter', icon: 'footer', label: 'Нижний колонтитул' },
          { type: 'select', command: 'insert.pageNumber', width: 150, options: PAGE_NUMBER_POSITIONS },
        ],
      },
    ],
  },
  {
    id: 'layout', label: 'Макет',
    groups: [
      {
        name: 'Параметры страницы',
        items: [
          { type: 'select', command: 'page.size', options: PAGE_SIZES, width: 90 },
          { type: 'select', command: 'page.orientation', options: [{ value: 'portrait', label: 'Книжная' }, { value: 'landscape', label: 'Альбомная' }], width: 100 },
          { type: 'select', command: 'page.margins', options: MARGINS, width: 150 },
        ],
      },
      {
        name: 'Рисунок',
        items: [{ type: 'select', command: 'image.wrap', width: 150, options: [{ value: '', label: 'Обтекание: выделите рисунок' }, { value: 'inline', label: 'В тексте' }, { value: 'left', label: 'Слева, текст справа' }, { value: 'right', label: 'Справа, текст слева' }, { value: 'behind', label: 'За текстом' }, { value: 'front', label: 'Перед текстом' }] }],
      },
      { name: 'Колонки', items: [{ type: 'large', command: 'layout.columns', icon: 'columns', label: 'Колонки' }, { type: 'small', command: 'insert.columnBreak', icon: 'page_break' }] },
      { name: 'Разделы', items: [{ type: 'large', command: 'insert.sectionBreak', icon: 'page_break', label: 'Разрыв раздела' }, { type: 'medium', command: 'insert.sectionContinuous', icon: 'page_break', label: 'На этой странице' }] },
      {
        name: 'Текст и фон',
        items: [
          { type: 'large', command: 'layout.hyphenation', icon: 'hyphenation', label: 'Перенос слов' },
          { type: 'large', command: 'layout.watermark', icon: 'watermark', label: 'Подложка' },
        ],
      },
      {
        name: 'Абзац',
        items: [{ type: 'select', command: 'para.after', options: [{ value: '', label: 'После абзаца: как в документе' }, { value: '0', label: 'После: 0 пт' }, { value: '6', label: 'После: 6 пт' }, { value: '8', label: 'После: 8 пт' }, { value: '12', label: 'После: 12 пт' }], width: 210 }],
      },
    ],
  },
  {
    id: 'hf', label: 'Колонтитулы',
    groups: [
      {
        name: 'Колонтитулы',
        items: [
          { type: 'large', command: 'hf.editHeader', icon: 'header', label: 'Верхний колонтитул' },
          { type: 'large', command: 'hf.editFooter', icon: 'footer', label: 'Нижний колонтитул' },
        ],
      },
      {
        name: 'Вставка',
        items: [
          { type: 'large', command: 'hf.page', icon: 'page_number', label: 'Номер страницы' },
          { type: 'large', command: 'hf.pages', icon: 'page_count', label: 'Число страниц' },
          { type: 'select', command: 'insert.pageNumber', width: 150, options: PAGE_NUMBER_POSITIONS },
        ],
      },
      {
        name: 'Параметры',
        items: [{ type: 'large', command: 'hf.differentFirst', icon: 'document_text', label: 'Особый для первой страницы' }],
      },
      {
        name: 'Закрытие',
        items: [{ type: 'large', command: 'hf.close', icon: 'close_circle', label: 'Закрыть колонтитулы' }],
      },
    ],
  },
  {
    id: 'review', label: 'Проверка',
    groups: [
      {
        name: 'Типограф',
        items: [
          { type: 'large', command: 'typo.apply', icon: 'wand', label: 'Типограф' },
          { type: 'large', command: 'typo.live', icon: 'text_font', label: 'Кавычки при наборе' },
        ],
      },
      {
        name: 'Метки',
        items: [
          { type: 'large', command: 'mark.red', icon: 'info', label: 'Проверить' },
          { type: 'large', command: 'mark.green', icon: 'checkmark', label: 'Готово' },
          { type: 'large', command: 'mark.next', icon: 'arrow_redo', label: 'Следующая' },
          { type: 'large', command: 'mark.list', icon: 'book_open', label: 'Список меток' },
        ],
      },
      {
        name: 'Примечания',
        items: [
          { type: 'large', command: 'comment.new', icon: 'comment_add', label: 'Создать' },
          { type: 'medium', command: 'comment.prev', icon: 'arrow_up', label: 'Назад' },
          { type: 'medium', command: 'comment.next', icon: 'arrow_down', label: 'Далее' },
          { type: 'medium', command: 'comment.delete', icon: 'comment_dismiss', label: 'Удалить' },
          { type: 'large', command: 'comment.pane', icon: 'comment_edit', label: 'Показать' },
        ],
      },
      {
        name: 'Сравнение и исправления',
        items: [
          { type: 'large', command: 'review.compare', icon: 'branch_compare', label: 'Сравнить' },
          { type: 'large', command: 'rev.track', icon: 'comment_edit', label: 'Исправления' },
          { type: 'large', command: 'rev.accept', icon: 'checkmark_circle', label: 'Принять' },
          { type: 'large', command: 'rev.reject', icon: 'close_circle', label: 'Отклонить' },
          { type: 'medium', command: 'rev.prev', icon: 'arrow_up' },
          { type: 'medium', command: 'rev.next', icon: 'arrow_down' },
          { type: 'select', command: 'rev.view', options: (Object.keys(REV_VIEW_LABEL) as RevView[]).map((value) => ({ value, label: REV_VIEW_LABEL[value] })), width: 150 },
          { type: 'small', command: 'rev.acceptAll', icon: 'checkmark' },
          { type: 'small', command: 'rev.rejectAll', icon: 'close_circle' },
        ],
      },
      {
        name: 'Оформление',
        items: [
          { type: 'large', command: 'review.check', icon: 'checkmark', label: 'Проверка по ГОСТ' },
          { type: 'large', command: 'review.inspector', icon: 'search', label: 'Рентген формата' },
          { type: 'large', command: 'review.findFormat', icon: 'search', label: 'Поиск по формату' },
          { type: 'large', command: 'review.mergeCopies', icon: 'document_text', label: 'Объединить копии' },
          { type: 'large', command: 'review.compat', icon: 'document_text', label: 'Совместимость с Word' },
          { type: 'large', command: 'review.readability', icon: 'paragraph', label: 'Читаемость' },
          { type: 'large', command: 'review.spelling', icon: 'checkmark', label: 'Орфография' },
          { type: 'large', command: 'review.punctuation', icon: 'checkmark_circle', label: 'Запятые' },
          { type: 'large', command: 'review.dictionary', icon: 'document_text', label: 'Словарь' },
        ],
      },
      { name: 'Защита', items: [{ type: 'large', command: 'review.anonymize', icon: 'shield_keyhole', label: 'Обезличить' }] },
      { name: 'Чтение', items: [{ type: 'large', command: 'view.focusPara', icon: 'target', label: 'Фокус абзаца' }, { type: 'large', command: 'view.night', icon: 'paint_brush', label: 'Ночной лист' }] },
    ],
  },
  {
    id: 'versions', label: 'Версии',
    groups: [
      {
        name: 'Версии',
        items: [
          { type: 'large', command: 'ver.history', icon: 'history', label: 'История версий' },
          { type: 'large', command: 'ver.named', icon: 'save_edit', label: 'Записать версию' },
        ],
      },
      { name: 'Копии на диске', items: [{ type: 'large', command: 'ver.disk', icon: 'folder_open', label: 'Копии на диске' }] },
      {
        name: 'Защита от потерь',
        items: [{
          type: 'select', command: 'ver.reminder', width: 210,
          options: [{ value: '5', label: 'Напоминать о сохранении: 5 мин' }, { value: '10', label: 'Напоминать: 10 мин' }, { value: '20', label: 'Напоминать: 20 мин' }, { value: '0', label: 'Не напоминать' }],
        }],
      },
    ],
  },
  {
    id: 'tableDesign', label: 'Конструктор таблиц',
    groups: [
      {
        name: 'Параметры стилей',
        items: [
          { type: 'medium', command: 'table.look.header', icon: 'row_add', label: 'Строка заголовка' },
          { type: 'medium', command: 'table.look.total', icon: 'row_add', label: 'Строка итогов' },
          { type: 'medium', command: 'table.look.banded', icon: 'row_add', label: 'Чередование строк' },
          { type: 'medium', command: 'table.look.firstCol', icon: 'col_add', label: 'Первый столбец' },
        ],
      },
      {
        name: 'Стили таблиц',
        items: [
          { type: 'select', command: 'table.style', width: 160, options: [{ value: '', label: 'Стиль таблицы…' }, ...Object.entries(TABLE_STYLES).map(([value, d]) => ({ value, label: d.label }))] },
          { type: 'color', command: 'table.shade', icon: 'paint_bucket', kind: 'fill' },
        ],
      },
      {
        name: 'Обрамление',
        items: [
          { type: 'select', command: 'table.penStyle', width: 150, options: [{ value: 'solid:0.5', label: 'Сплошная 0,5 пт' }, { value: 'solid:1', label: 'Сплошная 1 пт' }, { value: 'solid:1.5', label: 'Сплошная 1,5 пт' }, { value: 'solid:2.25', label: 'Сплошная 2¼ пт' }, { value: 'double:0.5', label: 'Двойная' }, { value: 'dashed:0.5', label: 'Штриховая' }, { value: 'dotted:0.5', label: 'Пунктирная' }] },
          { type: 'color', command: 'table.penColor', icon: 'text_color', kind: 'font' },
          { type: 'large', command: 'table.penDraw', icon: 'paint_brush', label: 'Нарисовать границы' },
          { type: 'large', command: 'table.penErase', icon: 'eraser', label: 'Ластик' },
          { type: 'large', command: 'table.borderDialog', icon: 'border_all', label: 'Границы и заливка' },
          { type: 'large', command: 'table.grid', icon: 'grid', label: 'Сетка' },
        ],
      },
    ],
  },
  {
    id: 'table', label: 'Таблица',
    groups: [
      {
        name: 'Выделить',
        items: [
          { type: 'medium', command: 'table.selCell', icon: 'cursor', label: 'Ячейку' },
          { type: 'medium', command: 'table.selRow', icon: 'row_add', label: 'Строку' },
          { type: 'medium', command: 'table.selCol', icon: 'col_add', label: 'Столбец' },
          { type: 'medium', command: 'table.selAll', icon: 'table', label: 'Таблицу' },
        ],
      },
      {
        name: 'Строки и столбцы',
        items: [
          // Компактно, в два столбика (text.css): слева строки, справа столбцы.
          { type: 'large', command: 'table.rowBefore', icon: 'row_add', label: 'Строка выше' },
          { type: 'large', command: 'table.rowAfter', icon: 'row_add', label: 'Строка ниже' },
          { type: 'large', command: 'table.delRow', icon: 'row_del', label: 'Удалить строку' },
          { type: 'large', command: 'table.colBefore', icon: 'col_add', label: 'Столбец слева' },
          { type: 'large', command: 'table.colAfter', icon: 'col_add', label: 'Столбец справа' },
          { type: 'large', command: 'table.delCol', icon: 'col_del', label: 'Удалить столбец' },
        ],
      },
      {
        name: 'Ячейки',
        items: [
          { type: 'large', command: 'table.merge', icon: 'merge', label: 'Объединить' },
          { type: 'large', command: 'table.split', icon: 'cell_split', label: 'Разделить' },
          { type: 'large', command: 'table.delete', icon: 'eraser', label: 'Удалить таблицу' },
        ],
      },
      {
        name: 'Оформление',
        items: [
          { type: 'large', command: 'table.borders', icon: 'border_all', label: 'Границы вкл/выкл' },
          { type: 'large', command: 'table.borderDialog', icon: 'paint_brush', label: 'Границы и заливка' },
          { type: 'select', command: 'table.valign', width: 170, options: [{ value: '', label: 'Текст в ячейке по высоте…' }, { value: 'top', label: 'Вверху' }, { value: 'middle', label: 'По центру' }, { value: 'bottom', label: 'Внизу' }] },
          { type: 'select', command: 'table.cellAlign', width: 170, options: [{ value: '', label: 'Выравнивание в ячейке…' }, ...['top', 'middle', 'bottom'].flatMap((v) => ['left', 'center', 'right'].map((h) => ({ value: `${h}-${v}`, label: `${{ top: 'Сверху', middle: 'По центру', bottom: 'Снизу' }[v]}, ${{ left: 'слева', center: 'по центру', right: 'справа' }[h]}` })))] },
          { type: 'medium', command: 'table.textDir', icon: 'text_direction_rotate', label: 'Направление текста' },
          { type: 'medium', command: 'table.margins', icon: 'grid', label: 'Поля ячеек' },
          { type: 'medium', command: 'table.fillClear', icon: 'eraser', label: 'Убрать заливку' },
        ],
      },
      {
        name: 'Размер',
        items: [
          { type: 'large', command: 'table.props', icon: 'grid', label: 'Свойства таблицы' },
          { type: 'large', command: 'table.formula', icon: 'math_formula', label: 'Формула' },
          { type: 'large', command: 'table.equalCols', icon: 'col_add', label: 'Выровнять столбцы' },
          { type: 'large', command: 'table.equalRows', icon: 'row_add', label: 'Выровнять строки' },
          { type: 'large', command: 'table.fit', icon: 'arrow_autofit_width', label: 'По ширине текста' },
          { type: 'select', command: 'table.wrap', width: 190, options: [{ value: '', label: 'Положение таблицы…' }, { value: 'inline', label: 'В тексте' }, { value: 'right', label: 'Справа, текст слева' }, { value: 'left', label: 'Слева, текст справа' }] },
          { type: 'select', command: 'table.autofit', width: 170, options: [{ value: '', label: 'Автоподбор…' }, { value: 'content', label: 'По содержимому' }, { value: 'window', label: 'По ширине окна' }, { value: 'fixed', label: 'Фиксированная ширина' }] },
        ],
      },
      {
        name: 'Данные',
        items: [
          { type: 'large', command: 'table.sort', icon: 'text_sort_ascending', label: 'Сортировка' },
          { type: 'large', command: 'table.repeatHeader', icon: 'row_add', label: 'Повторять заголовок' },
          { type: 'large', command: 'table.toText', icon: 'document_text', label: 'В текст' },
        ],
      },
    ],
  },
  {
    id: 'picture', label: 'Формат рисунка',
    groups: [
      {
        name: 'Выбор',
        items: [
          { type: 'large', command: 'image.next', icon: 'image', label: 'Следующий объект' },
          { type: 'large', command: 'frame.select', icon: 'text_box', label: 'Выделить надпись' },
          { type: 'large', command: 'image.format', icon: 'resize_image', label: 'Формат' },
        ],
      },
      {
        name: 'Размер',
        items: [
          { type: 'medium', command: 'image.grow', icon: 'arrow_maximize' },
          { type: 'medium', command: 'image.shrink', icon: 'arrow_minimize' },
          { type: 'medium', command: 'image.reset', icon: 'image_arrow_counterclockwise' },
          { type: 'medium', command: 'image.fit', icon: 'arrow_autofit_width' },
        ],
      },
      {
        name: 'Обрезка',
        items: [
          { type: 'large', command: 'image.crop', icon: 'crop', label: 'Обрезка' },
          { type: 'large', command: 'image.cropReset', icon: 'eraser', label: 'Убрать обрезку' },
        ],
      },
      {
        name: 'Положение',
        items: [
          { type: 'select', command: 'image.wrap', width: 170, options: [{ value: '', label: 'Обтекание: выделите рисунок' }, { value: 'inline', label: 'В тексте' }, { value: 'left', label: 'Слева, текст справа' }, { value: 'right', label: 'Справа, текст слева' }, { value: 'behind', label: 'За текстом' }, { value: 'front', label: 'Перед текстом' }] },
          { type: 'small', command: 'image.alignLeft', icon: 'text_align_left' },
          { type: 'small', command: 'image.alignCenter', icon: 'text_align_center' },
          { type: 'small', command: 'image.alignRight', icon: 'text_align_right' },
          { type: 'small', command: 'image.alignWidth', icon: 'text_align_justify' },
          { type: 'small', command: 'image.alignTop', icon: 'align_top' },
          { type: 'small', command: 'image.alignMiddle', icon: 'align_middle' },
          { type: 'small', command: 'image.alignBottom', icon: 'align_bottom' },
        ],
      },
      {
        name: 'Поворот',
        items: [
          { type: 'medium', command: 'image.rotateRight', icon: 'rotate_right', label: 'Повернуть вправо' },
          { type: 'medium', command: 'image.rotateLeft', icon: 'rotate_left', label: 'Повернуть влево' },
          { type: 'medium', command: 'image.flipH', icon: 'flip_horizontal', label: 'Отразить по горизонтали' },
          { type: 'medium', command: 'image.flipV', icon: 'flip_vertical', label: 'Отразить по вертикали' },
        ],
      },
      {
        name: 'Порядок',
        items: [
          { type: 'medium', command: 'image.front', icon: 'position_to_front' },
          { type: 'medium', command: 'image.back', icon: 'position_to_back' },
        ],
      },
      {
        name: 'Рисунок',
        items: [
          { type: 'large', command: 'image.replace', icon: 'image_edit', label: 'Заменить' },
          { type: 'large', command: 'diagram.edit', icon: 'flowchart', label: 'Изменить данные' },
          { type: 'large', command: 'image.effects', icon: 'shapes', label: 'Эффекты' },
          { type: 'large', command: 'image.radius', icon: 'round_square', label: 'Скругление' },
          { type: 'large', command: 'image.saveAs', icon: 'save', label: 'Сохранить' },
          { type: 'large', command: 'image.caption', icon: 'text_font', label: 'Подпись' },
          { type: 'large', command: 'image.delete', icon: 'delete', label: 'Удалить' },
        ],
      },
    ],
  },
  {
    id: 'view', label: 'Вид',
    groups: [
      { name: 'Макросы', items: [{ type: 'large', command: 'tools.macros', icon: 'math_formula', label: 'Макросы' }, { type: 'medium', command: 'tools.macroSecurity', icon: 'lock_closed', label: 'Безопасность' }] },
      {
        name: 'Масштаб',
        items: [
          { type: 'large', command: 'view.zoomIn', icon: 'zoom_in', label: 'Увеличить' },
          { type: 'large', command: 'view.zoomOut', icon: 'zoom_in', label: 'Уменьшить' },
          { type: 'large', command: 'view.zoomReset', icon: 'document_text', label: '100%' },
          { type: 'large', command: 'view.onePage', icon: 'one_page', label: 'Одна страница' },
          { type: 'large', command: 'view.multiPage', icon: 'multi_page', label: 'Несколько страниц' },
          { type: 'large', command: 'view.pageWidth', icon: 'page_width', label: 'По ширине' },
        ],
      },
      { name: 'Показ', items: [{ type: 'large', command: 'view.outline', icon: 'text_bullet_list_tree', label: 'Структура' }] },
      { name: 'Оформление', items: [{ type: 'large', command: 'view.theme', icon: 'paint_brush', label: 'Тема' }, { type: 'large', command: 'view.ruler', icon: 'grid', label: 'Линейка' }] },
    ],
  },
];

// Контекстные вкладки (ADR-024): появляются вместе с выделенным объектом, как в Word.
{
  const byId = (id: string) => TABS.find((t) => t.id === id)!;
  const TABLE_COLOR = '#1e6b3f', OBJECT_COLOR = '#a5470d';
  /** Выделен рисунок или фигура (рисунок с подписью «Фигура…»); надпись (рамка) считается фигурой. */
  const selectedKind = (): 'picture' | 'shape' | null => {
    if (hfSession) return null;
    const o = imgSelected();
    if (!o) return null;
    return o.frame || String(o.node.attrs.alt ?? '').startsWith('Фигура') ? 'shape' : 'picture';
  };
  byId('tableDesign').context = { color: TABLE_COLOR, when: () => !hfSession && !!tableAt(view.state) };
  byId('table').context = { color: TABLE_COLOR, when: () => !hfSession && !!tableAt(view.state) };
  byId('picture').context = { color: OBJECT_COLOR, when: () => selectedKind() === 'picture' };
  // «Формат фигуры» с теми же группами, что у рисунка: размер, положение, порядок, поворот.
  const formatGroup = { name: 'Стили фигур', items: [{ type: 'large' as const, command: 'shape.format', icon: 'shapes', label: 'Формат…' }] };
  TABS.push({ id: 'shape', label: 'Формат фигуры', groups: [formatGroup, ...byId('picture').groups], context: { color: OBJECT_COLOR, when: () => selectedKind() === 'shape' } });
}

// «Что нового»: заметки версии из docs/releases встроены в сборку; карточка — при первом запуске после обновления.
const WHATS_NEW: WhatsNewConfig = { app: 'text', title: 'ENS-Text', version: APP_VERSION, notes: import.meta.glob('../../../docs/releases/text-v*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string> };
initWhatsNew(WHATS_NEW);
const refreshRibbon = renderRibbon($('tabs'), $('ribbon'), () => showFileMenu(), TABS, { app: 'text' });
initPainter(active, refreshRibbon);

/** Показ исправлений: с пометками, «было» (исходный текст) или «стало» (как после принятия всех). */
let revView: RevView = 'markup';
function setRevView(v: RevView): void {
  revView = REV_VIEW_LABEL[v] ? v : 'markup';
  if (revView === 'markup') document.documentElement.removeAttribute('data-rev-view');
  else document.documentElement.setAttribute('data-rev-view', revView);
  setSelect('rev.view', revView);
  replan(view);
  view.focus();
}

function openCompare(olderVersion?: string): void {
  compareDialog({
    doc: () => view.state.doc, meta: () => meta, docName: () => docName, history: () => hist, user: me,
    create: (doc, m, name) => { void guardUnsaved(() => { desktop.detach(); newFromWizard(doc, m, name); setRevView('markup'); }); },
  }, { olderVersion });
}

function setSelect(cmd: string, value: string): void {
  const sel = document.querySelector<HTMLSelectElement>(`select[data-command="${cmd}"]`);
  if (!sel || sel.value === value) return;
  if (![...sel.options].some((o) => o.value === value)) sel.add(new Option(value, value));
  sel.value = value;
}

const TABLE_CMDS = new Set(['table.style', 'table.look.header', 'table.look.total', 'table.look.banded', 'table.look.firstCol', 'table.shade', 'table.selCell', 'table.selRow', 'table.selCol', 'table.selAll', 'table.cellAlign', 'table.textDir', 'table.margins', 'table.sort', 'table.repeatHeader', 'table.toText', 'table.autofit', 'table.rowBefore', 'table.rowAfter', 'table.colBefore', 'table.colAfter', 'table.delRow', 'table.delCol', 'table.merge', 'table.split', 'table.borders', 'table.delete', 'table.borderDialog', 'table.props', 'table.equalCols', 'table.equalRows', 'table.fit', 'table.valign', 'table.wrap', 'table.fillClear']);

const NIGHT_KEY = 'ens-text.night';
let nightSheet = (() => { try { return localStorage.getItem(NIGHT_KEY) === '1'; } catch { return false; } })();

/** «Ночной лист»: светлый текст на тёмном листе для чтения с экрана; печать и файл не меняются. */
function setNightSheet(on: boolean): void {
  nightSheet = on;
  document.documentElement.toggleAttribute('data-night-sheet', on);
  try { localStorage.setItem(NIGHT_KEY, on ? '1' : '0'); } catch { /* без хранилища — до закрытия окна */ }
  updateUi();
}

function updateUi(): void {
  refreshRibbon();
  const dirty = isDirty();
  if (dirty && !dirtySince) dirtySince = Date.now();
  if (!dirty) dirtySince = 0;
  saveReminder.sync();
  updateSavedStatus();
  $('doc-name').textContent = `${docName}${dirty ? ' •' : ''} — ENS-Text`;
  document.title = `${docName}${dirty ? '*' : ''} — ENS-Text`;
  const canUndo = undoDepth(active().state) > 0;
  const canRedo = redoDepth(active().state) > 0;
  ($('qa-undo') as HTMLButtonElement).disabled = !canUndo;
  ($('qa-redo') as HTMLButtonElement).disabled = !canRedo;
  document.querySelector('.btn[data-command="edit.undo"]')?.classList.toggle('disabled', !canUndo);
  document.querySelector('.btn[data-command="edit.redo"]')?.classList.toggle('disabled', !canRedo);
  const inTable = isInTable(active().state);
  document.querySelectorAll<HTMLElement>('.btn[data-command]').forEach((b) => {
    if (TABLE_CMDS.has(b.dataset.command!)) b.classList.toggle('disabled', !inTable);
  });
  const st = currentStyle(active().state);
  setSelect('format.fontName', st.font ?? meta.defaults.font);
  setSelect('format.fontSize', String(st.size ?? meta.defaults.size));
  setSelect('para.style', String(currentLevel(active().state)));
  setSelect('para.line', String(paraAttr<number>(active().state, 'line') ?? meta.defaults.line));
  setSelect('page.orientation', curPage().w > curPage().h ? 'landscape' : 'portrait');
  setSelect('ver.reminder', String(settings.saveReminderMinutes));
  setSelect('list.scheme', presetOf(currentScheme()) === 'custom' ? '' : presetOf(currentScheme()) === 'simple' ? '' : presetOf(currentScheme()));
  const imgSel = imgSelected();
  const fl = imgSel?.node.attrs.float as Float | null | undefined;
  setSelect('image.wrap', !imgSel ? '' : !fl ? 'inline' : fl.mode === 'wrap' ? (fl.side ?? 'left') : fl.mode);
  setSelect('page.size', sizeKey());
  setSelect('page.margins', marginsKey());
}

// --- Страница: размеры и поля

const SIZES: Record<string, [number, number]> = { a4: [595.3, 841.9], a5: [419.5, 595.3], a3: [841.9, 1190.6], letter: [612, 792], legal: [612, 1008] };
const cm = (v: number) => Math.round(v * 28.3465 * 10) / 10;
const MARGIN_SETS: Record<string, [number, number, number, number]> = {
  normal: [cm(2), cm(2), cm(3), cm(1.5)], narrow: [cm(1.27), cm(1.27), cm(1.27), cm(1.27)],
  moderate: [cm(2.54), cm(2.54), cm(1.91), cm(1.91)], wide: [cm(2.54), cm(2.54), cm(5.08), cm(5.08)],
};

function sizeKey(): string {
  const w = Math.min(curPage().w, curPage().h);
  const h = Math.max(curPage().w, curPage().h);
  for (const [k, [sw, sh]] of Object.entries(SIZES)) if (Math.abs(sw - w) < 2 && Math.abs(sh - h) < 2) return k;
  return 'a4';
}

function marginsKey(): string {
  const p = curPage();
  for (const [k, [t, b, l, r]] of Object.entries(MARGIN_SETS)) {
    if ([p.top - t, p.bottom - b, p.left - l, p.right - r].every((d) => Math.abs(d) < 1.5)) return k;
  }
  return 'normal';
}

/** Изменить страницу того раздела, где стоит курсор (первого — DocMeta.page, остальных — их разрыв). */
/** Изменились настройки документа (перенос слов, подложка): перерисовать и отметить «изменено». */
function metaChanged(): void {
  applyPage();
  replan(view);
  updateUi();
  refreshRibbon();
  scheduleRecovery();
}

/** Окно «Подложка»: готовые надписи (ЧЕРНОВИК, ОБРАЗЕЦ, КОПИЯ, ДСП) или своя; «Нет» — убрать. */
function watermarkDialog(): void {
  dialog((box, close) => {
    const presets = ['ЧЕРНОВИК', 'ОБРАЗЕЦ', 'КОПИЯ', 'ДСП', 'НЕ КОПИРОВАТЬ', 'СРОЧНО'];
    const input = el('input', { type: 'text', value: meta.watermark ?? '', placeholder: 'Текст подложки' });
    const set = (v: string) => { meta.watermark = v.trim() || null; close(); metaChanged(); view.focus(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') set(input.value); });
    box.append(
      el('h2', { textContent: 'Подложка' }),
      el('p', { textContent: 'Надпись по диагонали на каждой странице, светло-серая, за текстом. Печатается и сохраняется в DOCX так же, как подложка Word.' }),
      el('div', { class: 'wm-presets' }, ...presets.map((t) => el('button', { class: 'wm-preset', textContent: t, onclick: () => set(t) }))),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Свой текст' }), input),
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Убрать подложку', onclick: () => set('') }),
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { class: 'primary', textContent: 'Применить', onclick: () => set(input.value) })),
    );
    input.select();
  });
}

function changePage(next: Partial<PageSetup>): void {
  const sec = curSection();
  const updated = { ...sec.page, ...next };
  if (sec.index === 0) meta.page = updated;
  else view.dispatch(view.state.tr.setNodeMarkup(sec.breakPos!, undefined, { page: updated }));
  hfPx = { header: measureHf(meta.hf, meta.page, 'header'), footer: measureHf(meta.hf, meta.page, 'footer') };
  applyPage();
  replan(view);
  updateUi();
  scheduleRecovery();
}

/** Обтекание выделенного рисунка: в тексте, слева/справа с обтеканием, за текстом, перед текстом. */
function setImageWrap(mode: string): void {
  const img = imgSelected();
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const old = img.node.attrs.float as Float | null;
  let float: Float | null = null;
  const base: Float = old ?? { mode: 'behind', hRel: 'column', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };
  if (mode === 'behind' || mode === 'front') float = { ...base, mode };
  else if (mode === 'left' || mode === 'right') float = { ...base, mode: 'wrap', side: mode, ...(img.frame ? { hAlign: mode, hOff: null } : {}), dist: old?.dist ?? [0, 4, 8, 8] };
  view.dispatch(view.state.tr.setNodeMarkup(img.pos, undefined, { ...img.node.attrs, float }));
  view.focus();
  updateUi();
}

/** Новый раздел (со следующей страницы или на текущей) после текущего блока; страница сначала как у текущего. */
function insertSectionBreak(cont = false): void {
  closeHf();
  const sec = curSection();
  const { $from } = view.state.selection;
  const pos = $from.depth ? $from.after(1) : $from.pos;
  const node = schema.nodes.section_break.create({ page: { ...sec.page }, cont });
  let tr = view.state.tr.insert(pos, node);
  const after = pos + node.nodeSize;
  if (after >= tr.doc.content.size || tr.doc.resolve(after).nodeAfter?.type === schema.nodes.section_break) tr = tr.insert(after, schema.nodes.paragraph.create());
  tr = tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  toast(cont ? 'Раздел начнётся на этой же странице. Колонки и боковые поля меняйте на вкладке «Макет» — для раздела, где стоит курсор.' : 'Раздел начнётся со следующей страницы. Ориентацию и поля меняйте на вкладке «Макет» — для раздела, где стоит курсор.');
}

function setPageSize(key: string): void {
  const [w, h] = SIZES[key] ?? SIZES.a4;
  const land = curPage().w > curPage().h;
  changePage(land ? { w: h, h: w } : { w, h });
}

function setOrientation(landscape: boolean): void {
  const lo = Math.min(curPage().w, curPage().h);
  const hi = Math.max(curPage().w, curPage().h);
  changePage(landscape ? { w: hi, h: lo } : { w: lo, h: hi });
}

/** Колонки раздела, где стоит курсор: n равных или «слева»/«справа» (узкая колонка — треть ширины). */
function setColumns(n: number, side?: 'left' | 'right', extra: Partial<PageSetup> = {}): void {
  const p = curPage();
  const colW = side ? (side === 'left' ? [1, 2] : [2, 1]) : undefined;
  changePage({ cols: n > 1 ? n : undefined, colW: n > 1 ? colW : undefined, colSpace: n > 1 ? (p.colSpace ?? 35.4) : p.colSpace, colSep: n > 1 ? p.colSep : undefined, ...extra });
}

function columnsMenu(): void {
  const p = curPage();
  const n = p.cols && p.cols > 1 ? p.cols : 1;
  const side = n === 2 && p.colW?.length === 2 ? (p.colW[0] < p.colW[1] ? 'left' : p.colW[0] > p.colW[1] ? 'right' : '') : '';
  const at = ribbonButton('layout.columns') ?? { x: 300, y: 120 };
  popMenu(at, [
    { label: 'Одна', checked: n === 1, run: () => setColumns(1) },
    { label: 'Две', checked: n === 2 && !side, run: () => setColumns(2) },
    { label: 'Три', checked: n === 3 && !p.colW, run: () => setColumns(3) },
    { label: 'Слева (узкая слева)', checked: side === 'left', run: () => setColumns(2, 'left') },
    { label: 'Справа (узкая справа)', checked: side === 'right', run: () => setColumns(2, 'right') },
    '-',
    { label: 'Разрыв колонки', keys: 'Ctrl+Shift+Enter', run: () => dispatchCmd(insertColumnBreak) },
    { label: 'Другие колонки…', run: () => columnsDialog() },
  ], 'columns-menu');
}

/** «Другие колонки…»: число, ширина и промежуток (см), равная ширина, линия-разделитель. Для раздела с курсором. */
function columnsDialog(): void {
  const p0 = curPage();
  const CMPT = 28.3465;
  const cm = (pt: number) => String(Math.round((pt / CMPT) * 100) / 100).replace('.', ',');
  const val = (i: HTMLInputElement) => parseFloat(i.value.replace(',', '.'));
  dialog((box, close) => {
    const text = p0.w - p0.left - p0.right;
    const count = el('input', { type: 'number', value: String(p0.cols && p0.cols > 1 ? p0.cols : 1), min: '1', max: '12' });
    const space = el('input', { type: 'text', value: cm(p0.colSpace ?? 35.4), size: 5 });
    const equal = el('input', { type: 'checkbox', checked: !p0.colW });
    const sep = el('input', { type: 'checkbox', checked: !!p0.colSep });
    const widths = el('span', { class: 'col-widths' });
    let inputs: HTMLInputElement[] = [];
    const draw = () => {
      const n = Math.min(12, Math.max(1, Math.round(+count.value || 1)));
      const sp = Math.max(0, (val(space) || 0) * CMPT);
      const free = Math.max(18, text - sp * (n - 1));
      const own = p0.colW && p0.colW.length === n ? p0.colW : null;
      const sum = own ? own.reduce((a, b) => a + b, 0) : 0;
      inputs = Array.from({ length: n }, (_, k) => el('input', { type: 'text', size: 5, value: cm(own && !equal.checked ? (own[k] * free) / sum : free / n), disabled: equal.checked || n < 2 }));
      widths.replaceChildren(...inputs.flatMap((x, k) => [`${k + 1}: `, x, ' ']));
    };
    count.addEventListener('input', draw);
    space.addEventListener('change', draw);
    equal.addEventListener('change', draw);
    draw();
    const ok = el('button', { class: 'primary', textContent: 'ОК' });
    const go = () => {
      const n = Math.min(12, Math.max(1, Math.round(+count.value || 1)));
      const sp = Math.max(0, (val(space) || 0) * CMPT);
      const ws = inputs.map((x) => (val(x) || 0) * CMPT);
      const own = !equal.checked && n > 1 && ws.every((x) => x > 9) ? ws : undefined;
      close();
      setColumns(n, undefined, { colSpace: n > 1 ? sp : p0.colSpace, colW: own, colSep: n > 1 && sep.checked ? true : undefined });
      view.focus();
    };
    ok.addEventListener('click', go);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(
      el('h2', { textContent: 'Колонки' }),
      el('p', { textContent: 'Для раздела, где стоит курсор. Текст перетекает из колонки в колонку; разрыв колонки — Ctrl+Shift+Enter.' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Число колонок' }), count),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Промежуток, см' }), space),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Колонки одинаковой ширины' }), equal),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Ширина, см' }), widths),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Разделитель' }), sep),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), ok),
    );
  });
}

function setMargins(key: string): void {
  const [top, bottom, left, right] = MARGIN_SETS[key] ?? MARGIN_SETS.normal;
  changePage({ top, bottom, left, right });
}

// ---------------------------------------------------------------- окна

function tableDialog(): void {
  dialog((box, close) => {
    const rows = el('input', { type: 'number', value: '3', min: '1', max: '100' });
    const cols = el('input', { type: 'number', value: '3', min: '1', max: '30' });
    const borders = el('input', { type: 'checkbox', checked: true });
    const ok = el('button', { class: 'primary', textContent: 'Вставить' });
    const go = () => {
      const r = Math.min(100, Math.max(1, +rows.value || 1));
      const c = Math.min(30, Math.max(1, +cols.value || 1));
      close();
      dispatchCmd(insertTable(r, c, borders.checked));
    };
    ok.addEventListener('click', go);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(
      el('h2', { textContent: 'Вставка таблицы' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Строк' }), rows),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Столбцов' }), cols),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'С границами' }), borders),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), ok),
    );
  });
}

/** Окно «Словарь»: свои слова, которые проверка орфографии не подчёркивает; для фамилий — сразу все формы. */
function dictDialog(): void {
  dialog((box, close) => {
    const input = el('input', { type: 'text', placeholder: 'Слово или фамилия' });
    const forms = el('input', { type: 'checkbox', checked: true });
    const list = el('div', { class: 'dict-list' });
    const draw = () => {
      const words = userWords();
      list.replaceChildren(...(words.length ? words.map((w) => el('div', { class: 'dict-row' },
        el('span', { textContent: w }),
        el('button', { textContent: 'Удалить', title: `Удалить «${w}» из словаря`, onclick: () => { removeWord(view, w); draw(); } }))) : [el('p', { class: 'dict-empty', textContent: 'Своих слов пока нет.' })]));
    };
    const add = () => {
      const w = input.value.trim();
      if (!w) return;
      const added = addWords(view, w, forms.checked);
      toast(added.length ? `В словарь добавлено: ${added.join(', ')}` : 'Это слово уже есть в словаре');
      input.value = '';
      input.focus();
      draw();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    box.append(
      el('h2', { textContent: 'Словарь' }),
      el('p', { textContent: 'Слова из словаря проверка орфографии не подчёркивает. Словарь хранится на этом компьютере.' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Новое слово' }), input, el('button', { class: 'primary', textContent: 'Добавить', onclick: add })),
      el('label', { class: 'dict-forms' }, forms, ' Для фамилии на -ов, -ев, -ин добавить все формы (Иванов, Иванова, Иванову…)'),
      list,
      el('p', { class: 'dict-builtin', textContent: `Встроено в программу: ${BUILTIN_WORDS.slice(0, 3).join(', ')} и другие формы (${BUILTIN_WORDS.length}).` }),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Закрыть', onclick: close })),
    );
    draw();
    input.focus();
  });
}

function linkDialog(): void {
  dialog((box, close) => {
    const url = el('input', { type: 'text', value: linkAt(active().state) ?? 'https://', placeholder: 'Адрес ссылки' });
    // Место в документе: закладки (как в Word). Выбор подставляет адрес «#имя».
    const marks = listBookmarks(view.state.doc).filter((b) => !isHidden(b.name));
    const place = el('select', { ariaLabel: 'Место в документе' }, new Option('— адрес в интернете или файл —', ''),
      ...marks.map((b) => new Option(`${b.name}${b.context ? ' — ' + b.context : ''}`, '#' + b.name)));
    place.value = marks.some((b) => '#' + b.name === url.value) ? url.value : '';
    place.addEventListener('change', () => { if (place.value) url.value = place.value; });
    const ok = el('button', { class: 'primary', textContent: 'Применить' });
    const go = () => {
      const v = url.value.trim();
      close();
      dispatchCmd(setLink(v === 'https://' ? '' : v));
    };
    ok.addEventListener('click', go);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    box.append(
      el('h2', { textContent: 'Гиперссылка' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Адрес' }), url),
      ...(marks.length ? [el('div', { class: 'dlg-row' }, el('label', { textContent: 'Место в документе' }), place)] : []),
      el('p', { textContent: 'Пустой адрес убирает ссылку с выделенного текста. Открыть ссылку: Ctrl+щелчок.' }),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), ok),
    );
  });
}

function toggleBorders(): void {
  const { $from } = active().state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type === schema.nodes.table) {
      active().dispatch(active().state.tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, borders: !n.attrs.borders }));
      active().focus();
      return;
    }
  }
}

// ---------------------------------------------------------------- рисунки

async function insertImageFile(file: File): Promise<void> {
  const src = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  const dim = await new Promise<{ w: number; h: number }>((res) => {
    const img = new Image();
    img.onload = () => res({ w: img.naturalWidth || 200, h: img.naturalHeight || 150 });
    img.onerror = () => res({ w: 200, h: 150 });
    img.src = src;
  });
  // Не шире рабочей области страницы (96 dpi: 1 pt = 4/3 px).
  const maxW = ((curPage().w - curPage().left - curPage().right) * 4) / 3;
  const k = dim.w > maxW ? maxW / dim.w : 1;
  dispatchCmd(insertImage(src, Math.round(dim.w * k), Math.round(dim.h * k), file.name.replace(/\.[^.]+$/, '')));
}

$('xlsx-input').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (f) void insertXlsxFile(f);
});

$('image-input').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (f) void insertImageFile(f);
});

// ---------------------------------------------------------------- колонтитулы

function openHf(kind: HfKind, pageIndex = currentPage() - 1): void {
  closeHf();
  const first = meta.hf.differentFirst && pageIndex === 0;
  const box = pageBoxes(view)[pageIndex];
  const e = box?.eff ?? effPage();
  const sheetW = (view.dom as HTMLElement).offsetWidth;
  hfSession = openHfEditor({
    sheet: $('sheet'), kind, first, pageIndex, pageTop: box?.top ?? pageIndex * geometry(e).P, offsetX: box ? (box.left ?? 0) + (sheetW - box.W) / 2 : 0, page: e, hf: meta.hf,
    onChange: () => { refreshHf(); updateUi(); scheduleRecovery(); },
  });
  $('sheet').classList.add('hf-mode');
  view.setProps({ editable: () => !hfSession });
  paintHf();
  document.querySelectorAll<HTMLButtonElement>('#tabs .tab').forEach((t) => { if (t.textContent === 'Колонтитулы') t.click(); });
  updateUi();
}

function closeHf(): void {
  if (!hfSession) return;
  hfSession.close();
  hfSession = null;
  $('sheet').classList.remove('hf-mode');
  view.setProps({ editable: () => !hfSession });
  refreshHf();
  document.querySelectorAll<HTMLButtonElement>('#tabs .tab').forEach((t) => { if (t.textContent === 'Главная') t.click(); });
  view.focus();
  updateUi();
}

/** «Вставка → Номер страницы»: абзац с полем в нужном месте листа. */
function insertPageNumber(pos: string): void {
  closeHf();
  const [where, align] = pos.split('-');
  const kind: HfKind = where === 'header' ? 'header' : 'footer';
  const para = schema.nodes.paragraph.create({ align: align === 'left' ? null : align }, schema.nodes.field.create({ kind: 'page' }));
  const cur = kind === 'header' ? meta.hf.header : meta.hf.footer;
  const old = cur ? schema.nodeFromJSON(cur) : null;
  const blank = !old || (old.childCount === 1 && old.firstChild!.content.size === 0);
  const doc = schema.nodes.doc.create(null, blank ? [para] : [...old.content.content, para]);
  setHf(meta.hf, kind, false, doc.toJSON() as HfDoc);
  refreshHf();
  updateUi();
  scheduleRecovery();
  toast(`Номер страницы добавлен ${kind === 'header' ? 'в верхний' : 'в нижний'} колонтитул`);
}

/** Двойной щелчок по верхнему или нижнему полю листа открывает колонтитул; по тексту — закрывает. */
$('sheet').addEventListener('dblclick', (e) => {
  const rect = $('sheet').getBoundingClientRect();
  const scale = rect.width / ($('sheet') as HTMLElement).offsetWidth || 1;
  const boxes = pageBoxes(view);
  const y = (e.clientY - rect.top) / scale;
  const x = (e.clientX - rect.left) / scale;
  const pageW = (view.dom as HTMLElement).offsetWidth;
  // Листы рядами: лист под щелчком — и по горизонтали.
  const i = boxes.findIndex((b) => y >= b.top && y <= b.top + b.H && x >= (b.left ?? 0) && x <= (b.left ?? 0) + pageW);
  if (i < 0) return;
  const box = boxes[i];
  const eff = box.eff;
  const inPage = y - box.top;
  const side = (box.left ?? 0) + (pageW - box.W) / 2;
  if (hfSession && (e.target as HTMLElement).closest('.hf-edit')) return;
  if (inPage < eff.top * PX - 4) { e.preventDefault(); openHf('header', i); }
  else if (inPage > box.H - eff.bottom * PX + 4) { e.preventDefault(); openHf('footer', i); }
  else if (hfSession) closeHf();
  else if (e.clientX < rect.left + (side + eff.left * PX) * scale - 2 && e.clientX > rect.left + side * scale) {
    // Двойной щелчок на левом поле листа — метка у этого абзаца (Shift — зелёная, как в таблицах).
    const at = view.posAtCoords({ left: rect.left + (side + eff.left * PX + 12) * scale, top: e.clientY });
    if (!at) return;
    e.preventDefault();
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
    dispatchCmd(toggleFlag(e.shiftKey ? 'green' : 'red'));
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && hfSession && document.getElementById('dialog')!.hidden) closeHf(); });
// Esc выключает перо и ластик границ таблицы.
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pen.mode !== 'off') { pen.mode = 'off'; view.dispatch(view.state.tr); updateUi(); } });

// ---------------------------------------------------------------- печать

/** Печать по нашей вёрстке: страницы вплотную, поля внутри страницы, колонтитулы на каждом листе — как на экране. */
/** Листов в ряду до печати (печать всегда столбиком). */
let printPerRow = 0;

async function printPrepare(): Promise<void> {
  closeHf();
  layout.gap = 0;
  if (layout.perRow > 1) { printPerRow = layout.perRow; layout.perRow = 1; }
  replan(view);
  applyPage();
  await new Promise((r) => setTimeout(r, pagStats.items > 600 ? 400 : 120));
}

function printRestore(): void {
  if (layout.gap === 16) return;
  layout.gap = 16;
  if (printPerRow) { layout.perRow = printPerRow; printPerRow = 0; }
  replan(view);
  applyPage();
}

async function printDocument(): Promise<void> {
  // window.print в WebView Android не работает.
  if (isMobile) { toast('Печать и PDF на телефоне пока недоступны.'); return; }
  await printPrepare();
  window.addEventListener('afterprint', printRestore, { once: true });
  try {
    window.print();
  } finally {
    // Chromium (в том числе WebView2) возвращается из print() после закрытия окна печати; остальные — по afterprint.
    if (navigator.userAgent.includes('Chrome')) printRestore();
  }
}

// ---------------------------------------------------------------- поиск и замена

const findbar = $('findbar');

function openFind(withReplace: boolean): void {
  findbar.hidden = false;
  findbar.replaceChildren();
  if (!document.getElementById('fmt-fonts')) document.body.append(el('datalist', { id: 'fmt-fonts' }, ...OFFICE_FONTS.map((f) => el('option', { value: f }))));
  const q = el('input', { type: 'text', placeholder: 'Найти', value: findKey.getState(view.state)?.query ?? '' });
  const r = el('input', { type: 'text', placeholder: 'Заменить на' });
  const mc = el('input', { type: 'checkbox' });
  const count = el('span', { class: 'count' });
  // Условие по оформлению («Формат»): шрифт, кегль, Ж/К/Ч/зачёркнутый; и оформление для замены.
  const fmtRow = (title: string, withStrike: boolean) => {
    const font = el('input', { type: 'text', placeholder: 'Шрифт', title: 'Шрифт (любой, если пусто)'});
    font.setAttribute('list', 'fmt-fonts');
    const size = el('input', { type: 'number', placeholder: 'Кегль', min: '1', max: '400', step: '0.5' });
    const flags = (['strong', 'em', 'underline', ...(withStrike ? ['strike'] : [])] as const).map((k) => {
      const c = el('input', { type: 'checkbox' });
      return { k, c, label: el('label', { class: 'fmtflag' }, c, ({ strong: 'Ж', em: 'К', underline: 'Ч', strike: 'З' } as Record<string, string>)[k]) };
    });
    const get = (): Record<string, string | number | boolean> => {
      const o: Record<string, string | number | boolean> = {};
      if (font.value.trim()) o.font = font.value.trim();
      if (parseFloat(size.value) > 0) o.size = parseFloat(size.value);
      for (const f of flags) if (f.c.checked) o[f.k] = true;
      return o;
    };
    const row = el('div', { class: 'fmtrow' }, el('span', { class: 'fmttitle', textContent: title }), font, size, ...flags.map((f) => f.label));
    return { row, get, inputs: [font, size, ...flags.map((f) => f.c)] };
  };
  const sf = fmtRow('Искать с оформлением:', true);
  const rf = fmtRow('Заменить оформлением:', false);
  const fmtBox = el('div', { class: 'fmtbox' }, sf.row, ...(withReplace ? [rf.row] : []));
  fmtBox.hidden = true;
  const sync = () => {
    view.dispatch(view.state.tr.setMeta(findKey, { query: q.value, matchCase: mc.checked, fmt: fmtActive(sf.get()) ? sf.get() : null, current: -1 }));
    const s = findKey.getState(view.state)!;
    count.textContent = q.value || s.fmt ? `Найдено: ${s.matches.length}` : '';
  };
  q.addEventListener('input', sync);
  mc.addEventListener('change', sync);
  for (const i of sf.inputs) { i.addEventListener('input', sync); i.addEventListener('change', sync); }
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(view, e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') closeFind();
  });
  r.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFind(); });
  const replaceOne = () => {
    const s = findKey.getState(view.state)!;
    let idx = s.current;
    const sel = view.state.selection;
    if (idx < 0 || s.matches[idx]?.from !== sel.from || s.matches[idx]?.to !== sel.to) { findStep(view, 1); return; }
    replaceMatch(view, idx, r.value, rf.get());
    sync();
    findStep(view, 1);
    idx = -1;
  };
  const buttons = [
    el('button', { textContent: '↑', title: 'Предыдущее (Shift+Enter)', onclick: () => findStep(view, -1) }),
    el('button', { textContent: '↓', title: 'Следующее (Enter)', onclick: () => findStep(view, 1) }),
  ];
  const fmtBtn = el('button', { textContent: 'Формат', title: 'Искать и заменять по оформлению: шрифт, кегль, Ж/К/Ч', onclick: () => { fmtBox.hidden = !fmtBox.hidden; fmtBtn.classList.toggle('on', !fmtBox.hidden); } });
  const kids: (Node | string)[] = [q, ...buttons, el('label', {}, mc, ' Учитывать регистр'), fmtBtn, count];
  if (withReplace) {
    kids.push(r, el('button', { textContent: 'Заменить', onclick: replaceOne }), el('button', {
      textContent: 'Заменить все',
      onclick: () => { if (findKey.getState(view.state)?.matches.length) snap('before', `Перед «Заменить все» (${q.value} → ${r.value})`); const n = replaceAll(view, r.value, rf.get()); sync(); toast(`Заменено: ${n}`); },
    }));
  }
  kids.push(el('button', { textContent: '✕', title: 'Закрыть (Esc)', onclick: closeFind }));
  findbar.append(...kids, fmtBox);
  const sel = view.state.selection;
  if (!sel.empty && sel.$from.sameParent(sel.$to)) q.value = view.state.doc.textBetween(sel.from, sel.to);
  sync();
  q.focus();
  q.select();
}

function closeFind(): void {
  findbar.hidden = true;
  view.dispatch(view.state.tr.setMeta(findKey, { query: '', fmt: null, current: -1 }));
  view.focus();
}

// ---------------------------------------------------------------- файлы

function showNotice(text: string, actions: { label: string; run: () => void }[] = []): void {
  const n = $('notice');
  n.replaceChildren(el('span', { textContent: text }), ...actions.map((a) => el('button', { textContent: a.label, onclick: a.run })));
  n.hidden = false;
}

function hideNotice(): void {
  $('notice').hidden = true;
}

/** Документ считается большим, если его раскладка на страницы заметно задержит открытие (замеры: 20 000 абзацев ≈ 26 с). */
const isBigDoc = (doc: PMNode): boolean => doc.childCount > 4000 || doc.content.size > 600_000;

let busy: BusyOverlay | null = null;

/**
 * Окно «задумчивость» на время раскладки страниц большого документа. Раскладка идёт проходами, между ними окно обновляется;
 * «Отмена» срабатывает после текущего прохода: документ остаётся открытым без разбивки на страницы, её можно включить кнопкой в плашке.
 */
function startBusy(name: string): void {
  busy?.close();
  const ov = busyOverlay(textLogo, { title: 'Открываю документ', name, cancelLabel: 'Открыть без страниц' });
  busy = ov;
  ov.update('Раскладываю страницы…', null);
  paginationControl.deferFirst = true;
  paginationControl.onPass = (n, items, ms) => ov.update(`Раскладываю страницы: проход ${n}, элементов ${items}, ${(ms / 1000).toFixed(1)} с. Отмена сработает после прохода.`, null);
  const finish = () => { paginationControl.onPass = undefined; paginationControl.onDone = undefined; if (busy === ov) busy = null; ov.close(); };
  paginationControl.onDone = finish;
  void ov.cancelled.then(() => {
    if (busy !== ov) return;
    disablePagination(view);
    drawPapers(1, []);
    finish();
    showNotice('Документ большой, разбивка на страницы отключена: он открыт одним полотном, чтобы работать без задержек. Номера страниц и разрывы появятся после включения.', [
      { label: 'Разбить на страницы', run: () => { hideNotice(); paginationControl.off = false; startBusy(docName); replan(view); } },
      { label: 'Понятно', run: hideNotice },
    ]);
  });
}

function loadDoc(doc: PMNode, newMetaValue: DocMeta, name: string, dirty = false, hinfo?: { raw: string; key: string; mtime?: number }, extraNotes: string[] = []): void {
  paginationControl.off = false;
  if (isBigDoc(doc)) startBusy(name); else { busy?.close(); busy = null; }
  if (hfSession) { hfSession.close(); hfSession = null; $('sheet').classList.remove('hf-mode'); }
  setDocumentMacros(projectModules(newMetaValue.macros));
  meta = newMetaValue;
  meta.hf ??= newMeta().hf;
  hfPx = { header: measureHf(meta.hf, meta.page, 'header'), footer: measureHf(meta.hf, meta.page, 'footer') };
  docName = name;
  view.updateState(createState(doc, [trackingPlugin, boltTextPlugin, paginationPlugin, quotesPlugin, rulerPreviewPlugin, tabsPlugin, hiddenMarksPlugin, dictPlugin, formulasPlugin, penPlugin, mathPlugin, xrefPlugin]));
  applyPage();
  savedDoc = dirty ? emptyDoc() : doc;
  savedMeta = dirty ? '' : metaKey();
  hideNotice();
  dirtySince = 0;
  lastSavedAt = 0;
  const hn = hinfo ? adoptHistory(hinfo.raw, hinfo) : (() => { hist = V.emptyHistory(); histRev++; lastSnapDoc = view.state.doc; lastVersionAt = Date.now(); return null; })();
  const notes: string[] = [];
  const buttons: { label: string; run: () => void }[] = [{ label: 'Понятно', run: hideNotice }];
  if (meta.lossy.length) {
    const tail = desktop.isDesktop
      ? 'Поверх исходного файла сохранять нельзя — «Сохранить» предложит сохранить копию, в ней этих элементов не будет.'
      : 'Оригинал не изменится: «Сохранить» скачивает новую копию, в ней этих элементов не будет.';
    notes.push(`В этой версии не перенесено: ${meta.lossy.join('; ')}. ${tail}`);
  }
  notes.unshift(...extraNotes);
  if (hn) { notes.push(hn.text); buttons.unshift(...hn.buttons); }
  if (notes.length) showNotice(notes.join(' '), buttons);
  void warnMissingFonts(doc, meta);
  replan(view);
  updateStats();
  updateUi();
  view.focus();
}

/** Шрифты документа: прямое оформление текста, шрифт по умолчанию и колонтитулы (JSON ProseMirror). */
function docFonts(doc: PMNode, m: DocMeta): Set<string> {
  const out = new Set<string>([m.defaults.font]);
  doc.descendants((n) => { for (const mk of n.marks) if (mk.type.name === 'textStyle' && mk.attrs.font) out.add(mk.attrs.font as string); });
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.type === 'textStyle' && o.attrs && typeof (o.attrs as Record<string, unknown>).font === 'string') out.add((o.attrs as Record<string, string>).font);
      Object.values(o).forEach(walk);
    }
  };
  walk(m.hf);
  return out;
}

/** Предупредить о шрифтах, которых нет ни в системе, ни в программе (и нет аналога): «…показан шрифтом Y. Возможно
 *  нарушение отображения». Документ не меняется: в файле остаются прежние имена шрифтов. */
let fontCheck = 0;
async function warnMissingFonts(doc: PMNode, m: DocMeta): Promise<void> {
  const token = ++fontCheck;
  const list = await missingFonts(docFonts(doc, m));
  if (token !== fontCheck || !list.length) return;
  const text = missingFontsText(list);
  const n = $('notice');
  if (!n.hidden) n.firstElementChild?.append(' ' + text);
  else showNotice(text, [{ label: 'Понятно', run: hideNotice }]);
}

function newDocument(): void {
  void clearRecovery(docId);
  hist = V.emptyHistory();
  loadDoc(emptyDoc(), newMeta(), 'Документ1');
}

const templateHost: TemplateHost = {
  create: (doc, newMetaValue, name, fill) => { newFromWizard(doc, newMetaValue, name); if (fill) void fillToPageBottom(fill); },
  current: () => ({ bytes: exportDocx(view.state.doc, meta, docName), name: docName.replace(/\.docx$/i, '') }),
};

/** Пустыми строками перед последними `last` блоками прижать их к низу первой страницы (блок «Исполнитель» письма).
 *  Считается по вёрстке после отрисовки; в историю отмены не попадает — это часть шаблона. */
async function fillToPageBottom(last: number): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const doc = view.state.doc;
  if (doc.childCount <= last) return;
  let pos = 0;
  for (let i = 0; i < doc.childCount - last; i++) pos += doc.child(i).nodeSize;
  const lastDom = view.nodeDOM(doc.content.size - doc.lastChild!.nodeSize); // низ последнего блока
  const box = pageBoxes(view)[0];
  if (!(lastDom instanceof HTMLElement) || !box) return;
  const k = zoom;
  const sheet = $('sheet').getBoundingClientRect();
  const bottom = (lastDom.getBoundingClientRect().bottom - sheet.top) / k;
  const limit = box.top + box.H - box.eff.bottom * PX;
  // Высота пустой строки — по пустому абзацу шаблона с теми же настройками (вставляем и замеряем).
  const probe = schema.nodes.paragraph.create();
  const tr0 = view.state.tr.insert(pos, probe).setMeta('addToHistory', false);
  view.dispatch(tr0);
  const pDom = view.nodeDOM(pos) as HTMLElement | null;
  const lineH = pDom ? pDom.getBoundingClientRect().height / k : 0;
  const free = limit - bottom - lineH; // одна строка уже вставлена
  const more = lineH > 0 ? Math.max(0, Math.floor(free / lineH + 0.02)) : 0;
  let tr = view.state.tr.setMeta('addToHistory', false);
  if (more > 0) tr = tr.insert(pos, Array.from({ length: more }, () => schema.nodes.paragraph.create()));
  // Если исполнитель не поместился и с одной строкой — убираем пробную.
  if (free < -0.5) tr = tr.delete(pos, pos + probe.nodeSize);
  if (tr.docChanged) view.dispatch(tr);
}

function newFromWizard(doc: PMNode, newMetaValue: DocMeta, name: string): void {
  void clearRecovery(docId);
  hist = V.emptyHistory();
  loadDoc(doc, newMetaValue, name, true);
}

/** Если есть несохранённые правки — спрашивает; продолжает, когда можно. */
async function guardUnsaved(next: () => void): Promise<void> {
  if (!isDirty()) { next(); return; }
  dialog((box, close) => {
    box.append(
      el('h2', { textContent: 'Сохранить изменения?' }),
      el('p', { textContent: `В документе «${docName}» есть несохранённые изменения.` }),
      el('div', { class: 'dlg-actions' },
        el('button', { class: 'primary', textContent: 'Сохранить', onclick: async () => { close(); await save(); next(); } }),
        el('button', { class: 'danger', textContent: 'Не сохранять', onclick: () => { close(); next(); } }),
        el('button', { textContent: 'Отмена', onclick: close })),
    );
  });
}

$('file-input').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  try {
    const r = openAny(new Uint8Array(await f.arrayBuffer()), f.name);
    void clearRecovery(docId);
    // Файл не .docx (или спасён из повреждённого): документ новый и несохранённый, «Сохранить» предложит .docx.
    loadDoc(r.doc, r.meta, f.name.replace(/\.[a-z0-9]{1,8}$/i, ''), r.converted, r.converted ? undefined : { raw: r.history ?? '', key: f.name, mtime: f.lastModified }, r.notes);
    setDocumentMacros(r.macros);
  } catch (err) {
    dialog((box, close) => {
      box.append(
        el('h2', { textContent: 'Не удалось открыть файл' }),
        el('p', { textContent: `${f.name}: ${(err as Error).message}` }),
        el('div', { class: 'dlg-actions' }, el('button', { class: 'primary', textContent: 'Закрыть', onclick: close })),
      );
    });
  }
});

/** Сохранение: .docx собирается целиком и проверяется чтением, прежде чем отдаётся пользователю. */
async function save(asNew = false): Promise<void> {
  if (desktop.isDesktop) { await desktop.save(asNew); return; }
  try {
    let name = docName;
    let ext: 'docx' | 'docm' = meta.macros ? 'docm' : 'docx';
    if (asNew || docName === 'Документ1') {
      const choice = await chooseSaveFormat(view.state.doc, meta, { name: docName, withName: true });
      if (!choice) return;
      if (choice.format === 'pdf') { await printDocument(); return; }
      if (choice.format !== 'docx' && choice.format !== 'docm') { exportDownload(choice.format, choice.name); return; }
      ext = choice.format;
      name = choice.name;
    }
    const bytes = buildDocx(name, ext === 'docm');
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: FORMAT_INFO[ext].mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.${ext}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    docName = name;
    savedDoc = view.state.doc;
    savedMeta = metaKey();
    void clearRecovery(docId);
    afterSaved(`${name}.${ext}`);
    updateUi();
    toast(`Сохранено: ${name}.${ext}`);
  } catch (err) {
    rollbackSave();
    dialog((box, close) => {
      box.append(
        el('h2', { textContent: 'Не удалось сохранить' }),
        el('p', { textContent: `${(err as Error).message}. Документ остался открытым и не потерян.` }),
        el('div', { class: 'dlg-actions' }, el('button', { class: 'primary', textContent: 'Закрыть', onclick: close })),
      );
    });
  }
}

/** Экспорт в odt или rtf в браузере: файл скачивается, документ остаётся открытым как .docx и не считается сохранённым. */
function exportDownload(format: ExportFormat, name: string): void {
  const exp = exporterFor(format);
  if (!exp) { toast('Этот формат пока недоступен.'); return; }
  try {
    const bytes = exp.build(view.state.doc, meta, name);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: FORMAT_INFO[format].mime }));
    a.download = `${name}.${FORMAT_INFO[format].ext}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Сохранено: ${name}.${FORMAT_INFO[format].ext}. Документ в программе остался в .docx.`);
  } catch (err) {
    toast(`Не удалось сохранить: ${(err as Error).message}. Документ в программе не потерян.`);
  }
}

// ---------------------------------------------------------------- восстановление

function scheduleRecovery(): void {
  clearTimeout(recoveryTimer);
  recoveryTimer = window.setTimeout(persistRecovery, 1500);
}

function persistRecovery(): void {
  if (desktop.isDesktop) { void desktop.persist(); return; }
  if (!isDirty()) { void clearRecovery(docId); return; }
  void saveRecovery({ id: docId, name: docName, savedAt: Date.now(), doc: view.state.doc.toJSON(), meta, history: histText() });
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistRecovery(); });
// В настольной версии вопрос о сохранении и копию для восстановления ведёт desktop.ts.
if (!desktop.isDesktop) {
  window.addEventListener('beforeunload', (e) => {
    if (isDirty()) { persistRecovery(); e.preventDefault(); e.returnValue = ''; }
  });
}

async function offerRecovery(): Promise<void> {
  let list: RecoveryRecord[] = [];
  try { list = await listRecovery(); } catch { return; }
  list = list.filter((r) => r.id !== docId).sort((a, b) => b.savedAt - a.savedAt);
  if (!list.length) return;
  dialog((box, close) => {
    box.append(el('h2', { textContent: 'Восстановление документов' }), el('p', { textContent: 'Найдены документы, закрытые без сохранения. Восстановленная версия откроется в этом окне; исходные файлы не затронуты.' }));
    for (const r of list) {
      const when = new Date(r.savedAt).toLocaleString('ru-RU');
      box.append(el('div', { class: 'rec-item' },
        el('div', { class: 'rec-title', textContent: r.name }),
        el('div', { class: 'rec-meta', textContent: `Последняя копия: ${when}` }),
        el('div', { class: 'rec-buttons' },
          el('button', {
            class: 'primary', textContent: 'Восстановить',
            onclick: () => {
              try {
                const doc = schema.nodeFromJSON(r.doc);
                doc.check();
                close();
                loadDoc(doc, r.meta, `${r.name} (восстановлено)`, true);
                if (r.history) { hist = V.parse(r.history); histRev++; }
                void clearRecovery(r.id);
                persistRecovery();
              } catch {
                toast('Копию прочитать не удалось');
              }
            },
          }),
          el('button', { class: 'danger', textContent: 'Удалить копию', onclick: async () => { await clearRecovery(r.id); close(); void offerRecovery(); } }),
        )));
    }
    box.append(el('div', { class: 'rec-actions' }, el('button', { textContent: 'Решить позже', onclick: close })));
  }, false);
}

// ---------------------------------------------------------------- запуск

$('qa-save').innerHTML = ICONS.save_20 ?? '';
$('qa-print').innerHTML = ICONS.print_20 ?? '';
$('qa-undo').innerHTML = ICONS.arrow_undo_20 ?? '';
$('qa-redo').innerHTML = ICONS.arrow_redo_20 ?? '';
$('qa-save').addEventListener('click', () => run('file.save'));
$('qa-print').addEventListener('click', () => run('file.print'));
$('qa-undo').addEventListener('click', () => run('edit.undo'));
$('qa-redo').addEventListener('click', () => run('edit.redo'));
$('zoom-in').addEventListener('click', () => setZoom(zoom + 0.1));
$('zoom-out').addEventListener('click', () => setZoom(zoom - 0.1));
$('zoom-val').addEventListener('click', () => setZoom(1));

document.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  handleKey(e);
}, true);
// Масштаб страницы браузера запрещён: Ctrl+колесо меняет масштаб документа.
$('desk').addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(zoom + (e.deltaY < 0 ? 0.1 : -0.1));
}, { passive: false });
window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

// Выпадающие списки ленты должны отдавать фокус обратно в текст.
$('ribbon').addEventListener('change', () => setTimeout(() => view.focus(), 0));

initThemes();
document.documentElement.toggleAttribute('data-night-sheet', nightSheet);
initRuler({
  view: () => view, papers: () => $('papers'), zoom: () => zoom, pageIndex: () => Math.max(0, currentPage() - 1), page: () => curPage(),
  changePage: (next) => changePage(next), locked: () => !!hfSession,
  previewPage: (next) => {
    // Предпросмотр боковых полей: строки сразу перетекают. Только для документа из одного раздела;
    // верхнее и нижнее поле меняют разбиение на страницы — их показывают линейка и направляющая.
    if (sectionsOf(view.state.doc, meta.page).length > 1) return;
    const p = { ...effPage(), ...(next ?? {}) };
    view.dom.style.paddingLeft = `${p.left}pt`;
    view.dom.style.paddingRight = `${p.right}pt`;
  },
});
initImageTools({
  view: () => view, sheet: $('sheet'), boxes: () => pageBoxes(view), scale: () => zoom, relayout: layoutFloats, locked: () => !!hfSession,
  textWidth: () => (curPage().w - curPage().left - curPage().right) * PX, update: updateUi,
});
initTableMove({ view: () => view, sheet: $('sheet'), scale: () => zoom, locked: () => !!hfSession });
initFileMenu({
  info: () => ({ title: docName, path: desktop.isDesktop ? desktop.currentPath() : '', dirty: isDirty(), words: wordCount(), pages: pageCount(view), versions: hist.versions.length }),
  isDesktop: desktop.isDesktop,
  openPath: (path) => void desktop.openPath(path),
  create: (id) => {
    if (id == null) { run('file.new'); return; }
    const t = builtInTemplates().find((x) => x.id === id);
    if (!t) return;
    void guardUnsaved(() => { const b = t.build(); templateHost.create(b.doc, b.meta, b.name, b.fillBeforeLast); });
  },
  liveQuotes: () => liveQuotesOn,
  setLiveQuotes: (on) => { if (on !== liveQuotesOn) run('typo.live'); },
  applySettings: () => { updateUi(); refreshRibbon(); boltApply(); },
});
installInputMenu();
installProblemReport({ app: 'ENS-Text', version: APP_VERSION, extra: () => ({ zoom: document.getElementById('zoom-val')?.textContent }) });
initContextMenu({ view: () => view, sheet: $('sheet'), openLink: openHref, copyText: (t) => { void copyText(t).then(() => toast('Адрес ссылки скопирован')); } });
proofView(view);
initSpelling();
// Лента перерисована (другая вкладка): заново выставить значения списков (шрифт, размер, стиль…) по курсору.
onRibbonDrawn(() => { updateUi(); attachFontPicker(); });
initCommandSearch();
applyPage();
setZoom(1);
updateStats();
updateUi();

await loadFonts();
applyPage();
setRestoreFocus(() => view.focus());
if (desktop.isDesktop) {
  await desktop.start({
    name: () => docName,
    isDirty,
    isPristine: () => !isDirty() && view.state.doc.childCount === 1 && view.state.doc.firstChild!.content.size === 0,
    docxBytes: buildDocx,
    exportLosses: (format) => exportLosses(format, view.state.doc, meta),
    exportBytes: (format, name) => { const exp = exporterFor(format); if (!exp) throw new Error('этот формат пока недоступен'); return exp.build(view.state.doc, meta, name); },
    print: () => void printDocument(),
    rollbackSave,
    afterSaved: (key) => afterSaved(key),
    hasMacros: () => !!meta.macros,
    copyBytes: () => { snap('auto'); return exportDocx(view.state.doc, meta, docName, histText(), !!meta.macros); },
    snapshotJson: () => JSON.stringify({ doc: view.state.doc.toJSON(), meta, name: docName, history: histText() }),
    openBytes: (bytes, name, info) => {
      const r = openAny(bytes, info?.key ?? name);
      loadDoc(r.doc, r.meta, name, r.converted, info && !r.converted ? { raw: r.history ?? '', key: info.key, mtime: info.mtime } : undefined, r.notes);
      setDocumentMacros(r.macros, info?.key);
      return { lossy: r.meta.lossy, converted: r.converted };
    },
    restoreJson: (json, title) => {
      const r = JSON.parse(json) as { doc: Record<string, unknown>; meta: DocMeta; history?: string };
      const doc = schema.nodeFromJSON(r.doc);
      doc.check();
      loadDoc(doc, r.meta, title, true);
      if (r.history) { hist = V.parse(r.history); histRev++; }
    },
    markSaved: (name, ext = 'docx') => {
      docName = name;
      savedDoc = view.state.doc;
      savedMeta = metaKey();
      updateUi();
      toast(`Сохранено: ${name}.${ext}`);
    },
  });
} else {
  void offerRecovery();
}
// Телефон: страница А4 шире экрана — сразу показываем по ширине.
if (isMobile) setViewMode('width');

// Для автоматических проверок (Playwright): доступ к редактору из консоли.
// Помощник «У. Болт» (по настройке) и пасхалки — общие с ENS-Table (app/shared).
configureEggs({ name: 'ENS-Text', version: APP_VERSION, credits: ['Редактор текста: ProseMirror (MIT), DOCX — свой разбор и запись'] });
boltApply();

if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
  (window as unknown as Record<string, unknown>).ens = {
    ribbonApi: { renderRibbon, refreshContextTabs },
    view, schema, dialog, misspelled: misspelledWords, pm: { NodeSelection, TextSelection }, whatsNew: { parseNotes, showWhatsNew, closeWhatsNew }, changeCase, runMacro, openBytes: (bytes: Uint8Array, name: string, path?: string) => { const r = openAny(bytes, name); loadDoc(r.doc, r.meta, name, r.converted, undefined, r.notes); setDocumentMacros(r.macros, path); return { converted: r.converted, notes: r.notes }; }, unzip: unzipSync, zip: zipSync, pageBoxes: () => pageBoxes(view), findState: () => findKey.getState(view.state)!, pageCount: () => pageCount(view), pagStats, geometry: () => geometry(effPage()), PRESETS, hist: () => hist, snap, V, buildDocx, rollbackSave, historyHost, effPage, printPrepare, printRestore, hfSession: () => hfSession, PX, tabShifts: () => tabShifts(view.state), listCaptions: () => listCaptions(view.state.doc), listBookmarks: () => listBookmarks(view.state.doc), biblio: () => { const b = numbering(view.state.doc); return b.order.map((x) => [b.num.get(x.id), formatSource(x), b.cited.has(x.id)]); }, listRevisions: () => listRevisions(view.state.doc), revView: () => revView, compareSides, brokenXrefs: () => brokenXrefs(view.state.doc), listNotes: () => listNotes(view.state.doc), listThreads: () => listThreads(view.state.doc), sections: () => sections(view.state.doc), importDocx, openAny, exportBytes: (f: ExportFormat, name = "doc") => exporterFor(f)!.build(view.state.doc, meta, name), exportDocx, loadDoc, getMeta: () => meta, isDirty, run, A4, lastColor,
  };
}

// Заставка при запуске (общий каркас app/shared/src/splash.ts, логотип ENS-Text: перо пишет «Е»). В автоматических проверках её нет, там её включает ?splash=1.
if (!(navigator.webdriver && !location.search.includes('splash=1'))) {
  // Заставка показана ещё до загрузки скриптов; время общее от начала загрузки (настройка «длительность», 3 с по умолчанию),
  // но не короче, чем нужно перу, чтобы дописать «Е» (иначе на быстрой загрузке рисунок обрывался).
  const total = Math.min(10, Math.max(1, Number(settings.startupSplashSeconds) || 3)) * 1000;
  void showStartupSplash(textLogo, { durationMs: Math.max((textLogo.durationMs ?? 2400) + 300, total - performance.now()) });
}

// Политика организации для макросов читается один раз при запуске.
void initPolicy();
