// SPDX-License-Identifier: AGPL-3.0-or-later
// Разбор VBA в дерево (ADR-039, этап 2.1). Подмножество MS-VBAL, нужное офисным макросам.
// Код не выполняется; ошибка разбора содержит номер строки.
import type { Arg, CaseClause, Expr, Module, Param, Procedure, Stmt, VarDecl } from './ast.ts';
import { tokenize, VbaSyntaxError, type Token } from './lexer.ts';

const BLOCK_END = new Set(['end', 'else', 'elseif', 'next', 'loop', 'case', 'wend']);

class Parser {
  toks: Token[];
  pos = 0;
  /** `Attribute имя.VB_…` внутри процедуры (так Excel хранит сочетания клавиш и описания). */
  private attrs: { key: string; value: string }[] = [];
  constructor(source: string) { this.toks = tokenize(source); }

  get tok(): Token { return this.toks[this.pos]; }
  peek(n = 1): Token { return this.toks[Math.min(this.pos + n, this.toks.length - 1)]; }
  next(): Token { return this.toks[this.pos++]; }
  err(msg: string): never { throw new VbaSyntaxError(msg, this.tok.line); }

  /** Ключевое слово (регистр не важен). */
  isKw(word: string, n = 0): boolean {
    const t = n ? this.peek(n) : this.tok;
    return t.kind === 'id' && !t.bracket && t.text.toLowerCase() === word;
  }
  isOp(op: string, n = 0): boolean {
    const t = n ? this.peek(n) : this.tok;
    return t.kind === 'op' && t.text === op;
  }
  eatKw(word: string): boolean { if (this.isKw(word)) { this.pos++; return true; } return false; }
  eatOp(op: string): boolean { if (this.isOp(op)) { this.pos++; return true; } return false; }
  kw(word: string): void { if (!this.eatKw(word)) this.err(`ожидалось «${word}», а встречено «${this.tok.text || 'конец строки'}»`); }
  op(o: string): void { if (!this.eatOp(o)) this.err(`ожидалось «${o}», а встречено «${this.tok.text || 'конец строки'}»`); }
  ident(): string { if (this.tok.kind !== 'id') this.err(`ожидалось имя, а встречено «${this.tok.text || 'конец строки'}»`); return this.next().text; }
  atEnd(): boolean { return this.tok.kind === 'eol' || this.tok.kind === 'eof' || this.isOp(':'); }
  skipEol(): void { while (this.tok.kind === 'eol' || this.isOp(':')) this.pos++; }
  skipLine(): void { while (this.tok.kind !== 'eol' && this.tok.kind !== 'eof') this.pos++; }
  endOfStatement(): void { if (!this.atEnd()) this.err(`лишнее после оператора: «${this.tok.text}»`); }

  // ---------- модуль ----------

  module(name: string): Module {
    const m: Module = { name, optionExplicit: false, optionBase: 0, optionCompareText: false, decls: [], enums: [], types: [], procedures: [], declares: [] };
    this.skipEol();
    while (this.tok.kind !== 'eof') {
      this.moduleItem(m);
      this.skipEol();
    }
    return m;
  }

  private moduleItem(m: Module): void {
    if (this.isKw('attribute')) { this.skipLine(); return; }
    if (this.eatKw('option')) {
      if (this.eatKw('explicit')) m.optionExplicit = true;
      else if (this.eatKw('base')) m.optionBase = this.next().value === 1 ? 1 : 0;
      else if (this.eatKw('compare')) m.optionCompareText = this.next().text.toLowerCase() === 'text';
      else this.skipLine();
      return;
    }
    let isPrivate = false;
    let isStatic = false;
    let declared = false;
    for (;;) {
      if (this.eatKw('public') || this.eatKw('global') || this.eatKw('friend')) declared = true;
      else if (this.eatKw('private')) { isPrivate = true; declared = true; }
      else if (this.eatKw('static')) isStatic = true;
      else break;
    }
    if (this.isKw('declare')) { m.declares.push(this.declareLine()); return; }
    if (this.isKw('sub') || this.isKw('function') || this.isKw('property')) { m.procedures.push(this.procedure(isPrivate, isStatic)); return; }
    if (this.eatKw('type')) { this.typeDecl(m); return; }
    if (this.eatKw('enum')) { this.enumDecl(m); return; }
    const line = this.tok.line;
    if (this.eatKw('const')) { m.decls.push(this.constDecl(line)); return; }
    if (this.eatKw('dim') || declared || isStatic) { m.decls.push({ k: 'dim', scope: 'dim', vars: this.varList(), line }); return; }
    this.err(`вне процедуры допустимы только объявления, а встречено «${this.tok.text}»`);
  }

  /** `Type Имя … End Type`: поля как в `Dim`. */
  private typeDecl(m: Module): void {
    const name = this.ident();
    const fields: VarDecl[] = [];
    for (;;) {
      this.skipEol();
      if (this.eatKw('end')) { this.kw('type'); break; }
      fields.push(...this.varList());
    }
    m.types.push({ name, fields });
  }

  /** `Enum Имя … End Enum`: участники становятся константами, без значения это предыдущий плюс один. */
  private enumDecl(m: Module): void {
    m.enums.push(this.ident());
    const items: { name: string; type?: string; value: Expr }[] = [];
    let previous = '';
    for (;;) {
      this.skipEol();
      const line = this.tok.line;
      if (this.eatKw('end')) { this.kw('enum'); break; }
      const name = this.ident();
      const value: Expr = this.eatOp('=') ? this.expr()
        : previous ? { k: 'bin', op: '+', a: { k: 'name', name: previous, line }, b: { k: 'num', v: 1, line }, line }
          : { k: 'num', v: 0, line };
      items.push({ name, type: 'Long', value });
      previous = name;
    }
    m.decls.push({ k: 'constdecl', items, line: this.tok.line });
  }

  private declareLine(): { name: string; line: number } {
    const line = this.tok.line;
    this.kw('declare');
    this.eatKw('ptrsafe');
    if (!this.eatKw('sub')) this.kw('function');
    const name = this.ident();
    this.skipLine();
    return { name, line };
  }

  private typeName(): string {
    let t = this.ident();
    while (this.eatOp('.')) t += `.${this.ident()}`;
    if (this.eatOp('*')) this.expr(); // String * 10
    // Перечисления Excel и VBA (VbMsgBoxResult, XlCalculation, MsoTriState) это числа Long, а не объекты.
    if (/^(vb|xl|mso)[a-z0-9]+$/i.test(t)) return 'Long';
    return t;
  }

  private params(): Param[] {
    const out: Param[] = [];
    this.op('(');
    while (!this.eatOp(')')) {
      const p: Param = { name: '', byVal: false, optional: false, paramArray: false, isArray: false };
      for (;;) {
        if (this.eatKw('optional')) p.optional = true;
        else if (this.eatKw('byval')) p.byVal = true;
        else if (this.eatKw('byref')) p.byVal = false;
        else if (this.eatKw('paramarray')) p.paramArray = true;
        else break;
      }
      const t = this.tok;
      p.name = this.ident();
      if (t.suffix) p.type = SUFFIX[t.suffix];
      if (this.eatOp('(')) { this.op(')'); p.isArray = true; }
      if (this.eatKw('as')) p.type = this.typeName();
      if (this.eatOp('=')) p.def = this.expr();
      out.push(p);
      if (!this.eatOp(',')) { this.op(')'); break; }
    }
    return out;
  }

  private procedure(isPrivate: boolean, isStatic: boolean): Procedure {
    const line = this.tok.line;
    let kind: Procedure['kind'];
    let endWord: string;
    if (this.eatKw('sub')) { kind = 'sub'; endWord = 'sub'; }
    else if (this.eatKw('function')) { kind = 'function'; endWord = 'function'; }
    else {
      this.kw('property');
      endWord = 'property';
      if (this.eatKw('get')) kind = 'property-get';
      else if (this.eatKw('let')) kind = 'property-let';
      else { this.kw('set'); kind = 'property-set'; }
    }
    const nameTok = this.tok;
    const name = this.ident();
    const params = this.isOp('(') ? this.params() : [];
    let returnType = nameTok.suffix ? SUFFIX[nameTok.suffix] : undefined;
    if (this.eatKw('as')) { returnType = this.typeName(); if (this.eatOp('(')) this.op(')'); }
    this.endOfStatement();
    this.attrs = [];
    const body = this.block();
    if (!this.isKw('end') || !this.isKw(endWord, 1)) this.err(`процедура «${name}» не закрыта «End ${endWord}»`);
    this.pos += 2;
    const invoke = this.attrs.find((a) => a.key === 'vb_invoke_func')?.value;
    const hotkey = invoke && /^\p{L}/u.test(invoke) ? invoke[0] : undefined;
    const description = this.attrs.find((a) => a.key === 'vb_description')?.value;
    return { kind, name, params, returnType, isPrivate, isStatic, body, line, hotkey, description };
  }

  private varList(): VarDecl[] {
    const out: VarDecl[] = [];
    do {
      this.eatKw('withevents');
      const t = this.tok;
      const v: VarDecl = { name: this.ident(), isNew: false, line: t.line };
      if (t.suffix) v.type = SUFFIX[t.suffix];
      if (this.eatOp('(')) {
        v.dims = [];
        while (!this.eatOp(')')) {
          let low: Expr | null = null;
          let high = this.expr();
          if (this.eatKw('to')) { low = high; high = this.expr(); }
          v.dims.push({ low, high });
          if (!this.eatOp(',')) { this.op(')'); break; }
        }
      }
      if (this.eatKw('as')) {
        v.isNew = this.eatKw('new');
        v.type = this.typeName();
      }
      out.push(v);
    } while (this.eatOp(','));
    return out;
  }

  private constDecl(line: number): Stmt {
    const items: { name: string; type?: string; value: Expr }[] = [];
    do {
      const name = this.ident();
      const type = this.eatKw('as') ? this.typeName() : undefined;
      this.op('=');
      items.push({ name, type, value: this.expr() });
    } while (this.eatOp(','));
    return { k: 'constdecl', items, line };
  }

  // ---------- операторы ----------

  /** Тело блока: до End/Else/Next/Loop/Case/Wend (их разбирает вызывающий). */
  block(): Stmt[] {
    const out: Stmt[] = [];
    for (;;) {
      this.skipEol();
      const t = this.tok;
      if (t.kind === 'eof') return out;
      if (this.isKw('attribute') && this.peek().kind === 'id' && (this.pos === 0 || this.toks[this.pos - 1].kind === 'eol')) {
        this.attribute();
        continue;
      }
      if (t.kind === 'id' && !t.bracket && BLOCK_END.has(t.text.toLowerCase()) && !this.isOp(':', 1) && !this.isOp('=', 1)) {
        // «End» без продолжения это оператор завершения программы, а не конец блока.
        if (t.text.toLowerCase() === 'end' && (this.peek().kind === 'eol' || this.peek().kind === 'eof')) {
          this.pos++;
          out.push({ k: 'end', line: t.line });
          continue;
        }
        return out;
      }
      // Метка: «Имя:» в начале строки или номер строки.
      const lineStart = this.pos === 0 || this.toks[this.pos - 1].kind === 'eol';
      if (lineStart && t.kind === 'num') { this.pos++; out.push({ k: 'label', name: t.text, line: t.line }); this.eatOp(':'); continue; }
      if (lineStart && t.kind === 'id' && this.isOp(':', 1) && !['else', 'do', 'loop'].includes(t.text.toLowerCase())) {
        this.pos += 2;
        out.push({ k: 'label', name: t.text, line: t.line });
        continue;
      }
      out.push(this.statement());
    }
  }

  /** `Attribute Proc.VB_ProcData.VB_Invoke_Func = "q\n14"`: не оператор, а служебная строка. */
  private attribute(): void {
    this.pos++;
    const names: string[] = [];
    while (this.tok.kind === 'id') { names.push(this.next().text); if (!this.eatOp('.')) break; }
    if (this.eatOp('=') && this.tok.kind === 'str') this.attrs.push({ key: names[names.length - 1].toLowerCase(), value: this.tok.text });
    this.skipLine();
  }

  statement(): Stmt {
    const line = this.tok.line;
    if (this.eatKw('dim')) return { k: 'dim', scope: 'dim', vars: this.varList(), line };
    if (this.eatKw('static')) return { k: 'dim', scope: 'static', vars: this.varList(), line };
    if (this.eatKw('const')) return this.constDecl(line);
    if (this.eatKw('redim')) { const preserve = this.eatKw('preserve'); return { k: 'redim', preserve, vars: this.varList(), line }; }
    if (this.eatKw('if')) return this.ifStmt(line);
    if (this.eatKw('for')) return this.forStmt(line);
    if (this.eatKw('do')) return this.doStmt(line);
    if (this.eatKw('while')) {
      const cond = this.expr();
      const body = this.block();
      this.kw('wend');
      return { k: 'do', cond, until: false, post: false, body, line };
    }
    if (this.eatKw('select')) return this.selectStmt(line);
    if (this.eatKw('with')) {
      const obj = this.expr();
      const body = this.block();
      this.kw('end'); this.kw('with');
      return { k: 'with', obj, body, line };
    }
    if (this.eatKw('goto')) return { k: 'goto', label: this.labelName(), line };
    if (this.eatKw('on')) return this.onError(line);
    if (this.eatKw('resume')) {
      if (this.eatKw('next')) return { k: 'resume', next: true, line };
      if (this.atEnd()) return { k: 'resume', next: false, line };
      const label = this.labelName();
      return label === '0' ? { k: 'resume', next: false, line } : { k: 'resume', next: false, label, line };
    }
    if (this.eatKw('exit')) {
      const w = this.ident().toLowerCase();
      if (w !== 'for' && w !== 'do' && w !== 'sub' && w !== 'function' && w !== 'property') this.err(`неизвестный Exit ${w}`);
      return { k: 'exit', what: w, line };
    }
    if (this.isKw('debug') && this.isOp('.', 1) && this.isKw('print', 2)) { this.pos += 3; return this.printStmt(line); }
    if (this.eatKw('erase')) {
      const names = [this.expr()];
      while (this.eatOp(',')) names.push(this.expr());
      return { k: 'erase', names, line };
    }
    const file = this.fileStatement(line);
    if (file) return file;
    // Прочие файловые операторы и то, что не исполняется.
    for (const w of ['open', 'close', 'print', 'write', 'input', 'line', 'put', 'get', 'seek', 'lset', 'rset', 'mid', 'name', 'raiseevent', 'gosub', 'return', 'stop']) {
      if (this.isKw(w) && !this.isOp('=', 1) && !this.isOp('.', 1) && !(this.isOp('(', 1) && !this.peek().space && w !== 'mid')) {
        if (w === 'name' && !/^[\p{L}"]/u.test(this.peek().text)) continue;
        this.skipLine();
        return { k: 'unsupported', what: w[0].toUpperCase() + w.slice(1), line };
      }
    }
    return this.assignOrCall(line);
  }

  /** Текстовые файлы: Open, Close, Print #, Write #, Line Input #, Input #. */
  private fileStatement(line: number): Stmt | null {
    if (this.isKw('open') && !this.isOp('=', 1) && !this.isOp('.', 1) && !this.isOp('(', 1)) {
      this.pos++;
      const path = this.expr();
      this.kw('for');
      const word = this.ident().toLowerCase();
      if (word !== 'input' && word !== 'output' && word !== 'append') { this.skipLine(); return { k: 'unsupported', what: `Open For ${word}`, line }; }
      while (!this.isKw('as') && !this.atEnd()) this.pos++;
      this.kw('as');
      this.eatOp('#');
      const num = this.expr();
      this.skipLine();
      return { k: 'fopen', path, mode: word, num, line };
    }
    if (this.isKw('close') && (this.peek().kind === 'eol' || this.peek().kind === 'eof' || this.isOp('#', 1) || this.peek().kind === 'num')) {
      this.pos++;
      const nums: Expr[] = [];
      while (!this.atEnd()) { this.eatOp('#'); nums.push(this.expr()); if (!this.eatOp(',')) break; }
      return { k: 'fclose', nums, line };
    }
    if ((this.isKw('print') || this.isKw('write')) && this.isOp('#', 1)) {
      const write = this.next().text.toLowerCase() === 'write';
      this.pos++;
      const num = this.expr();
      if (!this.eatOp(',')) this.err('после номера файла ожидалась запятая');
      const items = (this.printStmt(line) as Extract<Stmt, { k: 'print' }>).items;
      return { k: 'fprint', num, items, write, line };
    }
    const wholeLine = this.isKw('line') && this.isKw('input', 1);
    if (wholeLine || (this.isKw('input') && this.isOp('#', 1))) {
      this.pos += wholeLine ? 2 : 1;
      this.op('#');
      const num = this.expr();
      this.op(',');
      const vars = [this.expr()];
      while (this.eatOp(',')) vars.push(this.expr());
      return { k: 'finput', num, vars, wholeLine, line };
    }
    return null;
  }

  private labelName(): string { return this.tok.kind === 'num' ? this.next().text : this.ident(); }

  private onError(line: number): Stmt {
    this.eatKw('local'); // устаревшее `On Local Error`, смысл тот же
    this.kw('error');
    if (this.eatKw('resume')) { this.kw('next'); return { k: 'onerror', mode: 'resume_next', line }; }
    this.kw('goto');
    const minus = this.eatOp('-');
    const label = this.labelName();
    if (label === '0' || (minus && label === '1')) return { k: 'onerror', mode: 'off', line };
    return { k: 'onerror', mode: 'goto', label, line };
  }

  private printStmt(line: number): Stmt {
    const items: { x: Expr | null; sep: ';' | ',' | '' }[] = [];
    while (!this.atEnd()) {
      const x = this.isOp(';') || this.isOp(',') ? null : this.expr();
      const sep = this.eatOp(';') ? ';' : this.eatOp(',') ? ',' : '';
      items.push({ x, sep });
      if (!sep) break;
    }
    return { k: 'print', items, line };
  }

  private ifStmt(line: number): Stmt {
    const cond = this.expr();
    this.kw('then');
    if (this.tok.kind !== 'eol' && this.tok.kind !== 'eof') return this.singleLineIf(cond, line);
    const branches = [{ cond, body: this.block() }];
    let elseBody: Stmt[] | null = null;
    for (;;) {
      if (this.eatKw('elseif')) {
        const c = this.expr();
        this.kw('then');
        branches.push({ cond: c, body: this.block() });
      } else if (this.eatKw('else')) {
        if (this.eatKw('if')) { const c = this.expr(); this.kw('then'); branches.push({ cond: c, body: this.block() }); }
        else elseBody = this.block();
      } else break;
    }
    this.kw('end'); this.kw('if');
    return { k: 'if', branches, elseBody, line };
  }

  /** «If x Then a: b Else c» на одной строке. */
  private singleLineIf(cond: Expr, line: number): Stmt {
    const part = (): Stmt[] => {
      const out: Stmt[] = [];
      while (this.tok.kind !== 'eol' && this.tok.kind !== 'eof' && !this.isKw('else')) {
        if (this.eatOp(':')) continue;
        if (this.tok.kind === 'num') { out.push({ k: 'goto', label: this.next().text, line }); continue; }
        if (this.isKw('end') && !this.isKw('if', 1) && !this.isKw('sub', 1)) { this.pos++; out.push({ k: 'end', line }); continue; }
        out.push(this.statement());
      }
      return out;
    };
    const body = part();
    const elseBody = this.eatKw('else') ? part() : null;
    return { k: 'if', branches: [{ cond, body }], elseBody, line };
  }

  private forStmt(line: number): Stmt {
    if (this.eatKw('each')) {
      const v = this.postfix();
      this.kw('in');
      const coll = this.expr();
      const body = this.block();
      this.closeNext();
      return { k: 'foreach', v, coll, body, line };
    }
    const v = this.postfix();
    this.op('=');
    const from = this.expr();
    this.kw('to');
    const to = this.expr();
    const step = this.eatKw('step') ? this.expr() : null;
    const body = this.block();
    this.closeNext();
    return { k: 'for', v, from, to, step, body, line };
  }

  /** «Next», «Next i» и «Next j, i» (вторую переменную забирает внешний цикл). */
  private pendingNext = 0;
  private closeNext(): void {
    if (this.pendingNext) { this.pendingNext--; return; }
    this.kw('next');
    if (this.tok.kind === 'id') {
      this.next();
      while (this.eatOp(',')) { this.ident(); this.pendingNext++; }
    }
  }

  private doStmt(line: number): Stmt {
    let cond: Expr | null = null;
    let until = false;
    let post = false;
    if (this.eatKw('while')) cond = this.expr();
    else if (this.eatKw('until')) { until = true; cond = this.expr(); }
    const body = this.block();
    this.kw('loop');
    if (!cond) {
      if (this.eatKw('while')) { cond = this.expr(); post = true; }
      else if (this.eatKw('until')) { cond = this.expr(); until = true; post = true; }
    }
    return { k: 'do', cond, until, post, body, line };
  }

  private selectStmt(line: number): Stmt {
    this.kw('case');
    const subject = this.expr();
    const cases: { clauses: CaseClause[]; body: Stmt[] }[] = [];
    let elseBody: Stmt[] | null = null;
    this.skipEol();
    while (this.eatKw('case')) {
      if (this.eatKw('else')) { elseBody = this.block(); continue; }
      const clauses: CaseClause[] = [];
      do {
        if (this.eatKw('is')) {
          const op = this.next().text;
          if (!['=', '<>', '<', '>', '<=', '>='].includes(op)) this.err('после «Is» ожидалось сравнение');
          clauses.push({ kind: 'is', op, a: this.expr() });
        } else {
          const a = this.expr();
          if (this.eatKw('to')) clauses.push({ kind: 'range', a, b: this.expr() });
          else clauses.push({ kind: 'value', a });
        }
      } while (this.eatOp(','));
      cases.push({ clauses, body: this.block() });
    }
    this.kw('end'); this.kw('select');
    return { k: 'select', subject, cases, elseBody, line };
  }

  private assignOrCall(line: number): Stmt {
    const isSet = this.isKw('set') && !this.isOp('=', 1);
    const isLet = this.isKw('let') && !this.isOp('=', 1);
    if (isSet || isLet) this.pos++;
    const isCall = !isSet && !isLet && this.isKw('call');
    if (isCall) this.pos++;

    const start = this.pos;
    let spacedParen = -1;
    const target = this.postfix((at) => { spacedParen = at; });
    if (!isCall && this.eatOp('=')) return { k: 'assign', target, value: this.expr(), set: isSet, line };
    if (isSet || isLet) this.err('после Set/Let ожидалось присваивание');
    if (isCall) {
      // Call f(a, b): аргументы уже в скобках.
      if (target.k === 'call') return { k: 'callstmt', call: target.fn, args: target.args, line };
      return { k: 'callstmt', call: target, args: [], line };
    }
    // «MsgBox (a) & b»: скобка после пробела начинает первый аргумент, а не вызов.
    if (spacedParen >= 0 && !this.atEnd() && !this.isKw('else')) {
      this.pos = start;
      const head = this.postfix(undefined, spacedParen);
      return { k: 'callstmt', call: head, args: this.argList(null), line };
    }
    if (this.atEnd() || this.isKw('else')) {
      if (target.k === 'call') return { k: 'callstmt', call: target.fn, args: target.args, line };
      return { k: 'callstmt', call: target, args: [], line };
    }
    return { k: 'callstmt', call: target, args: this.argList(null), line };
  }

  /** Аргументы через запятую, с пропусками и именами `Name:=value`. close === ')' — до скобки. */
  private argList(close: ')' | null): Arg[] {
    const out: Arg[] = [];
    const done = () => (close ? this.isOp(close) : this.atEnd() || this.isKw('else'));
    if (done()) return out;
    for (;;) {
      if (this.isOp(',') || done()) out.push({ value: null });
      else if (this.tok.kind === 'id' && this.isOp(':=', 1)) {
        const name = this.next().text;
        this.pos++;
        out.push({ name, value: this.expr() });
      } else {
        this.eatKw('byval');
        out.push({ value: this.expr() });
      }
      if (!this.eatOp(',')) return out;
    }
  }

  // ---------- выражения ----------

  expr(): Expr { return this.binary(0); }

  private binary(level: number): Expr {
    // Уровни от слабого к сильному.
    const LEVELS: string[][] = [['imp'], ['eqv'], ['xor'], ['or'], ['and']];
    if (level < LEVELS.length) {
      let a = this.binary(level + 1);
      while (LEVELS[level].some((w) => this.isKw(w))) {
        const t = this.next();
        a = { k: 'bin', op: t.text.toLowerCase(), a, b: this.binary(level + 1), line: t.line };
      }
      return a;
    }
    return this.notExpr();
  }

  private notExpr(): Expr {
    if (this.isKw('not')) {
      const t = this.next();
      return { k: 'un', op: 'not', x: this.notExpr(), line: t.line };
    }
    return this.comparison();
  }

  private comparison(): Expr {
    let a = this.concat();
    for (;;) {
      const t = this.tok;
      const isCmp = (t.kind === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.text)) || this.isKw('like') || this.isKw('is');
      if (!isCmp) return a;
      this.pos++;
      a = { k: 'bin', op: t.text.toLowerCase(), a, b: this.concat(), line: t.line };
    }
  }

  private concat(): Expr {
    let a = this.additive();
    while (this.isOp('&')) { const t = this.next(); a = { k: 'bin', op: '&', a, b: this.additive(), line: t.line }; }
    return a;
  }

  private additive(): Expr {
    let a = this.modExpr();
    while (this.isOp('+') || this.isOp('-')) { const t = this.next(); a = { k: 'bin', op: t.text, a, b: this.modExpr(), line: t.line }; }
    return a;
  }

  private modExpr(): Expr {
    let a = this.intDiv();
    while (this.isKw('mod')) { const t = this.next(); a = { k: 'bin', op: 'mod', a, b: this.intDiv(), line: t.line }; }
    return a;
  }

  private intDiv(): Expr {
    let a = this.term();
    while (this.isOp('\\')) { const t = this.next(); a = { k: 'bin', op: '\\', a, b: this.term(), line: t.line }; }
    return a;
  }

  private term(): Expr {
    let a = this.unary();
    while (this.isOp('*') || this.isOp('/')) { const t = this.next(); a = { k: 'bin', op: t.text, a, b: this.unary(), line: t.line }; }
    return a;
  }

  private unary(): Expr {
    if (this.isOp('-') || this.isOp('+')) {
      const t = this.next();
      return { k: 'un', op: t.text as '-' | '+', x: this.unary(), line: t.line };
    }
    return this.power();
  }

  /** «^» сильнее унарного минуса слева: -2 ^ 2 = -4. */
  private power(): Expr {
    let a = this.postfix();
    while (this.isOp('^')) {
      const t = this.next();
      const minus = this.isOp('-') ? this.next() : null;
      let b = this.postfix();
      if (minus) b = { k: 'un', op: '-', x: b, line: minus.line };
      a = { k: 'bin', op: '^', a, b, line: t.line };
    }
    return a;
  }

  /** Первичное выражение с цепочкой .имя, !имя и (аргументы). */
  private postfix(onSpacedParen?: (tokenIndex: number) => void, stopAt = -1): Expr {
    let e = this.primary();
    for (;;) {
      if (this.pos === stopAt) return e;
      if ((this.isOp('.') || this.isOp('!')) && this.peek().kind === 'id') {
        // «a .b» внутри With это отдельный аргумент, а не член «a».
        if (this.tok.space && !this.peek().space) return e;
        const bang = this.next().text === '!';
        const t = this.next();
        e = { k: 'member', obj: e, name: t.text, bang, line: t.line };
      } else if (this.isOp('(')) {
        if (this.tok.space && onSpacedParen) onSpacedParen(this.pos);
        const t = this.next();
        const args = this.argList(')');
        this.op(')');
        e = { k: 'call', fn: e, args, line: t.line };
      } else return e;
    }
  }

  private primary(): Expr {
    const t = this.tok;
    const line = t.line;
    if (t.kind === 'num') { this.pos++; return { k: 'num', v: t.value!, line }; }
    if (t.kind === 'str') { this.pos++; return { k: 'str', v: t.text, line }; }
    if (t.kind === 'date') { this.pos++; return { k: 'date', v: t.text, line }; }
    if (this.eatOp('(')) { const e = this.expr(); this.op(')'); return { k: 'bin', op: 'paren', a: e, b: e, line }; }
    if ((this.isOp('.') || this.isOp('!')) && this.peek().kind === 'id') {
      const bang = this.next().text === '!';
      return { k: 'member', obj: null, name: this.next().text, bang, line };
    }
    if (t.kind !== 'id') this.err(`ожидалось выражение, а встречено «${t.text || 'конец строки'}»`);
    this.pos++;
    if (t.bracket) return { k: 'evaluate', text: t.text, line };
    const low = t.text.toLowerCase();
    if (low === 'true' || low === 'false') return { k: 'bool', v: low === 'true', line };
    if (low === 'nothing' || low === 'empty' || low === 'null') return { k: 'const', v: low, line };
    if (low === 'new') return { k: 'new', type: this.typeName(), line };
    if (low === 'typeof') {
      const x = this.postfix();
      this.kw('is');
      return { k: 'typeof', x, type: this.typeName(), line };
    }
    return { k: 'name', name: t.text, line };
  }
}

const SUFFIX: Record<string, string> = { $: 'String', '%': 'Integer', '&': 'Long', '!': 'Single', '#': 'Double', '@': 'Currency' };

/** Разобрать модуль. Бросает VbaSyntaxError с номером строки. */
export function parseModule(source: string, name = 'Module1'): Module {
  return new Parser(source).module(name);
}

/** Разобрать одно выражение (для тестов и окна проверки). */
export function parseExpression(source: string): Expr {
  const p = new Parser(source);
  const e = p.expr();
  p.skipEol();
  if (p.tok.kind !== 'eof') p.err(`лишнее после выражения: «${p.tok.text}»`);
  return e;
}
