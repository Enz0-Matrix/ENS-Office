// SPDX-License-Identifier: AGPL-3.0-or-later
// Вход на сервер организации: поиск по .well-known, свой сертификат, понятные ошибки, SSO через браузер.
// Нужен `sh tests/synapse/start.sh <каталог>`, затем
// `ENS_MATRIX_URL=http://127.0.0.1:8008 ENS_MATRIX_CA=<каталог>/ca.pem cargo test --test login`.
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};

use ens_dialog_matrix::{server_of, Entry};
use serde_json::{json, Value};

fn env() -> Option<(String, PathBuf)> {
    Some((std::env::var("ENS_MATRIX_URL").ok()?, std::env::var_os("ENS_MATRIX_CA")?.into()))
}

fn temp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ens-login-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

#[test]
fn server_field_and_plain_http() {
    assert_eq!(server_of("", "@ivan:example.ru").unwrap(), "example.ru");
    assert_eq!(server_of(" https://chat.example.ru/ ", "ivan").unwrap(), "https://chat.example.ru");
    assert!(server_of("", "ivan").is_err());
    assert!(server_of("http://chat.example.ru", "ivan").unwrap_err().contains("https"));
    assert!(server_of("http://localhost.evil.ru", "ivan").is_err());
    assert!(server_of("http://127.0.0.1:8008", "ivan").is_ok());
}

#[tokio::test(flavor = "current_thread")]
async fn well_known_certificate_and_errors() {
    let Some((url, ca)) = env() else { return };
    // Без сертификата своему центру доверия нет, и это сказано по-русски.
    let e = Entry::open("localhost:8448", None, &temp("a"), "k").await.err().unwrap();
    assert!(e.contains("сертификат"), "{e}");
    // Имя организации: адрес берётся из https://имя/.well-known/matrix/client.
    let entry = Entry::open("localhost:8448", Some(&ca), &temp("b"), "k").await.unwrap();
    assert!(entry.url().starts_with("https://localhost:8448"), "{}", entry.url());
    let e = entry.password("proba", "wrong").await.err().unwrap();
    assert!(e.contains("неверное имя или пароль"), "{e}");
    let e = Entry::open("http://127.0.0.1:1", None, &temp("c"), "k").await.err().unwrap();
    assert!(e.contains("не отвечает"), "{e}");
    let e = Entry::open("nosuchserver.invalid", None, &temp("d"), "k").await.err().unwrap();
    assert!(e.contains("не найден"), "{e}");
    // По адресу http сервер сам называет свой настоящий (https): сеанс запоминает его.
    let chat = Entry::open(&url, Some(&ca), &temp("e"), "k").await.unwrap().password("proba", "testpass").await.unwrap();
    assert!(chat.url().starts_with("https://localhost:8448"), "{}", chat.url());
    chat.logout().await.unwrap();
}

#[test]
fn sso_through_the_browser() {
    let Some((url, ca)) = env() else { return };
    let dir = temp("sso");
    let mut child = Command::new(env!("CARGO_BIN_EXE_ens-dialog-chat")).arg(&dir).env("ENS_CHAT_NO_BROWSER", "1").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    let mut ask = |request: Value| -> Value {
        writeln!(input, "{request}").unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    let started = ask(json!({"id":1,"cmd":"sso_start","url":url,"ca":ca}));
    let page = started["result"]["url"].as_str().unwrap_or_else(|| panic!("{started}")).to_string();
    assert_eq!(ask(json!({"id":2,"cmd":"sso_wait"}))["result"]["pending"], true);
    // Вместо браузера: идём по перенаправлениям с cookie, последнее ведёт на этот компьютер.
    let port = page.split("127.0.0.1%3A").nth(1).and_then(|r| r.split("%2F").next()).expect("адрес возврата").to_string();
    // Чужой ключ по чужому пути не принимается.
    let _ = Command::new("curl").args(["-s", "-m", "1", &format!("http://127.0.0.1:{port}/guess?loginToken=x")]).output();
    assert_eq!(ask(json!({"id":3,"cmd":"sso_wait"}))["result"]["pending"], true);
    let jar = temp("jar");
    let browser = Command::new("curl").args(["--cacert", ca.to_str().unwrap(), "-s", "-L", "-m", "20", "-c", jar.to_str().unwrap(), "-b", jar.to_str().unwrap(), &page]).stdout(Stdio::piped()).spawn().unwrap();
    let mut reply = Value::Null;
    for _ in 0..100 {
        std::thread::sleep(std::time::Duration::from_millis(200));
        reply = ask(json!({"id":4,"cmd":"sso_wait"}));
        if reply["result"]["pending"] != true {
            break;
        }
    }
    let html = browser.wait_with_output().unwrap().stdout;
    assert_eq!(reply["ok"], true, "{reply} {}", String::from_utf8_lossy(&html));
    assert!(String::from_utf8_lossy(&html).contains("Вход выполнен"), "{}", String::from_utf8_lossy(&html));
    assert_eq!(ask(json!({"id":5,"cmd":"status"}))["result"]["signedIn"], true);
    assert_eq!(ask(json!({"id":6,"cmd":"create","name":"После SSO"}))["ok"], true);
    assert_eq!(ask(json!({"id":7,"cmd":"logout"}))["ok"], true);
    drop(input);
    child.wait().unwrap();
    std::fs::remove_dir_all(&dir).ok();
}
