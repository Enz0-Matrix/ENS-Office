// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Office: время этапов чтения xlsx на месте (не в браузере): cargo run --release --example open_stages -- файл.xlsx
use std::sync::OnceLock;
use std::time::Instant;

static START: OnceLock<Instant> = OnceLock::new();
fn clock() -> f64 {
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

fn rss_mb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines().find(|l| l.starts_with("VmHWM")).map(|l| {
                l.split_whitespace()
                    .nth(1)
                    .unwrap_or("0")
                    .parse::<u64>()
                    .unwrap_or(0)
                    / 1024
            })
        })
        .unwrap_or(0)
}

fn main() {
    let path = std::env::args().nth(1).expect("путь к xlsx");
    let bytes = std::fs::read(&path).unwrap();
    START.get_or_init(Instant::now);
    ironcalc::import::set_clock(Some(clock));
    let t = clock();
    let wb = ironcalc::import::load_from_xlsx_bytes(&bytes, "b", "ru", "UTC").unwrap();
    println!("всего {:.0} мс, пик RSS {} МБ", clock() - t, rss_mb());
    for (n, ms) in ironcalc::import::take_stages() {
        println!("{n:>16} {ms:>8.0}");
    }
    println!(
        "size_of Cell = {}",
        std::mem::size_of::<ironcalc_base::types::Cell>()
    );
    drop(wb);
}
