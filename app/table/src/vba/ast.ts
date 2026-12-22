// SPDX-License-Identifier: AGPL-3.0-or-later
// Дерево разбора VBA (ADR-039). Простые объекты: удобно проверять и исполнять по шагам.

export type Expr =
  | { k: 'num'; v: number; line: number }
  | { k: 'str'; v: string; line: number }
  | { k: 'date'; v: string; line: number }
  | { k: 'bool'; v: boolean; line: number }
  /** Nothing, Empty, Null. */
  | { k: 'const'; v: 'nothing' | 'empty' | 'null'; line: number }
  | { k: 'name'; name: string; line: number }
  /** [A1]: сокращение Evaluate. */
  | { k: 'evaluate'; text: string; line: number }
  /** obj.name; obj == null означает «внутри With». */
  | { k: 'member'; obj: Expr | null; name: string; bang: boolean; line: number }
  /** f(args) или a(i): решается при исполнении. */
  | { k: 'call'; fn: Expr; args: Arg[]; line: number }
  | { k: 'un'; op: '-' | '+' | 'not'; x: Expr; line: number }
  | { k: 'bin'; op: string; a: Expr; b: Expr; line: number }
  | { k: 'new'; type: string; line: number }
  | { k: 'typeof'; x: Expr; type: string; line: number };

/** Аргумент вызова: пропущенный (`f a, , c`) имеет value === null. */
export interface Arg { name?: string; value: Expr | null }

export interface VarDecl {
  name: string;
  type?: string;
  /** `Dim a(5)`, `Dim a(1 To 5, 3)`, `Dim a()`: границы; пустой список означает динамический массив. */
  dims?: { low: Expr | null; high: Expr }[];
  isNew: boolean;
  line: number;
}

export interface Param {
  name: string;
  type?: string;
  byVal: boolean;
  optional: boolean;
  paramArray: boolean;
  isArray: boolean;
  def?: Expr;
}

export interface CaseClause {
  /** `Case 1`, `Case 2 To 5`, `Case Is > 3`. */
  kind: 'value' | 'range' | 'is';
  a: Expr;
  b?: Expr;
  op?: string;
}

export type Stmt =
  | { k: 'dim'; vars: VarDecl[]; scope: 'dim' | 'static'; line: number }
  | { k: 'redim'; preserve: boolean; vars: VarDecl[]; line: number }
  | { k: 'constdecl'; items: { name: string; type?: string; value: Expr }[]; line: number }
  | { k: 'assign'; target: Expr; value: Expr; set: boolean; line: number }
  | { k: 'callstmt'; call: Expr; args: Arg[]; line: number }
  | { k: 'if'; branches: { cond: Expr; body: Stmt[] }[]; elseBody: Stmt[] | null; line: number }
  | { k: 'for'; v: Expr; from: Expr; to: Expr; step: Expr | null; body: Stmt[]; line: number }
  | { k: 'foreach'; v: Expr; coll: Expr; body: Stmt[]; line: number }
  /** pre: условие в начале; post: в конце; без условия — бесконечный цикл. */
  | { k: 'do'; cond: Expr | null; until: boolean; post: boolean; body: Stmt[]; line: number }
  | { k: 'select'; subject: Expr; cases: { clauses: CaseClause[]; body: Stmt[] }[]; elseBody: Stmt[] | null; line: number }
  | { k: 'with'; obj: Expr; body: Stmt[]; line: number }
  | { k: 'label'; name: string; line: number }
  | { k: 'goto'; label: string; line: number }
  | { k: 'onerror'; mode: 'goto' | 'resume_next' | 'off'; label?: string; line: number }
  | { k: 'resume'; next: boolean; label?: string; line: number }
  | { k: 'exit'; what: 'for' | 'do' | 'sub' | 'function' | 'property'; line: number }
  | { k: 'end'; line: number }
  | { k: 'print'; items: { x: Expr | null; sep: ';' | ',' | '' }[]; line: number }
  | { k: 'erase'; names: Expr[]; line: number }
  /** `Open путь For режим As #n`. */
  | { k: 'fopen'; path: Expr; mode: 'input' | 'output' | 'append'; num: Expr; line: number }
  | { k: 'fclose'; nums: Expr[]; line: number }
  /** `Print #n, …` и `Write #n, …`. */
  | { k: 'fprint'; num: Expr; items: { x: Expr | null; sep: ';' | ',' | '' }[]; write: boolean; line: number }
  /** `Line Input #n, v` (вся строка) и `Input #n, a, b` (значения через запятую). */
  | { k: 'finput'; num: Expr; vars: Expr[]; wholeLine: boolean; line: number }
  /** Конструкция, которую не исполняем (файловые операторы и т. п.): ошибка при выполнении, а не при разборе. */
  | { k: 'unsupported'; what: string; line: number };

export interface Procedure {
  kind: 'sub' | 'function' | 'property-get' | 'property-let' | 'property-set';
  name: string;
  params: Param[];
  returnType?: string;
  isPrivate: boolean;
  isStatic: boolean;
  body: Stmt[];
  line: number;
  /** Сочетание клавиш из Excel (`Attribute ...VB_Invoke_Func`): буква, верхний регистр означает Ctrl+Shift. */
  hotkey?: string;
  /** Описание из `Attribute ...VB_Description`. */
  description?: string;
}

export interface Module {
  name: string;
  optionExplicit: boolean;
  optionBase: 0 | 1;
  optionCompareText: boolean;
  decls: Stmt[];
  /** Имена перечислений `Enum`: их значения объявлены константами в `decls`. */
  enums: string[];
  /** Пользовательские типы `Type … End Type`. */
  types: { name: string; fields: VarDecl[] }[];
  procedures: Procedure[];
  /** `Declare ...`: внешние функции системы, запрещены (см. ADR-039). */
  declares: { name: string; line: number }[];
}
