// SPDX-License-Identifier: AGPL-3.0-or-later
//! Замер загрузки с сервера: `cargo run --release --example fetch-bench <пользователь> <дней> <предел>`
//! (тестовый Dovecot на 127.0.0.1:10143).
use std::time::Instant;

use ens_dialog_mail::{fetch_folder_since, mail_cache, Account, Security};

fn main() {
    let arg = |i: usize, d: &str| std::env::args().nth(i).unwrap_or_else(|| d.into());
    let a = Account { host: "127.0.0.1".into(), port: std::env::var("PERF_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(10143), security: Security::None, user: arg(1, "perf@ens.test"), pass: "testpass".into(), me: String::new(), smtp: None };
    let (days, cap): (u32, usize) = (arg(2, "14").parse().unwrap(), arg(3, "300").parse().unwrap());
    for turn in ["первая", "повторная"] {
        let t = Instant::now();
        let (_, mails) = fetch_folder_since(&a, "INBOX", days, cap, true).unwrap();
        let bytes = serde_json::to_vec(&mails).unwrap().len();
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        // Как делает окно: пополнить копию (только если задана своя папка копии).
        if std::env::var_os("ENS_DIALOG_CACHE").is_some() {
            let id = format!("{}@{}:{}", a.user, a.host, a.port);
            mail_cache(&id, "put", &serde_json::json!({ "folder": "INBOX", "mails": mails })).unwrap();
        }
        println!("{turn} загрузка: писем {}, {:.0} мс, в окно {} КБ", mails.len(), ms, bytes / 1024);
    }
}
