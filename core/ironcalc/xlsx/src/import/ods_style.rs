// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: стили ODS (ADR-033, шаг ODS-2): оформление ячеек (шрифт, заливка, границы,
//! выравнивание, перенос), форматы чисел и дат (`number:*-style` → формат Excel).
//!
//! Стили читаются из `styles.xml` и из `content.xml` (до `office:body`). Для ячейки собирается
//! цепочка «родитель → потомок»; применяется только то, что отличается от стиля ячейки по умолчанию
//! файла (так «Liberation Sans 10» из `Default` не превращает каждую ячейку в особый случай).

use std::collections::HashMap;

use ironcalc_base::types::{
    Alignment, BorderItem, BorderStyle, Color, HorizontalAlignment, Style, VerticalAlignment,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::XmlVersion;

fn qname(e: &BytesStart) -> String {
    e.name().as_ref().to_string()
}

pub(super) fn attr(e: &BytesStart, name: &str) -> Option<String> {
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

/// `2.258cm`, `0.5in`, `12pt`, `3mm` → пиксели (96 dpi).
pub(super) fn length_to_px(s: &str) -> Option<f64> {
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

#[derive(Clone, Default, PartialEq)]
struct Side {
    /// `Some(None)` — «none», `Some(Some(..))` — линия, `None` — не задано
    line: Option<Option<(BorderStyle, String)>>,
}

#[derive(Clone, Default)]
struct CellProps {
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    size: Option<f64>,
    color: Option<String>,
    font: Option<String>,
    /// `Some("")` — прозрачная
    fill: Option<String>,
    sides: [Side; 4], // left, right, top, bottom
    wrap: Option<bool>,
    halign: Option<HorizontalAlignment>,
    valign: Option<VerticalAlignment>,
}

#[derive(Clone, Default)]
pub(super) struct StyleInfo {
    family: String,
    parent: Option<String>,
    data_style: Option<String>,
    pub(super) column_width: Option<f64>,
    pub(super) row_height: Option<f64>,
    pub(super) optimal_row_height: bool,
    pub(super) sheet_hidden: bool,
    props: CellProps,
}

#[derive(Default)]
struct DataStyle {
    name: String,
    out: String,
    /// подряд идущие литералы склеиваются в один (две кавычки подряд значили бы «кавычка»)
    pending: String,
    /// внутри date/time-style минуты и месяцы различаются по порядку; здесь достаточно признака
    date_like: bool,
    mapped: bool,
}

#[derive(Default)]
pub(super) struct Styles {
    pub(super) styles: HashMap<String, StyleInfo>,
    formats: HashMap<String, String>,
    default_cell: Option<String>,
    /// найдены условные форматы чисел (`style:map`): берётся основная часть
    pub(super) conditional_formats: bool,
}

fn parse_bool_weight(v: &str) -> bool {
    matches!(v, "bold") || v.parse::<u32>().map(|n| n >= 600).unwrap_or(false)
}

fn parse_color(v: &str) -> Option<String> {
    let v = v.trim();
    if v.len() == 7 && v.starts_with('#') && v[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        Some(v.to_uppercase())
    } else {
        None
    }
}

/// `0.74pt solid #000000` → (стиль, цвет); `none` → None
fn parse_border(v: &str) -> Option<(BorderStyle, String)> {
    let v = v.trim();
    if v == "none" || v == "hidden" || v.is_empty() {
        return None;
    }
    let mut width = 0.75;
    let mut kind = "solid";
    let mut color = "#000000".to_string();
    for part in v.split_whitespace() {
        if let Some(c) = parse_color(part) {
            color = c;
        } else if matches!(part, "solid" | "double" | "dotted" | "dashed" | "dash-dot") {
            kind = part;
        } else if let Some(px) = length_to_px(part) {
            width = px * 72.0 / 96.0;
        }
    }
    let style = match kind {
        "double" => BorderStyle::Double,
        "dotted" => BorderStyle::Dotted,
        "dashed" => BorderStyle::MediumDashed,
        "dash-dot" => BorderStyle::MediumDashDot,
        _ if width <= 1.0 => BorderStyle::Thin,
        _ if width <= 2.0 => BorderStyle::Medium,
        _ => BorderStyle::Thick,
    };
    Some((style, color))
}

/// Литерал формата: безопасные знаки подряд, остальное в кавычках.
fn literal(s: &str, date_like: bool) -> String {
    if s == "%" {
        return "%".to_string();
    }
    if s.is_empty() {
        return String::new();
    }
    if date_like && s.chars().all(|c| matches!(c, '.' | '/' | ':' | '-' | ' ')) {
        return s.to_string();
    }
    format!("\"{}\"", s.replace('"', "\"\""))
}

impl DataStyle {
    fn flush(&mut self) {
        if !self.pending.is_empty() {
            let lit = literal(&self.pending, self.date_like);
            self.out.push_str(&lit);
            self.pending.clear();
        }
    }
}

impl Styles {
    /// Читает стили из `styles.xml` или `content.xml` (останавливается на `office:body`).
    pub(super) fn scan(&mut self, xml: &[u8]) {
        let mut reader = quick_xml::Reader::from_reader(xml);
        let mut buf = Vec::new();
        let mut cur: Option<String> = None;
        let mut data: Option<DataStyle> = None;
        let mut text: Option<String> = None;
        let mut in_currency = false;
        while let Ok(ev) = reader.read_event_into(&mut buf) {
            match &ev {
                Event::Eof => break,
                Event::Start(e) | Event::Empty(e) => {
                    let is_empty = matches!(ev, Event::Empty(_));
                    let q = qname(e);
                    if q == "office:body" {
                        break;
                    }
                    if let Some(d) = data.as_mut() {
                        if !matches!(q.as_str(), "number:text" | "number:currency-symbol") {
                            d.flush();
                        }
                        match q.as_str() {
                            "number:number" => {
                                let places_attr = attr(e, "number:decimal-places");
                                let places: usize = places_attr
                                    .as_deref()
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(0)
                                    .min(30);
                                let min_int: usize = attr(e, "number:min-integer-digits")
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(1)
                                    .clamp(1, 30);
                                let grouping =
                                    attr(e, "number:grouping").as_deref() == Some("true");
                                if places_attr.is_none() && !grouping && min_int == 1 {
                                    // число десятичных знаков не задано: как «Общий» (так пишет LibreOffice для общего формата)
                                    d.out.push_str("General");
                                } else if grouping {
                                    d.out.push_str(&if min_int <= 3 {
                                        "#,##0".to_string()
                                    } else {
                                        format!("#,{}", "0".repeat(min_int))
                                    });
                                } else {
                                    d.out.push_str(&"0".repeat(min_int));
                                }
                                if places > 0 && !(places_attr.is_none()) {
                                    d.out.push('.');
                                    d.out.push_str(&"0".repeat(places));
                                }
                            }
                            "number:scientific-number" => {
                                let places: usize = attr(e, "number:decimal-places")
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(2)
                                    .min(30);
                                let exp: usize = attr(e, "number:min-exponent-digits")
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(2)
                                    .clamp(1, 5);
                                d.out.push('0');
                                if places > 0 {
                                    d.out.push('.');
                                    d.out.push_str(&"0".repeat(places));
                                }
                                d.out.push_str("E+");
                                d.out.push_str(&"0".repeat(exp));
                            }
                            "number:fraction" => {
                                let den: usize = attr(e, "number:min-denominator-digits")
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(1)
                                    .clamp(1, 6);
                                d.out.push_str("# ");
                                d.out.push_str(&"?".repeat(den));
                                d.out.push('/');
                                d.out.push_str(&"?".repeat(den));
                            }
                            "number:text" | "number:currency-symbol" => {
                                if !is_empty {
                                    in_currency = q == "number:currency-symbol";
                                    text = Some(String::new());
                                }
                            }
                            "number:day" => {
                                d.date_like = true;
                                d.out.push_str(if attr(e, "number:style").as_deref() == Some("long")
                                {
                                    "dd"
                                } else {
                                    "d"
                                });
                            }
                            "number:month" => {
                                d.date_like = true;
                                let long = attr(e, "number:style").as_deref() == Some("long");
                                let textual = attr(e, "number:textual").as_deref() == Some("true");
                                d.out.push_str(match (textual, long) {
                                    (true, true) => "mmmm",
                                    (true, false) => "mmm",
                                    (false, true) => "mm",
                                    (false, false) => "m",
                                });
                            }
                            "number:year" => {
                                d.date_like = true;
                                d.out.push_str(if attr(e, "number:style").as_deref() == Some("long")
                                {
                                    "yyyy"
                                } else {
                                    "yy"
                                });
                            }
                            "number:day-of-week" => {
                                d.date_like = true;
                                d.out.push_str(if attr(e, "number:style").as_deref() == Some("long")
                                {
                                    "dddd"
                                } else {
                                    "ddd"
                                });
                            }
                            "number:hours" => {
                                d.date_like = true;
                                let long = attr(e, "number:style").as_deref() == Some("long");
                                let over =
                                    attr(e, "number:truncate-on-overflow").as_deref() == Some("false");
                                d.out.push_str(match (over, long) {
                                    (true, _) => "[h]",
                                    (false, true) => "hh",
                                    (false, false) => "h",
                                });
                            }
                            "number:minutes" => {
                                d.date_like = true;
                                d.out.push_str(if attr(e, "number:style").as_deref() == Some("long")
                                {
                                    "mm"
                                } else {
                                    "m"
                                });
                            }
                            "number:seconds" => {
                                d.date_like = true;
                                d.out.push_str(if attr(e, "number:style").as_deref() == Some("long")
                                {
                                    "ss"
                                } else {
                                    "s"
                                });
                                let places: usize = attr(e, "number:decimal-places")
                                    .and_then(|v| v.parse().ok())
                                    .unwrap_or(0)
                                    .min(6);
                                if places > 0 {
                                    d.out.push('.');
                                    d.out.push_str(&"0".repeat(places));
                                }
                            }
                            "number:am-pm" => {
                                d.date_like = true;
                                d.out.push_str("AM/PM");
                            }
                            "style:map" => {
                                d.mapped = true;
                                self.conditional_formats = true;
                            }
                            _ => {}
                        }
                    } else {
                        match q.as_str() {
                            "number:number-style" | "number:percentage-style"
                            | "number:currency-style" | "number:date-style"
                            | "number:time-style" | "number:text-style"
                            | "number:boolean-style" => {
                                if let Some(name) = attr(e, "style:name") {
                                    let d = DataStyle {
                                        name,
                                        date_like: q == "number:date-style"
                                            || q == "number:time-style",
                                        ..Default::default()
                                    };
                                    if is_empty {
                                        self.formats.insert(d.name, "general".to_string());
                                    } else {
                                        data = Some(d);
                                    }
                                }
                            }
                            "style:style" => {
                                if let Some(n) = attr(e, "style:name") {
                                    let info = self.styles.entry(n.clone()).or_default();
                                    info.family = attr(e, "style:family").unwrap_or_default();
                                    info.parent = attr(e, "style:parent-style-name");
                                    info.data_style = attr(e, "style:data-style-name");
                                    if !is_empty {
                                        cur = Some(n);
                                    }
                                }
                            }
                            "style:default-style"
                                if attr(e, "style:family").as_deref() == Some("table-cell") =>
                            {
                                self.styles
                                    .entry("\u{0}default".to_string())
                                    .or_default()
                                    .family = "table-cell".to_string();
                                self.default_cell = Some("\u{0}default".to_string());
                                if !is_empty {
                                    cur = Some("\u{0}default".to_string());
                                }
                            }
                            _ => {
                                if let Some(name) = cur.clone() {
                                    self.style_child(&name, &q, e);
                                }
                            }
                        }
                    }
                }
                Event::Text(t) => {
                    if let Some(s) = text.as_mut() {
                        s.push_str(&t.xml_content(XmlVersion::Implicit1_0));
                    }
                }
                Event::GeneralRef(r) => {
                    if let Some(s) = text.as_mut() {
                        let t = match r.resolve_char_ref() {
                            Ok(Some(c)) => c.to_string(),
                            _ => quick_xml::escape::resolve_predefined_entity(r)
                                .map(str::to_string)
                                .unwrap_or_default(),
                        };
                        s.push_str(&t);
                    }
                }
                Event::End(e) => {
                    let q = e.name().as_ref().to_string();
                    match q.as_str() {
                        "number:text" | "number:currency-symbol" => {
                            if let (Some(t), Some(d)) = (text.take(), data.as_mut()) {
                                if in_currency {
                                    d.date_like = false;
                                }
                                d.pending.push_str(&t);
                            }
                            in_currency = false;
                        }
                        "number:number-style" | "number:percentage-style"
                        | "number:currency-style" | "number:date-style" | "number:time-style"
                        | "number:text-style" | "number:boolean-style" => {
                            if let Some(mut d) = data.take() {
                                d.flush();
                                let out = if d.out.is_empty() {
                                    "general".to_string()
                                } else {
                                    d.out
                                };
                                // у условного формата (`style:map`) берётся основная часть
                                self.formats.entry(d.name).or_insert(out);
                                let _ = d.mapped;
                            }
                        }
                        "style:style" | "style:default-style" => cur = None,
                        _ => {}
                    }
                }
                _ => {}
            }
            buf.clear();
        }
    }

    fn style_child(&mut self, name: &str, q: &str, e: &BytesStart) {
        let info = self.styles.entry(name.to_string()).or_default();
        match q {
            "style:table-column-properties" => {
                info.column_width = attr(e, "style:column-width").and_then(|v| length_to_px(&v));
            }
            "style:table-row-properties" => {
                info.row_height = attr(e, "style:row-height")
                    .and_then(|v| length_to_px(&v))
                    .or_else(|| attr(e, "style:min-row-height").and_then(|v| length_to_px(&v)));
                info.optimal_row_height =
                    attr(e, "style:use-optimal-row-height").as_deref() == Some("true");
            }
            "style:table-properties" => {
                info.sheet_hidden = attr(e, "table:display").as_deref() == Some("false");
            }
            "style:text-properties" => {
                let p = &mut info.props;
                if let Some(v) = attr(e, "fo:font-weight") {
                    p.bold = Some(parse_bool_weight(&v));
                }
                if let Some(v) = attr(e, "fo:font-style") {
                    p.italic = Some(v == "italic" || v == "oblique");
                }
                if let Some(v) = attr(e, "style:text-underline-style") {
                    p.underline = Some(v != "none");
                }
                if let Some(v) = attr(e, "style:text-line-through-style") {
                    p.strike = Some(v != "none");
                }
                if let Some(v) = attr(e, "fo:font-size") {
                    p.size = length_to_px(&v).map(|px| px * 72.0 / 96.0);
                }
                if let Some(v) = attr(e, "fo:color") {
                    p.color = parse_color(&v);
                }
                if let Some(v) = attr(e, "fo:font-family").or_else(|| attr(e, "style:font-name")) {
                    p.font = Some(v.trim_matches(|c| c == '\'' || c == '"').to_string());
                }
            }
            "style:table-cell-properties" => {
                let p = &mut info.props;
                if let Some(v) = attr(e, "fo:background-color") {
                    p.fill = Some(parse_color(&v).unwrap_or_default());
                }
                if let Some(v) = attr(e, "fo:wrap-option") {
                    p.wrap = Some(v == "wrap");
                }
                if let Some(v) = attr(e, "style:vertical-align") {
                    p.valign = match v.as_str() {
                        "top" => Some(VerticalAlignment::Top),
                        "middle" => Some(VerticalAlignment::Center),
                        "bottom" => Some(VerticalAlignment::Bottom),
                        _ => None,
                    };
                }
                if let Some(v) = attr(e, "fo:border") {
                    let b = parse_border(&v);
                    for s in p.sides.iter_mut() {
                        s.line = Some(b.clone());
                    }
                }
                for (i, n) in [
                    "fo:border-left",
                    "fo:border-right",
                    "fo:border-top",
                    "fo:border-bottom",
                ]
                .iter()
                .enumerate()
                {
                    if let Some(v) = attr(e, n) {
                        p.sides[i].line = Some(parse_border(&v));
                    }
                }
            }
            "style:paragraph-properties" => {
                if let Some(v) = attr(e, "fo:text-align") {
                    info.props.halign = match v.as_str() {
                        "start" | "left" => Some(HorizontalAlignment::Left),
                        "end" | "right" => Some(HorizontalAlignment::Right),
                        "center" => Some(HorizontalAlignment::Center),
                        "justify" => Some(HorizontalAlignment::Justify),
                        _ => None,
                    };
                }
            }
            _ => {}
        }
    }

    /// Цепочка стиля от корня к потомку.
    fn chain(&self, name: &str) -> Vec<&StyleInfo> {
        let mut out = Vec::new();
        let mut cur = Some(name.to_string());
        let mut guard = 0;
        while let Some(n) = cur {
            guard += 1;
            if guard > 16 {
                break;
            }
            match self.styles.get(&n) {
                Some(s) => {
                    out.push(s);
                    cur = s.parent.clone();
                }
                None => break,
            }
        }
        out.reverse();
        out
    }

    fn merged(&self, name: &str) -> (CellProps, Option<String>) {
        let mut props = CellProps::default();
        let mut data = None;
        for s in self.chain(name) {
            let p = &s.props;
            macro_rules! o {
                ($f:ident) => {
                    if p.$f.is_some() {
                        props.$f = p.$f.clone();
                    }
                };
            }
            o!(bold);
            o!(italic);
            o!(underline);
            o!(strike);
            o!(size);
            o!(color);
            o!(font);
            o!(fill);
            o!(wrap);
            o!(halign);
            o!(valign);
            for i in 0..4 {
                if p.sides[i].line.is_some() {
                    props.sides[i] = p.sides[i].clone();
                }
            }
            if s.data_style.is_some() {
                data = s.data_style.clone();
            }
        }
        (props, data)
    }

    /// Шрифт ячейки по умолчанию файла: (имя, кегль в пунктах).
    pub(super) fn default_font(&self) -> (Option<String>, Option<f64>) {
        match self.default_cell.as_ref().and_then(|n| self.styles.get(n)) {
            Some(s) => (s.props.font.clone(), s.props.size),
            None => (None, None),
        }
    }

    /// Стиль ячейки в нашем виде или `None`, если он ничем не отличается от умолчания.
    pub(super) fn cell_style(&self, name: &str, base: &Style) -> Option<Style> {
        if !self.styles.contains_key(name) {
            return None;
        }
        let (p, data) = self.merged(name);
        let (d, _) = match &self.default_cell {
            Some(n) => self.merged(n),
            None => (CellProps::default(), None),
        };
        let mut st = base.clone();
        let mut changed = false;
        macro_rules! diff {
            ($f:ident, $set:expr) => {
                if p.$f.is_some() && p.$f != d.$f {
                    #[allow(clippy::redundant_closure_call)]
                    ($set)(p.$f.clone().unwrap(), &mut st);
                    changed = true;
                }
            };
        }
        diff!(bold, |v, s: &mut Style| s.font.b = v);
        diff!(italic, |v, s: &mut Style| s.font.i = v);
        diff!(underline, |v, s: &mut Style| s.font.u = v);
        diff!(strike, |v, s: &mut Style| s.font.strike = v);
        diff!(size, |v: f64, s: &mut Style| s.font.sz = v.round() as i32);
        diff!(color, |v: String, s: &mut Style| s.font.color = Color::Rgb(v));
        diff!(font, |v: String, s: &mut Style| s.font.name = v);
        diff!(fill, |v: String, s: &mut Style| s.fill.color = if v.is_empty() {
            Color::None
        } else {
            Color::Rgb(v)
        });
        for i in 0..4 {
            if p.sides[i].line.is_some() && p.sides[i] != d.sides[i] {
                let item = p.sides[i].line.clone().unwrap().map(|(style, color)| BorderItem {
                    style,
                    color: Color::Rgb(color),
                });
                match i {
                    0 => st.border.left = item,
                    1 => st.border.right = item,
                    2 => st.border.top = item,
                    _ => st.border.bottom = item,
                }
                changed = true;
            }
        }
        let wrap = p.wrap.filter(|_| p.wrap != d.wrap);
        let halign = p.halign.clone().filter(|_| p.halign != d.halign);
        let valign = p.valign.clone().filter(|_| p.valign != d.valign);
        if wrap.is_some() || halign.is_some() || valign.is_some() {
            let mut a = st.alignment.clone().unwrap_or(Alignment {
                text_rotation: 0,
                horizontal: HorizontalAlignment::General,
                vertical: VerticalAlignment::Bottom,
                wrap_text: false,
            });
            if let Some(w) = wrap {
                a.wrap_text = w;
            }
            if let Some(h) = halign {
                a.horizontal = h;
            }
            if let Some(v) = valign {
                a.vertical = v;
            }
            st.alignment = Some(a);
            changed = true;
        }
        if let Some(fmt) = data.and_then(|n| self.formats.get(&n)) {
            if fmt != "general" {
                st.num_fmt = fmt.clone();
                changed = true;
            }
        }
        changed.then_some(st)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_styles_to_excel_formats() {
        let xml = r#"<office:document-content xmlns:office="o" xmlns:style="s" xmlns:number="n">
<office:automatic-styles>
<number:number-style style:name="A"><number:scientific-number number:decimal-places="2" number:min-exponent-digits="2"/></number:number-style>
<number:number-style style:name="B"><number:number number:decimal-places="1" number:min-integer-digits="3"/><number:text> кг</number:text></number:number-style>
<number:date-style style:name="C"><number:day-of-week number:style="long"/><number:text>, </number:text><number:day/><number:text> </number:text><number:month number:style="long" number:textual="true"/></number:date-style>
<number:time-style style:name="D"><number:hours number:truncate-on-overflow="false"/><number:text>:</number:text><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long" number:decimal-places="1"/></number:time-style>
<number:currency-style style:name="E"><number:number number:decimal-places="2" number:grouping="true"/><number:text> </number:text><number:currency-symbol>₽</number:currency-symbol></number:currency-style>
<style:style style:name="e" style:family="table-cell" style:data-style-name="E"/>
<style:style style:name="a" style:family="table-cell" style:data-style-name="A"/>
<style:style style:name="b" style:family="table-cell" style:data-style-name="B"/>
<style:style style:name="c" style:family="table-cell" style:data-style-name="C"/>
<style:style style:name="d" style:family="table-cell" style:data-style-name="D"/>
</office:automatic-styles><office:body/></office:document-content>"#;
        let mut st = Styles::default();
        st.scan(xml.as_bytes());
        let base = Style::default();
        let f = |n: &str| st.cell_style(n, &base).unwrap().num_fmt;
        assert_eq!(f("a"), "0.00E+00");
        assert_eq!(f("b"), "000.0\" кг\"");
        assert_eq!(f("c"), "dddd\", \"d mmmm");
        assert_eq!(f("d"), "[h]:mm:ss.0");
        assert_eq!(f("e"), "#,##0.00\" ₽\"");
    }
}
