// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Slides в версии для РЕД ОС 7 (окно Chromium + помощник, app/table/redos7): копии для восстановления на диске
// помощника, вопрос «Сохранить изменения?» при закрытии окна, «Открыть с помощью» (параметры адреса open и recover).
// Вне этой версии (браузер, Tauri) ничего не делает: там работает восстановление через IndexedDB (recovery.ts).

import { closeGuardLocal, isLocalApp, recovery, type RecoverableDoc } from '../../shared/src/platform';

export interface DesktopHost {
  id(): string;
  name(): string;
  path(): string | undefined;
  modified(): number | undefined;
  dirty(): boolean;
  /** Собранный .pptx текущей презентации. */
  bytes(): Uint8Array;
  openPath(path: string): Promise<void>;
  /** Открыть восстановленную копию как несохранённую презентацию. */
  restored(bytes: Uint8Array, title: string): void;
  notice(text: string, actions: { label: string; run: () => void }[]): void;
}

export const isLocal = isLocalApp;

let host: DesktopHost;
let tracked = false;
let rev = 0;
let persistedRev = -1;

/** Любая правка: счётчик нужен, чтобы закрытие окна знало, все ли правки уже в снимке на диске. */
export const touch = (): void => { rev++; };

/** Снимок презентации в папку восстановления помощника (через 1,5 с после правки). true — записан. */
export async function persist(): Promise<boolean> {
  if (!isLocalApp) return true;
  try {
    if (!host.dirty()) {
      if (tracked) { await recovery.forget(host.id()); tracked = false; }
      persistedRev = rev;
      return true;
    }
    if (!tracked) {
      await recovery.begin(host.id(), { source_path: host.path() ?? '', title: host.name(), source_modified_ms: host.modified() ?? 0, snapshot_ms: 0, journal_entries: 0, format: 'pptx' });
      tracked = true;
    }
    const at = rev;
    const bytes = host.bytes();
    // Запасная копия (snapshot.xlsx — общее имя помощника, внутри наш .pptx): при «Не сохранять» помощник кладёт её
    // в копии на диске и только тогда удаляет снимок; без неё презентацию снова предлагали бы восстановить.
    await recovery.snapshotXlsx(host.id(), bytes);
    await recovery.snapshot(host.id(), bytes);
    persistedRev = at;
    return true;
  } catch {
    return false;
  }
}

/** Презентация сохранена или закрыта без сохранения: копия больше не нужна. */
export async function forget(id: string): Promise<void> {
  if (!isLocalApp) return;
  tracked = false;
  await recovery.forget(id).catch(() => {});
}

async function restore(session: string, id: string, title: string, reopen: boolean): Promise<void> {
  const data = await recovery.load(session, id);
  host.restored(data.snapshot, title);
  // Сначала новая копия под новым именем сеанса, потом удаляем старую: между ними правки не теряются.
  if (await persist() && reopen) await recovery.discard(session, id).catch(() => {});
}

async function offerCrashed(): Promise<void> {
  const list = await recovery.list().catch(() => [] as RecoverableDoc[]);
  if (!list.length) return;
  const d = list.sort((a, b) => b.meta.snapshot_ms - a.meta.snapshot_ms)[0];
  const when = new Date(d.meta.snapshot_ms || d.crashed_ms).toLocaleString('ru-RU');
  host.notice(`Найдена несохранённая презентация «${d.meta.title}» (${when}). Восстановить её?`, [
    { label: 'Восстановить', run: () => void restore(d.session, d.id, d.meta.title, true).catch(() => {}) },
    { label: 'Удалить копию', run: () => { list.forEach((x) => void recovery.discard(x.session, x.id).catch(() => {})); } },
  ]);
}

/** Запуск: параметры адреса (open, recover, new) и предложение восстановить после сбоя. */
export async function start(h: DesktopHost): Promise<boolean> {
  if (!isLocalApp) return false;
  host = h;
  setInterval(() => void recovery.heartbeat().catch(() => {}), 30_000);
  closeGuardLocal(
    () => ({ id: host.id(), title: host.name(), dirty: host.dirty() }),
    () => tracked && persistedRev === rev,
    () => void persist(),
  );
  const params = new URLSearchParams(location.search);
  const open = params.get('open');
  const recover = params.get('recover');
  if (open) await host.openPath(open);
  else if (recover) {
    const [session, id] = recover.split('/');
    await restore(session, id, params.get('title') ?? 'Презентация', params.get('reopen') === '1').catch(() => {});
  } else if (!params.get('new')) await offerCrashed();
  return true;
}
