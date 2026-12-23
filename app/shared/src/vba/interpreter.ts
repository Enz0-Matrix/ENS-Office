// SPDX-License-Identifier: AGPL-3.0-or-later
// Исполнитель VBA (ADR-039, этап 2.2). Код исполняется только по явной команде вызывающего (после проверки
// уровней безопасности), без доступа к файлам, сети и процессам. Диалоги идут наружу как «запросы»
// (генератор), поэтому исполнение можно остановить, спросить пользователя и продолжить.
// Объектную модель книги подставляет хост (этап 2.3).
import type { Arg, Expr, Module, Procedure, Stmt, VarDecl } from './ast.ts';
import { ControlObj, FormObj, type FormEvent, type FormSheets } from './userform.ts';
import type { UserForm } from './forms.ts';
import { CONSTANTS, FORBIDDEN, FUNCTIONS, type Env } from './builtins.ts';
import { AsyncObj, FsoObj, baseName, listFolder, maskTest, trimSep, type FolderRequest, type Io, type OpenFile } from './fso.ts';
import { compileBody, type Instr } from './compile.ts';
import { Collection, Dictionary, ErrObject, listArray } from './objects.ts';
import { binary, compare, deref } from './ops.ts';
import {
  NOTHING, VbaArray, VbaDate, VbaError, VbaObject, coerce, defaultFor, MAX_STRING, partsToSerial, toBool, toNumber, toText, typeName, type Locale, type Value,
  UdtObj,
} from './values.ts';

/** Книга приложения, которую макрос просит сохранить: ядро её не разбирает (в ENS-Table это Model движка). */
export type HostBook = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Request =
  | { type: 'msgbox'; text: string; buttons: number; title: string }
  | { type: 'inputbox'; prompt: string; title: string; value: string }
  /** Доступ к файлу: разрешение и само действие делает вызывающий. Ответ: текст (чтение) или номер ошибки VBA (0 — успех). */
  | { type: 'file'; op: 'read' | 'write-open' | 'write' | 'exists'; path: string; data?: string; append?: boolean }
  /** Документ из макроса: прочитать байты шаблона или записать готовую копию. */
  | { type: 'file'; op: 'load'; path: string; deliver(bytes: Uint8Array): void; failed(code: number): void }
  | { type: 'file'; op: 'write'; path: string; bytes: Uint8Array; done(): void }
  /** `Shell`: спросить и запустить. Ответ: номер процесса или код ошибки VBA со знаком минус. */
  | { type: 'run'; command: string }
  /** Папки: перечень, проверка и создание. */
  | FolderRequest
  /** Сохранить копию книги или лист (CSV) по пути, либо открыть печать. Ответ: номер ошибки VBA (0 — успех). */
  | { type: 'save'; format: 'xlsx' | 'csv' | 'print'; path: string; sheet: number; book?: HostBook }
  /** Отладка: остановка перед оператором. Ответ: что делать дальше. */
  | { type: 'debug'; module: string; proc: string; line: number; depth: number; locals: DebugVar[] }
  /** Показать форму и дождаться действия пользователя. Ответ: событие, `close` (крестик) или ничего. */
  | { type: 'form'; form: FormObj }
  /** Передышка: вызывающий даёт окну обновиться и нажать «Остановить», затем продолжает. */
  | { type: 'pause' };

export type DebugCommand = 'continue' | 'into' | 'over' | 'out' | 'stop';
export interface DebugVar { name: string; type: string; value: string; global?: boolean }
export interface Debugger {
  /** Точки останова: «Модуль:строка», имя модуля строчными. */
  breakpoints: Set<string>;
  /** С чего начать: `into` останавливается на первом же операторе. */
  mode: 'continue' | 'into' | 'over' | 'out';
}

export interface VbaHost {
  /** Формы проекта (разобранные) и доступ формы к листу. */
  forms?: UserForm[];
  /** Макрос попытался сделать запрещённое: сказать пользователю, даже если код проглотит ошибку. */
  refused?(what: string): void;
  formSheets?: FormSheets;
  /** Действие, которое объект книги поручает вызывающему после вызова метода (сохранить, напечатать). */
  takeRequest?(): Request | undefined;
  locale?: Locale;
  /** Текущее время числом Excel (дни от 30.12.1899, местное). */
  now?(): number;
  print?(text: string): void;
  /** Имя книги: `Range`, `Cells`, `ActiveSheet`, `Application`, константы `xl…`. */
  global?(name: string): ((args: Value[], named: Map<string, Value>) => Value) | undefined;
  /** Обращение к имени в квадратных скобках [A1]. */
  evaluate?(text: string): Value;
  /** `New <тип>` и `CreateObject` сверх Collection и Dictionary (по умолчанию нет). */
  create?(type: string): VbaObject | undefined;
}

export interface Limits { maxSteps: number; maxMs: number; maxDepth: number }
// Основная защита от зацикливания это время и кнопка «Остановить»; счётчик шагов запасной.
export const DEFAULT_LIMITS: Limits = { maxSteps: 2_000_000_000, maxMs: 60_000, maxDepth: 300 };

/** Остановка по лимиту или кнопке «Остановить»: обработчики On Error её не перехватывают. */
export class VbaStop extends Error {
  reason: 'time' | 'steps' | 'cancel' | 'end';
  line = 0;
  constructor(reason: VbaStop['reason'], message: string) { super(message); this.name = 'VbaStop'; this.reason = reason; }
}


const FILE_ERRORS: Record<number, string> = {
  52: 'Неверный номер файла', 53: 'Файл не найден', 54: 'Неверный режим файла', 55: 'Файл уже открыт', 62: 'Чтение за концом файла',
  70: 'Доступ запрещён', 75: 'Ошибка пути или доступа к файлу', 429: 'Работа с файлами здесь недоступна',
};

interface Cell { v: Value; type: string; isArray?: boolean; constant?: boolean }
type Gen<T = Value> = Generator<Request, T, Value>;

interface Frame {
  module: Module;
  proc: Procedure;
  vars: Map<string, Cell>;
  temps: Map<number, unknown>;
  withStack: Value[];
  /** Форма, чей код выполняется (`Me`, имена элементов без уточнения). */
  self?: FormObj;
  handler: { mode: 'off' } | { mode: 'resume_next' } | { mode: 'goto'; to: number };
  inHandler: boolean;
  errStart: number;
  errAfter: number;
}

const low = (s: string) => s.toLowerCase();

export class Interpreter {
  readonly modules: Module[];
  private host: VbaHost;
  private limits: Limits;
  private env: Env;
  private err: ErrObject;
  private globals = new Map<string, Cell>();
  private statics = new Map<Procedure, Map<string, Cell>>();
  private code = new Map<Procedure, Instr[]>();
  private procs = new Map<string, { module: Module; proc: Procedure }>();
  private steps = 0;
  private started = 0;
  private lastPause = 0;
  private depth = 0;
  private cancelled = false;
  private files = new Map<number, OpenFile>();
  /** Ещё не выданные имена текущего перечня `Dir`. */
  private found: string[] | null = null;
  /** Потоки FSO делят список открытых файлов с `Open`: незакрытые записываются в конце макроса. */
  private streamNo = 0;
  /** Включается вызывающим перед запуском; обычные запуски отладку не видят. */
  debugger: Debugger | null = null;
  private stepDepth = 0;
  private initialized = false;

  private enums = new Set<string>();
  private types = new Map<string, VarDecl[]>();
  private formDefs = new Map<string, UserForm>();
  private forms = new Map<string, FormObj>();

  constructor(modules: Module[], host: VbaHost = {}, limits: Partial<Limits> = {}) {
    this.modules = modules;
    this.host = host;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    const loc = host.locale ?? { decimal: '.' };
    this.env = { locale: loc, now: host.now ?? localNow, textCompare: false, random: { seed: 327680 } };
    this.err = new ErrObject(loc);
    // Переменная типа перечисления это Long.
    for (const module of modules) for (const name of module.enums) this.enums.add(low(name));
    for (const module of modules) for (const t of module.types) this.types.set(low(t.name), t.fields);
    for (const form of host.forms ?? []) this.formDefs.set(low(form.name), form);
    for (const module of modules) {
      for (const proc of module.procedures) {
        for (const p of proc.params) if (p.type && this.enums.has(low(p.type))) p.type = 'Long';
        if (proc.returnType && this.enums.has(low(proc.returnType))) proc.returnType = 'Long';
        const key = low(proc.name);
        // Приватные процедуры разных модулей с одним именем: первая в списке (имя модуля уточняет Модуль.Имя).
        // Процедуры формы видны только из неё самой или через имя формы.
        if (!this.procs.has(key) && !this.formDefs.has(low(module.name))) this.procs.set(key, { module, proc });
        this.procs.set(`${low(module.name)}.${key}`, { module, proc });
      }
    }
  }

  cancel(): void { this.cancelled = true; }

  /** Имена процедур без параметров: то, что видно в окне «Макросы». */
  macros(): { module: string; name: string; hotkey?: string }[] {
    return this.modules.flatMap((m) => m.procedures
      .filter((p) => p.kind === 'sub' && !p.isPrivate && !p.params.some((x) => !x.optional))
      .map((p) => ({ module: m.name, name: p.name, ...(p.hotkey ? { hotkey: p.hotkey } : {}) })));
  }

  /** Запустить процедуру. Генератор отдаёт запросы диалогов; ответ передаётся в next(). */
  *run(name: string, args: Value[] = []): Gen {
    const found = this.procs.get(low(name));
    if (!found) throw new VbaError(35, `Нет процедуры «${name}»`);
    if (found.module.declares.length) {
      throw new VbaError(429, `Модуль «${found.module.name}» объявляет внешние функции (Declare): из соображений безопасности они не выполняются`);
    }
    this.steps = 0;
    this.started = this.lastPause = Date.now();
    this.cancelled = false;
    this.depth = 0;
    this.files.clear();
    this.forms.clear();
    try {
      yield* this.initialize();
      const cells = args.map((v) => ({ v, type: 'variant' }));
      const result = yield* this.invoke(found.module, found.proc, cells);
      // Незакрытые файлы закрываются по окончании макроса (после ошибки недописанное не сохраняется).
      for (const n of [...this.files.keys()]) yield* this.closeFile(n);
      return result;
    } catch (e) {
      if (e instanceof VbaStop && e.reason === 'end') {
        for (const n of [...this.files.keys()]) yield* this.closeFile(n);
        return undefined;
      }
      throw e;
    }
  }

  private fileError(code: number, path = ''): never {
    throw new VbaError(code, `${FILE_ERRORS[code] ?? 'Ошибка файла'}${path ? `: ${path}` : ''}`);
  }

  private fileNumber(v: Value): number { return Math.trunc(toNumber(deref(v), this.env.locale)); }

  private *closeFile(n: number): Gen<void> {
    const file = this.files.get(n);
    if (!file) return;
    this.files.delete(n);
    if (file.mode === 'input') return;
    const code = toNumber(yield { type: 'file', op: 'write', path: file.path, data: file.text, append: file.mode === 'append' }, this.env.locale);
    if (code) this.fileError(code, file.path);
  }

  private *initialize(): Gen<void> {
    if (this.initialized) return;
    this.initialized = true;
    for (const module of this.modules) {
      if (!this.formDefs.has(low(module.name))) yield* this.declarations(module, this.globals);
    }
  }

  private *declarations(module: Module, vars: Map<string, Cell>, self?: FormObj): Gen<void> {
    const frame = this.frame(module, { kind: 'sub', name: '', params: [], isPrivate: false, isStatic: false, body: [], line: 0 });
    frame.vars = vars;
    frame.self = self;
    for (const s of module.decls) yield* this.exec(s, frame);
  }

  // --- Формы ---
  private formVars = new WeakMap<FormObj, Map<string, Cell>>();

  /** Загруженная форма (как в VBA, первое обращение по имени создаёт её и вызывает `Initialize`). */
  private *loadForm(name: string): Gen<FormObj> {
    const loaded = this.forms.get(name);
    if (loaded) return loaded;
    const def = this.formDefs.get(name)!;
    const sheets = this.host.formSheets ?? { read: () => undefined, write: () => {} };
    const form = new FormObj(def, this.env.locale, sheets);
    this.forms.set(name, form);
    const module = this.modules.find((m) => low(m.name) === name);
    const vars = new Map<string, Cell>();
    this.formVars.set(form, vars);
    if (module) yield* this.declarations(module, vars, form);
    yield* this.fire(form, 'UserForm', 'Initialize');
    yield* this.drain(form);
    return form;
  }

  /** Вызвать обработчик `Элемент_Событие` формы, если он есть. Возвращает значения его параметров. */
  private *fire(form: FormObj, control: string, event: string, args: Value[] = []): Gen<Value[]> {
    const found = this.procs.get(`${low(form.def.name)}.${low(control)}_${low(event)}`);
    if (!found) return args;
    const cells = found.proc.params.map((p, i) => ({ v: args[i] ?? 0, type: p.type ?? 'variant' }));
    yield* this.invoke(found.module, found.proc, cells);
    return cells.map((c) => c.v);
  }

  private *drain(form: FormObj): Gen<void> {
    for (let i = 0; form.pending.length; i++) {
      if (i > 500) throw new VbaError(28, 'События формы вызывают друг друга без конца');
      const next = form.pending.shift()!;
      yield* this.fire(form, next.control, next.event);
    }
  }

  private *unloadForm(form: FormObj): Gen<void> {
    if (!form.loaded) return;
    form.loaded = false;
    form.visible = false;
    yield* this.fire(form, 'UserForm', 'Terminate');
    if (this.forms.get(low(form.def.name)) === form) this.forms.delete(low(form.def.name));
  }

  private *closeForm(form: FormObj, mode: number): Gen<void> {
    const [cancel] = yield* this.fire(form, 'UserForm', 'QueryClose', [0, mode]);
    if (!cancel || toNumber(cancel, this.env.locale) === 0) yield* this.unloadForm(form);
  }

  private *showForm(form: FormObj): Gen<void> {
    if (form.visible) return;
    form.visible = true;
    yield* this.fire(form, 'UserForm', 'Activate');
    yield* this.drain(form);
    while (form.loaded && form.visible) {
      const waited = Date.now();
      const answer = (yield { type: 'form', form }) as unknown as FormEvent | undefined;
      this.started += Date.now() - waited;
      if (!answer || answer.event === 'close') { yield* this.closeForm(form, 0); continue; }
      yield* this.drain(form);
      if (answer.event && form.loaded) yield* this.fire(form, answer.control, answer.event);
      yield* this.drain(form);
    }
  }

  private frame(module: Module, proc: Procedure): Frame {
    return { module, proc, vars: new Map(), temps: new Map(), withStack: [], handler: { mode: 'off' }, inHandler: false, errStart: 0, errAfter: 0 };
  }

  private tick(line: number): void {
    this.steps++;
    if (this.cancelled) throw at(new VbaStop('cancel', 'Макрос остановлен'), line);
    if (this.steps > this.limits.maxSteps) throw at(new VbaStop('steps', 'Макрос выполняет слишком много действий (возможно, бесконечный цикл)'), line);
    if ((this.steps & 511) === 0 && Date.now() - this.started > this.limits.maxMs) {
      throw at(new VbaStop('time', `Макрос выполняется дольше ${Math.round(this.limits.maxMs / 1000)} с`), line);
    }
  }

  private *invoke(module: Module, proc: Procedure, args: (Cell | undefined)[], named = new Map<string, Value>()): Gen {
    if (++this.depth > this.limits.maxDepth) { this.depth = 0; throw new VbaError(28); }
    const frame = this.frame(module, proc);
    frame.self = this.forms.get(low(module.name));
    this.env.textCompare = module.optionCompareText;
    for (let i = 0; i < proc.params.length; i++) {
      const p = proc.params[i];
      const type = p.type ?? 'variant';
      if (p.paramArray) {
        frame.vars.set(low(p.name), { v: listArray(args.slice(i).map((c) => c?.v)), type: 'variant', isArray: true });
        break;
      }
      let cell = args[i];
      if (!cell && named.has(low(p.name))) cell = { v: named.get(low(p.name)), type: 'variant' };
      if (!cell) {
        if (!p.optional) throw new VbaError(449, `Не задан аргумент «${p.name}» процедуры «${proc.name}»`);
        const v = p.def ? yield* this.value(p.def, frame) : p.type ? defaultFor(type) : undefined;
        cell = { v, type };
      } else if (p.byVal || (low(cell.type) !== low(type) && low(type) !== 'variant')) {
        // ByRef с другим типом в VBA ошибка компиляции; передаём копию с приведением.
        cell = { v: p.isArray ? cell.v : coerce(cell.v, type, this.env.locale), type };
      }
      frame.vars.set(low(p.name), cell);
    }
    if (args.length > proc.params.length && !proc.params.some((p) => p.paramArray)) throw new VbaError(450);
    const isFunction = proc.kind === 'function' || proc.kind === 'property-get';
    const result: Cell = { v: proc.returnType ? defaultFor(proc.returnType) : undefined, type: proc.returnType ?? 'variant' };
    if (isFunction) frame.vars.set(low(proc.name), result);
    try {
      yield* this.execute(frame);
    } finally {
      this.depth--;
    }
    return isFunction ? result.v : undefined;
  }

  private *execute(frame: Frame): Gen<void> {
    let code = this.code.get(frame.proc);
    if (!code) this.code.set(frame.proc, code = compileBody(frame.proc.body));
    let pc = 0;
    while (pc < code.length) {
      const i = code[pc];
      this.tick(i.line);
      if ((this.steps & 127) === 0 && Date.now() - this.lastPause > 80) {
        yield { type: 'pause' };
        this.lastPause = Date.now();
      }
      if (frame.withStack.length > i.withDepth) frame.withStack.length = i.withDepth;
      // Остановка отладчика: только в начале оператора; объявления Dim и Const, как в Excel, пропускаются.
      if (this.debugger && i.start === pc && i.line > 0 && i.op !== 'ret' && !(i.op === 'exec' && (i.s.k === 'dim' || i.s.k === 'constdecl')) && this.shouldPause(frame.module.name, i.line)) {
        const waited = Date.now();
        const command = yield { type: 'debug', module: frame.module.name, proc: frame.proc.name, line: i.line, depth: this.depth, locals: this.describe(frame) };
        this.started += Date.now() - waited;
        this.lastPause = Date.now();
        if (command === 'stop') throw at(new VbaStop('cancel', 'Макрос остановлен'), i.line);
        this.debugger.mode = command === 'into' || command === 'over' || command === 'out' ? command : 'continue';
        this.stepDepth = this.depth;
      }
      try {
        switch (i.op) {
          case 'ret': return;
          case 'exec': yield* this.exec(i.s, frame); pc++; break;
          case 'jmp': pc = i.to; break;
          case 'jf': {
            const v = deref(yield* this.value(i.cond, frame));
            const truth = v === null ? false : toBool(v, this.env.locale);
            pc = truth === i.unless ? i.to : pc + 1;
            break;
          }
          case 'forinit': {
            const from = toNumber(deref(yield* this.value(i.s.from, frame)), this.env.locale);
            const to = toNumber(deref(yield* this.value(i.s.to, frame)), this.env.locale);
            const step = i.s.step ? toNumber(deref(yield* this.value(i.s.step, frame)), this.env.locale) : 1;
            frame.temps.set(i.id, { to, step });
            yield* this.assign(i.s.v, from, false, frame);
            pc = (step >= 0 ? from <= to : from >= to) ? pc + 1 : i.end;
            break;
          }
          case 'fornext': {
            const t = frame.temps.get(i.id) as { to: number; step: number } | undefined;
            if (!t) throw new VbaError(92, 'Переход внутрь цикла For не поддерживается');
            const next = toNumber(deref(yield* this.value(i.s.v, frame)), this.env.locale) + t.step;
            yield* this.assign(i.s.v, next, false, frame);
            pc = (t.step >= 0 ? next <= t.to : next >= t.to) ? i.body : pc + 1;
            break;
          }
          case 'eachinit': {
            const coll = yield* this.value(i.coll, frame);
            const items = coll instanceof VbaArray ? coll.data.slice() : coll instanceof VbaObject ? coll.iterate() : null;
            if (!items) throw new VbaError(424);
            frame.temps.set(i.id, { items, k: 0 });
            if (!items.length) { pc = i.end; break; }
            yield* this.assignEach(i.v, items[0], frame);
            pc++;
            break;
          }
          case 'eachnext': {
            const t = frame.temps.get(i.id) as { items: Value[]; k: number } | undefined;
            if (!t) throw new VbaError(92, 'Переход внутрь цикла For Each не поддерживается');
            if (++t.k >= t.items.length) { pc++; break; }
            yield* this.assignEach(i.v, t.items[t.k], frame);
            pc = i.body;
            break;
          }
          case 'select': frame.temps.set(i.id, deref(yield* this.value(i.subject, frame))); pc++; break;
          case 'case': {
            const subject = frame.temps.get(i.id) as Value;
            let hit = false;
            for (const c of i.clauses) {
              const a = deref(yield* this.value(c.a, frame));
              if (c.kind === 'value') hit = toBool(binary('=', subject, a, this.env.textCompare, this.env.locale), this.env.locale);
              else if (c.kind === 'is') hit = toBool(binary(c.op!, subject, a, this.env.textCompare, this.env.locale), this.env.locale);
              else {
                const b = deref(yield* this.value(c.b!, frame));
                hit = compare(subject, a, this.env.textCompare, this.env.locale) >= 0 && compare(subject, b, this.env.textCompare, this.env.locale) <= 0;
              }
              if (hit) break;
            }
            pc = hit ? pc + 1 : i.next;
            break;
          }
          case 'withpush': {
            const obj = yield* this.value(i.obj, frame);
            if (obj === NOTHING) throw new VbaError(91);
            frame.withStack.push(obj);
            pc++;
            break;
          }
          case 'withpop': frame.withStack.pop(); pc++; break;
          case 'goto': pc = i.to; break;
          case 'onerror':
            frame.handler = i.mode === 'goto' ? { mode: 'goto', to: i.to } : i.mode === 'off' ? { mode: 'off' } : { mode: 'resume_next' };
            frame.inHandler = false;
            this.err.clear();
            pc++;
            break;
          case 'resume': {
            if (!frame.inHandler) throw new VbaError(20, 'Resume без ошибки');
            frame.inHandler = false;
            this.err.clear();
            pc = i.label ? i.to : i.next ? frame.errAfter : frame.errStart;
            break;
          }
        }
      } catch (e) {
        if (e instanceof VbaStop) throw e;
        const error = e instanceof VbaError ? e : new VbaError(1004, e instanceof Error ? e.message : String(e));
        if (!error.line) error.line = i.line;
        // Переполнение стека и нехватку памяти обработчики не перехватывают: иначе зациклятся.
        if (error.number === 28 || error.number === 7 || e instanceof RangeError) throw error;
        const handler = frame.handler;
        if (handler.mode === 'off' || frame.inHandler) throw error;
        this.err.number = error.number;
        this.err.description = error.message;
        frame.errStart = i.start;
        frame.errAfter = i.after;
        if (handler.mode === 'resume_next') pc = i.after;
        else { frame.inHandler = true; pc = handler.to; }
      }
    }
  }

  private shouldPause(module: string, line: number): boolean {
    const d = this.debugger!;
    if (d.breakpoints.has(`${low(module)}:${line}`)) return true;
    return d.mode === 'into' || (d.mode === 'over' && this.depth <= this.stepDepth) || (d.mode === 'out' && this.depth < this.stepDepth);
  }

  /** Переменные для окна отладки: сначала местные, потом уровня модуля. */
  private describe(frame: Frame): DebugVar[] {
    const show = (v: Value): string => {
      if (v === undefined) return 'Empty';
      if (v === null) return 'Null';
      if (v === NOTHING) return 'Nothing';
      if (v instanceof VbaArray) return v.dims.length ? `(${v.dims.map((d) => `${d.low} To ${d.high}`).join(', ')}) ${v.data.slice(0, 5).map(show).join('; ')}${v.data.length > 5 ? '; …' : ''}` : '()';
      if (v instanceof VbaObject) {
        // Значения свойств не вычисляются сложнее адреса: отладчик не должен менять ход макроса.
        try { return v.vbaType === 'Range' ? toText(v.get('address', [], new Map()), this.env.locale) : v.vbaType; } catch { return v.vbaType; }
      }
      if (typeof v === 'string') return `"${v.length > 200 ? `${v.slice(0, 200)}…` : v}"`;
      return toText(v, this.env.locale);
    };
    const list = (vars: Map<string, Cell>, global: boolean): DebugVar[] => [...vars]
      .filter(([, c]) => !c.constant)
      .map(([name, c]) => ({ name, type: typeName(c.v), value: show(c.v), ...(global ? { global } : {}) }));
    return [...list(frame.vars, false), ...list(this.globals, true)];
  }

  // ---------- операторы ----------

  private *exec(s: Stmt, f: Frame): Gen<void> {
    switch (s.k) {
      case 'dim': {
        const isStatic = s.scope === 'static' || f.proc.isStatic;
        for (const v of s.vars) {
          if (isStatic) {
            let store = this.statics.get(f.proc);
            if (!store) this.statics.set(f.proc, store = new Map());
            let cell = store.get(low(v.name));
            if (!cell) store.set(low(v.name), cell = yield* this.declare(v, f));
            f.vars.set(low(v.name), cell);
          } else f.vars.set(low(v.name), yield* this.declare(v, f));
        }
        return;
      }
      case 'constdecl':
        for (const c of s.items) {
          const v = deref(yield* this.value(c.value, f));
          f.vars.set(low(c.name), { v: c.type ? coerce(v, c.type, this.env.locale) : v, type: c.type ?? 'variant', constant: true });
        }
        return;
      case 'redim':
        for (const v of s.vars) {
          let cell = this.lookup(v.name, f);
          if (!cell) f.vars.set(low(v.name), cell = { v: undefined, type: v.type ?? 'variant', isArray: true });
          const dims = yield* this.bounds(v, f);
          const prev = cell.v instanceof VbaArray ? cell.v : null;
          const next = new VbaArray(dims, v.type ?? prev?.elementType ?? (cell.isArray ? cell.type : 'variant'), true);
          if (s.preserve && prev && prev.data.length) {
            const same = prev.dims.length === dims.length && dims.slice(0, -1).every((d, k) => d.low === prev.dims[k].low && d.high === prev.dims[k].high) && dims[dims.length - 1].low === prev.dims[dims.length - 1].low;
            if (!same) throw new VbaError(9, 'ReDim Preserve меняет только последнюю границу');
            const oldRow = prev.dims[dims.length - 1].high - prev.dims[dims.length - 1].low + 1;
            const newRow = dims[dims.length - 1].high - dims[dims.length - 1].low + 1;
            const rows = prev.data.length / oldRow;
            for (let r = 0; r < rows; r++) for (let c = 0; c < Math.min(oldRow, newRow); c++) next.data[r * newRow + c] = prev.data[r * oldRow + c];
          }
          yield* this.records(next, next.elementType, f);
          cell.v = next;
        }
        return;
      case 'assign': {
        const value = yield* this.value(s.value, f);
        yield* this.assign(s.target, value, s.set, f);
        return;
      }
      case 'callstmt': {
        yield* this.call(s.call, s.args, f, true);
        yield* this.pending();
        return;
      }
      case 'print': {
        let out = '';
        for (const it of s.items) {
          if (it.x) { const v = deref(yield* this.value(it.x, f)); out += v === null ? 'Null' : toText(v, this.env.locale); }
          if (it.sep === ',') out += '\t';
          else if (it.sep === ';') out += ' ';
        }
        this.host.print?.(out.replace(/\s+$/, ''));
        return;
      }
      case 'erase':
        for (const x of s.names) {
          if (x.k !== 'name') throw new VbaError(13);
          const cell = this.lookup(x.name, f);
          if (!cell || !(cell.v instanceof VbaArray)) throw new VbaError(13);
          cell.v = cell.v.dynamic ? new VbaArray([], cell.v.elementType, true) : new VbaArray(cell.v.dims, cell.v.elementType);
        }
        return;
      case 'fopen': {
        const path = toText(deref(yield* this.value(s.path, f)), this.env.locale);
        const n = this.fileNumber(yield* this.value(s.num, f));
        if (n < 1 || n > 511) this.fileError(52);
        if (this.files.has(n)) this.fileError(55);
        const waited = Date.now();
        const answer = yield { type: 'file', op: s.mode === 'input' ? 'read' : 'write-open', path, append: s.mode === 'append' };
        this.started += Date.now() - waited;
        if (s.mode === 'input') {
          if (typeof answer !== 'string') this.fileError(toNumber(answer, this.env.locale), path);
          this.files.set(n, { path, mode: s.mode, text: answer as string, pos: 0 });
        } else {
          const code = toNumber(answer, this.env.locale);
          if (code) this.fileError(code, path);
          this.files.set(n, { path, mode: s.mode, text: '', pos: 0 });
        }
        return;
      }
      case 'fclose': {
        const list = s.nums.length ? [] as number[] : [...this.files.keys()];
        for (const x of s.nums) list.push(this.fileNumber(yield* this.value(x, f)));
        for (const n of list) yield* this.closeFile(n);
        return;
      }
      case 'fprint': {
        const file = this.files.get(this.fileNumber(yield* this.value(s.num, f))) ?? this.fileError(52);
        if (file.mode === 'input') this.fileError(54);
        let out = '';
        for (const [i, it] of s.items.entries()) {
          if (it.x) {
            const v = deref(yield* this.value(it.x, f));
            if (s.write) out += v === null ? '#NULL#' : typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : typeof v === 'boolean' ? `#${v ? 'TRUE' : 'FALSE'}#` : typeof v === 'number' ? String(v) : `"${toText(v, this.env.locale)}"`;
            else out += v === null ? 'Null' : toText(v, this.env.locale);
          }
          if (s.write && i < s.items.length - 1) out += ',';
          else if (!s.write && it.sep === ',') out += '\t';
        }
        const open = !s.write && s.items.length && s.items[s.items.length - 1].sep !== '';
        file.text += open ? out : `${out}\r\n`;
        if (file.text.length > MAX_STRING) throw new VbaError(7, 'Файл слишком велик');
        return;
      }
      case 'finput': {
        const file = this.files.get(this.fileNumber(yield* this.value(s.num, f))) ?? this.fileError(52);
        if (file.mode !== 'input') this.fileError(54);
        for (const target of s.vars) {
          if (file.pos >= file.text.length) this.fileError(62);
          let value: string;
          if (s.wholeLine) {
            const m = /\r\n|\r|\n/g;
            m.lastIndex = file.pos;
            const hit = m.exec(file.text);
            value = file.text.slice(file.pos, hit?.index ?? file.text.length);
            file.pos = hit ? hit.index + hit[0].length : file.text.length;
          } else {
            const m = /[ \t]*(?:"((?:[^"]|"")*)"|([^,\r\n]*))[ \t]*(\r\n|\r|\n|,|$)/y;
            m.lastIndex = file.pos;
            const hit = m.exec(file.text);
            value = hit ? (hit[1] !== undefined ? hit[1].replace(/""/g, '"') : hit[2].trim()) : '';
            file.pos = hit ? m.lastIndex : file.text.length;
          }
          yield* this.assign(target, value, false, f);
        }
        return;
      }
      case 'end': throw new VbaStop('end', 'End');
      case 'unsupported': throw new VbaError(438, `Оператор «${s.what}» пока не поддерживается (работа с файлами и т. п. выполняется только с разрешения, этап 2.6)`);
      default: throw new VbaError(5, `Неожиданный оператор ${s.k}`);
    }
  }

  private *bounds(v: VarDecl, f: Frame): Gen<{ low: number; high: number }[]> {
    const dims: { low: number; high: number }[] = [];
    for (const d of v.dims ?? []) {
      const lo = d.low ? toNumber(deref(yield* this.value(d.low, f)), this.env.locale) : f.module.optionBase;
      const hi = toNumber(deref(yield* this.value(d.high, f)), this.env.locale);
      if (hi < lo - 1) throw new VbaError(9);
      dims.push({ low: Math.trunc(lo), high: Math.trunc(hi) });
    }
    return dims;
  }

  private *declare(v: VarDecl, f: Frame): Gen<Cell> {
    const type = v.type && this.enums.has(low(v.type)) ? 'Long' : v.type ?? 'variant';
    if (v.dims) {
      const dims = yield* this.bounds(v, f);
      const array = new VbaArray(dims, type, !dims.length);
      yield* this.records(array, type, f);
      return { v: array, type, isArray: true };
    }
    if (v.isNew) return { v: this.create(type), type };
    if (this.types.has(low(type))) return { v: yield* this.record(type, f), type };
    return { v: defaultFor(type), type };
  }

  /** Новое значение пользовательского типа. */
  private *record(type: string, f: Frame, depth = 0): Gen<UdtObj> {
    if (depth > 16) throw new VbaError(28, `Тип «${type}» содержит сам себя`);
    const fields = new Map<string, { v: Value; type: string }>();
    for (const d of this.types.get(low(type))!) {
      const kind = d.type && this.enums.has(low(d.type)) ? 'Long' : d.type ?? 'variant';
      if (d.dims) {
        const dims = yield* this.bounds(d, f);
        const array = new VbaArray(dims, kind, !dims.length);
        yield* this.records(array, kind, f, depth);
        fields.set(low(d.name), { v: array, type: 'variant' });
      } else fields.set(low(d.name), { v: this.types.has(low(kind)) ? yield* this.record(kind, f, depth + 1) : d.isNew ? this.create(kind) : defaultFor(kind), type: kind });
    }
    return new UdtObj(type, fields, this.env.locale);
  }

  /** Заполнить пустые элементы массива пользовательского типа. */
  private *records(array: VbaArray, type: string, f: Frame, depth = 0): Gen<void> {
    if (!this.types.has(low(type))) return;
    for (let i = 0; i < array.data.length; i++) if (!(array.data[i] instanceof UdtObj)) array.data[i] = yield* this.record(type, f, depth + 1);
  }

  private create(type: string): VbaObject {
    const t = low(type).replace(/^(vba\.|scripting\.)/, '');
    if (t === 'collection') return new Collection(this.env.locale);
    if (t === 'dictionary') return new Dictionary(this.env.locale);
    if (t === 'filesystemobject') return new FsoObj(this.env.locale, {
      keep: (file) => {
        const n = --this.streamNo;
        this.files.set(n, file);
        const self = this;
        return function* () { yield* self.closeFile(n) as Io<void>; };
      },
    });
    const made = this.host.create?.(type);
    if (made) return made;
    this.host.refused?.(type);
    throw new VbaError(429, `Создать «${type}» нельзя: внешние программы и объекты (кроме писем Outlook и документов Word) запрещены из соображений безопасности`);
  }

  private lookup(name: string, f: Frame): Cell | undefined {
    const key = low(name);
    const own = f.vars.get(key);
    if (own) return own;
    if (f.self) {
      const member = this.formVars.get(f.self)?.get(key);
      if (member) return member;
      const control = f.self.byName.get(key);
      if (control) return { v: control, type: 'variant', constant: true };
    }
    return this.globals.get(key);
  }

  private *assignEach(target: Expr, v: Value, f: Frame): Gen<void> {
    yield* this.assign(target, v, v instanceof VbaObject, f);
  }

  private *assign(target: Expr, value: Value, set: boolean, f: Frame): Gen<void> {
    const loc = this.env.locale;
    if (!set && value instanceof UdtObj) {
      const copy = value.copy();
      if (target.k === 'name') { const cell = this.lookup(target.name, f); if (cell) { cell.v = copy; return; } f.vars.set(low(target.name), { v: copy, type: 'variant' }); return; }
      if (target.k === 'call' && target.fn.k === 'name') {
        const cell = this.lookup(target.fn.name, f);
        if (cell?.v instanceof VbaArray) { const { args } = yield* this.args(target.args, f); cell.v.data[cell.v.offset(args.map((x) => Math.trunc(toNumber(deref(x), loc))))] = copy; return; }
      }
      if (target.k === 'member') { const obj = yield* this.object(target.obj, f); if (obj instanceof UdtObj) { obj.set(low(target.name), [], copy); return; } }
      throw new VbaError(13);
    }
    if (set && !(value === NOTHING || value instanceof VbaObject)) throw new VbaError(424);
    const stored = (cell: Cell): void => {
      if (cell.constant) throw new VbaError(5, 'Нельзя изменить константу');
      if (set) { cell.v = value; return; }
      if (value instanceof VbaObject && low(cell.type) === 'variant') { cell.v = deref(value); return; }
      if (cell.v instanceof VbaObject && !(value instanceof VbaObject)) { cell.v.set('', [], value); return; }
      if (cell.isArray) {
        if (!(value instanceof VbaArray)) throw new VbaError(13);
        const a = value.clone();
        a.dynamic = true;
        cell.v = a;
        return;
      }
      cell.v = coerce(value instanceof VbaObject ? deref(value) : value, cell.type, loc);
    };
    if (target.k === 'name') {
      let cell = this.lookup(target.name, f);
      if (cell?.v instanceof ControlObj && cell.constant && !set) { cell.v.set('', [], deref(value)); yield* this.drain(cell.v.form); return; }
      if (!cell && f.self?.has(low(target.name))) { f.self.set(low(target.name), [], set ? value : deref(value)); return; }
      if (!cell) {
        const g = this.host.global?.(low(target.name));
        if (g) {
          const obj = g([], new Map());
          if (obj instanceof VbaObject && !set) { obj.set('', [], value); return; }
          throw new VbaError(438, `Нельзя присвоить «${target.name}»`);
        }
        if (f.module.optionExplicit) throw new VbaError(91, `Переменная «${target.name}» не объявлена`);
        f.vars.set(low(target.name), cell = { v: undefined, type: 'variant' });
      }
      stored(cell);
      return;
    }
    if (target.k === 'call') {
      const { args } = yield* this.args(target.args, f);
      if (target.fn.k === 'name') {
        const cell = this.lookup(target.fn.name, f);
        if (cell?.v instanceof VbaArray) {
          const a = cell.v;
          const off = a.offset(args.map((x) => Math.trunc(toNumber(deref(x), loc))));
          a.data[off] = set ? value : coerce(value instanceof VbaObject ? deref(value) : value, a.elementType, loc);
          return;
        }
        if (cell?.v instanceof VbaObject) { cell.v.set('', args, set ? value : deref(value)); return; }
      }
      if (target.fn.k === 'member') {
        const obj = yield* this.object(target.fn.obj, f);
        // `obj.prop(args) = v`: если свойство возвращает объект (Range("A1")), пишем в его значение по умолчанию.
        const got = args.length ? obj.get(low(target.fn.name), args, new Map()) : undefined;
        if (got instanceof VbaObject) got.set('', [], set ? value : deref(value));
        else obj.set(low(target.fn.name), args, set ? value : deref(value));
        return;
      }
      const obj = yield* this.value(target, f);
      if (obj instanceof VbaObject) { obj.set('', [], set ? value : deref(value)); return; }
      throw new VbaError(424);
    }
    if (target.k === 'member') {
      const obj = yield* this.object(target.obj, f);
      obj.set(low(target.name), [], set ? value : deref(value));
      if (obj instanceof ControlObj) yield* this.drain(obj.form);
      else if (obj instanceof FormObj) yield* this.drain(obj);
      return;
    }
    if (target.k === 'evaluate') {
      const obj = this.evaluate(target.text);
      if (obj instanceof VbaObject) { obj.set('', [], deref(value)); return; }
    }
    throw new VbaError(424, 'Этому выражению нельзя присвоить значение');
  }

  // ---------- выражения ----------

  private evaluate(text: string): Value {
    const v = this.host.evaluate?.(text);
    if (v === undefined) throw new VbaError(1004, `Не удалось вычислить [${text}]`);
    return v;
  }

  private *object(e: Expr | null, f: Frame): Gen<VbaObject> {
    const v = e ? yield* this.value(e, f) : f.withStack[f.withStack.length - 1];
    if (v === NOTHING || v === undefined) throw new VbaError(91);
    if (!(v instanceof VbaObject)) throw new VbaError(424);
    return v;
  }

  private *args(list: Arg[], f: Frame): Gen<{ args: Value[]; named: Map<string, Value> }> {
    const args: Value[] = [];
    const named = new Map<string, Value>();
    for (const a of list) {
      const v = a.value ? yield* this.value(a.value, f) : undefined;
      if (a.name) named.set(low(a.name), v);
      else args.push(v);
    }
    return { args, named };
  }

  private *value(e: Expr, f: Frame): Gen {
    const loc = this.env.locale;
    switch (e.k) {
      case 'num': case 'str': case 'bool': return e.v;
      // Даты #...# в исходном коде VBA всегда в порядке месяц/день/год: так их и читает parseDate.
      case 'date': return coerce(e.v, 'date', loc);
      case 'const': return e.v === 'nothing' ? NOTHING : e.v === 'null' ? null : undefined;
      case 'name': {
        const cell = this.lookup(e.name, f);
        if (cell) return cell.v;
        return yield* this.call(e, [], f, false);
      }
      case 'evaluate': return this.evaluate(e.text);
      case 'member': return yield* this.call(e, [], f, false);
      case 'call': return yield* this.call(e.fn, e.args, f, false);
      case 'un': {
        const x = deref(yield* this.value(e.x, f));
        if (x === null) return null;
        if (e.op === 'not') return typeof x === 'boolean' ? !x : ~(toNumber(x, loc) | 0);
        return e.op === '-' ? -toNumber(x, loc) : toNumber(x, loc);
      }
      case 'bin': {
        if (e.op === 'paren') return deref(yield* this.value(e.a, f));
        const a = yield* this.value(e.a, f);
        const b = yield* this.value(e.b, f);
        return binary(e.op, a, b, this.env.textCompare, loc);
      }
      case 'new': return this.create(e.type);
      case 'typeof': {
        const x = yield* this.value(e.x, f);
        if (!(x instanceof VbaObject)) throw new VbaError(424);
        return low(x.vbaType) === low(e.type).replace(/^.*\./, '');
      }
    }
  }

  /** Вызов по имени или члену объекта; без скобок это тоже вызов (чтение свойства). */
  private *call(fn: Expr, argList: Arg[], f: Frame, statement: boolean): Gen {
    if (fn.k === 'member') {
      const base = fn.obj;
      if (base?.k === 'name' && !this.lookup(base.name, f)) {
        const qualified = this.procs.get(`${low(base.name)}.${low(fn.name)}`);
        if (qualified) return yield* this.callProc(qualified, argList, f);
        const member = this.enums.has(low(base.name)) ? this.lookup(fn.name, f) : undefined;
        if (member) return member.v;
        if (low(base.name) === 'vba') return yield* this.call({ k: 'name', name: fn.name, line: fn.line }, argList, f, statement);
      }
      // Application.InputBox показывает окно, поэтому обрабатывается здесь, а не объектом книги.
      if (base?.k === 'name' && low(base.name) === 'application' && low(fn.name) === 'inputbox' && !this.lookup(base.name, f)) {
        return yield* this.applicationInputBox(argList, f);
      }
      const obj = yield* this.object(base, f);
      if (obj instanceof FormObj) {
        const method = low(fn.name);
        if (method === 'show') { yield* this.showForm(obj); return undefined; }
        const own = this.procs.get(`${low(obj.def.name)}.${method}`);
        if (own) return yield* this.callProc(own, argList, f);
        const member = this.formVars.get(obj)?.get(method);
        if (member) return member.v;
      }
      const { args, named } = yield* this.args(argList, f);
      if (obj instanceof AsyncObj) return yield* this.io(obj.call(low(fn.name), args.map((x) => deref(x)), named));
      const out = obj.get(low(fn.name), args, named);
      yield* this.pending();
      if (obj instanceof ControlObj) yield* this.drain(obj.form);
      return out;
    }
    if (fn.k !== 'name') {
      const target = yield* this.value(fn, f);
      const { args, named } = yield* this.args(argList, f);
      if (target instanceof VbaArray) return target.data[target.offset(args.map((x) => Math.trunc(toNumber(deref(x), this.env.locale))))];
      if (target instanceof VbaObject) return target.get('', args, named);
      throw new VbaError(13);
    }
    const name = low(fn.name);
    const cell = this.lookup(name, f);
    if (cell && !(f.proc.name && low(f.proc.name) === name && argList.length)) {
      if (!argList.length) return cell.v;
      const { args, named } = yield* this.args(argList, f);
      if (cell.v instanceof VbaArray) return cell.v.data[cell.v.offset(args.map((x) => Math.trunc(toNumber(deref(x), this.env.locale))))];
      if (cell.v instanceof VbaObject) return cell.v.get('', args, named);
      throw new VbaError(13);
    }
    const local = f.self ? this.procs.get(`${low(f.module.name)}.${name}`) : undefined;
    const proc = local ?? this.procs.get(name);
    if (proc) return yield* this.callProc(proc, argList, f);
    if (name === 'me' && f.self) return f.self;
    if (this.formDefs.has(name)) return yield* this.loadForm(name);
    if (name === 'load' || name === 'unload') {
      const [first] = argList;
      if (!first?.value) throw new VbaError(449);
      const target = yield* this.value(first.value, f);
      if (!(target instanceof FormObj)) throw new VbaError(424, `${fn.name}: нужна форма`);
      if (name === 'unload') yield* this.unloadForm(target);
      return undefined;
    }
    if (f.self?.has(name)) {
      const { args, named } = yield* this.args(argList, f);
      return f.self.get(name, args);
    }
    if (name === 'msgbox' || name === 'inputbox') return yield* this.dialog(name, argList, f);
    if (name === 'createobject') {
      const { args } = yield* this.args(argList, f);
      return this.create(toText(deref(args[0]), this.env.locale));
    }
    if (name === 'err') return this.err;
    if (name === 'freefile') { let n = 1; while (this.files.has(n)) n++; return n; }
    if (name === 'eof' || name === 'lof') {
      const { args } = yield* this.args(argList, f);
      const file = this.files.get(this.fileNumber(args[0])) ?? this.fileError(52);
      return name === 'eof' ? file.pos >= file.text.length : file.text.length;
    }
    if (name === 'dir') {
      const { args } = yield* this.args(argList, f);
      if (!args.length) {
        if (!this.found) throw new VbaError(5, 'Dir без пути: перечень не начат или уже кончился');
        return this.nextFound();
      }
      const path = toText(deref(args[0]), this.env.locale);
      const folders = !!(toNumber(deref(args[1] ?? 0), this.env.locale) & 16);
      return yield* this.io(this.dir(path, folders));
    }
    if (name === 'shell') {
      const { args, named } = yield* this.args(argList, f);
      const given = args[0] ?? named.get('pathname');
      if (given === undefined) throw new VbaError(449);
      const command = toText(deref(given), this.env.locale);
      const waited = Date.now();
      const answer = toNumber(yield { type: 'run', command }, this.env.locale);
      this.started += Date.now() - waited;
      if (answer > 0) return answer;
      const code = -answer || 70;
      const why = code === 70 ? 'не разрешён' : code === 53 ? 'не удался: программа не найдена или не запускается' : code === 429 ? 'возможен только в установленной программе' : 'невозможен: команда пустая или в ней скрытые знаки';
      throw new VbaError(code, `Запуск «${command.slice(0, 200)}» ${why}`);
    }
    if (name === 'mkdir') {
      const { args } = yield* this.args(argList, f);
      if (args[0] === undefined) throw new VbaError(449);
      const path = trimSep(toText(deref(args[0]), this.env.locale));
      yield* this.io((function* (): Io<void> {
        const code = yield { type: 'file', op: 'mkdir', path };
        if (code) throw new VbaError(Number(code), `Не удалось создать папку: ${path}`);
      })());
      return undefined;
    }
    if (FORBIDDEN.has(name)) {
      this.host.refused?.(fn.name);
      throw new VbaError(429, `«${fn.name}» запрещено: макросу недоступны файлы, программы и настройки компьютера`);
    }
    const host = this.host.global?.(name);
    if (host) {
      const { args, named } = yield* this.args(argList, f);
      return host(args, named);
    }
    const builtin = FUNCTIONS[name];
    if (builtin) {
      const { args, named } = yield* this.args(argList, f);
      // Объект в качестве аргумента функции языка даёт значение по умолчанию (кроме проверок типа).
      if (named.size) throw new VbaError(448, `«${fn.name}»: именованные аргументы функций языка не поддерживаются`);
      return builtin(args, this.env);
    }
    if (name in CONSTANTS && !argList.length) return CONSTANTS[name];
    if (statement) throw new VbaError(35, `Нет процедуры или функции «${fn.name}»`);
    if (!argList.length && !f.module.optionExplicit) {
      f.vars.set(name, { v: undefined, type: 'variant' });
      return undefined;
    }
    throw new VbaError(91, argList.length ? `Нет функции «${fn.name}»` : `Переменная «${fn.name}» не объявлена`);
  }

  /** Обращения к диску: каждый запрос отдаётся вызывающему, ожидание ответа не считается временем макроса. */
  private *io<T>(gen: Io<T>): Gen<T> {
    let step = gen.next();
    while (!step.done) {
      const waited = Date.now();
      const answer = (yield step.value) as number | string;
      this.started += Date.now() - waited;
      step = gen.next(answer);
    }
    return step.value;
  }

  /** `Dir(путь, атрибуты)`: точное имя или перечень по маске; следующие имена даёт `Dir()`. */
  private *dir(path: string, folders: boolean): Io<string> {
    this.found = null;
    if (!path) return '';
    const mask = /[^\\/]*$/.exec(path)![0];
    const pattern = /[*?]/.test(mask) || !mask;
    if (!pattern) {
      const code = yield { type: 'file', op: folders ? 'stat' : 'exists', path };
      if (code === 53) return '';
      if (code) throw new VbaError(Number(code), `Dir: нет доступа к ${path}`);
      return baseName(path);
    }
    const folder = path.slice(0, path.length - mask.length);
    if (!folder || /[*?]/.test(folder)) throw new VbaError(75, `Dir: нужен полный путь, маска только в имени файла: ${path}`);
    const { code, list } = yield* listFolder(trimSep(folder));
    if (code === 76) return '';
    if (code) throw new VbaError(code, `Dir: нет доступа к ${folder}`);
    this.found = list.filter((e) => (folders || !e.dir) && maskTest(mask)(e.name)).map((e) => e.name);
    return this.nextFound();
  }

  private nextFound(): string {
    const name = this.found!.shift();
    if (name === undefined) this.found = null;
    return name ?? '';
  }

  /** Действие, которое объект поручил вызывающему во время обращения к нему (сохранить, прочитать файл). */
  private *pending(): Gen<void> {
    const request = this.host.takeRequest?.();
    if (!request) return;
    const waited = Date.now();
    const code = toNumber(yield request, this.env.locale);
    this.started += Date.now() - waited;
    if (!code) return;
    if (request.type === 'file' && request.op === 'load') request.failed(code);
    this.fileError(code, request.type === 'save' || request.type === 'file' ? request.path : '');
  }

  private *callProc(target: { module: Module; proc: Procedure }, argList: Arg[], f: Frame): Gen {
    const cells: (Cell | undefined)[] = [];
    const named = new Map<string, Value>();
    for (const a of argList) {
      if (a.name) { named.set(low(a.name), a.value ? yield* this.value(a.value, f) : undefined); continue; }
      if (!a.value) { cells.push(undefined); continue; }
      // Простая переменная передаётся по ссылке.
      const ref = a.value.k === 'name' ? this.lookup(a.value.name, f) : undefined;
      cells.push(ref && !ref.constant ? ref : { v: yield* this.value(a.value, f), type: 'variant' });
    }
    return yield* this.invoke(target.module, target.proc, cells, named);
  }

  /** `Application.InputBox(Prompt, Title, Default, …, Type)`: отмена даёт False, Type 8 диапазон, 1 число. */
  private *applicationInputBox(argList: Arg[], f: Frame): Gen {
    const { args, named } = yield* this.args(argList, f);
    const pick = (i: number, name: string): Value => args[i] ?? named.get(name);
    const text = (v: Value, def = '') => (v === undefined ? def : toText(deref(v), this.env.locale));
    const type = toNumber(deref(pick(7, 'type') ?? 2), this.env.locale);
    const waited = Date.now();
    const answer = yield { type: 'inputbox', prompt: text(pick(0, 'prompt')), title: text(pick(1, 'title'), 'ENS-Table'), value: text(pick(2, 'default')) };
    this.started += Date.now() - waited;
    const entered = answer === undefined || answer === null ? '' : toText(answer as Value, this.env.locale);
    if (entered === '') return false;
    if (type & 8) {
      const range = this.host.evaluate?.(entered.replace(/^=/, ''));
      if (!(range instanceof VbaObject)) throw new VbaError(424, `«${entered}» не адрес диапазона`);
      return range;
    }
    if (type & 1) return toNumber(entered, this.env.locale);
    return entered;
  }

  private *dialog(kind: 'msgbox' | 'inputbox', argList: Arg[], f: Frame): Gen {
    const { args, named } = yield* this.args(argList, f);
    const pick = (i: number, name: string): Value => args[i] ?? named.get(name);
    const text = (v: Value, def = '') => (v === undefined ? def : toText(deref(v), this.env.locale));
    const waited = Date.now();
    let answer: Value;
    if (kind === 'msgbox') {
      answer = yield { type: 'msgbox', text: text(pick(0, 'prompt')), buttons: toNumber(deref(pick(1, 'buttons') ?? 0), this.env.locale), title: text(pick(2, 'title'), 'ENS-Table') };
    } else {
      answer = yield { type: 'inputbox', prompt: text(pick(0, 'prompt')), title: text(pick(1, 'title'), 'ENS-Table'), value: text(pick(2, 'default')) };
    }
    // Время, пока пользователь читает окно, в лимит не входит.
    this.started += Date.now() - waited;
    return kind === 'msgbox' ? toNumber(answer ?? 1, this.env.locale) : text(answer);
  }
}

function at<T extends VbaStop>(e: T, line: number): T { e.line = line; return e; }

/** Местное время числом Excel. */
export function localNow(): number {
  const d = new Date();
  return partsToSerial(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
}

/** Для тестов и простых случаев: выполнить до конца, отвечая на диалоги функцией. */
export function drive(gen: Generator<Request, Value, Value>, answer: (r: Request) => Value = () => 1): Value {
  let step = gen.next();
  while (!step.done) step = gen.next(step.value.type === 'pause' ? undefined : answer(step.value));
  return step.value;
}

export { VbaDate };
