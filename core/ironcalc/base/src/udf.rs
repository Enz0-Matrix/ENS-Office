// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): пользовательские функции (VBA) в формулах. Движок сам код не исполняет:
//! программа регистрирует имена и обработчик, а при вычислении формулы получает значения аргументов
//! и возвращает результат. Обработчик не обращается к книге: всё нужное передано значениями, поэтому
//! зависимости и пересчёт по изменениям работают как для обычных функций.

use std::collections::HashSet;
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::calc_result::CalcResult;
use crate::constants::{LAST_COLUMN, LAST_ROW};
use crate::expressions::parser::{ArrayNode, Node};
use crate::expressions::token::Error;
use crate::expressions::types::CellReferenceIndex;
use crate::model::Model;

/// Столько ячеек диапазона передаётся функции: дальше ошибка (иначе целые листы копировались бы на каждый вызов).
const MAX_CELLS: usize = 200_000;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum UdfValue {
    Empty,
    Number(f64),
    Boolean(bool),
    Text(String),
    Array(Vec<Vec<UdfValue>>),
    /// Значение ошибки: `{ "error": "#VALUE!" }`.
    Error { error: String },
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum UdfArg {
    /// Диапазон листа: левый верхний угол и значения занятой части.
    Range { sheet: u32, row: i32, column: i32, values: Vec<Vec<UdfValue>> },
    Value { value: UdfValue },
}

/// Обработчик: имя функции (как в формуле, строчными) и аргументы. `None`: посчитать нечем
/// (макросы выключены, лимит исчерпан), тогда остаётся значение из файла.
pub type UdfHandler = Rc<dyn Fn(&str, &[UdfArg]) -> Option<UdfValue>>;

#[derive(Clone)]
pub(crate) struct Udfs {
    names: HashSet<String>,
    handler: UdfHandler,
}

fn from_node(node: &ArrayNode) -> UdfValue {
    match node {
        ArrayNode::Boolean(b) => UdfValue::Boolean(*b),
        ArrayNode::Number(n) => UdfValue::Number(*n),
        ArrayNode::String(s) => UdfValue::Text(s.clone()),
        ArrayNode::Error(e) => UdfValue::Error { error: e.to_string() },
        ArrayNode::Empty => UdfValue::Empty,
    }
}

fn to_node(value: &UdfValue) -> ArrayNode {
    match value {
        UdfValue::Boolean(b) => ArrayNode::Boolean(*b),
        UdfValue::Number(n) => ArrayNode::Number(*n),
        UdfValue::Text(s) => ArrayNode::String(s.clone()),
        UdfValue::Error { .. } => ArrayNode::Error(Error::VALUE),
        UdfValue::Empty | UdfValue::Array(_) => ArrayNode::Empty,
    }
}

impl<'a> Model<'a> {
    /// Подключить функции: `names` в любом регистре. Пустой список отключает.
    pub fn set_user_functions(&mut self, names: &[String], handler: UdfHandler) {
        self.udfs = if names.is_empty() {
            None
        } else {
            Some(Udfs { names: names.iter().map(|n| n.to_lowercase()).collect(), handler })
        };
        // Прежние результаты могли быть посчитаны без функций: график зависимостей строится заново.
        self.deps.valid = false;
    }

    pub fn clear_user_functions(&mut self) {
        self.udfs = None;
        self.deps.valid = false;
    }

    /// Вычислить формулу с функцией пользователя; `None`, если такой функции нет.
    pub(crate) fn call_user_function(&mut self, name: &str, args: &[Node], cell: CellReferenceIndex) -> Option<CalcResult> {
        let lower = name.to_lowercase();
        let handler = match &self.udfs {
            Some(u) if u.names.contains(&lower) => Rc::clone(&u.handler),
            _ => return None,
        };
        let mut values = Vec::with_capacity(args.len());
        for node in args {
            let value = match self.evaluate_node_in_context(node, cell) {
                CalcResult::Number(n) => UdfValue::Number(n),
                CalcResult::String(s) => UdfValue::Text(s),
                CalcResult::Boolean(b) => UdfValue::Boolean(b),
                CalcResult::EmptyCell | CalcResult::EmptyArg => UdfValue::Empty,
                // Ошибка аргумента становится ошибкой формулы, как в Excel для типизированных параметров.
                e @ CalcResult::Error { .. } => return Some(e),
                CalcResult::Array(rows) => UdfValue::Array(rows.iter().map(|r| r.iter().map(from_node).collect()).collect()),
                CalcResult::Lambda(_) => return Some(CalcResult::new_error(Error::VALUE, cell, "Неподходящий аргумент".to_string())),
                CalcResult::Range { left, right } => match self.udf_range(left, right, cell) {
                    Ok(arg) => {
                        values.push(arg);
                        continue;
                    }
                    Err(e) => return Some(e),
                },
            };
            values.push(UdfArg::Value { value });
        }
        let result = handler(&lower, &values)?;
        Some(match result {
            UdfValue::Empty => CalcResult::Number(0.0),
            UdfValue::Number(n) if n.is_finite() => CalcResult::Number(n),
            UdfValue::Number(_) => CalcResult::new_error(Error::NUM, cell, "Переполнение".to_string()),
            UdfValue::Text(s) => CalcResult::String(s),
            UdfValue::Boolean(b) => CalcResult::Boolean(b),
            UdfValue::Error { error } => CalcResult::new_error(Error::VALUE, cell, error),
            UdfValue::Array(rows) => CalcResult::Array(rows.iter().map(|r| r.iter().map(to_node).collect()).collect()),
        })
    }

    fn udf_range(&mut self, left: CellReferenceIndex, right: CellReferenceIndex, cell: CellReferenceIndex) -> Result<UdfArg, CalcResult> {
        // Зависимость от всего диапазона, даже если читаем только занятую часть.
        self.record_read_rect((left.sheet, left.row, left.column, right.row, right.column));
        let mut end = right;
        if right.row >= LAST_ROW || right.column >= LAST_COLUMN {
            if let Ok(sheet) = self.workbook.worksheet(left.sheet) {
                let dimension = sheet.dimension();
                if right.row >= LAST_ROW {
                    end.row = dimension.max_row.max(left.row);
                }
                if right.column >= LAST_COLUMN {
                    end.column = dimension.max_column.max(left.column);
                }
            }
        }
        let cells = (end.row - left.row + 1).max(0) as usize * (end.column - left.column + 1).max(0) as usize;
        if cells > MAX_CELLS {
            return Err(CalcResult::new_error(Error::VALUE, cell, "Диапазон для функции пользователя слишком велик".to_string()));
        }
        let rows = self.evaluate_range(left, end);
        Ok(UdfArg::Range {
            sheet: left.sheet,
            row: left.row,
            column: left.column,
            values: rows.iter().map(|r| r.iter().map(from_node).collect()).collect(),
        })
    }
}
