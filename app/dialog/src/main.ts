// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Dialog: версия 0.1.0, предварительная. Окно на общем коде app/shared (ADR-016): заставка при запуске
// и окно «задумчивость» из общего каркаса логотипа. Почты пока нет, это ADR-037.
import { ask } from './ask';
import '../../shared/src/styles.css';
import './dialog.css';
import { busyOverlay, showStartupSplash } from '../../shared/src/splash';
import { installProblemReport } from '../../shared/src/problem-report';
import { installZoom } from '../../shared/src/zoom';
import { dialogLogo } from './logo';
import { APP_VERSION } from './version';
import { FIXTURES } from './fixtures';
import { buildConversations } from './threads';
import { DialogView, isInvite } from './view';
import { accountDialog } from './accounts-ui';
import { isMobile, setupMobile } from '../../shared/src/mobile';
import { localEml, accountId, ARCHIVE, rawMail, tasksLog, archiveAttachment, importMbox, mailCache, emlAttachment, readEml, startupEml, moveMail, setMailFlag, attachmentData, saveBytes, chatInstalled, fetchMail, mailAvailable, pickSavePath, saveAccount, loadSaved, keyring, keyringAvailable, saveAttachment, sendMail, pickAttachment, type Account, type Folder } from './backend';
import type { Attachment, Mail } from './mail';
import { loadPrefs, savePrefs, type Prefs, CHOICES } from './prefs';
import { always, loadSync, saveSync, syncDialog } from './sync';
import { openViewer } from './viewer-ui';
import { contactsWindow, type ContactsHost } from './contacts-ui';
import { chatWindow } from './chat-ui';
import { watchChat } from './chat-watch';
import { chatInstallWindow } from './chat-install-ui';
import { initFileMenu, show as showFileMenu } from './file-menu';
import { drawRibbonIcons } from './ribbon-icons';
import { openDictionary } from '../../shared/src/proof/dict-ui';
import { signatureDialog } from './signature-ui';
import { tasksWindow, type TasksHost } from './tasks-ui';
import { printMail } from './print';
import { CHANGED, listDrafts, type Draft } from './drafts';
import { draftsWindow } from './drafts-ui';
import { initAppWindow } from './appwindow';
import { startReminders } from './reminders';
import { askNotifyPermission, watchMail } from './notify';
import { inviteDialog } from './invite-ui';
import { bindThemeUi, initThemes, themeDialog } from './themes-ui';
import { boltApply } from '../../shared/src/bolt';
import './bolt-dialog';
import { saveSettings, settings } from '../../shared/src/settings';
import { settingsDialog } from './settings-ui';
import { folderTitle, renderFolders, sortFolders } from './folders-ui';
import { composeDialog, replyInit, replyAllInit, forwardInit } from './compose-ui';
import { anonymizeConversation } from './headers-ui';
import { initSpelling, misspelledWords, proofEnabled, setProofEnabled } from './spelling';

document.getElementById('ver')!.textContent = APP_VERSION;
void showStartupSplash(dialogLogo);
installProblemReport({ app: 'ENS-Dialog', version: APP_VERSION, extra: () => ({ zoom: document.documentElement.style.getPropertyValue('--dlg-zoom') }) });

const convs = buildConversations(FIXTURES);
// В установленной программе тестовые письма сами не показываются: ждём сохранённый ящик или просим добавить.
const installed = mailAvailable();
const awaiting = installed ? loadSaved() : null;
const view = new DialogView(document.getElementById('list')!, document.getElementById('chat')!, document.getElementById('dock')!, document.getElementById('cards')!, installed ? [] : convs);
initSpelling();
initAppWindow(mailAvailable());
(window as unknown as { __dialog: unknown }).__dialog = { convs, view, anon: anonymizeConversation, misspelled: misspelledWords };

document.getElementById('think')!.addEventListener('click', () => {
  const busy = busyOverlay(dialogLogo, { title: 'Загрузка писем', name: 'пример для проверки анимации' });
  let f = 0;
  busy.update('Читаю заголовки…', 0);
  const timer = window.setInterval(() => {
    f = Math.min(1, f + 0.05);
    busy.update('Читаю заголовки…', f);
    if (f >= 1) { window.clearInterval(timer); busy.close(); }
  }, 150);
  void busy.cancelled.then(() => { window.clearInterval(timer); busy.close(); });
});

// Подключение к почте: читаем входящие и «Отправленные» (только чтение), строим беседы.
const srcEl = document.getElementById('src')!;
const demoBtn = document.getElementById('demo')!;
const accBtn = document.getElementById('acc')!;
const writeBtn = document.getElementById('write')!;
writeBtn.onclick = () => compose();
srcEl.textContent = !installed ? 'Тестовые письма' : awaiting ? `${awaiting.user} · ${awaiting.host}: не подключён` : 'Почтовый ящик не подключён';
if (installed) demoBtn.hidden = false;

let current: Account | null = null;
const whenText = (ms: number) => new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

function compose(init: Parameters<typeof composeDialog>[1] = {}, draft?: Draft): void {
  if (isMobile) { toast('Отправка писем с телефона пока не включена.', true); return; }
  const a = current;
  if (!a) return;
  composeDialog({
    me: a.me, fromName: '',
    seen: () => [...(box?.loaded.values() ?? [])].flat().flatMap((x) => [x.from, ...x.to]).filter((x) => x.addr.toLowerCase() !== a.me.toLowerCase()),
    send: (o, saveCopy) => sendMail(a, o, saveCopy),
    onSent: (r) => {
      toast(r.copy_error ? `Письмо отправлено. Копию в «Отправленные» сохранить не удалось: ${r.copy_error}` : r.copy ? `Письмо отправлено, копия в «${r.copy}»` : 'Письмо отправлено', !!r.copy_error);
      void connectAccount(a, true).catch(() => { /* список обновится при следующем подключении */ });
    },
  }, init, draft);
}

/** Продолжить черновик: только из того ящика, где его писали. */
function openDraft(d: Draft): boolean {
  if (isMobile) { toast('Отправка писем с телефона пока не включена.', true); return false; }
  if (!current || writeBtn.hidden || (d.me && d.me.toLowerCase() !== current.me.toLowerCase())) { toast(d.me ? `Сначала подключите ящик ${d.me}: черновик писали из него.` : 'Сначала подключите почтовый ящик', true); return false; }
  compose({}, d);
  return true;
}
const draftsBtn = document.getElementById('drafts')!;
const showDrafts = (): void => draftsWindow(openDraft);
draftsBtn.onclick = showDrafts;
function countDrafts(): void {
  const n = listDrafts().length;
  draftsBtn.hidden = !n;
  draftsBtn.querySelector('.dlg-count')!.textContent = `Черновики (${n})`;
}
addEventListener(CHANGED, countDrafts);
countDrafts();

/** Открытый ящик: папки, загруженные письма по папкам, выбранная папка. */
let offline = false;
let cacheWarned = false;
interface Box { a: Account; folders: Folder[]; loaded: Map<string, Mail[]>; current: string }
let box: Box | null = null;
let prefs = loadPrefs();
// Телефон (пробная версия): почта только читается; ключницы нет, поэтому и копии писем на диске нет.
if (isMobile) prefs.cache = 0;
/** Параметры загрузки писем по настройкам: без days сервер отдаёт последние письма за всё время. */
const period = (): { days?: number } => (prefs.days ? { days: prefs.days } : {});
const foldersEl = document.getElementById('folders')!;
const refreshBtn = document.getElementById('refresh')!;
const titleOf = (path: string): string => { const f = box?.folders.find((x) => x.path === path); return f ? folderTitle(f) : path; };
const tag = (mails: Mail[], path: string): Mail[] => mails.map((m) => ({ ...m, folder: path }));

function render(quiet = false): void {
  if (!box) return;
  view.found = false;
  const all = [...box.loaded.values()].flat();
  const list = buildConversations(all);
  view.setConversations(list, box.a.me, { folder: box.current, title: titleOf }, quiet);
  renderFolders(foldersEl, box.folders, box.current, (f) => { void selectFolder(f); });
  foldersEl.append(syncButton(box));
  (window as unknown as { __dialog: { convs: unknown } }).__dialog.convs = list;
  const n = box.loaded.get(box.current)?.length ?? 0;
  srcEl.textContent = `${box.a.user} · ${titleOf(box.current)}: писем ${n} ${prefs.days ? `за ${prefs.days} дн.` : 'за всё время'}${n >= prefs.cap ? ' (показаны последние)' : ''}`;
}

function syncButton(b: Box): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.className = 'dlg-btn dlg-sync-btn';
  btn.textContent = 'Папки для бесед…';
  btn.title = 'Какие папки загружать вместе со «Входящими» и «Отправленными»';
  const id = accountId(b.a);
  btn.onclick = () => syncDialog(b.folders, loadSync(id), (paths) => {
    saveSync(id, paths);
    // Снятые папки убираются из бесед (на сервере ничего не меняется), новые дочитываются.
    for (const p of [...b.loaded.keys()]) if (p !== b.current && !paths.includes(p) && !b.folders.some((f) => f.path === p && always(f))) b.loaded.delete(p);
    void loadExtra(b, b.a, false).then(() => render());
  });
  return btn;
}

/** Дочитать отмеченные папки. Сбой одной папки не мешает остальным. reload: перечитать и уже загруженные. */
async function loadExtra(b: { folders: Folder[]; loaded: Map<string, Mail[]> }, a: Account, reload: boolean): Promise<void> {
  for (const path of loadSync(accountId(a))) {
    if (!b.folders.some((f) => f.path === path) || (!reload && b.loaded.has(path))) continue;
    try { b.loaded.set(path, tag((await load(a, path, prefs.cap, period())).mails, path)); }
    catch (e) { toast(`Не удалось загрузить папку «${path}»: ${(e as Error).message ?? e}`, true); }
  }
}

const trashOf = (): string | undefined => box?.folders.find((f) => f.special === 'trash')?.path;

/** Перенос письма: только после подтверждения, с отменой. На сервере ничего не уничтожается. */
async function moveTo(m: Mail, to: string): Promise<void> {
  const b = box, from = m.folder;
  if (!b || !from) return;
  if (!await ask(`Переместить письмо «${m.subject}» в папку «${titleOf(to)}»?`, 'Переместить')) return;
  try {
    const uid = await moveMail(b.a, from, to, m.uid ?? null, m.id);
    b.loaded.set(from, (b.loaded.get(from) ?? []).filter((x) => x.id !== m.id));
    void mailCache(b.a, 'remove', { folder: from, id: m.id }).catch(() => { /* копия поправится при следующей загрузке */ });
    // Папка назначения перечитается при открытии: там у письма новый номер.
    if (b.current !== to) b.loaded.delete(to);
    render();
    undoToast(`Перемещено в «${titleOf(to)}»`, async () => {
      const back = await moveMail(b.a, to, from, uid, m.id);
      b.loaded.set(from, [...(b.loaded.get(from) ?? []).filter((x) => x.id !== m.id), { ...m, uid: back ?? m.uid }]);
      if (b.current !== to) b.loaded.delete(to);
      // Без номера от сервера папку перечитываем, иначе вложения письма не откроются.
      if (back === null) b.loaded.set(from, tag((await load(b.a, from, prefs.cap, period())).mails, from));
      render();
    });
  } catch (e) { toast(`Не удалось переместить: ${(e as Error).message ?? e}`, true); }
}

/** Пометки «прочитано» и флажок: только по кнопке. Обратная кнопка возвращает всё как было. */
async function mark(mails: Mail[], flag: 'seen' | 'flagged', on: boolean): Promise<void> {
  const b = box;
  if (!b) return;
  const done: Mail[] = [];
  try {
    for (const m of mails) {
      if (!m.folder || !m.uid) continue;
      await setMailFlag(b.a, m.folder, m.uid, m.id, flag, on);
      done.push(m);
      if (flag === 'flagged') m.flagged = on;
      else if (!!m.unread === on) {
        m.unread = !on;
        const f = b.folders.find((x) => x.path === m.folder);
        if (f && f.unseen !== null) f.unseen = Math.max(0, f.unseen + (on ? -1 : 1));
      }
    }
  } catch (e) { toast(`Не удалось поставить отметку: ${(e as Error).message ?? e}`, true); }
  if (box !== b || !done.length) return;
  if (prefs.cache) for (const path of new Set(done.map((m) => m.folder!))) {
    void mailCache(b.a, 'put', { folder: path, folders: b.folders, mails: done.filter((m) => m.folder === path), since: null }).catch(() => { /* копия поправится при следующей загрузке */ });
  }
  view.update();
  renderFolders(foldersEl, b.folders, b.current, (f) => { void selectFolder(f); });
  foldersEl.append(syncButton(b));
}

function undoToast(text: string, undo: () => Promise<void>): void {
  const t = document.createElement('div');
  t.className = 'dlg-toast dlg-undo';
  t.setAttribute('role', 'status');
  const b = document.createElement('button');
  b.className = 'dlg-btn';
  b.textContent = 'Отменить';
  const timer = setTimeout(() => t.remove(), 30000);
  b.onclick = () => {
    clearTimeout(timer);
    b.disabled = true;
    undo().then(() => toast('Письмо возвращено'), (e) => toast(`Не удалось вернуть: ${(e as Error).message ?? e}`, true)).finally(() => t.remove());
  };
  t.append(text, b);
  document.querySelectorAll('.dlg-undo').forEach((x) => x.remove());
  document.body.append(t);
}

/** Выбор папки для переноса. */
function moveDialog(folders: Folder[], pick: (path: string) => void): void {
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  back.innerHTML = '<div class="dlg-form dlg-movewin" role="dialog" aria-label="Переместить письмо"><h2>Куда переместить?</h2><div class="dlg-sync-list"></div><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Отмена</button></div></div>';
  const list = back.querySelector('.dlg-sync-list')!;
  for (const f of sortFolders(folders)) {
    const b = document.createElement('button');
    b.className = 'dlg-folder';
    b.textContent = f.special ? folderTitle(f) : f.name;
    b.onclick = () => { back.remove(); pick(f.path); };
    list.append(b);
  }
  back.querySelector<HTMLElement>('[data-f="close"]')!.onclick = () => back.remove();
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  document.body.append(back);
  back.querySelector<HTMLElement>('button')!.focus();
}

/** Загрузка папки с сервера; удачная загрузка пополняет копию на компьютере. */
async function load(a: Account, folder: string, cap: number, opts: { days?: number; status?: boolean } = {}): ReturnType<typeof fetchMail> {
  const got = await fetchMail(a, folder, cap, opts);
  if (prefs.cache) {
    // Если пришло меньше предела, то за период пришло всё: чего нет, того нет и на сервере (сутки запаса на часовые пояса).
    const since = got.mails.length >= cap ? null : opts.days ? Date.now() - (opts.days - 1) * 86_400_000 : 0;
    const path = got.folders.find((f) => f.name === folder || f.path === folder)?.path ?? folder;
    await mailCache(a, 'put', { folder: path, folders: got.folders, mails: got.mails, since }).catch((e) => {
      // Например, нет системной ключницы: говорим один раз, почта при этом работает.
      if (!cacheWarned) { cacheWarned = true; toast(String((e as Error).message ?? e), true); }
    });
  }
  return got;
}

/** Сервера нет: показать то, что сохранено на компьютере. Действия, требующие сервера, выключены. */
async function openOffline(a: Account): Promise<boolean> {
  if (!prefs.cache) return false;
  const inbox = await mailCache<{ folders: Folder[]; mails: Mail[] }>(a, 'load', { folder: 'INBOX', limit: prefs.cap }).catch(() => null);
  if (!inbox?.mails.length) return false;
  const loaded = new Map<string, Mail[]>([['INBOX', inbox.mails]]);
  for (const f of inbox.folders.filter((x) => x.special === 'sent')) loaded.set(f.path, (await mailCache<{ mails: Mail[] }>(a, 'load', { folder: f.path, limit: prefs.cap })).mails);
  saveAccount(a);
  current = a;
  box = { a, folders: inbox.folders, loaded, current: inbox.folders.find((f) => f.special === 'inbox')?.path ?? 'INBOX' };
  writeBtn.hidden = true; refreshBtn.hidden = false; foldersEl.hidden = false; demoBtn.hidden = false;
  view.saver = undefined; view.opener = undefined; view.mover = undefined; view.marker = undefined; view.replier = undefined;
  view.deepSearch = deepSearch(a);
  offline = true;
  watch(null);
  render();
  toast('Нет связи с сервером: показана копия писем с этого компьютера', true);
  return true;
}

/** «Архив»: импортированные письма. Читать, искать, открывать вложения; сервера нет. */
async function openArchive(): Promise<boolean> {
  const { folders } = await mailCache<{ folders: Folder[] }>(ARCHIVE, 'load', { folder: '' });
  if (!folders.length) return false;
  const first = folders[0].path;
  const loaded = new Map<string, Mail[]>([[first, (await mailCache<{ mails: Mail[] }>(ARCHIVE, 'load', { folder: first, limit: prefs.cap })).mails]]);
  current = null;
  box = { a: ARCHIVE, folders, loaded, current: first };
  offline = true;
  watch(null);
  writeBtn.hidden = true; refreshBtn.hidden = true; foldersEl.hidden = false; demoBtn.hidden = false;
  view.mover = undefined; view.marker = undefined; view.replier = undefined; view.replierAll = undefined; view.forwarder = undefined;
  view.deepSearch = deepSearch(ARCHIVE);
  const give = async (name: string, bytes: Uint8Array): Promise<boolean> => {
    const path = await pickSavePath(name);
    if (!path) return false;
    toast(`Сохранено: ${await saveBytes(path, bytes)}`);
    return true;
  };
  const get = async (m: Mail, index: number, run: (data: Uint8Array) => unknown): Promise<void> => {
    try { await run(await archiveAttachment(m.folder ?? first, m.id, index)); }
    catch (e) { toast(`Не удалось открыть вложение: ${(e as Error).message ?? e}`, true); }
  };
  view.opener = (m, att) => get(m, att.index, (data) => show(m, att, data, { save: give }));
  view.saver = (m, att) => get(m, att.index, (data) => give(att.name, data));
  render();
  return true;
}

document.getElementById('archive')!.onclick = () => archiveWindow();
if (isMobile) document.getElementById('archive')!.hidden = true;
function archiveWindow(): void {
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  back.innerHTML = '<div class="dlg-form dlg-arch" role="dialog" aria-label="Архив писем"><h2>Архив писем</h2><p class="dlg-hint">Письма из других программ. Исходные файлы только читаются, архив хранится на этом компьютере в зашифрованном виде.</p><button type="button" class="dlg-btn" data-f="open">Открыть архив</button><button type="button" class="dlg-btn" data-f="mbox">Импортировать (mbox, PST)…</button><button type="button" class="dlg-btn" data-f="drop">Удалить архив…</button><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button></div></div>';
  const on = (name: string, run: () => Promise<unknown>): void => {
    back.querySelector<HTMLButtonElement>(`[data-f="${name}"]`)!.onclick = () => { run().catch((e) => toast(String((e as Error).message ?? e), true)); };
  };
  on('close', async () => back.remove());
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  on('open', async () => { if (await openArchive()) back.remove(); else toast('Архив пуст: сначала импортируйте письма'); });
  on('mbox', async () => {
    const path = await pickAttachment();
    if (!path) return;
    back.remove();
    const busy = busyOverlay(dialogLogo, { title: 'Импорт писем', name: path.split(/[\\/]/).pop() ?? path });
    try {
      busy.update('Читаю файл…', null);
      const done = await importMbox(path);
      await openArchive();
      toast(`Импортировано писем: ${done.imported}${done.skipped ? `, пропущено: ${done.skipped}` : ''}${done.lost ? `, не перенесено вложений: ${done.lost}` : ''}`);
    } finally { busy.close(); }
  });
  on('drop', async () => {
    if (!await ask('Удалить архив писем с этого компьютера? Исходные файлы, из которых он сделан, не трогаются.', 'Удалить')) return;
    await mailCache(ARCHIVE, 'forget');
    back.remove();
    toast('Архив удалён');
    if (box?.a === ARCHIVE) document.getElementById('demo')!.click();
  });
  document.body.append(back);
  back.querySelector<HTMLElement>('button')!.focus();
}

function deepSearch(a: Account): NonNullable<typeof view.deepSearch> {
  let shown = '';
  return {
    run: (query) => {
      void mailCache<Mail[]>(a, 'search', { query, limit: 500 }).then((found) => {
        shown = query;
        view.found = true;
        view.setConversations(buildConversations(found), a.me); // по всем папкам, без отбора по выбранной
        srcEl.textContent = `Найдено в сохранённых письмах: ${found.length}`;
      }, (e) => toast(`Поиск не удался: ${(e as Error).message ?? e}`, true));
    },
    changed: (query) => { if (view.found && query !== shown) render(); },
  };
}

async function selectFolder(f: Folder): Promise<void> {
  if (!box) return;
  const b = box;
  b.current = f.path;
  if (!b.loaded.has(f.path)) {
    const busy = busyOverlay(dialogLogo, { title: 'Загрузка писем', name: folderTitle(f) });
    try {
      busy.update('Читаю папку…', null);
      b.loaded.set(f.path, offline ? (await mailCache<{ mails: Mail[] }>(b.a, 'load', { folder: f.path, limit: prefs.cap })).mails : tag((await load(b.a, f.path, prefs.cap, period())).mails, f.path));
    }
    catch (e) { b.current = [...b.loaded.keys()][0] ?? 'INBOX'; toast(`Не удалось открыть папку: ${(e as Error).message ?? e}`, true); }
    finally { busy.close(); }
  }
  render();
}

/** Обновление: выбранная папка и «Отправленные» заново, со счётчиками папок. */
async function refresh(): Promise<void> {
  if (!box) return;
  if (offline) return connectAccount(box.a);
  const b = box;
  const sent = b.folders.find((f) => f.special === 'sent')?.path;
  const first = await load(b.a, b.current, prefs.cap, { ...period(), status: true });
  b.folders = first.folders;
  b.loaded.set(b.current, tag(first.mails, b.current));
  if (sent && sent !== b.current) b.loaded.set(sent, tag((await load(b.a, sent, prefs.cap, period())).mails, sent));
  await loadExtra(b, b.a, true);
  render();
}
refreshBtn.onclick = () => { refreshBtn.setAttribute('disabled', ''); refresh().catch((e) => toast(`Не удалось обновить: ${(e as Error).message ?? e}`, true)).finally(() => refreshBtn.removeAttribute('disabled')); };

async function connectAccount(a: Account, quiet = false): Promise<void> {
  if (quiet) { await refresh(); return; }
  const busy = busyOverlay(dialogLogo, { title: 'Загрузка писем', name: `${a.user} · ${a.host}` });
  try {
    busy.update('Подключаюсь к серверу…', null);
    const first = await load(a, 'INBOX', prefs.cap, { ...period(), status: true });
    const inboxPath = first.folders.find((f) => f.special === 'inbox')?.path ?? 'INBOX';
    const loaded = new Map<string, Mail[]>([[inboxPath, tag(first.mails, inboxPath)]]);
    const sent = first.folders.find((f) => f.special === 'sent');
    if (sent) { busy.update('Читаю «Отправленные»…', 0.6); loaded.set(sent.path, tag((await load(a, sent.path, prefs.cap, period())).mails, sent.path)); }
    await loadExtra({ folders: first.folders, loaded }, a, false);
    busy.update('Собираю беседы…', 0.95);
    saveAccount(a);
    current = a;
    box = { a, folders: first.folders, loaded, current: inboxPath };
    writeBtn.hidden = false; refreshBtn.hidden = false; foldersEl.hidden = false;
    view.replier = (m) => compose(replyInit(m, a.me, whenText));
    view.replierAll = (m) => compose(replyAllInit(m, a.me, whenText));
    view.forwarder = (m) => compose(forwardInit(m, whenText));
    view.opener = async (m, att) => {
      try {
        const data = await attachmentData(a, m.folder ?? inboxPath, m.uid ?? 0, att.index);
        show(m, att, data, {
          save: async (name, bytes) => {
            const path = await pickSavePath(name);
            if (!path) return false;
            toast(`Сохранено: ${await saveBytes(path, bytes)}`);
            return true;
          },
          // Сначала файл сохраняется там, где выберет пользователь, затем открывается ответ с ним.
          reply: isMobile ? undefined : async (name, bytes) => {
            const path = await pickSavePath(name);
            if (!path) return false;
            const done = await saveBytes(path, bytes);
            compose({ ...replyInit(m, a.me, whenText), attachments: [done] });
            return true;
          },
        });
      } catch (e) { toast(`Не удалось открыть: ${(e as Error).message ?? e}`, true); }
    };
    view.marker = (mails, flag, on) => void mark(mails, flag, on);
    view.mover = {
      trash: (m) => { const t = trashOf(); return !!t && m.folder !== t; },
      toTrash: (m) => { const t = trashOf(); if (t) void moveTo(m, t); },
      move: (m) => moveDialog(box!.folders.filter((f) => f.path !== m.folder), (path) => void moveTo(m, path)),
    };
    view.saver = async (m, att) => {
      try {
        const path = await pickSavePath(att.name);
        if (!path) return;
        const done = await saveAttachment(a, m.folder ?? inboxPath, m.uid ?? 0, att.index, path);
        toast(`Сохранено: ${done}`);
      } catch (e) { toast(`Не удалось сохранить: ${(e as Error).message ?? e}`, true); }
    };
    if (isMobile) {
      writeBtn.hidden = true;
      view.replier = view.replierAll = view.forwarder = undefined;
      view.mover = undefined; view.marker = undefined;
    }
    view.deepSearch = prefs.cache ? deepSearch(a) : undefined;
    offline = false;
    render();
    demoBtn.hidden = false;
    watch(a);
    const left = listDrafts().length;
    if (left) toast(`Есть неотправленные черновики: ${left}. Они в «Черновиках» на ленте.`);
  } catch (e) {
    if (!/нет соединения/.test(String((e as Error).message ?? e)) || !(await openOffline(a))) throw e;
  } finally {
    busy.close();
  }
}
/** Пришла почта: дочитать «Входящие» и показать в списке, не закрывая карточки и не сбивая чтение. */
async function arrived(a: Account): Promise<void> {
  const b = box;
  if (!b || offline || b.a !== a) return;
  const inbox = b.folders.find((f) => f.special === 'inbox')?.path ?? 'INBOX';
  const got = await load(a, inbox, prefs.cap, { ...period(), status: true });
  if (box !== b) return;
  b.folders = got.folders;
  b.loaded.set(inbox, tag(got.mails, inbox));
  // Открыты результаты поиска по копии: их не подменяем, письма появятся после возврата к списку.
  if (!view.found) render(true);
}

/** Наблюдение за «Входящими» открытого ящика; без аргумента выключается (архив, тестовые письма). */
function watch(a: Account | null): void {
  watchMail(a, prefs.check, prefs.preview === 1, {
    show: (text) => {
      void arrived(a!).catch(() => { /* не дочиталось: есть кнопка «Показать» */ });
      actionToast(text, 'Показать', () => refresh());
    },
  });
}

/** Сообщение с кнопкой. */
function actionToast(text: string, label: string, run: () => Promise<void>): void {
  const t = document.createElement('div');
  t.className = 'dlg-toast dlg-news';
  t.setAttribute('role', 'status');
  const b = document.createElement('button');
  b.className = 'dlg-btn';
  b.textContent = label;
  const span = document.createElement('span');
  span.textContent = text;
  b.onclick = () => { t.remove(); run().catch((e) => toast(`Не удалось обновить: ${(e as Error).message ?? e}`, true)); };
  t.append(span, b);
  document.querySelectorAll('.dlg-news').forEach((x) => x.remove());
  document.body.append(t);
  setTimeout(() => t.remove(), 20000);
}

function applyLook(): void {
  view.maxCards = prefs.cards;
  document.documentElement.style.setProperty('--dlg-zoom', String(prefs.zoom / 100));
}
function applyPrefs(next: Prefs): void {
  const reload = next.days !== prefs.days || next.cap !== prefs.cap;
  prefs = next;
  savePrefs(next);
  applyLook();
  if (next.check) askNotifyPermission();
  watch(offline ? null : current);
  // Архив это не копия ящика: выключение копии его не трогает.
  if (!next.cache && box && box.a !== ARCHIVE) void mailCache(box.a, 'forget').catch((e) => toast(String((e as Error).message ?? e), true));
  if (box) view.deepSearch = next.cache ? deepSearch(box.a) : undefined;
  if (reload && box) void connectAccount(box.a).catch((e) => toast(`Не удалось обновить: ${(e as Error).message ?? e}`, true));
}
applyLook();
// Ctrl+колесо и Ctrl+плюс/минус/0 — масштаб списка бесед и переписки (тот же, что в настройках), а не всего окна.
function setLookZoom(zoom: number): void {
  if (zoom === prefs.zoom) return;
  prefs = { ...prefs, zoom };
  savePrefs(prefs);
  applyLook();
}
const ZOOMS = CHOICES.zoom.map(([v]) => v);
installZoom({ step: (d) => setLookZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(prefs.zoom) + d))]), reset: () => setLookZoom(100) });
const chatBtn = document.getElementById('chat-open')!;
// Кнопка есть и без модуля: по ней его ставят из файла.
chatBtn.hidden = !mailAvailable() || isMobile;
chatBtn.onclick = () => { void chatInstalled().then((yes) => (yes ? chatWindow() : chatInstallWindow(chatWindow))); };
if (mailAvailable() && !isMobile) {
  watchChat({
    badge: (n) => { chatBtn.querySelector('.dlg-count')!.textContent = n ? `Чат (${n})` : 'Чат'; },
    preview: () => prefs.preview === 1,
    notify: (text) => {
      // Окно чата открыто и на виду: там всё уже видно.
      if (document.hasFocus() && document.querySelector('.dlg-chatwin')) return;
      actionToast(text, 'Открыть чат', async () => chatWindow());
      if (!document.hasFocus() && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('ENS-Dialog', { body: text, tag: 'ens-dialog-chat' }).onclick = () => window.focus();
    },
  });
}
/** Окно для тем: то же оформление, что у остальных окон программы. */
function themeWindow(build: (box: HTMLElement, close: () => void) => void): void {
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  const box = document.createElement('div');
  box.className = 'dlg-form dlg-themes';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Тема оформления');
  back.append(box);
  const close = () => back.remove();
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  build(box, close);
  document.body.append(back);
  box.querySelector('button')?.focus();
}
// Ctrl+P печатает письмо, а не окно программы.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyP') return;
  e.preventDefault();
  const m = view.printTarget;
  if (m && !document.querySelector('.dlg-modal')) printMail(m);
});
// Файл, брошенный на окно, не должен открываться вместо программы (в Tauri перехват файлов выключен ради доски дел).
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => { if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault(); });
initFileMenu({
  info: () => [
    ['Ящик', box ? (box.a === ARCHIVE ? 'архив импортированной почты' : `${box.a.user} · ${box.a.host}${offline ? ' (без связи, копия)' : ''}`) : 'не подключён'],
    ['Загружено писем', String(box ? [...box.loaded.values()].reduce((n, l) => n + l.length, 0) : view.openMails.length)],
    ['Копия писем на компьютере', prefs.cache ? 'ведётся, зашифрована' : 'выключена'],
    ['Версия', APP_VERSION],
  ],
  write: () => (writeBtn.hidden ? toast('Сначала подключите почтовый ящик', true) : writeBtn.click()),
  accounts: () => accBtn.click(),
  openEml: () => { void pickAttachment().then(async (p) => {
    if (!p) return;
    if (!isMobile) return openEml(p);
    const eml = await localEml(p);
    await openEml(eml.path, eml.name);
  }).catch((e) => toast(`Не удалось открыть письмо: ${(e as Error).message ?? e}`, true)); },
  archive: () => (isMobile ? toast('Архив писем на телефоне пока недоступен.', true) : archiveWindow()),
  contacts: () => contactsWindow(book),
  prefs: () => document.getElementById('prefs')!.click(),
  theme: themeDialog,
  signature: () => editSignature(),
  drafts: showDrafts,
  printable: () => view.openMails,
  print: printMail,
  savable: () => (box ? view.openMails.filter((x) => !!x.folder && (box!.a === ARCHIVE || !!x.uid)) : []),
  saveMail: async (mail) => {
    if (!box || !mail.folder) return;
    try {
      const data = await rawMail(box.a, mail.folder, mail.uid ?? 0, mail.id);
      const path = await pickSavePath(`${(mail.subject || 'письмо').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)}.eml`);
      if (path) toast(`Сохранено: ${await saveBytes(path, data)}`);
    } catch (e) { toast(`Не удалось сохранить письмо: ${(e as Error).message ?? e}`, true); }
  },
});
document.getElementById('file')!.onclick = () => showFileMenu();
drawRibbonIcons();
/** Приглашение открывается своим окном, остальные вложения просмотрщиком. */
function show(m: Mail, att: Attachment, data: Uint8Array, actions: Parameters<typeof openViewer>[2]): void {
  if (!isInvite(att)) { openViewer(att.name, data, actions); return; }
  const ref = { id: m.id, from: m.mine ? 'Вы' : m.from.name || m.from.addr, subject: m.subject, date: m.date };
  inviteDialog({ log: tasksLog, me: () => current?.me ?? '', done: (t) => toast(t) }, data, ref).catch((e) => toast(`Не удалось открыть приглашение: ${(e as Error).message ?? e}`, true));
}
const tasksHost: TasksHost = {
  log: tasksLog,
  me: () => current?.me ?? '',
  seen: () => view.openMails.flatMap((x) => [x.from, ...x.to]),
  openMail: (id) => view.showMail(id),
  answered: (mails, since) => view.answered(mails.map((m) => m.id), since),
  save: async (name, data) => {
    const path = await pickSavePath(name);
    if (path) toast(`Сохранено: ${await saveBytes(path, data)}`);
    return !!path;
  },
};
document.getElementById('tasks')!.onclick = () => tasksWindow(tasksHost);
document.getElementById('calendar')!.onclick = () => tasksWindow(tasksHost, undefined, { view: 'month' });
startReminders({ log: tasksLog, me: () => current?.me ?? '', open: (task) => tasksWindow(tasksHost, undefined, { task }) });
view.tasker = (m) => {
  const other = m.mine ? m.to[0] : m.from;
  tasksWindow(tasksHost, { id: m.id, from: m.mine ? 'Вы' : m.from.name || m.from.addr, subject: m.subject, date: m.date, contact: other?.addr ?? '' });
};
const editSignature = () => signatureDialog(current?.me ?? '');
document.getElementById('sign')!.onclick = editSignature;
bindThemeUi(themeWindow, (text) => toast(text));
initThemes();
boltApply();
const book: ContactsHost = {
  export: async (name, data) => {
    const path = await pickSavePath(name);
    if (!path) return false;
    await saveBytes(path, data);
    return true;
  },
  write: (address) => { if (current) compose({ to: address }); else toast('Сначала подключите почтовый ящик', true); },
};
document.getElementById('book')!.onclick = () => contactsWindow(book);
view.contact = (a) => contactsWindow(book, a);
document.getElementById('dict')!.onclick = () => openDictionary();
document.getElementById('prefs')!.onclick = () => settingsDialog(prefs, applyPrefs, {
  helper: settings.helper,
  setHelper: (on) => { settings.helper = on; boltApply(); saveSettings(); },
  spell: proofEnabled(),
  setSpell: setProofEnabled,
  theme: themeDialog,
});
accBtn.onclick = () => {
  if (!mailAvailable()) { srcEl.textContent = 'Почта работает только в установленной программе'; return; }
  askNotifyPermission();
  accountDialog(connectAccount);
};
/** Письмо из файла .eml: показывается как беседа из одного письма; ящик для этого не нужен. */
async function openEml(path: string, name = path.split(/[\\/]/).pop()!): Promise<void> {
  const mail = await readEml(path);
  // uid нужен, чтобы у вложений были кнопки; на сервере такого письма нет.
  const m: Mail = { ...mail, uid: mail.attachments?.length ? 1 : 0 };
  const give = async (name: string, bytes: Uint8Array): Promise<boolean> => {
    const to = await pickSavePath(name);
    if (!to) return false;
    toast(`Сохранено: ${await saveBytes(to, bytes)}`);
    return true;
  };
  const get = async (index: number, run: (data: Uint8Array) => unknown): Promise<void> => {
    try { await run(await emlAttachment(path, index)); }
    catch (e) { toast(`Не удалось открыть вложение: ${(e as Error).message ?? e}`, true); }
  };
  view.opener = (_, att) => get(att.index, (data) => show(m, att, data, { save: give }));
  view.saver = (_, att) => get(att.index, (data) => give(att.name, data));
  const list = buildConversations([m]);
  view.mover = undefined; view.marker = undefined;
  view.setConversations(list, current?.me ?? '');
  view.open(list[0]);
  srcEl.textContent = `Файл: ${name}`;
  demoBtn.hidden = false;
}
/** Подключить ящик, открытый в прошлый раз. Пароль берётся только из системной ключницы; нет его (не запоминали,
 *  Android, ключница заперта): окно ящика с заполненными полями. `quiet`: запустили файлом письма, окном не мешаем. */
async function restoreAccount(quiet: boolean): Promise<void> {
  const s = awaiting;
  if (!s) {
    // Самый первый запуск: сразу окно добавления ящика.
    if (installed && !quiet && !document.querySelector('.dlg-modal')) accountDialog(connectAccount, { sample: () => demoBtn.click() });
    return;
  }
  let pass = '', why = '';
  if (s.remember && keyringAvailable()) {
    try { pass = (await keyring({ ...s, pass: '' }, 'get')) ?? ''; }
    catch (e) { why = `Пароль не получен из ключницы: ${(e as Error).message ?? e}`; }
  }
  // Пока отвечала ключница, человек мог начать подключаться сам.
  if (box || document.querySelector('.dlg-modal')) return;
  if (pass) {
    try { await connectAccount({ ...s, pass }); return; }
    catch (e) { why = String((e as Error).message ?? e); }
  }
  if (!quiet) accountDialog(connectAccount, { error: why });
  else if (why) toast(why, true);
}
void startupEml().catch((e) => { toast(`Не удалось открыть письмо: ${(e as Error).message ?? e}`, true); return null; }).then(async (path) => {
  await restoreAccount(!!path);
  if (path) await openEml(path).catch((e) => toast(`Не удалось открыть письмо: ${(e as Error).message ?? e}`, true));
});

demoBtn.onclick = () => {
  view.deepSearch = undefined;
  offline = false;
  view.saver = undefined;
  view.mover = undefined;
  view.marker = undefined;
  view.opener = undefined;
  view.replier = undefined;
  view.replierAll = undefined;
  view.forwarder = undefined;
  current = null;
  box = null;
  watch(null);
  refreshBtn.hidden = true; foldersEl.hidden = true;
  writeBtn.hidden = true; view.setConversations(buildConversations(FIXTURES), 'me@ens.test'); srcEl.textContent = 'Тестовые письма'; demoBtn.hidden = true; };

function toast(text: string, bad = false): void {
  const t = document.createElement('div');
  t.className = `dlg-toast${bad ? ' bad' : ''}`;
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 8000 : 5000);
}

// Телефон: узкий экран, в горизонтали панели прячутся сами. Уходя в фон, писать нечего: черновиков здесь нет.
if (isMobile) setupMobile({ app: 'dialog', workArea: '.dlg-work, .dlg-foot, .titlebar', onHide: () => {} });
