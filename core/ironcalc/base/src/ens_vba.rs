// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: чтение `vbaProject.bin` только для просмотра (ADR-039, этап 0.1).
//! Код не выполняется. Читаем контейнер OLE (CFB, MS-CFB) и потоки модулей (MS-OVBA):
//! список модулей, их тип и исходный текст. Файл недоверенный: все границы проверяются,
//! размеры и число записей ограничены, ошибка возвращается текстом, паники нет.

use serde::Serialize;

const MAX_STREAM: usize = 64 * 1024 * 1024;
const MAX_MODULES: usize = 1000;
const FREE: u32 = 0xFFFF_FFFF;
const END: u32 = 0xFFFF_FFFE;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct VbaModule {
    /// Имя модуля в проекте.
    pub name: String,
    /// `standard` (обычный модуль), `document` (ЭтаКнига, лист, форма, класс) или `unknown`.
    pub kind: String,
    /// Исходный текст по-русски в UTF-8 (без служебных строк `Attribute`, которые остаются в тексте как есть).
    pub source: String,
}

fn u16_at(d: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(d.get(i..i.checked_add(2)?)?.try_into().ok()?))
}
fn u32_at(d: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(d.get(i..i.checked_add(4)?)?.try_into().ok()?))
}

struct Entry {
    name: String,
    kind: u8,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: u64,
}

struct Cfb<'a> {
    data: &'a [u8],
    sector_size: usize,
    mini_size: usize,
    cutoff: u32,
    fat: Vec<u32>,
    mini_fat: Vec<u32>,
    entries: Vec<Entry>,
    mini_stream: Vec<u8>,
}

impl<'a> Cfb<'a> {
    fn sector(&self, id: u32) -> Option<&'a [u8]> {
        let start = (id as usize).checked_add(1)?.checked_mul(self.sector_size)?;
        self.data.get(start..start.checked_add(self.sector_size)?)
    }

    fn chain(&self, start: u32, fat: &[u32], limit: usize) -> Result<Vec<u32>, String> {
        let mut out = Vec::new();
        let mut cur = start;
        while cur != END && cur != FREE {
            if out.len() > limit {
                return Err("цепочка секторов зациклена или слишком длинна".into());
            }
            out.push(cur);
            cur = *fat.get(cur as usize).ok_or("номер сектора вне таблицы")?;
        }
        Ok(out)
    }

    fn read_regular(&self, start: u32, size: usize) -> Result<Vec<u8>, String> {
        if size > MAX_STREAM {
            return Err("поток слишком велик".into());
        }
        let mut out = Vec::with_capacity(size.min(1 << 20));
        for id in self.chain(start, &self.fat, self.data.len() / self.sector_size + 1)? {
            out.extend_from_slice(self.sector(id).ok_or("сектор вне файла")?);
            if out.len() >= size {
                break;
            }
        }
        out.truncate(size);
        Ok(out)
    }

    fn read_mini(&self, start: u32, size: usize) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        for id in self.chain(start, &self.mini_fat, self.mini_fat.len() + 1)? {
            let s = (id as usize).checked_mul(self.mini_size).ok_or("переполнение")?;
            out.extend_from_slice(self.mini_stream.get(s..s + self.mini_size).ok_or("мини-сектор вне потока")?);
            if out.len() >= size {
                break;
            }
        }
        out.truncate(size);
        Ok(out)
    }

    fn open(data: &'a [u8]) -> Result<Cfb<'a>, String> {
        const SIG: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
        if data.len() < 512 || data[..8] != SIG {
            return Err("это не контейнер OLE (vbaProject.bin)".into());
        }
        let shift = u16_at(data, 0x1E).ok_or("заголовок")?;
        let mini_shift = u16_at(data, 0x20).ok_or("заголовок")?;
        if !(shift == 9 || shift == 12) || mini_shift > 12 {
            return Err("неподдерживаемый размер сектора".into());
        }
        let mut cfb = Cfb {
            data,
            sector_size: 1 << shift,
            mini_size: 1 << mini_shift,
            cutoff: u32_at(data, 0x38).ok_or("заголовок")?,
            fat: Vec::new(),
            mini_fat: Vec::new(),
            entries: Vec::new(),
            mini_stream: Vec::new(),
        };
        // Таблица FAT: секторы из заголовка (109) и цепочка DIFAT.
        let mut fat_sectors: Vec<u32> = Vec::new();
        for i in 0..109 {
            let v = u32_at(data, 0x4C + 4 * i).ok_or("DIFAT")?;
            if v != FREE && v != END {
                fat_sectors.push(v);
            }
        }
        let mut difat = u32_at(data, 0x44).ok_or("заголовок")?;
        let mut guard = 0;
        while difat != END && difat != FREE {
            guard += 1;
            if guard > 4096 {
                return Err("DIFAT зациклен".into());
            }
            let sec = cfb.sector(difat).ok_or("DIFAT вне файла")?;
            let n = cfb.sector_size / 4 - 1;
            for i in 0..n {
                let v = u32_at(sec, 4 * i).ok_or("DIFAT")?;
                if v != FREE && v != END {
                    fat_sectors.push(v);
                }
            }
            difat = u32_at(sec, 4 * n).ok_or("DIFAT")?;
        }
        for id in fat_sectors {
            let sec = cfb.sector(id).ok_or("сектор FAT вне файла")?;
            for i in 0..cfb.sector_size / 4 {
                cfb.fat.push(u32_at(sec, 4 * i).ok_or("FAT")?);
            }
        }
        // Каталог.
        let first_dir = u32_at(data, 0x30).ok_or("заголовок")?;
        let dir_chain = cfb.chain(first_dir, &cfb.fat, data.len() / cfb.sector_size + 1)?;
        for id in dir_chain {
            let sec = cfb.sector(id).ok_or("каталог вне файла")?;
            for e in sec.chunks_exact(128) {
                let nlen = (u16_at(e, 0x40).ok_or("каталог")? as usize).min(64);
                let units: Vec<u16> = e[..nlen.saturating_sub(2)].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                cfb.entries.push(Entry {
                    name: String::from_utf16_lossy(&units),
                    kind: e[0x42],
                    left: u32_at(e, 0x44).ok_or("каталог")?,
                    right: u32_at(e, 0x48).ok_or("каталог")?,
                    child: u32_at(e, 0x4C).ok_or("каталог")?,
                    start: u32_at(e, 0x74).ok_or("каталог")?,
                    size: u32_at(e, 0x78).ok_or("каталог")? as u64,
                });
            }
            if cfb.entries.len() > 100_000 {
                return Err("слишком много записей каталога".into());
            }
        }
        if cfb.entries.is_empty() {
            return Err("пустой каталог".into());
        }
        // Мини-FAT и мини-поток (хранится в корневой записи).
        let first_mini = u32_at(data, 0x3C).ok_or("заголовок")?;
        for id in cfb.chain(first_mini, &cfb.fat, data.len() / cfb.sector_size + 1)? {
            let sec = cfb.sector(id).ok_or("мини-FAT вне файла")?;
            for i in 0..cfb.sector_size / 4 {
                cfb.mini_fat.push(u32_at(sec, 4 * i).ok_or("мини-FAT")?);
            }
        }
        let (rs, rz) = (cfb.entries[0].start, cfb.entries[0].size as usize);
        cfb.mini_stream = cfb.read_regular(rs, rz)?;
        Ok(cfb)
    }

    /// Все потоки с полными путями (`VBA/dir`), обход дерева каталога с защитой от петель.
    fn paths(&self) -> Vec<(String, usize)> {
        let mut out = Vec::new();
        let mut seen = vec![false; self.entries.len()];
        let mut stack: Vec<(u32, String)> = vec![(self.entries[0].child, String::new())];
        while let Some((id, prefix)) = stack.pop() {
            let i = id as usize;
            if id == FREE || i >= self.entries.len() || seen[i] {
                continue;
            }
            seen[i] = true;
            let e = &self.entries[i];
            stack.push((e.left, prefix.clone()));
            stack.push((e.right, prefix.clone()));
            let full = format!("{prefix}{}", e.name);
            if e.kind == 1 {
                stack.push((e.child, format!("{full}/")));
            } else if e.kind == 2 {
                out.push((full, i));
            }
        }
        out
    }

    fn stream(&self, idx: usize) -> Result<Vec<u8>, String> {
        let e = &self.entries[idx];
        let size = usize::try_from(e.size).map_err(|_| "размер потока")?;
        if size < self.cutoff as usize {
            self.read_mini(e.start, size)
        } else {
            self.read_regular(e.start, size)
        }
    }
}

/// Распаковка MS-OVBA (2.4.1). Пустой вход даёт пустой результат.
pub fn decompress(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.is_empty() {
        return Ok(Vec::new());
    }
    if data[0] != 1 {
        return Err("неверная подпись сжатого контейнера".into());
    }
    let mut out: Vec<u8> = Vec::new();
    let mut pos = 1;
    while pos < data.len() {
        let header = u16_at(data, pos).ok_or("обрезанный заголовок фрагмента")?;
        let chunk_len = (header & 0x0FFF) as usize + 3;
        let compressed = header & 0x8000 != 0;
        let end = (pos + chunk_len).min(data.len());
        let chunk_start = out.len();
        let mut p = pos + 2;
        if !compressed {
            let raw = data.get(p..p + 4096).ok_or("обрезанный несжатый фрагмент")?;
            out.extend_from_slice(raw);
            pos += 4098;
            continue;
        }
        while p < end {
            let flags = data[p];
            p += 1;
            for bit in 0..8 {
                if p >= end {
                    break;
                }
                if flags & (1 << bit) == 0 {
                    out.push(data[p]);
                    p += 1;
                } else {
                    let token = u16_at(data, p).ok_or("обрезанный токен")?;
                    p += 2;
                    let diff = out.len() - chunk_start;
                    let mut bits = 4;
                    while (1usize << bits) < diff && bits < 12 {
                        bits += 1;
                    }
                    let len_mask = 0xFFFFu16 >> bits;
                    let length = (token & len_mask) as usize + 3;
                    let offset = ((token & !len_mask) >> (16 - bits)) as usize + 1;
                    if offset > out.len() - chunk_start {
                        return Err("ссылка за начало фрагмента".into());
                    }
                    for _ in 0..length {
                        let b = out[out.len() - offset];
                        out.push(b);
                    }
                }
                if out.len() > MAX_STREAM {
                    return Err("распакованный текст слишком велик".into());
                }
            }
        }
        pos += chunk_len;
    }
    Ok(out)
}

const CP1251_HI: [u16; 64] = [
    0x0402, 0x0403, 0x201A, 0x0453, 0x201E, 0x2026, 0x2020, 0x2021, 0x20AC, 0x2030, 0x0409, 0x2039, 0x040A, 0x040C, 0x040B, 0x040F,
    0x0452, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0xFFFD, 0x2122, 0x0459, 0x203A, 0x045A, 0x045C, 0x045B, 0x045F,
    0x00A0, 0x040E, 0x045E, 0x0408, 0x00A4, 0x0490, 0x00A6, 0x00A7, 0x0401, 0x00A9, 0x0404, 0x00AB, 0x00AC, 0x00AD, 0x00AE, 0x0407,
    0x00B0, 0x00B1, 0x0406, 0x0456, 0x0491, 0x00B5, 0x00B6, 0x00B7, 0x0451, 0x2116, 0x0454, 0x00BB, 0x0458, 0x0405, 0x0455, 0x0457,
];

/// Текст проекта в UTF-8: 1251 (русские проекты), 65001, иначе Latin-1 (кодировка 1252 для ASCII совпадает).
pub fn decode_text(bytes: &[u8], codepage: u16) -> String {
    match codepage {
        65001 => String::from_utf8_lossy(bytes).into_owned(),
        1251 => bytes
            .iter()
            .map(|&b| match b {
                0..=0x7F => b as char,
                0x80..=0xBF => char::from_u32(CP1251_HI[(b - 0x80) as usize] as u32).unwrap_or('\u{FFFD}'),
                _ => char::from_u32(0x0410 + (b - 0xC0) as u32).unwrap_or('\u{FFFD}'),
            })
            .collect(),
        _ => bytes.iter().map(|&b| b as char).collect(),
    }
}

/// Текст в кодировке проекта (1251, 65001, иначе только ASCII); `None`, если какой-то знак не представим.
pub fn encode_text(text: &str, codepage: u16) -> Option<Vec<u8>> {
    match codepage {
        65001 => Some(text.as_bytes().to_vec()),
        1251 => text
            .chars()
            .map(|c| match c as u32 {
                0..=0x7F => Some(c as u8),
                0x0410..=0x044F => Some(0xC0 + (c as u32 - 0x0410) as u8),
                u => CP1251_HI.iter().position(|&x| u32::from(x) == u && x != 0xFFFD).map(|i| 0x80 + i as u8),
            })
            .collect(),
        _ => text.chars().map(|c| c.is_ascii().then_some(c as u8)).collect(),
    }
}

/// Модули проекта с исходным текстом (только чтение, код не выполняется).
pub fn read_vba_project(data: &[u8]) -> Result<Vec<VbaModule>, String> {
    read_modules(&Cfb::open(data)?)
}

/// Поток формы: путь внутри хранилища формы (`f`, `o`, `i03/f`) и байты.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct VbaFormFile {
    pub path: String,
    pub data: Vec<u8>,
}

/// Хранилище формы проекта. Разбор формата ([MS-OFORMS]) делает интерфейс.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct VbaForm {
    pub name: String,
    pub files: Vec<VbaFormFile>,
}

const MAX_FORM_BYTES: usize = 32 * 1024 * 1024;

/// Формы проекта: хранилища в корне с потоком `f` (кроме `VBA`).
pub fn read_vba_forms(data: &[u8]) -> Result<Vec<VbaForm>, String> {
    let cfb = Cfb::open(data)?;
    let paths = cfb.paths();
    let mut names: Vec<&str> = paths
        .iter()
        .filter_map(|(p, _)| p.strip_suffix("/f").filter(|n| !n.contains('/') && !n.eq_ignore_ascii_case("VBA")))
        .collect();
    names.sort_unstable();
    let mut total = 0usize;
    let mut out = Vec::new();
    for name in names {
        let prefix = format!("{name}/");
        let mut files = Vec::new();
        for (path, idx) in &paths {
            if let Some(inner) = path.strip_prefix(&prefix) {
                let data = cfb.stream(*idx)?;
                total = total.saturating_add(data.len());
                if total > MAX_FORM_BYTES {
                    return Err("формы слишком велики".into());
                }
                files.push(VbaFormFile { path: inner.to_string(), data });
            }
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        out.push(VbaForm { name: name.to_string(), files });
    }
    Ok(out)
}

fn read_modules(cfb: &Cfb<'_>) -> Result<Vec<VbaModule>, String> {
    let paths = cfb.paths();
    let find = |p: &str| paths.iter().find(|(n, _)| n.eq_ignore_ascii_case(p)).map(|(_, i)| *i);
    let dir_idx = find("VBA/dir").ok_or_else(|| format!("в проекте нет потока VBA/dir (потоков: {})", paths.len()))?;
    let dir = decompress(&cfb.stream(dir_idx)?)?;

    // Записи dir: идентификатор (2), размер (4), данные. PROJECTVERSION (0x09) имеет ещё 2 байта.
    let mut codepage = 1252u16;
    let mut mods: Vec<(String, String, u32, String)> = Vec::new(); // имя, поток, смещение, тип
    let (mut name, mut stream, mut offset, mut kind) = (String::new(), String::new(), 0u32, String::from("unknown"));
    let mut pos = 0;
    while pos + 6 <= dir.len() {
        let id = u16_at(&dir, pos).ok_or("dir")?;
        let size = u32_at(&dir, pos + 2).ok_or("dir")? as usize;
        let body = dir.get(pos + 6..pos + 6 + size).ok_or("запись dir вне потока")?;
        pos += 6 + size;
        match id {
            0x03 if size == 2 => codepage = u16_at(body, 0).unwrap_or(1252),
            0x09 => pos += 2,
            0x19 => name = decode_text(body, codepage),
            0x1A => stream = decode_text(body, codepage),
            0x31 if size == 4 => offset = u32_at(body, 0).unwrap_or(0),
            0x21 => kind = "standard".into(),
            0x22 => kind = "document".into(),
            0x2B => {
                if mods.len() >= MAX_MODULES {
                    return Err("слишком много модулей".into());
                }
                mods.push((std::mem::take(&mut name), std::mem::take(&mut stream), offset, std::mem::replace(&mut kind, "unknown".into())));
                offset = 0;
            }
            0x10 => break,
            _ => {}
        }
    }
    let mut out = Vec::new();
    for (name, stream, offset, kind) in mods {
        let path = format!("VBA/{stream}");
        let src = match find(&path) {
            Some(i) => {
                let raw = cfb.stream(i)?;
                let body = raw.get(offset as usize..).ok_or("смещение модуля вне потока")?;
                decode_text(&decompress(body)?, codepage)
            }
            None => String::new(),
        };
        out.push(VbaModule { name, kind, source: src.replace("\r\n", "\n") });
    }
    Ok(out)
}
