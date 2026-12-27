// SPDX-License-Identifier: AGPL-3.0-or-later
//! CardDAV (RFC 6352): только чтение адресной книги. Из запросов есть лишь PROPFIND и REPORT: изменить что-либо
//! на сервере эта программа не может. Пароль (Basic) уходит только по HTTPS (без шифрования лишь на этот компьютер)
//! и только на тот сервер, адрес которого указал пользователь: чужие перенаправления и ссылки отвергаются.
//! HTTP свой и маленький, на том же TLS, что и почта: новых сетевых зависимостей нет.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

use base64::Engine;
use serde::Serialize;

const DAV: &str = "DAV:";
const CARD: &str = "urn:ietf:params:xml:ns:carddav";
/// Больше этого ответ сервера не читаем.
const LIMIT: u64 = 50 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct Book {
    pub name: String,
    /// Карточки как прислал сервер; разбирает их интерфейс (тот же разбор, что у файлов .vcf).
    pub vcards: Vec<String>,
}

struct Server {
    tls: bool,
    host: String,
    port: u16,
    auth: String,
}

/// Адрес на части: (шифрование, сервер, порт, путь).
fn split_url(url: &str) -> Result<(bool, String, u16, String), String> {
    let url = url.trim();
    if url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("в адресе не должно быть пробелов".into());
    }
    let (tls, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else if url.contains("://") {
        return Err("адрес должен начинаться с https://".into());
    } else {
        (true, url)
    };
    let (authority, path) = rest.find('/').map_or((rest, "/"), |i| rest.split_at(i));
    if authority.contains('@') {
        return Err("имя и пароль вводятся отдельно, а не в адресе".into());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !p.contains(']') => (h, p.parse().map_err(|_| "неверный порт в адресе")?),
        _ => (authority, if tls { 443 } else { 80 }),
    };
    let host = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if host.is_empty() {
        return Err("не указан сервер".into());
    }
    if !tls && !matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1") {
        return Err("без шифрования можно только на этом компьютере: укажите https://".into());
    }
    Ok((tls, host, port, path.to_string()))
}

struct Reply {
    status: u16,
    location: Option<String>,
    body: Vec<u8>,
}

fn read_reply(r: &mut impl BufRead) -> Result<Reply, String> {
    let io = |e: std::io::Error| format!("ошибка чтения ответа сервера: {e}");
    let line = |r: &mut dyn BufRead| -> Result<String, String> {
        let mut s = String::new();
        if r.take(16 * 1024).read_line(&mut s).map_err(io)? == 0 {
            return Err("сервер закрыл соединение".into());
        }
        Ok(s.trim_end().to_string())
    };
    let (mut status, mut location, mut length, mut chunked);
    loop {
        status = line(r)?.split_whitespace().nth(1).and_then(|s| s.parse::<u16>().ok()).ok_or("это не веб-сервер")?;
        (location, length, chunked) = (None, None, false);
        for _ in 0..200 {
            let h = line(r)?;
            if h.is_empty() {
                break;
            }
            let Some((name, value)) = h.split_once(':') else { continue };
            match name.to_ascii_lowercase().as_str() {
                "location" => location = Some(value.trim().to_string()),
                "content-length" => length = value.trim().parse::<u64>().ok(),
                "transfer-encoding" => chunked = value.to_ascii_lowercase().contains("chunked"),
                _ => {}
            }
        }
        if status >= 200 {
            break;
        }
    }
    let too_big = || "ответ сервера слишком большой".to_string();
    let mut body = Vec::new();
    if chunked {
        loop {
            let size = u64::from_str_radix(line(r)?.split(';').next().unwrap_or("").trim(), 16).map_err(|_| "сервер прислал испорченный ответ")?;
            if size == 0 {
                break;
            }
            if size > LIMIT || body.len() as u64 + size > LIMIT {
                return Err(too_big());
            }
            let mut part = vec![0; size as usize];
            r.read_exact(&mut part).map_err(io)?;
            body.extend(part);
            line(r)?;
        }
    } else if let Some(n) = length {
        if n > LIMIT {
            return Err(too_big());
        }
        body = vec![0; n as usize];
        r.read_exact(&mut body).map_err(io)?;
    } else {
        r.take(LIMIT + 1).read_to_end(&mut body).map_err(io)?;
        if body.len() as u64 > LIMIT {
            return Err(too_big());
        }
    }
    Ok(Reply { status, location, body })
}

/// Только читающие запросы: других в этом перечне нет намеренно.
#[derive(Clone, Copy)]
enum Method {
    Propfind,
    Report,
}

impl Server {
    /// Путь на этом же сервере; ссылка на другой сервер это ошибка, пароль туда не уходит.
    fn local(&self, href: &str) -> Result<String, String> {
        if href.starts_with('/') && !href.starts_with("//") && !href.chars().any(|c| c.is_control() || c == ' ') {
            return Ok(href.to_string());
        }
        let (tls, host, port, path) = split_url(href).ok().filter(|_| href.contains("://")).ok_or("сервер прислал непонятную ссылку")?;
        if (tls, &host, port) != (self.tls, &self.host, self.port) {
            return Err(format!("сервер отсылает на другой адрес ({host}:{port}): если он ваш, укажите его в настройках"));
        }
        Ok(path)
    }

    fn send(&self, method: Method, path: &str, depth: u8, body: &str) -> Result<Reply, String> {
        let tcp = TcpStream::connect((self.host.as_str(), self.port)).map_err(|e| format!("нет соединения с {}:{}: {e}", self.host, self.port))?;
        tcp.set_read_timeout(Some(Duration::from_secs(60))).ok();
        tcp.set_write_timeout(Some(Duration::from_secs(60))).ok();
        let mut stream: Box<dyn crate::Stream> = if self.tls { Box::new(crate::tls(tcp, &self.host)?) } else { Box::new(tcp) };
        let name = match method {
            Method::Propfind => "PROPFIND",
            Method::Report => "REPORT",
        };
        let host = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        let req = format!(
            "{name} {path} HTTP/1.1\r\nHost: {host}:{}\r\nAuthorization: Basic {}\r\nUser-Agent: ENS-Dialog\r\nDepth: {depth}\r\nContent-Type: application/xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            self.port,
            self.auth,
            body.len()
        );
        stream.write_all(req.as_bytes()).and_then(|()| stream.flush()).map_err(|e| format!("ошибка записи: {e}"))?;
        read_reply(&mut BufReader::new(stream))
    }

    /// Запрос с переходом по перенаправлениям на этом же сервере. Ответ 207 возвращается текстом.
    fn dav(&self, method: Method, path: &str, depth: u8, body: &str) -> Result<(String, String), String> {
        let mut path = path.to_string();
        for _ in 0..5 {
            let r = self.send(method, &path, depth, body)?;
            match r.status {
                207 => return Ok((path, String::from_utf8_lossy(&r.body).into_owned())),
                301 | 302 | 307 | 308 => path = self.local(&r.location.ok_or("перенаправление без адреса")?)?,
                401 => return Err("вход не выполнен: неверное имя или пароль".into()),
                403 => return Err("сервер запретил чтение этой адресной книги".into()),
                404 => return Err("по этому адресу ничего нет".into()),
                n => return Err(format!("сервер ответил {n}: это точно адрес CardDAV?")),
            }
        }
        Err("слишком много перенаправлений".into())
    }
}

fn propfind(props: &str) -> String {
    format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:carddav\"><d:prop>{props}</d:prop></d:propfind>")
}

fn parse(xml: &str) -> Result<roxmltree::Document<'_>, String> {
    // roxmltree не разбирает DTD: подстановок сущностей из чужого ответа нет.
    roxmltree::Document::parse(xml).map_err(|e| format!("сервер прислал испорченный ответ: {e}"))
}

/// Ссылка внутри свойства (`<prop><X><href>…`).
fn href_of(doc: &roxmltree::Document, ns: &str, prop: &str) -> Option<String> {
    doc.descendants().find(|n| n.has_tag_name((ns, prop)))?.children().find(|n| n.has_tag_name((DAV, "href")))?.text().map(|s| s.trim().to_string())
}

/// Адресные книги в ответе: (ссылка, название).
fn books(doc: &roxmltree::Document) -> Vec<(String, String)> {
    doc.descendants()
        .filter(|n| n.has_tag_name((DAV, "response")))
        .filter(|r| r.descendants().any(|n| n.has_tag_name((CARD, "addressbook")) && n.parent().is_some_and(|p| p.has_tag_name((DAV, "resourcetype")))))
        .filter_map(|r| {
            let href = r.children().find(|n| n.has_tag_name((DAV, "href")))?.text()?.trim().to_string();
            let name = r.descendants().find(|n| n.has_tag_name((DAV, "displayname"))).and_then(|n| n.text()).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Адресная книга").to_string();
            Some((href, name))
        })
        .collect()
}

/// Все карточки всех адресных книг пользователя. `url`: сервер, его папка DAV или сама книга.
pub fn carddav_fetch(url: &str, user: &str, pass: &str) -> Result<Vec<Book>, String> {
    let (tls, host, port, path) = split_url(url)?;
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}"));
    let s = Server { tls, host, port, auth };
    let ask = propfind("<d:resourcetype/><d:displayname/><d:current-user-principal/>");
    let first = s.dav(Method::Propfind, &path, 0, &ask);
    // Указан только сервер: ищем по RFC 6764.
    let (at, xml) = match first {
        Err(e) if path == "/" && !e.starts_with("вход") => s.dav(Method::Propfind, "/.well-known/carddav", 0, &ask).map_err(|_| e)?,
        other => other?,
    };
    let doc = parse(&xml)?;
    let mut list = books(&doc);
    if list.is_empty() {
        let principal = href_of(&doc, DAV, "current-user-principal").map(|h| s.local(&h)).transpose()?.unwrap_or(at);
        let (_, xml) = s.dav(Method::Propfind, &principal, 0, &propfind("<c:addressbook-home-set/>"))?;
        let home = href_of(&parse(&xml)?, CARD, "addressbook-home-set").ok_or("сервер не сообщил, где лежат адресные книги: укажите адрес самой книги")?;
        let (_, xml) = s.dav(Method::Propfind, &s.local(&home)?, 1, &propfind("<d:resourcetype/><d:displayname/>"))?;
        list = books(&parse(&xml)?);
    }
    if list.is_empty() {
        return Err("на сервере не найдено ни одной адресной книги".into());
    }
    let query = "<?xml version=\"1.0\" encoding=\"utf-8\"?><c:addressbook-query xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:carddav\"><d:prop><d:getetag/><c:address-data/></d:prop><c:filter><c:prop-filter name=\"FN\"/></c:filter></c:addressbook-query>";
    list.into_iter()
        .map(|(href, name)| {
            let (_, xml) = s.dav(Method::Report, &s.local(&href)?, 1, query)?;
            let vcards = parse(&xml)?.descendants().filter(|n| n.has_tag_name((CARD, "address-data"))).filter_map(|n| n.text().map(String::from)).collect();
            Ok(Book { name, vcards })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_stays_with_the_named_server() {
        assert!(split_url("http://dav.example.test/").unwrap_err().contains("https"));
        assert!(split_url("ftp://x").is_err());
        assert!(split_url("https://me:pw@dav.example.test/").is_err());
        assert!(split_url("https://dav.example.test/a\r\nX: y").is_err());
        assert_eq!(split_url("dav.example.test").unwrap(), (true, "dav.example.test".into(), 443, "/".into()));
        let s = Server { tls: true, host: "dav.example.test".into(), port: 443, auth: String::new() };
        assert_eq!(s.local("/books/me/").unwrap(), "/books/me/");
        assert_eq!(s.local("https://DAV.example.test/x").unwrap(), "/x");
        assert!(s.local("https://evil.example.test/x").is_err());
        assert!(s.local("http://localhost/x").is_err());
        assert!(s.local("//evil.example.test/x").is_err());
        assert!(s.local("books/").is_err());
    }

    #[test]
    fn replies_are_read_whole_and_limited() {
        let chunked = b"HTTP/1.1 207 Multi-Status\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n";
        assert_eq!(read_reply(&mut &chunked[..]).unwrap().body, b"abcde");
        let huge = b"HTTP/1.1 207 X\r\nContent-Length: 999999999999\r\n\r\n";
        assert!(read_reply(&mut &huge[..]).is_err());
        let cut = b"HTTP/1.1 207 X\r\nContent-Length: 10\r\n\r\nab";
        assert!(read_reply(&mut &cut[..]).is_err());
    }
}
