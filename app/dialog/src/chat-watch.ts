// SPDX-License-Identifier: AGPL-3.0-or-later
// Новые сообщения чата, пока программа открыта (в том числе при закрытом окне чата): число на кнопке и уведомление.
import { chatCall, chatInstalled } from './backend';

const EVERY = 20000;
interface Room { id: string; name: string; unread: number; invited: boolean }

export interface ChatWatchHost {
  badge(count: number): void;
  notify(text: string): void;
  /** Показывать ли в уведомлении название беседы. */
  preview(): boolean;
}

export function watchChat(host: ChatWatchHost, every = EVERY): void {
  let seen: Map<string, number> | null = null;
  const tick = async (): Promise<void> => {
    try {
      if (!(await chatInstalled()) || !(await chatCall<{ signedIn: boolean }>('status')).signedIn) { seen = null; host.badge(0); return; }
      const rooms = await chatCall<Room[]>('rooms');
      const now = new Map(rooms.map((r) => [r.id, r.invited ? 1 : r.unread]));
      host.badge([...now.values()].reduce((a, b) => a + b, 0));
      // Первый раз только запоминаем: о старом не напоминаем.
      const fresh = seen ? rooms.filter((r) => now.get(r.id)! > (seen!.get(r.id) ?? 0)) : [];
      seen = now;
      if (!fresh.length) return;
      const names = fresh.slice(0, 3).map((r) => (r.invited ? `приглашение: ${r.name}` : r.name)).join(', ');
      host.notify(host.preview() ? `Новое в чате: ${names}` : 'Новое в чате');
    } catch { /* нет связи с сервером чата: проверим в следующий раз */ }
    finally { window.setTimeout(() => void tick(), every); }
  };
  void tick();
}
