// SPDX-License-Identifier: AGPL-3.0-or-later
// Значки ленты: берутся по одному, общий ribbon.ts тянет все значки и шрифты редакторов.
import drafts_24 from '@fluentui/svg-icons/icons/drafts_24_regular.svg?raw';
import compose_24 from '@fluentui/svg-icons/icons/compose_24_regular.svg?raw';
import arrow_sync_24 from '@fluentui/svg-icons/icons/arrow_sync_24_regular.svg?raw';
import person_accounts_24 from '@fluentui/svg-icons/icons/person_accounts_24_regular.svg?raw';
import archive_24 from '@fluentui/svg-icons/icons/archive_24_regular.svg?raw';
import beaker_24 from '@fluentui/svg-icons/icons/beaker_24_regular.svg?raw';
import contact_card_24 from '@fluentui/svg-icons/icons/contact_card_24_regular.svg?raw';
import chat_24 from '@fluentui/svg-icons/icons/chat_24_regular.svg?raw';
import settings_24 from '@fluentui/svg-icons/icons/settings_24_regular.svg?raw';
import signature_24 from '@fluentui/svg-icons/icons/signature_24_regular.svg?raw';
import task_list_square_ltr_24 from '@fluentui/svg-icons/icons/task_list_square_ltr_24_regular.svg?raw';
import book_open_24 from '@fluentui/svg-icons/icons/book_open_24_regular.svg?raw';
import calendar_24 from '@fluentui/svg-icons/icons/calendar_ltr_24_regular.svg?raw';

const ICONS: Record<string, string> = {
  drafts: drafts_24,
  calendar: calendar_24,
  tasks: task_list_square_ltr_24,
  sign: signature_24,
  'write': compose_24,
  'refresh': arrow_sync_24,
  'acc': person_accounts_24,
  'archive': archive_24,
  'demo': beaker_24,
  'book': contact_card_24,
  'chat-open': chat_24,
  'prefs': settings_24,
  'dict': book_open_24,
};

export function drawRibbonIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((e) => { e.innerHTML = ICONS[e.dataset.icon!] ?? ''; });
}
