// SPDX-License-Identifier: AGPL-3.0-or-later
// Напоминание «документ не сохранялся более N минут» (общее для редакторов).
// Показывает плашку, когда несохранённая работа длится дольше N минут, и убирает её сама,
// как только документ сохранён любым способом (кнопка «Сохранить», значок дискеты, Ctrl+S, «Сохранить как»).

export interface SaveReminderHost {
  /** Через сколько минут напоминать (0 — не напоминать). */
  minutes: () => number;
  isDirty: () => boolean;
  /** Когда начались несохранённые изменения (мс), 0 — нет. */
  dirtySince: () => number;
  /** Плашка занята другим сообщением: напоминание не перебивает его. */
  noticeBusy: () => boolean;
  showNotice: (text: string, actions: { label: string; run: () => void }[]) => void;
  hideNotice: () => void;
  save: () => void;
}

export interface SaveReminder {
  /** Раз в несколько секунд: показать напоминание, если пора. */
  tick: () => void;
  /** После любого изменения состояния «сохранено / не сохранено»: убрать показанное напоминание, если сохранили. */
  sync: () => void;
  /** Сбросить отсчёт (например, после смены настройки). */
  reset: () => void;
}

export function createSaveReminder(h: SaveReminderHost, now: () => number = Date.now): SaveReminder {
  let last = 0;
  let shown = false;
  const hide = () => { if (shown) { shown = false; h.hideNotice(); } };
  return {
    tick() {
      const mins = h.minutes();
      const since = h.dirtySince();
      if (!(mins > 0 && h.isDirty() && since && now() - since >= mins * 60_000 && now() - last >= mins * 60_000) || h.noticeBusy()) return;
      last = now();
      shown = true;
      h.showNotice(`Документ не сохранялся ${Math.round((now() - since) / 60_000)} мин.`, [
        { label: 'Сохранить', run: () => { hide(); h.save(); } },
        { label: 'Напомнить позже', run: hide },
      ]);
    },
    sync() { if (shown && !h.isDirty()) hide(); },
    reset() { last = 0; },
  };
}
