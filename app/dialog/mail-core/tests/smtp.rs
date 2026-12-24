// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка отправки на тестовом SMTP-сервере (tests/smtp/sink.py) и копии в «Отправленные» (Dovecot):
// `python3 tests/smtp/sink.py /var/tmp/ens-sink &`, `sh tests/dovecot/start.sh /var/tmp/ens-dv`,
// `ENS_SMTP_TEST=/var/tmp/ens-sink ENS_IMAP_TEST=1 cargo test --test smtp`. Без переменной проверки пропускаются.
use ens_dialog_mail::{append_to_sent, fetch_folder, parse_mail, send_mail, Account, Outgoing, Security, SmtpServer};
use std::path::PathBuf;

fn dir() -> Option<PathBuf> { std::env::var("ENS_SMTP_TEST").ok().map(PathBuf::from) }
fn acc(pass: &str) -> Account {
    Account { host: "127.0.0.1".into(), port: 10143, security: Security::None, user: "me@ens.test".into(), pass: pass.into(), me: "me@ens.test".into(),
        smtp: Some(SmtpServer { host: "127.0.0.1".into(), port: 10025, security: Security::None }) }
}
fn out(to: &[&str]) -> Outgoing {
    Outgoing { from_name: "Вы".into(), to: to.iter().map(|s| s.to_string()).collect(), cc: vec![], bcc: vec![], subject: "Re: Отчёт за ноябрь".into(),
        text: "Привет!\n.строка с точкой в начале\nКонец.".into(), in_reply_to: Some("b1@example.test".into()), references: vec!["a1@example.test".into()], attachments: vec![], forward: None, html: None, inline: vec![] }
}
fn count(d: &PathBuf) -> usize { std::fs::read_dir(d).unwrap().filter(|e| e.as_ref().unwrap().path().extension().map(|x| x == "eml").unwrap_or(false)).count() }

#[test]
fn reply_is_sent_with_thread_headers_and_intact_text() {
    let Some(d) = dir() else { return };
    let before = count(&d);
    let r = send_mail(&acc("testpass"), &out(&["boris@example.test"])).unwrap();
    assert_eq!(count(&d), before + 1);
    let raw = std::fs::read(d.join(format!("{:04}.eml", before + 1))).unwrap();
    let m = parse_mail(&raw, "x", false, "me@ens.test", false, 0);
    assert_eq!(m.id, r.message_id);
    assert_eq!(m.in_reply_to.as_deref(), Some("b1@example.test"));
    assert_eq!(m.references, vec!["a1@example.test".to_string(), "b1@example.test".to_string()]);
    assert_eq!(m.subject, "Re: Отчёт за ноябрь");
    assert!(m.text.contains("\n.строка с точкой в начале\n"), "строка с точкой не искажена: {:?}", m.text);
    assert!(m.mine && m.from.addr == "me@ens.test");
    let env = std::fs::read_to_string(d.join(format!("{:04}.env", before + 1))).unwrap();
    assert!(env.contains("me@ens.test") && env.contains("boris@example.test"));
}

#[test]
fn rejected_recipient_means_nothing_is_sent() {
    let Some(d) = dir() else { return };
    let before = count(&d);
    let e = send_mail(&acc("testpass"), &out(&["boris@example.test", "reject@example.test"])).err().unwrap();
    assert!(e.contains("reject@example.test") && e.contains("не отправлено никому"), "{e}");
    assert_eq!(count(&d), before, "ни одно письмо не доставлено, в том числе первому получателю");
}

#[test]
fn bad_password_and_bad_address_are_reported() {
    let Some(d) = dir() else { return };
    let before = count(&d);
    let e = send_mail(&acc("wrong"), &out(&["boris@example.test"])).err().unwrap();
    assert!(e.contains("вход") && !e.contains("wrong"), "{e}");
    assert!(send_mail(&acc("testpass"), &out(&["не адрес"])).unwrap_err().contains("неверный адрес"));
    assert!(send_mail(&acc("testpass"), &out(&[])).unwrap_err().contains("не указан получатель"));
    assert_eq!(count(&d), before);
}

#[test]
fn attachment_and_cc_bcc_travel() {
    let Some(d) = dir() else { return };
    let before = count(&d);
    let f = std::env::temp_dir().join(format!("Счёт {}.bin", std::process::id()));
    let data: Vec<u8> = (0..=255u8).cycle().take(5000).collect();
    std::fs::write(&f, &data).unwrap();
    let mut o = out(&["boris@example.test"]);
    o.cc = vec!["vera@example.test".into()];
    o.bcc = vec!["secret@example.test".into()];
    o.attachments = vec![f.display().to_string()];
    send_mail(&acc("testpass"), &o).unwrap();
    let raw = std::fs::read(d.join(format!("{:04}.eml", before + 1))).unwrap();
    let m = parse_mail(&raw, "x", false, "", false, 0);
    assert_eq!(m.attachments.len(), 1);
    assert_eq!(m.attachments[0].size, 5000);
    assert!(m.attachments[0].name.starts_with("Счёт "));
    let env = std::fs::read_to_string(d.join(format!("{:04}.env", before + 1))).unwrap();
    assert!(env.contains("secret@example.test"), "скрытая копия получает письмо");
    assert!(!String::from_utf8_lossy(&raw).contains("secret@example.test"), "скрытая копия не видна в заголовках");
    std::fs::remove_file(&f).ok();
}

#[test]
fn copy_goes_to_sent_folder_on_imap() {
    if dir().is_none() || std::env::var("ENS_IMAP_TEST").is_err() { return; }
    let r = send_mail(&acc("testpass"), &out(&["boris@example.test"])).unwrap();
    let name = append_to_sent(&acc("testpass"), &r.raw).unwrap();
    assert_eq!(name, "Отправленные");
    let (_, sent) = fetch_folder(&acc("testpass"), "Отправленные", 50).unwrap();
    let m = sent.iter().find(|m| m.id == r.message_id).expect("копия на сервере");
    assert!(m.mine && !m.unread);
}

#[test]
fn forwards_attachment_from_server() {
    // Нужны и Dovecot, и приёмник SMTP: вложение берётся с сервера и уходит в новом письме.
    if std::env::var("ENS_IMAP_TEST").is_err() || dir().is_none() { return; }
    let d = dir().unwrap();
    let (_, mails) = ens_dialog_mail::fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    let m = mails.iter().find(|m| !m.attachments.is_empty()).expect("письмо с вложением");
    let mut o = out(&["bob@example.test"]);
    o.forward = Some(ens_dialog_mail::Forwarded { folder: "INBOX".into(), uid: m.uid, indexes: vec![0] });
    let before = count(&d);
    send_mail(&acc("testpass"), &o).unwrap();
    assert_eq!(count(&d), before + 1);
    o.forward = Some(ens_dialog_mail::Forwarded { folder: "INBOX".into(), uid: m.uid, indexes: vec![7] });
    assert!(send_mail(&acc("testpass"), &o).is_err(), "нет такого вложения: письмо не уходит");
    assert_eq!(count(&d), before + 1);
}

#[test]
fn signature_goes_as_html_with_inline_picture() {
    let acc = acc("x");
    let mut o = out(&["a@ens.test"]);
    o.text = "Привет\n\n-- \nИмя".into();
    o.html = Some("<div>Привет</div><img src=\"cid:sig1@ens-dialog\">".into());
    o.inline = vec![ens_dialog_mail::Inline { cid: "sig1@ens-dialog".into(), mime: "image/png".into(), data: "iVBORw0KGgo=".into() }];
    let raw = String::from_utf8(ens_dialog_mail::build_mail(&acc, &o).unwrap().raw).unwrap();
    assert!(raw.contains("multipart/alternative") && raw.contains("multipart/related") && raw.contains("Content-ID: <sig1@ens-dialog>"), "{raw}");
    assert_eq!(raw.matches("charset=\"utf-8\"").count(), 2, "{raw}");
    o.inline[0].mime = "text/html".into();
    assert!(ens_dialog_mail::build_mail(&acc, &o).is_err());
}
