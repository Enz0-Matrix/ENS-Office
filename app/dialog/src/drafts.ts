// SPDX-License-Identifier: AGPL-3.0-or-later
// Черновики писем на этом компьютере. Каждый лежит своей записью: новое письмо не затирает прежнее, а испорченная
// запись не губит остальные. На почтовом сервере черновики ничего не меняют.
import type { ComposeInit } from './compose-ui';

export interface Draft {
  id: string;
  /** Адрес ящика, из которого писали; пусто у черновика из прежней версии. */
  me: string;
  updated: number;
  data: ComposeInit;
}

const PREFIX = 'ens-dialog.draft.';
/** Единственный черновик прежних версий. */
const OLD = 'ens-dialog.draft';
/** Событие «список черновиков изменился»: по нему обновляется кнопка в ленте. */
export const CHANGED = 'ens-drafts';
const notify = (): void => { dispatchEvent(new Event(CHANGED)); };

const write = (d: Draft): boolean => {
  try { localStorage.setItem(PREFIX + d.id, JSON.stringify(d)); return true; } catch { return false; }
};

/** false: не записалось (кончилось место или хранилище недоступно). */
export function saveDraft(d: Draft): boolean {
  if (!write(d)) return false;
  notify();
  return true;
}

export function removeDraft(id: string): void {
  try { localStorage.removeItem(PREFIX + id); } catch { /* нечего стирать */ }
  notify();
}

/** Черновик прежней версии переносится в список; старая запись стирается только после удачной новой. */
function adopt(): void {
  const raw = localStorage.getItem(OLD);
  if (!raw) return;
  try {
    const data = JSON.parse(raw) as ComposeInit | null;
    // Без события: оно снова позовёт список, а старая запись ещё на месте, и черновик размножился бы.
    if (data && write({ id: crypto.randomUUID(), me: '', updated: Date.now(), data })) localStorage.removeItem(OLD);
  } catch { /* не читается: оставляем как есть */ }
}

/** Все черновики, свежие первыми. */
export function listDrafts(): Draft[] {
  const out: Draft[] = [];
  try {
    adopt();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      try {
        const d = JSON.parse(localStorage.getItem(key)!) as Draft;
        if (d && d.data && d.id) out.push(d);
      } catch { /* испорченную запись не трогаем */ }
    }
  } catch { /* хранилище недоступно */ }
  return out.sort((a, b) => b.updated - a.updated);
}
