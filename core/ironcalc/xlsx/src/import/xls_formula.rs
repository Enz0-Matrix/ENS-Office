// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: формулы BIFF8 (токены `Ptg`, [MS-XLS] 2.5.198) → текст формулы в нашем синтаксисе
//! (ADR-033, шаг XLS-3). Всё, что не удаётся перевести, возвращает `None`: вызывающий код
//! оставляет значение из файла и называет потерю.

use ironcalc_base::expressions::utils::{number_to_column, quote_name};

use super::xls_ftab::{FTAB, FTAB_ARGC};

/// Что нужно знать о книге для ссылок на другие листы и имена.
pub(super) struct Ctx<'a> {
    /// Имена листов в порядке `BOUNDSHEET` (с листами диаграмм).
    pub sheets: &'a [String],
    /// Таблица `EXTERNSHEET`: (книга ссылок, первый лист, последний лист).
    pub xti: &'a [(u16, i16, i16)],
    /// Книги ссылок (`SUPBOOK`), внутренняя ли книга.
    pub internal: &'a [bool],
    /// Определённые имена по порядку записей `NAME`; пусто — имя не переносится.
    pub names: &'a [String],
    /// Внешние имена по книгам ссылок (`EXTERNNAME`): сюда попадают функции Excel 2007+ вида `_xlfn.IFERROR`.
    pub extnames: &'a [Vec<String>],
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?))
}

fn col_name(col: i32) -> Option<String> {
    number_to_column(col + 1)
}

fn cell_text(row: i32, col: i32, row_rel: bool, col_rel: bool) -> Option<String> {
    Some(format!(
        "{}{}{}{}",
        if col_rel { "" } else { "$" },
        col_name(col)?,
        if row_rel { "" } else { "$" },
        row + 1
    ))
}

/// Ссылка `PtgRef` (абсолютные номера) или `PtgRefN` (смещения от ячейки с формулой).
fn ref_text(d: &[u8], relative_to: Option<(i32, i32)>) -> Option<String> {
    let rw = u16_at(d, 0)?;
    let cf = u16_at(d, 2)?;
    let (row_rel, col_rel) = (cf & 0x8000 != 0, cf & 0x4000 != 0);
    let (row, col) = match relative_to {
        None => (rw as i32, (cf & 0x3FFF) as i32),
        Some((br, bc)) => {
            let row = if row_rel { (br + rw as i16 as i32).rem_euclid(65536) } else { rw as i32 };
            let col = if col_rel { (bc + (cf & 0xFF) as u8 as i8 as i32).rem_euclid(256) } else { (cf & 0x3FFF) as i32 };
            (row, col)
        }
    };
    cell_text(row, col, row_rel, col_rel)
}

fn area_text(d: &[u8], relative_to: Option<(i32, i32)>) -> Option<String> {
    let (rw1, rw2) = (u16_at(d, 0)?, u16_at(d, 2)?);
    let (cf1, cf2) = (u16_at(d, 4)?, u16_at(d, 6)?);
    let rel = |cf: u16| (cf & 0x8000 != 0, cf & 0x4000 != 0);
    let pos = |rw: u16, cf: u16| -> (i32, i32) {
        let (row_rel, col_rel) = rel(cf);
        match relative_to {
            None => (rw as i32, (cf & 0x3FFF) as i32),
            Some((br, bc)) => (
                if row_rel { (br + rw as i16 as i32).rem_euclid(65536) } else { rw as i32 },
                if col_rel { (bc + (cf & 0xFF) as u8 as i8 as i32).rem_euclid(256) } else { (cf & 0x3FFF) as i32 },
            ),
        }
    };
    let (r1, c1) = pos(rw1, cf1);
    let (r2, c2) = pos(rw2, cf2);
    let ((rr1, cr1), (rr2, cr2)) = (rel(cf1), rel(cf2));
    // столбцы целиком (`A:B`) и строки целиком (`1:3`)
    if rw1 == 0 && rw2 == 0xFFFF {
        let d1 = if cr1 { "" } else { "$" };
        let d2 = if cr2 { "" } else { "$" };
        return Some(format!("{d1}{}:{d2}{}", col_name(c1)?, col_name(c2)?));
    }
    if (cf1 & 0xFF) == 0 && (cf2 & 0xFF) == 0xFF && relative_to.is_none() {
        let d1 = if rr1 { "" } else { "$" };
        let d2 = if rr2 { "" } else { "$" };
        return Some(format!("{d1}{}:{d2}{}", r1 + 1, r2 + 1));
    }
    Some(format!(
        "{}:{}",
        cell_text(r1, c1, rr1, cr1)?,
        cell_text(r2, c2, rr2, cr2)?
    ))
}

fn sheet_prefix(ctx: &Ctx, ixti: u16) -> Option<String> {
    let (sup, first, last) = *ctx.xti.get(ixti as usize)?;
    if !ctx.internal.get(sup as usize).copied().unwrap_or(false) || first < 0 || last < 0 {
        return None;
    }
    let a = ctx.sheets.get(first as usize)?;
    if first == last {
        Some(format!("{}!", quote_name(a)))
    } else {
        let b = ctx.sheets.get(last as usize)?;
        Some(format!("{}!", quote_name(&format!("{a}:{b}"))))
    }
}

fn error_name(code: u8) -> &'static str {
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

fn quote_str(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

/// Читает значение массива-константы из дополнительных данных формулы.
fn array_constant(extra: &[u8], pos: &mut usize) -> Option<String> {
    let cols = match *extra.get(*pos)? {
        0 => 256,
        n => n as usize,
    };
    let rows = u16_at(extra, *pos + 1)? as usize + 1;
    *pos += 3;
    let mut out = String::from("{");
    for r in 0..rows {
        if r > 0 {
            out.push(';');
        }
        for c in 0..cols {
            if c > 0 {
                out.push(',');
            }
            let t = *extra.get(*pos)?;
            *pos += 1;
            match t {
                0x00 => *pos += 8,
                0x01 => {
                    let v = f64::from_le_bytes(extra.get(*pos..*pos + 8)?.try_into().ok()?);
                    *pos += 8;
                    out.push_str(&format!("{v}"));
                }
                0x02 => {
                    let cch = u16_at(extra, *pos)? as usize;
                    let high = extra.get(*pos + 2)? & 1 == 1;
                    let n = cch * if high { 2 } else { 1 };
                    let bytes = extra.get(*pos + 3..*pos + 3 + n)?;
                    let s = if high {
                        let u: Vec<u16> = bytes.chunks_exact(2).map(|x| u16::from_le_bytes([x[0], x[1]])).collect();
                        String::from_utf16_lossy(&u)
                    } else {
                        bytes.iter().map(|&b| b as char).collect()
                    };
                    *pos += 3 + n;
                    out.push_str(&quote_str(&s));
                }
                0x04 => {
                    out.push_str(if *extra.get(*pos)? != 0 { "TRUE" } else { "FALSE" });
                    *pos += 8;
                }
                0x10 => {
                    out.push_str(error_name(*extra.get(*pos)?));
                    *pos += 8;
                }
                _ => return None,
            }
        }
    }
    out.push('}');
    Some(out)
}

/// Переводит `rgce` в текст формулы (без «=»). `base` — ячейка с формулой (для `PtgRefN` в общих формулах).
pub(super) fn convert(rgce: &[u8], extra: &[u8], ctx: &Ctx, base: (i32, i32)) -> Option<String> {
    let mut st: Vec<String> = Vec::new();
    let mut p = 0usize;
    let mut extra_pos = 0usize;
    macro_rules! pop {
        () => {
            st.pop()?
        };
    }
    while p < rgce.len() {
        let ptg = rgce[p];
        p += 1;
        let id = if ptg >= 0x20 { (ptg & 0x1F) | 0x20 } else { ptg };
        match id {
            0x03..=0x0E | 0x0F | 0x10 | 0x11 => {
                let b = pop!();
                let a = pop!();
                let op = match id {
                    0x03 => "+",
                    0x04 => "-",
                    0x05 => "*",
                    0x06 => "/",
                    0x07 => "^",
                    0x08 => "&",
                    0x09 => "<",
                    0x0A => "<=",
                    0x0B => "=",
                    0x0C => ">=",
                    0x0D => ">",
                    0x0E => "<>",
                    0x0F => " ",
                    0x10 => ",",
                    _ => ":",
                };
                st.push(format!("{a}{op}{b}"));
            }
            0x12 => {
                let a = pop!();
                st.push(format!("+{a}"));
            }
            0x13 => {
                let a = pop!();
                st.push(format!("-{a}"));
            }
            0x14 => {
                let a = pop!();
                st.push(format!("{a}%"));
            }
            0x15 => {
                let a = pop!();
                st.push(format!("({a})"));
            }
            0x16 => st.push(String::new()),
            0x17 => {
                let cch = *rgce.get(p)? as usize;
                let high = rgce.get(p + 1)? & 1 == 1;
                let n = cch * if high { 2 } else { 1 };
                let bytes = rgce.get(p + 2..p + 2 + n)?;
                let s = if high {
                    let u: Vec<u16> = bytes.chunks_exact(2).map(|x| u16::from_le_bytes([x[0], x[1]])).collect();
                    String::from_utf16_lossy(&u)
                } else {
                    bytes.iter().map(|&b| b as char).collect()
                };
                p += 2 + n;
                st.push(quote_str(&s));
            }
            0x19 => {
                let grbit = *rgce.get(p)?;
                let data = u16_at(rgce, p + 1)?;
                p += 3;
                match grbit {
                    0x04 => p += 2 * (data as usize + 1), // CHOOSE: таблица переходов
                    0x10 => {
                        let a = pop!();
                        st.push(format!("SUM({a})"));
                    }
                    _ => {} // IF/GOTO/пробелы/«летучая»: на текст формулы не влияют
                }
            }
            0x1C => {
                st.push(error_name(*rgce.get(p)?).to_string());
                p += 1;
            }
            0x1D => {
                st.push(if *rgce.get(p)? != 0 { "TRUE" } else { "FALSE" }.to_string());
                p += 1;
            }
            0x1E => {
                st.push(u16_at(rgce, p)?.to_string());
                p += 2;
            }
            0x1F => {
                let v = f64::from_le_bytes(rgce.get(p..p + 8)?.try_into().ok()?);
                st.push(format!("{v}"));
                p += 8;
            }
            // массив-константа: данные в хвосте
            0x20 => {
                p += 7;
                st.push(array_constant(extra, &mut extra_pos)?);
            }
            0x21 => {
                let i = u16_at(rgce, p)? as usize;
                p += 2;
                let name = FTAB.get(i)?;
                let argc = FTAB_ARGC[i];
                if argc == 255 || argc == 254 {
                    return None;
                }
                let n = argc as usize;
                if st.len() < n {
                    return None;
                }
                let args = st.split_off(st.len() - n);
                st.push(format!("{name}({})", args.join(",")));
            }
            0x22 => {
                let n = (*rgce.get(p)? & 0x7F) as usize;
                let i = (u16_at(rgce, p + 1)? & 0x7FFF) as usize;
                p += 3;
                if st.len() < n {
                    return None;
                }
                let mut args = st.split_off(st.len() - n);
                if i == 255 {
                    // функция пользователя: первый аргумент — её имя
                    if args.is_empty() {
                        return None;
                    }
                    let name = args.remove(0);
                    st.push(format!("{name}({})", args.join(",")));
                } else {
                    st.push(format!("{}({})", FTAB.get(i)?, args.join(",")));
                }
            }
            0x23 => {
                let i = rgce.get(p..p + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))? as usize;
                p += 4;
                let name = ctx.names.get(i.checked_sub(1)?)?;
                if name.is_empty() {
                    return None;
                }
                st.push(name.clone());
            }
            0x24 => {
                st.push(ref_text(rgce.get(p..p + 4)?, None)?);
                p += 4;
            }
            0x25 => {
                st.push(area_text(rgce.get(p..p + 8)?, None)?);
                p += 8;
            }
            // подсказки вычислителя: пропускаем
            0x26 | 0x27 | 0x28 => {
                if id == 0x26 {
                    // в хвосте лежит список областей
                    let n = u16_at(extra, extra_pos)? as usize;
                    extra_pos += 2 + 8 * n;
                }
                p += 6;
            }
            0x29 | 0x2E | 0x2F => p += 2,
            0x2A => {
                p += 4;
                st.push("#REF!".to_string());
            }
            0x2B => {
                p += 8;
                st.push("#REF!".to_string());
            }
            0x2C => {
                st.push(ref_text(rgce.get(p..p + 4)?, Some(base))?);
                p += 4;
            }
            0x2D => {
                st.push(area_text(rgce.get(p..p + 8)?, Some(base))?);
                p += 8;
            }
            0x39 => {
                let sup = ctx.xti.get(u16_at(rgce, p)? as usize).map(|x| x.0 as usize);
                let i = rgce.get(p + 2..p + 6).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))? as usize;
                p += 6;
                let name = ctx.extnames.get(sup?)?.get(i.checked_sub(1)?)?;
                st.push(name.strip_prefix("_xlfn.").unwrap_or(name).to_string());
            }
            0x3A => {
                let pre = sheet_prefix(ctx, u16_at(rgce, p)?)?;
                st.push(format!("{pre}{}", ref_text(rgce.get(p + 2..p + 6)?, None)?));
                p += 6;
            }
            0x3B => {
                let pre = sheet_prefix(ctx, u16_at(rgce, p)?)?;
                st.push(format!("{pre}{}", area_text(rgce.get(p + 2..p + 10)?, None)?));
                p += 10;
            }
            0x3C => {
                p += 6;
                st.push("#REF!".to_string());
            }
            0x3D => {
                p += 10;
                st.push("#REF!".to_string());
            }
            // PtgExp, PtgTbl, PtgNameX, PtgExtend и неизвестное
            _ => return None,
        }
    }
    if st.len() == 1 {
        st.pop()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> Ctx<'static> {
        static SHEETS: [String; 0] = [];
        Ctx { sheets: &SHEETS, xti: &[], internal: &[], names: &[], extnames: &[] }
    }

    fn rf(row: u16, col: u16, row_rel: bool, col_rel: bool) -> Vec<u8> {
        let mut v = vec![0x24];
        v.extend(row.to_le_bytes());
        let c = col | if row_rel { 0x8000 } else { 0 } | if col_rel { 0x4000 } else { 0 };
        v.extend(c.to_le_bytes());
        v
    }

    #[test]
    fn arithmetic_and_functions() {
        // =SUM(A1:B2)*2 (SUM с одним аргументом пишется как PtgAttr)
        let mut t = vec![0x25, 0, 0, 1, 0, 0, 0xC0, 1, 0xC0];
        t.extend([0x19, 0x10, 0, 0]);
        t.extend([0x1E, 2, 0, 0x05]);
        assert_eq!(convert(&t, &[], &ctx(), (0, 0)).as_deref(), Some("SUM(A1:B2)*2"));
        // =A1+$B$2
        let mut t = rf(0, 0, true, true);
        t.extend(rf(1, 1, false, false));
        t.push(0x03);
        assert_eq!(convert(&t, &[], &ctx(), (0, 0)).as_deref(), Some("A1+$B$2"));
        // =IF(A1>1,"да","нет")
        let mut t = rf(0, 0, true, true);
        t.extend([0x1E, 1, 0, 0x0D]);
        t.extend([0x19, 0x02, 0, 0]);
        t.extend([0x17, 2, 1, 0xB4, 0x04, 0xB0, 0x04]); // «да» (UTF-16: д=0x0434, а=0x0430)
        t.extend([0x19, 0x08, 0, 0]);
        t.extend([0x17, 3, 0, b'n', b'e', b't']);
        t.extend([0x22, 3, 1, 0]); // IF, 3 аргумента
        assert!(convert(&t, &[], &ctx(), (0, 0)).is_some_and(|s| s.starts_with("IF(A1>1,\"")), "{:?}", convert(&t, &[], &ctx(), (0, 0)));
    }

    #[test]
    fn relative_refs_in_shared_formulas() {
        // RefN: строка +1, столбец -1 от (5, 3) → C... (6, 2) = C7
        let mut t = vec![0x2C];
        t.extend(1u16.to_le_bytes());
        t.extend((0xC000u16 | 0xFF).to_le_bytes());
        assert_eq!(convert(&t, &[], &ctx(), (5, 3)).as_deref(), Some("C7"));
    }

    #[test]
    fn unsupported_returns_none() {
        assert!(convert(&[0x01, 0, 0, 0, 0], &[], &ctx(), (0, 0)).is_none());
        assert!(convert(&[0x03], &[], &ctx(), (0, 0)).is_none());
    }
}
