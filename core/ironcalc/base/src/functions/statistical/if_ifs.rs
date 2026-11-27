use crate::constants::{LAST_COLUMN, LAST_ROW};
use crate::expressions::types::CellReferenceIndex;
use crate::functions::util::build_criteria;
use crate::{
    calc_result::{CalcResult, Range},
    expressions::parser::{ArrayNode, Node},
    expressions::token::Error,
    model::Model,
};

/// A compiled criterion predicate, as returned by `build_criteria`.
type Criterion<'c> = Box<dyn Fn(&CalcResult) -> bool + 'c>;

/// ENS-Office: значения прямоугольника, прочитанные один раз за проход пересчёта: уникальные значения
/// и номер значения у каждой ячейки (по строкам). Условие SUMIFS/COUNTIFS — функция только от значения
/// ячейки, поэтому оно вычисляется один раз на уникальное значение, а не на каждую ячейку: ответ тот же,
/// что у обхода по ячейкам (в том числе для подстановочных знаков, дат, регистра и операторов).
pub(crate) struct IfsSnapshot {
    ids: Vec<u32>,
    distinct: Vec<CalcResult>,
}

/// Что считать «тем же значением»: точные биты числа и точный текст. Ошибки не склеиваются (у каждой свои
/// ячейка-источник и сообщение, а SUMIFS возвращает первую найденную ошибку как есть).
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) enum IfsKey {
    Number(u64),
    Text(String),
    Boolean(bool),
    Empty,
}

impl IfsKey {
    /// Ключ значения-условия для кэша; `None` (ошибка, диапазон, массив) — не кэшируется.
    fn of(value: &CalcResult) -> Option<IfsKey> {
        match value {
            CalcResult::Number(n) => Some(IfsKey::Number(n.to_bits())),
            CalcResult::String(s) => Some(IfsKey::Text(s.clone())),
            CalcResult::Boolean(b) => Some(IfsKey::Boolean(*b)),
            CalcResult::EmptyCell => Some(IfsKey::Empty),
            _ => None,
        }
    }
}

impl IfsSnapshot {
    fn criteria_truth(&self, criterion: &Criterion<'_>) -> Vec<bool> {
        self.distinct.iter().map(|value| criterion(value)).collect()
    }
}

/// Converts a single array element into the equivalent scalar `CalcResult`,
/// used to feed `build_criteria` from an inline-array criteria argument.
fn array_node_to_calc_result(node: &ArrayNode, cell: CellReferenceIndex) -> CalcResult {
    match node {
        ArrayNode::Number(n) => CalcResult::Number(*n),
        ArrayNode::Boolean(b) => CalcResult::Boolean(*b),
        ArrayNode::String(s) => CalcResult::String(s.clone()),
        ArrayNode::Error(e) => CalcResult::Error {
            error: e.clone(),
            origin: cell,
            message: "".to_string(),
        },
        ArrayNode::Empty => CalcResult::EmptyCell,
    }
}

impl<'a> Model<'a> {
    pub(crate) fn fn_countif(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        if args.len() == 2 {
            let arguments = vec![args[0].clone(), args[1].clone()];
            self.fn_countifs(&arguments, cell)
        } else {
            CalcResult::new_args_number_error(cell)
        }
    }

    /// AVERAGEIF(criteria_range, criteria, [average_range])
    /// if average_rage is missing then criteria_range will be used
    pub(crate) fn fn_averageif(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        if args.len() == 2 {
            let arguments = vec![args[0].clone(), args[0].clone(), args[1].clone()];
            self.fn_averageifs(&arguments, cell)
        } else if args.len() == 3 {
            let arguments = vec![args[2].clone(), args[0].clone(), args[1].clone()];
            self.fn_averageifs(&arguments, cell)
        } else {
            CalcResult::new_args_number_error(cell)
        }
    }

    // FIXME: This function shares a lot of code with apply_ifs. Can we merge them?
    pub(crate) fn fn_countifs(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        let args_count = args.len();
        if args_count < 2 || !args_count.is_multiple_of(2) {
            return CalcResult::new_args_number_error(cell);
        }

        let case_count = args_count / 2;
        // NB: this is a beautiful example of the borrow checker
        // The order of these two definitions cannot be swapped.
        let mut criteria = Vec::new();
        let mut fn_criteria = Vec::new();
        let ranges = &mut Vec::new();
        for case_index in 0..case_count {
            let criterion = self.evaluate_node_in_context(&args[case_index * 2 + 1], cell);
            criteria.push(criterion);
            // NB: We cannot do:
            // fn_criteria.push(build_criteria(&criterion));
            // because criterion doesn't live long enough
            let result = self.evaluate_node_in_context(&args[case_index * 2], cell);
            if result.is_error() {
                return result;
            }
            if let CalcResult::Range { left, right } = result {
                if left.sheet != right.sheet {
                    return CalcResult::new_error(
                        Error::VALUE,
                        cell,
                        "Ranges are in different sheets".to_string(),
                    );
                }
                // TODO test ranges are of the same size as sum_range
                ranges.push(Range { left, right });
            } else {
                return CalcResult::new_error(Error::VALUE, cell, "Expected a range".to_string());
            }
        }
        for criterion in criteria.iter() {
            fn_criteria.push(build_criteria(criterion, self.locale));
        }

        let mut total = 0.0;
        let first_range = &ranges[0];
        let left_row = first_range.left.row;
        let left_column = first_range.left.column;
        let right_row = first_range.right.row;
        let right_column = first_range.right.column;

        let dimension = match self.workbook.worksheet(first_range.left.sheet) {
            Ok(s) => s.dimension(),
            Err(_) => {
                return CalcResult::new_error(
                    Error::ERROR,
                    cell,
                    format!("Invalid worksheet index: '{}'", first_range.left.sheet),
                )
            }
        };
        let max_row = dimension.max_row;
        let max_column = dimension.max_column;

        let open_row = left_row == 1 && right_row == LAST_ROW;
        let open_column = left_column == 1 && right_column == LAST_COLUMN;

        // The cells beyond the used area are taken as empty without being
        // read; every range depends on them, so they go on record first.
        for range in ranges.iter() {
            let sheet = range.left.sheet;
            let (top, left) = (range.left.row, range.left.column);
            let (bottom, right) = (range.right.row, range.right.column);
            if open_row {
                let first_skipped = top + (max_row + 1 - left_row);
                self.record_seen_empty_range(sheet, first_skipped, left, bottom, right);
            }
            if open_column {
                let first_skipped = left + (max_column + 1 - left_column);
                let last_walked_row = if open_row {
                    top + (max_row - left_row)
                } else {
                    bottom
                };
                self.record_seen_empty_range(sheet, top, first_skipped, last_walked_row, right);
            }
        }

        // Читаемое — один прямоугольник на диапазон, а не запись на каждую ячейку (см. `run_ifs`).
        let walked_rows = if open_row { right_row.min(max_row) } else { right_row };
        let walked_columns = if open_column { right_column.min(max_column) } else { right_column };
        let rects: Vec<_> = ranges
            .iter()
            .map(|range| {
                (
                    range.left.sheet,
                    range.left.row,
                    range.left.column,
                    range.left.row + walked_rows - left_row,
                    range.left.column + walked_columns - left_column,
                )
            })
            .collect();
        let covered = self.begin_rect_walk(&rects);
        // Диапазоны без целых строк и столбцов: считаем по снимкам (условие — по уникальным значениям).
        if !open_row && !open_column && self.evaluation.in_pass && self.evaluation.ifs_snapshots {
            let snapshots: Vec<std::sync::Arc<IfsSnapshot>> =
                rects.iter().map(|rect| self.ifs_snapshot(*rect)).collect();
            let mut truths: Vec<std::sync::Arc<Vec<bool>>> = Vec::with_capacity(snapshots.len());
            for (i, snapshot) in snapshots.iter().enumerate() {
                truths.push(self.ifs_truth(rects[i], snapshot, &criteria[i], &fn_criteria[i]));
            }
            let count = (0..snapshots[0].ids.len())
                .filter(|&index| {
                    snapshots.iter().zip(truths.iter()).all(|(snapshot, truth)| truth[snapshot.ids[index] as usize])
                })
                .count();
            self.end_rect_walk(covered);
            return CalcResult::Number(count as f64);
        }
        for row in left_row..right_row + 1 {
            if open_row && row > max_row {
                // If the row is larger than the max row in the sheet then all cells are empty.
                // We compute it only once
                let mut is_true = true;
                for fn_criterion in fn_criteria.iter() {
                    if !fn_criterion(&CalcResult::EmptyCell) {
                        is_true = false;
                        break;
                    }
                }
                if is_true {
                    total += ((LAST_ROW - max_row) * (right_column - left_column + 1)) as f64;
                }
                break;
            }
            for column in left_column..right_column + 1 {
                if open_column && column > max_column {
                    // If the column is larger than the max column in the sheet then all cells are empty.
                    // We compute it only once
                    let mut is_true = true;
                    for fn_criterion in fn_criteria.iter() {
                        if !fn_criterion(&CalcResult::EmptyCell) {
                            is_true = false;
                            break;
                        }
                    }
                    if is_true {
                        total += (LAST_COLUMN - max_column) as f64;
                    }
                    break;
                }
                let mut is_true = true;
                for case_index in 0..case_count {
                    // We check if value in range n meets criterion n
                    let range = &ranges[case_index];
                    let fn_criterion = &fn_criteria[case_index];
                    let value = self.evaluate_cell(CellReferenceIndex {
                        sheet: range.left.sheet,
                        row: range.left.row + row - first_range.left.row,
                        column: range.left.column + column - first_range.left.column,
                    });
                    if !fn_criterion(&value) {
                        is_true = false;
                        break;
                    }
                }
                if is_true {
                    total += 1.0;
                }
            }
        }
        self.end_rect_walk(covered);
        CalcResult::Number(total)
    }

    pub(crate) fn apply_ifs<F>(
        &mut self,
        args: &[Node],
        cell: CellReferenceIndex,
        apply: F,
    ) -> Result<(), CalcResult>
    where
        F: FnMut(f64),
    {
        let args_count = args.len();
        if args_count < 3 || args_count.is_multiple_of(2) {
            return Err(CalcResult::new_args_number_error(cell));
        }
        let arg_0 = self.evaluate_node_in_context(&args[0], cell);
        if arg_0.is_error() {
            return Err(arg_0);
        }
        let sum_range = if let CalcResult::Range { left, right } = arg_0 {
            if left.sheet != right.sheet {
                return Err(CalcResult::new_error(
                    Error::VALUE,
                    cell,
                    "Ranges are in different sheets".to_string(),
                ));
            }
            Range { left, right }
        } else {
            return Err(CalcResult::new_error(
                Error::VALUE,
                cell,
                "Expected a range".to_string(),
            ));
        };

        let case_count = (args_count - 1) / 2;
        // NB: this is a beautiful example of the borrow checker
        // The order of these two definitions cannot be swapped.
        let mut criteria = Vec::new();
        let mut fn_criteria = Vec::new();
        let ranges = &mut Vec::new();
        for case_index in 1..=case_count {
            let criterion = self.evaluate_node_in_context(&args[case_index * 2], cell);
            // NB: criterion might be an error. That's ok
            criteria.push(criterion);
            // NB: We cannot do:
            // fn_criteria.push(build_criteria(&criterion));
            // because criterion doesn't live long enough
            let result = self.evaluate_node_in_context(&args[case_index * 2 - 1], cell);
            if result.is_error() {
                return Err(result);
            }
            if let CalcResult::Range { left, right } = result {
                if left.sheet != right.sheet {
                    return Err(CalcResult::new_error(
                        Error::VALUE,
                        cell,
                        "Ranges are in different sheets".to_string(),
                    ));
                }
                // TODO test ranges are of the same size as sum_range
                ranges.push(Range { left, right });
            } else {
                return Err(CalcResult::new_error(
                    Error::VALUE,
                    cell,
                    "Expected a range".to_string(),
                ));
            }
        }
        for criterion in criteria.iter() {
            fn_criteria.push(build_criteria(criterion, self.locale));
        }

        self.run_ifs(&sum_range, ranges.as_slice(), &fn_criteria, &criteria, cell, apply)
    }

    /// Walks `sum_range` and applies `apply` to every numeric cell whose parallel
    /// cell in each criteria range satisfies the matching criterion. `ranges` and
    /// `fn_criteria` are parallel (one criteria range and one predicate per case).
    ///
    /// Shared by [`Model::apply_ifs`] and the array-criteria path of SUMIF.
    pub(crate) fn run_ifs<F>(
        &mut self,
        sum_range: &Range,
        ranges: &[Range],
        fn_criteria: &[Criterion<'_>],
        criteria_values: &[CalcResult],
        cell: CellReferenceIndex,
        mut apply: F,
    ) -> Result<(), CalcResult>
    where
        F: FnMut(f64),
    {
        let left_row = sum_range.left.row;
        let left_column = sum_range.left.column;
        let mut right_row = sum_range.right.row;
        let mut right_column = sum_range.right.column;

        match self.clip_to_used_area(
            sum_range.left.sheet,
            left_row,
            left_column,
            right_row,
            right_column,
        ) {
            Ok((r, c)) => {
                right_row = r;
                right_column = c;
            }
            Err(message) => return Err(CalcResult::new_error(Error::ERROR, cell, message)),
        }

        // Весь обход — одна запись о чтении прямоугольников (диапазона сумм и параллельных диапазонов
        // условий), а не по записи на каждую из миллионов прочитанных ячеек.
        let mut rects = vec![(sum_range.left.sheet, left_row, left_column, right_row, right_column)];
        for range in ranges {
            rects.push((
                range.left.sheet,
                range.left.row,
                range.left.column,
                range.left.row + right_row - left_row,
                range.left.column + right_column - left_column,
            ));
        }
        let covered = self.begin_rect_walk(&rects);
        let dims = (left_row, left_column, right_row, right_column);
        // Вне прохода пересчёта (условное форматирование при загрузке и т. п.) снимки не нужны.
        let result = if self.evaluation.in_pass && self.evaluation.ifs_snapshots {
            self.snapshot_ifs(&rects, fn_criteria, criteria_values, cell, &mut apply)
        } else {
            self.walk_ifs(sum_range, ranges, fn_criteria, cell, &mut apply, dims)
        };
        self.end_rect_walk(covered);
        result
    }

    /// Снимок прямоугольника: читает его ячейки (как обход) и кладёт в кэш прохода, если значения окончательные.
    fn ifs_snapshot(
        &mut self,
        rect: (u32, i32, i32, i32, i32),
    ) -> std::sync::Arc<IfsSnapshot> {
        if let Some(snapshot) = self.evaluation.ifs_cache.get(&rect) {
            return snapshot.clone();
        }
        let (sheet, row1, column1, row2, column2) = rect;
        let size = ((row2 - row1 + 1).max(0) as usize) * ((column2 - column1 + 1).max(0) as usize);
        let mut ids = Vec::with_capacity(size);
        let mut distinct: Vec<CalcResult> = Vec::new();
        let mut known: std::collections::HashMap<IfsKey, u32> = std::collections::HashMap::new();
        for row in row1..=row2 {
            for column in column1..=column2 {
                let value = self.evaluate_cell(CellReferenceIndex { sheet, row, column });
                let key = match &value {
                    CalcResult::Number(n) => Some(IfsKey::Number(n.to_bits())),
                    CalcResult::String(s) => Some(IfsKey::Text(s.clone())),
                    CalcResult::Boolean(b) => Some(IfsKey::Boolean(*b)),
                    CalcResult::EmptyCell => Some(IfsKey::Empty),
                    _ => None,
                };
                let id = match key.and_then(|key| known.get(&key).copied().ok_or(key).ok()) {
                    Some(id) => id,
                    None => {
                        let id = distinct.len() as u32;
                        distinct.push(value);
                        // Значение только что добавлено: запоминаем его ключ (ошибки и прочее не склеиваются).
                        match &distinct[id as usize] {
                            CalcResult::Number(n) => {
                                known.insert(IfsKey::Number(n.to_bits()), id);
                            }
                            CalcResult::String(s) => {
                                known.insert(IfsKey::Text(s.clone()), id);
                            }
                            CalcResult::Boolean(b) => {
                                known.insert(IfsKey::Boolean(*b), id);
                            }
                            CalcResult::EmptyCell => {
                                known.insert(IfsKey::Empty, id);
                            }
                            _ => {}
                        }
                        id
                    }
                };
                ids.push(id);
            }
        }
        let snapshot = std::sync::Arc::new(IfsSnapshot { ids, distinct });
        // Как `exact_lookup_cached`: кэшируем, только если значения окончательны для прохода: нет ожидающего
        // перезапуска и размотки, и ни одна ячейка прямоугольника сейчас не вычисляется (круговая ссылка).
        let state = &self.evaluation;
        let in_progress = state.stack.iter().any(|c| {
            c.sheet == sheet && (row1..=row2).contains(&c.row) && (column1..=column2).contains(&c.column)
        });
        if state.restart.is_none() && !state.unwinding && !in_progress {
            self.evaluation.ifs_cache.insert(rect, snapshot.clone());
        }
        snapshot
    }

    /// Какие уникальные значения снимка удовлетворяют условию. Для одного и того же значения условия и
    /// того же (окончательного) снимка ответ один за проход: он берётся из кэша.
    fn ifs_truth(
        &mut self,
        rect: (u32, i32, i32, i32, i32),
        snapshot: &std::sync::Arc<IfsSnapshot>,
        criterion_value: &CalcResult,
        criterion: &Criterion<'_>,
    ) -> std::sync::Arc<Vec<bool>> {
        let final_snapshot = self.evaluation.ifs_cache.get(&rect).is_some_and(|c| std::sync::Arc::ptr_eq(c, snapshot));
        let key = if final_snapshot { IfsKey::of(criterion_value) } else { None };
        if let Some(key) = &key {
            if let Some(truth) = self.evaluation.ifs_truth.get(&(rect, key.clone())) {
                return truth.clone();
            }
        }
        let truth = std::sync::Arc::new(snapshot.criteria_truth(criterion));
        if let Some(key) = key {
            self.evaluation.ifs_truth.insert((rect, key), truth.clone());
        }
        truth
    }

    /// То же, что `walk_ifs`, но по снимкам прямоугольников: условие считается по уникальным значениям.
    /// `rects[0]` — диапазон сумм, остальные — диапазоны условий, по порядку `fn_criteria`.
    fn snapshot_ifs<F>(
        &mut self,
        rects: &[(u32, i32, i32, i32, i32)],
        fn_criteria: &[Criterion<'_>],
        criteria_values: &[CalcResult],
        _cell: CellReferenceIndex,
        apply: &mut F,
    ) -> Result<(), CalcResult>
    where
        F: FnMut(f64),
    {
        // Сначала диапазоны условий, потом суммы — в том порядке, в котором их читал обход по ячейкам.
        let criteria: Vec<std::sync::Arc<IfsSnapshot>> =
            rects[1..].iter().map(|rect| self.ifs_snapshot(*rect)).collect();
        let sums = self.ifs_snapshot(rects[0]);
        let mut truths: Vec<std::sync::Arc<Vec<bool>>> = Vec::with_capacity(criteria.len());
        for (i, snapshot) in criteria.iter().enumerate() {
            truths.push(self.ifs_truth(rects[i + 1], snapshot, &criteria_values[i], &fn_criteria[i]));
        }
        for (index, sum_id) in sums.ids.iter().enumerate() {
            let matches = criteria
                .iter()
                .zip(truths.iter())
                .all(|(snapshot, truth)| truth[snapshot.ids[index] as usize]);
            if matches {
                match &sums.distinct[*sum_id as usize] {
                    CalcResult::Number(n) => apply(*n),
                    error @ CalcResult::Error { .. } => return Err(error.clone()),
                    _ => {}
                }
            }
        }
        Ok(())
    }

    fn walk_ifs<F>(
        &mut self,
        sum_range: &Range,
        ranges: &[Range],
        fn_criteria: &[Criterion<'_>],
        cell: CellReferenceIndex,
        apply: &mut F,
        (left_row, left_column, right_row, right_column): (i32, i32, i32, i32),
    ) -> Result<(), CalcResult>
    where
        F: FnMut(f64),
    {
        let _ = cell;
        for row in left_row..right_row + 1 {
            for column in left_column..right_column + 1 {
                let mut is_true = true;
                for (range, fn_criterion) in ranges.iter().zip(fn_criteria.iter()) {
                    // We check if value in range n meets criterion n
                    let value = self.evaluate_cell(CellReferenceIndex {
                        sheet: range.left.sheet,
                        row: range.left.row + row - sum_range.left.row,
                        column: range.left.column + column - sum_range.left.column,
                    });
                    if !fn_criterion(&value) {
                        is_true = false;
                        break;
                    }
                }
                if is_true {
                    let v = self.evaluate_cell(CellReferenceIndex {
                        sheet: sum_range.left.sheet,
                        row,
                        column,
                    });
                    match v {
                        CalcResult::Number(n) => apply(n),
                        CalcResult::Error { .. } => return Err(v),
                        _ => {}
                    }
                }
            }
        }
        Ok(())
    }

    /// Evaluates `node` and requires it to be a single-sheet range.
    fn node_to_range(
        &mut self,
        node: &Node,
        cell: CellReferenceIndex,
    ) -> Result<Range, CalcResult> {
        let value = self.evaluate_node_in_context(node, cell);
        if value.is_error() {
            return Err(value);
        }
        if let CalcResult::Range { left, right } = value {
            if left.sheet != right.sheet {
                return Err(CalcResult::new_error(
                    Error::VALUE,
                    cell,
                    "Ranges are in different sheets".to_string(),
                ));
            }
            Ok(Range { left, right })
        } else {
            Err(CalcResult::new_error(
                Error::VALUE,
                cell,
                "Expected a range".to_string(),
            ))
        }
    }

    /// SUMIF where the `criteria` argument may be a single value, a range or an
    /// array. A scalar criterion yields a single sum; a range or array criterion
    /// spills one sum per criterion element, preserving the criteria's shape.
    pub(crate) fn sumif(
        &mut self,
        criteria_range: &Node,
        criteria: &Node,
        sum_range: &Node,
        cell: CellReferenceIndex,
    ) -> CalcResult {
        // Collect the criteria into a 2-D grid of scalar values. A scalar
        // criterion takes the ordinary (non-spilling) SUMIFS path.
        let criteria_grid: Vec<Vec<CalcResult>> = match self
            .evaluate_node_in_context(criteria, cell)
        {
            CalcResult::Range { left, right } => {
                if left.sheet != right.sheet {
                    return CalcResult::new_error(
                        Error::VALUE,
                        cell,
                        "Ranges are in different sheets".to_string(),
                    );
                }
                let mut grid = Vec::new();
                for r in left.row..=right.row {
                    let mut row = Vec::new();
                    for c in left.column..=right.column {
                        row.push(self.evaluate_cell(CellReferenceIndex {
                            sheet: left.sheet,
                            row: r,
                            column: c,
                        }));
                    }
                    grid.push(row);
                }
                grid
            }
            CalcResult::Array(array) => array
                .iter()
                .map(|row| {
                    row.iter()
                        .map(|node| array_node_to_calc_result(node, cell))
                        .collect()
                })
                .collect(),
            _ => {
                // Single criterion: delegate to SUMIFS, which returns a scalar.
                let arguments = vec![sum_range.clone(), criteria_range.clone(), criteria.clone()];
                return self.fn_sumifs(&arguments, cell);
            }
        };

        // Range/array criteria: resolve the ranges once, then compute one sum
        // per criterion and spill the results.
        let sum_range = match self.node_to_range(sum_range, cell) {
            Ok(r) => r,
            Err(e) => return e,
        };
        let criteria_range = match self.node_to_range(criteria_range, cell) {
            Ok(r) => r,
            Err(e) => return e,
        };

        let mut output: Vec<Vec<ArrayNode>> = Vec::with_capacity(criteria_grid.len());
        for criteria_row in &criteria_grid {
            let mut out_row: Vec<ArrayNode> = Vec::with_capacity(criteria_row.len());
            for criterion in criteria_row {
                let fn_criteria = [build_criteria(criterion, self.locale)];
                let mut total = 0.0;
                let node = match self.run_ifs(
                    &sum_range,
                    std::slice::from_ref(&criteria_range),
                    &fn_criteria,
                    std::slice::from_ref(criterion),
                    cell,
                    |v| total += v,
                ) {
                    Ok(()) => ArrayNode::Number(total),
                    Err(CalcResult::Error { error, .. }) => ArrayNode::Error(error),
                    Err(_) => ArrayNode::Error(Error::ERROR),
                };
                out_row.push(node);
            }
            output.push(out_row);
        }
        CalcResult::Array(output)
    }

    pub(crate) fn fn_averageifs(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        let mut total = 0.0;
        let mut count = 0.0;

        let average = |value: f64| {
            total += value;
            count += 1.0;
        };
        if let Err(e) = self.apply_ifs(args, cell, average) {
            return e;
        }

        if count == 0.0 {
            return CalcResult::Error {
                error: Error::DIV,
                origin: cell,
                message: "division by 0".to_string(),
            };
        }
        CalcResult::Number(total / count)
    }

    pub(crate) fn fn_minifs(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        let mut min = f64::INFINITY;
        let apply_min = |value: f64| min = value.min(min);
        if let Err(e) = self.apply_ifs(args, cell, apply_min) {
            return e;
        }

        if min.is_infinite() {
            min = 0.0;
        }
        CalcResult::Number(min)
    }

    pub(crate) fn fn_maxifs(&mut self, args: &[Node], cell: CellReferenceIndex) -> CalcResult {
        let mut max = -f64::INFINITY;
        let apply_max = |value: f64| max = value.max(max);
        if let Err(e) = self.apply_ifs(args, cell, apply_max) {
            return e;
        }
        if max.is_infinite() {
            max = 0.0;
        }
        CalcResult::Number(max)
    }
}
