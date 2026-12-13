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
use ironcalc_base::types::{Comment, SheetState, Style};
use ironcalc_base::Model;
use quick_xml::events::{BytesStart, Event};
use quick_xml::XmlVersion;

use super::ods_style::{attr, Styles};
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
    style: Option<String>,
    comment: Option<(String, String)>,
}

struct RowState {
    repeat: i32,
    hidden: bool,
    height: Option<f64>,
    cells: Vec<(i32, Option<Val>, Option<String>)>,
    comments: Vec<(i32, String, String)>,
    merges: Vec<(i32, i32, i32)>,
}

fn qname(e: &BytesStart) -> String {
    e.name().as_ref().to_string()
}

fn attr_int(e: &BytesStart, name: &str, default: i32) -> i32 {
    attr(e, name)
        .and_then(|v| v.parse::<i64>().ok())
        .map(|v| v.clamp(1, i32::MAX as i64) as i32)
        .unwrap_or(default)
}

struct Parser<'a> {
    m: Model<'a>,
    styles: Styles,
    base_style: Style,
    style_cache: HashMap<String, Option<Style>>,
    col_defaults: Vec<(i32, i32, String)>,
    annot: Option<(Vec<String>, String)>,
    creator: Option<String>,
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
    merges: Vec<(u32, i32, i32, i32, i32)>,
    hidden_sheets: Vec<u32>,
    skipped_cells: usize,
    names: Vec<(String, String)>,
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
        self.col_defaults.clear();
        if let Some(s) = attr(e, "table:style-name").and_then(|n| self.styles.styles.get(&n)) {
            if s.sheet_hidden {
                self.hidden_sheets.push(idx);
            }
        }
        Ok(())
    }

    fn start_column(&mut self, e: &BytesStart) {
        let rep = attr_int(e, "table:number-columns-repeated", 1);
        // ширина в «знаках» Excel (7 пикселей на знак и 5 запаса) и в единицах движка (9 на знак), как у xlsx;
        // стандартная ширина Excel (64 пикселя) остаётся шириной по умолчанию
        let width = attr(e, "table:style-name")
            .and_then(|n| self.styles.styles.get(&n).and_then(|s| s.column_width))
            .filter(|px| (px - 64.0).abs() > 1.0)
            .map(|px| ((px - 5.0) / 7.0).max(0.0) * 9.0);
        let hidden = matches!(
            attr(e, "table:visibility").as_deref(),
            Some("collapse") | Some("filter")
        );
        if let Some(n) = attr(e, "table:default-cell-style-name") {
            let end = self.next_col.saturating_add(rep) - 1;
            self.col_defaults.push((self.next_col, end, n));
        }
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
        let style = attr(e, "table:style-name").and_then(|n| self.styles.styles.get(&n).cloned());
        let height = style.as_ref().and_then(|s| {
            if s.optimal_row_height {
                None
            } else {
                // пиксели → пункты → единицы движка (как для xlsx: пункты × 1,5625)
                s.row_height.map(|px| px * 0.75 * 1.5625)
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
            comments: Vec::new(),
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
        let has_values = row.cells.iter().any(|c| c.1.is_some());
        let n_styled = if row.repeat > MAX_STYLE_REPEAT && !has_values {
            0
        } else {
            row.repeat
        };
        let mut skipped_style = false;
        let last = if row.repeat > 1000 && !has_values && n_styled == 0 { first } else { last };
        for (k, r) in (first..=last).enumerate() {
            if styled && (k as i32) < n_styled {
                if let Some(h) = row.height {
                    let _ = self.m.set_row_height(sheet, r, h);
                }
                if row.hidden {
                    let _ = self.m.set_row_hidden(sheet, r, true);
                }
            }
            let skip_empty = row.repeat > 1000;
            for (c, v, st) in &row.cells {
                if v.is_none() && skip_empty {
                    skipped_style = true;
                    continue;
                }
                self.put(sheet, r, *c, v.as_ref(), st.as_deref());
            }
        }
        if skipped_style {
            self.lose("оформление пустых ячеек в длинных диапазонах строк");
        }
        for (c, text, author) in &row.comments {
            let col_name = ironcalc_base::expressions::utils::number_to_column(*c);
            if let (Some(col_name), Ok(ws)) = (col_name, self.m.workbook.worksheet_mut(sheet)) {
                ws.comments.push(Comment {
                    text: text.clone(),
                    author_name: author.clone(),
                    author_id: None,
                    cell_ref: format!("{col_name}{first}"),
                });
            }
        }
        for &(c, w, h) in &row.merges {
            self.merges.push((sheet, first, c, w, h));
        }
    }

    /// Стиль ячейки по имени (кэш); `None` — отличий от умолчания нет.
    fn style_of(&mut self, name: &str) -> Option<Style> {
        if let Some(s) = self.style_cache.get(name) {
            return s.clone();
        }
        let s = self.styles.cell_style(name, &self.base_style);
        self.style_cache.insert(name.to_string(), s.clone());
        s
    }

    fn put(&mut self, sheet: u32, row: i32, col: i32, v: Option<&Val>, style: Option<&str>) {
        let mut style_val = style.and_then(|n| self.style_of(n));
        let has_format = style_val
            .as_ref()
            .is_some_and(|s| s.num_fmt != self.base_style.num_fmt);
        if let Some(v) = v {
            let fallback = match v {
                Val::Date(_, fmt) => Some(*fmt),
                Val::Duration(_) => Some("[h]:mm:ss"),
                _ => None,
            };
            if let (Some(fmt), false) = (fallback, has_format) {
                let mut st = style_val.take().unwrap_or_else(|| self.base_style.clone());
                st.num_fmt = fmt.to_string();
                style_val = Some(st);
            }
            let res = match v {
                Val::Number(n) | Val::Date(n, _) | Val::Duration(n) => {
                    self.m.update_cell_with_number(sheet, row, col, *n)
                }
                Val::Text(s) => self.m.update_cell_with_text(sheet, row, col, s),
                Val::Bool(b) => self.m.update_cell_with_bool(sheet, row, col, *b),
                Val::Formula(f) => {
                    let text = format!("={f}");
                    match self.m.update_cell_with_formula(sheet, row, col, text.clone()) {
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
        if let Some(st) = style_val {
            let _ = self.m.set_cell_style(sheet, row, col, &st);
        }
    }

    fn start_cell(&mut self, e: &BytesStart, covered: bool) {
        // один проход по атрибутам (ячеек сотни тысяч)
        let mut c = PendingCell {
            col_repeat: 1,
            col_span: 1,
            row_span: 1,
            covered,
            ..Default::default()
        };
        let int = |v: String| v.parse::<i64>().map_or(1, |n| n.clamp(1, i32::MAX as i64) as i32);
        for a in e.attributes().flatten() {
            let key = a.key.as_ref();
            if !matches!(
                key,
                "table:number-columns-repeated"
                    | "table:number-columns-spanned"
                    | "table:number-rows-spanned"
                    | "office:value-type"
                    | "office:value"
                    | "office:date-value"
                    | "office:time-value"
                    | "office:boolean-value"
                    | "office:string-value"
                    | "table:formula"
                    | "table:style-name"
            ) {
                continue;
            }
            let Ok(v) = a.normalized_value(XmlVersion::Implicit1_0) else { continue };
            let v = v.into_owned();
            match key {
                "table:number-columns-repeated" => c.col_repeat = int(v),
                "table:number-columns-spanned" => c.col_span = int(v),
                "table:number-rows-spanned" => c.row_span = int(v),
                "office:value-type" => c.vtype = v,
                "office:value" => c.value = Some(v),
                "office:date-value" => c.date_value = Some(v),
                "office:time-value" => c.time_value = Some(v),
                "office:boolean-value" => c.bool_value = Some(v),
                "office:string-value" => c.string_value = Some(v),
                "table:formula" => c.formula = Some(v),
                _ => c.style = Some(v),
            }
        }
        self.cell = Some(c);
    }

    fn end_cell(&mut self) {
        let Some(c) = self.cell.take() else { return };
        let col = self.next_col;
        self.next_col = self.next_col.saturating_add(c.col_repeat);
        if c.covered || self.row.is_none() {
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
        let has_content = value.is_some() || c.comment.is_some();
        if let Some(row) = self.row.as_mut() {
            if c.col_span > 1 || c.row_span > 1 {
                row.merges.push((col, c.col_span, c.row_span));
            }
        }
        if col > MAX_COLUMNS {
            if has_content {
                self.skipped_cells += 1;
            }
            return;
        }
        // пустые ячейки на всю строку (оформление «хвоста») не разворачиваем
        if !has_content && c.col_repeat > 256 {
            if c.style.as_deref().is_some_and(|n| self.style_of(n).is_some()) {
                self.lose("оформление пустых ячеек в длинных диапазонах столбцов");
            }
            return;
        }
        let end = col.saturating_add(c.col_repeat) - 1;
        for cc in col..=end.min(MAX_COLUMNS) {
            // свой стиль ячейки, иначе стиль столбца по умолчанию
            let name = c.style.clone().or_else(|| self.col_default(cc));
            let styled = name
                .as_deref()
                .is_some_and(|n| self.style_of(n).is_some());
            // пустая ячейка с оформлением (заливка, границы) тоже переносится, кроме «хвостов» на всю строку
            if !has_content && !(styled && c.col_repeat <= 256) {
                if styled {
                    self.lose("оформление пустых ячеек в длинных диапазонах столбцов");
                }
                continue;
            }
            if let Some(row) = self.row.as_mut() {
                row.cells.push((
                    cc,
                    value.as_ref().map(clone_val),
                    if styled { name } else { None },
                ));
            }
        }
        if let Some((t, a)) = c.comment {
            if let Some(row) = self.row.as_mut() {
                row.comments.push((col, t, a));
            }
        }
    }

    fn col_default(&self, col: i32) -> Option<String> {
        self.col_defaults
            .iter()
            .find(|(a, b, _)| (*a..=*b).contains(&col))
            .map(|(_, _, n)| n.clone())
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
    let mut m = m;
    let mut styles = Styles::default();
    if let Some(x) = read_part(&mut zip, "styles.xml") {
        styles.scan(&x);
    }
    styles.scan(&content);
    // шрифт по умолчанию книги — шрифт стиля ячеек по умолчанию файла (как у xlsx)
    let (dname, dsize) = styles.default_font();
    if let Some(def) = m.workbook.styles.fonts.first_mut() {
        if let Some(n) = dname {
            def.name = n;
        }
        if let Some(sz) = dsize {
            def.sz = sz.round() as i32;
        }
    }
    let base_style = m.get_style_for_cell(0, 1, 1).map_err(OdsError::Other)?;
    let mut p = Parser {
        m,
        styles,
        base_style,
        style_cache: HashMap::new(),
        col_defaults: Vec::new(),
        annot: None,
        creator: None,
        sheet_names: Vec::new(),
        sheet: None,
        next_row: 1,
        next_col: 1,
        row: None,
        cell: None,
        ignore: 0,
        para: None,
        losses: vec![
            "оформление, не вошедшее в перенос: поворот текста, отступы, диагональные границы, оформление пустых столбцов и строк за пределами данных".to_string(),
        ],
        merges: Vec::new(),
        hidden_sheets: Vec::new(),
        skipped_cells: 0,
        names: Vec::new(),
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
                            if p.cell.is_some() && !is_empty {
                                p.annot = Some((Vec::new(), String::new()));
                            }
                        }
                        "dc:creator" => {
                            if p.annot.is_some() && !is_empty {
                                p.creator = Some(String::new());
                            }
                        }
                        "text:span" => {
                            if p.para.is_some() && p.annot.is_none() && attr(e, "text:style-name").is_some() {
                                p.lose("форматирование части текста внутри ячейки (цвет, жирный и т.п. у отдельных слов)");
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
                        "table:named-range" => {
                            if let (Some(n), Some(a)) =
                                (attr(e, "table:name"), attr(e, "table:cell-range-address"))
                            {
                                p.names.push((n, openformula_to_excel(&format!("of:=[{a}]"))));
                            }
                        }
                        "table:named-expression" => {
                            if let (Some(n), Some(x)) =
                                (attr(e, "table:name"), attr(e, "table:expression"))
                            {
                                p.names.push((n, openformula_to_excel(&x)));
                            }
                        }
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
                        "table:table" => {
                            p.sheet = None;
                        }
                        "table:table-row" => p.end_row(),
                        "table:table-cell" | "table:covered-table-cell" => p.end_cell(),
                        "text:p" | "text:h" => {
                            if let Some(t) = p.para.take() {
                                if let Some(a) = p.annot.as_mut() {
                                    a.0.push(t);
                                } else if let Some(c) = p.cell.as_mut() {
                                    c.paragraphs.push(t);
                                }
                            }
                        }
                        "dc:creator" => {
                            if let (Some(t), Some(a)) = (p.creator.take(), p.annot.as_mut()) {
                                a.1 = t;
                            }
                        }
                        "office:annotation" => {
                            if let (Some((paras, author)), Some(c)) = (p.annot.take(), p.cell.as_mut()) {
                                let text = paras.join("\n");
                                if !text.is_empty() {
                                    c.comment = Some((text, author));
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            Event::Text(t) => {
                if let Some(s) = p.creator.as_mut() {
                    s.push_str(&t.xml_content(XmlVersion::Implicit1_0));
                }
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

    // именованные диапазоны (глобальные)
    let names = std::mem::take(&mut p.names);
    for (n, f) in names {
        if p.m.new_defined_name(&n, None, &f).is_err() {
            p.lose("именованные диапазоны, которые не удалось перенести");
        }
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
    // скрытые листы (первый видимый остаётся всегда)
    let hidden = std::mem::take(&mut p.hidden_sheets);
    if hidden.len() < p.sheet_names.len() {
        for s in hidden {
            let _ = p.m.set_sheet_state(s, SheetState::Hidden);
        }
    }
    if p.styles.conditional_formats {
        p.lose("условные форматы чисел (по знаку или значению): берётся основная часть");
    }
    if let Some(x) = read_part(&mut zip, "settings.xml") {
        for (sheet_name, cols, rows) in frozen_panes(&x) {
            if let Some(i) = p.sheet_names.iter().position(|n| *n == sheet_name) {
                let _ = p.m.set_frozen_rows(i as u32, rows);
                let _ = p.m.set_frozen_columns(i as u32, cols);
            }
        }
    }
    if p.skipped_cells > 0 {
        p.lose("данные за пределами листа (больше 16 384 столбцов или 1 048 576 строк)");
    }
    Ok((p.m.workbook, p.losses))
}

/// Закрепление областей из `settings.xml`: (имя листа, столбцы, строки).
fn frozen_panes(xml: &[u8]) -> Vec<(String, i32, i32)> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut in_tables = false;
    let mut entry: Option<(String, HashMap<String, String>)> = None;
    let mut item: Option<(String, String)> = None;
    while let Ok(ev) = reader.read_event_into(&mut buf) {
        match &ev {
            Event::Eof => break,
            Event::Start(e) => match e.name().as_ref() {
                "config:config-item-map-named" => {
                    in_tables = attr(e, "config:name").as_deref() == Some("Tables");
                }
                "config:config-item-map-entry" if in_tables => {
                    entry = Some((attr(e, "config:name").unwrap_or_default(), HashMap::new()));
                }
                "config:config-item" if entry.is_some() => {
                    item = Some((attr(e, "config:name").unwrap_or_default(), String::new()));
                }
                _ => {}
            },
            Event::Text(t) => {
                if let Some((_, v)) = item.as_mut() {
                    v.push_str(&t.xml_content(XmlVersion::Implicit1_0));
                }
            }
            Event::End(e) => match e.name().as_ref() {
                "config:config-item" => {
                    if let (Some((k, v)), Some((_, m))) = (item.take(), entry.as_mut()) {
                        m.insert(k, v);
                    }
                }
                "config:config-item-map-entry" => {
                    if let Some((name, m)) = entry.take() {
                        let num = |k: &str| m.get(k).and_then(|v| v.trim().parse::<i32>().ok());
                        let cols = if num("HorizontalSplitMode") == Some(2) {
                            num("HorizontalSplitPosition").unwrap_or(0)
                        } else {
                            0
                        };
                        let rows = if num("VerticalSplitMode") == Some(2) {
                            num("VerticalSplitPosition").unwrap_or(0)
                        } else {
                            0
                        };
                        if cols > 0 || rows > 0 {
                            out.push((name, cols, rows));
                        }
                    }
                }
                "config:config-item-map-named" => in_tables = false,
                _ => {}
            },
            _ => {}
        }
        buf.clear();
    }
    out
}
