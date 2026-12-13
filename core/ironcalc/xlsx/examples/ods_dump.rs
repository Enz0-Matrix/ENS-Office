// SPDX-License-Identifier: AGPL-3.0-or-later
//! Печатает книгу `.ods` так, как её видит наш разбор: по листам, значения «как показано» (CSV).
//! Нужен для сверки с LibreOffice: `tools/ods-vs-libreoffice.sh` (ADR-033).
//! Запуск: `cargo run --example ods_dump -- файл.ods [каталог-вывода]`.

use ironcalc::import::load_from_other_bytes;

fn quote(s: &str) -> String {
    if s.contains([',', '"', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).expect("путь к .ods");
    let out_dir = args.get(2);
    let bytes = std::fs::read(path).expect("чтение файла");
    let model = load_from_other_bytes(&bytes, "dump", "en", "UTC", "en").expect("разбор");
    let stem = std::path::Path::new(path)
        .file_stem()
        .unwrap()
        .to_string_lossy()
        .to_string();
    for (i, ws) in model.workbook.worksheets.iter().enumerate() {
        let dim = ws.dimension();
        let mut text = String::new();
        for r in 1..=dim.max_row {
            let line: Vec<String> = (1..=dim.max_column)
                .map(|c| quote(&model.get_formatted_cell_value(i as u32, r, c).unwrap_or_default()))
                .collect();
            text.push_str(&line.join(","));
            text.push('\n');
        }
        match out_dir {
            Some(d) => std::fs::write(format!("{d}/{stem}-{}.csv", ws.name), text).unwrap(),
            None => print!("== {}\n{text}", ws.name),
        }
    }
}
