//! ENS-Office: проверка формул, как в Excel: влияющие и зависимые ячейки
//! (стрелки на листе) и «Вычислить формулу» по шагам.

use crate::calc_result::CalcResult;
use crate::expressions::parser::stringify::to_localized_string;
use crate::expressions::parser::{ArrayNode, Node};
use crate::expressions::types::{CellReferenceIndex, CellReferenceRC};
use crate::functions::Function;
use crate::model::{Model, ParsedDefinedName};
use crate::user_model::UserModel;

/// `[лист, строка1, столбец1, строка2, столбец2]`, включительно.
pub type AuditArea = (u32, i32, i32, i32, i32);

/// Один шаг вычисления: формула перед шагом и подчёркнутая часть, которая сейчас вычисляется
/// (позиции в UTF-16, как в строках JavaScript).
#[derive(Debug, Clone, serde::Serialize)]
pub struct EvalStep {
    pub formula: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct EvalSteps {
    pub steps: Vec<EvalStep>,
    pub result: String,
}

const MAX_STEPS: usize = 300;
const MAX_ARRAY_ITEMS: usize = 20;

fn children(node: &Node) -> Vec<&Node> {
    use Node::*;
    match node {
        OpRangeKind { left, right }
        | OpConcatenateKind { left, right }
        | OpSumKind { left, right, .. }
        | OpProductKind { left, right, .. }
        | OpPowerKind { left, right }
        | CompareKind { left, right, .. } => vec![left, right],
        FunctionKind { args, .. } | NamedFunctionKind { args, .. } => args.iter().collect(),
        LambdaDefKind { body, .. } => vec![body],
        LambdaCallKind { lambda, args } => std::iter::once(&**lambda).chain(args).collect(),
        ImplicitIntersection { child, .. } | SpillRangeOperator { child } => vec![child],
        UnaryKind { right, .. } => vec![right],
        StructuredKind { resolved, .. } => vec![resolved],
        _ => vec![],
    }
}

fn child_mut(node: &mut Node, index: usize) -> Option<&mut Node> {
    use Node::*;
    match node {
        OpRangeKind { left, right }
        | OpConcatenateKind { left, right }
        | OpSumKind { left, right, .. }
        | OpProductKind { left, right, .. }
        | OpPowerKind { left, right }
        | CompareKind { left, right, .. } => match index {
            0 => Some(left),
            1 => Some(right),
            _ => None,
        },
        FunctionKind { args, .. } | NamedFunctionKind { args, .. } => args.get_mut(index),
        LambdaDefKind { body, .. } => Some(body),
        LambdaCallKind { lambda, args } => match index {
            0 => Some(lambda),
            i => args.get_mut(i - 1),
        },
        ImplicitIntersection { child, .. } | SpillRangeOperator { child } => Some(child),
        UnaryKind { right, .. } => Some(right),
        StructuredKind { resolved, .. } => Some(resolved),
        _ => None,
    }
}

fn at_path<'a>(node: &'a Node, path: &[usize]) -> Option<&'a Node> {
    path.iter()
        .try_fold(node, |n, &i| children(n).get(i).copied())
}

fn set_at_path(node: &mut Node, path: &[usize], value: Node) {
    let mut target = node;
    for &i in path {
        match child_mut(target, i) {
            Some(next) => target = next,
            None => return,
        }
    }
    *target = value;
}

fn text_node(text: String) -> Node {
    Node::NamedVariableKind {
        name: text,
        id: None,
    }
}

/// Функции, которым нужна сама ссылка, а не значение: такой аргумент по шагам не заменяется.
fn takes_reference(kind: &Function, arg: usize) -> bool {
    use Function::*;
    match kind {
        Row | Column | Rows | Columns | Cell | Isref | Isformula | Formulatext | Areas | Sheet
        | Sheets => true,
        Offset => arg == 0,
        _ => false,
    }
}

impl<'a> Model<'a> {
    fn audit_formula(&self, sheet: u32, row: i32, column: i32) -> Option<&Node> {
        let index = self
            .workbook
            .worksheets
            .get(sheet as usize)?
            .cell(row, column)?
            .get_formula()?;
        Some(&self.parsed_formulas[sheet as usize][index as usize].0)
    }

    /// Ссылки узла формулы, стоящей в ячейке `cell`.
    fn audit_areas(&self, node: &Node, cell: CellReferenceIndex, out: &mut Vec<AuditArea>) {
        use Node::*;
        let abs =
            |absolute: bool, value: i32, base: i32| if absolute { value } else { value + base };
        match node {
            ReferenceKind {
                sheet_index,
                absolute_row,
                absolute_column,
                row,
                column,
                ..
            } => {
                let r = abs(*absolute_row, *row, cell.row);
                let c = abs(*absolute_column, *column, cell.column);
                out.push((*sheet_index, r, c, r, c));
            }
            RangeKind {
                sheet_index,
                absolute_row1,
                absolute_column1,
                row1,
                column1,
                absolute_row2,
                absolute_column2,
                row2,
                column2,
                ..
            } => {
                let r1 = abs(*absolute_row1, *row1, cell.row);
                let r2 = abs(*absolute_row2, *row2, cell.row);
                let c1 = abs(*absolute_column1, *column1, cell.column);
                let c2 = abs(*absolute_column2, *column2, cell.column);
                out.push((*sheet_index, r1.min(r2), c1.min(c2), r1.max(r2), c1.max(c2)));
            }
            DefinedNameKind((name, scope, _)) => {
                let key = name.to_lowercase();
                match self.parsed_defined_names.get(&(*scope, key)) {
                    Some(ParsedDefinedName::CellReference(r)) => {
                        out.push((r.sheet, r.row, r.column, r.row, r.column))
                    }
                    Some(ParsedDefinedName::RangeReference(r)) => out.push((
                        r.left.sheet,
                        r.left.row,
                        r.left.column,
                        r.right.row,
                        r.right.column,
                    )),
                    _ => {}
                }
            }
            _ => {
                for child in children(node) {
                    self.audit_areas(child, cell, out);
                }
            }
        }
    }

    /// Влияющие: на что ссылается формула ячейки.
    pub fn ens_precedents(&self, sheet: u32, row: i32, column: i32) -> Vec<AuditArea> {
        let mut out = Vec::new();
        if let Some(node) = self.audit_formula(sheet, row, column) {
            self.audit_areas(node, CellReferenceIndex { sheet, row, column }, &mut out);
        }
        out.sort_unstable();
        out.dedup();
        out
    }

    /// Зависимые: формулы книги, ссылающиеся на ячейку. Ссылки, которые строятся при
    /// вычислении (ДВССЫЛ, СМЕЩ), видны только своими явными аргументами, как в Excel.
    pub fn ens_dependents(&self, sheet: u32, row: i32, column: i32) -> Vec<(u32, i32, i32)> {
        let mut out = Vec::new();
        let mut areas = Vec::new();
        for (index, worksheet) in self.workbook.worksheets.iter().enumerate() {
            let other = index as u32;
            for (r, c, data) in worksheet.sheet_data.cells() {
                if data.get_formula().is_none() {
                    continue;
                }
                let Some(node) = self.audit_formula(other, r, c) else {
                    continue;
                };
                areas.clear();
                let at = CellReferenceIndex {
                    sheet: other,
                    row: r,
                    column: c,
                };
                self.audit_areas(node, at, &mut areas);
                if areas.iter().any(|a| {
                    a.0 == sheet && (a.1..=a.3).contains(&row) && (a.2..=a.4).contains(&column)
                }) {
                    out.push((other, r, c));
                }
            }
        }
        out.sort_unstable();
        out
    }

    fn audit_show(&self, node: &Node, context: &CellReferenceRC) -> String {
        to_localized_string(node, context, self.locale, self.language)
    }

    /// Следующий вычисляемый узел: путь от корня. `done` — пути уже заменённых значениями.
    fn audit_next(
        &mut self,
        node: &Node,
        cell: CellReferenceIndex,
        path: &mut Vec<usize>,
        done: &[Vec<usize>],
    ) -> Option<Vec<usize>> {
        use Node::*;
        if done.iter().any(|d| d == path) {
            return None;
        }
        match node {
            NumberKind(_)
            | StringKind(_)
            | BooleanKind(_)
            | ErrorKind(_)
            | ArrayKind(_)
            | EmptyArgKind
            | RangeKind { .. }
            | OpRangeKind { .. }
            | TableNameKind(_)
            | ParseErrorKind { .. }
            | NamedVariableKind { .. }
            | LambdaDefKind { .. } => None,
            ReferenceKind { .. } | DefinedNameKind(_) | StructuredKind { .. } => Some(path.clone()),
            // LET и LAMBDA вводят свои имена: вычисляются целиком.
            LambdaCallKind { .. } => Some(path.clone()),
            FunctionKind {
                kind: Function::Let,
                ..
            } => Some(path.clone()),
            FunctionKind { kind, args } => {
                // ЕСЛИ, ЕСЛИОШИБКА, ЕСНД: сначала условие, потом только выбранная ветвь.
                let lazy = matches!(kind, Function::If | Function::Iferror | Function::Ifna);
                let mut order: Vec<usize> = (0..args.len()).collect();
                if lazy && !args.is_empty() {
                    path.push(0);
                    let first = self.audit_next(&args[0], cell, path, done);
                    path.pop();
                    if first.is_some() {
                        return first;
                    }
                    let value = self.evaluate_node_in_context(&args[0], cell);
                    let is_error = matches!(value, CalcResult::Error { .. });
                    order = match kind {
                        Function::If => match value {
                            CalcResult::Boolean(b) => vec![if b { 1 } else { 2 }],
                            CalcResult::Number(n) => vec![if n != 0.0 { 1 } else { 2 }],
                            _ => vec![],
                        },
                        Function::Iferror if is_error => vec![1],
                        Function::Ifna => match value {
                            CalcResult::Error {
                                error: crate::expressions::token::Error::NA,
                                ..
                            } => vec![1],
                            _ => vec![],
                        },
                        _ => vec![],
                    };
                }
                for i in order {
                    let Some(arg) = args.get(i) else { continue };
                    if takes_reference(kind, i)
                        && matches!(arg, ReferenceKind { .. } | DefinedNameKind(_))
                    {
                        continue;
                    }
                    path.push(i);
                    let found = self.audit_next(arg, cell, path, done);
                    path.pop();
                    if found.is_some() {
                        return found;
                    }
                }
                Some(path.clone())
            }
            _ => {
                for (i, child) in children(node).into_iter().enumerate() {
                    path.push(i);
                    let found = self.audit_next(child, cell, path, done);
                    path.pop();
                    if found.is_some() {
                        return found;
                    }
                }
                Some(path.clone())
            }
        }
    }

    /// Значение узла в виде узла формулы; `None` — это диапазон, его не заменяем.
    fn audit_value(&mut self, node: &Node, cell: CellReferenceIndex) -> Option<Node> {
        let value = match self.evaluate_node_in_context(node, cell) {
            CalcResult::Range { left, right } => {
                if left != right {
                    return None;
                }
                self.evaluate_cell(left)
            }
            other => other,
        };
        Some(match value {
            CalcResult::Number(n) => Node::NumberKind(n),
            CalcResult::String(s) => Node::StringKind(s.replace('"', "\"\"")),
            CalcResult::Boolean(b) => Node::BooleanKind(b),
            CalcResult::Error { error, .. } => Node::ErrorKind(error),
            CalcResult::EmptyCell | CalcResult::EmptyArg => Node::NumberKind(0.0),
            CalcResult::Array(rows) => {
                let total: usize = rows.iter().map(|r| r.len()).sum();
                if total <= MAX_ARRAY_ITEMS {
                    Node::ArrayKind(rows)
                } else {
                    let first: Vec<ArrayNode> =
                        rows.into_iter().flatten().take(MAX_ARRAY_ITEMS).collect();
                    let context = self.audit_context(cell)?;
                    let shown = self.audit_show(&Node::ArrayKind(vec![first]), &context);
                    text_node(format!("{}…}}", shown.trim_end_matches('}')))
                }
            }
            CalcResult::Range { .. } | CalcResult::Lambda(_) => return None,
        })
    }

    fn audit_context(&self, cell: CellReferenceIndex) -> Option<CellReferenceRC> {
        Some(CellReferenceRC {
            sheet: self
                .workbook
                .worksheets
                .get(cell.sheet as usize)?
                .get_name(),
            row: cell.row,
            column: cell.column,
        })
    }

    /// Шаги «Вычислить формулу» для ячейки с формулой.
    pub fn ens_evaluate_steps(&mut self, sheet: u32, row: i32, column: i32) -> Option<EvalSteps> {
        let original = self.audit_formula(sheet, row, column)?.clone();
        let cell = CellReferenceIndex { sheet, row, column };
        let context = self.audit_context(cell)?;
        // `shown` — то, что видит пользователь; значения считаются по исходному дереву,
        // поэтому смысл формулы от замен не меняется.
        let mut shown = original.clone();
        let mut done: Vec<Vec<usize>> = Vec::new();
        let mut steps = Vec::new();
        while steps.len() < MAX_STEPS {
            let Some(path) = self.audit_next(&original, cell, &mut Vec::new(), &done) else {
                break;
            };
            let Some(source) = at_path(&original, &path).cloned() else {
                break;
            };
            done.push(path.clone());
            let Some(value) = self.audit_value(&source, cell) else {
                continue;
            };
            let value = text_node(self.audit_show(&value, &context));
            let part = self.audit_show(at_path(&shown, &path)?, &context);
            let full = format!("={}", self.audit_show(&shown, &context));
            let mut marked = shown.clone();
            set_at_path(&mut marked, &path, text_node("\u{1}".to_string()));
            let marked = format!("={}", self.audit_show(&marked, &context));
            let from = marked.find('\u{1}').unwrap_or(1);
            let start = full
                .get(from..)
                .and_then(|tail| tail.find(&part))
                .map_or(from, |i| from + i);
            let end = (start + part.len()).min(full.len());
            let utf16 = |to: usize| full.get(..to).map_or(0, |s| s.encode_utf16().count());
            steps.push(EvalStep {
                start: utf16(start),
                end: utf16(end),
                formula: full,
            });
            set_at_path(&mut shown, &path, value);
        }
        let result = self.audit_show(&shown, &context);
        Some(EvalSteps { steps, result })
    }
}

impl UserModel<'_> {
    /// См. [`Model::ens_precedents`].
    pub fn ens_precedents(&self, sheet: u32, row: i32, column: i32) -> Vec<AuditArea> {
        self.model.ens_precedents(sheet, row, column)
    }

    /// См. [`Model::ens_dependents`].
    pub fn ens_dependents(&self, sheet: u32, row: i32, column: i32) -> Vec<(u32, i32, i32)> {
        self.model.ens_dependents(sheet, row, column)
    }

    /// См. [`Model::ens_evaluate_steps`].
    pub fn ens_evaluate_steps(&mut self, sheet: u32, row: i32, column: i32) -> Option<EvalSteps> {
        self.model.ens_evaluate_steps(sheet, row, column)
    }
}
