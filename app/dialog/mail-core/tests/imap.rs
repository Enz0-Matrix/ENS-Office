// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка на настоящем IMAP-сервере (Dovecot): `sh tests/dovecot/start.sh /tmp/ens-dovecot`, затем
// `ENS_IMAP_TEST=1 cargo test --test imap`. Без переменной проверки пропускаются.
use ens_dialog_mail::{check_new, wait_new, connect, fetch_attachment, fetch_folder, fetch_folder_since, move_message, save_attachment_to, set_flag, Account, Security};

fn acc(pass: &str) -> Account {
    Account { host: "127.0.0.1".into(), port: 10143, security: Security::None, user: "me@ens.test".into(), pass: pass.into(), me: "me@ens.test".into(), smtp: None }
}
fn on() -> bool { std::env::var("ENS_IMAP_TEST").is_ok() }

#[test]
fn reads_inbox_and_sent_read_only() {
    if !on() { return; }
    let (folders, mails) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    assert!(folders.iter().any(|f| f.name == "Отправленные" && f.special.as_deref() == Some("sent")), "русская папка и её роль: {folders:?}");
    assert_eq!(mails.len(), 4);
    let b1 = mails.iter().find(|m| m.id == "b1@example.test").unwrap();
    assert_eq!(b1.in_reply_to.as_deref(), Some("a1@example.test"));
    assert_eq!(b1.from.name, "Борис Лебедев");
    assert!(b1.unread, "BODY.PEEK не должен ставить «прочитано»");
    let d1 = mails.iter().find(|m| m.id == "d1@example.test").unwrap();
    assert!(d1.html.as_deref().unwrap_or("").contains("<script>"), "HTML сохраняется как есть, чистит его интерфейс");
    let (_, sent) = fetch_folder(&acc("testpass"), "Отправленные", 50).unwrap();
    // В папке могут лежать и копии, добавленные проверками отправки (tests/smtp.rs): ищем своё письмо по Message-ID.
    let m1 = sent.iter().find(|m| m.id == "m1@ens.test").expect("письмо из «Отправленные»");
    assert!(m1.mine);
    assert_eq!(m1.references, vec!["a1@example.test", "b1@example.test"]);
}

#[test]
fn second_read_still_unread() {
    if !on() { return; }
    let (_, first) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    let (_, second) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    assert!(first.iter().all(|m| m.unread) && second.iter().all(|m| m.unread), "программа ничего не меняет на сервере");
}

#[test]
fn limit_returns_latest() {
    if !on() { return; }
    let (_, two) = fetch_folder(&acc("testpass"), "INBOX", 2).unwrap();
    assert_eq!(two.len(), 2);
}

#[test]
fn wrong_password_is_reported_in_russian() {
    if !on() { return; }
    let e = connect(&acc("wrong")).err().unwrap();
    assert!(e.contains("вход не выполнен"), "{e}");
    assert!(!e.contains("wrong"), "пароль не попадает в сообщение");
}

#[test]
fn attachment_is_listed_fetched_and_saved_intact() {
    if !on() { return; }
    let (_, mails) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    let m = mails.iter().find(|m| m.id == "e1@example.test").unwrap();
    assert_eq!(m.attachments.len(), 1);
    assert_eq!(m.attachments[0].name, "Акт сверки №5.bin");
    assert_eq!(m.attachments[0].size, 10240);
    assert!(m.uid > 0);
    let (name, data) = fetch_attachment(&acc("testpass"), "INBOX", m.uid, 0).unwrap();
    assert_eq!(name, "Акт сверки №5.bin");
    let want: Vec<u8> = (0..=255u8).cycle().take(10240).collect();
    assert_eq!(data, want, "содержимое вложения совпало байт в байт");
    let dir = std::env::temp_dir().join(format!("ens-att-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.join(&name);
    save_attachment_to(&p, &data, false).unwrap();
    assert_eq!(std::fs::read(&p).unwrap(), want);
    assert!(save_attachment_to(&p, b"x", false).is_err(), "второй раз не перезаписывает");
    std::fs::remove_dir_all(&dir).ok();
    // письмо на сервере по-прежнему непрочитанное
    let (_, again) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    assert!(again.iter().find(|x| x.id == m.id).unwrap().unread);
}

#[test]
fn missing_attachment_is_reported() {
    if !on() { return; }
    let e = fetch_attachment(&acc("testpass"), "INBOX", 1, 5).err().unwrap();
    assert!(e.contains("не найдено") || e.contains("не найден"), "{e}");
}

#[test]
fn folders_have_counters_and_period_filters_mails() {
    if !on() { return; }
    let (folders, recent) = fetch_folder_since(&acc("testpass"), "INBOX", 30_000, 100, true).unwrap();
    let inbox = folders.iter().find(|f| f.special.as_deref() == Some("inbox")).unwrap();
    assert!(inbox.total.unwrap() >= 4 && inbox.unseen.unwrap() >= 4, "счётчики входящих: {inbox:?}");
    assert!(folders.iter().any(|f| f.name == "Отправленные" && f.total.is_some()));
    assert!(recent.len() >= 4, "за очень большой период приходят все письма");
    let (_, none) = fetch_folder_since(&acc("testpass"), "INBOX", 1, 100, false).unwrap();
    assert!(none.is_empty(), "за последний день писем нет (письма датированы декабрём 2026): {}", none.len());
    let (_, capped) = fetch_folder_since(&acc("testpass"), "INBOX", 30_000, 2, false).unwrap();
    assert_eq!(capped.len(), 2, "cap берёт самые новые");
}

#[test]
fn moves_to_trash_and_back() {
    if !on() { return; }
    let a = acc("testpass");
    // Своё письмо в «Черновиках», чтобы не менять счёт писем в других проверках.
    let mut im = connect(&a).unwrap();
    let drafts = im.folders().unwrap().into_iter().find(|f| f.special.as_deref() == Some("drafts")).unwrap();
    im.append(&drafts, b"Message-ID: <move1@ens.test>\r\nFrom: me@ens.test\r\nTo: me@ens.test\r\nSubject: move\r\n\r\ntext\r\n").unwrap();
    im.logout();
    let count = |folder: &str| fetch_folder(&a, folder, 50).unwrap().1.iter().filter(|m| m.id == "move1@ens.test").count();
    assert_eq!((count("Черновики"), count("Корзина")), (1, 0));
    let uid = move_message(&a, "Черновики", "Корзина", None, "<move1@ens.test>").unwrap();
    assert!(uid.is_some(), "Dovecot сообщает номер в новой папке");
    assert_eq!((count("Черновики"), count("Корзина")), (0, 1));
    // Отмена: по номеру и Message-ID обратно.
    move_message(&a, "Корзина", "Черновики", uid, "move1@ens.test").unwrap();
    assert_eq!((count("Черновики"), count("Корзина")), (1, 0));
    assert!(move_message(&a, "Черновики", "Корзина", None, "нет-такого@x").is_err());
}

#[test]
fn flags_are_set_and_taken_back_only_on_request() {
    if !on() { return; }
    let a = acc("testpass");
    // Своё письмо в «Отправленных»: соседние проверки «Входящих» идут параллельно и ждут там непрочитанные.
    let get = || fetch_folder(&a, "Отправленные", 50).unwrap().1.into_iter().find(|m| m.id == "m1@ens.test").unwrap();
    let m = get();
    let was_unread = m.unread;
    set_flag(&a, "Отправленные", m.uid, &m.id, "seen", false).unwrap();
    assert!(get().unread);
    set_flag(&a, "Отправленные", m.uid, &m.id, "flagged", true).unwrap();
    let f = get();
    assert!(f.flagged && f.unread, "флажок не меняет «прочитано»");
    set_flag(&a, "Отправленные", m.uid, &m.id, "flagged", false).unwrap();
    set_flag(&a, "Отправленные", m.uid, &m.id, "seen", true).unwrap();
    let g = get();
    assert!(!g.flagged && !g.unread);
    set_flag(&a, "Отправленные", m.uid, &m.id, "seen", !was_unread).unwrap();
    assert!(set_flag(&a, "Отправленные", m.uid, &m.id, "deleted", true).is_err(), "других пометок команда не ставит");
    assert!(set_flag(&a, "Отправленные", m.uid, "uid-1-999@local", "seen", true).is_err(), "чужой номер не трогается");
}

#[test]
fn new_mail_is_counted_from_the_remembered_number() {
    if !on() { return; }
    let a = acc("testpass");
    let start = check_new(&a, None, None).unwrap();
    assert!(start.mails.is_empty(), "первая проверка только запоминает, откуда считать");
    assert!(check_new(&a, Some(start.validity), Some(start.next)).unwrap().mails.is_empty());
    // Четыре письма из load.py не прочитаны: с первого номера они все «новые», и остаются непрочитанными.
    let all = check_new(&a, Some(start.validity), Some(1)).unwrap();
    assert_eq!(all.mails.len(), 4);
    assert!(all.mails.iter().any(|m| m.from == "Борис Лебедев" && m.subject == "Re: Отчёт за ноябрь"), "{:?}", all.mails);
    assert_eq!(check_new(&a, Some(start.validity), Some(1)).unwrap().mails.len(), 4);
    assert!(check_new(&a, Some(start.validity + 1), Some(1)).unwrap().mails.is_empty(), "другой UIDVALIDITY: счёт заново");
}

#[test]
fn idle_reports_a_new_letter_at_once() {
    if !on() { return; }
    // Свой ящик, чтобы новое письмо не мешало счёту писем в других проверках.
    let mut a = acc("testpass");
    a.user = "idle@ens.test".into();
    let start = check_new(&a, None, None).unwrap();
    assert!(start.idle, "Dovecot умеет IDLE");
    // Без новых писем ожидание заканчивается по сроку, а не ошибкой.
    let t = std::time::Instant::now();
    assert!(wait_new(&a, Some(start.validity), Some(start.next), 2).unwrap().mails.is_empty());
    assert!((2..10).contains(&t.elapsed().as_secs()), "{:?}", t.elapsed());
    let sender = std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let script = "import imaplib; M = imaplib.IMAP4('127.0.0.1', 10143); M.login('idle@ens.test', 'testpass'); M.append('INBOX', '', None, b'From: a@ens.test\\r\\nSubject: idle\\r\\n\\r\\ntext\\r\\n'); M.logout()";
        assert!(std::process::Command::new("python3").args(["-c", script]).status().unwrap().success());
    });
    let t = std::time::Instant::now();
    let got = wait_new(&a, Some(start.validity), Some(start.next), 30).unwrap();
    sender.join().unwrap();
    assert!(t.elapsed().as_secs() < 15, "IDLE не ждал весь срок: {:?}", t.elapsed());
    assert_eq!(got.mails.len(), 1);
    assert_eq!(got.mails[0].subject, "idle");
    // Письмо осталось непрочитанным: ожидание ничего не меняет.
    assert_eq!(wait_new(&a, Some(start.validity), Some(start.next), 0).unwrap().mails.len(), 1);
}

#[test]
fn second_load_takes_bodies_from_memory_and_fresh_marks_from_the_server() {
    if !on() { return; }
    // Свой ящик: пометки здесь не мешают другим проверкам.
    let mut a = acc("testpass");
    a.user = "known@ens.test".into();
    let script = "import imaplib; M = imaplib.IMAP4('127.0.0.1', 10143); M.login('known@ens.test', 'testpass'); M.select('INBOX'); n = len(M.search(None, 'ALL')[1][0].split()); n or M.append('INBOX', '', None, b'Message-ID: <k1@ens.test>\\r\\nFrom: a@ens.test\\r\\nSubject: known\\r\\n\\r\\nbody\\r\\n'); M.logout()";
    assert!(std::process::Command::new("python3").args(["-c", script]).status().unwrap().success());
    let get = |a: &Account| fetch_folder(a, "INBOX", 50).unwrap().1.remove(0);
    let first = get(&a);
    assert_eq!((first.text.trim(), first.flagged), ("body", false));
    set_flag(&a, "INBOX", first.uid, &first.id, "flagged", true).unwrap();
    let second = get(&a);
    assert!(second.flagged && second.unread == first.unread, "пометки берутся с сервера");
    assert_eq!(second.text, first.text);
    set_flag(&a, "INBOX", first.uid, &first.id, "flagged", false).unwrap();
    assert!(!get(&a).flagged);
}
