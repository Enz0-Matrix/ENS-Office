// SPDX-License-Identifier: AGPL-3.0-or-later
// Настольная работа (оболочка Tauri и помощник РЕД ОС 7): открыть и сохранить настоящие файлы, копии для
// восстановления после сбоя, вопрос при закрытии окна. В обычном браузере всё это не нужно (ADR-042).
//
// Правило сохранности: открытый файл перезаписывается только после отдельного вопроса и с копией прежнего
// содержимого; «Сохранить» по умолчанию предлагает новое имя «… (изменён).pdf».

import * as platform from '../../shared/src/platform';
import { canSaveInPlace, fileName, inspectFile, isMobile, pickDocument, pickOpen, pickSave, readFile, saveFile, setupMobile } from '../../shared/src/mobile';

export const isDesktop = platform.isDesktop;

export interface DesktopHost {
  name(): string;
  dirty(): boolean;
  /** В открытом файле есть электронная подпись. */
  signed(): boolean;
  /** Текущее состояние документа в байтах PDF. */
  bytes(): Promise<Uint8Array>;
  openBytes(bytes: Uint8Array, name: string): Promise<boolean>;
  /** Записано на диск: имя файла и то, что изменения сохранены. */
  saved(name: string): void;
  /** Файл открыт или сохранён — в список «Последние». */
  remember(path: string): void;
  /** Восстановленная копия: она ещё нигде не сохранена. */
  restored(): void;
  toast(text: string): void;
  notice(text: string, actions: { label: string; run: () => void }[]): void;
}

let host: DesktopHost;
/** Откуда открыт документ, куда его сохраняют и время изменения этого файла. */
let source = '';
let target = '';
let modified = 0;

const baseName = fileName;
const samePath = (a: string, b: string): boolean => (/^[a-z]:/i.test(a) ? a.toLowerCase() === b.toLowerCase() : a === b);

export async function openPath(path: string): Promise<void> {
  try {
    const bytes = await readFile(path);
    const info = await inspectFile(path);
    if (!await host.openBytes(bytes, baseName(path))) return;
    source = path;
    target = '';
    modified = info.modified_ms;
    host.remember(path);
  } catch (e) {
    host.toast(String((e as Error).message ?? e));
  }
}

/** Файл, с которым связан документ: сохранённый, а до первого сохранения — открытый. */
export const path = (): string => target || source;

export async function open(): Promise<void> {
  try {
    const path = isMobile ? await pickDocument() : await pickOpen(undefined, 'Открыть PDF');
    if (path) await openPath(path);
  } catch (e) {
    host.toast(String((e as Error).message ?? e));
  }
}

/** Документ открыт не с диска (перетащили в окно): пути нет, «Сохранить» спросит имя. */
export function forgetPath(): void {
  source = target = '';
  modified = 0;
}

/** Телефон: открытый с правом записи файл можно записать на место. Подписанный — нет: подпись стала бы недействительной. */
const inPlace = (path: string): boolean => isMobile && canSaveInPlace(path);

export async function save(): Promise<boolean> {
  if (target) return write(target);
  if (source && inPlace(source) && !host.signed()) {
    // Правило ENS-PDF: поверх исходного файла только после отдельного вопроса.
    const over = await platform.ask(`Записать поверх «${baseName(source)}»? Прежнее содержимое останется в «Прежних версиях».`, 'Записать поверх', 'В новый файл');
    if (over) return write(source);
  }
  return saveAs();
}

export async function saveAs(): Promise<boolean> {
  const name = `${host.name().replace(/\.pdf$/i, '')} (изменён).pdf`;
  const dir = source.slice(0, source.length - baseName(source).length);
  // Телефон: в адресе content:// нет ни папки, ни имени.
  const path = await pickSave(target || (source && !isMobile ? dir + name : name));
  if (!path) return false;
  if (isMobile) await inspectFile(path).catch(() => {});
  if (source && samePath(path, source) && !samePath(path, target)) {
    if (!await platform.ask(`Записать поверх исходного файла «${baseName(path)}»? Прежнее содержимое останется в «Копиях на диске».`, 'Записать поверх', 'Отмена')) return false;
  }
  return write(path);
}

async function write(path: string): Promise<boolean> {
  try {
    const bytes = await host.bytes();
    const own = samePath(path, target);
    // Перед первой записью поверх исходного — копия прежнего содержимого.
    // На телефоне копию пишет общий слой (без неё он файл не трогает) и сам замечает чужую правку.
    if (source && samePath(path, source) && !own && !inPlace(path)) await platform.historyStore('backup', baseName(path), await readFile(path));
    // Свой файл проверяем по времени изменения: если его поменяли снаружи, молча не затираем.
    const expected = own || (source && samePath(path, source)) ? modified : 0;
    modified = await saveFile(path, bytes, expected, expected === 0 && !inPlace(path));
    target = path;
    host.saved(baseName(path));
    host.remember(path);
    void forget();
    return true;
  } catch (e) {
    const text = String((e as Error).message ?? e);
    if (text.includes('CHANGED_ON_DISK')) {
      host.toast('Файл изменили, пока он был открыт здесь: выберите другое имя, чтобы ничего не потерять.');
      target = source = '';
      return saveAs();
    }
    host.toast(text);
    return false;
  }
}

// ---------- восстановление и закрытие окна ----------

const id = `d${Date.now().toString(36)}`;
let tracked = false;
let revision = 0;
let written = -1;
let timer = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Вызывать после каждого изменения и сохранения. */
export function touch(): void {
  if (!isDesktop || !host) return;
  revision++;
  clearTimeout(timer);
  timer = window.setTimeout(() => void persist(), 1500);
}

function persist(): Promise<unknown> {
  queue = queue.then(async () => {
    if (!host.dirty()) { await forget(); written = revision; return; }
    const at = revision;
    if (!tracked) {
      await platform.recovery.begin(id, { source_path: source, title: host.name(), source_modified_ms: modified, snapshot_ms: 0, journal_entries: 0, format: 'pdf' });
      tracked = true;
    }
    const bytes = await host.bytes();
    await platform.recovery.snapshot(id, bytes);
    // Помощник РЕД ОС 7 при «Не сохранять» берёт запасную копию отсюда: без неё не удалил бы снимок.
    await platform.recovery.snapshotXlsx(id, bytes);
    written = at;
  }).catch(() => { /* не записалось — вопрос при закрытии задаст сам браузер */ });
  return queue;
}

async function forget(): Promise<void> {
  if (!tracked) return;
  tracked = false;
  await platform.recovery.forget(id).catch(() => {});
}

async function restore(session: string, old: string, title: string): Promise<boolean> {
  const { snapshot } = await platform.recovery.load(session, old);
  const meta = platform.isLocalApp ? await platform.recovery.meta(session, old).catch(() => null) : null;
  if (!await host.openBytes(snapshot, title)) return false;
  source = meta?.source_path ?? '';
  target = '';
  modified = meta?.source_modified_ms ?? 0;
  host.restored();
  await persist();
  // Старую копию удаляем, только когда новая записана.
  if (tracked) await platform.recovery.discard(session, old).catch(() => {});
  return true;
}

async function offerCrashed(): Promise<void> {
  const list = (await platform.recovery.list().catch(() => [])).filter((d) => d.meta.format === 'pdf');
  if (!list.length) return;
  const last = list.sort((a, b) => b.meta.snapshot_ms - a.meta.snapshot_ms)[0];
  const when = new Date(last.meta.snapshot_ms || last.crashed_ms).toLocaleString('ru-RU');
  host.notice(`Найден несохранённый документ «${last.meta.title}» (${when}). Восстановить его?`, [
    { label: 'Восстановить', run: () => void restore(last.session, last.id, last.meta.title).catch((e) => host.toast(String((e as Error).message ?? e))) },
    { label: 'Удалить копию', run: () => void platform.recovery.discard(last.session, last.id).catch(() => {}) },
  ]);
}

export async function start(h: DesktopHost): Promise<void> {
  if (!isDesktop) return;
  host = h;
  platform.setDialogProfile({ app: 'ENS-PDF', open: 'Открыть PDF', filters: [{ name: 'Документы PDF', extensions: ['pdf'] }, { name: 'Все файлы', extensions: ['*'] }] });
  setInterval(() => void platform.recovery.heartbeat().catch(() => {}), 30_000);
  if (isMobile) {
    // Android может убить приложение в фоне без предупреждения: пишем снимок, когда уходим.
    setupMobile({ app: 'pdf', workArea: '.work, footer, .titlebar', onHide: () => void persist() });
    await offerCrashed();
    return;
  }
  if (platform.isTauri) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().onCloseRequested(async (e) => {
      if (!host.dirty()) return;
      if (!await platform.ask('Есть несохранённые изменения. Закрыть ENS-PDF без сохранения?', 'Закрыть', 'Отмена')) e.preventDefault();
    });
    const path = await platform.startupFile();
    if (path) await openPath(path); else await offerCrashed();
    return;
  }
  platform.closeGuardLocal(() => ({ id, title: host.name(), dirty: host.dirty() }), () => tracked && written === revision, () => void persist());
  const query = new URLSearchParams(location.search);
  const file = query.get('open');
  const recover = query.get('recover');
  if (file) await openPath(file);
  else if (recover) {
    const [session, old] = recover.split('/');
    if (await restore(session, old, query.get('title') ?? 'Документ.pdf') && query.get('save')) await save();
  } else if (!query.get('new')) await offerCrashed();
}
