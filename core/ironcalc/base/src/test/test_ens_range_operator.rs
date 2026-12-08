#![allow(clippy::unwrap_used)]

//! ENS-Office: «:» is the range operator between two references, also when the references come out of functions
//! (`ИНДЕКС(...):ИНДЕКС(...)`, `СМЕЩ(...):СМЕЩ(...)`). A formula of a user (Р7-Офис gave 5392, 5489, 50, 608 for it).

use crate::UserModel;

fn model() -> UserModel<'static> {
    let mut m = UserModel::new_empty("model", "ru", "UTC", "ru").unwrap();
    m.new_sheet().unwrap();
    m.rename_sheet(1, "Расходы, лм3").unwrap();
    // Ключи в A6:A60, числа в N6:N60 (значение строки = 100 * номер строки) и O6:O60 (= номер строки).
    for r in 6..=60 {
        m.set_user_input(1, r, 1, &format!("К{r}")).unwrap();
        m.set_user_input(1, r, 14, &(100 * r).to_string()).unwrap();
        m.set_user_input(1, r, 15, &r.to_string()).unwrap();
    }
    m.set_user_input(0, 1, 1, "К20").unwrap();
    m
}

fn text(m: &UserModel, row: i32, column: i32) -> String {
    m.get_formatted_cell_value(0, row, column).unwrap()
}

#[test]
fn ens_index_colon_index_is_a_range() {
    let mut m = model();
    // ПОИСКПОЗ("К20"; A6:A60; 0) = 15: строка 20 листа. ИНДЕКС(N6:N60; 11):ИНДЕКС(N6:N60; 15) = N16:N20: 1600..2000, среднее 1800.
    m.set_user_input(0, 2, 1, "=СРЗНАЧ(ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)))").unwrap();
    assert_eq!(text(&m, 2, 1), "1800");
    // Правка ячейки внутри диапазона и смена ключа пересчитывают формулу (частичный пересчёт видит, что читал ИНДЕКС:ИНДЕКС).
    m.set_user_input(1, 18, 14, "0").unwrap();
    assert_eq!(text(&m, 2, 1), "1440");
    m.set_user_input(1, 18, 14, "1800").unwrap();
    m.set_user_input(0, 1, 1, "К30").unwrap();
    assert_eq!(text(&m, 2, 1), "2800");
    m.set_user_input(0, 1, 1, "К20").unwrap();
    // Формула пользователя целиком: сумма двух средних, округление.
    m.set_user_input(0, 3, 1, "=ОКРУГЛ(СРЗНАЧ(ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)))+СРЗНАЧ(ИНДЕКС('Расходы, лм3'!$O$6:$O$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!$O$6:$O$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)));0)").unwrap();
    assert_eq!(text(&m, 3, 1), "1818");
}

#[test]
fn ens_range_operator_with_other_references() {
    let mut m = model();
    m.set_user_input(0, 2, 1, "=СУММ(ИНДЕКС('Расходы, лм3'!$O$6:$O$60;1):'Расходы, лм3'!O8)").unwrap(); // 6+7+8
    m.set_user_input(0, 3, 1, "=СУММ('Расходы, лм3'!O6:ИНДЕКС('Расходы, лм3'!$O$6:$O$60;3))").unwrap(); // 21
    m.set_user_input(0, 4, 1, "=СУММ(СМЕЩ('Расходы, лм3'!$O$6;0;0):СМЕЩ('Расходы, лм3'!$O$6;2;0))").unwrap(); // 21
    m.set_user_input(0, 5, 1, "=СУММ(ДВССЫЛ(\"'Расходы, лм3'!O6\"):ДВССЫЛ(\"'Расходы, лм3'!O8\"))").unwrap(); // 21
    m.set_user_input(0, 6, 1, "=СУММ(ИНДЕКС('Расходы, лм3'!$O$6:$O$60;1):ИНДЕКС('Расходы, лм3'!$O$6:$O$60;3))").unwrap();
    assert_eq!(text(&m, 2, 1), "21");
    assert_eq!(text(&m, 3, 1), "21");
    assert_eq!(text(&m, 4, 1), "21");
    assert_eq!(text(&m, 5, 1), "21");
    assert_eq!(text(&m, 6, 1), "21");
}

#[test]
fn ens_range_operator_user_formulas_for_other_columns() {
    // Те же формулы пользователя для других столбцов: считается среднее по диапазону между двумя ИНДЕКС, а не частное.
    let mut m = model();
    let f = |col: &str| format!("=ОКРУГЛ(СРЗНАЧ(ИНДЕКС('Расходы, лм3'!${col}$6:${col}$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!${col}$6:${col}$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)));0)");
    m.set_user_input(0, 2, 1, &f("N")).unwrap(); // N16:N20: 1600..2000
    m.set_user_input(0, 3, 1, &f("O")).unwrap(); // O16:O20: 16..20
    assert_eq!(text(&m, 2, 1), "1800");
    assert_eq!(text(&m, 3, 1), "18");
    // Диапазон, где последняя ячейка раньше первой, как в Excel переворачивается: тот же результат.
    m.set_user_input(0, 4, 1, "=СУММ(ИНДЕКС('Расходы, лм3'!$O$6:$O$60;3):ИНДЕКС('Расходы, лм3'!$O$6:$O$60;1))").unwrap();
    assert_eq!(text(&m, 4, 1), "21");
    // Результат ИНДЕКС по-прежнему значение там, где значение нужно.
    m.set_user_input(0, 5, 1, "=ИНДЕКС('Расходы, лм3'!$O$6:$O$60;2)+1").unwrap();
    assert_eq!(text(&m, 5, 1), "8");
}


#[test]
fn ens_range_operator_five_formulas_of_the_user() {
    // Пять формул «Сверки»: сумма двух средних по ИНДЕКС:ИНДЕКС для пар столбцов N+O, P+Q, T+U, V+W, и одиночное среднее; на вымышленных данных.
    let mut m = model();
    for r in 6..=60 {
        for (c, k) in [(16, 3), (17, 5), (20, 7), (21, 11), (22, 13), (23, 17)] {
            m.set_user_input(1, r, c, &(k * r).to_string()).unwrap();
        }
    }
    let pair = |a: &str, b: &str| {
        let part = |col: &str| format!("СРЗНАЧ(ИНДЕКС('Расходы, лм3'!${col}$6:${col}$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!${col}$6:${col}$60;ПОИСКПОЗ($A$1;'Расходы, лм3'!$A$6:$A$60;0)))");
        format!("=ОКРУГЛ({}+{};0)", part(a), part(b))
    };
    // Ключ К20 в строке 20; окно строк 16..20, среднее строки 18: N=100*18, O=18, P=3*18, Q=5*18, T=7*18, U=11*18, V=13*18, W=17*18.
    m.set_user_input(0, 2, 1, &pair("N", "O")).unwrap();
    m.set_user_input(0, 3, 1, &pair("P", "Q")).unwrap();
    m.set_user_input(0, 4, 1, &pair("T", "U")).unwrap();
    m.set_user_input(0, 5, 1, &pair("V", "W")).unwrap();
    m.set_user_input(0, 6, 1, &pair("N", "P")).unwrap();
    assert_eq!(text(&m, 2, 1), (1800 + 18).to_string());
    assert_eq!(text(&m, 3, 1), (54 + 90).to_string());
    assert_eq!(text(&m, 4, 1), (126 + 198).to_string());
    assert_eq!(text(&m, 5, 1), (234 + 306).to_string());
    assert_eq!(text(&m, 6, 1), (1800 + 54).to_string());
}

/// `:` старше арифметики: выражение как операнд диапазона при выводе формулы берётся в скобки (раньше скобки терялись, «=(A1+B1):C1» выводилось как «=A1+B1:C1»).
#[test]
fn ens_range_operand_expression_keeps_parentheses() {
    let mut m = model();
    for (input, want) in [
        ("=(A1+B1):C1", "=(A1+B1):C1"),
        ("=A1:(B1+C1)", "=A1:(B1+C1)"),
        ("=(A1*2):(B1^2)", "=(A1*2):(B1^2)"),
        ("=(A1&B1):C1", "=(A1&B1):C1"),
        ("=(-A1):B1", "=(-A1):B1"),
        // Без скобок формула не меняется, а запись «A1+B1:C1» остаётся суммой с диапазоном.
        ("=A1+B1:C1", "=A1+B1:C1"),
        ("=A1:B1", "=A1:B1"),
        ("=СУММ(A1:B1)", "=СУММ(A1:B1)"),
        ("=(A1:B1)", "=A1:B1"),
    ] {
        m.set_user_input(0, 5, 5, input).unwrap();
        assert_eq!(m.get_cell_content(0, 5, 5).unwrap(), want, "ввод {input}");
        // Повторный разбор записанной формулы даёт ту же запись (круг без потерь).
        let again = m.get_cell_content(0, 5, 5).unwrap();
        m.set_user_input(0, 6, 5, &again).unwrap();
        assert_eq!(m.get_cell_content(0, 6, 5).unwrap(), want, "второй проход {input}");
    }
}
