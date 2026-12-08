// SPDX-License-Identifier: AGPL-3.0-or-later
//! Отладка: сравнивает формат, значение и формулу ячейки в нескольких файлах.
//! `cargo run --release --example cell_probe -- Лист строка столбец файл…`
use ironcalc::import::{load_from_other_bytes, load_from_xlsx_bytes};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (sheet, r, c): (&str, i32, i32) = (&a[1], a[2].parse().unwrap(), a[3].parse().unwrap());
    for f in &a[4..] {
        let bytes = std::fs::read(f).unwrap();
        let m = if f.ends_with(".xlsx") {
            ironcalc::base::Model::from_workbook(load_from_xlsx_bytes(&bytes, "x", "en", "UTC").unwrap(), "en").unwrap()
        } else {
            load_from_other_bytes(&bytes, "x", "en", "UTC", "en").unwrap()
        };
        let Some(i) = m.workbook.worksheets.iter().position(|s| s.name == sheet) else { println!("{f}: нет листа"); continue };
        let i = i as u32;
        println!("  высота строки {:?} ширина столбца {:?}", m.get_row_height(i, r), m.get_column_width(i, c));
        let st = m.get_style_for_cell(i, r, c).unwrap();
        println!("{f}\n  значение {:?} формула {:?}\n  формат {:?} заливка {:?} шрифт {:?} {} кегль {}", m.get_formatted_cell_value(i, r, c), m.get_localized_cell_content(i, r, c), st.num_fmt, st.fill.color, st.font.name, if st.font.b {"жирный"} else {""}, st.font.sz);
    }
}
