#![allow(clippy::unwrap_used)]

//! ENS-Office: поиск листа по имени и размер использованной области листа (скорость пересчёта книги с сотней листов).
//! Раньше ссылка вида «Сверка!A1» (кириллица) читалась как набор байтов, не находила лист и перебирала с приведением
//! к верхнему регистру все листы; размер листа считался обходом всех ячеек для каждой формулы с целым столбцом.

use crate::test::util::new_empty_model;
use crate::UserModel;

#[test]
fn parse_reference_reads_cyrillic_sheet_names() {
    let mut model = new_empty_model();
    model.add_sheet("Сверка ТС").unwrap();
    model.add_sheet("Sheet3").unwrap();
    let r = model.parse_reference("Сверка ТС!C7").unwrap();
    assert_eq!((r.sheet, r.row, r.column), (1, 7, 3));
    let r = model.parse_reference("Sheet3!B2").unwrap();
    assert_eq!((r.sheet, r.row, r.column), (2, 2, 2));
    assert!(model.parse_reference("Нет такого!A1").is_none());
}

#[test]
fn sheet_lookup_ignores_case_and_prefers_exact() {
    let mut model = new_empty_model();
    model.add_sheet("Сверка ТС").unwrap();
    model.add_sheet("Data").unwrap();
    assert_eq!(model.get_sheet_index_by_name("Сверка ТС"), Some(1));
    assert_eq!(model.get_sheet_index_by_name("СВЕРКА тс"), Some(1));
    assert_eq!(model.get_sheet_index_by_name("data"), Some(2));
    assert_eq!(model.get_sheet_index_by_name("DATA"), Some(2));
    assert_eq!(model.get_sheet_index_by_name("Нет"), None);
}

#[test]
fn error_in_cyrillic_sheet_reports_its_origin() {
    let mut m = UserModel::new_empty("model", "en", "UTC", "en").unwrap();
    m.new_sheet().unwrap();
    m.rename_sheet(1, "Сверка").unwrap();
    m.set_user_input(1, 1, 1, "=1/0").unwrap();
    m.set_user_input(0, 1, 1, "=Сверка!A1").unwrap();
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "#DIV/0!");
}

#[test]
fn dimension_follows_cells_not_scans() {
    let mut m = UserModel::new_empty("model", "en", "UTC", "en").unwrap();
    // Пустой лист.
    let d = m.get_sheet_dimension(0).unwrap();
    assert_eq!((d[0], d[1], d[2], d[3]), (1, 1, 1, 1));
    // Ряд чисел подряд (хранится как числа) и ряд вразброс; пустые ряды между ними.
    for c in 3..=40 {
        m.set_user_input(0, 5, c, &c.to_string()).unwrap();
    }
    m.set_user_input(0, 9, 2, "text").unwrap();
    m.set_user_input(0, 9, 70, "=B9").unwrap();
    m.set_user_input(0, 300, 1, "1").unwrap();
    let d = m.get_sheet_dimension(0).unwrap();
    assert_eq!((d[0], d[1], d[2], d[3]), (5, 1, 300, 70), "min_row, min_column, max_row, max_column");
    // Очистили самый дальний столбец и самый нижний ряд: область сжимается.
    m.range_clear_all(&crate::expressions::types::Area { sheet: 0, row: 9, column: 70, width: 1, height: 1 }).unwrap();
    m.range_clear_all(&crate::expressions::types::Area { sheet: 0, row: 300, column: 1, width: 1, height: 1 }).unwrap();
    let d = m.get_sheet_dimension(0).unwrap();
    assert_eq!((d[0], d[1], d[2], d[3]), (5, 2, 9, 40));
}
