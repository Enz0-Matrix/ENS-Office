// SPDX-License-Identifier: AGPL-3.0-or-later
// «Что-то не так» (ADR-041): пользователь включает запись, повторяет действия, ставит пометку «что должно было
// быть и что вышло» и сохраняет один файл. По сети ничего не отправляется. Текст документа, имена файлов и
// листов, буфер обмена и набранные знаки в файл не попадают; перед сохранением он показывается целиком.
// Пока запись не включена, здесь нет ни обработчиков, ни замеров: только кнопка в заголовке окна.
import { allCommands, register, type Command } from './commands';
import { isDesktop, isTauri, pickFolder, saveFile, inspectFile } from './platform';

export interface ProblemReportConfig {
  app: string;
  version: string;
  /** Только счётчики и настройки вида (масштаб, режим ленты), без содержимого и имён. */
  extra?: () => Record<string, unknown>;
}

const MAX_STEPS = 2000;
const MAX_MARKS = 20;
const MAX_SHOTS = 5;
const MAX_SHOT_BYTES = 3_000_000;
const MAX_ELEMENTS = 700;

/** Убрать из сообщений всё, что может оказаться именем, путём или текстом пользователя. */
export function scrub(text: string): string {
  return String(text)
    .replace(/(«)[^»]*(»)|(")[^"]*(")|(')[^']*(')|(“)[^”]*(”)/g, (m) => `${m[0]}…${m[m.length - 1]}`)
    .replace(/\b[a-z]+:\/\/\S+/gi, '<адрес>')
    .replace(/(?:[a-z]:)?(?:[\\/][^\\/\n:*?"<>|]+){2,}/gi, '<путь>')
    .replace(/[^\s«»"'()]+\.(xlsx?|xlsm|docx?|pptx?|odt|ods|odp|csv|txt|pdf|png|jpe?g|eml|json|zip)\b/gi, '<файл>')
    .replace(/[^\s@]+@[^\s@]+\.[a-zа-я]+/gi, '<почта>')
    // Адреса серверов (почта, чат) и IP.
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<узел>')
    .replace(/\b([a-zа-я0-9-]+\.)+(ru|рф|su|com|net|org|local|lan|corp|io|by|kz)\b/gi, '<узел>')
    .replace(/\d{6,}/g, '<число>')
    .slice(0, 300);
}

/** Аргумент команды пишется, только если это цвет или числа: всё прочее может быть именем или текстом. */
export const safeArg = (arg: unknown): string | undefined =>
  (typeof arg === 'string' && /^(#[0-9a-f]{3,8}|-?\d{1,5}([.,]\d{1,3})?(,-?\d{1,5}){0,3})$/i.test(arg) ? arg : undefined);

/** Замерять все команды: `done(команда, аргумент, мс выполнения, мс до кадра)`. Возвращает отмену. */
export function traceCommands(done: (c: Command, arg: string | undefined, ms: number, frameMs: number) => void): () => void {
  const restore: (() => void)[] = [];
  for (const c of allCommands()) {
    const original = c.run;
    c.run = (arg?: string) => {
      const t0 = performance.now();
      const finish = () => {
        const ms = performance.now() - t0;
        requestAnimationFrame(() => done(c, safeArg(arg), Math.round(ms * 10) / 10, Math.round((performance.now() - t0) * 10) / 10));
      };
      try {
        const out = original.call(c, arg) as unknown;
        if (out && typeof (out as Promise<unknown>).then === 'function') { void (out as Promise<unknown>).then(finish, finish); return; }
        finish();
      } catch (e) { finish(); throw e; }
    };
    restore.push(() => { c.run = original; });
  }
  return () => restore.forEach((f) => f());
}

const describe = (e: Element): string => {
  const cls = [...e.classList].slice(0, 3).map((c) => `.${c}`).join('');
  const data = ['data-command', 'data-win', 'data-macro-button'].map((a) => (e.hasAttribute(a) ? `[${a}=${e.getAttribute(a)}]` : '')).join('');
  return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${cls}${data}`;
};
/** Подсказка кнопки только там, где тексты свои: лента, вкладки, заголовок (не имена файлов и листов). */
const hint = (e: Element): string | undefined => (e.closest('#ribbon, #tabs, .titlebar .quick-access, .window-buttons') ? e.getAttribute('title') ?? undefined : undefined);

const CHROME = '.titlebar, #tabs, #ribbon, footer, .overlay:not([hidden]), .context-menu:not([hidden]), .ribbon-menu, .toast:not([hidden]), .findbar:not([hidden]), .dlg-folders:not([hidden]), .dlg-foot';

/** Где что стоит в интерфейсе (без единой буквы из него) и что выглядит сломанным. */
export function layoutSnapshot(): { elements: { el: string; r: number[] }[]; problems: string[] } {
  const elements: { el: string; r: number[] }[] = [];
  const problems: string[] = [];
  const note = (e: Element, what: string) => { if (problems.length < 100) problems.push(`${describe(e)}: ${what}`); };
  const seen = new Set<Element>();
  for (const root of document.querySelectorAll(CHROME)) {
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (seen.has(e) || elements.length >= MAX_ELEMENTS || e.closest('.ens-report-ui') || e.closest('svg') !== null && e.tagName.toLowerCase() !== 'svg') continue;
      seen.add(e);
      const r = e.getBoundingClientRect();
      if (!r.width && !r.height) {
        // Значки бывают в двух размерах, лишний скрыт: сбой только если у кнопки не видно ни одного.
        const holder = e.tagName.toLowerCase() === 'svg' ? e.parentElement : null;
        if (holder && holder.getBoundingClientRect().width > 0 && ![...holder.querySelectorAll(':scope > svg')].some((x) => x.getBoundingClientRect().width > 0)) note(holder, 'значок нулевого размера');
        continue;
      }
      elements.push({ el: describe(e), r: [r.x, r.y, r.width, r.height].map(Math.round) });
      if (e.matches('button') && !e.querySelector('svg, img, i') && !e.textContent?.trim() && !e.className.includes('split-arrow')) note(e, 'пустая кнопка (нет значка и подписи)');
      if (e.matches('.group-name, .tab, button') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) note(e, `подпись не помещается (${e.scrollWidth} из ${e.clientWidth} px)`);
      const box = e.matches('.group .items > *, .group > *') ? e.parentElement!.getBoundingClientRect() : null;
      if (box && (r.right > box.right + 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.top < box.top - 1)) note(e, 'выходит за свою группу');
      const ribbon = e.closest('#ribbon') as HTMLElement | null;
      if (ribbon && ribbon !== e) {
        const visible = ribbon.getBoundingClientRect().top + ribbon.clientTop + ribbon.clientHeight;
        if (r.bottom > visible + 1) note(e, 'низ закрыт полосой прокрутки или обрезан лентой');
      }
      if (e.matches('#ribbon button, .titlebar button') && r.right <= innerWidth && r.bottom <= innerHeight) {
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (top && !e.contains(top) && !top.closest('.ens-report-ui, .overlay, .context-menu, .ribbon-menu, .toast')) note(e, `закрыт элементом ${describe(top)}`);
      }
    }
  }
  return { elements, problems };
}

interface Step { n: number; at: number; kind: string; [k: string]: unknown }
interface Mark { step: number; at: number; expected: string; actual: string; layout: ReturnType<typeof layoutSnapshot>; screenshots: string[] }

const environment = () => ({
  userAgent: navigator.userAgent,
  platform: navigator.platform,
  language: navigator.language,
  window: `${innerWidth}x${innerHeight}`,
  screen: `${screen.width}x${screen.height}`,
  devicePixelRatio,
  theme: Object.fromEntries([...document.documentElement.attributes].filter((a) => a.name.startsWith('data-')).map((a) => [a.name, a.value])),
  bodyClasses: document.body.className,
  shell: isTauri ? 'tauri' : isDesktop ? 'redos7-helper' : 'browser',
});

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const STYLE = `
/* Свой фон: цвет заголовка бывает и светлым (темы, градиенты), белый по нему не читается. */
header.titlebar button.ens-report-button { position: relative; z-index: 50; flex: none; height: 24px; padding: 0 8px; margin-right: 6px; border: 1px solid #8a8a8a; border-radius: 4px; background: #fff !important; color: #222 !important; opacity: 1; font: 12px sans-serif; white-space: nowrap; cursor: pointer; }
header.titlebar button.ens-report-button:hover { border-color: var(--accent, #2a7a68); }
header.titlebar button.ens-report-button.recording { background: #a4262c !important; border-color: #a4262c; color: #fff !important; }
.ens-report-bar { position: fixed; right: 12px; bottom: 34px; z-index: 100000; display: flex; gap: 8px; align-items: center; background: #a4262c; color: #fff; padding: 6px 10px; border-radius: 6px; font: 13px sans-serif; box-shadow: 0 3px 12px rgba(0,0,0,.35); }
.ens-report-bar button { font: inherit; padding: 3px 9px; border: 0; border-radius: 4px; cursor: pointer; background: #fff; color: #222; }
.ens-report-panel { position: fixed; right: 12px; bottom: 76px; z-index: 100001; width: min(380px, 92vw); max-height: 70vh; overflow: auto; display: flex; flex-direction: column; gap: 6px; background: var(--panel, #fff); color: var(--text, #222); border: 1px solid var(--border, #ccc); border-radius: 8px; padding: 12px; font: 13px sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.35); }
.ens-report-panel textarea { font: inherit; min-height: 48px; resize: vertical; border: 1px solid var(--border, #ccc); border-radius: 4px; padding: 5px; background: #fff; color: #222; }
.ens-report-panel .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.ens-report-panel button { font: inherit; padding: 4px 10px; cursor: pointer; }
.ens-report-panel img { max-width: 100%; max-height: 120px; border: 1px solid var(--border, #ccc); }
.ens-report-preview { position: fixed; inset: 0; z-index: 100002; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.45); }
.ens-report-preview > div { width: min(760px, 94vw); height: min(640px, 90vh); display: flex; flex-direction: column; gap: 8px; background: var(--panel, #fff); color: var(--text, #222); border-radius: 8px; padding: 14px; font: 13px sans-serif; }
.ens-report-preview textarea { flex: 1; font: 11px monospace; white-space: pre; background: #fff; color: #222; }
.ens-report-preview .shots { display: flex; gap: 8px; flex-wrap: wrap; } .ens-report-preview img { height: 80px; border: 1px solid #ccc; }
.ens-report-preview .row { display: flex; gap: 8px; justify-content: flex-end; }
@media print { .ens-report-button, .ens-report-bar, .ens-report-panel, .ens-report-preview { display: none !important; } }
`;

class Recording {
  private t0 = performance.now();
  private steps: Step[] = [];
  private n = 0;
  private marks: Mark[] = [];
  private undo: (() => void)[] = [];
  readonly bar: HTMLElement;
  private panel: HTMLElement | null = null;
  private config: ProblemReportConfig;
  private ended: () => void;

  constructor(config: ProblemReportConfig, ended: () => void) {
    this.config = config;
    this.ended = ended;
    const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void) => {
      target.addEventListener(type, fn as EventListener, true);
      this.undo.push(() => target.removeEventListener(type, fn as EventListener, true));
    };
    const ours = (t: EventTarget | null) => t instanceof Element && !!t.closest('.ens-report-ui');
    this.undo.push(traceCommands((c, arg, ms, frameMs) => this.add('command', { id: c.id, label: c.label, ...(arg ? { arg } : {}), ms, frameMs })));
    on<PointerEvent>(window, 'pointerdown', (e) => {
      const t = e.target;
      if (!(t instanceof Element) || ours(t)) return;
      const hit = t.closest('button, [data-command], input, select, textarea, canvas, a, .tab') ?? t;
      this.add('click', { el: describe(hit), ...(hint(hit) ? { title: hint(hit) } : {}), button: e.button, x: Math.round(e.clientX), y: Math.round(e.clientY) });
    });
    on<KeyboardEvent>(window, 'keydown', (e) => {
      if (e.code === 'KeyM' && e.altKey && e.shiftKey) { e.preventDefault(); e.stopPropagation(); this.mark(); return; }
      // Только сочетания и служебные клавиши: набираемый текст не пишется (AltGr — тоже набор).
      if (ours(e.target) || e.getModifierState?.('AltGraph') || (e.ctrlKey && e.altKey)) return;
      const special = /^(F\d{1,2}|Escape|Enter|Tab|Delete|Backspace|Home|End|PageUp|PageDown|Arrow\w+)$/.test(e.code);
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !special) return;
      this.add('key', { key: [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', e.code].filter(Boolean).join('+') });
    });
    on<ErrorEvent>(window, 'error', (e) => this.add('error', { message: scrub(e.message), at_: scrub(`${(e.filename ?? '').replace(/^.*\//, '')}:${e.lineno}`) }));
    on<PromiseRejectionEvent>(window, 'unhandledrejection', (e) => this.add('error', { message: scrub(String((e.reason as Error)?.message ?? e.reason)) }));
    for (const level of ['error', 'warn'] as const) {
      const original = console[level];
      console[level] = (...args: unknown[]) => { this.add(level === 'error' ? 'error' : 'warning', { message: scrub(args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : typeof a)).join(' ')) }); original.apply(console, args); };
      this.undo.push(() => { console[level] = original; });
    }
    const toast = document.getElementById('toast');
    if (toast) {
      let last = '';
      const watch = new MutationObserver(() => { const text = toast.hidden ? '' : toast.textContent ?? ''; if (text && text !== last) this.add('message', { message: scrub(text) }); last = text; });
      watch.observe(toast, { childList: true, characterData: true, subtree: true, attributes: true });
      this.undo.push(() => watch.disconnect());
    }
    try {
      const long = new PerformanceObserver((list) => list.getEntries().forEach((x) => this.add('slow', { ms: Math.round(x.duration) })));
      long.observe({ type: 'longtask' });
      this.undo.push(() => long.disconnect());
    } catch { /* окно не сообщает о долгих задачах */ }
    on<UIEvent>(window, 'resize', () => this.add('resize', { window: `${innerWidth}x${innerHeight}` }));

    const count = el('span', { textContent: '● Запись' });
    const mark = el('button', { type: 'button', textContent: 'Отметить проблему', title: 'Alt+Shift+M' });
    const save = el('button', { type: 'button', textContent: 'Готово' });
    const cancel = el('button', { type: 'button', textContent: 'Отмена' });
    mark.addEventListener('click', () => this.mark());
    save.addEventListener('click', () => this.preview());
    cancel.addEventListener('click', () => this.stop());
    this.bar = el('div', { className: 'ens-report-ui ens-report-bar' }, count, mark, save, cancel);
    this.bar.setAttribute('role', 'status');
    document.body.append(this.bar);
  }

  private add(kind: string, data: Record<string, unknown>): void {
    this.steps.push({ n: ++this.n, at: Math.round(performance.now() - this.t0), kind, ...data });
    if (this.steps.length > MAX_STEPS) this.steps.shift();
  }

  /** Пометка: снимок расположения берётся сразу, пока открыто то, что сломалось. */
  private mark(): void {
    if (this.panel || this.marks.length >= MAX_MARKS) return;
    const layout = layoutSnapshot();
    const step = this.n;
    const shots: string[] = [];
    const expected = el('textarea', { placeholder: 'Что должно было быть' });
    const actual = el('textarea', { placeholder: 'Что вышло' });
    const pictures = el('div');
    const note = el('div', { textContent: 'Снимок окна: нажмите PrintScreen (или «Ножницы»), щёлкните в поле выше и Ctrl+V. На снимке может быть виден ваш документ.' });
    const paste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      if (shots.length >= MAX_SHOTS || file.size > MAX_SHOT_BYTES) { note.textContent = 'Снимок слишком большой или их уже пять.'; return; }
      const reader = new FileReader();
      reader.onload = () => { shots.push(String(reader.result)); pictures.append(el('img', { src: String(reader.result), alt: 'снимок' })); };
      reader.readAsDataURL(file);
    };
    const ok = el('button', { type: 'button', textContent: 'Добавить пометку' });
    const no = el('button', { type: 'button', textContent: 'Закрыть' });
    const panel = el('div', { className: 'ens-report-ui ens-report-panel' }, el('strong', { textContent: 'Что-то не так' }), expected, actual, pictures, note, el('div', { className: 'row' }, ok, no));
    panel.addEventListener('paste', paste);
    for (const type of ['keydown', 'keyup', 'keypress']) panel.addEventListener(type, (e) => e.stopPropagation());
    const close = () => { panel.remove(); this.panel = null; };
    ok.addEventListener('click', () => {
      this.marks.push({ step, at: Math.round(performance.now() - this.t0), expected: expected.value.slice(0, 2000), actual: actual.value.slice(0, 2000), layout, screenshots: shots });
      this.add('mark', { mark: this.marks.length });
      close();
    });
    no.addEventListener('click', close);
    this.panel = panel;
    document.body.append(panel);
    expected.focus();
  }

  report(): Record<string, unknown> {
    let extra: Record<string, unknown> = {};
    try { extra = this.config.extra?.() ?? {}; } catch { /* сведения приложения не обязательны */ }
    return {
      format: 'ens-office-problem/1',
      privacy: 'Текста документа, имён файлов и листов, буфера обмена и набранных знаков здесь нет. Пометки и снимки добавил сам пользователь. Никуда не отправлялось.',
      app: { name: this.config.app, version: this.config.version },
      createdAt: new Date().toISOString(),
      recordedSeconds: Math.round((performance.now() - this.t0) / 1000),
      environment: { ...environment(), ...extra },
      marks: this.marks,
      steps: this.steps,
      layoutAtSave: layoutSnapshot(),
    };
  }

  /** Показать, что попадёт в файл, и сохранить по согласию. */
  private preview(): void {
    this.panel?.remove();
    this.panel = null;
    const report = this.report();
    const text = JSON.stringify(report, null, 1);
    const shown = JSON.stringify(report, (k, v: unknown) => (k === 'screenshots' ? `${(v as string[]).length} снимков, показаны ниже` : v), 1);
    const shots = el('div', { className: 'shots' }, ...this.marks.flatMap((m) => m.screenshots.map((src) => el('img', { src, alt: 'снимок' }))));
    const save = el('button', { type: 'button', textContent: 'Сохранить файл…' });
    const back = el('button', { type: 'button', textContent: 'Продолжить запись' });
    const drop = el('button', { type: 'button', textContent: 'Не сохранять' });
    const note = el('div', { textContent: 'Это всё, что попадёт в файл. Программа никуда его не отправляет: передайте сами.' });
    const box = el('div', { className: 'ens-report-ui ens-report-preview' }, el('div', {}, el('strong', { textContent: 'Отчёт «Что-то не так»' }), note,
      el('textarea', { readOnly: true, value: shown }), shots, el('div', { className: 'row' }, save, back, drop)));
    for (const type of ['keydown', 'keyup', 'keypress']) box.addEventListener(type, (e) => e.stopPropagation());
    back.addEventListener('click', () => box.remove());
    drop.addEventListener('click', () => { box.remove(); this.stop(); });
    save.addEventListener('click', () => {
      void saveReport(`${this.config.app.toLowerCase()}-problem-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.json`, text).then(
        (where) => { if (where === null) return; note.textContent = `Сохранено: ${where}`; save.remove(); back.remove(); drop.textContent = 'Закрыть'; },
        (e) => { note.textContent = `Не сохранено: ${e instanceof Error ? e.message : String(e)}`; },
      );
    });
    document.body.append(box);
    save.focus();
  }

  stop(): void {
    this.undo.forEach((f) => f());
    this.undo = [];
    this.panel?.remove();
    this.bar.remove();
    this.ended();
  }
}

/** Сохранить текст: в установленной программе в выбранную папку (файлы не затираются), в браузере скачать. */
async function saveReport(name: string, text: string): Promise<string | null> {
  const bytes = new TextEncoder().encode(text);
  if (!isDesktop) {
    const a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: 'application/json' })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return name;
  }
  const folder = await pickFolder('Куда сохранить отчёт');
  if (!folder) return null;
  const sep = folder.includes('\\') ? '\\' : '/';
  for (let n = 1; ; n++) {
    const path = `${folder.replace(/[\\/]$/, '')}${sep}${n === 1 ? name : name.replace(/\.json$/, ` (${n}).json`)}`;
    if (await inspectFile(path).then(() => true, () => false)) continue;
    await saveFile(path, bytes, 0, true);
    return path;
  }
}

/** Кнопка «Что-то не так» в заголовке окна и команда в поиске. Вызывать после регистрации команд приложения. */
export function installProblemReport(config: ProblemReportConfig): void {
  const header = document.querySelector('header.titlebar');
  if (!header) return;
  document.head.append(el('style', { textContent: STYLE }));
  let recording: Recording | null = null;
  const button = el('button', { type: 'button', className: 'ens-report-button', textContent: 'Что-то не так', title: 'Записать действия и описать проблему: получится файл, который можно передать разработчикам' });
  const toggle = () => {
    if (recording) return;
    recording = new Recording(config, () => { recording = null; button.classList.remove('recording'); });
    button.classList.add('recording');
  };
  button.addEventListener('click', toggle);
  header.insertBefore(button, header.querySelector('.window-buttons'));
  register({ id: 'help.problemReport', label: 'Что-то не так: записать отчёт о проблеме', keywords: ['ошибка', 'баг', 'проблема', 'не работает', 'сползло', 'отчёт', 'отладка', 'bug'], run: toggle });
}
