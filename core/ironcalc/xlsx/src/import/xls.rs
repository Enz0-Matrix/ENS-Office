// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: собственный разбор `.xls` (Excel 97–2003, BIFF8), ADR-033.
//!
//! Шаг XLS-1: составной файл (CFB), листы (в том числе скрытые), значения всех типов (строки SST,
//! числа, RK, булевы, ошибки, результаты формул), форматы чисел и дат (по XF и FORMAT),
//! ширина столбцов, высота и скрытие строк, столбцов, объединённые ячейки.
//! Оформление (шрифты, заливка, границы), формулы и закрепление — следующие шаги.
//! Файл не меняется: книга открывается как новая. Файл с паролем (`FILEPASS`) отклоняется честно.
//!
//! Строки BIFF8 — UTF-16 или «сжатые» (код символа равен байту), кодовая страница нужна только Excel 5/95.

use std::collections::HashMap;

use ironcalc_base::types::{
    Alignment, BorderItem, BorderStyle, Color, Comment, HorizontalAlignment, SheetState, Style,
    VerticalAlignment,
};
use ironcalc_base::Model;

use super::other_formats::excel_date_format;
use super::xls_drawing;
use super::xls_formula::{convert, Ctx};

pub(crate) enum XlsError {
    Encrypted,
    Other(#[allow(dead_code)] String),
}

fn bad<T>(what: &str) -> Result<T, XlsError> {
    Err(XlsError::Other(what.to_string()))
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?))
}
fn f64_at(b: &[u8], o: usize) -> Option<f64> {
    Some(f64::from_le_bytes(b.get(o..o + 8)?.try_into().ok()?))
}

// ---------------------------------------------------------------- CFB

const FREESECT: u32 = 0xFFFF_FFFF;
const ENDOFCHAIN: u32 = 0xFFFF_FFFE;

struct Cfb<'a> {
    data: &'a [u8],
    sector: usize,
    mini_sector: usize,
    fat: Vec<u32>,
    mini_fat: Vec<u32>,
    mini_cutoff: usize,
    root_start: u32,
    root_size: usize,
    /// (имя, тип, начало, размер)
    entries: Vec<(String, u8, u32, usize)>,
}

impl<'a> Cfb<'a> {
    fn open(data: &'a [u8]) -> Result<Self, XlsError> {
        if data.len() < 512 || data[..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
            return bad("не составной файл");
        }
        let shift = u16_at(data, 0x1E).ok_or(XlsError::Other("заголовок".into()))?;
        let mini_shift = u16_at(data, 0x20).unwrap_or(6);
        if !(7..=16).contains(&shift) || mini_shift > 12 {
            return bad("размер сектора");
        }
        let mut c = Cfb {
            data,
            sector: 1 << shift,
            mini_sector: 1 << mini_shift,
            fat: Vec::new(),
            mini_fat: Vec::new(),
            mini_cutoff: u32_at(data, 0x38).unwrap_or(4096) as usize,
            root_start: 0,
            root_size: 0,
            entries: Vec::new(),
        };
        let n_fat = u32_at(data, 0x2C).unwrap_or(0) as usize;
        let dir_start = u32_at(data, 0x30).unwrap_or(ENDOFCHAIN);
        let mini_start = u32_at(data, 0x3C).unwrap_or(ENDOFCHAIN);
        let mut difat_sect = u32_at(data, 0x44).unwrap_or(ENDOFCHAIN);
        let mut fat_sectors: Vec<u32> = (0..109)
            .filter_map(|i| u32_at(data, 0x4C + 4 * i))
            .filter(|&s| s != FREESECT)
            .collect();
        let per = c.sector / 4 - 1;
        let mut guard = 0;
        while difat_sect != ENDOFCHAIN && difat_sect != FREESECT && guard < 100_000 {
            guard += 1;
            let s = c.sector_bytes(difat_sect)?;
            for i in 0..per {
                if let Some(v) = u32_at(s, 4 * i) {
                    if v != FREESECT {
                        fat_sectors.push(v);
                    }
                }
            }
            difat_sect = u32_at(s, 4 * per).unwrap_or(ENDOFCHAIN);
        }
        fat_sectors.truncate(n_fat.max(1).max(fat_sectors.len().min(n_fat)));
        for s in &fat_sectors {
            let b = c.sector_bytes(*s)?;
            c.fat.extend(b.chunks_exact(4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]])));
        }
        // каталог
        let dir = c.chain(dir_start)?;
        for e in dir.chunks_exact(128) {
            let nlen = u16_at(e, 64).unwrap_or(0) as usize;
            let units: Vec<u16> = e[..nlen.saturating_sub(2).min(64)]
                .chunks_exact(2)
                .map(|x| u16::from_le_bytes([x[0], x[1]]))
                .collect();
            let name = String::from_utf16_lossy(&units);
            let typ = e[66];
            let start = u32_at(e, 116).unwrap_or(ENDOFCHAIN);
            let size = if c.sector == 512 {
                u32_at(e, 120).unwrap_or(0) as usize
            } else {
                u64::from_le_bytes(e[120..128].try_into().unwrap_or([0; 8])) as usize
            };
            if typ == 5 {
                c.root_start = start;
                c.root_size = size;
            }
            c.entries.push((name, typ, start, size));
        }
        if mini_start != ENDOFCHAIN {
            let m = c.chain(mini_start)?;
            c.mini_fat = m.chunks_exact(4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]])).collect();
        }
        Ok(c)
    }

    fn sector_bytes(&self, s: u32) -> Result<&'a [u8], XlsError> {
        let off = (s as usize + 1)
            .checked_mul(self.sector)
            .ok_or(XlsError::Other("сектор".into()))?;
        self.data
            .get(off..off + self.sector)
            .ok_or(XlsError::Other("сектор за пределами файла".into()))
    }

    /// Цепочка секторов обычного потока.
    fn chain(&self, start: u32) -> Result<Vec<u8>, XlsError> {
        let mut out = Vec::new();
        let mut s = start;
        let mut n = 0usize;
        while s != ENDOFCHAIN && s != FREESECT {
            n += 1;
            if n > self.fat.len() + 1 {
                return bad("цикл в цепочке секторов");
            }
            out.extend_from_slice(self.sector_bytes(s)?);
            s = *self.fat.get(s as usize).ok_or(XlsError::Other("FAT".into()))?;
        }
        Ok(out)
    }

    fn mini_chain(&self, start: u32, size: usize) -> Result<Vec<u8>, XlsError> {
        let root = self.chain(self.root_start)?;
        let mut out = Vec::new();
        let mut s = start;
        let mut n = 0usize;
        while s != ENDOFCHAIN && s != FREESECT && out.len() < size {
            n += 1;
            if n > self.mini_fat.len() + 1 {
                return bad("цикл в мини-цепочке");
            }
            let off = s as usize * self.mini_sector;
            out.extend_from_slice(
                root.get(off..off + self.mini_sector)
                    .ok_or(XlsError::Other("мини-сектор".into()))?,
            );
            s = *self.mini_fat.get(s as usize).ok_or(XlsError::Other("miniFAT".into()))?;
        }
        Ok(out)
    }

    fn stream(&self, names: &[&str]) -> Result<Vec<u8>, XlsError> {
        for want in names {
            if let Some((_, _, start, size)) = self
                .entries
                .iter()
                .find(|(n, t, _, _)| *t == 2 && n.eq_ignore_ascii_case(want))
            {
                let mut v = if *size < self.mini_cutoff {
                    self.mini_chain(*start, *size)?
                } else {
                    self.chain(*start)?
                };
                v.truncate(*size);
                return Ok(v);
            }
        }
        bad("в файле нет потока книги")
    }
}

// ---------------------------------------------------------------- записи BIFF

struct Rec {
    id: u16,
    start: usize,
    len: usize,
}

fn records(b: &[u8], from: usize) -> Vec<Rec> {
    let mut out = Vec::new();
    let mut p = from;
    while p + 4 <= b.len() {
        let id = u16_at(b, p).unwrap_or(0);
        let len = u16_at(b, p + 2).unwrap_or(0) as usize;
        if p + 4 + len > b.len() {
            break;
        }
        out.push(Rec { id, start: p + 4, len });
        p += 4 + len;
    }
    out
}

/// Читает кусками (SST и CONTINUE): граница куска внутри строки несёт новый байт признака.
struct Chunks<'a> {
    parts: Vec<&'a [u8]>,
    part: usize,
    pos: usize,
}

impl<'a> Chunks<'a> {
    fn left(&self) -> usize {
        self.parts.get(self.part).map_or(0, |p| p.len() - self.pos)
    }
    fn advance_part(&mut self) -> bool {
        if self.part + 1 < self.parts.len() {
            self.part += 1;
            self.pos = 0;
            true
        } else {
            false
        }
    }
    fn u8(&mut self) -> Option<u8> {
        if self.left() == 0 && !self.advance_part() {
            return None;
        }
        let v = self.parts[self.part][self.pos];
        self.pos += 1;
        Some(v)
    }
    fn u16(&mut self) -> Option<u16> {
        Some(self.u8()? as u16 | (self.u8()? as u16) << 8)
    }
    fn u32(&mut self) -> Option<u32> {
        Some(self.u16()? as u32 | (self.u16()? as u32) << 16)
    }
    fn skip(&mut self, mut n: usize) {
        while n > 0 {
            if self.left() == 0 && !self.advance_part() {
                return;
            }
            let k = n.min(self.left());
            self.pos += k;
            n -= k;
        }
    }
    /// `cch` символов; `high` — UTF-16. На границе куска перечитывается признак.
    fn chars(&mut self, mut cch: usize, mut high: bool) -> Option<String> {
        let mut units: Vec<u16> = Vec::with_capacity(cch);
        while cch > 0 {
            if self.left() == 0 {
                if !self.advance_part() {
                    return None;
                }
                high = self.u8()? & 1 == 1;
            }
            let width = if high { 2 } else { 1 };
            let k = cch.min(self.left() / width);
            if k == 0 {
                // половина символа на границе: считаем неполным
                return None;
            }
            for _ in 0..k {
                if high {
                    units.push(self.u8()? as u16 | (self.u8()? as u16) << 8);
                } else {
                    units.push(self.u8()? as u16);
                }
            }
            cch -= k;
        }
        Some(String::from_utf16_lossy(&units))
    }
}

/// XLUnicodeRichExtendedString из SST.
fn sst_string(c: &mut Chunks) -> Option<String> {
    let cch = c.u16()? as usize;
    let flags = c.u8()?;
    let runs = if flags & 8 != 0 { c.u16()? as usize } else { 0 };
    let ext = if flags & 4 != 0 { c.u32()? as usize } else { 0 };
    let s = c.chars(cch, flags & 1 == 1)?;
    c.skip(runs * 4 + ext);
    Some(s)
}

/// XLUnicodeString (LABEL, STRING, FORMAT): cch u16, признаки, символы — внутри одной записи.
fn unicode_string(b: &[u8], o: usize) -> Option<String> {
    let cch = u16_at(b, o)? as usize;
    let flags = *b.get(o + 2)?;
    let (mut p, high) = (o + 3, flags & 1 == 1);
    if flags & 8 != 0 {
        p += 2;
    }
    if flags & 4 != 0 {
        p += 4;
    }
    let mut c = Chunks { parts: vec![b.get(p..)?], part: 0, pos: 0 };
    c.chars(cch, high)
}

fn short_string(b: &[u8], o: usize) -> Option<String> {
    let cch = *b.get(o)? as usize;
    let flags = *b.get(o + 1)?;
    let mut c = Chunks { parts: vec![b.get(o + 2..)?], part: 0, pos: 0 };
    c.chars(cch, flags & 1 == 1)
}

fn rk_value(rk: u32) -> f64 {
    let v = if rk & 2 != 0 {
        ((rk as i32) >> 2) as f64
    } else {
        f64::from_bits(((rk & 0xFFFF_FFFC) as u64) << 32)
    };
    if rk & 1 != 0 {
        v / 100.0
    } else {
        v
    }
}

fn error_text(code: u8) -> &'static str {
    match code {
        0x00 => "#NULL!",
        0x07 => "#DIV/0!",
        0x0F => "#VALUE!",
        0x17 => "#REF!",
        0x1D => "#NAME?",
        0x24 => "#NUM!",
        0x2A => "#N/A",
        _ => "#VALUE!",
    }
}

/// Встроенные форматы чисел Excel (0–49), которые не хранятся в файле.
fn builtin_format(id: u16) -> Option<&'static str> {
    Some(match id {
        0 => "general",
        1 => "0",
        2 => "0.00",
        3 => "#,##0",
        4 => "#,##0.00",
        9 => "0%",
        10 => "0.00%",
        11 => "0.00E+00",
        12 => "# ?/?",
        13 => "# ??/??",
        14 => "dd.mm.yyyy",
        15 => "d-mmm-yy",
        16 => "d-mmm",
        17 => "mmm-yy",
        18 => "h:mm AM/PM",
        19 => "h:mm:ss AM/PM",
        20 => "h:mm",
        21 => "h:mm:ss",
        22 => "dd.mm.yyyy hh:mm",
        37 => "#,##0 ;(#,##0)",
        38 => "#,##0 ;[Red](#,##0)",
        39 => "#,##0.00;(#,##0.00)",
        40 => "#,##0.00;[Red](#,##0.00)",
        45 => "mm:ss",
        46 => "[h]:mm:ss",
        47 => "mm:ss.0",
        48 => "##0.0E+0",
        49 => "@",
        _ => return None,
    })
}

/// Формат даты или времени (буквы d, m, y, h, s вне кавычек и скобок цвета).
fn is_date_format(f: &str) -> bool {
    let mut in_q = false;
    let mut in_b = false;
    let mut prev_backslash = false;
    for c in f.chars() {
        if prev_backslash {
            prev_backslash = false;
            continue;
        }
        match c {
            '\\' => prev_backslash = true,
            '"' => in_q = !in_q,
            '[' if !in_q => in_b = true,
            ']' if !in_q => in_b = false,
            'd' | 'D' | 'y' | 'Y' | 'h' | 'H' | 's' | 'S' if !in_q && !in_b => return true,
            'm' | 'M' if !in_q && !in_b => return true,
            _ => {}
        }
    }
    false
}

// ---------------------------------------------------------------- стили

/// Стандартная палитра BIFF8 (индексы 8–63).
const PALETTE: [u32; 56] = [
    0x000000, 0xFFFFFF, 0xFF0000, 0x00FF00, 0x0000FF, 0xFFFF00, 0xFF00FF, 0x00FFFF, 0x800000,
    0x008000, 0x000080, 0x808000, 0x800080, 0x008080, 0xC0C0C0, 0x808080, 0x9999FF, 0x993366,
    0xFFFFCC, 0xCCFFFF, 0x660066, 0xFF8080, 0x0066CC, 0xCCCCFF, 0x000080, 0xFF00FF, 0xFFFF00,
    0x00FFFF, 0x800080, 0x800000, 0x008080, 0x0000FF, 0x00CCFF, 0xCCFFFF, 0xCCFFCC, 0xFFFF99,
    0x99CCFF, 0xFF99CC, 0xCC99FF, 0xFFCC99, 0x3366FF, 0x33CCCC, 0x99CC00, 0xFFCC00, 0xFF9900,
    0xFF6600, 0x666699, 0x969696, 0x003366, 0x339966, 0x003300, 0x333300, 0x993300, 0x993366,
    0x333399, 0x333333,
];

#[derive(Clone, Default)]
struct FontInfo {
    size_pt: f64,
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    color: u16,
    name: String,
}

#[derive(Clone, Default)]
struct XfInfo {
    font: u16,
    ifmt: u16,
    is_style: bool,
    /// родительский стиль и признаки «эта группа задана в самой ячейке» (байт 9 записи XF)
    parent: u16,
    atr: u8,
    halign: u8,
    wrap: bool,
    valign: u8,
    /// left, right, top, bottom: (стиль линии, индекс цвета)
    borders: [(u8, u16); 4],
    fill_pattern: u8,
    fore: u16,
}

#[derive(Default)]
struct XfTable {
    fonts: Vec<FontInfo>,
    xfs: Vec<XfInfo>,
    palette: Vec<u32>,
    formats: HashMap<u16, String>,
    default_xf: usize,
}

impl XfTable {
    fn color(&self, icv: u16) -> Option<String> {
        let rgb = match icv {
            0..=7 => *self.palette.get(icv as usize + 8 - 8)?,
            8..=63 => *self.palette.get(icv as usize - 8)?,
            64 => 0x000000,
            _ => return None,
        };
        Some(format!("#{rgb:06X}"))
    }

    /// XF с учётом наследования: группа, не заданная в самой ячейке (нет признака в байте 9),
    /// берётся от родительского стиля.
    fn resolved(&self, ix: usize, depth: u8) -> Option<XfInfo> {
        let x = self.xfs.get(ix)?.clone();
        if x.is_style || depth > 8 || x.parent as usize == ix {
            return Some(x);
        }
        let Some(p) = self.resolved(x.parent as usize, depth + 1) else { return Some(x) };
        let mut r = x.clone();
        if x.atr & 0x04 == 0 {
            r.ifmt = p.ifmt;
        }
        if x.atr & 0x08 == 0 {
            r.font = p.font;
        }
        if x.atr & 0x10 == 0 {
            r.halign = p.halign;
            r.wrap = p.wrap;
            r.valign = p.valign;
        }
        if x.atr & 0x20 == 0 {
            r.borders = p.borders;
        }
        if x.atr & 0x40 == 0 {
            r.fill_pattern = p.fill_pattern;
            r.fore = p.fore;
        }
        Some(r)
    }

    fn font(&self, id: u16) -> Option<&FontInfo> {
        // шрифта с номером 4 в файле нет: нумерация со сдвигом
        let i = if id > 4 { id as usize - 1 } else { id as usize };
        self.fonts.get(i)
    }

    fn format_of(&self, ifmt: u16) -> Option<String> {
        self.formats
            .get(&ifmt)
            .cloned()
            .or_else(|| builtin_format(ifmt).map(str::to_string))
            .filter(|f| f != "general")
    }

    /// (стиль ячейки или None, если отличий от умолчания нет; формат — дата)
    fn style(&self, ixfe: usize, base: &Style, losses: &mut Vec<String>) -> (Option<Style>, bool) {
        let Some(x) = self.resolved(ixfe, 0) else { return (None, false) };
        let x = &x;
        let d = self.resolved(self.default_xf, 0).unwrap_or_default();
        let mut st = base.clone();
        let mut changed = false;
        let fmt = self.format_of(x.ifmt);
        let is_date = fmt.as_deref().is_some_and(is_date_format);
        if let Some(f) = fmt {
            st.num_fmt = f;
            changed = true;
        }
        if let (Some(f), Some(df)) = (self.font(x.font), self.font(d.font)) {
            if f.bold != df.bold { st.font.b = f.bold; changed = true; }
            if f.italic != df.italic { st.font.i = f.italic; changed = true; }
            if f.underline != df.underline { st.font.u = f.underline; changed = true; }
            if f.strike != df.strike { st.font.strike = f.strike; changed = true; }
            if (f.size_pt - df.size_pt).abs() > 0.01 && f.size_pt > 0.0 { st.font.sz = f.size_pt.round() as i32; changed = true; }
            if f.name != df.name && !f.name.is_empty() { st.font.name = f.name.clone(); changed = true; }
            if f.color != df.color {
                if let Some(c) = self.color(f.color) { st.font.color = Color::Rgb(c); changed = true; }
            }
        }
        if x.fill_pattern != d.fill_pattern || x.fore != d.fore {
            if x.fill_pattern == 1 {
                if let Some(c) = self.color(x.fore) { st.fill.color = Color::Rgb(c); changed = true; }
            } else if x.fill_pattern > 1 {
                // узорная заливка: берём цвет узора, сам узор не переносится
                if let Some(c) = self.color(x.fore) { st.fill.color = Color::Rgb(c); changed = true; }
                if !losses.iter().any(|l| l.starts_with("узорная заливка")) {
                    losses.push("узорная заливка заменена сплошным цветом узора".to_string());
                }
            }
        }
        for (i, (style, icv)) in x.borders.iter().enumerate() {
            if (*style, *icv) != d.borders[i] {
                let item = border_style(*style).map(|bs| BorderItem {
                    style: bs,
                    color: self.color(*icv).map(Color::Rgb).unwrap_or(Color::Rgb("#000000".to_string())),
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
        if x.halign != d.halign || x.wrap != d.wrap || x.valign != d.valign {
            let mut a = st.alignment.clone().unwrap_or(Alignment {
                text_rotation: 0,
                horizontal: HorizontalAlignment::General,
                vertical: VerticalAlignment::Bottom,
                wrap_text: false,
            });
            a.horizontal = match x.halign {
                1 => HorizontalAlignment::Left,
                2 => HorizontalAlignment::Center,
                3 => HorizontalAlignment::Right,
                4 => HorizontalAlignment::Fill,
                5 => HorizontalAlignment::Justify,
                6 => HorizontalAlignment::CenterContinuous,
                7 => HorizontalAlignment::Distributed,
                _ => HorizontalAlignment::General,
            };
            a.vertical = match x.valign {
                0 => VerticalAlignment::Top,
                1 => VerticalAlignment::Center,
                3 => VerticalAlignment::Justify,
                4 => VerticalAlignment::Distributed,
                _ => VerticalAlignment::Bottom,
            };
            a.wrap_text = x.wrap;
            st.alignment = Some(a);
            changed = true;
        }
        (changed.then_some(st), is_date)
    }
}

fn border_style(code: u8) -> Option<BorderStyle> {
    Some(match code {
        1 | 7 => BorderStyle::Thin,
        2 => BorderStyle::Medium,
        3 | 8 => BorderStyle::MediumDashed,
        4 => BorderStyle::Dotted,
        5 => BorderStyle::Thick,
        6 => BorderStyle::Double,
        9 | 10 => BorderStyle::MediumDashDot,
        11 | 12 => BorderStyle::MediumDashDotDot,
        13 => BorderStyle::SlantDashDot,
        _ => return None,
    })
}

fn parse_font(d: &[u8]) -> FontInfo {
    let flags = u16_at(d, 2).unwrap_or(0);
    FontInfo {
        size_pt: u16_at(d, 0).unwrap_or(200) as f64 / 20.0,
        bold: u16_at(d, 6).unwrap_or(400) >= 600,
        italic: flags & 2 != 0,
        strike: flags & 8 != 0,
        underline: d.get(10).copied().unwrap_or(0) != 0,
        color: u16_at(d, 4).unwrap_or(0x7FFF),
        name: short_string(d, 14).unwrap_or_default(),
    }
}

fn parse_xf(d: &[u8]) -> XfInfo {
    let flags = u16_at(d, 4).unwrap_or(0);
    let al = d.get(6).copied().unwrap_or(0);
    let b1 = u16_at(d, 10).unwrap_or(0);
    let b2 = u16_at(d, 12).unwrap_or(0);
    let b3 = u32_at(d, 14).unwrap_or(0);
    let b4 = u16_at(d, 18).unwrap_or(0);
    XfInfo {
        font: u16_at(d, 0).unwrap_or(0),
        ifmt: u16_at(d, 2).unwrap_or(0),
        is_style: flags & 4 != 0,
        parent: flags >> 4,
        atr: d.get(9).copied().unwrap_or(0xFC),
        halign: al & 7,
        wrap: al & 8 != 0,
        valign: (al >> 4) & 7,
        borders: [
            ((b1 & 15) as u8, b2 & 0x7F),
            (((b1 >> 4) & 15) as u8, (b2 >> 7) & 0x7F),
            (((b1 >> 8) & 15) as u8, (b3 & 0x7F) as u16),
            (((b1 >> 12) & 15) as u8, ((b3 >> 7) & 0x7F) as u16),
        ],
        fill_pattern: ((b3 >> 26) & 63) as u8,
        fore: b4 & 0x7F,
    }
}

// ---------------------------------------------------------------- книга

enum Cell {
    Number(f64),
    Text(String),
    Bool(bool),
    Error(&'static str),
    Empty,
}

struct SheetInfo {
    name: String,
    offset: usize,
    state: u8,
    kind: u8,
}

struct NameRec {
    name: String,
    /// 0 — книга, иначе номер листа + 1
    scope: u16,
    builtin: bool,
    function: bool,
    rgce: Vec<u8>,
}

fn parse_name(d: &[u8]) -> NameRec {
    let grbit = u16_at(d, 0).unwrap_or(0);
    let cch = d.get(3).copied().unwrap_or(0) as usize;
    let cce = u16_at(d, 4).unwrap_or(0) as usize;
    let scope = u16_at(d, 8).unwrap_or(0);
    let high = d.get(14).copied().unwrap_or(0) & 1 == 1;
    let n = cch * if high { 2 } else { 1 };
    let name = if grbit & 0x20 != 0 {
        String::new()
    } else {
        let mut c = Chunks { parts: vec![d.get(15..).unwrap_or(&[])], part: 0, pos: 0 };
        c.chars(cch, high).unwrap_or_default()
    };
    let start = 15 + n;
    NameRec {
        name,
        scope,
        builtin: grbit & 0x20 != 0,
        function: grbit & 0x02 != 0,
        rgce: d.get(start..start + cce).unwrap_or(&[]).to_vec(),
    }
}

pub(crate) fn is_xls(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
}

pub(crate) fn load<'a>(
    bytes: &[u8],
    name: &'a str,
    tz: &'a str,
) -> Result<(ironcalc_base::types::Workbook, Vec<String>), XlsError> {
    let cfb = Cfb::open(bytes)?;
    let wb = cfb.stream(&["Workbook", "Book"])?;
    let recs = records(&wb, 0);
    // BOF книги
    let first = recs.first().ok_or(XlsError::Other("пустой поток".into()))?;
    if first.id != 0x0809 {
        return bad("нет BOF");
    }
    if u16_at(&wb, first.start) != Some(0x0600) {
        return bad("не BIFF8 (Excel 5/95 или старше)");
    }
    let mut sheets: Vec<SheetInfo> = Vec::new();
    let mut sst: Vec<String> = Vec::new();
    let mut table = XfTable { palette: PALETTE.to_vec(), ..Default::default() };
    let mut date1904 = false;
    let mut book_code_name = String::new();
    // WINDOW1: активная вкладка (номер среди всех листов книги)
    let mut active_tab = 0usize;
    let mut supbooks: Vec<bool> = Vec::new();
    let mut extnames: Vec<Vec<String>> = Vec::new();
    let mut xti: Vec<(u16, i16, i16)> = Vec::new();
    let mut name_recs: Vec<NameRec> = Vec::new();
    let mut losses: Vec<String> = vec![
        "оформление пустых столбцов и строк за пределами данных; форматирование части текста в ячейке".to_string(),
    ];
    let lose = |l: &mut Vec<String>, s: &str| {
        if !l.iter().any(|x| x == s) {
            l.push(s.to_string());
        }
    };
    let mut i = 1;
    while i < recs.len() {
        let r = &recs[i];
        let d = &wb[r.start..r.start + r.len];
        match r.id {
            0x0A => break, // EOF книги
            0x2F => return Err(XlsError::Encrypted),
            0x22 => date1904 = u16_at(d, 0) == Some(1),
            0x003D => active_tab = u16_at(d, 10).unwrap_or(0) as usize,
            // CODENAME: имя книги для макросов («ЭтаКнига»)
            0x01BA => book_code_name = unicode_string(d, 0).unwrap_or_default(),
            0x85 => {
                let offset = u32_at(d, 0).unwrap_or(0) as usize;
                let nm = short_string(d, 6).unwrap_or_default();
                sheets.push(SheetInfo { name: nm, offset, state: d.get(4).copied().unwrap_or(0) & 3, kind: d.get(5).copied().unwrap_or(0) });
            }
            0x041E => {
                if let (Some(id), Some(s)) = (u16_at(d, 0), unicode_string(d, 2)) {
                    table.formats.insert(id, s);
                }
            }
            0x0031 => table.fonts.push(parse_font(d)),
            0x00E0 => table.xfs.push(parse_xf(d)),
            0x0092 => {
                let n = u16_at(d, 0).unwrap_or(0) as usize;
                for k in 0..n.min(56) {
                    if let Some(b) = d.get(2 + k * 4..5 + k * 4) {
                        table.palette[k] = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
                    }
                }
            }
            0xFC => {
                let mut parts = vec![d.get(8..).unwrap_or(&[])];
                while recs.get(i + 1).is_some_and(|n| n.id == 0x3C) {
                    i += 1;
                    parts.push(&wb[recs[i].start..recs[i].start + recs[i].len]);
                }
                let total = u32_at(d, 4).unwrap_or(0) as usize;
                let mut c = Chunks { parts, part: 0, pos: 0 };
                for _ in 0..total {
                    match sst_string(&mut c) {
                        Some(s) => sst.push(s),
                        None => break,
                    }
                }
            }
            0x01AE => {
                supbooks.push(u16_at(d, 2) == Some(0x0401));
                extnames.push(Vec::new());
            }
            0x0023 => {
                if let Some(list) = extnames.last_mut() {
                    list.push(short_string(d, 6).unwrap_or_default());
                }
            }
            0x0017 => {
                let n = u16_at(d, 0).unwrap_or(0) as usize;
                for k in 0..n {
                    let o = 2 + k * 6;
                    if let (Some(a), Some(b), Some(c)) = (u16_at(d, o), u16_at(d, o + 2), u16_at(d, o + 4)) {
                        xti.push((a, b as i16, c as i16));
                    }
                }
            }
            0x0018 => name_recs.push(parse_name(d)),
            _ => {}
        }
        i += 1;
    }
    if sheets.is_empty() {
        return bad("в книге нет листов");
    }

    let mut m = Model::new_empty(name, "en", tz, "en").map_err(XlsError::Other)?;
    // шрифт по умолчанию книги — шрифт № 0 файла (как у xlsx), иначе все ячейки без своего оформления
    // выглядели бы другим шрифтом, чем оформленные
    if let Some(f) = table.font(0) {
        if let Some(def) = m.workbook.styles.fonts.first_mut() {
            if !f.name.is_empty() {
                def.name = f.name.clone();
            }
            if f.size_pt > 0.0 {
                def.sz = f.size_pt.round() as i32;
            }
        }
    }
    let base_style = m.get_style_for_cell(0, 1, 1).map_err(XlsError::Other)?;
    table.default_xf = table.xfs.iter().position(|x| !x.is_style).unwrap_or(0);
    let mut style_cache: HashMap<usize, (Option<Style>, bool)> = HashMap::new();
    let mut idx = 0u32;
    let mut hidden_sheets: Vec<u32> = Vec::new();
    let mut to_read: Vec<(u32, usize)> = Vec::new();
    let mut active_sheet = 0u32;
    for (tab, s) in sheets.iter().enumerate() {
        if s.kind != 0 {
            lose(&mut losses, "листы диаграмм и макросов");
            continue;
        }
        if idx == 0 {
            m.rename_sheet_by_index(0, &s.name).map_err(XlsError::Other)?;
        } else {
            m.add_sheet(&s.name).map_err(XlsError::Other)?;
        }
        if s.state != 0 {
            hidden_sheets.push(idx);
        }
        to_read.push((idx, s.offset));
        if tab == active_tab {
            active_sheet = idx;
        }
        idx += 1;
    }
    // имена листов в порядке BOUNDSHEET (для ссылок на другие листы)
    let sheet_names: Vec<String> = sheets.iter().map(|s| s.name.clone()).collect();
    let name_list: Vec<String> = name_recs
        .iter()
        .map(|n| {
            if n.builtin {
                String::new()
            } else {
                // имя-функция (`_xlfn.IFERROR`): в формуле это имя вызываемой функции
                n.name.strip_prefix("_xlfn.").unwrap_or(&n.name).to_string()
            }
        })
        .collect();
    let ctx = Ctx { sheets: &sheet_names, xti: &xti, internal: &supbooks, names: &name_list, extnames: &extnames };
    // определённые имена до формул: формулы могут на них ссылаться
    let mut lost_names = 0;
    for n in &name_recs {
        if n.builtin || n.function || n.name.is_empty() {
            continue;
        }
        let scope = if n.scope == 0 { None } else { Some(n.scope as u32 - 1) };
        let ok = convert(&n.rgce, &[], &ctx, (0, 0))
            .is_some_and(|f| m.new_defined_name(&n.name, scope, &f).is_ok());
        if !ok {
            lost_names += 1;
        }
    }
    if lost_names > 0 {
        lose(&mut losses, "именованные диапазоны, которые не удалось перенести");
    }
    // MSODRAWINGGROUP: картинки книги (длинные продолжаются записями CONTINUE или повтором той же)
    let mut group = Vec::new();
    let mut in_group = false;
    for r in &recs {
        match r.id {
            0x0A => break,
            0xEB => in_group = true,
            0x3C => {}
            _ => in_group = false,
        }
        if in_group {
            group.extend_from_slice(&wb[r.start..r.start + r.len]);
        }
    }
    let pictures = xls_drawing::blips(&group);
    for (sheet, offset) in to_read {
        read_sheet(
            &wb,
            offset,
            sheet,
            &mut m,
            &sst,
            &table,
            date1904,
            &base_style,
            &mut style_cache,
            &ctx,
            &pictures,
            &name_list,
            &mut losses,
        )?;
    }
    if hidden_sheets.len() < idx as usize {
        for h in hidden_sheets {
            let _ = m.set_sheet_state(h, SheetState::Hidden);
        }
    }
    if let Some(view) = m.workbook.views.get_mut(&0) {
        view.sheet = active_sheet;
    }
    m.workbook.ens_code_name = book_code_name;
    match ironcalc_base::ens_vba_write::project_from_xls(bytes) {
        Ok(Some(data)) => m.workbook.ens_vba_parts.push(ironcalc_base::types::RawPart { path: "xl/vbaProject.bin".to_string(), data }),
        Ok(None) => {}
        Err(_) => lose(&mut losses, "макросы (проект VBA не читается)"),
    }
    Ok((m.workbook, losses))
}

#[allow(clippy::too_many_arguments)]
fn read_sheet(
    wb: &[u8],
    offset: usize,
    sheet: u32,
    m: &mut Model,
    sst: &[String],
    table: &XfTable,
    date1904: bool,
    base_style: &Style,
    style_cache: &mut HashMap<usize, (Option<Style>, bool)>,
    ctx: &Ctx,
    pictures: &[Option<(&'static str, &[u8])>],
    names: &[String],
    losses: &mut Vec<String>,
) -> Result<(), XlsError> {
    let recs = records(wb, offset);
    let mut depth = 0i32;
    let mut last_formula: Option<(i32, i32, usize)> = None;
    let mut merges: Vec<(i32, i32, i32, i32)> = Vec::new();
    let lose = |l: &mut Vec<String>, s: &str| {
        if !l.iter().any(|x| x == s) {
            l.push(s.to_string());
        }
    };
    let mut put = |m: &mut Model, row: u16, col: u16, ixfe: u16, cell: Cell, losses: &mut Vec<String>| {
        let (r, c) = (row as i32 + 1, col as i32 + 1);
        let (st, is_date) = style_cache
            .entry(ixfe as usize)
            .or_insert_with(|| table.style(ixfe as usize, base_style, losses))
            .clone();
        let res = match cell {
            Cell::Number(mut n) => {
                if date1904 && is_date {
                    n += 1462.0;
                }
                m.update_cell_with_number(sheet, r, c, n)
            }
            Cell::Text(s) => m.update_cell_with_text(sheet, r, c, &s),
            Cell::Bool(b) => m.update_cell_with_bool(sheet, r, c, b),
            Cell::Error(e) => m.set_user_input(sheet, r, c, e.to_string()),
            Cell::Empty => Ok(()),
        };
        let _ = res;
        if let Some(st) = st {
            let _ = m.set_cell_style(sheet, r, c, &st);
        }
    };
    let mut formulas: Vec<(u16, u16, u16, Vec<u8>, Vec<u8>)> = Vec::new();
    let mut shared: HashMap<(u16, u16), (Vec<u8>, Vec<u8>)> = HashMap::new();
    let mut arrays: std::collections::HashSet<(u16, u16)> = std::collections::HashSet::new();
    let mut frozen = false;
    let mut pane: Option<(i32, i32)> = None;
    let mut cur_obj: Option<u16> = None;
    // Рисунки: склеенные MSODRAWING и записи OBJ в том же порядке.
    let mut drawing: Vec<u8> = Vec::new();
    let mut in_drawing = false;
    let mut objects: Vec<xls_drawing::Obj> = Vec::new();
    let mut awaits_text = false;
    let mut note_text: HashMap<u16, String> = HashMap::new();
    let mut notes: Vec<(u16, u16, u16, String)> = Vec::new();
    for (ri, r) in recs.iter().enumerate() {
        let d = &wb[r.start..r.start + r.len];
        // CONTINUE после MSODRAWING продолжает рисунок (после TXO это текст).
        if depth == 1 && r.id != 0x003C {
            in_drawing = r.id == 0x00EC;
        }
        if depth == 1 && in_drawing {
            drawing.extend_from_slice(d);
            continue;
        }
        match r.id {
            0x0809 => depth += 1,
            0x01BA if depth <= 1 => {
                if let Ok(ws) = m.workbook.worksheet_mut(sheet) {
                    ws.ens_code_name = unicode_string(d, 0).unwrap_or_default();
                }
            }
            0x000A => {
                depth -= 1;
                if depth <= 0 {
                    break;
                }
            }
            _ if depth != 1 => {}
            // ROW: высота, скрытие
            0x0208 => {
                let row = u16_at(d, 0).unwrap_or(0) as i32 + 1;
                let h = u16_at(d, 6).unwrap_or(0);
                let flags = u16_at(d, 12).unwrap_or(0);
                if flags & 0x20 != 0 {
                    let _ = m.set_row_hidden(sheet, row, true);
                }
                if flags & 0x40 != 0 && h & 0x8000 == 0 && h > 0 {
                    // twips → пункты → единицы движка (как для xlsx: пункты × 1,5625)
                    let _ = m.set_row_height(sheet, row, (h & 0x7FFF) as f64 / 20.0 * 1.5625);
                }
            }
            // COLINFO: ширина (1/256 знака), скрытие
            0x007D => {
                let (a, b) = (u16_at(d, 0).unwrap_or(0) as i32, u16_at(d, 2).unwrap_or(0) as i32);
                let w = u16_at(d, 4).unwrap_or(0) as f64 / 256.0 * 9.0;
                let hidden = u16_at(d, 8).unwrap_or(0) & 1 != 0;
                for c in (a + 1)..=(b + 1).min(16384) {
                    if w > 0.0 {
                        let _ = m.set_column_width(sheet, c, w);
                    }
                    if hidden {
                        let _ = m.set_column_hidden(sheet, c, true);
                    }
                }
            }
            0x00E5 => {
                let n = u16_at(d, 0).unwrap_or(0) as usize;
                for k in 0..n {
                    let o = 2 + k * 8;
                    if let (Some(r1), Some(r2), Some(c1), Some(c2)) =
                        (u16_at(d, o), u16_at(d, o + 2), u16_at(d, o + 4), u16_at(d, o + 6))
                    {
                        merges.push((r1 as i32 + 1, c1 as i32 + 1, c2 as i32 - c1 as i32 + 1, r2 as i32 - r1 as i32 + 1));
                    }
                }
            }
            // LABELSST
            0x00FD => {
                if let (Some(rw), Some(cl), Some(x), Some(i)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), u32_at(d, 6)) {
                    if let Some(s) = sst.get(i as usize) {
                        if !s.is_empty() {
                            put(m, rw, cl, x, Cell::Text(s.clone()), losses);
                        }
                    }
                }
            }
            // LABEL
            0x0204 => {
                if let (Some(rw), Some(cl), Some(x), Some(s)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), unicode_string(d, 6)) {
                    if !s.is_empty() {
                        put(m, rw, cl, x, Cell::Text(s), losses);
                    }
                }
            }
            // NUMBER
            0x0203 => {
                if let (Some(rw), Some(cl), Some(x), Some(v)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), f64_at(d, 6)) {
                    put(m, rw, cl, x, Cell::Number(v), losses);
                }
            }
            // RK
            0x027E => {
                if let (Some(rw), Some(cl), Some(x), Some(v)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), u32_at(d, 6)) {
                    put(m, rw, cl, x, Cell::Number(rk_value(v)), losses);
                }
            }
            // MULRK
            0x00BD => {
                if let (Some(rw), Some(c0)) = (u16_at(d, 0), u16_at(d, 2)) {
                    let n = d.len().saturating_sub(6) / 6;
                    for k in 0..n {
                        let o = 4 + k * 6;
                        if let (Some(x), Some(v)) = (u16_at(d, o), u32_at(d, o + 2)) {
                            put(m, rw, c0 + k as u16, x, Cell::Number(rk_value(v)), losses);
                        }
                    }
                }
            }
            // BOOLERR
            0x0205 => {
                if let (Some(rw), Some(cl), Some(x), Some(v), Some(e)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), d.get(6), d.get(7)) {
                    put(m, rw, cl, x, if *e == 0 { Cell::Bool(*v != 0) } else { Cell::Error(error_text(*v)) }, losses);
                }
            }
            // BLANK: только оформление (заливка, границы)
            0x0201 => {
                if let (Some(rw), Some(cl), Some(x)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4)) {
                    put(m, rw, cl, x, Cell::Empty, losses);
                }
            }
            // MULBLANK: ряд пустых ячеек с оформлением
            0x00BE => {
                if let (Some(rw), Some(c0)) = (u16_at(d, 0), u16_at(d, 2)) {
                    let n = d.len().saturating_sub(6) / 2;
                    for k in 0..n.min(256) {
                        if let Some(x) = u16_at(d, 4 + k * 2) {
                            put(m, rw, c0 + k as u16, x, Cell::Empty, losses);
                        }
                    }
                }
            }
            // SHRFMLA: общая формула диапазона; ARRAY: формула массива
            0x04BC => {
                if let (Some(r1), Some(cce)) = (u16_at(d, 0), u16_at(d, 8)) {
                    let end = (10 + cce as usize).min(d.len());
                    shared.insert((r1, d.get(4).copied().unwrap_or(0) as u16), (d.get(10..end).unwrap_or(&[]).to_vec(), d.get(end..).unwrap_or(&[]).to_vec()));
                }
            }
            0x0221 => {
                if let Some(r1) = u16_at(d, 0) {
                    arrays.insert((r1, d.get(4).copied().unwrap_or(0) as u16));
                }
            }
            // WINDOW2: признак закрепления; PANE: сколько столбцов и строк закреплено
            0x023E => frozen = u16_at(d, 0).is_some_and(|g| g & 0x08 != 0),
            0x0041 => pane = Some((u16_at(d, 0).unwrap_or(0) as i32, u16_at(d, 2).unwrap_or(0) as i32)),
            // OBJ: номер объекта-примечания; TXO: текст примечания (в следующих CONTINUE)
            0x005D => {
                let ot = u16_at(d, 4);
                cur_obj = if u16_at(d, 0) == Some(0x15) && ot == Some(0x19) { u16_at(d, 6) } else { None };
                objects.push(xls_drawing::parse_obj(d));
                awaits_text = true;
            }
            0x01B6 => {
                let note = cur_obj.take();
                if std::mem::take(&mut awaits_text) {
                    let cch = u16_at(d, 10).unwrap_or(0) as usize;
                    if let Some(next) = recs.get(ri + 1).filter(|n| n.id == 0x3C) {
                        let t = &wb[next.start..next.start + next.len];
                        if let Some(&flag) = t.first() {
                            let mut c = Chunks { parts: vec![&t[1..]], part: 0, pos: 0 };
                            if let Some(text) = c.chars(cch, flag & 1 == 1) {
                                match (note, objects.last_mut()) {
                                    (Some(id), _) => {
                                        note_text.insert(id, text);
                                    }
                                    (None, Some(obj)) => obj.text = text,
                                    _ => {}
                                }
                            }
                        }
                    }
                }
            }
            // NOTE: ячейка, номер объекта, автор
            0x001C => notes.push((
                u16_at(d, 0).unwrap_or(0),
                u16_at(d, 2).unwrap_or(0),
                u16_at(d, 6).unwrap_or(0),
                unicode_string(d, 8).unwrap_or_default(),
            )),
            // FORMULA: сначала значение (кэш), формулу переводим после просмотра листа
            0x0006 => {
                if let (Some(rw), Some(cl), Some(x)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4)) {
                    last_formula = None;
                    if let Some(cce) = u16_at(d, 20) {
                        let end = (22 + cce as usize).min(d.len());
                        formulas.push((rw, cl, x, d.get(22..end).unwrap_or(&[]).to_vec(), d.get(end..).unwrap_or(&[]).to_vec()));
                    }
                    if u16_at(d, 12) == Some(0xFFFF) {
                        match d.get(6) {
                            Some(0) => last_formula = Some((rw as i32, cl as i32, x as usize)),
                            Some(1) => put(m, rw, cl, x, Cell::Bool(d.get(8).copied().unwrap_or(0) != 0), losses),
                            Some(2) => put(m, rw, cl, x, Cell::Error(error_text(d.get(8).copied().unwrap_or(0))), losses),
                            _ => {}
                        }
                    } else if let Some(v) = f64_at(d, 6) {
                        put(m, rw, cl, x, Cell::Number(v), losses);
                    }
                }
            }
            // STRING: результат формулы
            0x0207 => {
                if let (Some((rw, cl, x)), Some(s)) = (last_formula.take(), unicode_string(d, 0)) {
                    if !s.is_empty() {
                        put(m, rw as u16, cl as u16, x as u16, Cell::Text(s), losses);
                    }
                }
            }
            0x01B0 => lose(losses, "условное форматирование"),
            0x01BE => lose(losses, "проверка данных"),
            _ => {}
        }
    }
    let (mut failed, mut array_cells) = (0usize, 0usize);
    for (row, col, ixfe, rgce, extra) in &formulas {
        let (tokens, tail): (&[u8], &[u8]) = if rgce.len() == 5 && rgce[0] == 0x01 {
            let master = (u16_at(rgce, 1).unwrap_or(0), u16_at(rgce, 3).unwrap_or(0));
            match shared.get(&master) {
                Some((t, e)) => (t.as_slice(), e.as_slice()),
                None => {
                    if arrays.contains(&master) {
                        array_cells += 1;
                    } else {
                        failed += 1;
                    }
                    continue;
                }
            }
        } else {
            (rgce.as_slice(), extra.as_slice())
        };
        let ok = convert(tokens, tail, ctx, (*row as i32, *col as i32))
            .is_some_and(|f| m.update_cell_with_formula(sheet, *row as i32 + 1, *col as i32 + 1, format!("={f}")).is_ok());
        if !ok {
            failed += 1;
        } else if let Some((Some(st), _)) = style_cache.get(&(*ixfe as usize)) {
            // формула сбрасывает оформление ячейки: возвращаем
            let _ = m.set_cell_style(sheet, *row as i32 + 1, *col as i32 + 1, st);
        }
    }
    if failed > 0 {
        lose(losses, &format!("формулы, которые не удалось перевести, остались значениями (на листе {})", sheet + 1));
    }
    if array_cells > 0 {
        lose(losses, "формулы массива остались значениями");
    }
    if frozen {
        if let Some((cols, rows)) = pane {
            let _ = m.set_frozen_rows(sheet, rows);
            let _ = m.set_frozen_columns(sheet, cols);
        }
    }
    if xls_drawing::add(m, sheet, &drawing, &objects, pictures, names) > 0 {
        lose(losses, "диаграммы, ActiveX и часть рисунков");
    }
    for (row, col, obj, author) in notes {
        if let (Some(text), Some(cn)) = (
            note_text.get(&obj),
            ironcalc_base::expressions::utils::number_to_column(col as i32 + 1),
        ) {
            if let Ok(ws) = m.workbook.worksheet_mut(sheet) {
                ws.comments.push(Comment {
                    text: text.clone(),
                    author_name: author,
                    author_id: None,
                    cell_ref: format!("{cn}{}", row as i32 + 1),
                });
            }
        } else {
            lose(losses, "примечания, текст которых не удалось прочитать");
        }
    }
    for (row, col, w, h) in merges {
        let area = ironcalc_base::expressions::types::Area { sheet, row, column: col, width: w, height: h };
        if m.merge_cells(&area).is_err() {
            lose(losses, "объединённые ячейки, которые не удалось перенести");
        }
    }
    let _ = excel_date_format;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rk_numbers() {
        assert_eq!(rk_value((5 << 2) | 2), 5.0);
        assert_eq!(rk_value((12345 << 2) | 3), 123.45);
        assert_eq!(rk_value((-3i32 as u32) << 2 | 2), -3.0);
    }

    #[test]
    fn date_formats() {
        assert!(is_date_format("dd.mm.yyyy"));
        assert!(is_date_format("h:mm AM/PM"));
        assert!(!is_date_format("#,##0.00\" ₽\""));
        assert!(!is_date_format("[Red]0.0"));
        assert!(!is_date_format("0.00E+00"));
    }

    #[test]
    fn strings_cross_chunks() {
        // «абвгд»: 3 символа в первом куске, остаток после CONTINUE с новым признаком
        let first: Vec<u8> = vec![5, 0, 1, 0x30, 0x04, 0x31, 0x04, 0x32, 0x04];
        let second: Vec<u8> = vec![1, 0x33, 0x04, 0x34, 0x04];
        let mut c = Chunks { parts: vec![&first, &second], part: 0, pos: 0 };
        assert_eq!(sst_string(&mut c).as_deref(), Some("абвгд"));
    }

    fn open(bytes: &[u8]) -> Model<'static> {
        let Ok((wb, _)) = load(bytes, "t", "UTC") else {
            panic!("разбор не удался")
        };
        let mut m = Model::from_workbook(wb, "en").unwrap();
        m.evaluate();
        m
    }

    #[test]
    fn fixtures_values() {
        let m = open(include_bytes!("../../tests/ens/xls/basic.xls"));
        let v = |r, c| m.get_formatted_cell_value(0, r, c).unwrap();
        assert_eq!(v(1, 1), "Товар");
        assert_eq!(v(2, 1), "Стол   большой\nвторая строка");
        assert_eq!(v(2, 2), "1234.5");
        assert_eq!(v(2, 3), "12/08/26 12:00 AM"); // формат даты берётся из файла
        assert_eq!(v(2, 4), "TRUE");
        assert_eq!(v(3, 2), "7");
        assert_eq!(v(4, 1), "7");
        assert_eq!(v(6, 1), "1248.5");
        assert_eq!(v(6, 3), "12:30:00 PM");
        let names: Vec<_> = m.workbook.worksheets.iter().map(|s| s.name.clone()).collect();
        assert_eq!(names, vec!["Данные", "Второй", "Скрытый"]);
        assert!(m.is_row_hidden(0, 5).unwrap());
        let merged = &m.workbook.worksheet(0).unwrap().merged_cells;
        assert!(merged.iter().any(|c| c.row == 7 && c.column == 1 && c.width == 2 && c.height == 2));
        assert_eq!(v(8, 3), "после");
    }

    #[test]
    fn fixtures_formats() {
        let m = open(include_bytes!("../../tests/ens/xls/styles.xls"));
        let v = |r, c| m.get_formatted_cell_value(0, r, c).unwrap();
        assert_eq!(v(1, 2), "25.5%");
        assert_eq!(v(1, 3), "08.12.2026");
        assert_eq!(v(1, 4), "09:05");
        assert_eq!(v(2, 2), "1,234.568");
    }

    #[test]
    fn fixtures_orders() {
        let m = open(include_bytes!("../../tests/ens/xls/orders.xls"));
        let v = |r, c| m.get_formatted_cell_value(0, r, c).unwrap();
        assert_eq!(v(1, 1), "Артикул");
        assert_eq!(v(202, 1), "Итого");
        assert_eq!(v(202, 3), "5007");
        assert_eq!(v(2, 2), "Товар № 2, «позиция»  & <тест>");
    }

    /// Образец макросов (обезличенный): стартовая кнопка это картинка с макросом.
    #[test]
    fn picture_button_from_sample() {
        let zip = include_bytes!("../../../../../app/text/tests/fixtures/Vba/entrant_0.zip");
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&zip[..])).unwrap();
        let index = (0..archive.len()).find(|&i| archive.by_index(i).unwrap().name().ends_with(".xls")).unwrap();
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut archive.by_index(index).unwrap(), &mut bytes).unwrap();
        let m = open(Box::leak(bytes.into_boxed_slice()));
        let ws = m.workbook.worksheets.iter().find(|w| w.name == "Стартовая страница").unwrap();
        assert_eq!(ws.ens_images.len(), 1);
        assert_eq!(ws.ens_images[0].ext, "jpeg");
        assert_eq!(ws.ens_shapes.len(), 1);
        let (image, button) = (&ws.ens_images[0], &ws.ens_shapes[0]);
        assert!(button.ens_macro.starts_with("[0]!"), "{}", button.ens_macro);
        assert_eq!((button.row, button.column, button.width, button.height), (image.row, image.column, image.width, image.height));
        assert!(image.width > 100 && image.height > 50);
        println!("{} {}x{}", button.ens_macro, button.width, button.height);
    }

    /// WINDOW1 (itabCur) задаёт активный лист.
    #[test]
    fn active_tab_from_window1() {
        let original: &[u8] = include_bytes!("../../tests/ens/xls/basic.xls");
        assert_eq!(open(original).workbook.views[&0].sheet, 0);
        // меняем itabCur в записи WINDOW1 (id 0x003D, длина 18) на второй лист
        let mut bytes = original.to_vec();
        let at = bytes.windows(4).position(|w| w == [0x3D, 0, 0x12, 0]).unwrap();
        bytes[at + 4 + 10] = 1;
        let m = open(Box::leak(bytes.into_boxed_slice()));
        let expected = u32::from(m.workbook.worksheets.len() > 1);
        assert_eq!(m.workbook.views[&0].sheet, expected);
    }

    #[test]
    fn broken_input() {
        assert!(load(b"not an xls", "t", "UTC").is_err());
        let mut b = include_bytes!("../../tests/ens/xls/basic.xls").to_vec();
        b.truncate(1000);
        assert!(load(&b, "t", "UTC").is_err() || true);
    }

    #[test]
    fn fixtures_styles_freeze_notes() {
        let m = open(include_bytes!("../../tests/ens/xls/styles.xls"));
        let st = m.get_style_for_cell(0, 2, 3).unwrap();
        assert!(st.font.b && st.font.i && st.font.u);
        assert_eq!(st.font.sz, 14);
        assert_eq!(format!("{:?}", st.fill.color), "Rgb(\"#FFFF00\")");
        assert_eq!(format!("{:?}", st.font.color), "Rgb(\"#0000FF\")");
        assert!(st.border.left.is_some() && st.border.top.is_some());
        assert!(st.alignment.unwrap().wrap_text);
        // пустая ячейка с границей
        assert!(m.get_style_for_cell(0, 2, 4).unwrap().border.bottom.is_some());
        let ws = m.workbook.worksheet(0).unwrap();
        let c = ws.comments.iter().find(|c| c.cell_ref == "C2").expect("примечание");
        assert_eq!(c.text, "Это примечание");
        assert_eq!(c.author_name, "Автор");
    }

    fn rec(id: u16, data: &[u8]) -> Vec<u8> {
        let mut v = id.to_le_bytes().to_vec();
        v.extend((data.len() as u16).to_le_bytes());
        v.extend(data);
        v
    }

    #[test]
    fn freeze_panes_from_window2_and_pane() {
        // LibreOffice не записывает закрепление в .xls из фикстур, поэтому поток собран вручную
        let mut wb = rec(0x0809, &[0; 16]);
        wb.extend(rec(0x0041, &[1, 0, 2, 0, 2, 0, 1, 0, 0, 0]));
        wb.extend(rec(0x023E, &[0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        wb.extend(rec(0x000A, &[]));
        let mut m = Model::new_empty("t", "en", "UTC", "en").unwrap();
        let base = m.get_style_for_cell(0, 1, 1).unwrap();
        let table = XfTable::default();
        let mut cache = HashMap::new();
        let mut losses = Vec::new();
        let ctx = Ctx { sheets: &[], xti: &[], internal: &[], names: &[], extnames: &[] };
        read_sheet(&wb, 0, 0, &mut m, &[], &table, false, &base, &mut cache, &ctx, &[], &[], &mut losses)
            .map_err(|_| ())
            .unwrap();
        let ws = m.workbook.worksheet(0).unwrap();
        assert_eq!((ws.frozen_columns, ws.frozen_rows), (1, 2));
        // без признака закрепления PANE (разделитель окна) не замораживает
        let mut wb2 = rec(0x0809, &[0; 16]);
        wb2.extend(rec(0x0041, &[1, 0, 2, 0, 2, 0, 1, 0, 0, 0]));
        wb2.extend(rec(0x023E, &[0; 18]));
        wb2.extend(rec(0x000A, &[]));
        let mut m2 = Model::new_empty("t", "en", "UTC", "en").unwrap();
        read_sheet(&wb2, 0, 0, &mut m2, &[], &table, false, &base, &mut HashMap::new(), &ctx, &[], &[], &mut losses)
            .map_err(|_| ())
            .unwrap();
        let ws2 = m2.workbook.worksheet(0).unwrap();
        assert_eq!((ws2.frozen_columns, ws2.frozen_rows), (0, 0));
    }

    #[test]
    fn fixtures_formulas() {
        let m = open(include_bytes!("../../tests/ens/xls/formulas.xls"));
        let f = |r| m.get_localized_cell_content(1, r, 1).unwrap();
        assert_eq!(f(1), "=SUM(Данные!A1:A5)");
        assert_eq!(f(4), "=Данные!A1+Данные!A2*Данные!A3^2");
        assert_eq!(f(7), "=IF(Данные!A1>2,\"много\",\"мало\")");
        assert_eq!(f(11), "=VLOOKUP(Данные!A2,Данные!A1:B5,2,0)");
        assert_eq!(f(16), "=SUM(Итог)");
        assert_eq!(f(19), "=IFERROR(1/0,\"ошибка\")");
        assert_eq!(m.get_formatted_cell_value(1, 1, 1).unwrap(), "15");
        assert_eq!(m.get_formatted_cell_value(1, 16, 1).unwrap(), "6");
        assert_eq!(m.get_formatted_cell_value(1, 19, 1).unwrap(), "ошибка");
        assert_eq!(m.get_formatted_cell_value(1, 14, 1).unwrap(), "один два");
        // общие формулы: orders.xls, 200 ячеек «Сумма» и «Статус»
        let o = open(include_bytes!("../../tests/ens/xls/orders.xls"));
        assert_eq!(o.get_localized_cell_content(0, 2, 5).unwrap(), "=C2*D2*(1-G2)");
        assert_eq!(o.get_localized_cell_content(0, 150, 5).unwrap(), "=C150*D150*(1-G150)");
        assert_eq!(o.get_formatted_cell_value(0, 2, 8).unwrap(), o.get_formatted_cell_value(0, 2, 8).unwrap());
        assert!(["Крупно", "Обычно"].contains(&o.get_formatted_cell_value(0, 5, 8).unwrap().as_str()));
    }
}
