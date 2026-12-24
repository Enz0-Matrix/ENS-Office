// SPDX-License-Identifier: AGPL-3.0-or-later
//! Импорт из Outlook (PST и OST, библиотека Microsoft `outlook-pst`). Файл только читается.
//! Каждое письмо собирается обратно в обычный вид (RFC 5322) и кладётся в «Архив» так же, как из mbox:
//! вложения, поиск и связи писем работают без отдельного кода.

use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;

use mail_builder::headers::address::Address as Addr;
use mail_builder::MessageBuilder;
use outlook_pst::ltp::prop_context::PropertyValue;
use outlook_pst::ltp::table_context::TableContext;
use outlook_pst::messaging::attachment::{AnsiAttachment, Attachment, AttachmentData, UnicodeAttachment};
use outlook_pst::messaging::message::{AnsiMessage, Message, UnicodeMessage};
use outlook_pst::messaging::store::{AnsiStore, EntryId, Store, UnicodeStore};
use outlook_pst::ndb::node_id::NodeId;
use outlook_pst::{AnsiPstFile, UnicodePstFile};

use crate::cache::sum;
use crate::import::{Count, BATCH, LIMIT};
use crate::parse_mail;

type Props = HashMap<u16, PropertyValue>;

/// Строки таблицы PST: номер строки и значения по кодам свойств.
fn rows(table: &Rc<dyn TableContext>) -> Vec<(u32, Props)> {
    let context = table.context();
    table
        .rows_matrix()
        .map(|row| {
            let mut props = Props::new();
            if let Ok(values) = row.columns(context) {
                for (column, value) in context.columns().iter().zip(values) {
                    if let Some(value) = value.and_then(|v| table.read_column(&v, column.prop_type()).ok()) {
                        props.insert(column.prop_id(), value);
                    }
                }
            }
            (u32::from(row.id()), props)
        })
        .collect()
}

/// Старые (ANSI) файлы хранят строки в кодовой странице Windows.
fn encoding(codepage: u32) -> &'static encoding_rs::Encoding {
    match codepage {
        65001 => encoding_rs::UTF_8,
        20866 => encoding_rs::KOI8_R,
        1250 => encoding_rs::WINDOWS_1250,
        1252 | 28591 => encoding_rs::WINDOWS_1252,
        _ => encoding_rs::WINDOWS_1251,
    }
}

fn text(value: Option<&PropertyValue>, codepage: u32) -> String {
    let s = match value {
        Some(PropertyValue::Unicode(v)) => v.to_string(),
        Some(PropertyValue::String8(v)) => encoding(codepage).decode(v.buffer()).0.into_owned(),
        Some(PropertyValue::Binary(v)) => encoding(codepage).decode(v.buffer()).0.into_owned(),
        _ => String::new(),
    };
    s.trim_end_matches('\0').to_string()
}

fn number(value: Option<&PropertyValue>) -> Option<i32> {
    match value {
        Some(PropertyValue::Integer32(v)) => Some(*v),
        Some(PropertyValue::Integer16(v)) => Some(i32::from(*v)),
        _ => None,
    }
}

/// FILETIME (сотни наносекунд с 1601 года) в секунды Unix.
fn time(value: Option<&PropertyValue>) -> Option<i64> {
    match value {
        Some(PropertyValue::Time(t)) if *t > 0 => Some(t / 10_000_000 - 11_644_473_600),
        _ => None,
    }
}

/// Заголовок из сохранённых транспортных заголовков письма (если Outlook их сохранил).
fn header(transport: &str, name: &str) -> Option<String> {
    let mut lines = transport.lines().peekable();
    while let Some(line) = lines.next() {
        if line.len() > name.len() && line.as_bytes()[name.len()] == b':' && line[..name.len()].eq_ignore_ascii_case(name) {
            let mut value = line[name.len() + 1..].trim().to_string();
            while let Some(next) = lines.peek().filter(|l| l.starts_with([' ', '\t'])) {
                value.push(' ');
                value.push_str(next.trim());
                lines.next();
            }
            return Some(value);
        }
    }
    None
}

fn ids(value: &str) -> Vec<String> {
    value.split(['<', '>', ' ', '\t', ',']).filter(|p| p.contains('@')).map(str::to_owned).collect()
}

struct File {
    name: String,
    data: Vec<u8>,
    mime: String,
}

/// Письмо в виде RFC 5322. `None`: это не письмо (контакт, встреча и прочее).
fn compose(message: &dyn Message, files: Vec<File>) -> Option<Vec<u8>> {
    let p = message.properties();
    let code = number(p.get(0x3FFD)).and_then(|c| u32::try_from(c).ok()).unwrap_or(1251);
    let get = |id: u16| text(p.get(id), code);
    let class = get(0x001A).to_uppercase();
    if !class.is_empty() && !class.starts_with("IPM.NOTE") && !class.starts_with("REPORT.") {
        return None;
    }
    let first = |ids: &[u16]| ids.iter().map(|&i| get(i)).find(|s| !s.is_empty()).unwrap_or_default();
    // Адрес Exchange вида /o=…/cn=… не годится, берём SMTP, если он есть.
    let address = |ids: &[u16]| ids.iter().map(|&i| get(i)).find(|s| s.contains('@')).unwrap_or_default();
    let from = (first(&[0x0C1A, 0x0042]), address(&[0x5D01, 0x0C1F, 0x5D02, 0x0065]));
    let (mut to, mut cc) = (Vec::new(), Vec::new());
    for (_, r) in message.recipient_table().map(rows).unwrap_or_default() {
        let name = text(r.get(&0x3001), code);
        let addr = [0x39FE, 0x3003].iter().map(|i| text(r.get(i), code)).find(|s| s.contains('@')).unwrap_or_default();
        let entry = Addr::new_address((!name.is_empty()).then_some(name), addr);
        match number(r.get(&0x0C15)) {
            Some(2) => cc.push(entry),
            Some(3) => {}
            _ => to.push(entry),
        }
    }
    let transport = get(0x007D);
    let mut subject = get(0x0037);
    // Служебная метка начала темы у Outlook: два управляющих знака.
    if subject.starts_with('\u{1}') {
        subject = subject.chars().skip(2).collect();
    }
    let mut b = MessageBuilder::new().from(Addr::new_address((!from.0.is_empty()).then_some(from.0), from.1)).subject(subject);
    if !to.is_empty() {
        b = b.to(Addr::new_list(to));
    }
    if !cc.is_empty() {
        b = b.cc(Addr::new_list(cc));
    }
    b = b.date(time(p.get(0x0E06)).or_else(|| time(p.get(0x0039))).unwrap_or(0));
    let mut message_id = header(&transport, "Message-ID").map(|v| ids(&v)).and_then(|l| l.into_iter().next()).or_else(|| ids(&get(0x1035)).into_iter().next());
    let replied = header(&transport, "In-Reply-To").map(|v| ids(&v)).filter(|l| !l.is_empty()).unwrap_or_else(|| ids(&get(0x1042)));
    let references = header(&transport, "References").map(|v| ids(&v)).filter(|l| !l.is_empty()).unwrap_or_else(|| ids(&get(0x1039)));
    let body = get(0x1000);
    let html = get(0x1013);
    if message_id.is_none() {
        let seed = format!("{}\n{}\n{body}\n{:?}", get(0x0037), from_line(p.get(0x0E06)), files.iter().map(|f| &f.name).collect::<Vec<_>>());
        message_id = Some(format!("pst-{:016x}@import", sum(&[seed.as_bytes()])));
    }
    if let Some(id) = message_id {
        b = b.message_id(id);
    }
    if let Some(irt) = replied.first() {
        b = b.in_reply_to(irt.clone());
    }
    if !references.is_empty() {
        b = b.references(references);
    }
    if !body.is_empty() || html.is_empty() {
        b = b.text_body(body);
    }
    if !html.is_empty() {
        b = b.html_body(html);
    }
    for f in files {
        b = b.attachment(f.mime, f.name, f.data);
    }
    b.write_to_vec().ok()
}

fn from_line(value: Option<&PropertyValue>) -> String {
    time(value).map(|t| t.to_string()).unwrap_or_default()
}

fn file_of(attachment: &dyn Attachment, code: u32) -> Option<File> {
    let p = attachment.properties();
    let Some(AttachmentData::Binary(data)) = attachment.data() else { return None };
    if data.buffer().len() > LIMIT {
        return None;
    }
    let name = [0x3707, 0x3704, 0x3001].iter().map(|&i| text(p.get(i), code)).find(|s| !s.is_empty()).unwrap_or_else(|| "вложение".into());
    let mime = Some(text(p.get(0x370E), code)).filter(|m| m.contains('/')).unwrap_or_else(|| "application/octet-stream".into());
    Some(File { name: crate::safe_file_name(&name), data: data.buffer().to_vec(), mime })
}

/// Обход дерева папок. Открытие писем и вложений зависит от вида файла, поэтому передаётся замыканием.
fn walk(store: &Rc<dyn Store>, entry: &EntryId, path: &str, depth: usize, open: &dyn Fn(&EntryId) -> Option<Vec<u8>>, count: &mut Count) -> Result<(), String> {
    let Ok(folder) = store.open_folder(entry) else {
        count.skipped += 1;
        return Ok(());
    };
    let child = |row: u32| store.properties().make_entry_id(NodeId::from(row)).ok();
    let mut batch = Vec::new();
    let before = count.imported;
    let flush = |batch: &mut Vec<(crate::Mail, Vec<u8>)>| -> Result<(), String> {
        if !batch.is_empty() {
            crate::cache::add_to_archive(path, batch)?;
            batch.clear();
        }
        Ok(())
    };
    for (row, _) in folder.contents_table().map(rows).unwrap_or_default() {
        let Some(raw) = child(row).and_then(|id| open(&id)) else {
            count.skipped += 1;
            continue;
        };
        let id = format!("pst-{:016x}", sum(&[&raw]));
        let mut mail = parse_mail(&raw, &id, false, "", false, 0);
        mail.uid = u32::from(!mail.attachments.is_empty());
        batch.push((mail, raw));
        count.imported += 1;
        if batch.len() >= BATCH {
            flush(&mut batch)?;
        }
    }
    flush(&mut batch)?;
    if count.imported > before {
        count.folders.push(path.to_owned());
    }
    if depth < 16 {
        for (row, props) in folder.hierarchy_table().map(rows).unwrap_or_default() {
            let name = text(props.get(&0x3001), 1251).replace('/', "-");
            if let Some(id) = child(row) {
                let sub = if path.is_empty() { name } else { format!("{path}/{name}") };
                walk(store, &id, &sub, depth + 1, open, count)?;
            }
        }
    }
    Ok(())
}

/// Прочитать письмо с вложениями; одинаково для обоих видов файла, различаются только типы библиотеки.
macro_rules! reader {
    ($store:ident, $message:ident, $attachment:ident, $count_lost:expr) => {
        |id: &EntryId| -> Option<Vec<u8>> {
            let message = $message::read($store.clone(), id, None).ok()?;
            let code = number(message.properties().get(0x3FFD)).and_then(|c| u32::try_from(c).ok()).unwrap_or(1251);
            let mut files = Vec::new();
            if let Some(table) = message.attachment_table() {
                for (row, _) in rows(table) {
                    let file = $attachment::read(message.clone(), NodeId::from(row), None).ok().and_then(|a| file_of(a.as_ref(), code));
                    match file {
                        Some(f) => files.push(f),
                        None => $count_lost.set($count_lost.get() + 1),
                    }
                }
            }
            compose(message.as_ref(), files)
        }
    };
}

/// Импорт PST или OST в «Архив». Возвращает число писем, пропущенных записей и вложений, папки.
pub fn import_pst(path: &Path) -> Result<(Count, usize), String> {
    let fail = |e: std::io::Error| format!("не удалось открыть файл Outlook: {e}");
    let mut count = Count::default();
    // Вложенные письма и ссылки на файлы библиотека как байты не отдаёт: считаем и сообщаем.
    let lost = std::cell::Cell::new(0usize);
    let name = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Outlook".into());
    if let Ok(pst) = UnicodePstFile::open(path) {
        let unicode = UnicodeStore::read(Rc::new(pst)).map_err(fail)?;
        let store: Rc<dyn Store> = unicode.clone();
        let root = store.properties().ipm_sub_tree_entry_id().map_err(fail)?;
        walk(&store, &root, &name, 0, &reader!(unicode, UnicodeMessage, UnicodeAttachment, lost), &mut count)?;
    } else {
        let ansi = AnsiStore::read(Rc::new(AnsiPstFile::open(path).map_err(fail)?)).map_err(fail)?;
        let store: Rc<dyn Store> = ansi.clone();
        let root = store.properties().ipm_sub_tree_entry_id().map_err(fail)?;
        walk(&store, &root, &name, 0, &reader!(ansi, AnsiMessage, AnsiAttachment, lost), &mut count)?;
    }
    Ok((count, lost.get()))
}
