// SPDX-License-Identifier: AGPL-3.0-or-later
// Дерево процедуры превращается в плоский список инструкций с переходами (ADR-039, этап 2.2):
// так `On Error`, `Resume`, `GoTo` и пошаговое исполнение получаются простыми.
import type { CaseClause, Expr, Stmt } from './ast.ts';
import { VbaError } from './values.ts';

export type Op =
  | { op: 'exec'; s: Stmt }
  | { op: 'jmp'; to: number }
  | { op: 'jf'; cond: Expr; to: number; unless: boolean }
  | { op: 'forinit'; id: number; s: Extract<Stmt, { k: 'for' }>; end: number }
  | { op: 'fornext'; id: number; s: Extract<Stmt, { k: 'for' }>; body: number }
  | { op: 'eachinit'; id: number; v: Expr; coll: Expr; end: number }
  | { op: 'eachnext'; id: number; v: Expr; body: number }
  | { op: 'select'; id: number; subject: Expr }
  | { op: 'case'; id: number; clauses: CaseClause[]; next: number }
  | { op: 'withpush'; obj: Expr }
  | { op: 'withpop' }
  | { op: 'goto'; label: string; to: number }
  | { op: 'onerror'; mode: 'goto' | 'resume_next' | 'off'; label?: string; to: number }
  | { op: 'resume'; next: boolean; label?: string; to: number }
  | { op: 'ret' };

export type Instr = Op & {
  line: number;
  /** Начало оператора, которому принадлежит инструкция, и первая инструкция после него (для Resume). */
  start: number;
  after: number;
  /** Глубина With: после переходов лишнее снимается со стека. */
  withDepth: number;
};

export function compileBody(body: Stmt[]): Instr[] {
  const code: Instr[] = [];
  const labels = new Map<string, number>();
  const fixups: { i: Instr & { to: number; label?: string }; line: number }[] = [];
  const loops: { kind: 'for' | 'do'; exits: (Instr & { to: number })[] }[] = [];
  const exits: (Instr & { to: number })[] = [];
  let ids = 0;
  let withDepth = 0;

  const emit = (op: Op, line: number): Instr => {
    const i = { ...op, line, start: -1, after: -1, withDepth } as Instr;
    code.push(i);
    return i;
  };

  const stmts = (list: Stmt[]) => {
    for (const s of list) {
      const from = code.length;
      stmt(s);
      for (let k = from; k < code.length; k++) if (code[k].start < 0) { code[k].start = from; code[k].after = code.length; }
    }
  };

  const stmt = (s: Stmt): void => {
    switch (s.k) {
      case 'label':
        if (labels.has(s.name.toLowerCase())) throw new VbaError(5, `Метка «${s.name}» повторяется`);
        labels.set(s.name.toLowerCase(), code.length);
        return;
      case 'if': {
        const ends: (Instr & { to: number })[] = [];
        for (const b of s.branches) {
          const jf = emit({ op: 'jf', cond: b.cond, to: -1, unless: false }, b.cond.line) as Instr & { to: number };
          stmts(b.body);
          ends.push(emit({ op: 'jmp', to: -1 }, s.line) as Instr & { to: number });
          jf.to = code.length;
        }
        if (s.elseBody) stmts(s.elseBody);
        for (const j of ends) j.to = code.length;
        return;
      }
      case 'for': {
        const id = ids++;
        const init = emit({ op: 'forinit', id, s, end: -1 }, s.line) as Instr & { end: number };
        const body = code.length;
        const loop = { kind: 'for' as const, exits: [] as (Instr & { to: number })[] };
        loops.push(loop);
        stmts(s.body);
        loops.pop();
        emit({ op: 'fornext', id, s, body }, s.line);
        init.end = code.length;
        for (const e of loop.exits) e.to = code.length;
        return;
      }
      case 'foreach': {
        const id = ids++;
        const init = emit({ op: 'eachinit', id, v: s.v, coll: s.coll, end: -1 }, s.line) as Instr & { end: number };
        const body = code.length;
        const loop = { kind: 'for' as const, exits: [] as (Instr & { to: number })[] };
        loops.push(loop);
        stmts(s.body);
        loops.pop();
        emit({ op: 'eachnext', id, v: s.v, body }, s.line);
        init.end = code.length;
        for (const e of loop.exits) e.to = code.length;
        return;
      }
      case 'do': {
        const loop = { kind: 'do' as const, exits: [] as (Instr & { to: number })[] };
        const top = code.length;
        let jf: (Instr & { to: number }) | null = null;
        if (s.cond && !s.post) jf = emit({ op: 'jf', cond: s.cond, to: -1, unless: s.until }, s.line) as Instr & { to: number };
        loops.push(loop);
        stmts(s.body);
        loops.pop();
        if (s.cond && s.post) {
          // Повтор, пока условие «да» (Loop While) или «нет» (Loop Until).
          emit({ op: 'jf', cond: s.cond, to: top, unless: !s.until }, s.line);
        } else emit({ op: 'jmp', to: top }, s.line);
        if (jf) jf.to = code.length;
        for (const e of loop.exits) e.to = code.length;
        return;
      }
      case 'select': {
        const id = ids++;
        emit({ op: 'select', id, subject: s.subject }, s.line);
        const ends: (Instr & { to: number })[] = [];
        for (const c of s.cases) {
          const test = emit({ op: 'case', id, clauses: c.clauses, next: -1 }, s.line) as Instr & { next: number };
          stmts(c.body);
          ends.push(emit({ op: 'jmp', to: -1 }, s.line) as Instr & { to: number });
          test.next = code.length;
        }
        if (s.elseBody) stmts(s.elseBody);
        for (const j of ends) j.to = code.length;
        return;
      }
      case 'with':
        emit({ op: 'withpush', obj: s.obj }, s.line);
        withDepth++;
        stmts(s.body);
        emit({ op: 'withpop' }, s.line);
        withDepth--;
        return;
      case 'goto': fixups.push({ i: emit({ op: 'goto', label: s.label, to: -1 }, s.line) as never, line: s.line }); return;
      case 'onerror': {
        const i = emit({ op: 'onerror', mode: s.mode, label: s.label, to: -1 }, s.line);
        if (s.mode === 'goto') fixups.push({ i: i as never, line: s.line });
        return;
      }
      case 'resume': {
        const i = emit({ op: 'resume', next: s.next, label: s.label, to: -1 }, s.line);
        if (s.label) fixups.push({ i: i as never, line: s.line });
        return;
      }
      case 'exit': {
        if (s.what === 'for' || s.what === 'do') {
          const loop = [...loops].reverse().find((l) => l.kind === s.what);
          if (!loop) throw new VbaError(5, `Строка ${s.line}: Exit ${s.what} вне цикла`);
          loop.exits.push(emit({ op: 'jmp', to: -1 }, s.line) as Instr & { to: number });
        } else exits.push(emit({ op: 'jmp', to: -1 }, s.line) as Instr & { to: number });
        return;
      }
      default: emit({ op: 'exec', s }, s.line);
    }
  };

  stmts(body);
  for (const e of exits) e.to = code.length;
  emit({ op: 'ret' }, body.length ? body[body.length - 1].line : 0);
  const last = code[code.length - 1];
  last.start = code.length - 1;
  last.after = code.length - 1;
  for (const f of fixups) {
    const target = labels.get(f.i.label!.toLowerCase());
    if (target === undefined) throw new VbaError(5, `Строка ${f.line}: нет метки «${f.i.label}»`);
    f.i.to = target;
  }
  return code;
}
