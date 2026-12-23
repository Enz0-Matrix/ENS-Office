// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: рисунки и кнопки листа `.xls` (MS-ODRAW + записи OBJ, TXO).
//!
//! Переносятся картинки PNG и JPEG, кнопки элементов управления и фигуры с назначенным макросом.
//! Макрос на картинке это прозрачная фигура поверх неё: так он работает и после сохранения в xlsx.
//! Диаграммы, ActiveX, метафайлы и сгруппированные рисунки не переносятся (о них сообщает вызывающий).

use ironcalc_base::types::{Image, Shape};
use ironcalc_base::Model;

const MAX_OBJECTS: usize = 500;
const MAX_IMAGE_BYTES: usize = 20_000_000;

/// Запись OBJ листа (и текст из TXO, если он есть).
#[derive(Default)]
pub(crate) struct Obj {
    pub kind: u16,
    /// Есть `pictFmla`: внедрённый объект или элемент ActiveX.
    pub embedded: bool,
    /// Номер имени (с 1), на которое ссылается назначенный макрос.
    pub macro_name: Option<usize>,
    pub text: String,
}

/// Углы рисунка: столбец и строка с 0, смещения в 1/1024 ширины и 1/256 высоты.
#[derive(Clone, Copy)]
struct Anchor {
    col1: u16,
    dx1: u16,
    row1: u16,
    dy1: u16,
    col2: u16,
    dx2: u16,
    row2: u16,
    dy2: u16,
}

#[derive(Default)]
struct Sp {
    anchor: Option<Anchor>,
    /// Номер картинки (с 1).
    pib: usize,
    hidden: bool,
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?))
}

/// Разбор записи OBJ: подзаписи `ft`, `cb`, данные.
pub(crate) fn parse_obj(d: &[u8]) -> Obj {
    let mut obj = Obj::default();
    let mut p = 0;
    while let (Some(ft), Some(cb)) = (u16_at(d, p), u16_at(d, p + 2)) {
        let body = d.get(p + 4..p + 4 + cb as usize).unwrap_or(&[]);
        match ft {
            0x00 => break,
            0x15 => obj.kind = u16_at(body, 0).unwrap_or(0),
            0x09 => obj.embedded = true,
            // FtMacro: длина формулы, 4 байта, формула из одной ссылки на имя (PtgName)
            0x04 => {
                if matches!(body.get(6), Some(0x23 | 0x43 | 0x63)) {
                    obj.macro_name = u32_at(body, 7).map(|n| n as usize);
                }
            }
            _ => {}
        }
        p += 4 + cb as usize;
    }
    obj
}

/// Записи OfficeArt: (версия и экземпляр, тип, тело).
fn records(b: &[u8]) -> impl Iterator<Item = (u16, u16, &[u8])> {
    let mut p = 0;
    std::iter::from_fn(move || {
        let (ver, kind, len) = (u16_at(b, p)?, u16_at(b, p + 2)?, u32_at(b, p + 4)? as usize);
        let end = (p + 8).saturating_add(len).min(b.len());
        let body = b.get(p + 8..end).unwrap_or(&[]);
        p = end;
        Some((ver, kind, body))
    })
}

fn blip(ver: u16, kind: u16, body: &[u8]) -> Option<(&'static str, &[u8])> {
    let ext = match kind {
        0xF01D | 0xF02A => "jpeg",
        0xF01E => "png",
        _ => return None,
    };
    // один или два идентификатора по 16 байт и байт метки
    let skip = if (ver >> 4) & 1 == 1 { 33 } else { 17 };
    let data = body.get(skip..)?;
    let magic: &[u8] = if ext == "png" { &[0x89, b'P', b'N', b'G'] } else { &[0xFF, 0xD8] };
    data.starts_with(magic).then_some((ext, data))
}

/// Картинки книги по порядку номеров (записи MSODRAWINGGROUP, склеенные вместе).
pub(crate) fn blips(group: &[u8]) -> Vec<Option<(&'static str, &[u8])>> {
    let mut out = Vec::new();
    let mut stack = vec![group];
    while let Some(b) = stack.pop() {
        for (_, kind, body) in records(b) {
            match kind {
                0xF000 => stack.push(body),
                // BStore: элементы FBSE с вложенной картинкой или сразу картинки
                0xF001 => {
                    for (v, k, item) in records(body) {
                        let found = if k == 0xF007 {
                            let at = 36 + item.get(33).copied().unwrap_or(0) as usize;
                            records(item.get(at..).unwrap_or(&[])).next().and_then(|(v, k, b)| blip(v, k, b))
                        } else {
                            blip(v, k, item)
                        };
                        out.push(found);
                    }
                }
                _ => {}
            }
        }
    }
    out
}

/// Фигуры листа, у которых есть запись OBJ, в том же порядке.
fn shapes_of(drawing: &[u8]) -> Vec<Sp> {
    fn walk(b: &[u8], depth: u8, out: &mut Vec<Sp>) {
        for (ver, kind, body) in records(b) {
            if kind == 0xF004 {
                let mut sp = Sp::default();
                let mut client = false;
                for (v, k, data) in records(body) {
                    match k {
                        0xF00B => {
                            for i in 0..(v >> 4) as usize {
                                let (Some(id), Some(value)) = (u16_at(data, i * 6), u32_at(data, i * 6 + 2)) else { break };
                                match id & 0x3FFF {
                                    0x104 => sp.pib = value as usize,
                                    // fHidden с признаком, что значение задано
                                    0x3BF => sp.hidden = value & 0x0002_0002 == 0x0002_0002,
                                    _ => {}
                                }
                            }
                        }
                        0xF010 => {
                            let at = |i: usize| u16_at(data, 2 + i * 2).unwrap_or(0);
                            if data.len() >= 18 {
                                sp.anchor = Some(Anchor {
                                    col1: at(0),
                                    dx1: at(1),
                                    row1: at(2),
                                    dy1: at(3),
                                    col2: at(4),
                                    dx2: at(5),
                                    row2: at(6),
                                    dy2: at(7),
                                });
                            }
                        }
                        0xF011 => client = true,
                        _ => {}
                    }
                }
                if client && out.len() < MAX_OBJECTS {
                    out.push(sp);
                }
            } else if ver & 0x0F == 0x0F && depth < 16 {
                walk(body, depth + 1, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(drawing, 0, &mut out);
    out
}

/// Положение в пикселях листа: ячейка левого верхнего угла, сдвиг в ней и размер.
fn place(m: &Model, sheet: u32, a: Anchor) -> (i32, i32, i32, i32, i32, i32) {
    let width = |c: i32| m.get_column_width(sheet, c).unwrap_or(0.0);
    let height = |r: i32| m.get_row_height(sheet, r).unwrap_or(0.0);
    let (c1, r1) = (a.col1 as i32 + 1, a.row1 as i32 + 1);
    let (c2, r2) = (a.col2 as i32 + 1, a.row2 as i32 + 1);
    let dx = width(c1) * a.dx1.min(1024) as f64 / 1024.0;
    let dy = height(r1) * a.dy1.min(256) as f64 / 256.0;
    let w = (c1..c2.min(16384)).map(width).sum::<f64>() + width(c2) * a.dx2.min(1024) as f64 / 1024.0 - dx;
    let h = (r1..r2.min(r1 + 10_000)).map(height).sum::<f64>() + height(r2) * a.dy2.min(256) as f64 / 256.0 - dy;
    (r1, c1, dx.round() as i32, dy.round() as i32, w.round().max(1.0) as i32, h.round().max(1.0) as i32)
}

/// Добавляет рисунки на лист. Ответ: сколько объектов перенести не удалось.
pub(crate) fn add(
    m: &mut Model,
    sheet: u32,
    drawing: &[u8],
    objects: &[Obj],
    pictures: &[Option<(&'static str, &[u8])>],
    names: &[String],
) -> usize {
    let shapes = shapes_of(drawing);
    let (mut images, mut figures) = (Vec::new(), Vec::new());
    let mut lost = 0;
    let mut bytes = 0;
    for (i, obj) in objects.iter().enumerate() {
        // 0x19 — примечание, оно переносится отдельно
        if obj.kind == 0x19 {
            continue;
        }
        let found = shapes.get(i).filter(|s| !s.hidden).and_then(|s| Some((s, s.anchor?)));
        let Some((sp, anchor)) = found else {
            lost += 1;
            continue;
        };
        let (row, column, dx, dy, width, height) = place(m, sheet, anchor);
        let name = obj.macro_name.and_then(|n| names.get(n.checked_sub(1)?)).filter(|n| !n.is_empty());
        let ens_macro = name.map(|n| format!("[0]!{n}")).unwrap_or_default();
        let figure = |kind: u8, fill: &str, line: &str, text: &str, ens_macro: String| Shape {
            kind,
            text: text.to_string(),
            fill: fill.to_string(),
            line_color: line.to_string(),
            line_width: 0,
            text_color: String::new(),
            font_size: 0.0,
            bold: false,
            align: 1,
            flip: false,
            flip_h: false,
            flip_v: false,
            rotation: 0,
            row,
            column,
            dx,
            dy,
            width,
            height,
            ens_macro,
        };
        match obj.kind {
            // картинка
            0x08 if !obj.embedded => {
                let picture = sp.pib.checked_sub(1).and_then(|p| pictures.get(p).copied().flatten());
                match picture {
                    Some((ext, data)) if bytes + data.len() <= MAX_IMAGE_BYTES => {
                        bytes += data.len();
                        images.push(Image {
                            name: format!("Рисунок {}", images.len() + 1),
                            row,
                            column,
                            dx,
                            dy,
                            width,
                            height,
                            ext: ext.to_string(),
                            data: data.to_vec(),
                            flip_h: false,
                            flip_v: false,
                        });
                    }
                    _ => lost += 1,
                }
                if !ens_macro.is_empty() {
                    figures.push(figure(0, "", "", "", ens_macro));
                }
            }
            // кнопка элемента управления
            0x07 => figures.push(figure(1, "#F0F0F0", "#808080", &obj.text, ens_macro)),
            // надпись
            0x06 => figures.push(figure(5, "", "", &obj.text, ens_macro)),
            // прочие автофигуры переносятся, только если на них назначен макрос
            0x01..=0x04 | 0x09 | 0x1E if !ens_macro.is_empty() => {
                figures.push(figure(0, "#F0F0F0", "#808080", &obj.text, ens_macro));
            }
            _ => lost += 1,
        }
    }
    if let Ok(ws) = m.workbook.worksheet_mut(sheet) {
        ws.ens_images.extend(images);
        ws.ens_shapes.extend(figures);
    }
    lost
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn obj_record_with_macro() {
        // ftCmo (кнопка), ftMacro (ссылка на имя № 2), конец
        let mut d = vec![0x15, 0, 18, 0, 7, 0, 1, 0, 0x11, 0x60];
        d.extend([0; 12]);
        d.extend([0x04, 0, 12, 0, 5, 0, 0, 0, 0, 0, 0x23, 2, 0, 0, 0, 0]);
        d.extend([0, 0, 0, 0]);
        let o = parse_obj(&d);
        assert_eq!((o.kind, o.macro_name, o.embedded), (7, Some(2), false));
    }

    #[test]
    fn broken_drawing_is_ignored() {
        assert!(shapes_of(&[0x0F, 0, 4, 0xF0, 0xFF, 0xFF, 0xFF, 0xFF, 1, 2]).is_empty());
        assert!(blips(&[1, 2, 3]).is_empty());
    }
}
