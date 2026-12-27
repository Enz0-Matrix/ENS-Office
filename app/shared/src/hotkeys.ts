// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Горячие клавиши» (§5 требований): свои сочетания, поиск, предупреждение о конфликте,
// сброс, экспорт и импорт профиля. Настройка своя у каждого редактора: `ens-<app>.hotkeys`.

import { allCommands, defaultKeys, keyLabel, keyOf, matchScore, setKeyOverrides, suspendKeys, type Command } from './commands';
import { saveJsonFile } from './save-text';

export type Overrides = Record<string, string[]>;

const KEY = /^(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Za-z0-9]+$/;
/** Буфер обмена принадлежит системе. */
const RESERVED = ['Ctrl+KeyC', 'Ctrl+KeyX', 'Ctrl+KeyV', 'Alt+F4'];

/** Почему сочетание назначить нельзя, или null. */
export function keyProblem(key: string): string | null {
  if (!KEY.test(key)) return 'Такое сочетание не поддерживается.';
  if (RESERVED.includes(key)) return `${keyLabel(key)} занято системой.`;
  if (!/(Ctrl|Alt)\+/.test(key) && !/(^|\+)F\d{1,2}$/.test(key)) return 'Нужны Ctrl или Alt либо клавиша F1–F12: иначе нельзя будет набирать текст.';
  return null;
}

/** Разбор файла профиля; неизвестное и недопустимое отбрасывается. Строка — почему файл не подходит. */
export function parseProfile(text: string, app: string): Overrides | string {
  let data: { app?: unknown; keys?: unknown };
  try { data = JSON.parse(text); } catch { return 'Файл не читается: это не профиль клавиш.'; }
  if (!data || typeof data.keys !== 'object' || !data.keys || Array.isArray(data.keys)) return 'Это не профиль клавиш.';
  if (data.app !== app) return 'Профиль сделан для другого редактора.';
  const out: Overrides = {};
  for (const [id, keys] of Object.entries(data.keys as Record<string, unknown>)) {
    if (Array.isArray(keys)) out[id] = keys.filter((k): k is string => typeof k === 'string' && !keyProblem(k));
  }
  return out;
}

const load = (app: string): Overrides => {
  try {
    const saved = localStorage.getItem(`ens-${app}.hotkeys`);
    const parsed = saved ? parseProfile(saved, app) : {};
    return typeof parsed === 'string' ? {} : parsed;
  } catch { return {}; }
};

const listed = (): Command[] => allCommands().filter((c) => !c.nativeKeys && !c.id.includes(':') && c.label)
  .sort((a, b) => a.label.localeCompare(b.label, 'ru'));

/** Применяет сохранённые сочетания и возвращает функцию «открыть окно». */
export function initHotkeys(app: string, changed: () => void): () => void {
  let overrides = load(app);
  setKeyOverrides(overrides);

  const save = (next: Overrides) => {
    overrides = next;
    try {
      if (Object.keys(next).length) localStorage.setItem(`ens-${app}.hotkeys`, JSON.stringify({ app, keys: next }));
      else localStorage.removeItem(`ens-${app}.hotkeys`);
    } catch { /* хранилище недоступно: настройка действует до закрытия окна */ }
    setKeyOverrides(next);
    changed();
  };
  window.addEventListener('storage', (e) => {
    if (e.key === `ens-${app}.hotkeys`) { overrides = load(app); setKeyOverrides(overrides); changed(); }
  });

  return () => {
    if (document.querySelector('.hotkeys-overlay')) return;
    suspendKeys(true);
    const overlay = document.createElement('div');
    overlay.className = 'overlay hotkeys-overlay';
    overlay.innerHTML = `<div class="modal" role="dialog" aria-label="Горячие клавиши">
      <h2>Горячие клавиши</h2>
      <input type="search" data-f="find" placeholder="Поиск команды или сочетания" aria-label="Поиск команды или сочетания">
      <div data-f="list" class="hk-list"></div>
      <p data-f="note" role="alert"></p>
      <div class="rec-actions">
        <button data-act="export">Сохранить профиль…</button><button data-act="import">Загрузить профиль…</button>
        <button data-act="reset">Сбросить все</button><button data-act="close" class="primary">Закрыть</button>
      </div>
      <input type="file" data-f="file" accept=".json" hidden></div>`;
    document.body.append(overlay);
    const $ = <T extends HTMLElement>(sel: string) => overlay.querySelector<T>(sel)!;
    const find = $<HTMLInputElement>('[data-f="find"]'), list = $('[data-f="list"]');
    const say = (text: string) => { $('[data-f="note"]').textContent = text; };
    let recording: string | null = null;

    const close = () => { suspendKeys(false); overlay.remove(); };
    /** Отдаёт сочетание команде и забирает у прежних владельцев. */
    const assign = (command: Command, key: string) => {
      const next = { ...overrides };
      for (const other of listed()) {
        if (other.id !== command.id && other.keys?.includes(key)) next[other.id] = other.keys.filter((k) => k !== key);
      }
      next[command.id] = [key];
      save(next);
    };
    const owner = (key: string, except: string) => listed().find((c) => c.id !== except && c.keys?.includes(key));

    const draw = () => {
      const query = find.value.trim();
      const shown = listed().filter((c) => !query || (c.keys ?? []).some((k) => keyLabel(k).toLowerCase().includes(query.toLowerCase()))
        || [c.label, ...(c.keywords ?? [])].some((t) => matchScore(query, t) > 0));
      list.replaceChildren(...shown.map((c) => {
        const row = document.createElement('div');
        row.className = 'hk-row';
        row.dataset.id = c.id;
        const name = document.createElement('span');
        name.textContent = c.label;
        const keys = document.createElement('kbd');
        keys.textContent = recording === c.id ? 'нажмите клавиши…' : (c.keys ?? []).map(keyLabel).join(', ') || '—';
        const button = (label: string, act: string) => {
          const b = document.createElement('button');
          b.textContent = label;
          b.dataset.act = act;
          b.setAttribute('aria-label', `${label}: ${c.label}`);
          return b;
        };
        row.append(name, keys, button(recording === c.id ? 'Отмена' : 'Изменить', 'record'), button('Убрать', 'clear'), button('Сброс', 'one'));
        row.querySelector<HTMLButtonElement>('[data-act="clear"]')!.disabled = !c.keys?.length;
        row.querySelector<HTMLButtonElement>('[data-act="one"]')!.disabled = !overrides[c.id];
        return row;
      }));
    };

    /** Сочетание, ожидающее подтверждения о конфликте. */
    let pending: { id: string; key: string } | null = null;
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (!recording) {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        return;
      }
      e.preventDefault();
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
      const command = listed().find((c) => c.id === recording)!;
      if (e.key === 'Escape') { recording = null; pending = null; say(''); draw(); return; }
      const key = keyOf(e);
      const problem = keyProblem(key);
      if (problem) { say(problem); return; }
      const other = owner(key, command.id);
      if (other && !(pending?.id === command.id && pending.key === key)) {
        pending = { id: command.id, key };
        say(`${keyLabel(key)} уже назначено: «${other.label}». Нажмите то же сочетание ещё раз, чтобы переназначить, или Esc.`);
        return;
      }
      assign(command, key);
      recording = null;
      pending = null;
      say(`«${command.label}»: ${keyLabel(key)}.`);
      draw();
    });

    overlay.addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      const act = button?.dataset.act;
      if (!act) return;
      const id = button!.closest<HTMLElement>('.hk-row')?.dataset.id;
      const command = listed().find((c) => c.id === id);
      if (act === 'close') close();
      else if (act === 'record') {
        recording = recording === id ? null : id!;
        pending = null;
        say(recording ? 'Нажмите новое сочетание. Esc — отмена.' : '');
        draw();
        list.querySelector<HTMLButtonElement>(`[data-id="${id}"] [data-act="record"]`)?.focus();
      } else if (act === 'clear' && command) { save({ ...overrides, [command.id]: [] }); draw(); }
      else if (act === 'one' && command) {
        const next = { ...overrides };
        delete next[command.id];
        // Возвращаемое сочетание могло быть отдано другой команде: забираем обратно.
        for (const key of defaultKeys(command.id)) {
          const other = owner(key, command.id);
          if (other) next[other.id] = other.keys!.filter((k) => k !== key);
        }
        save(next);
        say('');
        draw();
      } else if (act === 'reset') { save({}); say('Все сочетания стандартные.'); draw(); }
      else if (act === 'import') $<HTMLInputElement>('[data-f="file"]').click();
      else if (act === 'export') {
        void saveJsonFile(`ens-${app}-hotkeys.json`, JSON.stringify({ app, keys: overrides }, null, 2), 'Куда сохранить профиль клавиш')
          .then((path) => { if (path) say(`Профиль сохранён: ${path}`); }, (err) => say(`Не удалось сохранить: ${err}`));
      }
    });
    $<HTMLInputElement>('[data-f="file"]').addEventListener('change', async (e) => {
      const input = e.target as HTMLInputElement, file = input.files?.[0];
      input.value = '';
      if (!file) return;
      const parsed = file.size > 1_000_000 ? 'Файл слишком большой.' : parseProfile(await file.text(), app);
      if (typeof parsed === 'string') { say(parsed); return; }
      save(parsed);
      say(`Профиль загружен: изменённых команд — ${Object.keys(parsed).length}.`);
      draw();
    });
    find.addEventListener('input', () => { recording = null; pending = null; draw(); });
    draw();
    find.focus();
  };
}
