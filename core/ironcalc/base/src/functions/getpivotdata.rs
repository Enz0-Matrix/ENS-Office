//! ENS-Office: `GETPIVOTDATA` (ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ).
//!
//! Значение берётся из ячейки самой сводной: какая строка и какой столбец — по описанию
//! `rowItems` / `colItems` в её XML (так пишет Excel и ENS-Table). Скрытое или не показанное
//! в таблице даёт `#ССЫЛКА!`, как в Excel.

use crate::{
    calc_result::CalcResult,
    expressions::{parser::Node, token::Error, types::CellReferenceIndex},
    model::Model,
};

struct Tag {
    name: String,
    attributes: Vec<(String, String)>,
    closing: bool,
    empty: bool,
}

impl Tag {
    fn get(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
    fn number(&self, name: &str) -> Option<i64> {
        self.get(name).and_then(|v| v.parse().ok())
    }
}

fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let Some(end) = rest.find(';') else { break };
        let entity = &rest[1..end];
        let c = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => entity
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match c {
            Some(c) => out.push(c),
            None => out.push_str(&rest[..=end]),
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

/// Теги XML сводной по порядку. Разбор простой: только имена и атрибуты.
fn tags(xml: &str) -> Vec<Tag> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find('<') {
        rest = &rest[start + 1..];
        if let Some(comment) = rest.strip_prefix("!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        // Конец тега — первый `>` вне кавычек.
        let mut quote = None;
        let end = rest.bytes().position(|b| match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
                false
            }
            None if b == b'"' || b == b'\'' => {
                quote = Some(b);
                false
            }
            None => b == b'>',
        });
        let Some(end) = end else { break };
        let body = &rest[..end];
        rest = &rest[end + 1..];
        if body.starts_with(['?', '!']) {
            continue;
        }
        let closing = body.starts_with('/');
        let empty = body.ends_with('/');
        let body = body.trim_matches('/');
        let name_end = body.find(char::is_whitespace).unwrap_or(body.len());
        let name = body[..name_end]
            .rsplit(':')
            .next()
            .unwrap_or("")
            .to_string();
        let mut attributes = Vec::new();
        let mut tail = &body[name_end..];
        while let Some(eq) = tail.find('=') {
            let key = tail[..eq].trim().to_string();
            let after = tail[eq + 1..].trim_start();
            let Some(q) = after.chars().next().filter(|c| matches!(c, '"' | '\'')) else {
                break;
            };
            let Some(close) = after[1..].find(q) else {
                break;
            };
            attributes.push((key, unescape(&after[1..=close])));
            tail = &after[close + 2..];
        }
        out.push(Tag {
            name,
            attributes,
            closing,
            empty,
        });
    }
    out
}

#[derive(Clone)]
enum Item {
    Number(f64),
    Text(String),
    Blank,
}

#[derive(Default)]
struct Line {
    kind: String,
    data: usize,
    /// Номера значений по полям оси.
    items: Vec<usize>,
}

#[derive(Default)]
struct Layout {
    fields: Vec<(String, Vec<Item>)>,
    /// Для каждого поля сводной: номер значения кэша по номеру элемента.
    pivot_items: Vec<Vec<usize>>,
    rows: Vec<i64>,
    columns: Vec<i64>,
    row_lines: Vec<Line>,
    column_lines: Vec<Line>,
    data: Vec<(String, usize)>,
    /// Поле фильтра отчёта и выбранный элемент.
    pages: Vec<(usize, Option<usize>)>,
    hidden: Vec<Vec<usize>>,
    first_row: i32,
    first_column: i32,
    page_rows: i32,
}

impl Layout {
    fn parse(table: &str, definition: &str) -> Layout {
        let mut out = Layout::default();
        // Кэш: поля и их значения (у группированных — названия групп).
        let mut in_shared = false;
        let mut in_group = false;
        let mut grouped = false;
        for tag in tags(definition) {
            match (tag.name.as_str(), tag.closing) {
                ("cacheField", false) => {
                    out.fields
                        .push((tag.get("name").unwrap_or("").to_string(), Vec::new()));
                    grouped = false;
                }
                ("sharedItems", closing) => in_shared = !closing && !tag.empty,
                ("groupItems", closing) => {
                    in_group = !closing && !tag.empty;
                    if in_group {
                        grouped = true;
                        if let Some(f) = out.fields.last_mut() {
                            f.1.clear();
                        }
                    }
                }
                (kind @ ("s" | "n" | "d" | "b" | "e" | "m"), false)
                    if in_group || (in_shared && !grouped) =>
                {
                    let value = tag.get("v").unwrap_or("");
                    let item = match kind {
                        "n" => value.parse().map_or(Item::Blank, Item::Number),
                        "d" => date_serial(value).map_or(Item::Blank, Item::Number),
                        "m" => Item::Blank,
                        _ => Item::Text(value.to_string()),
                    };
                    if let Some(f) = out.fields.last_mut() {
                        f.1.push(item);
                    }
                }
                _ => {}
            }
        }
        let mut section = String::new();
        let mut line: Option<(Line, usize)> = None;
        let mut previous: Vec<usize> = Vec::new();
        for tag in tags(table) {
            let name = tag.name.as_str();
            match name {
                "location" => {
                    out.first_row = tag.number("firstDataRow").unwrap_or(1) as i32;
                    out.first_column = tag.number("firstDataCol").unwrap_or(1) as i32;
                    let pages = tag.number("rowPageCount").unwrap_or(0) as i32;
                    out.page_rows = if pages > 0 { pages + 1 } else { 0 };
                }
                "rowFields" | "colFields" | "rowItems" | "colItems" | "pivotFields" => {
                    section = if tag.closing || tag.empty {
                        String::new()
                    } else {
                        name.to_string()
                    };
                    previous.clear();
                }
                "pivotField" if !tag.closing => {
                    out.pivot_items.push(Vec::new());
                    out.hidden.push(Vec::new());
                }
                "item" if section == "pivotFields" && tag.get("t").is_none() => {
                    let x = tag.number("x").unwrap_or(0) as usize;
                    if let (Some(items), Some(hidden)) =
                        (out.pivot_items.last_mut(), out.hidden.last_mut())
                    {
                        if tag.get("h") == Some("1") {
                            hidden.push(items.len());
                        }
                        items.push(x);
                    }
                }
                "field" if !tag.closing => {
                    let x = tag.number("x").unwrap_or(0);
                    match section.as_str() {
                        "rowFields" => out.rows.push(x),
                        "colFields" => out.columns.push(x),
                        _ => {}
                    }
                }
                "i" if section == "rowItems" || section == "colItems" => {
                    if !tag.closing {
                        let repeat = tag.number("r").unwrap_or(0) as usize;
                        line = Some((
                            Line {
                                kind: tag.get("t").unwrap_or("").to_string(),
                                data: tag.number("i").unwrap_or(0) as usize,
                                items: previous.iter().copied().take(repeat).collect(),
                            },
                            repeat,
                        ));
                    }
                    if tag.closing || tag.empty {
                        if let Some((done, _)) = line.take() {
                            previous.clone_from(&done.items);
                            if section == "rowItems" {
                                out.row_lines.push(done);
                            } else {
                                out.column_lines.push(done);
                            }
                        }
                    }
                }
                "x" if !tag.closing => {
                    if let Some((current, _)) = line.as_mut() {
                        current.items.push(tag.number("v").unwrap_or(0) as usize);
                    }
                }
                "dataField" if !tag.closing => out.data.push((
                    tag.get("name").unwrap_or("").to_string(),
                    tag.number("fld").unwrap_or(0) as usize,
                )),
                "pageField" if !tag.closing => out.pages.push((
                    tag.number("fld").unwrap_or(0) as usize,
                    tag.number("item").map(|i| i as usize),
                )),
                _ => {}
            }
        }
        out
    }

    fn item(&self, field: usize, element: usize) -> Option<&Item> {
        let x = *self.pivot_items.get(field)?.get(element)?;
        self.fields.get(field)?.1.get(x)
    }

    /// Номер строки (столбца) оси, где стоят ровно запрошенные значения.
    fn find(
        &self,
        axis: &[i64],
        lines: &[Line],
        wanted: &[(usize, Item)],
        data: usize,
    ) -> Option<usize> {
        let asked: Vec<&(usize, Item)> = wanted
            .iter()
            .filter(|(f, _)| axis.contains(&(*f as i64)))
            .collect();
        let values_here = axis.contains(&-2);
        lines.iter().position(|line| {
            if line.kind == "blank" || (values_here && line.data != data) {
                return false;
            }
            let length = if line.kind == "grand" {
                0
            } else {
                line.items.len()
            };
            let shown: Vec<(usize, usize)> = axis
                .iter()
                .zip(line.items.iter().take(length))
                .filter(|(f, _)| **f >= 0)
                .map(|(f, item)| (*f as usize, *item))
                .collect();
            shown.len() == asked.len()
                && asked.iter().all(|(field, value)| {
                    shown.iter().any(|(f, element)| {
                        f == field && self.item(*f, *element).is_some_and(|i| same(i, value))
                    })
                })
        })
    }
}

fn same(item: &Item, wanted: &Item) -> bool {
    match (item, wanted) {
        (Item::Number(a), Item::Number(b)) => a == b,
        (Item::Text(a), Item::Text(b)) => a.to_lowercase() == b.to_lowercase(),
        (Item::Number(a), Item::Text(b)) => b.replace(',', ".").parse() == Ok(*a),
        (Item::Text(a), Item::Number(b)) => a.replace(',', ".").parse() == Ok(*b),
        (Item::Blank, Item::Text(b)) => b.is_empty() || b.to_lowercase() == "(пусто)",
        _ => false,
    }
}

/// `2026-02-15T00:00:00` → порядковый номер даты Excel.
fn date_serial(text: &str) -> Option<f64> {
    let date = chrono::NaiveDate::parse_from_str(text.get(..10)?, "%Y-%m-%d").ok()?;
    let start = chrono::NaiveDate::from_ymd_opt(1899, 12, 30)?;
    Some((date - start).num_days() as f64)
}

impl<'a> Model<'a> {
    pub(crate) fn fn_getpivotdata(
        &mut self,
        args: &[Node],
        cell: CellReferenceIndex,
    ) -> CalcResult {
        if args.len() < 2 || args.len() % 2 != 0 {
            return CalcResult::new_args_number_error(cell);
        }
        // Сводную меняют не ячейки, а «Обновить»: пересчитываем всегда.
        self.record_volatile();
        let data_field = match self.get_string(&args[0], cell) {
            Ok(s) => s.to_lowercase(),
            Err(e) => return e,
        };
        let reference = match self.evaluate_node_with_reference(&args[1], cell) {
            CalcResult::Range { left, .. } => left,
            error @ CalcResult::Error { .. } => return error,
            _ => return CalcResult::new_error(Error::REF, cell, "Not a reference".to_string()),
        };
        let mut wanted: Vec<(String, Item)> = Vec::new();
        for pair in args[2..].chunks(2) {
            let field = match self.get_string(&pair[0], cell) {
                Ok(s) => s.to_lowercase(),
                Err(e) => return e,
            };
            let item = match self.evaluate_node_in_context(&pair[1], cell) {
                CalcResult::Number(n) => Item::Number(n),
                CalcResult::String(s) => Item::Text(s),
                CalcResult::Boolean(b) => Item::Text(if b { "1" } else { "0" }.to_string()),
                CalcResult::EmptyCell | CalcResult::EmptyArg => Item::Text(String::new()),
                CalcResult::Range { left, right } if left == right => {
                    match self.evaluate_cell(left) {
                        CalcResult::Number(n) => Item::Number(n),
                        CalcResult::String(s) => Item::Text(s),
                        error @ CalcResult::Error { .. } => return error,
                        _ => Item::Text(String::new()),
                    }
                }
                error @ CalcResult::Error { .. } => return error,
                _ => return CalcResult::new_error(Error::VALUE, cell, "Bad item".to_string()),
            };
            wanted.push((field, item));
        }
        let missing = || CalcResult::new_error(Error::REF, cell, "GETPIVOTDATA".to_string());
        let found = self
            .workbook
            .worksheets
            .get(reference.sheet as usize)
            .and_then(|sheet| {
                sheet.ens_pivots.iter().find_map(|p| {
                    let [r1, c1, r2, c2] = p.location;
                    // Фильтры отчёта стоят над таблицей и тоже «внутри» сводной (сколько их — в XML).
                    if !(c1..=c2).contains(&reference.column)
                        || reference.row > r2
                        || reference.row < r1 - 64
                    {
                        return None;
                    }
                    let cache = self
                        .workbook
                        .ens_pivot_caches
                        .iter()
                        .find(|c| c.cache_id == p.cache_id)?;
                    let layout = Layout::parse(&p.xml, &cache.definition);
                    (reference.row >= r1 - layout.page_rows).then_some((layout, r1, c1))
                })
            });
        let Some((layout, top, left)) = found else {
            return missing();
        };
        let data = layout
            .data
            .iter()
            .position(|(name, _)| name.to_lowercase() == data_field)
            .or_else(|| {
                layout.data.iter().position(|(_, f)| {
                    layout
                        .fields
                        .get(*f)
                        .is_some_and(|x| x.0.to_lowercase() == data_field)
                })
            });
        let Some(data) = data else {
            return missing();
        };
        let mut asked: Vec<(usize, Item)> = Vec::new();
        for (name, item) in wanted {
            let Some(field) = layout
                .fields
                .iter()
                .position(|f| f.0.to_lowercase() == name)
            else {
                return missing();
            };
            if let Some((_, chosen)) = layout.pages.iter().find(|(f, _)| *f == field) {
                // Фильтр отчёта: годится только то значение, по которому таблица отобрана.
                let visible: Vec<usize> = (0..layout.pivot_items.get(field).map_or(0, Vec::len))
                    .filter(|i| !layout.hidden[field].contains(i))
                    .collect();
                let element = chosen.or(if visible.len() == 1 {
                    Some(visible[0])
                } else {
                    None
                });
                match element.and_then(|e| layout.item(field, e)) {
                    Some(value) if same(value, &item) => continue,
                    _ => return missing(),
                }
            }
            if !layout.rows.contains(&(field as i64)) && !layout.columns.contains(&(field as i64)) {
                return missing();
            }
            asked.push((field, item));
        }
        let (Some(row), Some(column)) = (
            layout.find(&layout.rows, &layout.row_lines, &asked, data),
            layout.find(&layout.columns, &layout.column_lines, &asked, data),
        ) else {
            return missing();
        };
        match self.evaluate_cell(CellReferenceIndex {
            sheet: reference.sheet,
            row: top + layout.first_row + row as i32,
            column: left + layout.first_column + column as i32,
        }) {
            CalcResult::EmptyCell => missing(),
            value => value,
        }
    }
}
