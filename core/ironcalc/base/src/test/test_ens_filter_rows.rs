#![allow(clippy::unwrap_used)]

//! ENS-Office: автофильтр на длинных списках. Скрытие строк не пересчитывает
//! всю книгу (только ПРОМЕЖУТОЧНЫЕ.ИТОГИ и то, что от них зависит), скрывается
//! одной пачкой с одной отменой, записи строк листа хранятся по порядку.

use crate::incremental::LastEvaluation;
use crate::UserModel;

fn text(model: &UserModel, sheet: u32, row: i32, column: i32) -> String {
    model.get_formatted_cell_value(sheet, row, column).unwrap()
}

/// Лист 0: A — значение, B — ссылка на лист 1, C — ВПР на лист 1; D1 — ПРОМЕЖУТОЧНЫЕ.ИТОГИ(109),
/// E1 — формула от D1, F1 — СУММ (от скрытия не зависит).
fn book(rows: i32) -> UserModel<'static> {
    let mut m = UserModel::new_empty("model", "en", "UTC", "en").unwrap();
    m.new_sheet().unwrap();
    m.pause_evaluation();
    for r in 1..=rows {
        m.set_user_input(1, r, 1, &format!("k{r}")).unwrap();
        m.set_user_input(1, r, 2, &r.to_string()).unwrap();
        m.set_user_input(0, r + 1, 1, &format!("k{r}")).unwrap();
        m.set_user_input(0, r + 1, 2, &format!("=Sheet2!B{r}")).unwrap();
        m.set_user_input(0, r + 1, 3, &format!("=VLOOKUP(A{},Sheet2!A:B,2,0)", r + 1)).unwrap();
    }
    let last = rows + 1;
    m.set_user_input(0, 1, 4, &format!("=SUBTOTAL(109,C2:C{last})")).unwrap();
    m.set_user_input(0, 1, 5, "=D1*2").unwrap();
    m.set_user_input(0, 1, 6, &format!("=SUM(C2:C{last})")).unwrap();
    m.resume_evaluation();
    m.evaluate();
    m
}

#[test]
fn ens_filter_hides_without_full_recalc() {
    let mut m = book(200);
    assert_eq!(text(&m, 0, 1, 4), "20100");
    // Оставить чётные значения: скрыть нечётные строки (100 серий по одной строке).
    let runs: Vec<(i32, i32, bool)> = (2..=201).map(|r| (r, r, (r - 1) % 2 == 1)).collect();
    m.set_rows_hidden_runs(0, &runs).unwrap();
    // Пересчитаны только ПРОМЕЖУТОЧНЫЕ.ИТОГИ и формула от них.
    assert_eq!(m.model.last_evaluation(), LastEvaluation::Incremental(2));
    assert_eq!(text(&m, 0, 1, 4), "10100");
    assert_eq!(text(&m, 0, 1, 5), "20200");
    assert_eq!(text(&m, 0, 1, 6), "20100");
    // Одна отмена возвращает всё.
    m.undo().unwrap();
    assert!(!m.model.is_row_hidden(0, 2).unwrap());
    assert_eq!(text(&m, 0, 1, 4), "20100");
    m.redo().unwrap();
    assert!(m.model.is_row_hidden(0, 2).unwrap());
    assert!(!m.model.is_row_hidden(0, 3).unwrap());
    assert_eq!(text(&m, 0, 1, 4), "10100");
}

#[test]
fn ens_filter_runs_skip_rows_already_in_state() {
    let mut m = book(10);
    m.set_rows_hidden(0, 3, 4, true).unwrap();
    // Строки 3–4 уже скрыты: в шаг отмены попадает только строка 5.
    m.set_rows_hidden_runs(0, &[(3, 5, true)]).unwrap();
    m.undo().unwrap();
    assert!(m.model.is_row_hidden(0, 3).unwrap());
    assert!(!m.model.is_row_hidden(0, 5).unwrap());
    // Ничего не меняется — нет и шага отмены.
    m.set_rows_hidden_runs(0, &[(3, 4, true)]).unwrap();
    m.undo().unwrap();
    assert!(!m.model.is_row_hidden(0, 3).unwrap());
}

#[test]
fn ens_row_records_stay_sorted() {
    let mut m = book(5);
    m.set_rows_hidden(0, 6, 6, true).unwrap();
    m.set_rows_height(0, 2, 2, 40.0).unwrap();
    m.set_rows_hidden(0, 4, 4, true).unwrap();
    m.insert_rows(0, 3, 2).unwrap();
    m.delete_rows(0, 1, 1).unwrap();
    m.move_rows_action(0, 6, 1, -3).unwrap();
    m.undo().unwrap();
    m.undo().unwrap();
    m.undo().unwrap();
    m.redo().unwrap();
    let rows = &m.model.workbook.worksheet(0).unwrap().rows;
    assert!(rows.windows(2).all(|w| w[0].r < w[1].r), "{:?}", rows.iter().map(|r| r.r).collect::<Vec<_>>());
    // Книга, у которой записи строк лежат вразнобой (чужой файл), упорядочивается при открытии.
    let mut wb = m.model.workbook.clone();
    wb.worksheets[0].rows.reverse();
    let m2 = crate::Model::from_workbook(wb, "en").unwrap();
    let rows = &m2.workbook.worksheet(0).unwrap().rows;
    assert!(rows.windows(2).all(|w| w[0].r < w[1].r));
}
