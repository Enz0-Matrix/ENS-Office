// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: запись сводных таблиц, прочитанных из файла (см. `import/pivots.rs`).

use std::io::{Seek, Write};

use ironcalc_base::expressions::utils::number_to_column;
use ironcalc_base::types::{Cell, Pivot, PivotCache, Workbook, Worksheet};

use super::escape::escape_xml;
use super::xml_constants::XML_DECLARATION;
use crate::error::XlsxError;
use crate::pivot_xml::set_attribute;

const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/// Что из сводных пишется: кэши (номер части — место в списке + 1) и таблицы по листам.
pub(crate) struct Plan<'a> {
    pub caches: Vec<&'a PivotCache>,
    /// `(таблица, номер кэша)`; номер части таблицы — место в списке + 1.
    pub tables: Vec<(&'a Pivot, usize)>,
    /// Номера таблиц каждого листа.
    pub sheets: Vec<Vec<usize>>,
}

/// Стёртая пользователем сводная не пишется: иначе Excel построил бы её заново.
fn is_on_sheet(worksheet: &Worksheet, pivot: &Pivot) -> bool {
    let [r1, c1, r2, c2] = pivot.location;
    (r1..=r2).any(|r| {
        (c1..=c2).any(|c| {
            worksheet
                .cell(r, c)
                .is_some_and(|cell| !matches!(cell.as_ref(), Cell::EmptyCell { .. }))
        })
    })
}

pub(crate) fn plan(workbook: &Workbook) -> Plan<'_> {
    let mut plan = Plan {
        caches: Vec::new(),
        tables: Vec::new(),
        sheets: Vec::new(),
    };
    for worksheet in super::real_sheets(workbook) {
        let mut numbers = Vec::new();
        for pivot in &worksheet.ens_pivots {
            let Some(cache) = workbook
                .ens_pivot_caches
                .iter()
                .find(|c| c.cache_id == pivot.cache_id)
            else {
                continue;
            };
            if !is_on_sheet(worksheet, pivot) {
                continue;
            }
            let n = match plan
                .caches
                .iter()
                .position(|c| c.cache_id == cache.cache_id)
            {
                Some(i) => i + 1,
                None => {
                    plan.caches.push(cache);
                    plan.caches.len()
                }
            };
            plan.tables.push((pivot, n));
            numbers.push(plan.tables.len());
        }
        plan.sheets.push(numbers);
    }
    plan
}

impl Plan<'_> {
    pub fn content_types(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut add = |path: String, kind: &str| {
            out.push(format!(
                r#"<Override PartName="/xl/{path}" ContentType="{TYPE}.{kind}+xml"/>"#
            ))
        };
        for (i, cache) in self.caches.iter().enumerate() {
            let n = i + 1;
            add(
                format!("pivotCache/pivotCacheDefinition{n}.xml"),
                "pivotCacheDefinition",
            );
            if !cache.records.is_empty() {
                add(
                    format!("pivotCache/pivotCacheRecords{n}.xml"),
                    "pivotCacheRecords",
                );
            }
        }
        for n in 1..=self.tables.len() {
            add(format!("pivotTables/pivotTable{n}.xml"), "pivotTable");
        }
        out
    }

    pub fn workbook_rels(&self) -> String {
        (1..=self.caches.len())
            .map(|n| format!("<Relationship Id=\"rIdPivotCache{n}\" Type=\"{REL}/pivotCacheDefinition\" Target=\"pivotCache/pivotCacheDefinition{n}.xml\"/>"))
            .collect()
    }

    /// `<pivotCaches>` для `workbook.xml`.
    pub fn workbook_caches(&self) -> String {
        if self.caches.is_empty() {
            return String::new();
        }
        let items: String = self
            .caches
            .iter()
            .enumerate()
            .map(|(i, c)| {
                format!(
                    "<pivotCache cacheId=\"{}\" r:id=\"rIdPivotCache{}\"/>",
                    c.cache_id,
                    i + 1
                )
            })
            .collect();
        format!("<pivotCaches>{items}</pivotCaches>")
    }
}

pub(crate) fn sheet_rels(numbers: &[usize]) -> Vec<String> {
    numbers
        .iter()
        .map(|n| format!("<Relationship Id=\"rIdPivot{n}\" Type=\"{REL}/pivotTable\" Target=\"../pivotTables/pivotTable{n}.xml\"/>"))
        .collect()
}

fn reference([r1, c1, r2, c2]: [i32; 4]) -> Option<String> {
    Some(format!(
        "{}{r1}:{}{r2}",
        number_to_column(c1)?,
        number_to_column(c2)?
    ))
}

/// Номера форматов файла → номера в новом `styles.xml` (нет такого формата — «Общий»).
fn with_formats(mut xml: String, formats: &[(i32, String)], workbook: &Workbook) -> String {
    for (old, code) in formats {
        let new = workbook
            .styles
            .num_fmts
            .iter()
            .find(|f| &f.format_code == code)
            .map_or(0, |f| f.num_fmt_id);
        // Через метку, чтобы новый номер не попал под следующую замену.
        xml = xml.replace(
            &format!("numFmtId=\"{old}\""),
            &format!("numFmtId=\"\u{1}{new}\""),
        );
    }
    xml.replace('\u{1}', "")
}

fn definition(cache: &PivotCache, workbook: &Workbook) -> String {
    let mut xml = cache.definition.clone();
    let sheet = cache.source_sheet.and_then(|id| {
        super::real_sheets(workbook)
            .iter()
            .find(|s| s.sheet_id == id)
    });
    let mut alive = false;
    if let Some(sheet) = sheet {
        xml = set_attribute(&xml, "worksheetSource", "sheet", &escape_xml(&sheet.name));
        if let Some(r) = cache.source_area.and_then(reference) {
            xml = set_attribute(&xml, "worksheetSource", "ref", &r);
            alive = true;
        }
    }
    // Источник по имени (таблица или определённое имя).
    alive = alive
        || workbook
            .tables
            .keys()
            .map(String::as_str)
            .chain(workbook.defined_names.iter().map(|d| d.name.as_str()))
            .any(|name| xml.contains(&format!("<worksheetSource name=\"{}\"", escape_xml(name))));
    // Значения в кэше могли устареть: Excel пересчитает сводную при открытии.
    if alive {
        xml = set_attribute(&xml, "pivotCacheDefinition", "refreshOnLoad", "1");
    }
    if !cache.records.is_empty() {
        if !xml.contains("xmlns:r=") {
            xml = set_attribute(&xml, "pivotCacheDefinition", "xmlns:r", REL);
        }
        xml = set_attribute(&xml, "pivotCacheDefinition", "r:id", "rId1");
    }
    with_formats(xml, &cache.num_fmts, workbook)
}

fn relationship(kind: &str, target: &str) -> String {
    format!("{XML_DECLARATION}\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/{kind}\" Target=\"{target}\"/></Relationships>")
}

pub(crate) fn write<W: Write + Seek>(
    zip: &mut zip::ZipWriter<W>,
    plan: &Plan<'_>,
    workbook: &Workbook,
) -> Result<(), XlsxError> {
    let options = zip::write::FileOptions::default();
    let mut put = |path: String, data: &[u8]| -> Result<(), XlsxError> {
        zip.start_file(path, options)?;
        zip.write_all(data)?;
        Ok(())
    };
    for (i, cache) in plan.caches.iter().enumerate() {
        let n = i + 1;
        put(
            format!("xl/pivotCache/pivotCacheDefinition{n}.xml"),
            definition(cache, workbook).as_bytes(),
        )?;
        if !cache.records.is_empty() {
            put(
                format!("xl/pivotCache/pivotCacheRecords{n}.xml"),
                &cache.records,
            )?;
            put(
                format!("xl/pivotCache/_rels/pivotCacheDefinition{n}.xml.rels"),
                relationship("pivotCacheRecords", &format!("pivotCacheRecords{n}.xml")).as_bytes(),
            )?;
        }
    }
    for (i, (pivot, cache)) in plan.tables.iter().enumerate() {
        let n = i + 1;
        let mut xml = pivot.xml.clone();
        if let Some(r) = reference(pivot.location) {
            xml = set_attribute(&xml, "location", "ref", &r);
        }
        put(
            format!("xl/pivotTables/pivotTable{n}.xml"),
            with_formats(xml, &pivot.num_fmts, workbook).as_bytes(),
        )?;
        put(
            format!("xl/pivotTables/_rels/pivotTable{n}.xml.rels"),
            relationship(
                "pivotCacheDefinition",
                &format!("../pivotCache/pivotCacheDefinition{cache}.xml"),
            )
            .as_bytes(),
        )?;
    }
    Ok(())
}
