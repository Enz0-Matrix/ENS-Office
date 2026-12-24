// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие файла письма .eml с диска (без сервера).
use ens_dialog_mail::{eml_attachment, read_eml};

#[test]
fn reads_eml_file() {
    let dir = std::env::temp_dir().join(format!("ens-eml-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("letter.EML");
    let raw = "From: Anna <a@x.test>\r\nTo: me@ens.test\r\nCc: c@x.test\r\nSubject: Act\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\n\r\nPDF\r\n--b--\r\n";
    std::fs::write(&path, raw).unwrap();
    let m = read_eml(path.to_str().unwrap()).unwrap();
    assert_eq!((m.subject.as_str(), m.attachments.len()), ("Act", 1));
    assert_eq!(eml_attachment(path.to_str().unwrap(), 0).unwrap(), "UERG");
    std::fs::write(dir.join("junk.eml"), [0u8; 16]).unwrap();
    assert!(read_eml(dir.join("junk.eml").to_str().unwrap()).is_err());
    assert!(read_eml("/etc/hostname").unwrap_err().contains(".eml"));
    std::fs::remove_dir_all(&dir).unwrap();
}
