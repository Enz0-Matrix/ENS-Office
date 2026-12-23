// SPDX-License-Identifier: AGPL-3.0-or-later
// Запуск макроса из окна (ADR-039, этап 2.3): только разрешённые макросы, одна отмена на запуск,
// «Остановить», окна MsgBox и InputBox. Код исполняется в окне порциями, чтобы интерфейс не замирал.
import { FormView } from './macro-form';
import { parseForm, type UserForm } from '../../shared/src/vba/forms';
import type { FormObj } from '../../shared/src/vba/userform';
import type { Model } from './engine';
import { newWorkbook, openCsv, openOtherFormat, openXlsx } from './engine';
import { localeId } from '../../shared/src/settings';
import { inspectFile, isDesktop, listDir, makeDir, openTarget, pickFolder, readFile, resolvePath, runProgram, saveFile } from '../../shared/src/platform';
import { FileAccess, type Answer, type FileDeps } from './macro-files';
import { ProgramAccess } from './macro-shell';
import { openDrafts, type MailDeps, type MailResult } from './macro-mail';
import { breakpoints, debugStop } from './macro-debug';
import { NO_POLICY, currentPolicy } from './macro-policy';
import { ExcelContext, RangeObj, SheetObj, WorkbookObj, excelHost, type Rect, rangeFrom } from './vba/excel';
import { Interpreter, VbaStop, type Request } from '../../shared/src/vba/interpreter';
import { parseModule } from '../../shared/src/vba/parser';
import { VbaSyntaxError } from '../../shared/src/vba/lexer';
import { VbaError } from '../../shared/src/vba/values';
import type { Module } from '../../shared/src/vba/ast';

export interface RunHost {
  model(): Model;
  /** Активный лист и выделение на начало запуска. */
  position(): { sheet: number; row: number; column: number };
  workbookName(): string;
  /** Полный путь файла книги, если есть. */
  path?(): string | undefined;
  decimal(): string;
  /** Перерисовать после макроса; ему передают лист, на котором он остановился. */
  refresh(sheet: number): void;
  toast(text: string, ms?: number): void;
  focus(): void;
  /** Открыть окно печати (после макроса). */
  print?(): void;
}

export interface MacroRef { module: string; name: string; hotkey?: string }

export function parseProject(modules: { name: string; source: string }[]): { modules: Module[]; errors: string[] } {
  const out: Module[] = [];
  const errors: string[] = [];
  for (const m of modules) {
    try { out.push(parseModule(m.source, m.name)); }
    catch (e) { errors.push(`${m.name}: ${e instanceof VbaSyntaxError ? e.message : String(e)}`); }
  }
  return { modules: out, errors };
}

/** Процедуры, которые можно запустить из окна: открытые Sub без обязательных параметров. */
export function listMacros(modules: { name: string; source: string }[]): MacroRef[] {
  return new Interpreter(parseProject(modules).modules).macros();
}

let running = false;

/** Идёт макрос или событие: изменения, сделанные им самим, событий не вызывают. */
export const isMacroRunning = (): boolean => running;

/** Аргументы события: лист и диапазон «Target», Me и метка отмены (чтобы объединить с правкой пользователя). */
export interface EventRun {
  me: { sheet: number } | 'workbook';
  target?: { sheet: number; rect: Rect };
  /** Workbook_SheetChange получает первым аргументом лист. */
  withSheet?: boolean;
  undoMark?: number;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** Окно поверх программы: заголовок, текст, кнопки; ответ — значение нажатой кнопки. */
function dialog<T>(overlay: HTMLElement, title: string, body: Node[], buttons: { text: string; value: () => T; primary?: boolean }[], cancel: () => T): Promise<T> {
  return new Promise((resolve) => {
    const done = (v: T) => { overlay.replaceChildren(progress(overlay)); resolve(v); };
    const row = el('div', { className: 'modal-actions' });
    let first: HTMLButtonElement | null = null;
    for (const b of buttons) {
      const btn = el('button', { type: 'button', textContent: b.text, className: b.primary ? 'primary' : '' });
      btn.dataset.macroButton = b.text;
      btn.addEventListener('click', () => done(b.value()));
      row.append(btn);
      if (b.primary) first = btn;
    }
    const box = el('div', { className: 'modal small macro-dialog' }, el('h2', { textContent: title }), ...body, row);
    overlay.replaceChildren(box);
    overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(cancel()); } };
    (box.querySelector('input') ?? first)?.focus();
  });
}

const BUTTONS: [string, number][][] = [
  [['ОК', 1]],
  [['ОК', 1], ['Отмена', 2]],
  [['Прервать', 3], ['Повторить', 4], ['Пропустить', 5]],
  [['Да', 6], ['Нет', 7], ['Отмена', 2]],
  [['Да', 6], ['Нет', 7]],
  [['Повторить', 4], ['Отмена', 2]],
];
const ICONS: Record<number, string> = { 16: '⛔', 32: '❓', 48: '⚠', 64: 'ℹ' };

function ask(overlay: HTMLElement, r: Request): Promise<number | string> {
  if (r.type === 'msgbox') {
    const set = BUTTONS[r.buttons & 7] ?? BUTTONS[0];
    const def = Math.min((r.buttons >> 8) & 3, set.length - 1);
    const icon = ICONS[r.buttons & 0x70] ?? '';
    const cancelValue = set.find((b) => b[1] === 2)?.[1] ?? set[set.length - 1][1];
    return dialog<number>(overlay, r.title, [el('p', { className: 'macro-msg', textContent: `${icon ? `${icon} ` : ''}${r.text}` })],
      set.map(([text, v], i) => ({ text, value: () => v, primary: i === def })), () => cancelValue);
  }
  if (r.type === 'inputbox') {
    const input = el('input', { type: 'text', value: r.value, className: 'macro-input' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.closest('.modal')?.querySelector<HTMLButtonElement>('button.primary')?.click(); } });
    return dialog<string>(overlay, r.title, [el('p', { textContent: r.prompt }), input],
      [{ text: 'ОК', value: () => input.value, primary: true }, { text: 'Отмена', value: () => '' }], () => '');
  }
  return Promise.resolve(0);
}

let stopRequested: (() => void) | null = null;
function progress(_overlay: HTMLElement): HTMLElement {
  const stop = el('button', { type: 'button', textContent: 'Остановить', className: 'primary' });
  stop.id = 'macro-stop';
  stop.addEventListener('click', () => stopRequested?.());
  return el('div', { className: 'modal small macro-progress' }, el('p', { textContent: 'Выполняется макрос…' }), el('div', { className: 'modal-actions' }, stop));
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Вопрос о доступе макроса к файлу. */
function askFile(overlay: HTMLElement, q: Parameters<FileDeps['ask']>[0]): Promise<Answer> {
  const what = q.op === 'list' ? 'посмотреть список файлов в папке' : q.op === 'mkdir' ? 'создать папку' : q.op === 'read' ? 'прочитать файл' : q.download ? 'сохранить файл (он будет скачан)' : q.overwrite ? 'ПЕРЕЗАПИСАТЬ существующий файл' : 'создать файл';
  return dialog<Answer>(overlay, q.op === 'list' || q.op === 'mkdir' ? 'Макрос просит доступ к папке' : 'Макрос просит доступ к файлу', [
    el('p', { textContent: `Макрос хочет ${what}:` }),
    el('p', { className: 'macro-file-path', textContent: q.path }),
    ...(q.asked ? [el('p', { textContent: `Макрос указал «${q.asked}», но это ссылка: на самом деле он ведёт по пути выше.` })] : []),
    el('p', { textContent: 'Разрешайте, только если доверяете этой книге.' }),
  ], [
    { text: 'Разрешить', value: () => 'allow' },
    ...(q.overwrite || q.download || q.op === 'mkdir' ? [] : [{ text: q.op === 'list' ? 'Разрешить с вложенными папками (и чтение)' : 'Разрешить для этой папки', value: (): Answer => 'folder' }]),
    { text: 'Отказать', value: () => 'deny', primary: true },
  ], () => 'deny');
}

const fileAccess = (host: RunHost, overlay: HTMLElement): FileAccess => new FileAccess({
  desktop: isDesktop,
  bookPath: host.path?.(),
  policy: () => currentPolicy() ?? NO_POLICY,
  ask: (q) => { overlay.hidden = false; return askFile(overlay, q); },
  resolve: (p) => resolvePath(p),
  exists: (p) => inspectFile(p).then(() => true, () => false),
  read: (p) => readFile(p),
  list: (p) => listDir(p),
  mkdir: (p) => makeDir(p),
  write: (p, bytes) => saveFile(p, bytes, 0, true).then(() => undefined),
  download: (name, bytes) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
});

/** Вопрос о запуске программы: команда целиком, по умолчанию отказ. */
export function askProgram(overlay: HTMLElement, command: string): Promise<boolean> {
  return dialog<boolean>(overlay, 'Макрос хочет запустить программу', [
    el('p', { textContent: 'Команда целиком:' }),
    el('p', { className: 'macro-file-path macro-command', textContent: command }),
    el('p', { textContent: 'Программа получит все ваши права: она может менять и удалять файлы, и это нельзя отменить. Разрешайте, только если понимаете команду и доверяете этой книге.' }),
  ], [
    { text: 'Запустить', value: () => true },
    { text: 'Отказать', value: () => false, primary: true },
  ], () => false);
}

const programAccess = (overlay: HTMLElement): ProgramAccess => new ProgramAccess({
  desktop: isDesktop,
  policy: () => currentPolicy() ?? NO_POLICY,
  ask: (command) => { overlay.hidden = false; return askProgram(overlay, command); },
  run: (command) => runProgram(command),
});

/** Черновик письма перед открытием: кому, тема, начало текста и вложения. */
export function askMail(overlay: HTMLElement, d: Parameters<MailDeps['ask']>[0], how: 'link' | 'file'): Promise<boolean> {
  const line = (name: string, value: string) => (value ? [el('p', { className: 'macro-mail-line', textContent: `${name}: ${value}` })] : []);
  const text = d.body || d.html;
  return dialog<boolean>(overlay, 'Макрос составил письмо', [
    ...line('Кому', d.to.join('; ')), ...line('Копия', d.cc.join('; ')), ...line('Скрытая копия', d.bcc.join('; ')), ...line('Тема', d.subject),
    ...line('Вложения', d.attachments.join('; ')),
    el('p', { className: 'macro-file-path macro-command', textContent: text.length > 2000 ? `${text.slice(0, 2000)}…` : text }),
    el('p', { textContent: how === 'link'
      ? 'Письмо не отправляется: откроется черновик в вашей почтовой программе, отправите сами.'
      : 'Письмо не отправляется: выберите папку, в неё сохранится файл письма (.eml) и откроется в почтовой программе. Если там нет кнопки «Отправить», откройте его как новое письмо.' }),
  ], [
    { text: 'Открыть черновик', value: () => true },
    { text: 'Не открывать', value: () => false, primary: true },
  ], () => false);
}

const mailDeps = (overlay: HTMLElement, files: FileAccess): MailDeps => ({
  desktop: isDesktop,
  policy: () => currentPolicy() ?? NO_POLICY,
  ask: (draft, how) => { overlay.hidden = false; return askMail(overlay, draft, how); },
  attach: async (path) => {
    let bytes: Uint8Array | undefined;
    const code = await files.handle({ type: 'file', op: 'load', path, deliver: (b) => { bytes = b; } });
    return bytes ?? Number(code);
  },
  openLink: async (url) => {
    if (isDesktop) await openTarget(url);
    else el('a', { href: url }).click();
  },
  openFile: async (name, bytes) => {
    if (!isDesktop) {
      const a = el('a', { href: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'message/rfc822' })), download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return true;
    }
    const folder = await pickFolder('Куда сохранить письмо');
    if (!folder) return false;
    const sep = folder.includes('\\') ? '\\' : '/';
    // Существующие файлы не затираются: «письмо.eml», «письмо (2).eml» и так далее.
    for (let n = 1; ; n++) {
      const path = `${folder.replace(/[\\/]$/, '')}${sep}${n === 1 ? name : name.replace(/\.eml$/, ` (${n}).eml`)}`;
      if (await inspectFile(path).then(() => true, () => false)) continue;
      await saveFile(path, bytes, 0, true);
      await openTarget(path);
      return true;
    }
  },
});

const mailSummary = (r: MailResult, send: boolean) => [
  r.opened ? `Открыто черновиков: ${r.opened}.${send ? ' Письма не отправлены: отправьте их сами.' : ''}` : '',
  r.declined ? `Не открыто писем: ${r.declined}.` : '',
  r.failed.length ? `Письма: ${r.failed.join('; ')}.` : '',
].filter(Boolean).join(' ');

/** Запустить макрос. Разрешение проверяет вызывающий (`macrosAllowed`). */
export async function runMacro(host: RunHost, modules: { name: string; source: string }[], macro: MacroRef, event?: EventRun, step?: boolean): Promise<void> {
  if (running) return;
  const project = parseProject(modules);
  const model = host.model();
  if (project.errors.some((e) => e.startsWith(`${macro.module}:`))) {
    host.toast(`Макрос не запущен: ${project.errors.join('; ')}`, 12000);
    return;
  }
  running = true;
  const overlay = el('div', { className: 'overlay' });
  overlay.id = 'macro-run';
  const at = host.position();
  const bookPath = host.path?.() ?? '';
  const ctx = new ExcelContext(model, { loadBook: (bytes, path) => {
    const name = path.replace(/^.*[\\/]/, '');
    const ext = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
    if (['csv', 'txt', 'tsv'].includes(ext)) return openCsv(bytes, name, localeId());
    return ['xlsx', 'xlsm', 'xltx', 'xltm'].includes(ext) ? openXlsx(bytes, name, localeId()) : openOtherFormat(bytes, name, localeId());
  }, newBook: () => newWorkbook(localeId()), ...at, workbookName: host.workbookName(), workbookPath: bookPath.replace(/[\\/][^\\/]*$/, ''), bookPath, notify: (text) => host.toast(text, 12000), decimal: host.decimal() });
  const files = fileAccess(host, overlay);
  const programs = programAccess(overlay);
  const forms: UserForm[] = [];
  try {
    for (const raw of model.vbaForms?.() ?? []) {
      try { forms.push(parseForm(raw)); } catch (e) { host.toast(`Форма «${raw.name}» не прочитана: ${e instanceof Error ? e.message : String(e)}`, 8000); }
    }
  } catch { /* старый движок или книга без проекта */ }
  const views = new Map<FormObj, FormView>();
  const refused = new Set<string>();
  const interpreter = new Interpreter(project.modules, {
    ...excelHost(ctx),
    forms,
    refused: (what) => {
      if (refused.has(what.toLowerCase())) return;
      refused.add(what.toLowerCase());
      host.toast(`Макрос пытался использовать «${what}»: это запрещено из соображений безопасности, действие не выполнено.`, 10000);
    },
    formSheets: {
      read: (ref) => { ctx.fresh(); return rangeFrom(ctx, ctx.sheet, ref).values(); },
      write: (ref, value) => rangeFrom(ctx, ctx.sheet, ref).setValue(value),
    },
  });
  stopRequested = () => interpreter.cancel();
  // Отладчик включён, если запрошен пошаговый запуск или есть точки останова.
  if (step || breakpoints().size) interpreter.debugger = { breakpoints: breakpoints(), mode: step ? 'into' : 'continue' };
  overlay.append(progress(overlay));
  // Пока макрос идёт, клавиши не должны попадать в таблицу.
  const block = (e: KeyboardEvent) => { if (!overlay.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.vba-form-layer')) { e.preventDefault(); e.stopPropagation(); } };
  window.addEventListener('keydown', block, true);
  document.body.append(overlay);
  overlay.querySelector('button')?.focus();
  const mark = event?.undoMark ?? model.undoMark();
  // Событие не должно мигать окном на каждой правке: окно показывается, только если длится долго или спрашивает.
  const reveal = event ? setTimeout(() => { if (![...views.keys()].some((f) => f.visible)) overlay.hidden = false; }, 400) : 0;
  if (event) overlay.hidden = true;
  let message = '';
  let printRequested = false;
  let mailNote = '';
  try {
    ctx.begin();
    const args: (RangeObj | SheetObj)[] = [];
    if (event) {
      ctx.me = event.me === 'workbook' ? new WorkbookObj(ctx) : new SheetObj(ctx, event.me.sheet);
      if (event.target) {
        ctx.sheet = event.target.sheet;
        if (event.withSheet) args.push(new SheetObj(ctx, event.target.sheet));
        args.push(new RangeObj(ctx, event.target.sheet, event.target.rect));
      }
    }
    const gen = interpreter.run(`${macro.module}.${macro.name}`, args);
    let state = gen.next();
    while (!state.done) {
      const request = state.value;
      if (request.type === 'pause') { await tick(); state = gen.next(undefined); continue; }
      ctx.fresh();
      if (request.type === 'form') {
        host.refresh(ctx.sheet);
        let view = views.get(request.form);
        if (!view) { view = new FormView(request.form); views.set(request.form, view); }
        // Последняя показанная форма сверху.
        document.body.append(view.element);
        for (const [form, other] of views) if (!form.loaded || !form.visible) other.element.hidden = true;
        overlay.hidden = true;
        state = gen.next(await view.next() as never);
        for (const [form, other] of views) {
          if (!form.loaded) { other.element.remove(); views.delete(form); } else other.sync();
        }
        continue;
      }
      if (request.type === 'debug') {
        // Лист показывает состояние на этот момент.
        host.refresh(ctx.sheet);
        const source = modules.find((m) => m.name === request.module)?.source ?? '';
        const command = await debugStop(overlay, request, source);
        overlay.append(progress(overlay));
        state = gen.next(command);
        continue;
      }
      if (request.type === 'file') { state = gen.next(await files.handle(request)); continue; }
      if (request.type === 'run') { state = gen.next(await programs.handle(request.command)); continue; }
      if (request.type === 'save') {
        if (request.format === 'print') { printRequested = true; ctx.sheet = request.sheet; state = gen.next(0); continue; }
        // Копия книги всегда без макросов: макрос не может размножать себя в другие файлы.
        const book = request.book ?? model;
        const bytes = request.format === 'csv' ? book.sheetToCsv?.(request.sheet) : (book.hasMacros?.() ? book.toXlsxWithoutMacros?.() : book.toXlsx());
        state = gen.next(bytes ? await files.handle({ type: 'file', op: 'write', path: request.path, bytes }) : 429);
        continue;
      }
      overlay.hidden = false;
      for (const view of views.values()) view.sync();
      state = gen.next(await ask(overlay, request));
      if (views.size) overlay.hidden = true;
    }
    // Письма открываются после макроса: к этому времени их текст и вложения окончательны.
    if (ctx.mails.size) {
      for (const view of views.values()) view.element.hidden = true;
      mailNote = mailSummary(await openDrafts([...ctx.mails].map((draft) => draft()), mailDeps(overlay, files)), ctx.mailSend);
    }
  } catch (e) {
    if (e instanceof VbaStop) message = `${e.message} (строка ${e.line}). Изменения можно отменить: Ctrl+Z.`;
    else if (e instanceof VbaError) message = `Ошибка макроса ${e.number}${e.line ? `, строка ${e.line}` : ''}: ${e.message}. Изменения можно отменить: Ctrl+Z.`;
    else message = `Ошибка макроса: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    try { ctx.end(); } finally {
      model.mergeUndoSince(mark);
      clearTimeout(reveal);
      window.removeEventListener('keydown', block, true);
      for (const view of views.values()) view.element.remove();
      overlay.remove();
      stopRequested = null;
      running = false;
      host.refresh(ctx.sheet);
      host.focus();
    }
  }
  if (printRequested && !message) host.print?.();
  if (message && ctx.mails.size && !mailNote) message += ' Письма не открывались.';
  // Открытые макросом книги живут только до его конца.
  const dropped = ctx.books.filter((book) => book.unsaved).map((book) => `«${book.opts.workbookName}»`);
  if (dropped.length) mailNote = [mailNote, `Изменения в ${dropped.join(', ')} не записаны: макрос не сохранил копию.`].filter(Boolean).join(' ');
  if (message || mailNote || !event) host.toast(message || [`Макрос «${macro.name}» выполнен. Отмена: Ctrl+Z.`, mailNote].filter(Boolean).join(' '), message || mailNote ? 15000 : 4000);
}
