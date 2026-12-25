// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: сводные таблицы переносятся из файла в файл: XML сводной и её кэша хранится
//! почти как есть, место таблицы и диапазон источника — отдельно (двигаются вместе с ячейками).

use std::collections::HashMap;
use std::io::{BufReader, Read, Seek};

use ironcalc_base::expressions::utils::parse_reference_a1;
use ironcalc_base::types::{Pivot, PivotCache, Styles, Worksheet};

use super::xml::XmlNode;
use crate::pivot_xml::{remove_attributes_ending, remove_element, remove_root_attribute};

const RELATIONS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// Связи части: `Id` → (тип, путь в архиве).
fn rels<R: Read + Seek>(
    archive: &mut zip::ZipArchive<R>,
    part: &str,
) -> HashMap<String, (String, String)> {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    let mut out = HashMap::new();
    let Ok(f) = archive.by_name(&format!("{dir}/_rels/{file}.rels")) else {
        return out;
    };
    let Ok(doc) = XmlNode::parse(BufReader::new(f)) else {
        return out;
    };
    for n in doc.descendants().filter(|n| n.has_tag_name("Relationship")) {
        if let (Some(id), Some(kind), Some(target)) = (
            n.attribute("Id"),
            n.attribute("Type"),
            n.attribute("Target"),
        ) {
            out.insert(id.to_string(), (kind.to_string(), resolve(dir, target)));
        }
    }
    out
}

fn resolve(dir: &str, target: &str) -> String {
    if let Some(absolute) = target.strip_prefix('/') {
        return absolute.to_string();
    }
    let mut path: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for p in target.split('/') {
        match p {
            ".." => {
                path.pop();
            }
            "." | "" => {}
            other => path.push(other),
        }
    }
    path.join("/")
}

fn read<R: Read + Seek>(archive: &mut zip::ZipArchive<R>, path: &str) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    archive.by_name(path).ok()?.read_to_end(&mut data).ok()?;
    Some(data)
}

fn area(reference: &str) -> Option<[i32; 4]> {
    let (a, b) = reference.split_once(':').unwrap_or((reference, reference));
    let a = parse_reference_a1(&a.replace('$', ""))?;
    let b = parse_reference_a1(&b.replace('$', ""))?;
    Some([a.row, a.column, b.row, b.column])
}

/// Пользовательские числовые форматы файла, на которые ссылается XML.
fn used_formats(xml: &str, styles: &Styles) -> Vec<(i32, String)> {
    styles
        .num_fmts
        .iter()
        .filter(|f| f.num_fmt_id >= 164 && xml.contains(&format!("numFmtId=\"{}\"", f.num_fmt_id)))
        .map(|f| (f.num_fmt_id, f.format_code.clone()))
        .collect()
}

/// XML без ссылок на оформление из `styles.xml` файла: при сохранении стили пишутся заново,
/// а видимое оформление и так лежит в самих ячейках.
fn without_styles(mut xml: String) -> String {
    for tag in ["formats", "conditionalFormats", "chartFormats"] {
        xml = remove_element(&xml, tag);
    }
    remove_attributes_ending(&xml, "DxfId")
}

fn load_cache<R: Read + Seek>(
    archive: &mut zip::ZipArchive<R>,
    path: &str,
    cache_id: u32,
    sheets: &[Worksheet],
    styles: &Styles,
) -> Option<PivotCache> {
    let xml = String::from_utf8(read(archive, path)?).ok()?;
    if !xml.contains("<pivotCacheDefinition") {
        return None; // с префиксом пространства имён: переписать такой XML не умеем
    }
    let root = XmlNode::parse(xml.as_bytes()).ok()?;
    let source = root.children().find(|n| n.has_tag_name("cacheSource"))?;
    // Только источник на листах этой книги: внешние подключения не переносятся.
    if source.attribute("type") != Some("worksheet") {
        return None;
    }
    let range = source
        .children()
        .find(|n| n.has_tag_name("worksheetSource"))?;
    if range.attribute_ns(RELATIONS, "id").is_some() {
        return None; // другая книга
    }
    let source_sheet = range
        .attribute("sheet")
        .and_then(|name| sheets.iter().find(|s| s.name.eq_ignore_ascii_case(name)))
        .map(|s| s.sheet_id);
    let source_area = range.attribute("ref").and_then(area);
    let records = rels(archive, path)
        .values()
        .find(|(kind, _)| kind.ends_with("/pivotCacheRecords"))
        .map(|(_, p)| p.clone());
    let records = match records {
        Some(p) => read(archive, &p)?,
        None => Vec::new(),
    };
    let definition = without_styles(remove_root_attribute(&xml, "pivotCacheDefinition", "r:id"));
    Some(PivotCache {
        cache_id,
        num_fmts: used_formats(&definition, styles),
        definition,
        records,
        source_sheet,
        source_area,
    })
}

/// Читает сводные в листы и возвращает их кэши; второе значение — прочитано всё, что есть в файле.
pub(super) fn load_pivots<R: Read + Seek>(
    archive: &mut zip::ZipArchive<R>,
    sheets: &mut [Worksheet],
    styles: &Styles,
) -> (Vec<PivotCache>, bool) {
    let names: Vec<String> = archive.file_names().map(str::to_string).collect();
    let tables = names
        .iter()
        .filter(|n| {
            n.to_ascii_lowercase().starts_with("xl/pivottables/")
                && n.ends_with(".xml")
                && !n.contains("_rels")
        })
        .count();
    let definitions = names
        .iter()
        .filter(|n| {
            n.to_ascii_lowercase()
                .starts_with("xl/pivotcache/pivotcachedefinition")
        })
        .count();
    if tables + definitions == 0 {
        return (Vec::new(), true);
    }
    let Some(book) = read(archive, "xl/workbook.xml")
        .and_then(|b| String::from_utf8(b).ok())
        .and_then(|x| XmlNode::parse(x.as_bytes()).ok())
    else {
        return (Vec::new(), false);
    };
    let book_rels = rels(archive, "xl/workbook.xml");
    // Пути кэшей по порядку `<pivotCaches>`; `r:id` — атрибут с локальным именем `id`.
    let mut caches = Vec::new();
    let mut by_path = HashMap::new();
    for n in book.descendants().filter(|n| n.has_tag_name("pivotCache")) {
        let (Some(id), Some(rid)) = (
            n.attribute("cacheId").and_then(|v| v.parse::<u32>().ok()),
            n.attribute_ns(RELATIONS, "id"),
        ) else {
            continue;
        };
        let Some((_, path)) = book_rels.get(rid) else {
            continue;
        };
        if let Some(cache) = load_cache(archive, path, id, sheets, styles) {
            by_path.insert(path.clone(), id);
            caches.push(cache);
        }
    }
    let mut loaded = 0;
    for n in book.descendants().filter(|n| n.has_tag_name("sheet")) {
        let (Some(name), Some(rid)) = (n.attribute("name"), n.attribute_ns(RELATIONS, "id")) else {
            continue;
        };
        let Some((_, sheet_path)) = book_rels.get(rid) else {
            continue;
        };
        let Some(sheet) = sheets.iter_mut().find(|s| s.name == name) else {
            continue;
        };
        let mut parts: Vec<String> = rels(archive, sheet_path)
            .into_values()
            .filter(|(kind, _)| kind.ends_with("/pivotTable"))
            .map(|(_, p)| p)
            .collect();
        parts.sort();
        for path in parts {
            let Some(cache_id) = rels(archive, &path)
                .values()
                .find(|(kind, _)| kind.ends_with("/pivotCacheDefinition"))
                .and_then(|(_, p)| by_path.get(p))
                .copied()
            else {
                continue;
            };
            let Some(xml) = read(archive, &path).and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            if !xml.contains("<pivotTableDefinition") {
                continue;
            }
            let Some(location) = XmlNode::parse(xml.as_bytes()).ok().and_then(|r| {
                r.children()
                    .find(|n| n.has_tag_name("location"))?
                    .attribute("ref")
                    .and_then(area)
            }) else {
                continue;
            };
            let xml = without_styles(xml);
            sheet.ens_pivots.push(Pivot {
                cache_id,
                num_fmts: used_formats(&xml, styles),
                xml,
                location,
            });
            loaded += 1;
        }
    }
    let complete = loaded == tables && caches.len() == definitions;
    (caches, complete)
}
