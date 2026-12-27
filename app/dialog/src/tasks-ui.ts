// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Дела»: список «Сегодня», все дела, карточка дела с письмами и историей.
import { ask } from './ask';
import { addressHints } from './contacts-ui';
import { HAS_TASKS } from './reminders';
import { cancelChanges, inviteChanges, parseIcs, toIcs } from './ics';
import { addDays, between, parseRule, PRESETS, withUntil } from './repeat';
import { BLANK, BUILTIN, calendarDays, changes, day, DONE, dueNow, fold, newStatusId, statusChanges, statusList, todayList, WAITING, type Change, type Fields, type MailRef, type Status, type Task } from './tasks';

export interface TasksHost {
  log(add: Change[]): Promise<Change[]>;
  me(): string;
  seen(): { name: string; addr: string }[];
  /** Показать беседу с этим письмом; false, если письмо сейчас не загружено. */
  openMail(id: string): boolean;
  /** Пришло чужое письмо в беседу дела позже этого времени. */
  answered(mails: MailRef[], since: number): boolean;
  save(name: string, data: Uint8Array): Promise<boolean>;
}

const FIELD_NAMES: Record<string, string> = { title: 'название', note: 'заметка', status: 'статус', due: 'срок', time: 'время', remind: 'напоминание', responsible: 'ответственный', participants: 'участники', contact: 'контакт', mails: 'письма', repeat: 'повторение', except: 'пропущенные дни', doneTo: 'сделано по', deleted: 'удаление' };
const ruDay = (d: string) => (d ? d.split('-').reverse().join('.') : '');

/** `from`: письмо, по которому нажали «В дело». */
export type View = 'today' | 'all' | 'board' | 'month' | 'week';
/** Столько карточек колонки рисуется сразу: «Сделано» за годы бывает большим. */
const COLUMN = 100;
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function tasksWindow(host: TasksHost, from?: MailRef & { contact: string }, start: { view?: View; task?: string } = {}): void {
  document.querySelector('.dlg-tasks-modal')?.remove();
  const box = document.createElement('div');
  box.className = 'dlg-modal dlg-tasks-modal';
  box.innerHTML = `<div class="dlg-form dlg-tasks" role="dialog" aria-label="Дела">
    <h2>Дела</h2>
    <div class="dlg-sig-row">
      <button type="button" data-view="today">Сегодня</button><button type="button" data-view="all">Все дела</button><button type="button" data-view="board">Доска</button><button type="button" data-view="month">Месяц</button><button type="button" data-view="week">Неделя</button>
      <button type="button" data-f="new">Новое дело</button>
      <span class="dlg-tasks-gap"></span>
      <button type="button" data-f="export" title="Все дела с историей в файл">В файл…</button><button type="button" data-f="ics" title="Дела со сроком: для Outlook, Thunderbird, телефона">Календарь .ics…</button><button type="button" data-f="import" title="Дела из файла или встречи из календаря .ics">Из файла…</button><input type="file" accept=".json,.ics,application/json,text/calendar" hidden>
    </div>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-tasks-body"></div>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button></div>
  </div>`;
  const q = <T extends HTMLElement>(s: string) => box.querySelector<T>(s)!;
  const body = q<HTMLElement>('.dlg-tasks-body');
  const err = q<HTMLElement>('.dlg-err');
  const fail = (e: unknown) => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  let log: Change[] = [];
  let tasks: Task[] = [];
  let statuses: Status[] = statusList([]);
  const label = (id: string) => statuses.find((s) => s.id === id)?.name ?? id;
  let view: View = start.view ?? 'today';
  let at = new Date();

  const write = async (add: Change[]) => { log = await host.log(add); tasks = fold(log); statuses = statusList(log); err.hidden = true; if (log.length) localStorage.setItem(HAS_TASKS, '1'); };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; };

  const now = () => day(Date.now());
  const repeatName = (rule: string) => (rule ? PRESETS.find(([v]) => v === rule.replace(/;(UNTIL|COUNT)=[^;]*/g, ''))?.[1] ?? 'повторяется' : '');
  const row = (t: Task): HTMLElement => {
    // Карточке отдаётся само дело, а показывается ближайший раз.
    const original = tasks.find((x) => x.id === t.id) ?? t;
    const due = dueNow(original, now());
    const b = el('div', '', 'dlg-task');
    const open = el('button', '', 'dlg-task-open');
    open.type = 'button';
    open.append(el('b', t.title || '(без названия)'), el('small', [label(t.status), due && `срок ${ruDay(due)}`, repeatName(t.repeat), t.contact, t.responsible && `отв. ${t.responsible}`].filter(Boolean).join(' · ')));
    open.onclick = () => edit(original);
    b.append(open);
    if (t.status === WAITING && host.answered(t.mails, t.statusSince)) {
      const back = el('button', 'Пришёл ответ: вернуть в работу', 'dlg-btn');
      back.type = 'button';
      back.onclick = () => { write(changes(t.id, t, { status: 'В работе' }, host.me())).then(list).catch(fail); };
      b.append(back);
    }
    return b;
  };

  const list = () => {
    box.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    body.replaceChildren();
    if (view === 'month' || view === 'week') { calendar(view); return; }
    if (view === 'board') { board(); return; }
    const section = (title: string, items: Task[]) => {
      if (!items.length) return;
      body.append(el('h3', `${title}: ${items.length}`), ...items.map(row));
    };
    if (view === 'today') {
      const t = todayList(tasks);
      // «Пришёл ответ» показывается сразу, не дожидаясь нескольких дней.
      const answered = tasks.filter((x) => x.status === WAITING && !t.overdue.includes(x) && !t.today.includes(x) && !t.waiting.includes(x) && host.answered(x.mails, x.statusSince));
      section('Пришёл ответ', answered);
      section('Просрочено', t.overdue);
      section('На сегодня', t.today);
      section('Давно жду ответа', t.waiting);
      if (!body.childElementCount) body.append(el('p', 'На сегодня ничего срочного.', 'dlg-hint'));
    } else {
      section('Открытые', tasks.filter((t) => t.status !== DONE));
      section('Сделано', tasks.filter((t) => t.status === DONE));
      if (!body.childElementCount) body.append(el('p', 'Дел пока нет. Нажмите «Новое дело» или «В дело» у письма.', 'dlg-hint'));
    }
  };

  const move = (id: string, status: string) => {
    const t = tasks.find((x) => x.id === id);
    if (t && t.status !== status) write(changes(t.id, t, { status }, host.me())).then(list).catch(fail);
  };

  const board = () => {
    const setup = el('button', 'Статусы…', 'dlg-btn');
    setup.type = 'button';
    setup.dataset.f = 'statuses';
    setup.onclick = editStatuses;
    const bar = el('div', '', 'dlg-sig-row');
    bar.append(setup, el('span', 'Перетащите карточку в другую колонку или выберите статус на ней.', 'dlg-hint'));
    const grid = el('div', '', 'dlg-board');
    // Статус из чужого файла, которого нет в списке, получает свою колонку: дела не пропадают.
    const cols = [...statuses, ...[...new Set(tasks.map((t) => t.status))].filter((id) => !statuses.some((s) => s.id === id)).map((id) => ({ id, name: id }))];
    const today = day(Date.now());
    for (const s of cols) {
      const col = el('section', '', 'dlg-col');
      col.dataset.status = s.id;
      const items = tasks.filter((t) => t.status === s.id).sort((a, b) => (s.id === DONE ? b.statusSince - a.statusSince : (dueNow(a, today) || '9999').localeCompare(dueNow(b, today) || '9999') || a.created - b.created));
      col.append(el('h3', `${s.name}: ${items.length}`));
      const card = (t: Task) => {
        const c = el('div', '', 'dlg-cardtask');
        c.draggable = true;
        c.dataset.id = t.id;
        const due = dueNow(t, today);
        if (due && due < today && t.status !== DONE) c.classList.add('late');
        const open = el('button', '', 'dlg-task-open');
        open.type = 'button';
        open.append(el('b', t.title || '(без названия)'), el('small', [due && `срок ${ruDay(due)}`, repeatName(t.repeat), t.contact, t.responsible && `отв. ${t.responsible}`].filter(Boolean).join(' · ')));
        open.onclick = () => edit(t);
        const sel = el('select');
        sel.setAttribute('aria-label', `Статус дела «${t.title}»`);
        for (const x of cols) sel.append(new Option(x.name, x.id, false, x.id === t.status));
        sel.onchange = () => move(t.id, sel.value);
        c.append(open, sel);
        c.ondragstart = (e) => { e.dataTransfer!.setData('text/x-ens-task', t.id); e.dataTransfer!.effectAllowed = 'move'; };
        return c;
      };
      col.append(...items.slice(0, COLUMN).map(card));
      if (items.length > COLUMN) {
        const more = el('button', `Показать ещё ${items.length - COLUMN}`, 'dlg-btn');
        more.type = 'button';
        more.onclick = () => { more.replaceWith(...items.slice(COLUMN).map(card)); };
        col.append(more);
      }
      const mine = (e: DragEvent) => !!e.dataTransfer?.types.includes('text/x-ens-task');
      col.ondragover = (e) => { if (mine(e)) { e.preventDefault(); col.classList.add('over'); } };
      col.ondragleave = (e) => { if (!col.contains(e.relatedTarget as Node | null)) col.classList.remove('over'); };
      col.ondrop = (e) => { if (mine(e)) { e.preventDefault(); col.classList.remove('over'); move(e.dataTransfer!.getData('text/x-ens-task'), s.id); } };
      grid.append(col);
    }
    body.append(bar, grid);
  };

  /** Свои статусы: добавить, переименовать, переставить, убрать. Применяется по «Сохранить». */
  const editStatuses = () => {
    const draft = statuses.map((s) => ({ ...s }));
    const draw = () => {
      body.replaceChildren(el('h3', 'Статусы дел (колонки доски)'));
      draft.forEach((s, i) => {
        const line = el('div', '', 'dlg-sig-row dlg-status-row');
        const name = el('input');
        name.value = s.name;
        name.setAttribute('aria-label', `Название статуса ${i + 1}`);
        name.oninput = () => { s.name = name.value; };
        const button = (text: string, title: string, off: boolean, run: () => void) => {
          const b = el('button', text, 'dlg-btn');
          b.type = 'button';
          b.title = title;
          b.disabled = off;
          b.onclick = () => { run(); draw(); };
          return b;
        };
        line.append(name,
          button('↑', 'Левее на доске', i === 0, () => draft.splice(i - 1, 0, ...draft.splice(i, 1))),
          button('↓', 'Правее на доске', i === draft.length - 1, () => draft.splice(i + 1, 0, ...draft.splice(i, 1))),
          button('Убрать', BUILTIN.has(s.id) ? 'Этот статус нужен программе: его можно только переименовать' : 'Убрать статус', BUILTIN.has(s.id), () => draft.splice(i, 1)));
        body.append(line);
      });
      const actions = el('div', '', 'dlg-actions');
      const action = (text: string, f: string, run: () => void, cls = 'dlg-btn') => { const b = el('button', text, cls); b.type = 'button'; b.dataset.f = f; b.onclick = run; actions.append(b); };
      action('Добавить статус', 'status-add', () => { draft.push({ id: '', name: '' }); draw(); body.querySelectorAll('input')[draft.length - 1].focus(); });
      action('Отмена', 'status-back', list);
      action('Сохранить', 'status-save', () => { saveStatuses(draft).catch(fail); }, 'dlg-btn primary');
      body.append(actions);
    };
    draw();
  };

  const saveStatuses = async (draft: Status[]) => {
    const names = draft.map((s) => s.name.trim());
    if (names.some((n) => !n)) throw new Error('У каждого статуса должно быть название.');
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new Error('Названия статусов не должны повторяться.');
    const taken = new Set([...statuses.map((s) => s.id), ...draft.map((s) => s.id), ...tasks.map((t) => t.status)]);
    const next = draft.map((s, i) => { const id = s.id || newStatusId(names[i], taken); taken.add(id); return { id, name: names[i] }; });
    // Дела из убранных статусов переходят в первый статус программы, после подтверждения; это видно в их истории.
    const gone = statuses.filter((s) => !next.some((x) => x.id === s.id)).map((s) => s.id);
    const orphans = tasks.filter((t) => gone.includes(t.status));
    const to = BLANK.status;
    if (orphans.length && !(await ask(`Дел в убираемых статусах: ${orphans.length}. Они перейдут в «${next.find((s) => s.id === to)!.name}».`, 'Убрать статус'))) return;
    const author = host.me();
    await write([...orphans.flatMap((t) => changes(t.id, t, { status: to }, author)), ...statusChanges(next, author)]);
    list();
  };

  /** Напоминание переезжает вместе с делом на столько же дней. */
  const moved = (remind: string, was: string, to: string) => {
    if (!remind || !was) return remind;
    const days = Math.round((Date.parse(to) - Date.parse(was)) / 86400000);
    return `${addDays(remind.slice(0, 10), days)}${remind.slice(10)}`;
  };

  /** Перенос перетаскиванием. У повторяющегося переносится только этот раз. Всегда можно отменить. */
  const reschedule = (id: string, was: string, to: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t || was === to) return;
    const author = host.me();
    let add: Change[], undo: () => Change[];
    if (t.repeat) {
      const copy = crypto.randomUUID();
      const single: Partial<Fields> = { ...t, due: to, remind: moved(t.remind, t.due, to), repeat: '', except: [], doneTo: '', status: t.status === DONE || was <= t.doneTo ? DONE : t.status };
      add = [...changes(id, t, { except: [...t.except, was].sort() }, author), ...changes(copy, null, single, author)];
      undo = () => {
        const series = tasks.find((x) => x.id === id), one = tasks.find((x) => x.id === copy);
        return [...(series ? changes(id, series, { except: series.except.filter((x) => x !== was) }, author) : []), ...(one ? changes(copy, one, { deleted: true }, author) : [])];
      };
    } else {
      add = changes(id, t, { due: to, remind: moved(t.remind, was, to) }, author);
      undo = () => { const cur = tasks.find((x) => x.id === id); return cur ? changes(id, cur, { due: t.due, remind: t.remind }, author) : []; };
    }
    write(add).then(() => {
      list();
      const bar = el('div', '', 'dlg-sig-row dlg-moved');
      bar.setAttribute('role', 'status');
      const back = el('button', 'Отменить', 'dlg-btn');
      back.type = 'button';
      back.onclick = () => { write(undo()).then(list).catch(fail); };
      bar.append(el('span', `«${t.title}» перенесено на ${ruDay(to)}.`), back);
      body.prepend(bar);
    }).catch(fail);
  };

  const calendar = (kind: 'month' | 'week') => {
    const days = calendarDays(kind, at);
    const nav = el('div', '', 'dlg-sig-row');
    const step = (text: string, title: string, step: number) => {
      const b = el('button', text);
      b.type = 'button';
      b.title = title;
      b.dataset.step = String(step);
      b.onclick = () => { at = !step ? new Date() : kind === 'month' ? new Date(at.getFullYear(), at.getMonth() + step, 1) : new Date(at.getFullYear(), at.getMonth(), at.getDate() + 7 * step); list(); };
      nav.append(b);
    };
    step('‹', 'Назад', -1);
    step('Сегодня', 'К сегодняшнему дню', 0);
    step('›', 'Вперёд', 1);
    nav.append(el('b', kind === 'month' ? at.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }) : `${ruDay(day(days[0].getTime()))} – ${ruDay(day(days[6].getTime()))}`, 'dlg-cal-title'));
    const grid = el('div', '', `dlg-cal dlg-cal-${kind}`);
    grid.append(...WEEKDAYS.map((w) => el('span', w, 'dlg-cal-head')));
    const today = day(Date.now());
    const first = day(days[0].getTime()), last = day(days[days.length - 1].getTime());
    const on = new Map<string, Task[]>();
    for (const t of tasks) {
      const rule = t.repeat && t.due ? parseRule(t.repeat, t.due) : null;
      // Законченный ряд не тянется в будущее.
      const list = rule ? between(t.due, rule, first, t.status === DONE && today < last ? today : last, t.except) : [t.due];
      for (const x of list) if (x) on.set(x, [...(on.get(x) ?? []), t]);
    }
    for (const d of days) {
      const iso = day(d.getTime());
      const cell = el('div', '', 'dlg-cal-day');
      cell.dataset.day = iso;
      if (kind === 'month' && d.getMonth() !== at.getMonth()) cell.classList.add('out');
      if (iso === today) cell.classList.add('today');
      const num = el('button', String(d.getDate()), 'dlg-cal-num');
      num.type = 'button';
      num.title = `Новое дело на ${ruDay(iso)}`;
      num.onclick = () => edit(null, { due: iso });
      cell.append(num);
      const mine = (e: DragEvent) => !!e.dataTransfer?.types.includes('text/x-ens-day');
      cell.ondragover = (e) => { if (mine(e)) { e.preventDefault(); cell.classList.add('over'); } };
      cell.ondragleave = (e) => { if (!cell.contains(e.relatedTarget as Node | null)) cell.classList.remove('over'); };
      cell.ondrop = (e) => {
        if (!mine(e)) return;
        e.preventDefault();
        cell.classList.remove('over');
        const [id, was] = JSON.parse(e.dataTransfer!.getData('text/x-ens-day')) as [string, string];
        reschedule(id, was, iso);
      };
      for (const t of (on.get(iso) ?? []).sort((a, b) => a.time.localeCompare(b.time))) {
        const b = el('button', t.time ? `${t.time} ${t.title}` : t.title, 'dlg-cal-task');
        b.type = 'button';
        b.title = `${t.title} · ${label(t.status)}`;
        if (t.status === DONE || (t.repeat && iso <= t.doneTo)) b.classList.add('done');
        else if (iso < today && !(t.repeat && t.time)) b.classList.add('late');
        if (t.repeat) b.title += ` · ${repeatName(t.repeat)}`;
        b.draggable = true;
        b.ondragstart = (e) => { e.dataTransfer!.setData('text/x-ens-day', JSON.stringify([t.id, iso])); e.dataTransfer!.effectAllowed = 'move'; };
        b.onclick = () => edit(t);
        cell.append(b);
      }
      grid.append(cell);
    }
    const undated = tasks.filter((t) => !t.due && t.status !== DONE).length;
    body.append(nav, grid, el('p', `Щелчок по числу: новое дело на этот день. Перетащите дело на другой день, чтобы перенести.${undated ? ` Без срока: ${undated} (смотрите «Все дела»).` : ''}`, 'dlg-hint'));
  };

  const edit = (task: Task | null, preset: Partial<Fields> = {}) => {
    const cur: Fields = { ...BLANK, ...(task ?? {}), ...preset };
    body.replaceChildren();
    const form = el('form', '', 'dlg-task-form');
    form.innerHTML = `<label>Что сделать<input name="title" required></label>
      <div class="dlg-task-cols"><label>Статус<select name="status"></select></label><label>Срок<input name="due" type="date"></label><label>Время<input name="time" type="time"></label><label>Напомнить<input name="remind" type="datetime-local"></label></div>
      <div class="dlg-task-cols"><label>Повторять<select name="repeat"></select></label><label>Повторять до<input name="until" type="date"></label></div>
      <p class="dlg-hint dlg-task-next" hidden></p>
      <div class="dlg-task-cols"><label>Контакт<input name="contact" autocomplete="off"></label><label>Ответственный<input name="responsible" autocomplete="off"></label></div>
      <label>Участники (через запятую)<input name="participants" autocomplete="off"></label>
      <label>Заметка<textarea name="note" rows="4"></textarea></label>
      <div class="dlg-task-mails"></div>
      <details class="dlg-task-history"><summary>История</summary><ul></ul></details>
      <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="del">Удалить</button><button type="button" class="dlg-btn" data-f="back">Назад к списку</button><button type="submit" class="dlg-btn primary">Сохранить дело</button></div>`;
    const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
    const status = f('status') as unknown as HTMLSelectElement;
    for (const s of statuses) status.append(new Option(s.name, s.id));
    if (!statuses.some((s) => s.id === cur.status)) status.append(new Option(cur.status, cur.status));
    for (const n of ['title', 'status', 'due', 'time', 'remind', 'contact', 'responsible', 'note'] as const) f(n).value = cur[n];
    f('participants').value = cur.participants.join(', ');
    const repeat = f('repeat') as unknown as HTMLSelectElement;
    const base = cur.repeat.replace(/;(UNTIL|COUNT)=[^;]*/g, '');
    for (const [value, name] of PRESETS) repeat.append(new Option(name, value));
    if (!PRESETS.some(([v]) => v === base)) repeat.append(new Option('как в приглашении', base));
    repeat.value = base;
    const until = /UNTIL=(\d{4})(\d\d)(\d\d)/.exec(cur.repeat);
    f('until').value = until ? `${until[1]}-${until[2]}-${until[3]}` : '';
    const nextEl = form.querySelector<HTMLElement>('.dlg-task-next')!;
    const current = task?.repeat ? dueNow(task, now()) : '';
    if (task && current && task.status !== DONE) {
      nextEl.hidden = false;
      nextEl.textContent = `Ближайший раз: ${ruDay(current)}. `;
      const did = el('button', 'Сделано на этот раз', 'dlg-btn');
      did.type = 'button';
      did.dataset.f = 'done-once';
      did.onclick = () => { write(changes(task.id, task, { doneTo: current }, host.me())).then(list).catch(fail); };
      nextEl.append(did);
    }
    addressHints(f('contact'), host.seen);
    const mails = [...cur.mails];
    const mailsEl = form.querySelector<HTMLElement>('.dlg-task-mails')!;
    for (const m of mails) {
      const b = el('button', `✉ ${m.from}: ${m.subject || '(без темы)'}, ${ruDay(day(m.date))}`, 'dlg-task-mail');
      b.type = 'button';
      b.onclick = () => { if (host.openMail(m.id)) box.remove(); else fail('Это письмо сейчас не загружено: откройте его папку или увеличьте период загрузки.'); };
      mailsEl.append(b);
    }
    const history = form.querySelector<HTMLElement>('.dlg-task-history')!;
    history.hidden = !task;
    for (const c of task ? log.filter((x) => x.task === task.id) : []) {
      const v = c.field === 'mails' ? `${(c.value as MailRef[]).length}` : c.field === 'repeat' ? repeatName(String(c.value)) : c.field === 'except' ? (c.value as string[]).map(ruDay).join(', ') : c.field === 'due' || c.field === 'doneTo' ? ruDay(String(c.value)) : c.field === 'status' ? label(String(c.value)) : String(c.value);
      history.querySelector('ul')!.append(el('li', `${new Date(c.at).toLocaleString('ru-RU')}, ${c.author || 'без имени'}: ${FIELD_NAMES[c.field] ?? c.field} → ${v || 'пусто'}`));
    }
    const del = form.querySelector<HTMLButtonElement>('[data-f="del"]')!;
    del.hidden = !task;
    del.onclick = async () => {
      if (!(await ask('Убрать дело из списков? Его история останется в журнале.', 'Убрать'))) return;
      write(changes(task!.id, task, { deleted: true }, host.me())).then(list).catch(fail);
    };
    form.querySelector<HTMLElement>('[data-f="back"]')!.onclick = list;
    form.onsubmit = (e) => {
      e.preventDefault();
      const after: Fields = {
        title: f('title').value.trim(), note: f('note').value, status: status.value, due: f('due').value, time: f('time').value, remind: f('remind').value,
        responsible: f('responsible').value.trim(), participants: f('participants').value.split(',').map((s) => s.trim()).filter(Boolean),
        contact: f('contact').value.trim(), mails, repeat: '', except: cur.except, doneTo: cur.doneTo, deleted: false,
      };
      if (!after.title) return;
      // Правило с тем же выбором и тем же концом остаётся как было (там может быть COUNT).
      const kept = repeat.value === base && f('until').value === (until ? `${until[1]}-${until[2]}-${until[3]}` : '');
      after.repeat = kept ? cur.repeat : withUntil(repeat.value, f('until').value);
      if (after.repeat && !after.due) { fail('Для повтора укажите срок: с него начинается ряд.'); return; }
      if (after.repeat && !parseRule(after.repeat, after.due)) { fail('Это повторение не подходит к новому сроку: выберите другое.'); return; }
      write(changes(task?.id ?? crypto.randomUUID(), task, after, host.me())).then(list).catch(fail);
    };
    body.append(form);
    f('title').focus();
  };

  /** «В дело»: новое или добавить письмо к существующему. */
  const attach = (m: MailRef & { contact: string }) => {
    const ref: MailRef = { id: m.id, from: m.from, subject: m.subject, date: m.date };
    body.replaceChildren(el('p', `Письмо: ${m.from}, «${m.subject || 'без темы'}»`, 'dlg-hint'));
    const add = el('button', 'Новое дело по этому письму', 'dlg-btn primary');
    add.type = 'button';
    add.onclick = () => edit(null, { title: m.subject, contact: m.contact, mails: [ref] });
    body.append(add);
    const open = tasks.filter((t) => t.status !== DONE);
    if (open.length) body.append(el('h3', 'Или добавить к делу'));
    for (const t of open) {
      const b = el('button', t.title, 'dlg-task-open');
      b.type = 'button';
      b.onclick = () => edit(t, { mails: t.mails.some((x) => x.id === ref.id) ? t.mails : [...t.mails, ref] });
      body.append(b);
    }
  };

  box.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => (b.onclick = () => { view = b.dataset.view as View; list(); }));
  q('[data-f="new"]').onclick = () => edit(null);
  q('[data-f="close"]').onclick = () => box.remove();
  q('[data-f="export"]').onclick = () => { host.save('dela.json', new TextEncoder().encode(JSON.stringify({ format: 'ens-dialog-tasks', version: 1, changes: log }, null, 1))).catch(fail); };
  q('[data-f="ics"]').onclick = () => { host.save('dela.ics', new TextEncoder().encode(toIcs(tasks))).catch(fail); };
  const input = q<HTMLInputElement>('input[type="file"]');
  q('[data-f="import"]').onclick = () => input.click();
  input.onchange = async () => {
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;
    try {
      const source = await picked.text();
      if (source.replace(/^\uFEFF/, '').trimStart().startsWith('BEGIN:VCALENDAR')) {
        // Сначала ряды, потом изменённые разы; отменённые разы убираются из ряда.
        const found = parseIcs(source).sort((a, b) => Number(!!a.instance) - Number(!!b.instance));
        const meetings = found.filter((i) => !i.cancelled);
        if (!meetings.length) throw new Error('В этом календаре нет встреч.');
        const add: Change[] = [];
        for (const i of found.filter((x) => !x.cancelled || x.instance)) add.push(...(i.cancelled ? cancelChanges(i, [...log, ...add], host.me()) : inviteChanges(i, [...log, ...add], host.me())));
        await write(add);
        list();
        body.prepend(el('p', `Встреч в файле: ${meetings.length}, изменено записей: ${new Set(add.map((c) => c.task)).size}.`, 'dlg-hint'));
        return;
      }
      const file = JSON.parse(source) as { format?: string; changes?: Change[] };
      if (file.format !== 'ens-dialog-tasks' || !Array.isArray(file.changes)) throw new Error('Это не файл дел ENS-Dialog.');
      await write(file.changes);
      list();
    } catch (e) { fail(e); }
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-confirm')) { e.stopPropagation(); box.remove(); } });
  document.body.append(box);
  write([]).then(() => {
    const wanted = tasks.find((t) => t.id === start.task);
    if (from) attach(from); else if (wanted) edit(wanted); else list();
  }).catch(fail);
}
