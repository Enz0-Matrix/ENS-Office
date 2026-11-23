#![allow(clippy::unwrap_used)]

//! ENS-Office: расхождения с Excel, найденные на большой реальной книге пользователя.
//! (ПРОСМОТРX с пустым ключом не трогаем: Excel находит пустую ячейку, см. XLOOKUP.xlsx.)

use crate::UserModel;

fn text(m: &UserModel, row: i32, column: i32) -> String {
    m.get_formatted_cell_value(0, row, column).unwrap()
}

#[test]
fn ens_subtotal_skips_rows_hidden_by_sheet_autofilter() {
    let mut m = UserModel::new_empty("model", "en", "UTC", "en").unwrap();
    m.set_user_input(0, 1, 1, "Сумма").unwrap();
    for r in 2..=6 {
        m.set_user_input(0, r, 1, &(r * 10).to_string()).unwrap();
    }
    m.set_user_input(0, 8, 1, "=SUBTOTAL(9,A2:A6)").unwrap();
    m.set_user_input(0, 9, 1, "=SUBTOTAL(3,A2:A6)").unwrap();
    m.set_user_input(0, 10, 1, "=SUBTOTAL(109,A2:A6)").unwrap();
    // Строку 3 скрыли вручную: SUBTOTAL(9) её считает, 109 — нет.
    m.set_rows_hidden(0, 3, 3, true).unwrap();
    assert_eq!(text(&m, 8, 1), "200");
    assert_eq!(text(&m, 10, 1), "170");
    // Автофильтр листа на A1:A6: скрытые строки — отфильтрованные, 1–11 их тоже не считают.
    m.set_auto_filter(0, Some([1, 1, 6, 1])).unwrap();
    m.set_rows_hidden(0, 5, 5, true).unwrap();
    assert_eq!(text(&m, 8, 1), "120");
    assert_eq!(text(&m, 9, 1), "3");
    assert_eq!(text(&m, 10, 1), "120");
}
