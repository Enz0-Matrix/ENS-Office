// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Dialog: чтение почты по IMAP (только чтение) и разбор писем (ADR-037).
//!
//! Принципы (CLAUDE.md, «Данные пользователя»): сервер остаётся источником правды; программа ничего не меняет на сервере:
//! папки открываются командой EXAMINE (только чтение), письма берутся через BODY.PEEK (флаг «прочитано» не ставится),
//! удаления и перемещений нет. Пароль не попадает в журнал и в командную строку (вход SASL PLAIN, UTF-8 в пароле допустим).
//! Шифрование: TLS на rustls с системным хранилищем сертификатов (корпоративные корневые сертификаты подхватываются),
//! STARTTLS, либо явно без шифрования (для проверок на localhost).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

mod carddav;
pub use carddav::{carddav_fetch, Book};
mod chat_module;
pub use chat_module::{chat_call, chat_info, chat_install, chat_installed, chat_remove, ModuleInfo};
mod cache;
mod known;
mod import;
mod pst;
pub use import::{import_mail, import_mbox};
pub use cache::mail_cache;
mod secrets;
pub use secrets::secret;
pub mod smtp;
mod tasks;
pub use tasks::{tasks_log, Change};
pub use smtp::{build as build_mail, send_and_file, send_mail, Forwarded, Inline, Outgoing, Report, Sent};

use base64::Engine;
use mail_parser::MimeHeaders;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    /// Неявный TLS (порт 993).
    Tls,
    /// Сначала обычное соединение, затем STARTTLS (порт 143).
    Starttls,
    /// Без шифрования: только для проверок на своём компьютере.
    None,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Account {
    /// Сервер IMAP (чтение).
    pub host: String,
    pub port: u16,
    pub security: Security,
    pub user: String,
    pub pass: String,
    /// Свой адрес: письма от него считаются отправленными («Вы»).
    #[serde(default)]
    pub me: String,
    /// Сервер SMTP (отправка). Если не задан, выводится из адреса IMAP (imap.* на smtp.*).
    #[serde(default)]
    pub smtp: Option<SmtpServer>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SmtpServer {
    pub host: String,
    pub port: u16,
    pub security: Security,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct Address {
    pub name: String,
    pub addr: String,
}

/// Служебный заголовок письма для отладки связей (без тела письма).
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Hdr {
    pub name: String,
    /// Значение как в письме (склеенные строки), без разбора кодировок.
    pub value: String,
    /// Расшифрованное значение (кодировки RFC 2047), если оно отличается от исходного.
    pub decoded: Option<String>,
}

/// Заголовки, нужные для разбора бесед и определения клиента отправителя. Остальные (Received, DKIM и др.) не берём:
/// в них адреса серверов и лишние сведения.
const KEEP: [&str; 20] = ["message-id", "in-reply-to", "references", "subject", "from", "sender", "to", "cc", "reply-to", "date",
    "x-mailer", "user-agent", "content-type", "mime-version", "thread-topic", "thread-index", "x-ms-exchange-organization-authas", "x-original-message-id", "list-id", "auto-submitted"];

fn pick_headers(raw: &[u8], m: &mail_parser::Message) -> Vec<Hdr> {
    let end = raw.windows(4).position(|w| w == b"\r\n\r\n").or_else(|| raw.windows(2).position(|w| w == b"\n\n")).unwrap_or(raw.len().min(65_536));
    let block = String::from_utf8_lossy(&raw[..end.min(65_536)]).into_owned();
    let mut lines: Vec<String> = Vec::new();
    for l in block.split('\n') {
        let l = l.trim_end_matches('\r');
        if (l.starts_with(' ') || l.starts_with('\t')) && !lines.is_empty() {
            let last = lines.last_mut().unwrap();
            last.push(' ');
            last.push_str(l.trim());
        } else {
            lines.push(l.to_string());
        }
    }
    let mut out = Vec::new();
    for l in lines {
        let Some((name, value)) = l.split_once(':') else { continue };
        let lname = name.trim().to_ascii_lowercase();
        if !KEEP.contains(&lname.as_str()) { continue; }
        let value = value.trim().to_string();
        let decoded = match lname.as_str() {
            "subject" => m.subject().map(String::from),
            "from" => m.from().map(|a| addr_list(a)),
            "to" => m.to().map(|a| addr_list(a)),
            "cc" => m.cc().map(|a| addr_list(a)),
            _ => None,
        }.filter(|d| *d != value);
        out.push(Hdr { name: name.trim().to_string(), value: value.chars().take(1000).collect(), decoded });
    }
    out
}

fn addr_list(a: &mail_parser::Address) -> String {
    a.iter().map(|x| match (x.name(), x.address()) {
        (Some(n), Some(e)) => format!("{n} <{e}>"),
        (None, Some(e)) => e.to_string(),
        (Some(n), None) => n.to_string(),
        _ => String::new(),
    }).collect::<Vec<_>>().join(", ")
}

/// Вложение: сведения о нём (содержимое берётся отдельно, по требованию).
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Attachment {
    /// Имя файла; если у вложения нет имени, выдаётся «вложение-N».
    pub name: String,
    pub mime: String,
    pub size: usize,
    /// Номер вложения в письме (с нуля).
    pub index: usize,
}

/// Письмо в виде, который понимает интерфейс (`app/dialog/src/mail.ts`).
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mail {
    pub id: String,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub from: Address,
    pub to: Vec<Address>,
    /// Получатели в копии (для «Ответить всем»).
    pub cc: Vec<Address>,
    /// Миллисекунды (UTC).
    pub date: i64,
    pub subject: String,
    pub text: String,
    pub html: Option<String>,
    pub mine: bool,
    pub unread: bool,
    /// Флажок (`\Flagged`).
    #[serde(default)]
    pub flagged: bool,
    /// UID письма в папке (нужен, чтобы позже взять вложение). 0, если неизвестен.
    pub uid: u32,
    pub attachments: Vec<Attachment>,
    /// Служебные заголовки (без тела) для отладки связей и показа в окне «Заголовки».
    pub headers: Vec<Hdr>,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Folder {
    /// Читаемое имя (русские имена декодируются из IMAP UTF-7).
    pub name: String,
    /// Имя для команд IMAP.
    pub path: String,
    /// `inbox`, `sent`, `drafts`, `trash`, `junk`, `archive` или ничего.
    pub special: Option<String>,
    /// Разделитель уровней в имени («/» или «.»), пусто, если вложенности нет.
    pub delim: String,
    /// Всего писем и непрочитанных (команда STATUS; только когда запрошено).
    pub total: Option<u32>,
    pub unseen: Option<u32>,
}

pub(crate) trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// Один логический ответ сервера: строка до первого литерала, сам литерал и остаток.
#[derive(Debug, Default)]
struct Line {
    head: String,
    literal: Option<Vec<u8>>,
    tail: String,
}

pub struct Imap {
    r: BufReader<Box<dyn Stream>>,
    tag: u32,
    /// То же соединение: чтобы менять срок ожидания (IDLE).
    sock: Option<TcpStream>,
}

pub(crate) fn tls(tcp: TcpStream, host: &str) -> Result<impl Stream, String> {
    let mut roots = rustls::RootCertStore::empty();
    let native = rustls_native_certs::load_native_certs();
    for c in native.certs {
        let _ = roots.add(c);
    }
    // Android: rustls-native-certs системное хранилище не читает, берём его сами.
    #[cfg(target_os = "android")]
    for dir in ["/apex/com.android.conscrypt/cacerts", "/system/etc/security/cacerts"] {
        use rustls::pki_types::{pem::PemObject, CertificateDer};
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            if let Ok(cert) = CertificateDer::from_pem_file(entry.path()) {
                let _ = roots.add(cert);
            }
        }
        if !roots.is_empty() {
            break;
        }
    }
    if roots.is_empty() {
        return Err("в системе нет доверенных сертификатов: невозможно проверить сервер".into());
    }
    // Постквантовые наборы для IMAP не нужны; пометка «устарело» только про них.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|e| format!("имя сервера: {e}"))?;
    let conn = rustls::ClientConnection::new(Arc::new(cfg), name).map_err(|e| e.to_string())?;
    Ok(rustls::StreamOwned::new(conn, tcp))
}

pub fn connect(acc: &Account) -> Result<Imap, String> {
    let tcp = TcpStream::connect((acc.host.as_str(), acc.port)).map_err(|e| format!("нет соединения с {}:{}: {e}", acc.host, acc.port))?;
    tcp.set_read_timeout(Some(Duration::from_secs(60))).ok();
    tcp.set_write_timeout(Some(Duration::from_secs(60))).ok();
    let sock = tcp.try_clone().ok();
    let mut im = match acc.security {
        Security::Tls => {
            let mut im = Imap::new(Box::new(tls(tcp, &acc.host)?));
            im.greeting()?;
            im
        }
        Security::None => {
            let mut im = Imap::new(Box::new(tcp));
            im.greeting()?;
            im
        }
        Security::Starttls => {
            let mut plain = Imap::new(Box::new(tcp.try_clone().map_err(|e| e.to_string())?));
            plain.greeting()?;
            plain.command("STARTTLS")?;
            Imap::new(Box::new(tls(tcp, &acc.host)?))
        }
    };
    im.sock = sock;
    im.login(&acc.user, &acc.pass)?;
    Ok(im)
}

impl Imap {
    fn new(s: Box<dyn Stream>) -> Imap {
        Imap { r: BufReader::new(s), tag: 0, sock: None }
    }

    fn greeting(&mut self) -> Result<(), String> {
        let l = self.read_line()?;
        if l.head.starts_with("* OK") || l.head.starts_with("* PREAUTH") { Ok(()) } else { Err(format!("сервер не принял соединение: {}", l.head)) }
    }

    fn write(&mut self, s: &str) -> Result<(), String> {
        let w = self.r.get_mut();
        w.write_all(s.as_bytes()).and_then(|_| w.flush()).map_err(|e| format!("ошибка записи: {e}"))
    }

    fn read_line(&mut self) -> Result<Line, String> {
        let mut out = Line::default();
        loop {
            let mut buf = Vec::new();
            let n = self.r.read_until(b'\n', &mut buf).map_err(|e| format!("ошибка чтения: {e}"))?;
            if n == 0 {
                return Err("сервер закрыл соединение".into());
            }
            let text = String::from_utf8_lossy(&buf).trim_end_matches(['\r', '\n']).to_string();
            // Литерал: строка заканчивается на {число} или {число+}.
            let lit = text.strip_suffix('}').and_then(|t| t.rfind('{').map(|i| (i, t[i + 1..].trim_end_matches('+').to_string())))
                .and_then(|(i, num)| num.parse::<usize>().ok().map(|n| (i, n)));
            let target = if out.literal.is_none() && lit.is_none() { &mut out.head } else if out.literal.is_none() { &mut out.head } else { &mut out.tail };
            match lit {
                Some((i, size)) => {
                    target.push_str(&text[..i]);
                    let mut data = vec![0u8; size];
                    self.r.read_exact(&mut data).map_err(|e| format!("ошибка чтения письма: {e}"))?;
                    if out.literal.is_none() {
                        out.literal = Some(data);
                    } else {
                        out.tail.push_str(&String::from_utf8_lossy(&data));
                    }
                }
                None => {
                    target.push_str(&text);
                    return Ok(out);
                }
            }
        }
    }

    fn next_tag(&mut self) -> String {
        self.tag += 1;
        format!("E{}", self.tag)
    }

    /// Выполняет команду, возвращает непомеченные ответы. Ошибка, если сервер ответил NO или BAD.
    fn command(&mut self, cmd: &str) -> Result<Vec<Line>, String> {
        let tag = self.next_tag();
        self.write(&format!("{tag} {cmd}\r\n"))?;
        self.collect(&tag)
    }

    /// Как `command`, но отдаёт и текст итогового ответа (в нём бывают коды вроде COPYUID).
    fn command_full(&mut self, cmd: &str) -> Result<(Vec<Line>, String), String> {
        let tag = self.next_tag();
        self.write(&format!("{tag} {cmd}\r\n"))?;
        self.collect_full(&tag)
    }

    fn collect(&mut self, tag: &str) -> Result<Vec<Line>, String> {
        self.collect_full(tag).map(|(lines, _)| lines)
    }

    fn collect_full(&mut self, tag: &str) -> Result<(Vec<Line>, String), String> {
        let mut lines = Vec::new();
        loop {
            let l = self.read_line()?;
            if let Some(rest) = l.head.strip_prefix(&format!("{tag} ")) {
                return if rest.starts_with("OK") { Ok((lines, rest.to_string())) } else { Err(format!("сервер ответил отказом: {rest}")) };
            }
            lines.push(l);
        }
    }

    fn login(&mut self, user: &str, pass: &str) -> Result<(), String> {
        let tag = self.next_tag();
        self.write(&format!("{tag} AUTHENTICATE PLAIN\r\n"))?;
        let l = self.read_line()?;
        if !l.head.starts_with('+') {
            return Err(format!("сервер не поддерживает вход PLAIN: {}", l.head));
        }
        let blob = base64::engine::general_purpose::STANDARD.encode(format!("\0{user}\0{pass}"));
        self.write(&format!("{blob}\r\n"))?;
        self.collect(&tag).map(|_| ()).map_err(|_| "вход не выполнен: неверное имя или пароль, либо сервер запретил вход".to_string())
    }

    /// Кладёт письмо в папку (копия в «Отправленные»), помечает прочитанным.
    pub fn append(&mut self, folder: &Folder, raw: &[u8]) -> Result<(), String> {
        let tag = self.next_tag();
        self.write(&format!("{tag} APPEND {} (\\Seen) {{{}}}\r\n", quote(&folder.path), raw.len()))?;
        let l = self.read_line()?;
        if !l.head.starts_with('+') {
            return Err(format!("сервер не принял письмо в «{}»: {}", folder.name, l.head));
        }
        let w = self.r.get_mut();
        w.write_all(raw).and_then(|_| w.write_all(b"\r\n")).and_then(|_| w.flush()).map_err(|e| format!("ошибка записи: {e}"))?;
        self.collect(&tag).map(|_| ())
    }

    pub fn logout(mut self) {
        let _ = self.command("LOGOUT");
    }

    pub fn folders(&mut self) -> Result<Vec<Folder>, String> {
        let mut out = Vec::new();
        for l in self.command("LIST \"\" \"*\"")? {
            if let Some(f) = parse_list(&l.head) {
                out.push(f);
            }
        }
        Ok(out)
    }

    /// Счётчики папок командой STATUS (только чтение). Папка, на которую сервер не ответил, остаётся без счётчиков.
    pub fn add_counts(&mut self, folders: &mut [Folder]) {
        for f in folders.iter_mut() {
            let Ok(lines) = self.command(&format!("STATUS {} (MESSAGES UNSEEN)", quote(&f.path))) else { continue };
            for l in lines {
                if let Some(i) = l.head.rfind('(') {
                    let toks: Vec<&str> = l.head[i + 1..].trim_end_matches(')').split_whitespace().collect();
                    for w in toks.windows(2) {
                        match w[0].to_ascii_uppercase().as_str() { "MESSAGES" => f.total = w[1].parse().ok(), "UNSEEN" => f.unseen = w[1].parse().ok(), _ => {} }
                    }
                }
            }
        }
    }

    /// Письма папки за последние `days` дней (не больше `cap` самых новых). Только чтение.
    pub fn fetch_since(&mut self, account: &str, folder: &Folder, days: u32, cap: usize, me: &str) -> Result<Vec<Mail>, String> {
        let sel = self.command(&format!("EXAMINE {}", quote(&folder.path)))?;
        let found = self.command(&format!("UID SEARCH SINCE {}", imap_date(days)))?;
        let mut uids: Vec<u32> = found.iter().filter_map(|l| l.head.strip_prefix("* SEARCH")).flat_map(|r| r.split_whitespace().filter_map(|n| n.parse().ok()).collect::<Vec<u32>>()).collect();
        uids.sort_unstable();
        if uids.len() > cap { uids = uids.split_off(uids.len() - cap); }
        self.fetch_uids(account, folder, &validity(&sel), &uids, me)
    }

    /// Последние `limit` писем папки (только чтение: EXAMINE и BODY.PEEK, на сервере ничего не меняется).
    pub fn fetch_latest(&mut self, account: &str, folder: &Folder, limit: usize, me: &str) -> Result<Vec<Mail>, String> {
        let sel = self.command(&format!("EXAMINE {}", quote(&folder.path)))?;
        let exists = sel.iter().find_map(|l| l.head.strip_prefix("* ").and_then(|r| r.strip_suffix(" EXISTS")).and_then(|n| n.trim().parse::<usize>().ok())).unwrap_or(0);
        if exists == 0 {
            return Ok(Vec::new());
        }
        let start = exists.saturating_sub(limit.max(1)) + 1;
        let uids: Vec<u32> = self.command(&format!("FETCH {start}:{exists} (UID)"))?.iter().filter_map(|l| uid_of(&l.head)).collect();
        self.fetch_uids(account, folder, &validity(&sel), &uids, me)
    }

    /// Письма с этими номерами: сначала пометки и Message-ID, целиком качаются только ещё не скачанные.
    fn fetch_uids(&mut self, account: &str, folder: &Folder, validity: &str, uids: &[u32], me: &str) -> Result<Vec<Mail>, String> {
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let join = |list: &[u32]| list.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
        let mine_folder = folder.special.as_deref() == Some("sent");
        let mut marks = Vec::new();
        for l in self.command(&format!("UID FETCH {} (UID FLAGS BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])", join(uids)))? {
            let meta = format!("{} {}", l.head, l.tail);
            let Some(uid) = uid_of(&meta) else { continue };
            let header = l.literal.as_deref().unwrap_or_default();
            let id = mail_parser::MessageParser::default().parse(header).and_then(|m| m.message_id().map(String::from)).unwrap_or_else(|| format!("uid-{validity}-{uid}@local"));
            marks.push((uid, id, !meta.contains("\\Seen"), meta.contains("\\Flagged")));
        }
        let wanted: Vec<(u32, String)> = marks.iter().map(|m| (m.0, m.1.clone())).collect();
        let mut have = known::find(account, &folder.path, &wanted);
        let missing: Vec<u32> = marks.iter().map(|m| m.0).filter(|u| !have.contains_key(u)).collect();
        if !missing.is_empty() {
            for l in self.command(&format!("UID FETCH {} (UID BODY.PEEK[])", join(&missing)))? {
                let Some(raw) = &l.literal else { continue };
                let Some(uid) = uid_of(&format!("{} {}", l.head, l.tail)) else { continue };
                have.insert(uid, parse_mail(raw, &format!("uid-{validity}-{uid}@local"), mine_folder, me, false, uid));
            }
        }
        let out: Vec<Mail> = marks
            .into_iter()
            .filter_map(|(uid, _, unread, flagged)| {
                let mut m = have.remove(&uid)?;
                m.unread = unread;
                m.flagged = flagged;
                m.mine = mine_folder || (!me.is_empty() && m.from.addr.eq_ignore_ascii_case(me));
                Some(m)
            })
            .collect();
        known::remember(account, &folder.path, &out);
        Ok(out)
    }
}

fn validity(sel: &[Line]) -> String {
    sel.iter().find_map(|l| l.head.split("[UIDVALIDITY ").nth(1).map(|r| r.split(']').next().unwrap_or("0").to_string())).unwrap_or_else(|| "0".into())
}

fn uid_of(meta: &str) -> Option<u32> {
    meta.split("UID ").nth(1)?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

/// Как учётную запись называет интерфейс (`accountId`): так же названа её копия писем на диске.
fn account_id(acc: &Account) -> String {
    format!("{}@{}:{}", acc.user, acc.host.to_lowercase(), acc.port)
}

/// Дата для SEARCH SINCE: «5-Dec-2026» (английские сокращения месяцев, как требует IMAP), `days` дней назад по UTC.
pub fn imap_date(days: u32) -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) - days as i64 * 86400;
    imap_date_of(secs.div_euclid(86400))
}

fn imap_date_of(days_since_epoch: i64) -> String {
    // Гражданская дата по числу дней от 1970-01-01 (алгоритм Говарда Хиннанта).
    let z = days_since_epoch + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    format!("{d}-{}-{y}", M[(m - 1) as usize])
}

fn quote(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// `* LIST (\HasNoChildren \Sent) "/" "INBOX.Sent"`.
fn parse_list(head: &str) -> Option<Folder> {
    let rest = head.strip_prefix("* LIST ")?;
    let close = rest.find(')')?;
    let flags = &rest[1..close];
    if flags.to_ascii_lowercase().contains("\\noselect") || flags.to_ascii_lowercase().contains("\\nonexistent") {
        return None;
    }
    let after = rest[close + 1..].trim_start();
    // Разделитель: "/" или NIL, затем имя.
    let (delim, name_part) = if let Some(r) = after.strip_prefix('"') { let end = r.find('"')?; (&r[..end], r[end + 1..].trim_start()) } else { let sp = after.find(' ')?; (&after[..sp], after[sp + 1..].trim_start()) };
    let path = if let Some(r) = name_part.strip_prefix('"') { unescape(&r[..r.rfind('"')?]) } else { name_part.to_string() };
    let low = flags.to_ascii_lowercase();
    let special = if path.eq_ignore_ascii_case("INBOX") { Some("inbox") }
        else if low.contains("\\sent") { Some("sent") } else if low.contains("\\drafts") { Some("drafts") }
        else if low.contains("\\trash") { Some("trash") } else if low.contains("\\junk") { Some("junk") }
        else if low.contains("\\archive") { Some("archive") } else { None };
    Some(Folder { name: decode_utf7(&path), path, special: special.map(String::from), delim: if delim.eq_ignore_ascii_case("nil") { String::new() } else { delim.to_string() }, total: None, unseen: None })
}

fn unescape(s: &str) -> String {
    let mut out = String::new();
    let mut esc = false;
    for c in s.chars() {
        if esc { out.push(c); esc = false; } else if c == '\\' { esc = true; } else { out.push(c); }
    }
    out
}

/// Имена папок IMAP: изменённый UTF-7 (RFC 3501, 5.1.3), например `&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-` это «Отправленные».
pub fn decode_utf7(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '&' { out.push(c); continue; }
        let mut b64 = String::new();
        for d in it.by_ref() { if d == '-' { break; } b64.push(d); }
        if b64.is_empty() { out.push('&'); continue; }
        let std = b64.replace(',', "/");
        let padded = format!("{std}{}", "=".repeat((4 - std.len() % 4) % 4));
        match base64::engine::general_purpose::STANDARD.decode(padded) {
            Ok(bytes) => {
                let units: Vec<u16> = bytes.chunks_exact(2).map(|p| u16::from_be_bytes([p[0], p[1]])).collect();
                out.push_str(&String::from_utf16_lossy(&units));
            }
            Err(_) => { out.push('&'); out.push_str(&b64); out.push('-'); }
        }
    }
    out
}

fn addr(a: &mail_parser::Addr) -> Address {
    Address { name: a.name().unwrap_or("").to_string(), addr: a.address().unwrap_or("").to_string() }
}

/// Разбор письма. Ничего не теряется: при пустом теле берётся пустая строка, при отсутствии Message-ID выдаётся свой.
pub fn parse_mail(raw: &[u8], fallback_id: &str, sent_folder: bool, me: &str, unread: bool, uid: u32) -> Mail {
    let msg = mail_parser::MessageParser::default().parse(raw);
    let Some(m) = msg else {
        return Mail { id: fallback_id.into(), in_reply_to: None, references: vec![], from: Address { name: String::new(), addr: String::new() }, to: vec![], cc: vec![], date: 0, subject: String::new(), text: String::from_utf8_lossy(raw).into_owned(), html: None, mine: sent_folder, unread, flagged: false, uid, attachments: vec![], headers: vec![] };
    };
    let from = m.from().and_then(|a| a.first()).map(addr).unwrap_or(Address { name: String::new(), addr: String::new() });
    let to = m.to().map(|a| a.iter().map(addr).collect()).unwrap_or_default();
    let cc = m.cc().map(|a| a.iter().map(addr).collect()).unwrap_or_default();
    let mine = sent_folder || (!me.is_empty() && from.addr.eq_ignore_ascii_case(me));
    Mail {
        id: m.message_id().map(String::from).unwrap_or_else(|| fallback_id.into()),
        in_reply_to: m.in_reply_to().as_text_list().and_then(|l| l.first().map(|s| s.to_string())),
        references: m.references().as_text_list().map(|l| l.iter().map(|s| s.to_string()).collect()).unwrap_or_default(),
        from,
        to,
        cc,
        date: m.date().map(|d| d.to_timestamp() * 1000).unwrap_or(0),
        subject: m.subject().unwrap_or("").to_string(),
        text: m.body_text(0).map(|t| t.into_owned()).unwrap_or_default(),
        html: m.body_html(0).map(|t| t.into_owned()),
        mine,
        unread,
        flagged: false,
        uid,
        headers: pick_headers(raw, &m),
        attachments: m.attachments().enumerate().map(|(i, a)| Attachment {
            name: a.attachment_name().map(String::from).unwrap_or_else(|| format!("вложение-{}", i + 1)),
            mime: a.content_type().map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream"))).unwrap_or_else(|| "application/octet-stream".into()),
            size: a.len(),
            index: i,
        }).collect(),
    }
}

/// Безопасное имя файла: без путей и служебных знаков, не пустое.
pub fn safe_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_matches('.').to_string();
    if clean.is_empty() { "вложение".into() } else { clean }
}

/// Содержимое вложения. Письмо берётся с сервера заново по UID (BODY.PEEK, только чтение).
pub fn fetch_attachment(acc: &Account, folder_name: &str, uid: u32, index: usize) -> Result<(String, Vec<u8>), String> {
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let f = folders.iter().find(|f| f.name == folder_name || f.path == folder_name).cloned().ok_or_else(|| format!("папка «{folder_name}» не найдена"))?;
    im.command(&format!("EXAMINE {}", quote(&f.path)))?;
    let lines = im.command(&format!("UID FETCH {uid} (UID BODY.PEEK[])"))?;
    im.logout();
    let raw = lines.iter().find_map(|l| l.literal.as_ref()).ok_or("письмо не найдено на сервере (возможно, удалено)")?;
    let msg = mail_parser::MessageParser::default().parse(raw.as_slice()).ok_or("письмо не удалось разобрать")?;
    let part = msg.attachments().nth(index).ok_or("вложение не найдено в письме")?;
    let name = part.attachment_name().map(String::from).unwrap_or_else(|| format!("вложение-{}", index + 1));
    Ok((safe_file_name(&name), part.contents().to_vec()))
}

/// Письмо целиком, как на сервере (для «Сохранить письмо»), base64. Только чтение.
pub fn raw_base64(acc: &Account, folder_name: &str, uid: u32) -> Result<String, String> {
    use base64::Engine;
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let f = folders.iter().find(|f| f.name == folder_name || f.path == folder_name).cloned().ok_or_else(|| format!("папка «{folder_name}» не найдена"))?;
    im.command(&format!("EXAMINE {}", quote(&f.path)))?;
    let lines = im.command(&format!("UID FETCH {uid} (UID BODY.PEEK[])"))?;
    im.logout();
    let raw = lines.iter().find_map(|l| l.literal.as_ref()).ok_or("письмо не найдено на сервере (возможно, удалено)")?;
    Ok(base64::engine::general_purpose::STANDARD.encode(raw))
}

/// Записывает вложение в файл. Существующий файл заменяется только при `overwrite` (пользователь подтвердил замену
/// в окне сохранения), иначе ошибка. Запись через временный файл и переименование: при сбое не остаётся половины файла.
pub fn save_attachment_to(path: &std::path::Path, data: &[u8], overwrite: bool) -> Result<(), String> {
    use std::io::Write;
    if path.exists() && !overwrite {
        return Err(format!("файл «{}» уже есть, выберите другое имя", path.display()));
    }
    let tmp = path.with_extension("ens-part");
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| format!("не удалось создать файл: {e}"))?;
    f.write_all(data).and_then(|_| f.sync_all()).map_err(|e| { let _ = std::fs::remove_file(&tmp); format!("не удалось записать файл: {e}") })?;
    std::fs::rename(&tmp, path).map_err(|e| { let _ = std::fs::remove_file(&tmp); format!("не удалось сохранить файл: {e}") })
}

/// Берёт вложение с сервера и записывает его в `path`. Возвращает путь файла.
pub fn save_attachment(acc: &Account, folder: &str, uid: u32, index: usize, path: &str, overwrite: bool) -> Result<String, String> {
    let (_, data) = fetch_attachment(acc, folder, uid, index)?;
    let p = std::path::Path::new(path);
    save_attachment_to(p, &data, overwrite)?;
    Ok(p.display().to_string())
}

/// Вложение для просмотра в программе: base64, не больше 70 МБ.
pub fn attachment_base64(acc: &Account, folder: &str, uid: u32, index: usize) -> Result<String, String> {
    use base64::Engine;
    let (_, data) = fetch_attachment(acc, folder, uid, index)?;
    if data.len() > 70 * 1024 * 1024 {
        return Err("вложение больше 70 МБ: сохраните его на диск".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(data))
}

/// Файл письма, открытый пользователем: только `.eml` и не больше 70 МБ. Ничего не меняет.
fn eml_bytes(path: &str) -> Result<Vec<u8>, String> {
    let p = std::path::Path::new(path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("eml")) {
        return Err("это не файл письма (.eml)".into());
    }
    let size = std::fs::metadata(p).map_err(|e| format!("не удалось открыть файл: {e}"))?.len();
    if size > 70 * 1024 * 1024 {
        return Err("файл письма больше 70 МБ".into());
    }
    std::fs::read(p).map_err(|e| format!("не удалось прочитать файл: {e}"))
}

pub fn read_eml(path: &str) -> Result<Mail, String> {
    let raw = eml_bytes(path)?;
    if mail_parser::MessageParser::default().parse(raw.as_slice()).is_none_or(|m| m.from().is_none() && m.subject().is_none() && m.date().is_none()) {
        return Err("файл не похож на письмо".into());
    }
    Ok(parse_mail(&raw, "eml", false, "", false, 0))
}

/// Вложение из файла письма, base64.
pub fn eml_attachment(path: &str, index: usize) -> Result<String, String> {
    use base64::Engine;
    let raw = eml_bytes(path)?;
    let msg = mail_parser::MessageParser::default().parse(raw.as_slice()).ok_or("письмо не удалось разобрать")?;
    let part = msg.attachments().nth(index).ok_or("вложение не найдено в письме")?;
    Ok(base64::engine::general_purpose::STANDARD.encode(part.contents()))
}

/// Записать файл по пути, который пользователь выбрал в окне сохранения (замену он уже подтвердил там).
pub fn write_base64(path: &str, data: &str) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| format!("неверные данные файла: {e}"))?;
    let p = std::path::Path::new(path);
    save_attachment_to(p, &bytes, true)?;
    Ok(p.display().to_string())
}

/// Номер письма в папке назначения из ответа `[COPYUID validity откуда куда]`.
fn copy_uid(text: &str) -> Option<u32> {
    let rest = &text[text.find("[COPYUID ")? + 9..];
    rest[..rest.find(']')?].split_whitespace().nth(2)?.parse().ok()
}

/// Переносит одно письмо в другую папку (в «Корзину», в «Архив» и обратно). Это единственное действие,
/// меняющее письма на сервере, и только по явной просьбе пользователя. Ничего не уничтожается:
/// общий EXPUNGE не выполняется никогда.
/// `uid`: номер письма в `from`; без него письмо ищется по Message-ID. Возвращает номер в `to`, если сервер его сообщил.
pub fn move_message(acc: &Account, from: &str, to: &str, uid: Option<u32>, message_id: &str) -> Result<Option<u32>, String> {
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let find = |name: &str| folders.iter().find(|f| f.name == name || f.path == name).cloned().ok_or_else(|| format!("папка «{name}» не найдена"));
    let (src, dst) = (find(from)?, find(to)?);
    if src.path == dst.path {
        return Err("письмо уже в этой папке".into());
    }
    let id = message_id.trim().trim_matches(['<', '>']);
    if id.is_empty() || id.chars().any(|c| c.is_control()) {
        return Err("у письма нет Message-ID, перенос невозможен".into());
    }
    im.command(&format!("SELECT {}", quote(&src.path)))?;
    // Номера могли измениться, поэтому всегда сверяемся с Message-ID: переносить чужое письмо нельзя.
    let found = im.command(&format!("UID SEARCH HEADER Message-ID {}", quote(id)))?;
    let uids: Vec<u32> = found.iter().filter_map(|l| l.head.strip_prefix("* SEARCH")).flat_map(|r| r.split_whitespace().filter_map(|n| n.parse().ok())).collect();
    let uid = match uid {
        Some(u) if uids.contains(&u) => u,
        _ => *uids.last().ok_or("письмо не найдено в папке (возможно, уже перенесено)")?,
    };
    let caps: String = im.command("CAPABILITY")?.iter().map(|l| l.head.to_ascii_uppercase()).collect::<Vec<_>>().join(" ");
    let has = |c: &str| caps.split_whitespace().any(|x| x == c);
    let new_uid = if has("MOVE") {
        let (lines, done) = im.command_full(&format!("UID MOVE {uid} {}", quote(&dst.path)))?;
        lines.iter().find_map(|l| copy_uid(&l.head)).or_else(|| copy_uid(&done))
    } else if has("UIDPLUS") {
        let (_, done) = im.command_full(&format!("UID COPY {uid} {}", quote(&dst.path)))?;
        im.command(&format!("UID STORE {uid} +FLAGS.SILENT (\\Deleted)"))?;
        // Только это письмо: помеченные на удаление другими программами не трогаются.
        im.command(&format!("UID EXPUNGE {uid}"))?;
        copy_uid(&done)
    } else {
        return Err("сервер не умеет безопасно переносить письма (нет MOVE и UIDPLUS)".into());
    };
    im.logout();
    Ok(new_uid)
}

/// Поставить или снять пометку письма на сервере: «прочитано» (`\Seen`) или флажок (`\Flagged`). Только по явной
/// просьбе пользователя; обратная операция возвращает прежнее состояние, письмо и другие пометки не трогаются.
/// Письмо сверяется по Message-ID; у письма без него (`uid-{UIDVALIDITY}-{UID}@local`) номер действителен,
/// только пока не изменился UIDVALIDITY папки.
pub fn set_flag(acc: &Account, folder: &str, uid: u32, message_id: &str, flag: &str, on: bool) -> Result<(), String> {
    let flag = match flag {
        "seen" => "\\Seen",
        "flagged" => "\\Flagged",
        _ => return Err("неизвестная пометка".into()),
    };
    let id = message_id.trim().trim_matches(['<', '>']);
    if id.is_empty() || id.chars().any(|c| c.is_control()) {
        return Err("письмо нельзя опознать на сервере".into());
    }
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let src = folders.iter().find(|f| f.name == folder || f.path == folder).cloned().ok_or_else(|| format!("папка «{folder}» не найдена"))?;
    let sel = im.command(&format!("SELECT {}", quote(&src.path)))?;
    let local = id.strip_prefix("uid-").and_then(|r| r.strip_suffix("@local")).and_then(|r| r.split_once('-'));
    let uid = match local {
        Some((validity, number)) => {
            let same = sel.iter().any(|l| l.head.contains(&format!("[UIDVALIDITY {validity}]")));
            number.parse::<u32>().ok().filter(|n| same && *n == uid).ok_or("папка на сервере изменилась: обновите список писем")?
        }
        None => {
            let found = im.command(&format!("UID SEARCH HEADER Message-ID {}", quote(id)))?;
            let uids: Vec<u32> = found.iter().filter_map(|l| l.head.strip_prefix("* SEARCH")).flat_map(|r| r.split_whitespace().filter_map(|n| n.parse().ok())).collect();
            if uids.contains(&uid) { uid } else { *uids.last().ok_or("письмо не найдено в папке (возможно, перенесено)")? }
        }
    };
    im.command(&format!("UID STORE {uid} {}FLAGS.SILENT ({flag})", if on { '+' } else { '-' }))?;
    im.logout();
    Ok(())
}

/// Новое письмо для уведомления: только отправитель и тема.
#[derive(Debug, Clone, Serialize)]
pub struct Fresh {
    pub from: String,
    pub subject: String,
}

/// Итог проверки «Входящих». `validity` и `next` передаются в следующую проверку.
#[derive(Debug, Clone, Serialize)]
pub struct News {
    pub validity: u32,
    pub next: u32,
    pub mails: Vec<Fresh>,
    /// Сервер умеет IDLE: следующее ожидание можно начинать сразу, письмо придёт без опроса.
    pub idle: bool,
}

impl Imap {
    /// Открыть «Входящие» только на чтение и посмотреть, есть ли новые непрочитанные с номера `since`.
    fn news(&mut self, me: &str, validity: Option<u32>, since: Option<u32>) -> Result<News, String> {
        let sel = self.command("EXAMINE INBOX")?;
        let code = |name: &str| sel.iter().find_map(|l| l.head.split(name).nth(1).and_then(|r| r.split(']').next()?.trim().parse::<u32>().ok()));
        let now = code("[UIDVALIDITY ").ok_or("сервер не сообщил UIDVALIDITY")?;
        let mut next = code("[UIDNEXT ").ok_or("сервер не сообщил UIDNEXT")?;
        let mut mails = Vec::new();
        if let (Some(v), Some(since)) = (validity, since) {
            if v == now && next > since {
                // Не больше 50 самых новых: после долгого перерыва нужен счёт, а не все письма.
                let from = since.max(next.saturating_sub(50));
                for l in self.command(&format!("UID FETCH {from}:* (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])"))? {
                    let Some(raw) = &l.literal else { continue };
                    let meta = format!("{} {}", l.head, l.tail);
                    let uid: u32 = meta.split("UID ").nth(1).and_then(|r| r.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()).unwrap_or(0);
                    // «N:*» отдаёт последнее письмо, даже если его номер меньше N.
                    if uid < since || meta.contains("\\Seen") { continue; }
                    next = next.max(uid + 1);
                    let m = parse_mail(raw, "new", false, me, true, uid);
                    let from = if m.from.name.is_empty() { m.from.addr } else { m.from.name };
                    mails.push(Fresh { from, subject: m.subject });
                }
            }
        }
        Ok(News { validity: now, next, mails, idle: false })
    }

    fn can_idle(&mut self) -> Result<bool, String> {
        Ok(self.command("CAPABILITY")?.iter().any(|l| l.head.to_ascii_uppercase().split_whitespace().any(|w| w == "IDLE")))
    }

    /// IDLE (RFC 2177): ждать, пока сервер не сообщит о новом письме, но не дольше `wait`. true: сообщил.
    /// После ожидания соединение годится только на выход: прочитанная наполовину строка теряется.
    fn idle(&mut self, wait: Duration) -> Result<bool, String> {
        let tag = self.next_tag();
        self.write(&format!("{tag} IDLE\r\n"))?;
        let until = std::time::Instant::now() + wait;
        let mut accepted = false;
        loop {
            let left = until.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return Ok(false);
            }
            if let Some(s) = &self.sock {
                s.set_read_timeout(Some(left)).ok();
            }
            match self.read_line() {
                Ok(l) if l.head.starts_with('+') => accepted = true,
                Ok(l) if l.head.starts_with(&format!("{tag} ")) => return Err(format!("сервер прервал ожидание: {}", l.head)),
                Ok(l) if l.head.starts_with("* BYE") => return Err("сервер закрыл соединение".into()),
                Ok(l) if l.head.ends_with(" EXISTS") => return Ok(true),
                Ok(_) => {}
                // Срок вышел: это обычный конец ожидания, а не сбой.
                Err(_) if accepted && std::time::Instant::now() + Duration::from_millis(100) >= until => return Ok(false),
                Err(e) => return Err(e),
            }
        }
    }
}

/// Есть ли во «Входящих» новые непрочитанные письма с номера `since`. Только чтение (EXAMINE, BODY.PEEK заголовков).
/// Без `since` или после смены UIDVALIDITY только запоминается, откуда считать: старые письма новыми не объявляются.
pub fn check_new(acc: &Account, validity: Option<u32>, since: Option<u32>) -> Result<News, String> {
    wait_new(acc, validity, since, 0)
}

/// Как `check_new`, но если нового нет, а сервер умеет IDLE, ждёт письмо до `wait_secs` секунд. Только чтение.
pub fn wait_new(acc: &Account, validity: Option<u32>, since: Option<u32>, wait_secs: u64) -> Result<News, String> {
    let mut im = connect(acc)?;
    let idle = im.can_idle()?;
    let mut news = im.news(&acc.me, validity, since)?;
    news.idle = idle;
    let waiting = wait_secs > 0 && idle && since.is_some() && validity == Some(news.validity) && news.mails.is_empty();
    if !waiting {
        im.logout();
        return Ok(news);
    }
    // Не дольше 25 минут: дольше серверы и маршрутизаторы соединение не держат.
    if !im.idle(Duration::from_secs(wait_secs.min(1500)))? {
        return Ok(news);
    }
    // Письмо пришло: читаем новым соединением, прежнее в режиме ожидания закрывается.
    drop(im);
    let mut im = connect(acc)?;
    let mut got = im.news(&acc.me, validity, since)?;
    got.idle = idle;
    im.logout();
    Ok(got)
}

/// Копия отправленного письма в папку «Отправленные» (роль `\Sent`). Возвращает имя папки.
pub fn append_to_sent(acc: &Account, raw: &[u8]) -> Result<String, String> {
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let f = folders.iter().find(|f| f.special.as_deref() == Some("sent")).cloned().ok_or("папка «Отправленные» не найдена")?;
    im.append(&f, raw)?;
    im.logout();
    Ok(f.name)
}

/// Папки (по желанию со счётчиками) и письма выбранной папки за последние `days` дней (не больше `cap`) одним входом.
pub fn fetch_folder_since(acc: &Account, folder_name: &str, days: u32, cap: usize, status: bool) -> Result<(Vec<Folder>, Vec<Mail>), String> {
    let mut im = connect(acc)?;
    let mut folders = im.folders()?;
    if status { im.add_counts(&mut folders); }
    let f = folders.iter().find(|f| f.name == folder_name || f.path == folder_name).cloned().ok_or_else(|| format!("папка «{folder_name}» не найдена"))?;
    let mails = im.fetch_since(&account_id(acc), &f, days, cap, &acc.me)?;
    im.logout();
    Ok((folders, mails))
}

/// Папки и последние письма выбранной папки одним входом.
pub fn fetch_folder(acc: &Account, folder_name: &str, limit: usize) -> Result<(Vec<Folder>, Vec<Mail>), String> {
    let mut im = connect(acc)?;
    let folders = im.folders()?;
    let f = folders.iter().find(|f| f.name == folder_name || f.path == folder_name).cloned().ok_or_else(|| format!("папка «{folder_name}» не найдена"))?;
    let mails = im.fetch_latest(&account_id(acc), &f, limit, &acc.me)?;
    im.logout();
    Ok((folders, mails))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf7_decodes_russian_names() {
        assert_eq!(decode_utf7("&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-"), "Отправленные");
        assert_eq!(decode_utf7("INBOX.&BBIEQQQ1-"), "INBOX.Все");
        assert_eq!(decode_utf7("A&-B"), "A&B");
    }

    #[test]
    fn imap_dates_are_correct() {
        assert_eq!(imap_date_of(0), "1-Jan-1970");
        assert_eq!(imap_date_of(20_802), "15-Dec-2026");
        assert_eq!(imap_date_of(11_016), "29-Feb-2000");
        assert_eq!(imap_date_of(-1), "31-Dec-1969");
    }

    #[test]
    fn list_line_is_parsed() {
        let f = parse_list("* LIST (\\HasNoChildren \\Sent) \"/\" \"INBOX.Sent\"").unwrap();
        assert_eq!((f.path.as_str(), f.special.as_deref()), ("INBOX.Sent", Some("sent")));
        assert!(parse_list("* LIST (\\Noselect) \"/\" \"X\"").is_none());
        assert_eq!(parse_list("* LIST () \"/\" INBOX").unwrap().special.as_deref(), Some("inbox"));
    }

    #[test]
    fn mail_headers_and_threading_fields() {
        let raw = "Message-ID: <b1@example.test>\r\nIn-Reply-To: <a1@example.test>\r\nReferences: <a1@example.test>\r\nFrom: =?UTF-8?B?0JHQvtGA0LjRgSDQm9C10LHQtdC00LXQsg==?= <boris@example.test>\r\nTo: me@ens.test\r\nDate: Thu, 10 Dec 2026 10:40:00 +0300\r\nSubject: =?UTF-8?B?UmU6INCe0YLRh9GR0YI=?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nПривет\r\n";
        let m = parse_mail(raw.as_bytes(), "x", false, "me@ens.test", true, 7);
        assert_eq!(m.id, "b1@example.test");
        assert_eq!(m.in_reply_to.as_deref(), Some("a1@example.test"));
        assert_eq!(m.references, vec!["a1@example.test".to_string()]);
        assert_eq!(m.from.name, "Борис Лебедев");
        assert_eq!(m.subject, "Re: Отчёт");
        assert!(m.text.contains("Привет"));
        assert_eq!(m.date, 1_796_888_400_000);
        assert!(!m.mine && m.unread);
    }

    #[test]
    fn invitation_inside_alternative_is_listed_as_attachment() {
        let raw = b"From: a@x.test\r\nTo: b@x.test\r\nSubject: meet\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhi\r\n--b\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\nBEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n--b--\r\n";
        let m = parse_mail(raw, "x", false, "b@x.test", false, 0);
        assert_eq!(m.attachments.len(), 1);
        assert_eq!(m.attachments[0].mime, "text/calendar");
    }

    #[test]
    fn attachments_are_listed_and_names_are_safe() {
        let raw = "Message-ID: <z@x.test>\r\nFrom: a@x.test\r\nTo: b@x.test\r\nSubject: s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nтекст\r\n--B\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename*=UTF-8''%D0%9E%D1%82%D1%87%D1%91%D1%82.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8=\r\n--B--\r\n";
        let m = parse_mail(raw.as_bytes(), "x", false, "", false, 3);
        assert_eq!(m.uid, 3);
        assert_eq!(m.attachments.len(), 1);
        assert_eq!((m.attachments[0].name.as_str(), m.attachments[0].mime.as_str(), m.attachments[0].size), ("Отчёт.pdf", "application/pdf", 5));
        assert_eq!(safe_file_name("../../etc/pass:wd"), "pass_wd");
        assert_eq!(safe_file_name("..."), "вложение");
        assert_eq!(safe_file_name("C:\\x\\a.txt"), "a.txt");
    }

    #[test]
    fn save_does_not_overwrite() {
        let dir = std::env::temp_dir().join(format!("ens-dlg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.bin");
        save_attachment_to(&f, b"123", false).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"123");
        assert!(save_attachment_to(&f, b"456", false).is_err());
        assert_eq!(std::fs::read(&f).unwrap(), b"123", "существующий файл не тронут");
        assert!(!dir.join("a.ens-part").exists());
        save_attachment_to(&f, b"789", true).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"789", "с подтверждённой заменой файл заменяется целиком");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn debug_headers_are_picked_without_body_and_unfolded() {
        let raw = "Received: from secret.example (10.0.0.5)\r\nMessage-ID: <b@x.test>\r\nReferences: <a@x.test>\r\n <c@x.test>\r\nSubject: =?UTF-8?B?0J7RgtGH0ZHRgg==?=\r\nFrom: =?UTF-8?B?0JHQvtGA0LjRgQ==?= <boris@x.test>\r\nX-Mailer: Microsoft Outlook 16.0\r\nThread-Index: Ade123\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nСекретный текст письма\r\n";
        let m = parse_mail(raw.as_bytes(), "x", false, "", false, 1);
        let names: Vec<&str> = m.headers.iter().map(|h| h.name.as_str()).collect();
        assert!(names.contains(&"Message-ID") && names.contains(&"X-Mailer") && names.contains(&"Thread-Index"), "{names:?}");
        assert!(!names.contains(&"Received"), "служебные Received не берём");
        let refs = m.headers.iter().find(|h| h.name == "References").unwrap();
        assert_eq!(refs.value, "<a@x.test> <c@x.test>", "перенесённая строка склеена");
        let subj = m.headers.iter().find(|h| h.name == "Subject").unwrap();
        assert_eq!(subj.decoded.as_deref(), Some("Отчёт"));
        assert!(!format!("{:?}", m.headers).contains("Секретный"), "тело письма в заголовки не попадает");
    }

    #[test]
    fn broken_message_is_kept() {
        let m = parse_mail(b"\xff\xfe not a mail", "fallback@local", false, "", false, 0);
        assert!(!m.id.is_empty());
    }
}
