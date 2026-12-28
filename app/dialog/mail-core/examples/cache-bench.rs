// SPDX-License-Identifier: AGPL-3.0-or-later
//! Замер копии писем: `cargo run --release --example cache-bench [писем]`. Письма выдуманные, ящик за год и больше.
use std::time::Instant;

use ens_dialog_mail::mail_cache;
use serde_json::{json, Value};

const WORDS: &[&str] = &["договор", "поставки", "отчёт", "закупки", "смета", "акт", "сверки", "оплата", "счёт", "коллеги", "прошу", "проверить", "вложении", "срок", "пятницы", "совещание", "приказ", "заявка", "склад", "накладная", "бухгалтерия", "отдел", "кадров", "отпуск", "график", "проект", "смены", "инженер", "участок", "ремонт"];

fn mail(i: u64) -> Value {
    let mut x = i.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut next = move || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        WORDS[(x % WORDS.len() as u64) as usize]
    };
    let text: String = (0..220).map(|_| next()).collect::<Vec<_>>().join(" ");
    let subject = format!("{} {} №{i}", next(), next());
    let rare = if i % 10_000 == 7 { " секретныйшифр" } else { "" };
    let html = format!("<html><body>{}</body></html>", format!("<p style=\"margin:0;font-family:Calibri\">{text}</p>").repeat(3));
    json!({ "id": format!("m{i}@x.test"), "inReplyTo": null, "references": [format!("m{}@x.test", i / 3)], "from": { "name": "Анна Соколова", "addr": "anna@x.test" }, "to": [{ "name": "", "addr": "me@ens.test" }], "cc": [],
        "date": 1_700_000_000_000u64 + i * 600_000, "subject": subject, "text": format!("{text}{rare}"), "html": html, "mine": false, "unread": false, "uid": i, "attachments": [], "headers": [{ "name": "Message-ID", "value": format!("<m{i}@x.test>"), "decoded": null }] })
}

fn main() {
    let n: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(100_000);
    let dir = std::env::temp_dir().join(format!("ens-bench-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", &dir);
    std::env::set_var("ENS_DIALOG_CACHE_KEY", "11".repeat(32));
    let a = "bench@x:993";
    let call = |op: &str, args: Value| mail_cache(a, op, &args).unwrap();
    let ms = |label: &str, t: Instant| println!("{label}: {:.0} мс", t.elapsed().as_secs_f64() * 1000.0);
    let folder = |i: u64| if i % 5 == 0 { "Sent" } else { "INBOX" };
    let t = Instant::now();
    for start in (0..n).step_by(1000) {
        for f in ["INBOX", "Sent"] {
            let mails: Vec<Value> = (start..(start + 1000).min(n)).filter(|&i| folder(i) == f).map(mail).collect();
            call("put", json!({ "folder": f, "mails": mails }));
        }
    }
    ms(&format!("первая запись {n} писем"), t);
    let size: u64 = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().metadata().unwrap().len()).sum();
    println!("размер на диске: {} МБ", size / 1_048_576);
    let same: Vec<Value> = (n - 375..n).filter(|&i| folder(i) == "INBOX").map(mail).collect();
    let t = Instant::now();
    call("put", json!({ "folder": "INBOX", "mails": same, "since": 1_700_000_000_000u64 + (n - 375) * 600_000 }));
    ms("«Обновить»: 300 тех же писем", t);
    let t = Instant::now();
    let got = call("load", json!({ "folder": "INBOX", "limit": 300 }));
    ms(&format!("открыть папку без сети ({} писем)", got["mails"].as_array().unwrap().len()), t);
    for (label, q) in [("частое слово", "договор"), ("два слова в другой форме", "договоры поставка"), ("редкое слово", "секретныйшифр"), ("начало слова", "накл")] {
        let t = Instant::now();
        let found = call("search", json!({ "query": q, "limit": 200 }));
        ms(&format!("поиск, {label}: найдено {}", found.as_array().unwrap().len()), t);
    }
    call("forget", json!({}));
    let _ = std::fs::remove_dir_all(&dir);
}
