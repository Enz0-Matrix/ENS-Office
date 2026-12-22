// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: «открыть → сохранить → открыть» без потерь: макросы .xlsm, codeName,
//! цвет ярлыка; список того, что сохранить нельзя.

use std::io::Read;

use crate::export::save_to_xlsx;
use crate::import::{load_from_xlsx, lost_features_of};
use ironcalc_base::types::Color;

fn part(name: &str, path: &str) -> Vec<u8> {
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut v = Vec::new();
    zip.by_name(path).unwrap().read_to_end(&mut v).unwrap();
    v
}

#[test]
fn test_ens_xlsm_macros_round_trip() {
    let src = "tests/ens/macros.xlsm";
    let model = load_from_xlsx(src, "ru", "UTC", "ru").unwrap();
    assert_eq!(model.workbook.ens_vba_parts.len(), 1);
    assert_eq!(model.workbook.ens_code_name, "ЭтаКнига");
    assert_eq!(model.workbook.worksheets[0].ens_code_name, "Sheet1");
    let out = "temp_ens_macros.xlsm";
    save_to_xlsx(&model, out).unwrap();
    let vba = part(out, "xl/vbaProject.bin");
    let ct = String::from_utf8(part(out, "[Content_Types].xml")).unwrap();
    let rels = String::from_utf8(part(out, "xl/_rels/workbook.xml.rels")).unwrap();
    let wb = String::from_utf8(part(out, "xl/workbook.xml")).unwrap();
    let back = load_from_xlsx(out, "ru", "UTC", "ru").unwrap();
    std::fs::remove_file(out).unwrap();
    assert_eq!(vba, part(src, "xl/vbaProject.bin"), "макросы изменились");
    assert!(ct.contains("macroEnabled.main+xml"), "{ct}");
    assert!(
        ct.contains(
            r#"PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject""#
        ),
        "{ct}"
    );
    assert!(
        rels.contains(r#"relationships/vbaProject" Target="vbaProject.bin""#),
        "{rels}"
    );
    assert!(wb.contains(r#"<workbookPr codeName="ЭтаКнига"/>"#), "{wb}");
    assert_eq!(back.workbook.ens_vba_parts, model.workbook.ens_vba_parts);
    assert_eq!(back.workbook.ens_code_name, "ЭтаКнига");
    assert_eq!(back.workbook.worksheets[0].ens_code_name, "Sheet1");
}

#[test]
fn test_ens_tab_color_round_trip() {
    let mut model = load_from_xlsx("tests/ens/macros.xlsm", "ru", "UTC", "ru").unwrap();
    model.evaluate();
    assert_eq!(
        model.workbook.worksheets[0].color,
        Color::Rgb("#FF0000".to_string())
    );
    let out = "temp_ens_tab_color.xlsx";
    save_to_xlsx(&model, out).unwrap();
    let back = load_from_xlsx(out, "ru", "UTC", "ru").unwrap();
    std::fs::remove_file(out).unwrap();
    assert_eq!(
        back.workbook.worksheets[0].color,
        Color::Rgb("#FF0000".to_string())
    );
    assert_eq!(
        back.workbook.worksheets[1].color,
        Color::Rgb("#00B050".to_string())
    );
    // Значения на месте
    assert_eq!(back.get_formatted_cell_value(0, 2, 1).unwrap(), "10");
}

#[test]
fn test_ens_plain_xlsx_has_no_macros() {
    let model = load_from_xlsx("tests/example.xlsx", "en", "UTC", "en").unwrap();
    assert!(model.workbook.ens_vba_parts.is_empty());
    let out = "temp_ens_plain.xlsx";
    save_to_xlsx(&model, out).unwrap();
    let ct = String::from_utf8(part(out, "[Content_Types].xml")).unwrap();
    std::fs::remove_file(out).unwrap();
    assert!(!ct.contains("macroEnabled"), "{ct}");
}

#[test]
fn test_ens_lost_features_list() {
    let names: Vec<String> = [
        "xl/workbook.xml",
        "xl/calcChain.xml",
        "xl/printerSettings/printerSettings1.bin",
        "xl/pivotTables/pivotTable1.xml",
        "xl/pivotCache/pivotCacheDefinition1.xml",
        "xl/externalLinks/externalLink1.xml",
        "xl/ctrlProps/ctrlProp1.xml",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let lost = lost_features_of(&names);
    assert_eq!(lost.len(), 3, "{lost:?}");
    assert!(lost[0].starts_with("сводные таблицы"));
    assert!(lost[1].starts_with("связи с другими книгами"));
    assert!(lost[2].starts_with("элементы управления"));
    // В example.xlsx есть сводная таблица и лист диаграммы: о них нужно предупредить
    let model = load_from_xlsx("tests/example.xlsx", "en", "UTC", "en").unwrap();
    assert_eq!(
        model.workbook.ens_lost_features,
        ["сводные таблицы", "листы диаграмм"]
    );
    // Книга, сохранённая ENS-Table, ничего не теряет
    let out = "temp_ens_lost_none.xlsx";
    save_to_xlsx(&model, out).unwrap();
    let back = load_from_xlsx(out, "en", "UTC", "en").unwrap();
    std::fs::remove_file(out).unwrap();
    assert!(
        back.workbook.ens_lost_features.is_empty(),
        "{:?}",
        back.workbook.ens_lost_features
    );
}

/// Ручная проверка: `ENS_KEEP=папка cargo test ... xlsm_keep -- --ignored`.
#[test]
#[ignore]
fn test_ens_xlsm_keep_for_manual_check() {
    let dir = std::env::var("ENS_KEEP").unwrap();
    let mut model = load_from_xlsx("tests/ens/macros.xlsm", "ru", "UTC", "ru").unwrap();
    model.evaluate();
    save_to_xlsx(&model, &format!("{dir}/macros_saved.xlsm")).unwrap();
}

/// Просмотр макросов: модули образца читаются по MS-OVBA, текст на русском узнаваем (только чтение).
#[test]
fn test_ens_vba_modules_view() {
    let model = load_from_xlsx("tests/ens/macro_samples.xlsm", "ru", "UTC", "ru").unwrap();
    let parts = &model.workbook.ens_vba_parts;
    let mods = ironcalc_base::ens_vba::read_vba_project(&parts[0].data).unwrap();
    assert!(mods.len() >= 20, "модулей: {}", mods.len());
    let m = mods.iter().find(|m| m.name == "FormatRange").expect("модуль FormatRange");
    assert!(m.source.contains("Sub FormatReport"), "{}", m.source);
    let t = mods.iter().find(|m| m.name == "TaskTracker").expect("модуль TaskTracker");
    assert!(t.source.contains("Готово"), "русский текст (1251): {}", t.source);
}

/// Испорченные и усечённые файлы не роняют разбор.
#[test]
fn test_ens_vba_modules_bad_input() {
    let model = load_from_xlsx("tests/ens/macro_samples.xlsm", "ru", "UTC", "ru").unwrap();
    let data = &model.workbook.ens_vba_parts[0].data;
    assert!(ironcalc_base::ens_vba::read_vba_project(&[]).is_err());
    assert!(ironcalc_base::ens_vba::read_vba_project(b"not ole").is_err());
    for cut in [512, 700, data.len() / 2, data.len() - 1] {
        let _ = ironcalc_base::ens_vba::read_vba_project(&data[..cut]);
    }
    let mut x = data.clone();
    for i in (600..x.len()).step_by(7) { x[i] ^= 0xA5; }
    let _ = ironcalc_base::ens_vba::read_vba_project(&x);
}

/// Круг «открыть → сохранить → открыть → сохранить» на образцах макросов
/// (`tests/ens/macro_samples.xlsm`, собран в LibreOffice, не в Excel): `vbaProject.bin`
/// остаётся байт в байт, тип содержимого книги остаётся макросным.
#[test]
fn test_ens_xlsm_samples_double_round_trip() {
    let src = "tests/ens/macro_samples.xlsm";
    let orig = part(src, "xl/vbaProject.bin");
    assert!(!orig.is_empty());
    let model = load_from_xlsx(src, "ru", "UTC", "ru").unwrap();
    assert_eq!(model.workbook.ens_vba_parts.len(), 1);
    let (out1, out2) = ("temp_ens_samples1.xlsm", "temp_ens_samples2.xlsm");
    save_to_xlsx(&model, out1).unwrap();
    let back = load_from_xlsx(out1, "ru", "UTC", "ru").unwrap();
    save_to_xlsx(&back, out2).unwrap();
    let (v1, v2) = (part(out1, "xl/vbaProject.bin"), part(out2, "xl/vbaProject.bin"));
    let ct = String::from_utf8(part(out2, "[Content_Types].xml")).unwrap();
    std::fs::remove_file(out1).unwrap();
    std::fs::remove_file(out2).unwrap();
    assert_eq!(v1, orig, "после первого сохранения макросы изменились");
    assert_eq!(v2, orig, "после второго сохранения макросы изменились");
    assert!(ct.contains("macroEnabled.main+xml"), "{ct}");
}

/// Значение функции VBA из файла переживает «открыть → изменить → сохранить → открыть» (ADR-039).
#[test]
fn test_ens_udf_cached_value_survives_save() {
    let mut model = load_from_xlsx("tests/ens/macros.xlsm", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 20, 1, "2".to_string()).unwrap();
    model.set_user_input(0, 20, 2, "=MyUdf(A20)".to_string()).unwrap();
    model.set_user_input(0, 20, 3, "=B20+1".to_string()).unwrap();
    model.evaluate();
    let (out1, out2) = ("temp_ens_udf1.xlsm", "temp_ens_udf2.xlsm");
    save_to_xlsx(&model, out1).unwrap();
    // Подставляем в файл значение 40 вместо ошибки имени, как будто книгу сохранил Excel.
    patch_cached(out1, "B20", "40");
    let mut back = load_from_xlsx(out1, "en", "UTC", "en").unwrap();
    back.set_user_input(0, 20, 1, "3".to_string()).unwrap();
    back.evaluate();
    assert_eq!(back.get_formatted_cell_value(0, 20, 2).unwrap(), "40");
    assert_eq!(back.get_formatted_cell_value(0, 20, 3).unwrap(), "41");
    save_to_xlsx(&back, out2).unwrap();
    let again = load_from_xlsx(out2, "en", "UTC", "en").unwrap();
    std::fs::remove_file(out1).unwrap();
    std::fs::remove_file(out2).unwrap();
    assert_eq!(again.get_formatted_cell_value(0, 20, 2).unwrap(), "40");
    // Движок пишет незнакомое имя строчными буквами (как и раньше); Excel и VBA к регистру не чувствительны.
    assert!(again.get_cell_formula(0, 20, 2).unwrap().unwrap().eq_ignore_ascii_case("=MyUdf(A20)"));
}

/// Заменить в пакете значение ячейки `addr` на число `value` (тип ошибки убирается).
fn patch_cached(path: &str, addr: &str, value: &str) {
    use std::io::Write;
    let sheet = String::from_utf8(part(path, "xl/worksheets/sheet1.xml")).unwrap();
    let start = sheet.find(&format!("<c r=\"{addr}\"")).unwrap();
    let end = start + sheet[start..].find("</c>").unwrap() + 4;
    let cell = &sheet[start..end];
    let f0 = cell.find("<f").unwrap();
    let f1 = cell.find("</f>").unwrap() + 4;
    let patched = format!("<c r=\"{addr}\">{}<v>{value}</v></c>", &cell[f0..f1]);
    let new_sheet = format!("{}{}{}", &sheet[..start], patched, &sheet[end..]);
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut files = Vec::new();
    for i in 0..archive.len() {
        let mut f = archive.by_index(i).unwrap();
        let mut data = Vec::new();
        f.read_to_end(&mut data).unwrap();
        files.push((f.name().to_string(), data));
    }
    let mut writer = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, data) in files {
        writer.start_file(name.clone(), zip::write::FileOptions::default()).unwrap();
        writer.write_all(if name == "xl/worksheets/sheet1.xml" { new_sheet.as_bytes() } else { &data }).unwrap();
    }
    writer.finish().unwrap();
}
