// Документ в настольной версии: файл на диске, признак изменений, журнал для
// восстановления после сбоя (§7), вопрос «Сохранить?» при закрытии.
// В браузере те же функции работают без файлов: сохранение — скачиванием.

import { fromBytes, openCsv, openOtherFormat, openXlsx, type Model } from './engine';
import { APP_VERSION } from './version';
import { maybeConfetti } from '../../shared/src/eggs';
import { afterSave, beforeSave, onOpened, userName } from './changelog';
import { noteOpen } from './perfreport';
import { boltSlowOpen } from './bolt-table';
import { OpenCancelled, openErrorText, openXlsxLarge } from './open-xlsx';
import { bookCells, HUGE_SAVE_CELLS, skipXlsxSnapshot } from './snapshot-guard';
import { scheduleRecalcOnOpen } from './recalc-open';
import { xlsxInWorker } from './snapshot-xlsx';
import { ask, closeGuardLocal, setDialogProfile, isDesktop, osUserName, isTauri, startupFile, openWindow, pickFolder, recovery, type RecoverableDoc } from '../../shared/src/platform';
import { canSaveInPlace, fileName, inspectFile, isMobile, pickDocument, pickOpen, pickSave, readFile, saveFile, setupMobile } from '../../shared/src/mobile';
import { localeId, saveSettings, settings, updateShared } from '../../shared/src/settings';

export interface Doc {
  /** Идентификатор для папки восстановления: латиница, цифры, дефис. */
  id: string;
  path: string;
  title: string;
  modifiedMs: number;
  dirty: boolean;
  /** Книга восстановлена после сбоя: временные файлы удаляются, когда её сохранят. */
  recoveredFrom?: { session: string; id: string };
  /** В исходном файле есть то, что ENS-Table не сохраняет: поверх него не пишем без спроса (ADR-005). */
  lost?: string[];
}

/** В книге есть макросы (VBA). */
const hasMacros = (m: Model) => { try { return m.hasMacros?.() ?? false; } catch { return false; } };
/** Что из открытого файла не будет сохранено. */
const lostOf = (m: Model) => { try { return m.lostFeatures?.() ?? []; } catch { return []; } };
/** Байты книги; в .xlsx без макросов (Excel не откроет .xlsx с макросами). */
function bookBytes(m: Model, path: string): Uint8Array {
  if (hasMacros(m) && !/\.xlsm$/i.test(path) && m.toXlsxWithoutMacros) return m.toXlsxWithoutMacros();
  return m.toXlsx();
}

export interface Host {
  model(): Model;
  setModel(model: Model, doc: Doc): void;
  doc(): Doc;
  onDocChanged(): void;
  toast(text: string): void;
  /** Перейти к листу и диапазону (журнал изменений). */
  goTo(sheet: string, area: string): void;
  /** Перерисовать лист, строку формул и строку состояния (значения изменились). */
  refresh?(): void;
  /** Номер листа, который сейчас открыт. */
  currentSheet?(): number;
  /** Запасная копия в xlsx для этой книги отключена (большая книга) или снова включена: показать в строке состояния. */
  snapshotNote?(off: boolean): void;
}

const newId = () => `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function newDoc(title = 'Книга1'): Doc {
  return { id: newId(), path: '', title, modifiedMs: 0, dirty: false };
}

let host: Host;
let emptyQueue = 0;
let lastChange = 0;
let lastSnapshot = 0;
let changedSinceSnapshot = false;
/** Снимок этой книги уже есть: без него восстанавливать нечего. */
let hasSnapshot = false;

const baseName = (path: string) => fileName(path).replace(/\.(xlsx|xlsm)$/i, '');

/** Начать вести книгу: метаданные и первый снимок. */
async function track(): Promise<void> {
  const doc = host.doc();
  host.model().flushSendQueue();
  if (!isDesktop) return;
  await recovery.begin(doc.id, {
    source_path: doc.path, title: doc.title, source_modified_ms: doc.modifiedMs, snapshot_ms: 0, journal_entries: 0, format: APP_VERSION,
  });
  hasSnapshot = false;
  // Новую нетронутую книгу не предлагаем восстанавливать: снимок — с первой правки.
  if (doc.path || doc.dirty) await snapshot();
}

/** Снимок уже идёт: tick раз в секунду не должен начинать второй (теперь xlsx собирается в другом потоке и ждёт долго). */
let snapshotRun: Promise<void> | null = null;

function snapshot(): Promise<void> {
  return (snapshotRun ??= takeSnapshot().finally(() => { snapshotRun = null; }));
}

async function takeSnapshot(): Promise<void> {
  const m = host.model();
  const pending = m.flushSendQueue();
  if (pending.length > emptyQueue) markChanged();
  if (!isDesktop) return;
  const id = host.doc().id;
  const bytes = m.toBytes();
  const write = recovery.snapshot(id, bytes);
  snapshotWrite = write.then(() => {}, () => {});
  try { await write; } finally { snapshotWrite = null; }
  hasSnapshot = true;
  lastSnapshot = Date.now();
  changedSinceSnapshot = false;
  // Запасная копия в xlsx: её откроет и другая версия программы (после обновления). У очень больших книг её не строим:
  // `toXlsx` занимает гигабайты памяти и замораживает окно (ADR-026); основной снимок уже записан. Остальным она собирается
  // в рабочем потоке из того же снимка (`bytes`), чтобы окно не замирало (потоку для больших книг не даём: второй экземпляр
  // движка и копия книги удвоили бы память); если потока нет — как раньше, здесь же.
  const cells = bookCells(m);
  const big = skipXlsxSnapshot(m, cells);
  host.snapshotNote?.(big);
  if (!big) {
    try {
      const xlsx = (await xlsxInWorker(bytes)) ?? m.toXlsx();
      await recovery.snapshotXlsx(id, xlsx);
    } catch { /* основной снимок уже записан */ }
  }
}

/** Отметить книгу изменённой и для копии восстановления (изменения мимо истории правок, например макрос). */
export function markChanged(): void {
  lastChange = Date.now();
  changedSinceSnapshot = true;
  const doc = host.doc();
  if (!doc.dirty) {
    doc.dirty = true;
    host.onDocChanged();
  }
}

/** Запись в папку восстановления идёт или последняя не удалась: снимку на диске доверять нельзя (закрытие на РЕД ОС 7). */
let writing = 0;
let writeFailed = false;
/** Основной снимок сейчас пишется: он очищает журнал, поэтому новые правки дописываются после него. */
let snapshotWrite: Promise<void> | null = null;

async function writeJournal(diffs: Uint8Array): Promise<void> {
  writing++;
  const id = host.doc().id;
  try {
    // Первая правка новой книги — сразу полный снимок (в нём уже есть эта правка). Правки, сделанные,
    // пока снимок пишется, в него не вошли — они идут в журнал.
    if (!hasSnapshot && !snapshotWrite) await snapshot();
    else {
      if (snapshotWrite) await snapshotWrite;
      await recovery.append(id, diffs);
    }
    writeFailed = false;
  } catch (e) {
    writeFailed = true;
    host.toast(String(e));
  } finally {
    writing--;
  }
}

/**
 * Забрать новые правки из движка сейчас: отметить книгу изменённой и отправить их в журнал. Вызывается перед
 * любой проверкой «есть несохранённое?»: раз в секунду (tick) — поздно, окно успевают закрыть раньше.
 * Отметка ставится сразу, до возврата из функции; обещание — о записи в журнал.
 */
export function syncDirty(): Promise<void> {
  const diffs = host.model().flushSendQueue();
  if (diffs.length <= emptyQueue) return Promise.resolve();
  markChanged();
  return isDesktop ? writeJournal(diffs) : Promise.resolve();
}

/** Раз в секунду: правки — в журнал; снимок — по расписанию и после простоя. */
async function tick(): Promise<void> {
  await syncDirty();
  if (!isDesktop || !changedSinceSnapshot) return;
  const now = Date.now();
  const due = now - lastSnapshot >= settings.autosaveMinutes * 60_000;
  const idle = now - lastChange >= 30_000;
  if (due || idle) await snapshot().catch((e) => host.toast(String(e)));
}

/** Телефон: окно одно, поэтому перед заменой книги спрашиваем. `false` — остаёмся в текущей. */
async function leaveBook(): Promise<boolean> {
  await tick();
  const doc = host.doc();
  if (doc.dirty) {
    const choice = await askSave(doc.title);
    if (choice === 'cancel' || (choice === 'save' && !(await save()))) return false;
  }
  await recovery.forget(doc.id).catch(() => {});
  return true;
}

export async function newWindow(): Promise<void> {
  if (isMobile) {
    if (await leaveBook()) location.reload();
    return;
  }
  await openWindow('new=1', 'Книга');
}

export async function closeBook(): Promise<void> {
  if (!isTauri) {
    // Окно браузера закрывается его крестиком (вопрос о сохранении задаст браузер).
    window.close();
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().close(); // спросит «Сохранить изменения?»
}

export async function recoveryFolder(): Promise<string> {
  return isDesktop ? recovery.root() : '';
}

export async function chooseRecoveryFolder(): Promise<void> {
  const path = await pickFolder('Папка для временных файлов восстановления');
  if (!path) return;
  try {
    await recovery.setRoot(path);
    settings.recoveryRoot = path;
    saveSettings();
    await track();
  } catch (e) {
    host.toast(`Папка недоступна для записи: ${e}. Временные файлы остаются в прежней папке.`);
  }
}

export async function start(h: Host): Promise<void> {
  host = h;
  // «Всеядность»: в окне «Открыть» — все таблицы, которые ENS-Table понимает.
  setDialogProfile({
    app: 'ENS-Table',
    open: 'Открыть книгу',
    filters: [
      { name: 'Таблицы (xlsx, xlsm, xls, ods, csv)', extensions: ['xlsx', 'xlsm', 'xls', 'ods', 'csv'] },
      { name: 'Книги Excel', extensions: ['xlsx', 'xlsm'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  if (isDesktop && settings.recoveryRoot) {
    // Своя (например, сетевая) папка; если недоступна — остаёмся в профиле.
    await recovery.setRoot(settings.recoveryRoot).catch(() =>
      h.toast(`Папка восстановления «${settings.recoveryRoot}» недоступна — временные файлы пишутся в профиль пользователя.`));
  }
  emptyQueue = h.model().flushSendQueue().length;
  setInterval(() => void tick(), 1000);
  if (!isDesktop) {
    // Вкладка браузера: восстановления нет, поэтому закрытие и перезагрузку с несохранённым переспрашивает браузер.
    window.addEventListener('beforeunload', (e) => {
      void syncDirty();
      if (host.doc().dirty) { e.preventDefault(); e.returnValue = ''; }
    });
  }
  if (isDesktop) {
    setInterval(() => void recovery.heartbeat().catch(() => {}), 30_000);
    if (isMobile) {
      // Android может убить приложение в фоне без предупреждения: пишем всё, когда уходим.
      setupMobile({
        app: 'table', workArea: '#grid, .formula-bar, footer, .titlebar',
        onHide: () => void tick().then(() => (changedSinceSnapshot ? snapshot() : undefined)),
      });
    } else if (isTauri) {
      await setupClose();
      await setupWindowButtons();
    } else {
      setupCloseLocal();
    }
  }
  const params = new URLSearchParams(location.search);
  const open = params.get('open');
  const recover = params.get('recover');
  if (open) await openPath(open);
  else if (recover) {
    const [session, id] = recover.split('/');
    // reopen=1 — окно открыл помощник после вопроса «Сохранить изменения?» (РЕД ОС 7); save=1 — выбрано «Сохранить».
    const reopen = params.get('reopen') === '1';
    await restore(session, id, params.get('title') ?? 'Книга', reopen);
    if (reopen && params.get('save') === '1' && host.doc().dirty) await save();
  } else if (params.get('new')) {
    await track(); // новое окно: панель восстановления уже показана в первом
  } else {
    await track();
    const file = isDesktop ? await startupFile().catch(() => null) : null;
    if (file) await openPath(file);
    if (isDesktop) await offerRecovery();
  }
}

// --- Открытие ---

const KIND_NAMES: Record<string, string> = {
  docx: 'документ Word', pptx: 'презентация PowerPoint', odt: 'текстовый документ OpenDocument',
  ods: 'таблица OpenDocument (.ods)', 'xls-or-doc': 'файл старого формата (.xls или .doc)', csv: 'текст с разделителями (CSV)',
};

/** Браузер: книга в окне одна и на диске её нет — перед заменой спрашиваем. `false` — остаёмся в ней. */
export async function mayReplaceBook(): Promise<boolean> {
  void syncDirty();
  const doc = host.doc();
  if (!doc.dirty) return true;
  const choice = await askSave(doc.title);
  return choice === 'discard' || (choice === 'save' && await save());
}

export async function openDialog(): Promise<void> {
  if (!isDesktop) {
    if (await mayReplaceBook()) document.getElementById('file-input')!.click();
    return;
  }
  try {
    const path = await pickDocument();
    if (path) await openPath(path);
  } catch (e) {
    host.toast(String(e));
  }
}

export async function openPath(path: string): Promise<void> {
  void syncDirty(); // только что набранное не должно считаться пустой книгой
  const doc = host.doc();
  if (isMobile) {
    if ((doc.dirty || doc.path) && !(await leaveBook())) return;
  } else if (doc.dirty || doc.path) {
    // Текущая книга не пустая — открываем рядом, в новом окне, как Excel.
    await openWindow(`open=${encodeURIComponent(path)}`, baseName(path));
    return;
  }
  try {
    const info = await inspectFile(path);
    if (info.kind === 'ods' || info.kind === 'xls-or-doc' || info.kind === 'csv') {
      await openConverted(path, info.name, info.kind);
      return;
    }
    if (info.kind !== 'xlsx' && info.kind !== 'xlsm') {
      const what = KIND_NAMES[info.kind] ?? 'файл неизвестного формата';
      host.toast(`«${info.name}» — это ${what}, а не книга Excel. ENS-Table открывает .xlsx и .xlsm` +
        (info.kind === 'docx' ? '; документы Word будет открывать ENS-Text.' : '.'));
      return;
    }
    const t0 = performance.now();
    const bytes = await readFile(path);
    const t1 = performance.now();
    const model = await openXlsxLarge(bytes, info.name, localeId());
    const t2 = performance.now();
    if (isDesktop) await recovery.forget(doc.id).catch(() => {});
    const lost = lostOf(model);
    // Телефон: без права записи открытое считается копией.
    const ownPath = !isMobile || canSaveInPlace(path) ? path : '';
    host.setModel(model, { id: newId(), path: ownPath, title: baseName(path), modifiedMs: info.modified_ms, dirty: false, lost: lost.length ? lost : undefined });
    const t3 = performance.now();
    await track();
    const t4 = performance.now();
    try { model.clearEnsChanges(); } catch { /* старый движок */ } // подготовка листа после открытия — не правка
    onOpened(model, ownPath, await currentUser(), host);
    const t5 = performance.now();
    await updateLinks(true); // как Excel: значения из закрытых книг-источников — свежие
    scheduleRecalcOnOpen(model, () => host.model(), () => host.refresh?.(), (t) => host.toast(t));
    const t6 = performance.now();
    noteOpen({ bytes: bytes.length, readMs: Math.round(t1 - t0), parseMs: Math.round(t2 - t1), setModelMs: Math.round(t3 - t2), trackMs: Math.round(t4 - t3), afterOpenMs: Math.round(t5 - t4), linksMs: Math.round(t6 - t5), totalMs: Math.round(t6 - t0) });
    boltSlowOpen(t6 - t0);
    if (isMobile) {
      host.toast(ownPath ? '«Сохранить» запишет в этот же файл, прежнее содержимое останется в «Прежних версиях».'
        : 'Открыта копия: «Сохранить» запишет новый файл, исходный не изменится.');
    }
    if (info.readonly) host.toast('Файл только для чтения: изменения можно сохранить под другим именем.');
    if (lost.length) {
      host.toast(`В книге есть то, что ENS-Table пока не сохраняет: ${lost.join(', ')}. ` +
        'Исходный файл не будет перезаписан без вашего согласия: сохраняйте под другим именем.');
    }
  } catch (e) {
    host.toast(e instanceof OpenCancelled ? 'Открытие отменено.' : openErrorText(e, baseName(path)));
  }
}

/** `.xls`, `.ods`, `.csv` открываются как новая книга: исходный файл не перезаписывается,
 *  при сохранении будет создан .xlsx (оформление старых форматов не переносится — см. предупреждение). */
async function openConverted(path: string, name: string, kind: string): Promise<void> {
  const bytes = await readFile(path);
  const title = name.replace(/\.[^.]+$/, '');
  let model: Model;
  try {
    model = kind === 'csv' ? openCsv(bytes, title, localeId()) : openOtherFormat(bytes, title, localeId());
  } catch (e) {
    host.toast(kind === 'xls-or-doc'
      ? `«${name}» не похож на книгу Excel 97–2003: возможно, это документ Word (.doc).`
      : `Не удалось открыть «${name}»: ${String(e)}`);
    return;
  }
  const doc = host.doc();
  if (isDesktop) await recovery.forget(doc.id).catch(() => {});
  host.setModel(model, { id: newId(), path: '', title, modifiedMs: 0, dirty: false });
  await track();
  const lost = lostOf(model);
  host.toast(`«${name}» открыта как новая книга: при сохранении будет создан файл .xlsx, исходный файл не изменится.` +
    (lost.length ? ` Не переносится: ${lost.join('; ')}.` : ''));
}

/** Текущий лист в CSV: только значения, как их видно (Excel и Р7 сохраняют так же). */
async function exportCsv(path: string): Promise<boolean> {
  const m = host.model();
  const act = await choose('Сохранить лист в CSV?',
    'В CSV сохраняются только значения текущего листа, без формул, оформления и других листов. ' +
    'Книга останется открытой как есть — сохраните её и в .xlsx, чтобы ничего не потерять.',
    [['csv', 'Сохранить CSV'], ['cancel', 'Отмена']]);
  if (act !== 'csv' || !m.sheetToCsv) return false;
  try {
    await saveFile(path, m.sheetToCsv(host.currentSheet?.() ?? 0), 0, true);
    host.toast(`Лист сохранён в «${baseName(path)}».`);
    return true;
  } catch (e) {
    host.toast(String(e));
    return false;
  }
}

/** «Файл → Сохранить лист в CSV». */
export async function saveSheetCsv(): Promise<void> {
  const m = host.model(), doc = host.doc();
  if (!m.sheetToCsv) return;
  if (isDesktop) {
    const picked = await pickSave(`${doc.title}.csv`);
    if (!picked) return;
    if (isMobile) await inspectFile(picked).catch(() => {}); // имя выбранного файла; к content:// расширение не приписывают
    await exportCsv(isMobile || /\.csv$/i.test(picked) ? picked : `${picked}.csv`);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([new Uint8Array(m.sheetToCsv(host.currentSheet?.() ?? 0))], { type: 'text/csv' }));
  a.download = `${doc.title}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000); // имя файла теряется, если освободить сразу
  host.toast('В CSV сохранены только значения текущего листа.');
}

// --- Связи с другими книгами ---

/** Где искать книгу-источник: путь как записан, он же относительно папки книги, файл рядом с книгой. */
export function linkCandidates(target: string, file: string, bookPath: string): string[] {
  const sep = bookPath.includes('\\') ? '\\' : '/';
  const dir = bookPath.replace(/[\\/][^\\/]*$/, '');
  let t = target.replace(/^file:\/\/\/?/i, '');
  try { t = decodeURIComponent(t); } catch { /* путь без %-кодов */ }
  const out: string[] = [];
  if (/^([a-z]:[\\/]|[\\/])/i.test(t)) out.push(t);
  else if (dir) out.push(dir + sep + t.replace(/[\\/]/g, sep));
  if (dir) out.push(dir + sep + file); // всеядность: испорченный путь — ищем рядом с книгой
  return [...new Set(out)];
}

/** «Данные → Обновить связи»: значения ссылок на другие книги читаются из файлов-источников
 *  на диске (запускать их не нужно). `auto` — при открытии книги: без лишних сообщений. */
export async function updateLinks(auto = false): Promise<void> {
  const m = host.model();
  let books: { file: string; target: string }[] = [];
  try { books = m.externalBooks?.() ?? []; } catch { /* старый движок */ }
  if (!books.length) { if (!auto) host.toast('В книге нет ссылок на другие книги.'); return; }
  if (!isDesktop) { if (!auto) await pickSources(books); return; }
  const doc = host.doc();
  const ok: string[] = [], notFound: string[] = [], noSheets: string[] = [];
  for (const b of books) {
    let done = false;
    for (const p of linkCandidates(b.target, b.file, doc.path)) {
      let bytes: Uint8Array;
      try { bytes = await readFile(p); } catch { continue; }
      try {
        const missing = m.updateExternalBook!(b.file, bytes);
        noSheets.push(...missing.map((s) => `«${s}» в «${b.file}»`));
        ok.push(b.file);
      } catch (e) {
        host.toast(`«${b.file}» не удалось прочитать: ${String(e)}`);
      }
      done = true;
      break;
    }
    if (!done) notFound.push(b.file);
  }
  host.refresh?.();
  if (ok.length && !auto) doc.dirty = true;
  const parts: string[] = [];
  if (ok.length) parts.push(`Связи обновлены: ${ok.join(', ')}.`);
  if (notFound.length) parts.push(`Не найдены: ${notFound.join(', ')} — остались значения, сохранённые в книге.`);
  if (noSheets.length) parts.push(`Нет листов: ${noSheets.join(', ')}.`);
  if (!auto || notFound.length || noSheets.length) host.toast(parts.join(' '));
}

/** В браузере файлы с диска сами не читаются: пользователь выбирает книги-источники. */
function pickSources(books: { file: string; target: string }[]): Promise<void> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.xlsx,.xlsm';
    input.addEventListener('change', async () => {
      const m = host.model();
      const ok: string[] = [];
      for (const f of Array.from(input.files ?? [])) {
        const book = books.find((b) => b.file.toLowerCase() === f.name.toLowerCase());
        if (!book) { host.toast(`«${f.name}» — на эту книгу нет ссылок.`); continue; }
        try { m.updateExternalBook!(book.file, new Uint8Array(await f.arrayBuffer())); ok.push(book.file); }
        catch (e) { host.toast(`«${f.name}» не удалось прочитать: ${String(e)}`); }
      }
      host.refresh?.();
      if (ok.length) { host.doc().dirty = true; host.onDocChanged(); host.toast(`Связи обновлены: ${ok.join(', ')}.`); }
      resolve();
    });
    host.toast(`Выберите книги-источники: ${books.map((b) => b.file).join(', ')}.`);
    input.click();
  });
}

// --- Сохранение ---

export async function save(): Promise<boolean> {
  const doc = host.doc();
  if (!isDesktop) return download();
  // Восстановленная книга: первое сохранение — через «Сохранить как» (рядом с исходным файлом, если он был, иначе
  // в «Документах»), а не молча поверх исходного файла.
  if (!doc.path || doc.recoveredFrom) return saveAs();
  if (doc.lost?.length) {
    // ADR-005: поверх исходного файла с потерями не пишем — только «Сохранить как».
    const act = await choose(`Сохранить «${doc.title}» в новый файл?`,
      `В исходном файле есть то, что ENS-Table пока не сохраняет: ${doc.lost.join(', ')}. ` +
      'Если записать поверх него, это пропадёт. Сохраните книгу под другим именем — исходный файл останется как есть.',
      [['saveas', 'Сохранить как…'], ['cancel', 'Отмена']]);
    return act === 'saveas' ? saveAs() : false;
  }
  return writeTo(doc.path, false);
}

export async function saveAs(): Promise<boolean> {
  const doc = host.doc();
  if (!isDesktop) return download();
  const macros = hasMacros(host.model());
  const ext = macros ? '.xlsm' : '.xlsx';
  const name = `${doc.title.replace(/ \(восстановлено\)$/, '')}${ext}`;
  if (isMobile) {
    const uri = await pickSave(name);
    if (!uri) return false;
    await inspectFile(uri).catch(() => {}); // узнать имя, выбранное в системном окне
    if (macros && !/\.xlsm$/i.test(fileName(uri)) &&
      !(await ask('Имя файла не .xlsm: макросы в него не сохранятся. Сохранить без макросов?', 'Без макросов', 'Отмена'))) return false;
    return writeTo(uri, true);
  }
  const dir = doc.path ? doc.path.replace(/[\\/][^\\/]*$/, '') : '';
  const picked = await pickSave(dir ? `${dir}${doc.path.includes('\\') ? '\\' : '/'}${name}` : name);
  if (!picked) return false;
  if (/\.csv$/i.test(picked)) return exportCsv(picked);
  // в старые форматы ENS-Table не пишет: .xls и .ods → .xlsx
  let path = /\.xls[xm]$/i.test(picked) ? picked : `${picked.replace(/\.(xls|ods)$/i, '')}${ext}`;
  if (macros && /\.xlsx$/i.test(path)) {
    const act = await choose('В книге есть макросы',
      'В формате .xlsx макросы не сохраняются. Сохранить книгу как .xlsm, чтобы они остались?',
      [['xlsm', 'Сохранить как .xlsm'], ['xlsx', 'Без макросов (.xlsx)'], ['cancel', 'Отмена']]);
    if (act === 'cancel') return false;
    if (act === 'xlsm') path = path.replace(/\.xlsx$/i, '.xlsm');
  }
  return writeTo(path, true);
}

/**
 * Записать обезличенную копию и файл соответствия (ADR-021). Документ приложения не трогаем: путь, заголовок и признак
 * «изменён» остаются прежними; исходный файл перезаписать нельзя. Ответ — куда записано, `null` — отмена.
 */
export async function saveAnonymizedFiles(files: { name: string; bytes: Uint8Array }[]): Promise<string[] | null> {
  const doc = host.doc();
  if (!isDesktop) {
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([new Uint8Array(f.bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = f.name;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    return files.map((f) => f.name);
  }
  if (isMobile) {
    // Каждый файл пользователь создаёт сам в системном окне: исходный так не перезаписать.
    const saved: string[] = [];
    for (const f of files) {
      const uri = await pickSave(f.name);
      if (!uri) return saved.length ? saved : null;
      try { await saveFile(uri, f.bytes, 0); } catch (e) { host.toast(String(e)); return saved.length ? saved : null; }
      saved.push(f.name);
    }
    return saved;
  }
  const dir = doc.path ? doc.path.replace(/[\\/][^\\/]*$/, '') : '';
  const sep = doc.path.includes('\\') ? '\\' : '/';
  const picked = await pickSave(dir ? `${dir}${sep}${files[0].name}` : files[0].name);
  if (!picked) return null;
  const main = /\.xlsx$/i.test(picked) ? picked : `${picked.replace(/\.(xls|xlsm|ods)$/i, '')}.xlsx`;
  const mapPath = main.replace(/\.xlsx$/i, '.ensmap.xlsx');
  const same = (a: string, b: string) => !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
  if (same(main, doc.path) || same(mapPath, doc.path)) {
    host.toast('Исходный файл перезаписывать нельзя: выберите другое имя.');
    return null;
  }
  const written: string[] = [];
  for (const [path, bytes] of [[main, files[0].bytes], [mapPath, files[1].bytes]] as const) {
    try {
      await saveFile(path, bytes, 0);
    } catch (e) {
      if (!String(e).includes('CHANGED_ON_DISK')) { host.toast(String(e)); return written.length ? written : null; }
      if (!(await ask(`Файл «${path.split(/[\\/]/).pop()}» уже есть. Перезаписать его?`, 'Перезаписать', 'Отмена'))) return written.length ? written : null;
      try { await saveFile(path, bytes, 0, true); } catch (e2) { host.toast(String(e2)); return written.length ? written : null; }
    }
    written.push(path);
  }
  return written;
}

/** Сохранить небольшой текстовый файл (отчёт о скорости): в браузере — скачивание, в окне — выбор места. Ответ — куда записано. */
export async function saveTextFile(name: string, text: string): Promise<string | null> {
  const bytes = new TextEncoder().encode(text);
  if (!isDesktop) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return name;
  }
  const doc = host.doc();
  const dir = doc.path ? doc.path.replace(/[\\/][^\\/]*$/, '') : '';
  const sep = doc.path.includes('\\') ? '\\' : '/';
  const picked = await pickSave(dir ? `${dir}${sep}${name}` : name);
  if (!picked) return null;
  await saveFile(picked, bytes, 0, true);
  return picked;
}

let osName: Promise<string> | null = null;
/** Кто сохраняет — для журнала изменений: имя из «Параметров» или из системы. */
export async function currentUser(): Promise<string> {
  osName ??= osUserName();
  return userName(await osName);
}

/** Пасхалка: первое сохранение книги на 1000+ строк. */
function celebrate(m: Model): void {
  try {
    const rows = Math.max(0, ...m.getWorksheetsProperties().map((_, i) => m.getSheetDimension(i)[2]));
    maybeConfetti(rows);
  } catch { /* пасхалка — не повод для ошибки */ }
}

async function writeTo(path: string, isNew: boolean): Promise<boolean> {
  const m = host.model();
  if (!(await confirmHugeSave(m))) return false;
  const oldLog = beforeSave(m, await currentUser());
  const ok = await writeBytes(path, isNew);
  if (ok) { afterSave(m, path); celebrate(m); }
  else m.setChangeLog(oldLog);
  return ok;
}

/** Книга в десятки миллионов ячеек: запись xlsx занимает гигабайты памяти, спрашиваем до начала (данные пользователя важнее). */
async function confirmHugeSave(m: Model): Promise<boolean> {
  const cells = bookCells(m);
  if (cells <= HUGE_SAVE_CELLS) return true;
  const gb = Math.round((cells * 140) / 1e8) / 10;
  return ask(`В книге ${(cells / 1e6).toFixed(1).replace('.', ',')} млн ячеек: сохранение займёт много памяти (около ${gb} ГБ) и времени, окно на это время замрёт. ` +
    'Закройте другие программы и убедитесь, что оперативной памяти достаточно, иначе сохранение может не завершиться. Продолжить?', 'Сохранить', 'Отмена');
}

async function writeBytes(path: string, isNew: boolean): Promise<boolean> {
  const doc = host.doc();
  void syncDirty(); // правки, вошедшие в файл, не должны потом снова пометить книгу изменённой
  const bytes = bookBytes(host.model(), fileName(path));
  const expected = isNew ? 0 : doc.modifiedMs;
  try {
    doc.modifiedMs = await saveFile(path, bytes, expected);
  } catch (e) {
    if (String(e).includes('CHANGED_ON_DISK')) {
      const overwrite = await ask(
        `Файл «${baseName(path)}» изменён другой программой или пользователем после того, как вы его открыли.\n\n` +
          'Перезаписать его вашей версией? Чтобы сохранить обе версии, выберите «Отмена» и затем «Сохранить как».',
        'Перезаписать', 'Отмена');
      if (!overwrite) return false;
      try {
        doc.modifiedMs = await saveFile(path, bytes, 0, true);
      } catch (e2) {
        host.toast(String(e2));
        return false;
      }
    } else {
      host.toast(String(e));
      return false;
    }
  }
  doc.path = path;
  doc.title = baseName(path);
  doc.dirty = false;
  doc.lost = undefined; // новый файл записан ENS-Table: в нём нечему теряться
  if (!isMobile) rememberRecent(path, doc.title); // content:// после перезапуска недоступен
  if (doc.recoveredFrom) {
    await recovery.discard(doc.recoveredFrom.session, doc.recoveredFrom.id).catch(() => {});
    doc.recoveredFrom = undefined;
  }
  host.onDocChanged();
  // Сохранённая версия — новая точка отсчёта для восстановления.
  await recovery.begin(doc.id, {
    source_path: doc.path, title: doc.title, source_modified_ms: doc.modifiedMs, snapshot_ms: 0, journal_entries: 0, format: APP_VERSION,
  });
  await snapshot();
  return true;
}

/** Список «Последние» в меню «Файл». */
export function rememberRecent(path: string, title: string): void {
  updateShared('recent', (list) => [{ path, title }, ...list.filter((r) => r.path !== path)].slice(0, 12));
}

/** Закрепить файл или папку в «Файл → Открыть». */
export function pin(path: string, title: string, kind: 'file' | 'folder'): void {
  updateShared('pinned', (list) => [...list.filter((p) => p.path !== path), { path, title, kind }]);
}

export function unpin(path: string): void {
  updateShared('pinned', (list) => list.filter((p) => p.path !== path));
}

const folderName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

export async function pinFile(): Promise<void> {
  const path = await pickOpen();
  if (path) pin(path, baseName(path), 'file');
}

export async function pinFolder(): Promise<void> {
  const path = await pickFolder('Папка для закрепления');
  if (path) pin(path, folderName(path), 'folder');
}

/** Открыть книгу из закреплённой папки: окно выбора файла начинается в ней. */
export async function openFromFolder(dir: string): Promise<void> {
  const path = await pickOpen(dir);
  if (path) await openPath(path);
}

async function download(): Promise<boolean> {
  void syncDirty(); // правки, вошедшие в копию, не должны потом снова пометить книгу изменённой
  const doc = host.doc();
  beforeSave(host.model(), await currentUser());
  afterSave(host.model(), ''); celebrate(host.model());
  const a = document.createElement('a');
  const macros = hasMacros(host.model());
  a.href = URL.createObjectURL(new Blob([new Uint8Array(host.model().toXlsx())], {
    type: macros ? 'application/vnd.ms-excel.sheet.macroEnabled.12' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  a.download = `${doc.title}${macros ? '.xlsm' : '.xlsx'}`;
  a.click();
  URL.revokeObjectURL(a.href);
  doc.dirty = false;
  host.onDocChanged();
  return true;
}

// --- Восстановление после сбоя ---

async function restore(session: string, id: string, title: string, reopen = false): Promise<void> {
  try {
    const list = await recovery.list();
    // Книга своего сеанса (окно открыл помощник) в list() не попадает.
    const meta = list.find((d) => d.session === session && d.id === id)?.meta
      ?? (reopen ? await recovery.meta(session, id).catch(() => undefined) : undefined);
    let model: Model;
    try {
      // Снимок и журнал — во внутреннем формате этой версии программы.
      if (meta && (meta.format ?? '') !== APP_VERSION) throw new Error('другая версия');
      const data = await recovery.load(session, id);
      model = fromBytes(data.snapshot);
      for (const frame of data.journal) model.applyExternalDiffs(frame);
    } catch (e) {
      // Другая версия (или повреждённый снимок): запасная копия в xlsx.
      if (!meta?.xlsx_ms) throw e;
      model = openXlsx(await recovery.loadXlsx(session, id), `${meta.title}.xlsx`, localeId());
      host.toast(`Книга восстановлена из запасной копии на ${fmtTime(meta.xlsx_ms)} (снимок сделан версией ${meta.format || 'до 1.0'}). Правки после этого времени могли не сохраниться.`);
    }
    model.evaluate();
    host.setModel(model, {
      id: newId(), path: meta?.source_path ?? '', title: reopen ? (meta?.title ?? title) : `${meta?.title ?? title} (восстановлено)`,
      modifiedMs: meta?.source_modified_ms ?? 0, dirty: true, recoveredFrom: { session, id },
    });
    await track();
    markChanged();
    // Окно открыто заново: книгу теперь ведёт это окно, прежний снимок удаляем — но только когда новый уже записан.
    if (reopen && hasSnapshot && !writeFailed) {
      await recovery.discard(session, id).catch(() => {});
      host.doc().recoveredFrom = undefined;
    }
  } catch (e) {
    // Снимок от прежней версии (формат меняется при обновлениях): файлы не удаляем —
    // их можно восстановить в той версии, а исходная книга не менялась.
    host.toast(`Не удалось восстановить книгу: ${e}. Возможно, снимок сделан другой версией программы — временные файлы сохранены, исходный файл не изменялся.`);
  }
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function offerRecovery(): Promise<void> {
  const list = await recovery.list().catch(() => [] as RecoverableDoc[]);
  if (!list.length) return;
  const panel = document.getElementById('recovery')!;
  const render = (docs: RecoverableDoc[]) => {
    if (!docs.length) { panel.hidden = true; return; }
    panel.innerHTML = `
      <div class="modal">
        <h2>Восстановление документов</h2>
        <p>Программа была закрыта аварийно. Эти книги можно восстановить на момент сбоя.
           Исходные файлы не изменялись — откройте обе версии и сохраните нужную.</p>
        <div class="rec-list"></div>
        <div class="rec-actions">
          <button data-act="later">Решить позже</button>
          <button data-act="discard-all" class="danger">Удалить все временные файлы</button>
        </div>
      </div>`;
    const host = panel.querySelector('.rec-list')!;
    for (const d of docs) {
      const row = document.createElement('div');
      row.className = 'rec-item';
      row.innerHTML = `
        <div class="rec-title">${escapeHtml(d.meta.title)}</div>
        <div class="rec-meta">${d.meta.source_path ? escapeHtml(d.meta.source_path) : 'новая книга, не сохранялась'}<br>
          сбой: ${fmtTime(d.crashed_ms)}, последний снимок: ${d.meta.snapshot_ms ? fmtTime(d.meta.snapshot_ms) : '—'}
          ${d.source_changed ? '<br><b>Исходный файл менялся после открытия.</b>' : ''}</div>
        <div class="rec-buttons">
          <button data-act="restore">Открыть восстановленную</button>
          ${d.source_exists ? '<button data-act="original">Открыть исходную рядом</button>' : ''}
          <button data-act="discard" class="danger">Удалить временные файлы</button>
        </div>`;
      row.addEventListener('click', async (e) => {
        const act = (e.target as HTMLElement).dataset.act;
        if (act === 'restore') {
          void syncDirty();
          const doc = window.__ensDoc?.();
          if (doc && !doc.dirty && !doc.path) await restore(d.session, d.id, d.meta.title);
          else if (isMobile) { if (!(await leaveBook())) return; await restore(d.session, d.id, d.meta.title); }
          else await openWindow(`recover=${d.session}/${d.id}&title=${encodeURIComponent(d.meta.title)}`, d.meta.title);
          render(docs.filter((x) => x !== d));
        } else if (act === 'original') {
          await openWindow(`open=${encodeURIComponent(d.meta.source_path)}`, `${d.meta.title} (исходная)`);
        } else if (act === 'discard') {
          if (await ask(`Удалить временные файлы книги «${d.meta.title}»? Останется только версия, сохранённая вами.`, 'Удалить', 'Отмена')) {
            await recovery.discard(d.session, d.id);
            render(docs.filter((x) => x !== d));
          }
        }
      });
      host.append(row);
    }
    panel.querySelector('[data-act="later"]')!.addEventListener('click', () => (panel.hidden = true));
    panel.querySelector('[data-act="discard-all"]')!.addEventListener('click', async () => {
      if (await ask('Удалить временные файлы всех книг из списка? Останутся только версии, сохранённые вами.', 'Удалить все', 'Отмена')) {
        for (const d of docs) await recovery.discard(d.session, d.id).catch(() => {});
        panel.hidden = true;
      }
    });
    panel.hidden = false;
  };
  render(list);
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

declare global {
  interface Window { __ensDoc?: () => Doc }
}

// --- Кнопки окна в зелёной строке (системный заголовок убран) ---

async function setupWindowButtons(): Promise<void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const win = getCurrentWindow();
  const box = document.getElementById('window-buttons')!;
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

// --- Закрытие окна в версии для РЕД ОС 7 (окно Chromium) ---

function setupCloseLocal(): void {
  // «Сохранить изменения?» спросит помощник после закрытия окна, если все правки уже на диске
  // (снимок и журнал). Иначе — запасной путь: браузер спросит «Покинуть сайт?», а временные файлы останутся.
  closeGuardLocal(
    // Правка, сделанная только что, забирается до вопроса «изменена ли книга»: запись в журнал начинается здесь же.
    () => { void syncDirty(); const d = host.doc(); return { id: d.id, title: d.title, dirty: d.dirty }; },
    () => hasSnapshot && writing === 0 && !writeFailed,
    () => {}, // дописывать нечего: запись уже идёт
  );
}

// --- Закрытие окна ---

async function setupClose(): Promise<void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const { getAllWebviewWindows } = await import('@tauri-apps/api/webviewWindow');
  const win = getCurrentWindow();
  await win.onCloseRequested(async (event) => {
    event.preventDefault();
    await tick();
    const doc = host.doc();
    if (doc.dirty) {
      const choice = await askSave(doc.title);
      if (choice === 'cancel') return;
      if (choice === 'save' && !(await save())) return;
    }
    await recovery.forget(doc.id).catch(() => {});
    if ((await getAllWebviewWindows()).length <= 1) await recovery.endSession().catch(() => {});
    await win.destroy();
  });
}

/** Окно с вопросом и кнопками; первая — основная. Закрыть нечем, кроме кнопок. */
function choose<T extends string>(title: string, text: string, buttons: [T, string][]): Promise<T> {
  const panel = document.getElementById('recovery')!;
  panel.innerHTML = `
    <div class="modal small">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(text)}</p>
      <div class="rec-actions">
        ${buttons.map(([act, label], i) => `<button data-act="${act}"${i === 0 ? ' class="primary"' : ''}>${escapeHtml(label)}</button>`).join('')}
      </div>
    </div>`;
  panel.hidden = false;
  return new Promise((resolve) => {
    panel.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        panel.hidden = true;
        resolve(b.dataset.act as T);
      }));
  });
}

/** «Сохранить изменения?» — три кнопки, как в Excel. */
function askSave(title: string): Promise<'save' | 'discard' | 'cancel'> {
  const panel = document.getElementById('recovery')!;
  panel.innerHTML = `
    <div class="modal small">
      <h2>Сохранить изменения в «${escapeHtml(title)}»?</h2>
      <p>Если не сохранить, изменения будут потеряны.</p>
      <div class="rec-actions">
        <button data-act="save" class="primary">Сохранить</button>
        <button data-act="discard">Не сохранять</button>
        <button data-act="cancel">Отмена</button>
      </div>
    </div>`;
  panel.hidden = false;
  return new Promise((resolve) => {
    panel.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        panel.hidden = true;
        resolve(b.dataset.act as 'save' | 'discard' | 'cancel');
      }));
  });
}
