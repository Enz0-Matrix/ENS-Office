// SPDX-License-Identifier: AGPL-3.0-or-later
// Адресная книга с сервера CardDAV, только чтение. Лежит отдельно от своей книги и при обновлении заменяется целиком,
// свои контакты не трогаются. Пароля здесь нет: он только в системной ключнице (по галочке) или вводится заново.
import { carddavFetch, keyring, keyringAvailable, type Account } from './backend';
import { parseVcard, type Contact } from './contacts';

const KEY = 'ens-dialog.carddav';
export interface Remote { url: string; user: string; remember: boolean; at: number; contacts: Contact[] }

export function loadRemote(): Remote | null {
  try { const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Remote | null; return r && Array.isArray(r.contacts) ? r : null; } catch { return null; }
}

/** Запись ключницы привязана к серверу и имени; приставка не даёт спутать её с паролем почты. */
function entry(url: string, user: string, pass: string): Account {
  const u = new URL(url.includes('://') ? url : `https://${url}`);
  return { host: `carddav:${u.hostname}`, port: Number(u.port) || (u.protocol === 'http:' ? 80 : 443), security: 'tls', user, pass, me: '' };
}

export const savedPassword = async (url: string, user: string): Promise<string | null> => (keyringAvailable() ? keyring(entry(url, user, ''), 'get') : null);

/** Загрузить книгу. Пароль сохраняется в ключнице только после удачного входа и только по просьбе. */
export async function syncRemote(url: string, user: string, pass: string, remember: boolean): Promise<{ remote: Remote; warning: string }> {
  const books = await carddavFetch(url, user, pass);
  const contacts = books.flatMap((b) => b.vcards).flatMap(parseVcard);
  const old = loadRemote();
  const remote: Remote = { url, user, remember, at: Date.now(), contacts };
  try { localStorage.setItem(KEY, JSON.stringify(remote)); } catch { throw new Error('Адресная книга не поместилась в хранилище программы.'); }
  let warning = '';
  try {
    if (old?.remember && (old.url !== url || old.user !== user)) await keyring(entry(old.url, old.user, ''), 'delete');
    if (remember) await keyring(entry(url, user, pass), 'set');
    else if (old?.remember) await keyring(entry(url, user, ''), 'delete');
  } catch (e) { warning = `Пароль не сохранён: ${(e as Error).message ?? e}`; }
  return { remote, warning };
}

/** Убрать книгу с этого компьютера и забыть пароль. На сервере ничего не происходит. */
export async function dropRemote(): Promise<void> {
  const old = loadRemote();
  if (old?.remember) await keyring(entry(old.url, old.user, ''), 'delete');
  localStorage.removeItem(KEY);
}
