// SPDX-License-Identifier: AGPL-3.0-or-later
//! Отправка писем по SMTP (ADR-037). Безопасность:
//! - письмо уходит только по явной команде вызывающего (никаких автоматических отправок);
//! - все адреса получателей проверяются сервером ДО передачи письма: если хоть один отвергнут, ничего не отправляется;
//! - TLS или STARTTLS (без шифрования только для своего компьютера), пароль не попадает в сообщения об ошибках;
//! - при ошибке вызывающая сторона получает понятный текст и сохраняет черновик (письмо не теряется).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

use base64::Engine;
use mail_builder::{mime::MimePart, MessageBuilder};
use serde::{Deserialize, Serialize};

use crate::{Account, Security, SmtpServer, Stream};

/// Исходящее письмо.
#[derive(Debug, Clone, Deserialize)]
pub struct Outgoing {
    /// Имя отправителя для показа (адрес берётся из учётной записи).
    #[serde(default)]
    pub from_name: String,
    pub to: Vec<String>,
    #[serde(default)]
    pub cc: Vec<String>,
    #[serde(default)]
    pub bcc: Vec<String>,
    pub subject: String,
    pub text: String,
    /// Message-ID письма, на которое отвечаем (без угловых скобок).
    #[serde(default)]
    pub in_reply_to: Option<String>,
    /// Цепочка References отвечаемого письма (без угловых скобок); Message-ID самого отвечаемого добавляется сам.
    #[serde(default)]
    pub references: Vec<String>,
    /// Пути файлов-вложений на компьютере пользователя.
    #[serde(default)]
    pub attachments: Vec<String>,
    /// Вложения пересылаемого письма: берутся с сервера прямо перед отправкой.
    #[serde(default)]
    pub forward: Option<Forwarded>,
    /// Оформленный вариант письма (подпись); `text` остаётся для тех, кто читает без оформления.
    #[serde(default)]
    pub html: Option<String>,
    /// Картинки оформленного варианта (cid).
    #[serde(default)]
    pub inline: Vec<Inline>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Inline {
    pub cid: String,
    pub mime: String,
    /// Содержимое в base64.
    pub data: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Forwarded {
    pub folder: String,
    pub uid: u32,
    /// Номера вложений в письме.
    pub indexes: Vec<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Sent {
    pub message_id: String,
    /// Готовое письмо (RFC 5322) для копии в «Отправленные».
    #[serde(skip)]
    pub raw: Vec<u8>,
}

fn smtp_server(acc: &Account) -> SmtpServer {
    acc.smtp.clone().unwrap_or_else(|| {
        let host = acc.host.strip_prefix("imap.").map(|r| format!("smtp.{r}")).unwrap_or_else(|| acc.host.clone());
        let (port, security) = match acc.security {
            Security::Tls => (465, Security::Tls),
            Security::Starttls => (587, Security::Starttls),
            Security::None => (25, Security::None),
        };
        SmtpServer { host, port, security }
    })
}

fn clean_addr(a: &str) -> Result<String, String> {
    let a = a.trim().trim_matches(|c| c == '<' || c == '>').trim();
    let ok = a.contains('@') && !a.contains(char::is_whitespace) && a.is_ascii() && !a.contains(['<', '>', '"', ',', ';']) && a.split('@').count() == 2
        && !a.starts_with('@') && !a.ends_with('@');
    if ok { Ok(a.to_string()) } else { Err(format!("неверный адрес: «{a}»")) }
}

fn new_id(domain: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut r = [0u8; 6];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") { let _ = f.read_exact(&mut r); }
    let rnd: String = r.iter().map(|b| format!("{b:02x}")).collect();
    format!("{t:x}.{}.{rnd}@{domain}", N.fetch_add(1, Ordering::SeqCst) + std::process::id() as u64)
}

/// Собирает письмо (без отправки). Вложения читаются с диска.
pub fn build(acc: &Account, out: &Outgoing) -> Result<Sent, String> {
    build_with(acc, out, Vec::new())
}

fn build_with(acc: &Account, out: &Outgoing, extra: Vec<(String, Vec<u8>)>) -> Result<Sent, String> {
    let me = clean_addr(if acc.me.is_empty() { &acc.user } else { &acc.me })?;
    let to: Vec<String> = out.to.iter().map(|a| clean_addr(a)).collect::<Result<_, _>>()?;
    let cc: Vec<String> = out.cc.iter().map(|a| clean_addr(a)).collect::<Result<_, _>>()?;
    if to.is_empty() && cc.is_empty() && out.bcc.is_empty() {
        return Err("не указан получатель".into());
    }
    let domain = me.rsplit('@').next().unwrap_or("localhost").to_string();
    let id = new_id(&domain);
    let mut refs: Vec<String> = out.references.clone();
    if let Some(irt) = &out.in_reply_to {
        if !refs.iter().any(|r| r == irt) { refs.push(irt.clone()); }
    }
    let mut b = MessageBuilder::new()
        .from((out.from_name.as_str(), me.as_str()))
        .subject(out.subject.as_str())
        .message_id(id.as_str());
    if !to.is_empty() { b = b.to(to.iter().map(|a| ("", a.as_str())).collect::<Vec<_>>()); }
    if !cc.is_empty() { b = b.cc(cc.iter().map(|a| ("", a.as_str())).collect::<Vec<_>>()); }
    if let Some(irt) = &out.in_reply_to {
        b = b.in_reply_to(irt.as_str());
        b = b.references(refs.iter().map(|r| r.as_str()).collect::<Vec<_>>());
    }
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for path in &out.attachments {
        let data = std::fs::read(path).map_err(|e| format!("не удалось прочитать файл «{path}»: {e}"))?;
        let name = std::path::Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "вложение".into());
        files.push((name, data));
    }
    files.extend(extra);
    match &out.html {
        Some(html) if !out.inline.is_empty() => {
            // Картинки подписи кладутся в multipart/related рядом с HTML, иначе часть программ показывает их вложениями.
            let mut related = vec![MimePart::new("text/html", html.clone())];
            for i in &out.inline {
                let data = base64::engine::general_purpose::STANDARD.decode(&i.data).map_err(|_| "повреждена картинка подписи".to_string())?;
                if !i.mime.starts_with("image/") || !i.mime.bytes().chain(i.cid.bytes()).all(|c| c.is_ascii_graphic()) {
                    return Err("неверная картинка подписи".into());
                }
                related.push(MimePart::new(i.mime.clone(), data).inline().cid(i.cid.clone()));
            }
            let body = MimePart::new("multipart/alternative", vec![MimePart::new("text/plain", out.text.clone()), MimePart::new("multipart/related", related)]);
            b = b.body(if files.is_empty() {
                body
            } else {
                let mut mixed = vec![body];
                mixed.extend(files.into_iter().map(|(name, data)| MimePart::new("application/octet-stream", data).attachment(name)));
                MimePart::new("multipart/mixed", mixed)
            });
        }
        html => {
            b = b.text_body(out.text.as_str());
            if let Some(h) = html { b = b.html_body(h.as_str()); }
            for (name, data) in files { b = b.attachment("application/octet-stream", name, data); }
        }
    }
    let raw = b.write_to_vec().map_err(|e| format!("не удалось собрать письмо: {e}"))?;
    Ok(Sent { message_id: id, raw })
}

struct Smtp {
    r: BufReader<Box<dyn Stream>>,
}

impl Smtp {
    fn new(s: Box<dyn Stream>) -> Smtp { Smtp { r: BufReader::new(s) } }

    fn send(&mut self, line: &str) -> Result<(), String> {
        let w = self.r.get_mut();
        w.write_all(line.as_bytes()).and_then(|_| w.write_all(b"\r\n")).and_then(|_| w.flush()).map_err(|e| format!("ошибка записи: {e}"))
    }

    /// Ответ сервера: код и строки текста.
    fn reply(&mut self) -> Result<(u16, Vec<String>), String> {
        let mut lines = Vec::new();
        loop {
            let mut buf = String::new();
            if self.r.read_line(&mut buf).map_err(|e| format!("ошибка чтения: {e}"))? == 0 {
                return Err("сервер закрыл соединение".into());
            }
            let l = buf.trim_end().to_string();
            let code: u16 = l.get(..3).and_then(|c| c.parse().ok()).ok_or_else(|| format!("непонятный ответ сервера: {l}"))?;
            let more = l.as_bytes().get(3) == Some(&b'-');
            lines.push(l.get(4..).unwrap_or("").to_string());
            if !more { return Ok((code, lines)); }
        }
    }

    fn expect(&mut self, ok: &[u16], what: &str) -> Result<Vec<String>, String> {
        let (c, l) = self.reply()?;
        if ok.contains(&c) { Ok(l) } else { Err(format!("{what}: сервер ответил {c} {}", l.join(" "))) }
    }

    fn cmd(&mut self, line: &str, ok: &[u16], what: &str) -> Result<Vec<String>, String> {
        self.send(line)?;
        self.expect(ok, what)
    }
}

fn open(acc: &Account, srv: &SmtpServer) -> Result<(Smtp, Vec<String>), String> {
    let tcp = TcpStream::connect((srv.host.as_str(), srv.port)).map_err(|e| format!("нет соединения с сервером отправки {}:{}: {e}", srv.host, srv.port))?;
    tcp.set_read_timeout(Some(Duration::from_secs(60))).ok();
    tcp.set_write_timeout(Some(Duration::from_secs(60))).ok();
    let helo = format!("EHLO {}", acc.me.rsplit('@').next().filter(|d| !d.is_empty() && d.is_ascii()).unwrap_or("localhost"));
    match srv.security {
        Security::Tls => {
            let mut s = Smtp::new(Box::new(crate::tls(tcp, &srv.host)?));
            s.expect(&[220], "приветствие")?;
            let caps = s.cmd(&helo, &[250], "EHLO")?;
            Ok((s, caps))
        }
        Security::None => {
            let mut s = Smtp::new(Box::new(tcp));
            s.expect(&[220], "приветствие")?;
            let caps = s.cmd(&helo, &[250], "EHLO")?;
            Ok((s, caps))
        }
        Security::Starttls => {
            let mut plain = Smtp::new(Box::new(tcp.try_clone().map_err(|e| e.to_string())?));
            plain.expect(&[220], "приветствие")?;
            let caps = plain.cmd(&helo, &[250], "EHLO")?;
            if !caps.iter().any(|c| c.eq_ignore_ascii_case("STARTTLS")) {
                return Err("сервер не поддерживает STARTTLS: отправка без шифрования запрещена".into());
            }
            plain.cmd("STARTTLS", &[220], "STARTTLS")?;
            let mut s = Smtp::new(Box::new(crate::tls(tcp, &srv.host)?));
            let caps = s.cmd(&helo, &[250], "EHLO после STARTTLS")?;
            Ok((s, caps))
        }
    }
}

fn auth(s: &mut Smtp, caps: &[String], user: &str, pass: &str) -> Result<(), String> {
    let mechs: Vec<String> = caps.iter().filter_map(|c| c.strip_prefix("AUTH ").or_else(|| c.strip_prefix("AUTH="))).flat_map(|m| m.split_whitespace().map(|x| x.to_ascii_uppercase()).collect::<Vec<_>>()).collect();
    if mechs.is_empty() {
        return Ok(()); // сервер не требует входа (локальный)
    }
    let b64 = |t: &str| base64::engine::general_purpose::STANDARD.encode(t);
    let fail = |_| "вход на сервере отправки не выполнен: неверное имя или пароль, либо сервер запретил вход".to_string();
    if mechs.iter().any(|m| m == "PLAIN") {
        s.cmd(&format!("AUTH PLAIN {}", b64(&format!("\0{user}\0{pass}"))), &[235], "вход").map(|_| ()).map_err(fail)
    } else if mechs.iter().any(|m| m == "LOGIN") {
        s.cmd("AUTH LOGIN", &[334], "вход").map_err(fail)?;
        s.cmd(&b64(user), &[334], "вход").map_err(fail)?;
        s.cmd(&b64(pass), &[235], "вход").map(|_| ()).map_err(fail)
    } else {
        Err("сервер отправки не поддерживает вход PLAIN или LOGIN".into())
    }
}

/// Отправляет письмо. Возвращает Message-ID и готовое письмо. Все получатели проверяются до передачи текста.
pub fn send_mail(acc: &Account, out: &Outgoing) -> Result<Sent, String> {
    // Сначала все вложения: если хоть одно не получено, письмо не уходит.
    let mut extra = Vec::new();
    if let Some(f) = &out.forward {
        for &index in &f.indexes {
            extra.push(crate::fetch_attachment(acc, &f.folder, f.uid, index)?);
        }
    }
    let sent = build_with(acc, out, extra)?;
    let me = clean_addr(if acc.me.is_empty() { &acc.user } else { &acc.me })?;
    let rcpts: Vec<String> = out.to.iter().chain(&out.cc).chain(&out.bcc).map(|a| clean_addr(a)).collect::<Result<_, _>>()?;
    let srv = smtp_server(acc);
    let (mut s, caps) = open(acc, &srv)?;
    auth(&mut s, &caps, &acc.user, &acc.pass)?;
    s.cmd(&format!("MAIL FROM:<{me}>"), &[250], "отправитель отклонён")?;
    for r in &rcpts {
        if let Err(e) = s.cmd(&format!("RCPT TO:<{r}>"), &[250, 251], &format!("получатель {r} отклонён")) {
            let _ = s.cmd("RSET", &[250], "RSET");
            let _ = s.send("QUIT");
            return Err(format!("{e}. Письмо не отправлено никому."));
        }
    }
    s.cmd("DATA", &[354], "передача письма")?;
    // Нормализация переводов строк и защита точки в начале строки (dot-stuffing).
    let text = String::from_utf8_lossy(&sent.raw).replace("\r\n", "\n").replace('\r', "\n");
    let mut body = String::with_capacity(text.len() + 64);
    for l in text.split('\n') {
        if l.starts_with('.') { body.push('.'); }
        body.push_str(l);
        body.push_str("\r\n");
    }
    let w = s.r.get_mut();
    w.write_all(body.trim_end_matches("\r\n").as_bytes()).and_then(|_| w.write_all(b"\r\n.\r\n")).and_then(|_| w.flush()).map_err(|e| format!("ошибка передачи письма: {e}"))?;
    s.expect(&[250], "письмо не принято сервером")?;
    let _ = s.send("QUIT");
    Ok(sent)
}

/// Итог отправки для интерфейса: письмо ушло (`message_id`); копия в «Отправленные» не обязательна и её ошибка не отменяет отправку.
#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub message_id: String,
    /// Папка, куда положена копия.
    pub copy: Option<String>,
    pub copy_error: Option<String>,
}

/// Отправляет письмо и, если просили, кладёт копию в «Отправленные». Письмо уже ушло, даже если копия не удалась.
pub fn send_and_file(acc: &Account, out: &Outgoing, save_copy: bool) -> Result<Report, String> {
    let sent = send_mail(acc, out)?;
    let (copy, copy_error) = if save_copy {
        match crate::append_to_sent(acc, &sent.raw) { Ok(f) => (Some(f), None), Err(e) => (None, Some(e)) }
    } else { (None, None) };
    Ok(Report { message_id: sent.message_id, copy, copy_error })
}
