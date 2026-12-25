// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: точечные правки XML сводных таблиц, не трогающие остальное содержимое.

/// Открывающий тег `<name …>` первого такого элемента: (начало, позиция за `>`).
fn open_tag(xml: &str, name: &str) -> Option<(usize, usize)> {
    let pattern = format!("<{name}");
    let mut from = 0;
    loop {
        let start = from + xml.get(from..)?.find(&pattern)?;
        let after = start + pattern.len();
        if !matches!(
            xml.as_bytes().get(after),
            Some(b' ' | b'>' | b'/' | b'\n' | b'\r' | b'\t')
        ) {
            from = after;
            continue;
        }
        let mut quote = None;
        for (i, b) in xml.bytes().enumerate().skip(after) {
            match quote {
                Some(q) if b == q => quote = None,
                Some(_) => {}
                None if b == b'"' || b == b'\'' => quote = Some(b),
                None if b == b'>' => return Some((start, i + 1)),
                None => {}
            }
        }
        return None;
    }
}

/// Значение атрибута внутри тега: (начало ` name="…"`, начало значения, конец значения).
fn attribute_span(tag: &str, name: &str) -> Option<(usize, usize, usize)> {
    let mut from = 0;
    loop {
        let at = from + tag.get(from..)?.find(&format!("{name}=\""))?;
        let value = at + name.len() + 2;
        if at > 0 && tag.as_bytes()[at - 1].is_ascii_whitespace() {
            let end = value + tag.get(value..)?.find('"')?;
            return Some((at - 1, value, end));
        }
        from = value;
    }
}

/// Задаёт атрибут первого элемента `element` (значение уже экранировано).
pub(crate) fn set_attribute(xml: &str, element: &str, name: &str, value: &str) -> String {
    let Some((start, end)) = open_tag(xml, element) else {
        return xml.to_string();
    };
    let tag = &xml[start..end];
    let mut out = xml.to_string();
    match attribute_span(tag, name) {
        Some((_, from, to)) => out.replace_range(start + from..start + to, value),
        None => out.insert_str(start + 1 + element.len(), &format!(" {name}=\"{value}\"")),
    }
    out
}

pub(crate) fn remove_root_attribute(xml: &str, element: &str, name: &str) -> String {
    let Some((start, end)) = open_tag(xml, element) else {
        return xml.to_string();
    };
    let mut out = xml.to_string();
    if let Some((from, _, to)) = attribute_span(&xml[start..end], name) {
        out.replace_range(start + from..start + to + 1, "");
    }
    out
}

/// Убирает все элементы `name` вместе с содержимым (вложенных одноимённых не бывает).
pub(crate) fn remove_element(xml: &str, name: &str) -> String {
    let mut out = xml.to_string();
    while let Some((start, end)) = open_tag(&out, name) {
        let close = format!("</{name}>");
        let stop = if out[..end].ends_with("/>") {
            end
        } else {
            match out[end..].find(&close) {
                Some(i) => end + i + close.len(),
                None => break,
            }
        };
        out.replace_range(start..stop, "");
    }
    out
}

/// Убирает атрибуты, имя которых кончается на `suffix` (без учёта регистра первой буквы).
pub(crate) fn remove_attributes_ending(xml: &str, suffix: &str) -> String {
    let mut out = xml.to_string();
    let lower = suffix[..1].to_ascii_lowercase() + &suffix[1..];
    for pattern in [format!("{suffix}=\""), format!("{lower}=\"")] {
        while let Some(at) = out.find(&pattern) {
            let value = at + pattern.len();
            let (Some(from), Some(len)) = (
                out[..at].rfind(|c: char| c.is_ascii_whitespace()),
                out[value..].find('"'),
            ) else {
                break;
            };
            out.replace_range(from..value + len + 1, "");
        }
    }
    out
}
