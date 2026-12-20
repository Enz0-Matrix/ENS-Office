// SPDX-License-Identifier: AGPL-3.0-or-later
// «Что нового»: карточка при первом запуске после обновления (общий код всех приложений).
// Заметки версии берутся из docs/releases/*.md, встроенных в сборку: краткий список, без технических деталей.
// Карточка не блокирует работу (не модальная). «Показать снова» — команда `help.whatsNew` (и кнопка в «О программе»).
import { settings, saveSettings } from './settings';

export interface WhatsNewConfig {
  /** Ключ приложения для запоминания показанной версии: 'text', 'table'… */
  app: string;
  /** Название в заголовке карточки: «ENS-Text». */
  title: string;
  version: string;
  /** Содержимое заметок (docs/releases/*.md, импорт ?raw): путь файла → текст. */
  notes: Record<string, string>;
}

export interface NoteItem { title: string; text: string }

const CLEAN_SECTION = /^\*\*(новое|исправлено|улучшено|изменено|что нового|что (исправлено|добавлено|изменилось|нового)[^*]*)\*\*\s*$/i;
const STOP_SECTION = /^\*\*(что (не )?проверено|что не проверено|ограничения|известные)/i;

/** Краткий список из заметок: заголовок пункта и первое предложение, без технических деталей и разделов проверки. */
export function parseNotes(md: string): NoteItem[] {
  const out: NoteItem[] = [];
  let inList = false, anySection = false;
  const lines = md.split(/\r?\n/);
  for (const line of lines) if (CLEAN_SECTION.test(line.trim())) anySection = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (STOP_SECTION.test(line)) break;
    if (/^\*\*[^*]+\*\*\s*$/.test(line)) { inList = CLEAN_SECTION.test(line); continue; }
    if ((anySection && !inList) || !line.startsWith('- ')) continue;
    const m = /^-\s+\*\*(.+?)\*\*\s*(.*)$/.exec(line);
    const title = (m ? m[1] : '').replace(/[.:]\s*$/, '').trim();
    const body = (m ? m[2] : line.slice(2)).trim();
    const first = firstSentence(clean(body));
    const t = title || first;
    if (!t) continue;
    out.push({ title: t, text: title ? first : '' });
  }
  return out;
}

/** Убрать разметку Markdown и ссылки на внутренности (`код`, #номера, пути). */
function clean(s: string): string {
  return s.replace(/`([^`]*)`/g, '$1').replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s*\(#\d+[^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

function firstSentence(s: string): string {
  const m = /^(.{20,130}?[.!?])(\s|$)/.exec(s);
  const t = m ? m[1] : s.slice(0, 130);
  return t.length < s.length && !m ? `${t.trimEnd()}…` : t;
}

/** Заметки именно этой версии: файл вида …-v1.0.5.md или v1.0.5.md. */
export function notesFor(cfg: WhatsNewConfig): NoteItem[] {
  const file = Object.keys(cfg.notes).find((p) => new RegExp(`(^|[/\\\\-])v?${cfg.version.replace(/\./g, '\\.')}\\.md$`).test(p));
  return file ? parseNotes(cfg.notes[file]) : [];
}

let card: HTMLElement | null = null;

export function closeWhatsNew(): void { card?.remove(); card = null; }

/** Показать карточку. force — по просьбе пользователя («Показать снова»), без проверки настройки и версии. */
export function showWhatsNew(cfg: WhatsNewConfig, force = false): boolean {
  const items = notesFor(cfg);
  if (!items.length) {
    if (force) {
      closeWhatsNew();
      card = build(cfg, [{ title: 'Для этой версии нет списка изменений.', text: '' }]);
      document.body.append(card);
      return true;
    }
    return false;
  }
  if (!force && (settings.whatsNewShow === false || settings.whatsNewSeen?.[cfg.app] === cfg.version)) return false;
  closeWhatsNew();
  card = build(cfg, items);
  document.body.append(card);
  return true;
}

function build(cfg: WhatsNewConfig, items: NoteItem[]): HTMLElement {
  const root = document.createElement('aside');
  root.className = 'whats-new';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Что нового');
  const h = document.createElement('h2');
  h.textContent = `Что нового в ${cfg.title} ${cfg.version}`;
  const ul = document.createElement('ul');
  for (const it of items.slice(0, 8)) {
    const li = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = it.title;
    li.append(b);
    if (it.text) li.append(` ${it.text}`);
    ul.append(li);
  }
  const foot = document.createElement('div');
  foot.className = 'wn-foot';
  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = settings.whatsNewShow !== false;
  box.addEventListener('change', () => { settings.whatsNewShow = box.checked; saveSettings(); });
  label.append(box, ' Показывать при обновлении');
  const ok = document.createElement('button');
  ok.className = 'primary';
  ok.textContent = 'Понятно';
  ok.addEventListener('click', closeWhatsNew);
  foot.append(label, ok);
  root.append(h, ul, foot);
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeWhatsNew(); });
  // Версия отмечена показанной сразу: карточка не повторяется, пока не выйдет следующая.
  settings.whatsNewSeen = { ...(settings.whatsNewSeen ?? {}), [cfg.app]: cfg.version };
  saveSettings();
  return root;
}

/** При запуске: показать карточку, если это первый запуск этой версии. Работу не блокирует. */
export function initWhatsNew(cfg: WhatsNewConfig, delayMs = 1500): void {
  // В автотестах карточки нет (мешает щелчкам), кроме ?whatsnew=1.
  if (navigator.webdriver && !/[?&]whatsnew=1/.test(location.search)) return;
  setTimeout(() => { try { showWhatsNew(cfg); } catch { /* карточка необязательна */ } }, delayMs);
}

/** Строка настройки «Показывать при обновлении» для окон параметров. */
export function whatsNewSetting(): HTMLElement {
  const label = document.createElement('label');
  label.className = 'wn-setting';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = settings.whatsNewShow !== false;
  box.addEventListener('change', () => { settings.whatsNewShow = box.checked; saveSettings(); });
  label.append(box, ' Показывать «Что нового» при обновлении');
  return label;
}
