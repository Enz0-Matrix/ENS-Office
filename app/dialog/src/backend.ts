// SPDX-License-Identifier: AGPL-3.0-or-later
// Связь интерфейса с чтением почты (mail-core): в оболочке Tauri команда `mail_fetch` через invoke, в версии для
// РЕД ОС 7 запрос к помощнику (ключ в адресе окна ?t=…, как у остальных приложений). В обычном браузере почты нет.
import type { Change } from './tasks';
import { invoke } from '@tauri-apps/api/core';
import { inspectFile, isMobile, pickSave, saveFile } from '../../shared/src/mobile';
import type { Mail } from './mail';

export type Security = 'tls' | 'starttls' | 'none';

/** Учётная запись. Пароль хранится только в памяти окна и не сохраняется на диск (ключница системы позже). */
export interface SmtpServer { host: string; port: number; security: Security }
export interface Account { host: string; port: number; security: Security; user: string; pass: string; me: string; smtp?: SmtpServer }
export interface Folder { name: string; path: string; special: string | null; delim: string; total: number | null; unseen: number | null }
export interface Fetched { folders: Folder[]; mails: Mail[] }

const isTauri = '__TAURI_INTERNALS__' in window;
const token: string | null = (() => {
  if (isTauri || location.hostname !== '127.0.0.1') return null;
  const t = new URLSearchParams(location.search).get('t');
  try { if (t) sessionStorage.setItem('ens-token', t); return t ?? sessionStorage.getItem('ens-token'); } catch { return t; }
})();

/** Есть ли программа-помощник, которая умеет ходить на почтовый сервер. */
export const mailAvailable = (): boolean => isTauri || token !== null;

/** Письма папки: за `days` последних дней (не больше `limit` новых) или просто последние `limit`; `status`: со счётчиками папок. */
export async function fetchMail(account: Account, folder: string, limit = 50, opts: { days?: number; status?: boolean } = {}): Promise<Fetched> {
  const args = { account, folder, limit, days: opts.days ?? null, status: opts.status ?? false };
  if (isTauri) {
    try { return await invoke<Fetched>('mail_fetch', args); } catch (e) { throw new Error(String(e)); }
  }
  if (!token) throw new Error('Подключение к почте работает только в установленной программе, не в браузере.');
  const res = await fetch('/api/mail_fetch', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as Fetched;
}

/** Окно «Сохранить как» (Tauri: системное; РЕД ОС 7: через помощника). null, если пользователь отказался. */
export async function pickSavePath(name: string): Promise<string | null> {
  if (isMobile) return pickSave(name);
  if (isTauri) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    return (await save({ title: 'Сохранить вложение', defaultPath: name })) ?? null;
  }
  if (!token) throw new Error('Сохранение вложений работает только в установленной программе.');
  const res = await fetch('/api/pick_save', { method: 'POST', body: JSON.stringify({ title: 'Сохранить вложение', name }), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string | null;
}

/** Сохраняет вложение письма в выбранный файл; возвращает путь. Замена существующего файла уже подтверждена окном сохранения. */
export async function saveAttachment(account: Account, folder: string, uid: number, index: number, path: string): Promise<string> {
  // Телефон: путь здесь адрес content://, ядро почты по нему писать не умеет.
  if (isMobile) return saveBytes(path, await attachmentData(account, folder, uid, index));
  const args = { account, folder, uid, index, path, overwrite: true };
  if (isTauri) { try { return await invoke<string>('mail_save_attachment', args); } catch (e) { throw new Error(String(e)); } }
  if (!token) throw new Error('Сохранение вложений работает только в установленной программе.');
  const res = await fetch('/api/mail_save_attachment', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string;
}

/** Исходящее письмо (имена полей как в ядре, snake_case). */
export interface Outgoing { from_name: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; in_reply_to: string | null; references: string[]; attachments: string[]; forward?: { folder: string; uid: number; indexes: number[] } | null; html?: string; inline?: { cid: string; mime: string; data: string }[] }
export interface SendReport { message_id: string; copy: string | null; copy_error: string | null }

/** Отправка. Вызывается ТОЛЬКО после явного подтверждения пользователя. */
export async function sendMail(account: Account, outgoing: Outgoing, saveCopy: boolean): Promise<SendReport> {
  if (isMobile) throw new Error('Отправка писем с телефона пока не включена.');
  const args = { account, outgoing, saveCopy };
  if (isTauri) { try { return await invoke<SendReport>('mail_send', args); } catch (e) { throw new Error(String(e)); } }
  if (!token) throw new Error('Отправка работает только в установленной программе.');
  const res = await fetch('/api/mail_send', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as SendReport;
}

/** Есть ли системная ключница (только в установленной программе). */
// На Android ключницы нет: пароль спрашиваем при каждом подключении и нигде не храним.
export const keyringAvailable = (): boolean => (isTauri && !isMobile) || !!token;
/** Пароль в системной ключнице: get (вернуть или null), set (сохранить account.pass), delete (забыть). */
export async function keyring(account: Account, op: 'get' | 'set' | 'delete'): Promise<string | null> {
  const args = { account, op };
  if (isTauri) { try { return await invoke<string | null>('mail_secret', args); } catch (e) { throw new Error(String(e)); } }
  const res = await fetch('/api/mail_secret', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token!, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string | null;
}

async function command<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (isTauri) { try { return await invoke<T>(name, args); } catch (e) { throw new Error(String(e)); } }
  const res = await fetch(`/api/${name}`, { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token!, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as T;
}
/** Байты вложения для просмотра (не больше 70 МБ). */
export async function attachmentData(account: Account, folder: string, uid: number, index: number): Promise<Uint8Array> {
  const b64 = await command<string>('mail_attachment_data', { account, folder, uid, index });
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
/** Записать байты в выбранный пользователем файл. Возвращает путь. */
export async function saveBytes(path: string, data: Uint8Array): Promise<string> {
  if (isMobile) {
    await saveFile(path, data, 0, true);
    return (await inspectFile(path)).name;
  }
  let bin = '';
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return command<string>('file_write', { path, data: btoa(bin) });
}
/** Перенести письмо в другую папку. Возвращает его номер там, если сервер сообщил. */
export function moveMail(account: Account, from: string, to: string, uid: number | null, messageId: string): Promise<number | null> {
  return command<number | null>('mail_move', { account, from, to, uid, messageId });
}
/** Пометка на сервере: «прочитано» или флажок. Только по действию пользователя. */
export function setMailFlag(account: Account, folder: string, uid: number, messageId: string, flag: 'seen' | 'flagged', on: boolean): Promise<void> {
  return command<void>('mail_flag', { account, folder, uid, messageId, flag, on });
}
export interface News { validity: number; next: number; idle?: boolean; mails: { from: string; subject: string }[] }
/** Новые непрочитанные во «Входящих» с номера `since` (только чтение). */
export function checkNew(account: Account, validity: number | null, since: number | null): Promise<News> {
  return command<News>('mail_new', { account, validity, since });
}
export interface DavBook { name: string; vcards: string[] }
/** Адресная книга CardDAV: только чтение, на сервере ничего не меняется. */
export function carddavFetch(url: string, user: string, pass: string): Promise<DavBook[]> {
  if (!isTauri && !token) return Promise.reject(new Error('CardDAV работает только в установленной программе.'));
  return command<DavBook[]>('carddav_fetch', { url, user, pass });
}
/** Ждать новое письмо до `wait` секунд (IMAP IDLE); без IDLE на сервере отвечает сразу. Только чтение. */
export function waitNew(account: Account, validity: number | null, since: number | null, wait: number): Promise<News> {
  return command<News>('mail_wait', { account, validity, since, wait });
}
/** Копия писем на этом компьютере (только в установленной программе). */
export function mailCache<T = null>(account: Account | SavedAccount, op: 'put' | 'load' | 'search' | 'remove' | 'forget' | 'attachment', args: Record<string, unknown> = {}): Promise<T> {
  if (!isTauri && !token) return Promise.reject(new Error('Копия писем есть только в установленной программе.'));
  return command<T>('mail_cache', { account: accountId(account), op, args });
}
const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** Файл .eml, с которым запустили программу (двойной щелчок). */
export async function startupEml(): Promise<string | null> {
  const path = isTauri ? await command<string | null>('startup_file', {}) : token ? new URLSearchParams(location.search).get('open') : null;
  return path && /\.eml$/i.test(path) ? path : null;
}
/** Телефон: выбранный файл письма. Имя берём у системы, читаем копию в кэше программы. */
export async function localEml(uri: string): Promise<{ path: string; name: string }> {
  const { name } = await inspectFile(uri);
  return { path: await command<string>('eml_local', { path: uri }), name };
}
export const readEml = (path: string): Promise<Mail> => command<Mail>('eml_read', { path });
export const emlAttachment = async (path: string, index: number): Promise<Uint8Array> => fromBase64(await command<string>('eml_attachment', { path, index }));
/** «Архив» импортированной почты: не настоящий ящик, сервера у него нет. */
export const ARCHIVE: Account = { host: 'local', port: 0, security: 'tls', user: 'import', pass: '', me: '' };
export const importMbox = (path: string): Promise<{ imported: number; skipped: number; lost?: number; folders: string[] }> => command('mail_import', { path });
/** Вложение письма из архива. */
export async function archiveAttachment(folder: string, id: string, index: number): Promise<Uint8Array> {
  return fromBase64(await mailCache<string>(ARCHIVE, 'attachment', { folder, id, index }));
}
/** Письмо целиком (байты .eml): с сервера или из архива. */
export async function rawMail(account: Account, folder: string, uid: number, id: string): Promise<Uint8Array> {
  return fromBase64(account === ARCHIVE
    ? await mailCache<string>(ARCHIVE, 'attachment', { folder, id })
    : await command<string>('mail_raw', { account, folder, uid }));
}
/** Журнал дел: дописать записи и получить весь. */
export function tasksLog(add: Change[]): Promise<Change[]> {
  if (!isTauri && !token) return Promise.reject(new Error('Дела хранятся только в установленной программе.'));
  return command<Change[]>('mail_tasks', { add });
}
/** Установлен ли модуль чата (без него чата в программе нет). */
export const chatInstalled = (): Promise<boolean> => (isTauri || token ? command<boolean>('chat_installed', {}).catch(() => false) : Promise.resolve(false));
export const chatInfo = (): Promise<{ installed: boolean; own: boolean }> => command('chat_info', {});
export const chatInstall = (path: string): Promise<void> => command('chat_install', { path });
export const chatRemove = (): Promise<void> => command('chat_remove', {});
/** Запрос модулю чата; ошибка модуля становится исключением. */
export async function chatCall<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const reply = await command<{ ok: boolean; result: T; error?: string }>('chat_call', { request: { cmd, ...args } });
  if (!reply.ok) throw new Error(reply.error ?? 'ошибка модуля чата');
  return reply.result;
}

/** Окно выбора файла для вложения. null, если отказались. */
export async function pickAttachment(): Promise<string | null> {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const r = await open({ title: 'Выберите файл для вложения', multiple: false });
    return typeof r === 'string' ? r : null;
  }
  if (!token) throw new Error('Вложения работают только в установленной программе.');
  const res = await fetch('/api/pick_open', { method: 'POST', body: JSON.stringify({ title: 'Выберите файл для вложения' }), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string | null;
}

/** Сохраняемая часть учётной записи (без пароля). remember: пароль лежит в системной ключнице. */
export type SavedAccount = Omit<Account, 'pass'> & { remember?: boolean };
/** Последний подключённый ящик и список всех сохранённых. Паролей здесь нет. */
const KEY = 'ens-dialog.account';
const LIST = 'ens-dialog.accounts';
export const accountId = (a: Pick<Account, 'user' | 'host' | 'port'>): string => `${a.user}@${a.host.toLowerCase()}:${a.port}`;
const read = <T>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T; } catch { return null; } };
const write = (key: string, v: unknown): void => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* без сохранения */ } };
export const loadSaved = (): SavedAccount | null => read<SavedAccount>(KEY);
/** Список ящиков; единственный ящик из прежней версии тоже попадает в него. */
export function loadAccounts(): SavedAccount[] {
  const list = read<SavedAccount[]>(LIST);
  if (Array.isArray(list)) return list;
  const one = loadSaved();
  return one ? [one] : [];
}
function store(a: SavedAccount): void {
  const list = loadAccounts();
  const i = list.findIndex((x) => accountId(x) === accountId(a));
  if (i < 0) list.push(a); else list[i] = a;
  write(LIST, list);
  write(KEY, a);
}
export function saveAccount(a: Account): void {
  const { pass: _p, ...rest } = a;
  const old = loadAccounts().find((x) => accountId(x) === accountId(a));
  store({ ...rest, remember: !!old?.remember });
}
/** Отметить у последнего подключённого ящика, что пароль лежит в ключнице. */
export function markRemembered(on: boolean): void {
  const s = loadSaved();
  if (s) store({ ...s, remember: on });
}
/** Убрать ящик из списка (письма на сервере не трогаются). */
export function forgetAccount(a: SavedAccount): void {
  const rest = loadAccounts().filter((x) => accountId(x) !== accountId(a));
  write(LIST, rest);
  const last = loadSaved();
  if (last && accountId(last) === accountId(a)) write(KEY, rest[0] ?? null);
}
