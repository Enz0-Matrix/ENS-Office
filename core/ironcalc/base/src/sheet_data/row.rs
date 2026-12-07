//! A row of cells, and how it holds them: as cells, or as nothing but the
//! numbers when that is all there is.

use std::borrow::Cow;

use crate::types::Cell;

/// Rows this short are searched from the left; longer ones by bisection.
const LINEAR_SEARCH_LIMIT: usize = 8;

/// The cells of a row.
#[derive(Debug, Clone)]
pub(super) enum Row {
    /// Any cells, with their column, sorted by column.
    Cells(Vec<(i32, Cell)>),
    /// Numbers in consecutive columns, the first of them in `first_column`.
    Numbers {
        first_column: i32,
        /// The style of the numbers, all but those in `other_styles`.
        style: i32,
        values: Vec<f64>,
        /// The numbers of another style: where each is among `values`, and
        /// its style, in the order of `values`. A sheet of data has a number
        /// here and there shown in its own way, and is no less a sheet of
        /// numbers for it.
        other_styles: Box<[(u32, i32)]>,
    },
    /// Cells that are empty (with a style), numbers, text or booleans, sorted by column, 16 bytes each instead
    /// of 56. A sheet exported from another program is mostly such cells.
    Packed(Vec<Packed>),
}

/// An empty, number, text or boolean cell in 16 bytes (see [`Row::Packed`]).
#[derive(Debug, Clone, Copy)]
pub(super) struct Packed {
    /// The number's bits, the shared string index, the boolean, or 0.
    payload: u64,
    column: i32,
    /// The style shifted left by 2, and the kind in the two low bits.
    style_kind: u32,
}

const KIND_EMPTY: u32 = 0;
const KIND_NUMBER: u32 = 1;
const KIND_TEXT: u32 = 2;
const KIND_BOOL: u32 = 3;
/// Styles that fit beside the kind.
const MAX_PACKED_STYLE: i32 = (1 << 29) - 1;

impl Packed {
    /// The cell in 16 bytes, if it is one of those kinds and its style fits.
    #[inline]
    fn of(column: i32, cell: &Cell) -> Option<Packed> {
        let (payload, s, kind) = match cell {
            Cell::EmptyCell { s } => (0, *s, KIND_EMPTY),
            Cell::NumberCell { v, s } => (v.to_bits(), *s, KIND_NUMBER),
            Cell::SharedString { si, s } => (*si as u32 as u64, *s, KIND_TEXT),
            Cell::BooleanCell { v, s } => (*v as u64, *s, KIND_BOOL),
            _ => return None,
        };
        if !(0..=MAX_PACKED_STYLE).contains(&s) {
            return None;
        }
        Some(Packed { payload, column, style_kind: ((s as u32) << 2) | kind })
    }

    #[inline]
    fn cell(&self) -> Cell {
        let s = (self.style_kind >> 2) as i32;
        match self.style_kind & 3 {
            KIND_EMPTY => Cell::EmptyCell { s },
            KIND_NUMBER => Cell::NumberCell { v: f64::from_bits(self.payload), s },
            KIND_TEXT => Cell::SharedString { si: self.payload as u32 as i32, s },
            _ => Cell::BooleanCell { v: self.payload != 0, s },
        }
    }
}

/// Where the column is among the packed cells, or where it would go.
#[inline]
fn packed_position(cells: &[Packed], column: i32) -> Result<usize, usize> {
    if cells.len() <= LINEAR_SEARCH_LIMIT {
        for (index, c) in cells.iter().enumerate() {
            if c.column >= column {
                return if c.column == column { Ok(index) } else { Err(index) };
            }
        }
        Err(cells.len())
    } else {
        cells.binary_search_by_key(&column, |c| c.column)
    }
}

/// The style of the number at `offset` in a row of numbers.
#[inline]
fn style_at(style: i32, other_styles: &[(u32, i32)], offset: usize) -> i32 {
    if other_styles.is_empty() {
        return style;
    }
    match other_styles.binary_search_by_key(&(offset as u32), |(at, _)| *at) {
        Ok(index) => other_styles[index].1,
        Err(_) => style,
    }
}

impl Default for Row {
    fn default() -> Self {
        Row::Cells(Vec::new())
    }
}

/// Where the column is among the cells, or where it would go.
#[inline]
fn position(cells: &[(i32, Cell)], column: i32) -> Result<usize, usize> {
    if cells.len() <= LINEAR_SEARCH_LIMIT {
        for (index, (c, _)) in cells.iter().enumerate() {
            if *c >= column {
                return if *c == column { Ok(index) } else { Err(index) };
            }
        }
        Err(cells.len())
    } else {
        cells.binary_search_by_key(&column, |(c, _)| *c)
    }
}

/// The cells of a row from some column on, in ascending order of column.
pub(super) enum RowIter<'a> {
    Cells(std::slice::Iter<'a, (i32, Cell)>),
    Packed(std::slice::Iter<'a, Packed>),
    Numbers {
        /// The column of the next value, and where it is in the row.
        column: i32,
        offset: u32,
        style: i32,
        values: std::slice::Iter<'a, f64>,
        /// The numbers of another style from here on.
        other_styles: &'a [(u32, i32)],
    },
}

impl<'a> Iterator for RowIter<'a> {
    type Item = (i32, Cow<'a, Cell>);

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        match self {
            RowIter::Cells(cells) => cells
                .next()
                .map(|(column, cell)| (*column, Cow::Borrowed(cell))),
            RowIter::Packed(cells) => cells.next().map(|c| (c.column, Cow::Owned(c.cell()))),
            RowIter::Numbers {
                column,
                offset,
                style,
                values,
                other_styles,
            } => {
                let v = *values.next()?;
                let s = match other_styles.split_first() {
                    Some(((at, other), rest)) if at == offset => {
                        *other_styles = rest;
                        *other
                    }
                    _ => *style,
                };
                let cell_column = *column;
                *column += 1;
                *offset += 1;
                Some((cell_column, Cow::Owned(Cell::NumberCell { v, s })))
            }
        }
    }
}

impl Row {
    /// The row for these cells, which are sorted by column with no column
    /// given twice: the numbers alone if that is all there is to them.
    pub(super) fn from_cells(cells: Vec<(i32, Cell)>) -> Row {
        match Row::numbers_of(&cells) {
            Some(row) => row,
            None => Row::packed_or_cells(cells),
        }
    }

    /// The cells in 16 bytes each if they are all of the kinds that fit, else as they are.
    fn packed_or_cells(cells: Vec<(i32, Cell)>) -> Row {
        let mut packed = Vec::with_capacity(cells.len());
        for (column, cell) in &cells {
            match Packed::of(*column, cell) {
                Some(p) => packed.push(p),
                None => return Row::Cells(cells),
            }
        }
        Row::Packed(packed)
    }

    /// The row of numbers for these cells, if that is all there is to them.
    fn numbers_of(cells: &[(i32, Cell)]) -> Option<Row> {
        let first_column = match cells.first() {
            Some((column, Cell::NumberCell { .. })) => *column,
            _ => return None,
        };
        // The style most of them have, if most of them have one: the one
        // left standing when each is set against one that differs.
        let mut style = 0;
        let mut lead = 0;
        let mut values = Vec::with_capacity(cells.len());
        for (index, (column, cell)) in cells.iter().enumerate() {
            match cell {
                Cell::NumberCell { v, s }
                    if *column as i64 == first_column as i64 + index as i64 =>
                {
                    values.push(*v);
                    if lead == 0 {
                        style = *s;
                    }
                    lead += if *s == style { 1 } else { -1 };
                }
                _ => return None,
            }
        }
        let other_styles = cells
            .iter()
            .enumerate()
            .filter_map(|(index, (_, cell))| match cell {
                Cell::NumberCell { s, .. } if *s != style => Some((index as u32, *s)),
                _ => None,
            })
            .collect();
        Some(Row::Numbers {
            first_column,
            style,
            values,
            other_styles,
        })
    }

    /// The cells of the row with their column, each one made if need be.
    pub(super) fn to_cells(&self) -> Vec<(i32, Cell)> {
        self.iter()
            .map(|(column, cell)| (column, cell.into_owned()))
            .collect()
    }

    /// The cells of the row, to be changed: a row of numbers becomes a row of
    /// cells first.
    fn cells_mut(&mut self) -> &mut Vec<(i32, Cell)> {
        if !matches!(self, Row::Cells(_)) {
            *self = Row::Cells(self.to_cells());
        }
        match self {
            Row::Cells(cells) => cells,
            // It has just been made into cells
            _ => unreachable!(),
        }
    }

    /// The cell at a column, to be changed in place. A row of numbers becomes
    /// a row of cells first, if the cell is there at all.
    pub(super) fn get_mut(&mut self, column: i32) -> Option<&mut Cell> {
        // A row of numbers stays one if the cell is not there
        self.get(column)?;
        let cells = self.cells_mut();
        let index = position(cells, column).ok()?;
        Some(&mut cells[index].1)
    }

    /// The first and the last column that has a cell, without reading the cells (`None` for a row with none).
    pub(super) fn column_span(&self) -> Option<(i32, i32)> {
        match self {
            Row::Cells(cells) => Some((cells.first()?.0, cells.last()?.0)),
            Row::Packed(cells) => Some((cells.first()?.column, cells.last()?.column)),
            Row::Numbers { first_column, values, .. } => {
                if values.is_empty() { None } else { Some((*first_column, *first_column + values.len() as i32 - 1)) }
            }
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        match self {
            Row::Cells(cells) => cells.is_empty(),
            Row::Packed(cells) => cells.is_empty(),
            Row::Numbers { values, .. } => values.is_empty(),
        }
    }

    /// Where the column is among the numbers of a row of numbers.
    #[inline]
    pub(super) fn offset(first_column: i32, values: &[f64], column: i32) -> Option<usize> {
        let offset = column as i64 - first_column as i64;
        if (0..values.len() as i64).contains(&offset) {
            Some(offset as usize)
        } else {
            None
        }
    }

    #[inline]
    pub(super) fn get(&self, column: i32) -> Option<Cow<'_, Cell>> {
        match self {
            Row::Cells(cells) => {
                let index = position(cells, column).ok()?;
                Some(Cow::Borrowed(&cells[index].1))
            }
            Row::Packed(cells) => {
                let index = packed_position(cells, column).ok()?;
                Some(Cow::Owned(cells[index].cell()))
            }
            Row::Numbers {
                first_column,
                style,
                values,
                other_styles,
            } => {
                let offset = Row::offset(*first_column, values, column)?;
                Some(Cow::Owned(Cell::NumberCell {
                    v: values[offset],
                    s: style_at(*style, other_styles, offset),
                }))
            }
        }
    }

    pub(super) fn iter(&self) -> RowIter<'_> {
        self.iter_from(i32::MIN)
    }

    /// The cells from `first_column` on.
    #[inline]
    pub(super) fn iter_from(&self, first_column: i32) -> RowIter<'_> {
        match self {
            Row::Cells(cells) => {
                let (Ok(start) | Err(start)) = position(cells, first_column);
                RowIter::Cells(cells[start..].iter())
            }
            Row::Packed(cells) => {
                let (Ok(start) | Err(start)) = packed_position(cells, first_column);
                RowIter::Packed(cells[start..].iter())
            }
            Row::Numbers {
                first_column: row_first_column,
                style,
                values,
                other_styles,
            } => {
                let skipped = (first_column as i64 - *row_first_column as i64)
                    .clamp(0, values.len() as i64) as usize;
                let others_skipped =
                    other_styles.partition_point(|(at, _)| (*at as usize) < skipped);
                RowIter::Numbers {
                    column: *row_first_column + skipped as i32,
                    offset: skipped as u32,
                    style: *style,
                    values: values[skipped..].iter(),
                    other_styles: &other_styles[others_skipped..],
                }
            }
        }
    }

    pub(super) fn insert(&mut self, column: i32, cell: Cell) -> Option<Cell> {
        match self {
            Row::Numbers {
                first_column,
                style,
                values,
                other_styles,
            } => {
                // A number in the place of one of the same style, or one of
                // the style of the row right after the last: the row stays
                // what it is.
                if let Cell::NumberCell { v, s } = &cell {
                    if let Some(offset) = Row::offset(*first_column, values, column) {
                        if *s == style_at(*style, other_styles, offset) {
                            let old = std::mem::replace(&mut values[offset], *v);
                            return Some(Cell::NumberCell { v: old, s: *s });
                        }
                    } else if s == style
                        && column as i64 == *first_column as i64 + values.len() as i64
                    {
                        values.push(*v);
                        return None;
                    }
                }
            }
            Row::Packed(cells) => {
                if let Some(p) = Packed::of(column, &cell) {
                    return match packed_position(cells, column) {
                        Ok(index) => Some(std::mem::replace(&mut cells[index], p).cell()),
                        Err(index) => {
                            cells.insert(index, p);
                            None
                        }
                    };
                }
            }
            Row::Cells(cells) => {
                if let (true, Cell::NumberCell { v, s }) = (cells.is_empty(), &cell) {
                    *self = Row::Numbers {
                        first_column: column,
                        style: *s,
                        values: vec![*v],
                        other_styles: Box::default(),
                    };
                    return None;
                }
            }
        }
        let cells = self.cells_mut();
        // Rows are mostly filled from left to right.
        if cells.last().is_none_or(|(last, _)| *last < column) {
            cells.push((column, cell));
            return None;
        }
        match position(cells, column) {
            Ok(index) => Some(std::mem::replace(&mut cells[index].1, cell)),
            Err(index) => {
                cells.insert(index, (column, cell));
                None
            }
        }
    }

    pub(super) fn remove(&mut self, column: i32) -> Option<Cell> {
        if let Row::Numbers {
            first_column,
            style,
            values,
            other_styles,
        } = self
        {
            let offset = Row::offset(*first_column, values, column)?;
            // The last one, if it is of the style of the row
            let last = other_styles.last().map(|(at, _)| *at as usize);
            if offset + 1 == values.len() && last != Some(offset) {
                let v = values.pop()?;
                return Some(Cell::NumberCell { v, s: *style });
            }
        }
        if let Row::Packed(cells) = self {
            let index = packed_position(cells, column).ok()?;
            return Some(cells.remove(index).cell());
        }
        let cells = self.cells_mut();
        let index = position(cells, column).ok()?;
        Some(cells.remove(index).1)
    }
}

/// Two rows are equal when they have the same cells, however they hold them.
impl PartialEq for Row {
    fn eq(&self, other: &Self) -> bool {
        self.iter().eq(other.iter())
    }
}
