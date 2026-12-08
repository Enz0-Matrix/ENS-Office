// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: собственный разбор `.ods` (OpenDocument, LibreOffice, Р7), ADR-033.
//!
//! Шаг 1: листы (в том числе скрытые), значения всех типов, формулы (OpenFormula → наш синтаксис),
//! ширина столбцов и высота строк, скрытые строки и столбцы, объединённые ячейки.
//! Оформление ячеек, закрепление и примечания — следующие шаги; всё, что не переносится,
//! попадает в список потерь, который показывается при открытии (CLAUDE.md: без молчаливых потерь).
//! Исходный файл не изменяется: книга открывается как новая.
//!
//! Зависимости только `zip` и `quick-xml`. При сбое разбора вызывающий код может использовать
//! запасной путь через `calamine` (`other_formats.rs`).

use std::collections::HashMap;
use std::io::{Cursor, Read};

use ironcalc_base::expressions::types::Area;
use ironcalc_base::types::SheetState;
use ironcalc_base::Model;
use quick_xml::events::{BytesStart, Event};
use quick_xml::XmlVersion;

use crate::import::other_formats::{
    excel_date_format, iso_duration, iso_to_serial, openformula_to_excel,
};

const MAX_COLUMNS: i32 = 16_384;
const MAX_ROWS: i32 = 1_048_576;
/// Строки с оформлением, повторённые больше раз, не размножаем (пустые «хвосты» файла).
const MAX_STYLE_REPEAT: i32 = 100_000;

/// Файл не ODS (или повреждён): вызывающий код пробует запасной путь.
/// Файл с паролем: отдельная ошибка, запасной путь не нужен.
pub(crate) enum OdsError {
    Encrypted,
    Other(#[allow(dead_code)] String),
}

impl From<quick_xml::Error> for OdsError {
    fn from(e: quick_xml::Error) -> Self {
        OdsError::Other(format!("XML: {e}"))
    }
}

/// Это ODS-таблица: zip с `mimetype` «application/vnd.oasis.opendocument.spreadsheet».
pub(crate) fn is_ods(bytes: &[u8]) -> bool {
    if !bytes.starts_with(b"PK") {
        return false;
    }
    let Ok(mut zip) = zip::ZipArchive::new(Cursor::new(bytes)) else {
        return false;
    };
    let Ok(mut f) = zip.by_name("mimetype") else {
        return false;
    };
    let mut s = String::new();
    f.read_to_string(&mut s).is_ok() && s.trim() == "application/vnd.oasis.opendocument.spreadsheet"
}

fn read_part(zip: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut f = zip.by_name(name).ok()?;
    let mut v = Vec::new();
    f.read_to_end(&mut v).ok()?;
    Some(v)
}

/// `2.258cm`, `0.5in`, `12pt`, `3mm` → пиксели (96 dpi).
fn length_to_px(s: &str) -> Option<f64> {
    let s = s.trim();
    let split = s
        .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-'))
        .unwrap_or(s.len());
    let n: f64 = s[..split].parse().ok()?;
    let px = match &s[split..] {
        "cm" => n * 96.0 / 2.54,
        "mm" => n * 96.0 / 25.4,
        "in" => n * 96.0,
        "pt" => n * 96.0 / 72.0,
        "pc" => n * 16.0,
        "px" | "" => n,
        _ => return None,
    };
    Some(px)
}

#[derive(Default, Clone)]
struct StyleInfo {
    column_width: Option<f64>,
    row_height: Option<f64>,
    optimal_row_height: bool,
    sheet_hidden: bool,
}

enum Val {
    Number(f64),
    Text(String),
    Bool(bool),
    /// число и формат даты/времени
    Date(f64, &'static str),
    Duration(f64),
    /// текст формулы Excel
    Formula(String),
    /// `of:=` формулу не удалось перевести: остаётся текстом
    Unparsed(String),
}

#[derive(Default)]
struct PendingCell {
    col_repeat: i32,
    col_span: i32,
    row_span: i32,
    vtype: String,
    value: Option<String>,
    date_value: Option<String>,
    time_value: Option<String>,
    bool_value: Option<String>,
    string_value: Option<String>,
    formula: Option<String>,
    covered: bool,
    paragraphs: Vec<String>,
}

struct RowState {
    repeat: i32,
    hidden: bool,
    height: Option<f64>,
    cells: Vec<(i32, Val)>,
    merges: Vec<(i32, i32, i32)>,
}

fn qname(e: &BytesStart) -> String {
    e.name().as_ref().to_string()
}

fn attr(e: &BytesStart, name: &str) -> Option<String> {
    for a in e.attributes().flatten() {
        if a.key.as_ref() == name {
            return a
                .normalized_value(XmlVersion::Implicit1_0)
                .ok()
                .map(|v| v.into_owned());
        }
    }
    None
}

fn attr_int(e: &BytesStart, name: &str, default: i32) -> i32 {
    attr(e, name)
        .and_then(|v| v.parse::<i64>().ok())
        .map(|v| v.clamp(1, i32::MAX as i64) as i32)
        .unwrap_or(default)
}

struct Parser<'a> {
    m: Model<'a>,
    styles: HashMap<String, StyleInfo>,
    cur_style: Option<String>,
    sheet_names: Vec<String>,
    sheet: Option<u32>,
    next_row: i32,
    next_col: i32,
    row: Option<RowState>,
    cell: Option<PendingCell>,
    /// глубина «чужого» содержимого внутри ячейки (примечания, фигуры), его текст не читаем
    ignore: usize,
    /// собирается абзац (`text:p`)
    para: Option<String>,
    losses: Vec<String>,
    date_cells: Vec<(u32, i32, i32, &'static str)>,
    duration_cells: Vec<(u32, i32, i32)>,
    merges: Vec<(u32, i32, i32, i32, i32)>,
    hidden_sheets: Vec<u32>,
    skipped_cells: usize,
}

impl Parser<'_> {
    fn lose(&mut self, what: &str) {
        if !self.losses.iter().any(|l| l == what) {
            self.losses.push(what.to_string());
        }
    }

    fn start_table(&mut self, e: &BytesStart) -> Result<(), OdsError> {
        let name =
            attr(e, "table:name").unwrap_or_else(|| format!("Лист{}", self.sheet_names.len() + 1));
        let idx = if self.sheet_names.is_empty() {
            self.m
                .rename_sheet_by_index(0, &name)
                .map_err(OdsError::Other)?;
            0
        } else {
            self.m.add_sheet(&name).map_err(OdsError::Other)?;
            self.sheet_names.len() as u32
        };
        self.sheet_names.push(name);
        self.sheet = Some(idx);
        self.next_row = 1;
        self.next_col = 1;
        if let Some(s) = attr(e, "table:style-name").and_then(|n| self.styles.get(&n)) {
            if s.sheet_hidden {
                self.hidden_sheets.push(idx);
            }
        }
        Ok(())
    }

    fn start_column(&mut self, e: &BytesStart) {
        let rep = attr_int(e, "table:number-columns-repeated", 1);
        let width = attr(e, "table:style-name")
            .and_then(|n| self.styles.get(&n).and_then(|s| s.column_width));
        let hidden = matches!(
            attr(e, "table:visibility").as_deref(),
            Some("collapse") | Some("filter")
        );
        let (Some(sheet), true) = (self.sheet, self.next_col <= MAX_COLUMNS) else {
            self.next_col = self.next_col.saturating_add(rep);
            return;
        };
        if width.is_some() || hidden {
            let end = (self.next_col.saturating_add(rep) - 1).min(MAX_COLUMNS);
            for c in self.next_col..=end {
                if let Some(w) = width {
                    let _ = self.m.set_column_width(sheet, c, w);
                }
                if hidden {
                    let _ = self.m.set_column_hidden(sheet, c, true);
                }
            }
        }
        self.next_col = self.next_col.saturating_add(rep);
    }

    fn start_row(&mut self, e: &BytesStart) {
        let style = attr(e, "table:style-name").and_then(|n| self.styles.get(&n).cloned());
        let height = style.as_ref().and_then(|s| {
            if s.optimal_row_height {
                None
            } else {
                s.row_height
            }
        });
        self.row = Some(RowState {
            repeat: attr_int(e, "table:number-rows-repeated", 1),
            hidden: matches!(
                attr(e, "table:visibility").as_deref(),
                Some("collapse") | Some("filter")
            ),
            height,
            cells: Vec::new(),
            merges: Vec::new(),
        });
        self.next_col = 1;
    }

    fn end_row(&mut self) {
        let Some(row) = self.row.take() else { return };
        let Some(sheet) = self.sheet else { return };
        let first = self.next_row;
        self.next_row = self.next_row.saturating_add(row.repeat);
        if first > MAX_ROWS {
            if !row.cells.is_empty() {
                self.skipped_cells += row.cells.len();
            }
            return;
        }
        let last = (first.saturating_add(row.repeat) - 1).min(MAX_ROWS);
        // «хвост» из пустых строк с оформлением не размножаем
        let styled = row.hidden || row.height.is_some();
        let n_styled = if row.repeat > MAX_STYLE_REPEAT && row.cells.is_empty() {
            0
        } else {
            row.repeat
        };
        for (k, r) in (first..=last).enumerate() {
            if styled && (k as i32) < n_styled {
                if let Some(h) = row.height {
                    let _ = self.m.set_row_height(sheet, r, h);
                }
                if row.hidden {
                    let _ = self.m.set_row_hidden(sheet, r, true);
                }
            }
            for (c, v) in &row.cells {
                self.put(sheet, r, *c, v);
            }
        }
        for &(c, w, h) in &row.merges {
            self.merges.push((sheet, first, c, w, h));
        }
    }

    fn put(&mut self, sheet: u32, row: i32, col: i32, v: &Val) {
        let res = match v {
            Val::Number(n) => self.m.update_cell_with_number(sheet, row, col, *n),
            Val::Text(s) => self.m.update_cell_with_text(sheet, row, col, s),
            Val::Bool(b) => self.m.update_cell_with_bool(sheet, row, col, *b),
            Val::Date(n, fmt) => {
                self.date_cells.push((sheet, row, col, fmt));
                self.m.update_cell_with_number(sheet, row, col, *n)
            }
            Val::Duration(n) => {
                self.duration_cells.push((sheet, row, col));
                self.m.update_cell_with_number(sheet, row, col, *n)
            }
            Val::Formula(f) => {
                let text = format!("={f}");
                match self.m.set_user_input(sheet, row, col, text.clone()) {
                    Ok(()) => Ok(()),
                    // формула, которую не удалось разобрать, остаётся текстом, а не пропадает
                    Err(_) => {
                        self.lose("формулы, которые не удалось перевести (остались текстом)");
                        self.m.update_cell_with_text(sheet, row, col, &text)
                    }
                }
            }
            Val::Unparsed(t) => {
                self.lose("формулы в нестандартной записи (остались текстом)");
                self.m.update_cell_with_text(sheet, row, col, t)
            }
        };
        let _ = res;
    }

    fn start_cell(&mut self, e: &BytesStart, covered: bool) {
        self.cell = Some(PendingCell {
            col_repeat: attr_int(e, "table:number-columns-repeated", 1),
            col_span: attr_int(e, "table:number-columns-spanned", 1),
            row_span: attr_int(e, "table:number-rows-spanned", 1),
            vtype: attr(e, "office:value-type").unwrap_or_default(),
            value: attr(e, "office:value"),
            date_value: attr(e, "office:date-value"),
            time_value: attr(e, "office:time-value"),
            bool_value: attr(e, "office:boolean-value"),
            string_value: attr(e, "office:string-value"),
            formula: attr(e, "table:formula"),
            covered,
            paragraphs: Vec::new(),
        });
    }

    fn end_cell(&mut self) {
        let Some(c) = self.cell.take() else { return };
        let col = self.next_col;
        self.next_col = self.next_col.saturating_add(c.col_repeat);
        let Some(row) = self.row.as_mut() else { return };
        if c.covered {
            return;
        }
        let text = c.paragraphs.join("\n");
        let value = match c.vtype.as_str() {
            "float" | "percentage" | "currency" => c
                .value
                .as_deref()
                .and_then(|v| v.parse().ok())
                .map(Val::Number),
            "date" => c
                .date_value
                .as_deref()
                .and_then(iso_to_serial)
                .map(|v| Val::Date(v, excel_date_format(v))),
            "time" => c
                .time_value
                .as_deref()
                .and_then(iso_duration)
                .map(Val::Duration),
            "boolean" => c.bool_value.as_deref().map(|b| Val::Bool(b == "true")),
            "string" => {
                let s = c.string_value.clone().unwrap_or(text);
                if s.is_empty() {
                    None
                } else {
                    Some(Val::Text(s))
                }
            }
            _ => None,
        };
        let value = match c.formula.as_deref() {
            Some(f) if f.starts_with("of:") || f.starts_with("oooc:") || f.starts_with('=') => {
                Some(Val::Formula(openformula_to_excel(
                    f.trim_start_matches("oooc:"),
                )))
            }
            Some(f) if !f.trim().is_empty() => Some(Val::Unparsed(f.to_string())),
            _ => value,
        };
        let Some(value) = value else {
            // пустая ячейка; объединение без значения всё равно запоминаем
            if c.col_span > 1 || c.row_span > 1 {
                row.merges.push((col, c.col_span, c.row_span));
            }
            return;
        };
        let end = col.saturating_add(c.col_repeat) - 1;
        if col > MAX_COLUMNS {
            self.skipped_cells += 1;
            return;
        }
        let row = self.row.as_mut().expect("строка открыта");
        for cc in col..=end.min(MAX_COLUMNS) {
            row.cells.push((cc, clone_val(&value)));
        }
        if c.col_span > 1 || c.row_span > 1 {
            row.merges.push((col, c.col_span, c.row_span));
        }
    }
}

fn clone_val(v: &Val) -> Val {
    match v {
        Val::Number(n) => Val::Number(*n),
        Val::Text(s) => Val::Text(s.clone()),
        Val::Bool(b) => Val::Bool(*b),
        Val::Date(n, f) => Val::Date(*n, f),
        Val::Duration(n) => Val::Duration(*n),
        Val::Formula(s) => Val::Formula(s.clone()),
        Val::Unparsed(s) => Val::Unparsed(s.clone()),
    }
}

/// Читает `.ods`. `Err(Encrypted)` — файл с паролем; `Err(Other)` — не удалось (пробуем запасной путь).
pub(crate) fn load<'a>(
    bytes: &[u8],
    name: &'a str,
    tz: &'a str,
) -> Result<(ironcalc_base::types::Workbook, Vec<String>), OdsError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| OdsError::Other(format!("zip: {e}")))?;
    if let Some(manifest) = read_part(&mut zip, "META-INF/manifest.xml") {
        if String::from_utf8_lossy(&manifest).contains("encryption-data") {
            return Err(OdsError::Encrypted);
        }
    }
    let content = read_part(&mut zip, "content.xml")
        .ok_or_else(|| OdsError::Other("нет content.xml".into()))?;
    let m = Model::new_empty(name, "en", tz, "en").map_err(OdsError::Other)?;
    let mut p = Parser {
        m,
        styles: HashMap::new(),
        cur_style: None,
        sheet_names: Vec::new(),
        sheet: None,
        next_row: 1,
        next_col: 1,
        row: None,
        cell: None,
        ignore: 0,
        para: None,
        losses: vec![
            "оформление ячеек (шрифты, цвета, границы, форматы чисел, кроме дат)".to_string(),
            "закрепление областей".to_string(),
        ],
        date_cells: Vec::new(),
        duration_cells: Vec::new(),
        merges: Vec::new(),
        hidden_sheets: Vec::new(),
        skipped_cells: 0,
    };

    let mut reader = quick_xml::Reader::from_reader(content.as_slice());
    let mut buf = Vec::new();
    loop {
        let ev = reader.read_event_into(&mut buf)?;
        match &ev {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => {
                let is_empty = matches!(ev, Event::Empty(_));
                let q = qname(e);
                if p.ignore > 0 {
                    if !is_empty {
                        p.ignore += 1;
                    }
                } else {
                    match q.as_str() {
                        "style:style" => {
                            if let Some(n) = attr(e, "style:name") {
                                p.styles.entry(n.clone()).or_default();
                                if !is_empty {
                                    p.cur_style = Some(n);
                                }
                            }
                        }
                        "style:table-column-properties" => {
                            if let Some(s) = p.cur_style.clone() {
                                let w =
                                    attr(e, "style:column-width").and_then(|v| length_to_px(&v));
                                p.styles.entry(s).or_default().column_width = w;
                            }
                        }
                        "style:table-row-properties" => {
                            if let Some(s) = p.cur_style.clone() {
                                let h = attr(e, "style:row-height")
                                    .and_then(|v| length_to_px(&v))
                                    .or_else(|| {
                                        attr(e, "style:min-row-height")
                                            .and_then(|v| length_to_px(&v))
                                    });
                                let opt = attr(e, "style:use-optimal-row-height").as_deref()
                                    == Some("true");
                                let st = p.styles.entry(s).or_default();
                                st.row_height = h;
                                st.optimal_row_height = opt;
                            }
                        }
                        "style:table-properties" => {
                            if let Some(s) = p.cur_style.clone() {
                                p.styles.entry(s).or_default().sheet_hidden =
                                    attr(e, "table:display").as_deref() == Some("false");
                            }
                        }
                        "table:table" => p.start_table(e)?,
                        "table:table-column" => p.start_column(e),
                        "table:table-row" => {
                            p.start_row(e);
                            if is_empty {
                                p.end_row();
                            }
                        }
                        "table:table-cell" | "table:covered-table-cell" => {
                            if p.row.is_some() {
                                p.start_cell(e, q == "table:covered-table-cell");
                                if is_empty {
                                    p.end_cell();
                                }
                            }
                        }
                        "text:p" | "text:h" => {
                            if p.cell.is_some() && !is_empty {
                                p.para = Some(String::new());
                            } else if p.cell.is_some() {
                                if let Some(c) = p.cell.as_mut() {
                                    c.paragraphs.push(String::new());
                                }
                            }
                        }
                        "text:s" => {
                            if let Some(t) = p.para.as_mut() {
                                let n = attr_int(e, "text:c", 1);
                                t.push_str(&" ".repeat(n.min(1000) as usize));
                            }
                        }
                        "text:tab" => {
                            if let Some(t) = p.para.as_mut() {
                                t.push('\t');
                            }
                        }
                        "text:line-break" => {
                            if let Some(t) = p.para.as_mut() {
                                t.push('\n');
                            }
                        }
                        "office:annotation" => {
                            p.lose("примечания");
                            if !is_empty {
                                p.ignore = 1;
                            }
                        }
                        "draw:frame" | "draw:custom-shape" | "draw:g" | "draw:line"
                        | "draw:rect" | "draw:ellipse" | "draw:polygon" => {
                            // диаграммы лежат внутри draw:frame (draw:object), рисунки — draw:image
                            p.lose("рисунки, фигуры и диаграммы");
                            if !is_empty {
                                p.ignore = 1;
                            }
                        }
                        "table:conditional-formats" | "calcext:conditional-formats" => {
                            p.lose("условное форматирование")
                        }
                        "table:content-validations" => p.lose("проверка данных"),
                        "table:named-expressions" => p.lose("именованные диапазоны"),
                        "table:filter" | "table:database-ranges" => {
                            p.lose("автофильтры и диапазоны базы данных")
                        }
                        _ => {}
                    }
                }
            }
            Event::End(e) => {
                let q = e.name().as_ref().to_string();
                if p.ignore > 0 {
                    p.ignore -= 1;
                } else {
                    match q.as_str() {
                        "style:style" => p.cur_style = None,
                        "table:table" => {
                            p.sheet = None;
                        }
                        "table:table-row" => p.end_row(),
                        "table:table-cell" | "table:covered-table-cell" => p.end_cell(),
                        "text:p" | "text:h" => {
                            if let (Some(t), Some(c)) = (p.para.take(), p.cell.as_mut()) {
                                c.paragraphs.push(t);
                            }
                        }
                        _ => {}
                    }
                }
            }
            Event::Text(t) => {
                if p.ignore == 0 {
                    if let Some(s) = p.para.as_mut() {
                        s.push_str(&t.xml_content(XmlVersion::Implicit1_0));
                    }
                }
            }
            Event::CData(t) => {
                if p.ignore == 0 {
                    if let Some(s) = p.para.as_mut() {
                        s.push_str(&t.xml_content(XmlVersion::Implicit1_0));
                    }
                }
            }
            Event::GeneralRef(r) => {
                if p.ignore == 0 {
                    if let Some(s) = p.para.as_mut() {
                        let text = match r.resolve_char_ref() {
                            Ok(Some(c)) => c.to_string(),
                            _ => quick_xml::escape::resolve_predefined_entity(r)
                                .map(str::to_string)
                                .unwrap_or_default(),
                        };
                        s.push_str(&text);
                    }
                }
            }
            _ => {}
        }
        buf.clear();
    }
    if p.sheet_names.is_empty() {
        return Err(OdsError::Other("В книге нет листов".into()));
    }

    // объединения
    let merges = std::mem::take(&mut p.merges);
    for (sheet, row, col, w, h) in merges {
        let area = Area {
            sheet,
            row,
            column: col,
            width: w,
            height: h,
        };
        if p.m.merge_cells(&area).is_err() {
            p.lose("объединённые ячейки, которые не удалось перенести");
        }
    }
    // форматы дат и времени
    let dates = std::mem::take(&mut p.date_cells);
    let durations = std::mem::take(&mut p.duration_cells);
    for (sheet, row, col, fmt) in dates.into_iter().chain(
        durations
            .into_iter()
            .map(|(s, r, c)| (s, r, c, "[h]:mm:ss")),
    ) {
        if let Ok(mut style) = p.m.get_style_for_cell(sheet, row, col) {
            style.num_fmt = fmt.to_string();
            let _ = p.m.set_cell_style(sheet, row, col, &style);
        }
    }
    // скрытые листы (первый видимый остаётся всегда)
    let hidden = std::mem::take(&mut p.hidden_sheets);
    if hidden.len() < p.sheet_names.len() {
        for s in hidden {
            let _ = p.m.set_sheet_state(s, SheetState::Hidden);
        }
    }
    if p.skipped_cells > 0 {
        p.lose("данные за пределами листа (больше 16 384 столбцов или 1 048 576 строк)");
    }
    Ok((p.m.workbook, p.losses))
}
