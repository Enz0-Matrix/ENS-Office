// SPDX-License-Identifier: AGPL-3.0-or-later
//! Проверочная программа: читает настройки из JSON на стандартном входе (пароль не попадает в командную строку)
//! и печатает папки и последние письма в JSON. Только чтение. Пример: `echo '{...}' | dialog-imap`.
use ens_dialog_mail::{fetch_folder, fetch_folder_since, Account};
use serde::Deserialize;
use std::io::Read;

#[derive(Deserialize)]
struct Req {
    #[serde(flatten)]
    account: Account,
    #[serde(default = "inbox")]
    folder: String,
    #[serde(default = "fifty")]
    limit: usize,
    /// Письма за последние N дней (не больше limit новых).
    #[serde(default)]
    days: Option<u32>,
    /// Добавить счётчики папок.
    #[serde(default)]
    status: bool,
}
fn inbox() -> String { "INBOX".into() }
fn fifty() -> usize { 50 }

fn main() {
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).ok();
    let req: Req = match serde_json::from_str(&s) {
        Ok(r) => r,
        Err(e) => { eprintln!("неверные настройки: {e}"); std::process::exit(2); }
    };
    let res = match req.days {
        Some(d) => fetch_folder_since(&req.account, &req.folder, d, req.limit, req.status),
        None => fetch_folder(&req.account, &req.folder, req.limit),
    };
    match res {
        Ok((folders, mails)) => println!("{}", serde_json::json!({ "folders": folders, "mails": mails })),
        Err(e) => { eprintln!("{e}"); std::process::exit(1); }
    }
}
