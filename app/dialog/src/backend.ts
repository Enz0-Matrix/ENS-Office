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

/** Сохраняемая часть учётной записи (без пароля). */
export type SavedAccount = Omit<Account, 'pass'>;
const KEY = 'ens-dialog.account';
export const loadSaved = (): SavedAccount | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
export const saveAccount = (a: Account): void => { try { const { pass: _p, ...rest } = a; localStorage.setItem(KEY, JSON.stringify(rest)); } catch { /* без сохранения */ } };
export const forgetAccount = (): void => { try { localStorage.removeItem(KEY); } catch { /* нечего забывать */ } };
