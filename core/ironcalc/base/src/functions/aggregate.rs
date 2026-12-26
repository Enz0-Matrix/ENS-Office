//! ENS-Office: `AGGREGATE` (АГРЕГАТ) — как SUBTOTAL, но с выбором, что пропускать,
//! и с формой для массивов (`LARGE`, `SMALL`, процентили и квартили).

use crate::{
    calc_result::CalcResult,
    expressions::{
        parser::{ArrayNode, Node},
        token::Error,
        types::CellReferenceIndex,
    },
    functions::Function,
    model::Model,
};

struct Options {
    nested: bool,
    hidden: bool,
    errors: Errors,
}

#[derive(Clone, Copy)]
enum Errors {
    Skip,
    Count,
    Fail,
}

/// Числа и количество непустых (для СЧЁТЗ).
#[derive(Default)]
struct Values {
    numbers: Vec<f64>,
    filled: usize,
}

impl Values {
    fn add(&mut self, value: CalcResult, errors: Errors) -> Result<(), CalcResult> {
        match value {
            CalcResult::EmptyCell | CalcResult::EmptyArg => {}
            CalcResult::Number(n) => {
                self.numbers.push(n);
                self.filled += 1;
            }
            error @ CalcResult::Error { .. } => match errors {
                Errors::Skip => {}
                // СЧЁТ и СЧЁТЗ ошибку не передают дальше: вторая считает её непустой.
                Errors::Count => self.filled += 1,
                Errors::Fail => return Err(error),
            },
            _ => self.filled += 1,
        }
        Ok(())
    }
}

fn percentile(sorted: &[f64], position: f64) -> Option<f64> {
    let low = position.floor();
    if low < 0.0 || position > (sorted.len() as f64) - 1.0 {
        return None;
    }
    let i = low as usize;
    let next = sorted.get(i + 1).copied().unwrap_or(sorted[i]);
    Some(sorted[i] + (position - low) * (next - sorted[i]))
}

impl<'a> Model<'a> {
    fn cell_is_aggregate(&self, sheet: u32, row: i32, column: i32) -> bool {
        let Some(formula) = self
            .workbook
            .worksheets
            .get(sheet as usize)
            .and_then(|w| w.cell(row, column))
            .and_then(|c| c.get_formula())
        else {
            return false;
        };
        matches!(
            &*self.parsed_formulas[sheet as usize][formula as usize].0,
            Node::FunctionKind {
                kind: Function::Subtotal | Function::Aggregate,
                ..
            }
        )
    }

    fn aggregate_values(
        &mut self,
        args: &[Node],
        cell: CellReferenceIndex,
        options: &Options,
    ) -> Result<Values, CalcResult> {
        let mut out = Values::default();
        for arg in args {
            match self.evaluate_node_with_reference(arg, cell) {
                CalcResult::Range { left, right } => {
                    if left.sheet != right.sheet {
                        return Err(CalcResult::new_error(
                            Error::VALUE,
                            cell,
                            "Ranges are in different sheets".to_string(),
                        ));
                    }
                    // Зависимость — весь диапазон, включая пропущенное.
                    self.record_read_rect((
                        left.sheet,
                        left.row,
                        left.column,
                        right.row,
                        right.column,
                    ));
                    // Целые столбцы и строки: дальше занятой части листа читать нечего.
                    let used = self
                        .workbook
                        .worksheet(left.sheet)
                        .map_err(|m| CalcResult::new_error(Error::ERROR, cell, m))?
                        .dimension();
                    for row in left.row..=right.row.min(used.max_row) {
                        if options.hidden {
                            self.record_hidden_reader();
                            let hidden = self
                                .workbook
                                .worksheet(left.sheet)
                                .and_then(|w| w.is_row_hidden(row))
                                .map_err(|m| CalcResult::new_error(Error::ERROR, cell, m))?;
                            if hidden {
                                continue;
                            }
                        }
                        for column in left.column..=right.column.min(used.max_column) {
                            if options.nested && self.cell_is_aggregate(left.sheet, row, column) {
                                continue;
                            }
                            let value = self.evaluate_cell(CellReferenceIndex {
                                sheet: left.sheet,
                                row,
                                column,
                            });
                            out.add(value, options.errors)?;
                        }
                    }
                }
                CalcResult::Array(rows) => {
                    for item in rows.into_iter().flatten() {
                        let value = match item {
                            ArrayNode::Number(n) => CalcResult::Number(n),
                            ArrayNode::String(s) => CalcResult::String(s),
                            ArrayNode::Boolean(b) => CalcResult::Boolean(b),
                            ArrayNode::Error(e) => {
                                CalcResult::new_error(e, cell, "Error in array".to_string())
                            }
                            ArrayNode::Empty => CalcResult::EmptyCell,
                        };
                        out.add(value, options.errors)?;
                    }
                }
                CalcResult::Lambda(_) => {
                    return Err(CalcResult::new_error(
                        Error::VALUE,
                        cell,
                        "Unexpected lambda".to_string(),
                    ))
                }
                value => out.add(value, options.errors)?,
            }
        }
        Ok(out)
    }

    pub(crate) fn fn_aggregate(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        if args.len() < 3 {
            return CalcResult::new_args_number_error(cell);
        }
        let function = match self.get_number(&args[0], cell) {
            Ok(f) => f.trunc() as i32,
            Err(e) => return e,
        };
        let option = match self.get_number(&args[1], cell) {
            Ok(f) => f.trunc() as i32,
            Err(e) => return e,
        };
        if !(1..=19).contains(&function) || !(0..=7).contains(&option) {
            return CalcResult::new_error(
                Error::VALUE,
                cell,
                "Invalid function or option for AGGREGATE".to_string(),
            );
        }
        let options = Options {
            nested: option < 4,
            hidden: option % 2 == 1,
            errors: match (option, function) {
                (2 | 3 | 6 | 7, _) => Errors::Skip,
                (_, 2 | 3) => Errors::Count,
                _ => Errors::Fail,
            },
        };
        // 14–19: массив и второе число (k, доля или номер квартиля).
        let (refs, k) = if function >= 14 {
            if args.len() != 4 {
                return CalcResult::new_args_number_error(cell);
            }
            let k = match self.get_number(&args[3], cell) {
                Ok(f) => f,
                Err(e) => return e,
            };
            (&args[2..3], k)
        } else {
            (&args[2..], 0.0)
        };
        let Values {
            mut numbers,
            filled,
        } = match self.aggregate_values(refs, cell, &options) {
            Ok(v) => v,
            Err(e) => return e,
        };
        let error = |e: Error| CalcResult::new_error(e, cell, "AGGREGATE".to_string());
        let n = numbers.len();
        let sum: f64 = numbers.iter().sum();
        let variance = |sample: bool| {
            let count = if sample { n.checked_sub(1)? } else { n };
            if count == 0 {
                return None;
            }
            let mean = sum / n as f64;
            Some(numbers.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / count as f64)
        };
        let result = match function {
            1 if n == 0 => return error(Error::DIV),
            1 => sum / n as f64,
            2 => n as f64,
            3 => filled as f64,
            4 => numbers.iter().copied().reduce(f64::max).unwrap_or(0.0),
            5 => numbers.iter().copied().reduce(f64::min).unwrap_or(0.0),
            6 if n == 0 => 0.0,
            6 => numbers.iter().product(),
            9 => sum,
            7 | 8 | 10 | 11 => match variance(function == 7 || function == 10) {
                Some(v) if function <= 8 => v.sqrt(),
                Some(v) => v,
                None => return error(Error::DIV),
            },
            13 => {
                // Самое частое; при равенстве — встретившееся раньше.
                let mut counts = std::collections::HashMap::new();
                for x in &numbers {
                    *counts.entry(x.to_bits()).or_insert(0usize) += 1;
                }
                let top = counts.values().copied().max().unwrap_or(0);
                match numbers.iter().find(|x| counts[&x.to_bits()] == top) {
                    Some(x) if top > 1 => *x,
                    _ => return error(Error::NA),
                }
            }
            _ => {
                if n == 0 {
                    return error(Error::NUM);
                }
                numbers.sort_by(f64::total_cmp);
                let last = (n - 1) as f64;
                let value = match function {
                    12 => percentile(&numbers, last / 2.0),
                    14 | 15 => {
                        let rank = k.ceil();
                        if k < 1.0 || rank > n as f64 {
                            None
                        } else if function == 14 {
                            Some(numbers[n - rank as usize])
                        } else {
                            Some(numbers[rank as usize - 1])
                        }
                    }
                    16 => (0.0..=1.0)
                        .contains(&k)
                        .then(|| percentile(&numbers, k * last))
                        .flatten(),
                    17 => (0.0..5.0)
                        .contains(&k)
                        .then(|| percentile(&numbers, k.trunc() / 4.0 * last))
                        .flatten(),
                    18 => percentile(&numbers, k * (n + 1) as f64 - 1.0),
                    _ => (1.0..4.0)
                        .contains(&k)
                        .then(|| percentile(&numbers, k.trunc() / 4.0 * (n + 1) as f64 - 1.0))
                        .flatten(),
                };
                match value {
                    Some(v) => v,
                    None => return error(Error::NUM),
                }
            }
        };
        CalcResult::Number(result)
    }
}
