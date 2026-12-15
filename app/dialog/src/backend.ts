// SPDX-License-Identifier: AGPL-3.0-or-later
// Связь интерфейса с чтением почты (mail-core): в оболочке Tauri команда `mail_fetch` через invoke, в версии для
// РЕД ОС 7 запрос к помощнику (ключ в адресе окна ?t=…, как у остальных приложений). В обычном браузере почты нет.
import { invoke } from '@tauri-apps/api/core';
import type { Mail } from './mail';

export type Security = 'tls' | 'starttls' | 'none';

/** Учётная запись. Пароль хранится только в памяти окна и не сохраняется на диск (ключница системы позже). */
export interface Account { host: string; port: number; security: Security; user: string; pass: string; me: string }
export interface Folder { name: string; path: string; special: string | null }
export interface Fetched { folders: Folder[]; mails: Mail[] }

const isTauri = '__TAURI_INTERNALS__' in window;
const token: string | null = (() => {
  if (isTauri || location.hostname !== '127.0.0.1') return null;
  const t = new URLSearchParams(location.search).get('t');
  try { if (t) sessionStorage.setItem('ens-token', t); return t ?? sessionStorage.getItem('ens-token'); } catch { return t; }
})();

/** Есть ли программа-помощник, которая умеет ходить на почтовый сервер. */
export const mailAvailable = (): boolean => isTauri || token !== null;

export async function fetchMail(account: Account, folder: string, limit = 50): Promise<Fetched> {
  if (isTauri) {
    try { return await invoke<Fetched>('mail_fetch', { account, folder, limit }); } catch (e) { throw new Error(String(e)); }
  }
  if (!token) throw new Error('Подключение к почте работает только в установленной программе, не в браузере.');
  const res = await fetch('/api/mail_fetch', { method: 'POST', body: JSON.stringify({ account, folder, limit }), headers: { 'x-ens-token': token, 'content-type': 'application/json' } });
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

/** Сохраняемая часть учётной записи (без пароля). */
export type SavedAccount = Omit<Account, 'pass'>;
const KEY = 'ens-dialog.account';
export const loadSaved = (): SavedAccount | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
export const saveAccount = (a: Account): void => { try { const { pass: _p, ...rest } = a; localStorage.setItem(KEY, JSON.stringify(rest)); } catch { /* без сохранения */ } };
export const forgetAccount = (): void => { try { localStorage.removeItem(KEY); } catch { /* нечего забывать */ } };
