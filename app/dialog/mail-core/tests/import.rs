// SPDX-License-Identifier: AGPL-3.0-or-later
// Импорт mbox Thunderbird в архив: вложенные папки, удалённые письма, вложения, повторный импорт.
use ens_dialog_mail::{import_mbox, mail_cache};
use serde_json::json;

#[test]
fn imports_thunderbird_mbox() {
    let dir = std::env::temp_dir().join(format!("ens-import-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", dir.join("cache"));
    std::env::set_var("ENS_DIALOG_CACHE_KEY", "cd".repeat(32));
    std::fs::create_dir_all(dir.join("Inbox.sbd")).unwrap();
    let inbox = "From - Mon Dec 1 10:00:00 2026\nX-Mozilla-Status: 0001\nMessage-ID: <a@x>\nFrom: a@x.test\nDate: 1 Dec 2026 10:00:00 +0300\nSubject: Act\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n--b\nContent-Type: text/plain\n\nhello\n>From the start\n--b\nContent-Type: application/pdf\nContent-Disposition: attachment; filename=a.pdf\n\nPDF\n--b--\n\nFrom - Mon Dec 1 11:00:00 2026\nX-Mozilla-Status: 0009\nSubject: deleted\n\ngone\n";
    std::fs::write(dir.join("Inbox"), inbox).unwrap();
    std::fs::write(dir.join("Inbox.sbd/Work"), "From x\nSubject: nested\nFrom: b@x.test\n\nbody\n").unwrap();
    std::fs::write(dir.join("Inbox.sbd/Work.msf"), "index").unwrap();
    let path = dir.join("Inbox");
    let done = import_mbox(path.to_str().unwrap()).unwrap();
    assert_eq!((done["imported"].as_u64(), done["skipped"].as_u64()), (Some(2), Some(1)));
    import_mbox(path.to_str().unwrap()).unwrap();
    let a = "import@local:0";
    let got = mail_cache(a, "load", &json!({ "folder": "Inbox" })).unwrap();
    assert_eq!(got["folders"].as_array().unwrap().len(), 2);
    assert_eq!(got["mails"].as_array().unwrap().len(), 1, "повторный импорт без дублей");
    let m = &got["mails"][0];
    assert!(m["text"].as_str().unwrap().contains("\nFrom the start"), "экранирование mbox снято");
    let file = mail_cache(a, "attachment", &json!({ "folder": "Inbox", "id": m["id"], "index": 0 })).unwrap();
    assert_eq!(file, "UERG");
    assert!(import_mbox(dir.join("Inbox.sbd/Work.msf").to_str().unwrap()).unwrap_err().contains("mbox"));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), inbox, "исходный файл не тронут");
    mail_cache(a, "forget", &json!({})).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Настоящие файлы Outlook не лежат в репозитории: укажите свой в `ENS_PST_SAMPLE`.
#[test]
fn imports_real_pst() {
    let Ok(sample) = std::env::var("ENS_PST_SAMPLE") else { return };
    let dir = std::env::temp_dir().join(format!("ens-pst-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", &dir);
    std::env::set_var("ENS_DIALOG_CACHE_KEY", "ef".repeat(32));
    let before = std::fs::read(&sample).unwrap();
    let started = std::time::Instant::now();
    let done = ens_dialog_mail::import_mail(&sample).unwrap();
    println!("{done} за {:?}", started.elapsed());
    let a = "import@local:0";
    for folder in done["folders"].as_array().unwrap().iter().take(6) {
        let got = mail_cache(a, "load", &json!({ "folder": folder, "limit": 5 })).unwrap();
        for m in got["mails"].as_array().unwrap().iter().take(2) {
            println!("{folder}: {} | {} | вложений {} | {:?}", m["from"], m["subject"], m["attachments"].as_array().map_or(0, Vec::len), m["text"].as_str().map(|t| t.chars().take(60).collect::<String>()));
        }
    }
    assert!(done["imported"].as_u64().unwrap() > 0);
    assert!(std::fs::read(&sample).unwrap() == before, "исходный файл не тронут");
    mail_cache(a, "forget", &json!({})).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
}
