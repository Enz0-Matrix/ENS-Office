// SPDX-License-Identifier: AGPL-3.0-or-later
//! Сверка собственного разбора `.ods` с LibreOffice (ADR-033, шаг ODS-3): файл открывается нашим
//! разбором и, в виде `.xlsx`, который сохранил LibreOffice, нашим разбором xlsx. Сравниваются
//! значения «как показано», формулы, объединения, скрытые строки, ширины, шрифт и заливка.
//! Запуск: `cargo run --example ods_compare -- файл.ods файл-от-LibreOffice.xlsx`; код возврата 1 при отличиях.

use ironcalc::import::{load_from_other_bytes, load_from_xlsx_bytes, load_xls_own};
use ironcalc::base::Model;

/// «12/8/26» и «12/08/26»: нули слева в числах не считаем отличием (LibreOffice дополняет месяц и день).
fn norm(s: &str) -> String {
    let mut out = String::new();
    let mut digits = String::new();
    let flush = |digits: &mut String, out: &mut String| {
        let t = digits.trim_start_matches('0');
        out.push_str(if t.is_empty() && !digits.is_empty() { "0" } else { t });
        digits.clear();
    };
    for c in s.chars() {
        if c.is_ascii_digit() {
            digits.push(c);
        } else {
            flush(&mut digits, &mut out);
            out.push(c);
        }
    }
    flush(&mut digits, &mut out);
    out
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let ods = std::fs::read(&args[1]).expect("ods");
    let xlsx = std::fs::read(&args[2]).expect("xlsx");
    let ours = if args[1].ends_with(".xls") {
        load_xls_own(&ods, "a", "en", "UTC", "en").expect("разбор xls")
    } else {
        load_from_other_bytes(&ods, "a", "en", "UTC", "en").expect("разбор ods")
    };
    let wb = load_from_xlsx_bytes(&xlsx, "b", "en", "UTC").expect("разбор xlsx LibreOffice");
    let mut lo = Model::from_workbook(wb, "en").expect("модель");
    lo.evaluate();
    let mut diffs = Vec::new();
    let names = |m: &Model| m.workbook.worksheets.iter().map(|s| s.name.clone()).collect::<Vec<_>>();
    if names(&ours) != names(&lo) {
        diffs.push(format!("листы: {:?} и {:?}", names(&ours), names(&lo)));
    }
    for (i, ws) in ours.workbook.worksheets.iter().enumerate() {
        let s = i as u32;
        let Ok(ws2) = lo.workbook.worksheet(s) else { continue };
        let (d1, d2) = (ws.dimension(), ws2.dimension());
        let (max_r, max_c) = (d1.max_row.max(d2.max_row), d1.max_column.max(d2.max_column));
        for r in 1..=max_r {
            for c in 1..=max_c {
                let a = ours.get_formatted_cell_value(s, r, c).unwrap_or_default();
                let b = lo.get_formatted_cell_value(s, r, c).unwrap_or_default();
                if norm(&a) != norm(&b) {
                    diffs.push(format!("«{}» ({r},{c}): значение {a:?} / LibreOffice {b:?}", ws.name));
                }
                let fa = ours.get_localized_cell_content(s, r, c).unwrap_or_default();
                let fb = lo.get_localized_cell_content(s, r, c).unwrap_or_default().replace('@', "");
                if fa.starts_with('=') && fa != fb {
                    diffs.push(format!("«{}» ({r},{c}): формула {fa:?} / LibreOffice {fb:?}", ws.name));
                }
                if let (Ok(x), Ok(y)) = (ours.get_style_for_cell(s, r, c), lo.get_style_for_cell(s, r, c)) {
                    if (x.font.b, x.font.i, x.font.u) != (y.font.b, y.font.i, y.font.u) {
                        diffs.push(format!("«{}» ({r},{c}): начертание", ws.name));
                    }
                    if x.fill.color != y.fill.color {
                        diffs.push(format!("«{}» ({r},{c}): заливка {:?} / {:?}", ws.name, x.fill.color, y.fill.color));
                    }
                }
            }
        }
        let mut m1: Vec<_> = ws.merged_cells.iter().map(|m| (m.row, m.column, m.width, m.height)).collect();
        let mut m2: Vec<_> = ws2.merged_cells.iter().map(|m| (m.row, m.column, m.width, m.height)).collect();
        m1.sort();
        m2.sort();
        if m1 != m2 {
            diffs.push(format!("«{}»: объединения {m1:?} / {m2:?}", ws.name));
        }
        for r in 1..=max_r {
            let (h1, h2) = (ours.is_row_hidden(s, r).unwrap_or(false), lo.is_row_hidden(s, r).unwrap_or(false));
            if h1 != h2 {
                diffs.push(format!("«{}» строка {r}: скрыта {h1} / {h2}", ws.name));
            }
        }
        for c in 1..=max_c {
            let (w1, w2) = (ours.get_column_width(s, c).unwrap_or(0.0), lo.get_column_width(s, c).unwrap_or(0.0));
            // в xlsx ширина хранится в знаках, движок переводит её по своему множителю: сравниваем с запасом
            if w1.min(w2) / w1.max(w2).max(1.0) < 0.8 {
                diffs.push(format!("«{}» столбец {c}: ширина {w1:.1} / {w2:.1}", ws.name));
            }
        }
        if (ws.frozen_rows, ws.frozen_columns) != (ws2.frozen_rows, ws2.frozen_columns) {
            diffs.push(format!(
                "«{}»: закрепление {:?} / {:?}",
                ws.name,
                (ws.frozen_rows, ws.frozen_columns),
                (ws2.frozen_rows, ws2.frozen_columns)
            ));
        }
        if ws.comments.len() != ws2.comments.len() {
            diffs.push(format!("«{}»: примечаний {} / {}", ws.name, ws.comments.len(), ws2.comments.len()));
        }
    }
    for d in &diffs {
        println!("ОТЛИЧИЕ {d}");
    }
    println!("{}: {} отличий", args[1], diffs.len());
    if !diffs.is_empty() {
        std::process::exit(1);
    }
}
