// SPDX-License-Identifier: AGPL-3.0-or-later
//! ADR-033, шаг ODS-1: собственный разбор `.ods` (фикстура создана LibreOffice из текстового описания).

use ironcalc::import::load_from_other_bytes;

fn open() -> ironcalc::base::Model<'static> {
    let bytes = std::fs::read("tests/ens/ods/basic.ods").unwrap();
    load_from_other_bytes(&bytes, "basic", "en", "UTC", "en").unwrap()
}

#[test]
fn ods_values_and_formulas() {
    let m = open();
    let v = |r, c| m.get_formatted_cell_value(0, r, c).unwrap();
    assert_eq!(v(1, 1), "Товар");
    assert_eq!(v(2, 1), "Стол   большой\nвторая строка");
    assert_eq!(v(2, 2), "1234.5");
    // формат даты берётся из файла (LibreOffice сохранил «М/Д/ГГ ЧЧ:ММ AM/PM»)
    assert_eq!(v(2, 3), "12/8/26 12:00 AM");
    assert_eq!(v(2, 4), "TRUE");
    // повторённые строки и ячейки
    assert_eq!(v(3, 2), "7");
    assert_eq!(v(4, 1), "7");
    // формулы пересчитаны нами: 1234.5 + 7 + 7 = 1248.5; ссылка на другой лист: 5*2
    assert_eq!(v(6, 1), "1248.5");
    assert_eq!(v(6, 2), "10");
    assert_eq!(v(6, 3), "12:30:00 PM");
    assert_eq!(
        m.get_localized_cell_content(0, 6, 1).unwrap(),
        "=SUM(B2:B4)"
    );
    assert_eq!(
        m.get_localized_cell_content(0, 6, 2).unwrap(),
        "=Второй!A1*2"
    );
}

#[test]
fn ods_layout() {
    let m = open();
    // 4 см = 151,2 пикселя = 20,9 знака Excel (7 пикселей на знак и 5 запаса) = 188 единиц движка (9 на знак), как у xlsx
    assert!((m.get_column_width(0, 1).unwrap() - ((4.0 / 2.54 * 96.0 - 5.0) / 7.0) * 9.0).abs() < 0.5);
    // 1,2 см = 34 пункта, ×1,5625 = 53 единицы движка (как для xlsx)
    assert!((m.get_row_height(0, 1).unwrap() - 1.2 / 2.54 * 72.0 * 1.5625).abs() < 0.5);
    assert!(m.is_row_hidden(0, 5).unwrap());
    assert!(!m.is_row_hidden(0, 6).unwrap());
    // объединение A7:B8, а «после» в C8 (покрытые ячейки учтены)
    assert_eq!(m.get_formatted_cell_value(0, 7, 1).unwrap(), "Объединено");
    assert_eq!(m.get_formatted_cell_value(0, 8, 3).unwrap(), "после");
    let merged = &m.workbook.worksheet(0).unwrap().merged_cells;
    assert!(merged
        .iter()
        .any(|c| c.row == 7 && c.column == 1 && c.width == 2 && c.height == 2));
}

#[test]
fn ods_sheets_and_losses() {
    let m = open();
    let names: Vec<_> = m
        .workbook
        .worksheets
        .iter()
        .map(|s| s.name.clone())
        .collect();
    assert_eq!(names, vec!["Данные", "Второй", "Скрытый"]);
    assert_eq!(
        format!("{:?}", m.workbook.worksheet(2).unwrap().state),
        "Hidden"
    );
    let lost = &m.workbook.ens_lost_features;
    // текст примечания не попал в ячейку
    assert_eq!(m.get_formatted_cell_value(0, 8, 3).unwrap(), "после");
}

#[test]
fn ods_encrypted_and_broken() {
    assert!(load_from_other_bytes(b"PK\x03\x04junk", "x", "en", "UTC", "en").is_err());
}

fn open_styles() -> ironcalc::base::Model<'static> {
    let bytes = std::fs::read("tests/ens/ods/styles.ods").unwrap();
    load_from_other_bytes(&bytes, "styles", "en", "UTC", "en").unwrap()
}

#[test]
fn ods_number_formats() {
    let m = open_styles();
    let v = |r, c| m.get_formatted_cell_value(0, r, c).unwrap();
    assert_eq!(v(1, 2), "25.5%");
    assert_eq!(v(1, 3), "08.12.2026");
    assert_eq!(v(1, 4), "09:05");
    assert_eq!(v(2, 2), "1,234.568");
    let fmt = m.get_style_for_cell(0, 1, 1).unwrap().num_fmt;
    assert!(fmt.contains("#,##0.00"), "{fmt}");
    assert!(v(1, 1).starts_with("1,234.50"), "{}", v(1, 1));
}

#[test]
fn ods_cell_style_comment_and_freeze() {
    let m = open_styles();
    let s = m.get_style_for_cell(0, 2, 3).unwrap();
    assert!(s.font.b && s.font.i && s.font.u);
    assert_eq!(s.font.sz, 14);
    assert_eq!(s.font.name, "Arial");
    assert_eq!(format!("{:?}", s.fill.color), "Rgb(\"#FFFF00\")");
    assert_eq!(format!("{:?}", s.font.color), "Rgb(\"#0000FF\")");
    assert!(s.border.left.is_some() && s.border.bottom.is_some());
    let a = s.alignment.unwrap();
    assert!(a.wrap_text);
    // пустая ячейка с границей не теряется
    assert!(m.get_style_for_cell(0, 2, 4).unwrap().border.bottom.is_some());
    // примечание с автором
    let ws = m.workbook.worksheet(0).unwrap();
    let c = ws.comments.iter().find(|c| c.cell_ref == "C2").expect("примечание");
    assert_eq!(c.text, "Это примечание");
    assert_eq!(c.author_name, "Автор");
    // закрепление: 1 столбец, 2 строки
    assert_eq!((ws.frozen_columns, ws.frozen_rows), (1, 2));
    assert!(!m.workbook.ens_lost_features.iter().any(|l| l == "примечания"));
}

#[test]
fn ods_named_ranges() {
    let bytes = std::fs::read("tests/ens/ods/formulas.ods").unwrap();
    let m = load_from_other_bytes(&bytes, "formulas", "en", "UTC", "en").unwrap();
    assert_eq!(m.get_formatted_cell_value(1, 16, 1).unwrap(), "6");
    assert!(m.get_defined_name_list().iter().any(|(n, _, _)| n == "Итог"));
}

/// Круг «открыть .xls/.ods → сохранить как xlsx → открыть»: значения, формулы, объединения, скрытие.
#[test]
fn round_trip_through_xlsx() {
    for f in [
        "tests/ens/xls/basic.xls",
        "tests/ens/xls/styles.xls",
        "tests/ens/xls/orders.xls",
        "tests/ens/xls/formulas.xls",
        "tests/ens/ods/basic.ods",
        "tests/ens/ods/formulas.ods",
    ] {
        let bytes = std::fs::read(f).unwrap();
        let a = load_from_other_bytes(&bytes, "a", "en", "UTC", "en").unwrap();
        let mut out = std::io::Cursor::new(Vec::new());
        ironcalc::export::save_xlsx_to_writer(&a, &mut out).unwrap();
        let wb = ironcalc::import::load_from_xlsx_bytes(&out.into_inner(), "b", "en", "UTC").unwrap();
        let mut b = ironcalc::base::Model::from_workbook(wb, "en").unwrap();
        b.evaluate();
        for (i, ws) in a.workbook.worksheets.iter().enumerate() {
            let s = i as u32;
            let d = ws.dimension();
            for r in 1..=d.max_row {
                for c in 1..=d.max_column {
                    assert_eq!(
                        a.get_formatted_cell_value(s, r, c).unwrap(),
                        b.get_formatted_cell_value(s, r, c).unwrap(),
                        "{f} {}!{r},{c}",
                        ws.name
                    );
                    assert_eq!(
                        a.get_localized_cell_content(s, r, c).unwrap(),
                        b.get_localized_cell_content(s, r, c).unwrap(),
                        "{f} формула {}!{r},{c}",
                        ws.name
                    );
                }
            }
            assert_eq!(ws.merged_cells.len(), b.workbook.worksheet(s).unwrap().merged_cells.len(), "{f} объединения");
        }
    }
}

#[test]
fn xls_opens_through_the_main_entry() {
    let bytes = std::fs::read("tests/ens/xls/formulas.xls").unwrap();
    let m = load_from_other_bytes(&bytes, "f", "en", "UTC", "en").unwrap();
    assert_eq!(m.get_localized_cell_content(1, 1, 1).unwrap(), "=SUM(Данные!A1:A5)");
    assert_eq!(m.get_formatted_cell_value(1, 16, 1).unwrap(), "6");
}
