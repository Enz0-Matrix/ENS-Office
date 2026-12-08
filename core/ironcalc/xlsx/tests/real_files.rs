// SPDX-License-Identifier: AGPL-3.0-or-later
//! ADR-033: реальные файлы (не из LibreOffice): `demo-heavy.xlsx` (исходник) и сохранённые из него
//! `demo-heavy.xls` и `demo-heavy.ods`. Собственный разбор должен дать те же значения, формулы,
//! объединения и скрытые строки, что и исходный xlsx.
//! Отличия, которые заложены в самих файлах и не считаются ошибкой: цвет заливки в .xls ограничен палитрой
//! BIFF8 (#333399 вместо #1F4E78: так же читает LibreOffice); закрепление в этом .ods не записано.

use ironcalc::base::Model;
use ironcalc::import::{load_from_other_bytes, load_from_xlsx_bytes};

const DIR: &str = "../../../app/table/tests/fixtures/";

fn reference() -> Model<'static> {
    let bytes = std::fs::read(format!("{DIR}demo-heavy.xlsx")).unwrap();
    let wb = load_from_xlsx_bytes(&bytes, "ref", "en", "UTC").unwrap();
    let mut m = Model::from_workbook(wb, "en").unwrap();
    m.evaluate();
    m
}

fn check(file: &str) {
    let r = reference();
    let bytes = std::fs::read(format!("{DIR}{file}")).unwrap();
    let m = load_from_other_bytes(&bytes, "x", "en", "UTC", "en").unwrap();
    let names = |m: &Model| m.workbook.worksheets.iter().map(|s| s.name.clone()).collect::<Vec<_>>();
    assert_eq!(names(&m), names(&r), "{file}: листы");
    let (mut cells, mut formulas) = (0, 0);
    for (i, ws) in r.workbook.worksheets.iter().enumerate() {
        let s = i as u32;
        let d = ws.dimension();
        for row in 1..=d.max_row {
            for col in 1..=d.max_column {
                let (a, b) = (
                    m.get_formatted_cell_value(s, row, col).unwrap(),
                    r.get_formatted_cell_value(s, row, col).unwrap(),
                );
                assert_eq!(a, b, "{file} «{}»!{row},{col}: значение", ws.name);
                let (fa, fb) = (
                    m.get_localized_cell_content(s, row, col).unwrap(),
                    r.get_localized_cell_content(s, row, col).unwrap(),
                );
                assert_eq!(fa, fb, "{file} «{}»!{row},{col}: формула", ws.name);
                if !fb.is_empty() {
                    cells += 1;
                }
                if fb.starts_with('=') {
                    formulas += 1;
                }
            }
            assert_eq!(
                m.is_row_hidden(s, row).unwrap(),
                r.is_row_hidden(s, row).unwrap(),
                "{file} «{}» строка {row}: скрытие",
                ws.name
            );
        }
        let merged = |ws: &ironcalc::base::types::Worksheet| {
            let mut v: Vec<_> = ws.merged_cells.iter().map(|c| (c.row, c.column, c.width, c.height)).collect();
            v.sort();
            v
        };
        assert_eq!(merged(m.workbook.worksheet(s).unwrap()), merged(ws), "{file} «{}»: объединения", ws.name);
        // жирный и курсив совпадают у каждой десятой ячейки (полный обход дорог в отладочной сборке);
        // строки формата вроде `dd\\.mm\\.yyyy` и `DD.MM.YYYY` равны по смыслу, их сверяют показанные значения выше
        for row in (1..=d.max_row).step_by(10) {
            for col in 1..=d.max_column {
                let (x, y) = (m.get_style_for_cell(s, row, col).unwrap(), r.get_style_for_cell(s, row, col).unwrap());
                assert_eq!((x.font.b, x.font.i), (y.font.b, y.font.i), "{file} «{}»!{row},{col}: стиль", ws.name);
            }
        }
    }
    assert_eq!(cells, 119_872, "{file}: непустых ячеек");
    assert_eq!(formulas, 73_630, "{file}: формул");
}

#[test]
fn real_xls_matches_the_source_xlsx() {
    check("demo-heavy.xls");
}

#[test]
fn real_ods_matches_the_source_xlsx() {
    check("demo-heavy.ods");
}
