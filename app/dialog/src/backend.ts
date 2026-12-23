// SPDX-License-Identifier: AGPL-3.0-or-later
// Связь интерфейса с чтением почты (mail-core): в оболочке Tauri команда `mail_fetch` через invoke, в версии для
// РЕД ОС 7 запрос к помощнику (ключ в адресе окна ?t=…, как у остальных приложений). В обычном браузере почты нет.
import { invoke } from '@tauri-apps/api/core';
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
  const args = { account, folder, uid, index, path, overwrite: true };
  if (isTauri) { try { return await invoke<string>('mail_save_attachment', args); } catch (e) { throw new Error(String(e)); } }
  if (!token) throw new Error('Сохранение вложений работает только в установленной программе.');
  const res = await fetch('/api/mail_save_attachment', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string;
}

/** Исходящее письмо (имена полей как в ядре, snake_case). */
export interface Outgoing { from_name: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; in_reply_to: string | null; references: string[]; attachments: string[] }
export interface SendReport { message_id: string; copy: string | null; copy_error: string | null }

/** Отправка. Вызывается ТОЛЬКО после явного подтверждения пользователя. */
export async function sendMail(account: Account, outgoing: Outgoing, saveCopy: boolean): Promise<SendReport> {
  const args = { account, outgoing, saveCopy };
  if (isTauri) { try { return await invoke<SendReport>('mail_send', args); } catch (e) { throw new Error(String(e)); } }
  if (!token) throw new Error('Отправка работает только в установленной программе.');
  const res = await fetch('/api/mail_send', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as SendReport;
}

/** Есть ли системная ключница (только в установленной программе). */
export const keyringAvailable = (): boolean => isTauri || !!token;
/** Пароль в системной ключнице: get (вернуть или null), set (сохранить account.pass), delete (забыть). */
export async function keyring(account: Account, op: 'get' | 'set' | 'delete'): Promise<string | null> {
  const args = { account, op };
  if (isTauri) { try { return await invoke<string | null>('mail_secret', args); } catch (e) { throw new Error(String(e)); } }
  const res = await fetch('/api/mail_secret', { method: 'POST', body: JSON.stringify(args), headers: { 'x-ens-token': token!, 'content-type': 'application/json' } });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as string | null;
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
const KEY = 'ens-dialog.account';
export const loadSaved = (): SavedAccount | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
export const saveAccount = (a: Account): void => { try { const { pass: _p, ...rest } = a; const old = loadSaved(); localStorage.setItem(KEY, JSON.stringify({ ...rest, remember: !!old?.remember && old.user === a.user && old.host === a.host })); } catch { /* без сохранения */ } };
/** Отметить в сохранённой записи, что пароль лежит в ключнице. */
export const markRemembered = (on: boolean): void => { try { const s = loadSaved(); if (s) localStorage.setItem(KEY, JSON.stringify({ ...s, remember: on })); } catch { /* без сохранения */ } };
export const forgetAccount = (): void => { try { localStorage.removeItem(KEY); } catch { /* нечего забывать */ } };
