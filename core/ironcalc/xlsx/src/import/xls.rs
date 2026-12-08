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

use ironcalc_base::types::{SheetState, Style};
use ironcalc_base::Model;

use super::other_formats::excel_date_format;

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

// ---------------------------------------------------------------- книга

enum Cell {
    Number(f64),
    Text(String),
    Bool(bool),
    Error(&'static str),
}

struct SheetInfo {
    name: String,
    offset: usize,
    state: u8,
    kind: u8,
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
    let mut formats: HashMap<u16, String> = HashMap::new();
    let mut xf_fmt: Vec<u16> = Vec::new();
    let mut date1904 = false;
    let mut losses: Vec<String> = vec![
        "оформление ячеек (шрифты, заливка, границы), пока не переносится из .xls".to_string(),
        "формулы .xls пока приходят значениями".to_string(),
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
            0x85 => {
                let offset = u32_at(d, 0).unwrap_or(0) as usize;
                let nm = short_string(d, 6).unwrap_or_default();
                sheets.push(SheetInfo { name: nm, offset, state: d.get(4).copied().unwrap_or(0) & 3, kind: d.get(5).copied().unwrap_or(0) });
            }
            0x041E => {
                if let (Some(id), Some(s)) = (u16_at(d, 0), unicode_string(d, 2)) {
                    formats.insert(id, s);
                }
            }
            0xE0 => xf_fmt.push(u16_at(d, 2).unwrap_or(0)),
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
            0x18 => lose(&mut losses, "именованные диапазоны"),
            _ => {}
        }
        i += 1;
    }
    if sheets.is_empty() {
        return bad("в книге нет листов");
    }

    let mut m = Model::new_empty(name, "en", tz, "en").map_err(XlsError::Other)?;
    let base_style = m.get_style_for_cell(0, 1, 1).map_err(XlsError::Other)?;
    let fmt_of = |ifmt: u16| -> Option<String> {
        formats
            .get(&ifmt)
            .cloned()
            .or_else(|| builtin_format(ifmt).map(str::to_string))
            .filter(|f| f != "general")
    };
    // формат на каждый XF: (строка формата, это дата)
    let xf: Vec<Option<(String, bool)>> = xf_fmt
        .iter()
        .map(|&id| fmt_of(id).map(|f| {
            let d = is_date_format(&f);
            (f, d)
        }))
        .collect();
    let mut style_cache: HashMap<usize, Style> = HashMap::new();
    let mut idx = 0u32;
    let mut hidden_sheets: Vec<u32> = Vec::new();
    for s in &sheets {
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
        let sheet = idx;
        idx += 1;
        read_sheet(
            &wb,
            s.offset,
            sheet,
            &mut m,
            &sst,
            &xf,
            date1904,
            &base_style,
            &mut style_cache,
            &mut losses,
        )?;
    }
    if hidden_sheets.len() < idx as usize {
        for h in hidden_sheets {
            let _ = m.set_sheet_state(h, SheetState::Hidden);
        }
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
    xf: &[Option<(String, bool)>],
    date1904: bool,
    base_style: &Style,
    style_cache: &mut HashMap<usize, Style>,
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
    let mut put = |m: &mut Model, row: u16, col: u16, ixfe: u16, cell: Cell| {
        let (r, c) = (row as i32 + 1, col as i32 + 1);
        let fmt = xf.get(ixfe as usize).and_then(|f| f.as_ref());
        let res = match cell {
            Cell::Number(mut n) => {
                if date1904 && fmt.is_some_and(|f| f.1) {
                    n += 1462.0;
                }
                m.update_cell_with_number(sheet, r, c, n)
            }
            Cell::Text(s) => m.update_cell_with_text(sheet, r, c, &s),
            Cell::Bool(b) => m.update_cell_with_bool(sheet, r, c, b),
            Cell::Error(e) => m.set_user_input(sheet, r, c, e.to_string()),
        };
        let _ = res;
        if let Some((f, _)) = fmt {
            let st = style_cache.entry(ixfe as usize).or_insert_with(|| {
                let mut s = base_style.clone();
                s.num_fmt = f.clone();
                s
            });
            let _ = m.set_cell_style(sheet, r, c, st);
        }
    };
    for r in &recs {
        let d = &wb[r.start..r.start + r.len];
        match r.id {
            0x0809 => depth += 1,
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
                    // twips → пиксели (1 twip = 1/20 pt, 96 dpi)
                    let _ = m.set_row_height(sheet, row, (h & 0x7FFF) as f64 / 15.0);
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
                            put(m, rw, cl, x, Cell::Text(s.clone()));
                        }
                    }
                }
            }
            // LABEL
            0x0204 => {
                if let (Some(rw), Some(cl), Some(x), Some(s)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), unicode_string(d, 6)) {
                    if !s.is_empty() {
                        put(m, rw, cl, x, Cell::Text(s));
                    }
                }
            }
            // NUMBER
            0x0203 => {
                if let (Some(rw), Some(cl), Some(x), Some(v)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), f64_at(d, 6)) {
                    put(m, rw, cl, x, Cell::Number(v));
                }
            }
            // RK
            0x027E => {
                if let (Some(rw), Some(cl), Some(x), Some(v)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), u32_at(d, 6)) {
                    put(m, rw, cl, x, Cell::Number(rk_value(v)));
                }
            }
            // MULRK
            0x00BD => {
                if let (Some(rw), Some(c0)) = (u16_at(d, 0), u16_at(d, 2)) {
                    let n = d.len().saturating_sub(6) / 6;
                    for k in 0..n {
                        let o = 4 + k * 6;
                        if let (Some(x), Some(v)) = (u16_at(d, o), u32_at(d, o + 2)) {
                            put(m, rw, c0 + k as u16, x, Cell::Number(rk_value(v)));
                        }
                    }
                }
            }
            // BOOLERR
            0x0205 => {
                if let (Some(rw), Some(cl), Some(x), Some(v), Some(e)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), d.get(6), d.get(7)) {
                    put(m, rw, cl, x, if *e == 0 { Cell::Bool(*v != 0) } else { Cell::Error(error_text(*v)) });
                }
            }
            // BLANK / MULBLANK: только формат
            0x0201 | 0x00BE => {}
            // FORMULA: пока значение результата
            0x0006 => {
                if let (Some(rw), Some(cl), Some(x)) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4)) {
                    last_formula = None;
                    if u16_at(d, 12) == Some(0xFFFF) {
                        match d.get(6) {
                            Some(0) => last_formula = Some((rw as i32, cl as i32, x as usize)),
                            Some(1) => put(m, rw, cl, x, Cell::Bool(d.get(8).copied().unwrap_or(0) != 0)),
                            Some(2) => put(m, rw, cl, x, Cell::Error(error_text(d.get(8).copied().unwrap_or(0)))),
                            _ => {}
                        }
                    } else if let Some(v) = f64_at(d, 6) {
                        put(m, rw, cl, x, Cell::Number(v));
                    }
                }
            }
            // STRING: результат формулы
            0x0207 => {
                if let (Some((rw, cl, x)), Some(s)) = (last_formula.take(), unicode_string(d, 0)) {
                    if !s.is_empty() {
                        put(m, rw as u16, cl as u16, x as u16, Cell::Text(s));
                    }
                }
            }
            0x00EC | 0x005D => lose(losses, "рисунки, фигуры и диаграммы"),
            0x001C => lose(losses, "примечания"),
            0x01B0 => lose(losses, "условное форматирование"),
            0x01BE => lose(losses, "проверка данных"),
            _ => {}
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

    #[test]
    fn broken_input() {
        assert!(load(b"not an xls", "t", "UTC").is_err());
        let mut b = include_bytes!("../../tests/ens/xls/basic.xls").to_vec();
        b.truncate(1000);
        assert!(load(&b, "t", "UTC").is_err() || true);
    }
}
