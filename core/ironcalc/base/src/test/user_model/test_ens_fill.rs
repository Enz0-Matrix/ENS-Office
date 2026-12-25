//! ENS-Office: заполнитель `*x` в числовом формате.
#![allow(clippy::unwrap_used)]

use super::util::new_empty_user_model;

#[test]
fn accounting_and_repeated_char() {
    let mut model = new_empty_user_model();
    let area = |row| crate::expressions::types::Area {
        sheet: 0,
        row,
        column: 1,
        width: 1,
        height: 1,
    };
    let cases = [
        ("5", r#"_-* # ##0 "₽"_-;-* # ##0 "₽"_-"#),
        ("-5", r#"_-* # ##0 "₽"_-;-* # ##0 "₽"_-"#),
        ("7", r#"0*-"#),
        ("7", r#""a*b" 0\*"#),
        ("текст", r#"* 0"#),
        ("0", r#"_-* "-" "₽"_-"#),
    ];
    for (i, (value, format)) in cases.iter().enumerate() {
        let row = i as i32 + 1;
        model.set_user_input(0, row, 1, value).unwrap();
        model
            .update_range_style(&area(row), "num_fmt", format)
            .unwrap();
    }
    let fill = |row| model.get_cell_fill(0, row, 1).unwrap();
    let (left, c, right) = fill(1).unwrap();
    assert_eq!(
        (left.trim(), c, right.trim().ends_with('₽')),
        ("", ' ', true)
    );
    assert_eq!(fill(2).unwrap().0.trim(), "-");
    assert_eq!(fill(3).unwrap(), ("7".to_string(), '-', String::new()));
    assert_eq!(fill(4), None, "в кавычках и после \\ — не заполнитель");
    assert_eq!(fill(5), None);
    assert_eq!(fill(6).unwrap().2.trim(), "- ₽");
}
