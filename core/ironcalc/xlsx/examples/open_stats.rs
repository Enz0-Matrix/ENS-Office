// SPDX-License-Identifier: AGPL-3.0-or-later
//! Время открытия, пик памяти (Linux), число листов и ячеек и список потерь для файла `.xls`, `.ods` или `.xlsx`.
//! Запуск: `cargo run --release --example open_stats -- файл`.

use ironcalc::import::{load_from_other_bytes, load_from_xlsx_bytes};

fn peak_kb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .and_then(|l| l.split_whitespace().nth(1)?.parse().ok())
        })
        .unwrap_or(0)
}

fn main() {
    let path = std::env::args().nth(1).expect("файл");
    let bytes = std::fs::read(&path).expect("чтение");
    let t = std::time::Instant::now();
    let model = if path.ends_with(".xlsx") {
        let wb = load_from_xlsx_bytes(&bytes, "x", "en", "UTC").expect("xlsx");
        ironcalc::base::Model::from_workbook(wb, "en").expect("модель")
    } else {
        load_from_other_bytes(&bytes, "x", "en", "UTC", "en").expect("разбор")
    };
    let ms = t.elapsed().as_millis();
    eprintln!("открыто за {ms} мс");
    let mut cells = 0usize;
    let mut formulas = 0usize;
    for (i, ws) in model.workbook.worksheets.iter().enumerate() {
        let d = ws.dimension();
        for r in d.min_row..=d.max_row {
            for c in d.min_column..=d.max_column {
                if let Ok(v) = model.get_localized_cell_content(i as u32, r, c) {
                    if !v.is_empty() {
                        cells += 1;
                        if v.starts_with('=') {
                            formulas += 1;
                        }
                    }
                }
            }
        }
    }
    println!(
        "{path}: {ms} мс (разбор и пересчёт), пик памяти {} МБ, листов {}, непустых ячеек {cells}, формул {formulas}",
        peak_kb() / 1024,
        model.workbook.worksheets.len()
    );
    for l in &model.workbook.ens_lost_features {
        println!("  потеря: {l}");
    }
}
