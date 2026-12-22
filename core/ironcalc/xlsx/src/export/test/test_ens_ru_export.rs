use std::io::Read;

use ironcalc_base::Model;

use crate::export::save_to_xlsx;
use crate::import::load_from_xlsx;

// ENS-Office: книга, созданная с нуля по-русски (локаль и язык ru), должна
// сохраняться в xlsx, который Excel открывает без «восстановления».
#[test]
fn test_ens_ru_formulas_export() {
    let mut model = Model::new_empty("Книга1", "ru", "UTC", "ru").unwrap();
    model.rename_sheet_by_index(0, "Лист1").unwrap();
    model.add_sheet("Лист2").unwrap();
    model.set_user_input(0, 1, 1, "1,5".to_string()).unwrap();
    model
        .set_user_input(1, 1, 1, "=СУММ(Лист1!A1:A3)".to_string())
        .unwrap();
    model
        .set_user_input(1, 2, 1, "=Лист1!A1*2,5".to_string())
        .unwrap();
    model
        .set_user_input(1, 3, 1, "=ЕСЛИ(A1>1;\"да\";\"нет\")".to_string())
        .unwrap();
    model
        .set_user_input(1, 4, 1, "=SUM(A1:A3)".to_string())
        .unwrap();
    model
        .set_user_input(1, 5, 1, "=ОКРУГЛ(A2;1)".to_string())
        .unwrap();
    model.set_user_input(1, 6, 1, "=B5+".to_string()).unwrap();
    model.set_user_input(1, 7, 1, "=СУММ(".to_string()).unwrap();
    model.evaluate();
    let name = "temp_ens_ru_export.xlsx";
    save_to_xlsx(&model, name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet2.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let mut wb = String::new();
    zip.by_name("xl/workbook.xml")
        .unwrap()
        .read_to_string(&mut wb)
        .unwrap();
    let back = load_from_xlsx(name, "ru", "UTC", "ru").unwrap();
    std::fs::remove_file(name).unwrap();
    assert_eq!(back.get_formatted_cell_value(1, 1, 1).unwrap(), "1,5");
    assert!(xml.contains("<is><t>=B5+</t></is>"), "{xml}");
    assert!(!xml.contains("#ERROR!"), "{xml}");
    assert_eq!(back.get_formatted_cell_value(1, 6, 1).unwrap(), "=B5+");
    for f in ["СУММ", "ЕСЛИ", "ОКРУГЛ", "2,5"] {
        assert!(!xml.contains(f), "в xlsx попало {f}: {xml}");
    }
}

// ENS-Office: the autofilter is saved as Excel does it.
#[test]
fn test_ens_autofilter_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Книга1", "ru", "UTC", "ru").unwrap();
    model.set_user_input(0, 1, 1, "Город").unwrap();
    model.set_user_input(0, 2, 1, "Москва").unwrap();
    model.set_auto_filter(0, Some([1, 1, 2, 2])).unwrap();
    let name = "temp_ens_autofilter.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let mut wb = String::new();
    zip.by_name("xl/workbook.xml")
        .unwrap()
        .read_to_string(&mut wb)
        .unwrap();
    let back = load_from_xlsx(name, "ru", "UTC", "ru").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(xml.contains("<autoFilter ref=\"A1:B2\"/>"), "{xml}");
    assert!(wb.contains("_xlnm._FilterDatabase"), "{wb}");
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_auto_filter(0).unwrap(), Some([1, 1, 2, 2]));
}

// ENS-Office: page setup round trip (pageSetup, pageMargins, printOptions, fitToPage).
#[test]
fn test_ens_page_setup_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    let json = r#"{"landscape":true,"paper":"A3","fit":"width","marginMm":[10,6,10,6],"gridlines":true,"centerH":true,"footer":"&CСтраница &P из &N"}"#;
    model.set_page_setup(0, json).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_page_setup(0).unwrap(), "");
    model.redo().unwrap();
    model.set_print_area(0, Some([1, 1, 20, 3])).unwrap();
    model.set_print_titles(0, [1, 2, 1, 1]).unwrap();
    let name = "temp_ens_page_setup.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        xml.contains(
            r#"<pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="0"/>"#
        ),
        "{xml}"
    );
    assert!(xml.contains(r#"<sheetPr><outlinePr summaryBelow="0" summaryRight="0"/><pageSetUpPr fitToPage="1"/></sheetPr>"#), "{xml}");
    let v: serde_json::Value =
        serde_json::from_str(&back.workbook.worksheets[0].ens_page_setup).unwrap();
    assert_eq!(v["landscape"], true);
    assert_eq!(v["paper"], "A3");
    assert_eq!(v["fit"], "width");
    assert_eq!(v["gridlines"], true);
    assert_eq!(v["centerH"], true);
    assert_eq!(v["marginMm"][0], 10.0);
    assert_eq!(v["footer"], "&CСтраница &P из &N");
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_print_area(0).unwrap(), Some([1, 1, 20, 3]));
    assert_eq!(back.get_print_titles(0).unwrap(), [1, 2, 1, 1]);
}

// ENS-Office: position of the outline buttons round trip (`<outlinePr>`); Excel's default is below / right.
#[test]
fn test_ens_outline_summary_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    assert_eq!(model.get_outline_summary(0).unwrap(), (false, false));
    model.set_outline_summary(0, true, false).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_outline_summary(0).unwrap(), (false, false));
    model.redo().unwrap();
    let name = "temp_ens_outline_summary.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    model.set_outline_summary(0, true, true).unwrap();
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let default_back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert_eq!(back.workbook.worksheets[0].ens_summary, (true, false));
    assert!(!xml.contains("outlinePr"), "{xml}");
    assert_eq!(
        default_back.workbook.worksheets[0].ens_summary,
        (true, true)
    );
}

// ENS-Office: superscript / subscript round trip (`<vertAlign>`).
#[test]
fn test_ens_vert_align_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x2").unwrap();
    let area = |column| ironcalc_base::expressions::types::Area {
        sheet: 0,
        row: 1,
        column,
        width: 1,
        height: 1,
    };
    model
        .update_range_style(&area(1), "font.vert_align", "superscript")
        .unwrap();
    model.set_user_input(0, 1, 2, "H2O").unwrap();
    model
        .update_range_style(&area(2), "font.vert_align", "subscript")
        .unwrap();
    let name = "temp_ens_vert_align.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    let back = ironcalc_base::UserModel::from_model(back);
    let v = |c| back.get_cell_style(0, 1, c).unwrap().font.vert_align;
    assert_eq!(v(1), ironcalc_base::types::VertAlign::Superscript);
    assert_eq!(v(2), ironcalc_base::types::VertAlign::Subscript);
    assert_eq!(v(3), ironcalc_base::types::VertAlign::Baseline);
}

// ENS-Office: the change log is kept in customXml and read back.
#[test]
fn test_ens_change_log_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model.set_change_log(r#"[{"u":"Иванов <И.>","t":1}]"#);
    model.set_last_modified_by("Иванов");
    let name = "temp_ens_change_log.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut rels = String::new();
    zip.by_name("xl/_rels/workbook.xml.rels")
        .unwrap()
        .read_to_string(&mut rels)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(rels.contains("../customXml/item1.xml"), "{rels}");
    assert_eq!(
        back.workbook.ens_change_log,
        r#"[{"u":"Иванов <И.>","t":1}]"#
    );
    assert_eq!(back.workbook.metadata.last_modified_by, "Иванов");
}

// ENS-Office: comments (notes) and manual page breaks round trip, with undo.
#[test]
fn test_ens_comments_and_breaks_export() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model
        .set_comment(0, 2, 3, "Проверить <значение> & сумму", "Иван")
        .unwrap();
    model.set_comment(0, 1, 1, "Первая", "Иван").unwrap();
    model
        .set_comment(0, 1, 1, "Первая (правка)", "Пётр")
        .unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_comment(0, 1, 1).unwrap().unwrap().text, "Первая");
    model.redo().unwrap();
    model.delete_comment(0, 2, 3).unwrap();
    assert!(model.get_comment(0, 2, 3).unwrap().is_none());
    model.undo().unwrap();
    assert_eq!(model.get_comments(0).unwrap().len(), 2);
    model.set_page_break(0, true, 10, true).unwrap();
    model.set_page_break(0, true, 5, true).unwrap();
    model.set_page_break(0, false, 2, true).unwrap();
    model.set_page_break(0, true, 7, true).unwrap();
    model.set_page_break(0, true, 7, false).unwrap();
    model.undo().unwrap();
    model.undo().unwrap();
    model.redo().unwrap();
    assert_eq!(model.get_page_breaks(0).unwrap(), (vec![5, 7, 10], vec![2]));
    model.set_page_break(0, true, 7, false).unwrap();
    let name = "temp_ens_comments.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut read = |n: &str| {
        let mut s = String::new();
        zip.by_name(n).unwrap().read_to_string(&mut s).unwrap();
        s
    };
    let sheet = read("xl/worksheets/sheet1.xml");
    let comments = read("xl/comments1.xml");
    let vml = read("xl/drawings/vmlDrawing1.vml");
    let rels = read("xl/worksheets/_rels/sheet1.xml.rels");
    let types = read("[Content_Types].xml");
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(sheet.contains(r#"<rowBreaks count="2" manualBreakCount="2"><brk id="5" max="16383" man="1"/><brk id="10" max="16383" man="1"/></rowBreaks>"#), "{sheet}");
    assert!(sheet.contains(r#"<colBreaks count="1""#), "{sheet}");
    assert!(sheet.contains(r#"<legacyDrawing r:id="rId2"/>"#), "{sheet}");
    assert!(
        comments.contains("Проверить &lt;значение&gt; &amp; сумму"),
        "{comments}"
    );
    assert!(
        vml.contains("<x:Row>1</x:Row><x:Column>2</x:Column>"),
        "{vml}"
    );
    assert!(
        rels.contains("vmlDrawing1.vml") && rels.contains("comments1.xml"),
        "{rels}"
    );
    assert!(
        types.contains("/xl/comments1.xml") && types.contains(r#"Extension="vml""#),
        "{types}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    let c = back.get_comment(0, 2, 3).unwrap().unwrap();
    assert_eq!(
        (c.text.as_str(), c.author_name.as_str()),
        ("Проверить <значение> & сумму", "Иван")
    );
    assert_eq!(
        back.get_comment(0, 1, 1).unwrap().unwrap().author_name,
        "Пётр"
    );
    assert_eq!(back.get_page_breaks(0).unwrap(), (vec![5, 10], vec![2]));
}

// ENS-Office: protection of the sheet, cells (locked / hidden) and book structure, round trip with undo.
#[test]
fn test_ens_protection_export() {
    use ironcalc_base::expressions::types::Area;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model.set_user_input(0, 2, 1, "=1+1").unwrap();
    let a2 = Area {
        sheet: 0,
        row: 2,
        column: 1,
        width: 1,
        height: 1,
    };
    model
        .update_range_style(&a2, "protection.hidden", "true")
        .unwrap();
    let b1 = Area {
        sheet: 0,
        row: 1,
        column: 2,
        width: 1,
        height: 1,
    };
    model
        .update_range_style(&b1, "protection.locked", "false")
        .unwrap();
    assert!(model.get_cell_style(0, 1, 2).unwrap().protection.is_some());
    model.set_sheet_protected(0, true).unwrap();
    assert!(model.set_user_input(0, 1, 1, "y").is_err());
    assert!(model.set_user_input(0, 1, 2, "ok").is_ok());
    assert!(model.insert_rows(0, 1, 1).is_err());
    assert!(model.update_range_style(&a2, "font.b", "true").is_err());
    assert_eq!(model.get_cell_content(0, 2, 1).unwrap(), "");
    model.undo().unwrap(); // the input of B1
    model.undo().unwrap(); // protection
    assert!(!model.is_sheet_protected(0).unwrap());
    assert_eq!(model.get_cell_content(0, 2, 1).unwrap(), "=1+1");
    model.redo().unwrap();
    model.set_structure_locked(true).unwrap();
    assert!(model.new_sheet().is_err());
    let name = "temp_ens_protection.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        xml.contains(r#"<sheetProtection sheet="1" objects="1" scenarios="1"/>"#),
        "{xml}"
    );
    let mut back = ironcalc_base::UserModel::from_model(back);
    assert!(back.is_sheet_protected(0).unwrap() && back.is_structure_locked());
    assert_eq!(back.get_cell_content(0, 2, 1).unwrap(), "");
    let p = back.get_cell_style(0, 1, 2).unwrap().protection.unwrap();
    assert!(!p.locked && !p.hidden);
    assert!(
        back.get_cell_style(0, 2, 1)
            .unwrap()
            .protection
            .unwrap()
            .hidden
    );
    assert!(back.set_user_input(0, 1, 1, "z").is_err());
    back.set_sheet_protected(0, false).unwrap();
    back.set_user_input(0, 1, 1, "z").unwrap();
}

// ENS-Office: rich text (formatted parts of a cell's text) round trip, with undo.
#[test]
fn test_ens_rich_text_export() {
    use ironcalc_base::types::RichRun;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 2, 1, "Жирный & курсив").unwrap();
    let runs = vec![
        RichRun {
            text: "Жирный".to_string(),
            b: true,
            color: Some("#FF0000".to_string()),
            sz: Some(14.0),
            ..Default::default()
        },
        RichRun {
            text: " & ".to_string(),
            ..Default::default()
        },
        RichRun {
            text: "курсив".to_string(),
            i: true,
            u: true,
            vert: 1,
            name: Some("Arial".to_string()),
            ..Default::default()
        },
    ];
    model.set_rich_text(0, 1, 1, runs.clone()).unwrap();
    assert_eq!(model.get_cell_content(0, 1, 1).unwrap(), "Жирный & курсив");
    // Plain input of the same text does not pick up the formatting.
    assert_eq!(model.get_rich_text(0, 2, 1).unwrap(), None);
    model.undo().unwrap();
    assert_eq!(model.get_rich_text(0, 1, 1).unwrap(), None);
    assert_eq!(model.get_cell_content(0, 1, 1).unwrap(), "");
    model.redo().unwrap();
    assert_eq!(model.get_rich_text(0, 1, 1).unwrap().unwrap(), runs);
    let name = "temp_ens_rich.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/sharedStrings.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(xml.contains("<r><rPr><b/><color rgb=\"FFFF0000\"/><sz val=\"14\"/></rPr><t xml:space=\"preserve\">Жирный</t></r>"), "{xml}");
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_rich_text(0, 1, 1).unwrap().unwrap(), runs);
    assert_eq!(back.get_rich_text(0, 2, 1).unwrap(), None);
    assert_eq!(back.get_cell_content(0, 1, 1).unwrap(), "Жирный & курсив");
}

// ENS-Office: pictures round trip (drawing, media), together with a comment on the same sheet.
#[test]
fn test_ens_images_export() {
    use ironcalc_base::types::Image;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model.set_comment(0, 1, 1, "note", "A").unwrap();
    let png = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
    let img = Image {
        name: "Рис 1".to_string(),
        row: 3,
        column: 2,
        dx: 4,
        dy: 5,
        width: 120,
        height: 80,
        ext: "png".to_string(),
        data: png.clone(),
        flip_h: false,
        flip_v: false,
    };
    assert!(model
        .add_image(
            0,
            Image {
                ext: "bmp".to_string(),
                ..img.clone()
            }
        )
        .is_err());
    let i = model.add_image(0, img.clone()).unwrap();
    model.place_image(0, i, 5, 4, 0, 0, 200, 100).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_images(0).unwrap(), vec![img.clone()]);
    model.redo().unwrap();
    model.add_image(0, img.clone()).unwrap();
    model.delete_image(0, 1).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_images(0).unwrap().len(), 2);
    model.delete_image(0, 1).unwrap();
    let name = "temp_ens_images.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let mut rels = String::new();
    zip.by_name("xl/worksheets/_rels/sheet1.xml.rels")
        .unwrap()
        .read_to_string(&mut rels)
        .unwrap();
    let mut media = Vec::new();
    zip.by_name("xl/media/image1.png")
        .unwrap()
        .read_to_end(&mut media)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        xml.contains(r#"<drawing r:id="rId3"/>"#)
            && xml.contains(r#"<legacyDrawing r:id="rId2"/>"#),
        "{xml}"
    );
    assert!(rels.contains("drawing1.xml"), "{rels}");
    assert_eq!(media, png);
    let back = ironcalc_base::UserModel::from_model(back);
    let got = back.get_images(0).unwrap();
    assert_eq!(got.len(), 1);
    assert_eq!(
        (
            got[0].row,
            got[0].column,
            got[0].dx,
            got[0].width,
            got[0].height
        ),
        (5, 4, 0, 200, 100)
    );
    assert_eq!(got[0].data, png);
    assert_eq!(back.get_comment(0, 1, 1).unwrap().unwrap().text, "note");
}

// ENS-Office: charts round trip (chart part, drawing anchor), with undo.
#[test]
fn test_ens_charts_export() {
    use ironcalc_base::types::Chart;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    for (r, row) in [
        ["Кв.", "План", "Факт"],
        ["1", "10", "12"],
        ["2", "20", "18"],
        ["3", "30", "33"],
    ]
    .iter()
    .enumerate()
    {
        for (c, v) in row.iter().enumerate() {
            model
                .set_user_input(0, r as i32 + 1, c as i32 + 1, v)
                .unwrap();
        }
    }
    let bar = Chart {
        kind: 0,
        title: "План & факт".to_string(),
        range: "A1:C4".to_string(),
        row: 6,
        column: 2,
        dx: 3,
        dy: 4,
        width: 400,
        height: 250,
        colors: vec!["#112233".to_string(), "#AABBCC".to_string()],
        legend: 1,
        labels: true,
        x_title: "Квартал".to_string(),
        y_title: "Сумма & итог".to_string(),
        y_min: Some(5.0),
        y_max: Some(50.0),
        no_grid: true,
        no_markers: false,
        smooth: false,
        thick: false,
    };
    let pie = Chart {
        kind: 2,
        title: String::new(),
        range: "A1:B4".to_string(),
        row: 6,
        column: 8,
        dx: 0,
        dy: 0,
        width: 300,
        height: 250,
        colors: vec![
            "#010203".to_string(),
            "#040506".to_string(),
            "#070809".to_string(),
        ],
        legend: 2,
        labels: true,
        x_title: String::new(),
        y_title: String::new(),
        y_min: None,
        y_max: None,
        no_grid: false,
        no_markers: false,
        smooth: false,
        thick: false,
    };
    assert!(model
        .set_charts(
            0,
            vec![Chart {
                range: "A1".to_string(),
                ..bar.clone()
            }]
        )
        .is_err());
    model.set_charts(0, vec![bar.clone()]).unwrap();
    let line = Chart {
        kind: 1,
        title: String::new(),
        range: "A1:C4".to_string(),
        row: 12,
        column: 2,
        dx: 0,
        dy: 0,
        width: 300,
        height: 200,
        colors: vec![],
        legend: 0,
        labels: false,
        x_title: String::new(),
        y_title: String::new(),
        y_min: None,
        y_max: None,
        no_grid: false,
        no_markers: true,
        smooth: true,
        thick: true,
    };
    model.set_charts(0, vec![bar.clone(), pie.clone()]).unwrap();
    let _ = &line;
    model.undo().unwrap();
    assert_eq!(model.get_charts(0).unwrap(), vec![bar.clone()]);
    model.redo().unwrap();
    model
        .set_charts(0, vec![bar.clone(), pie.clone(), line.clone()])
        .unwrap();
    assert_eq!(
        model.get_range_numbers(0, 2, 2, 2, 3).unwrap(),
        vec![10.0, 12.0]
    );
    let name = "temp_ens_charts.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut read = |n: &str| {
        let mut s = String::new();
        zip.by_name(n).unwrap().read_to_string(&mut s).unwrap();
        s
    };
    let chart1 = read("xl/charts/chart1.xml");
    let chart2 = read("xl/charts/chart2.xml");
    let drawing = read("xl/drawings/drawing1.xml");
    let types = read("[Content_Types].xml");
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        chart1.contains("<c:barChart>")
            && chart1.contains("<c:f>Sheet1!$B$2:$B$4</c:f>")
            && chart1.contains("План &amp; факт"),
        "{chart1}"
    );
    assert!(
        chart1.contains("<c:v>12</c:v>")
            && chart1.contains("<a:srgbClr val=\"AABBCC\"/>")
            && chart1.contains("<c:legendPos val=\"r\"/>")
            && chart1.contains("<c:showVal val=\"1\"/>")
            && chart1.contains("Сумма &amp; итог")
            && chart1.contains("<c:max val=\"50\"/><c:min val=\"5\"/>")
            && !chart1.contains("<c:majorGridlines/>"),
        "{chart1}"
    );
    assert!(
        chart2.contains("<c:pieChart>")
            && !chart2.contains("$C$")
            && chart2.contains("<c:dPt><c:idx val=\"2\"/>")
            && !chart2.contains("<c:legend>")
            && chart2.contains("<c:showPercent val=\"1\"/>"),
        "{chart2}"
    );
    assert!(
        drawing.contains("<xdr:graphicFrame") && types.contains("/xl/charts/chart2.xml"),
        "{drawing}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_charts(0).unwrap(), vec![bar, pie, line]);
}

// ENS-Office: passwords of the sheet and of the book structure (agile SHA-512 hash), round trip and undo.
#[test]
fn test_ens_protection_password() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model
        .protect_sheet(0, "секрет", b"0123456789abcdef")
        .unwrap();
    model.lock_structure("книга", b"fedcba9876543210").unwrap();
    assert!(
        model.is_sheet_password_protected(0).unwrap() && model.is_structure_password_protected()
    );
    assert!(model.set_user_input(0, 1, 1, "y").is_err());
    assert_eq!(
        model.unprotect_sheet(0, "не то"),
        Err("Неверный пароль.".to_string())
    );
    assert_eq!(
        model.unlock_structure(""),
        Err("Неверный пароль.".to_string())
    );
    let name = "temp_ens_password.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut sheet = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut sheet)
        .unwrap();
    let mut book = String::new();
    zip.by_name("xl/workbook.xml")
        .unwrap()
        .read_to_string(&mut book)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        sheet.contains(r#"algorithmName="SHA-512" hashValue=""#)
            && sheet.contains(r#"spinCount="100000""#),
        "{sheet}"
    );
    assert!(
        book.contains("workbookHashValue=") && book.contains(r#"lockStructure="1""#),
        "{book}"
    );
    let mut back = ironcalc_base::UserModel::from_model(back);
    assert!(back.is_sheet_protected(0).unwrap());
    assert!(back.unprotect_sheet(0, "секрет2").is_err());
    back.unprotect_sheet(0, "секрет").unwrap();
    back.set_user_input(0, 1, 1, "z").unwrap();
    back.undo().unwrap();
    back.undo().unwrap();
    assert!(back.is_sheet_protected(0).unwrap());
    assert!(back.unlock_structure("книга").is_ok() && !back.is_structure_locked());
}

// ENS-Office: pictures, charts, comments and page breaks follow their cells when rows / columns are inserted or deleted.
#[test]
fn test_ens_objects_shift_with_rows_and_columns() {
    use ironcalc_base::types::{Chart, Image};
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model.set_comment(0, 5, 2, "n", "A").unwrap(); // B5
    model.set_comment(0, 2, 2, "m", "A").unwrap(); // B2
    model
        .add_image(
            0,
            Image {
                name: String::new(),
                row: 4,
                column: 3,
                dx: 0,
                dy: 0,
                width: 10,
                height: 10,
                ext: "png".to_string(),
                data: vec![1],
                flip_h: false,
                flip_v: false,
            },
        )
        .unwrap();
    model
        .set_charts(
            0,
            vec![Chart {
                kind: 0,
                title: String::new(),
                range: "A1:B3".to_string(),
                row: 6,
                column: 5,
                dx: 0,
                dy: 0,
                width: 100,
                height: 100,
                colors: vec![],
                legend: 0,
                labels: false,
                x_title: String::new(),
                y_title: String::new(),
                y_min: None,
                y_max: None,
                no_grid: false,
                no_markers: false,
                smooth: false,
                thick: false,
            }],
        )
        .unwrap();
    model.set_page_break(0, true, 4, true).unwrap();
    model.insert_rows(0, 3, 2).unwrap();
    assert!(
        model.get_comment(0, 7, 2).unwrap().is_some()
            && model.get_comment(0, 2, 2).unwrap().is_some()
    );
    assert_eq!(model.get_images(0).unwrap()[0].row, 6);
    assert_eq!(model.get_charts(0).unwrap()[0].row, 8);
    assert_eq!(model.get_page_breaks(0).unwrap().0, vec![6]);
    model.undo().unwrap();
    assert!(model.get_comment(0, 5, 2).unwrap().is_some());
    assert_eq!(model.get_images(0).unwrap()[0].row, 4);
    assert_eq!(model.get_page_breaks(0).unwrap().0, vec![4]);
    model.redo().unwrap();
    model.delete_rows(0, 6, 2).unwrap();
    // The comment on B7 was in the deleted rows 6-7; the picture on row 6 and chart on row 8 move up.
    assert_eq!(model.get_comments(0).unwrap().len(), 1);
    assert_eq!(model.get_images(0).unwrap()[0].row, 6);
    assert_eq!(model.get_charts(0).unwrap()[0].row, 6);
    model.undo().unwrap();
    assert_eq!(model.get_comments(0).unwrap().len(), 2);
    assert_eq!(model.get_charts(0).unwrap()[0].row, 8);
    model.insert_columns(0, 2, 3).unwrap();
    assert!(model.get_comment(0, 7, 5).unwrap().is_some());
    assert_eq!(model.get_images(0).unwrap()[0].column, 6);
    assert_eq!(model.get_charts(0).unwrap()[0].column, 8);
    model.undo().unwrap();
    assert!(model.get_comment(0, 7, 2).unwrap().is_some());
    assert_eq!(model.get_charts(0).unwrap()[0].column, 5);
}

// ENS-Office: what a protected sheet still allows (formatting, inserting rows…), round trip.
#[test]
fn test_ens_protection_permissions() {
    use ironcalc_base::expressions::types::Area;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    let a1 = Area {
        sheet: 0,
        row: 1,
        column: 1,
        width: 1,
        height: 1,
    };
    model
        .protect_sheet_with(
            0,
            "",
            &[],
            &["formatCells".to_string(), "insertRows".to_string()],
        )
        .unwrap();
    assert_eq!(
        model.get_sheet_permissions(0).unwrap(),
        vec!["formatCells", "insertRows"]
    );
    assert!(model.update_range_style(&a1, "font.b", "true").is_ok());
    assert!(model.insert_rows(0, 1, 1).is_ok());
    assert!(model.delete_rows(0, 1, 1).is_err());
    assert!(model.set_columns_width(0, 1, 1, 50.0).is_err());
    assert!(model.set_user_input(0, 2, 1, "y").is_err());
    let name = "temp_ens_permissions.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut sheet = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut sheet)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        sheet.contains(r#"formatCells="0""#) && sheet.contains(r#"insertRows="0""#),
        "{sheet}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(
        back.get_sheet_permissions(0).unwrap(),
        vec!["formatCells", "insertRows"]
    );
}

// ENS-Office: shapes, lines, arrows and text boxes round trip, with undo and shifting with rows.
#[test]
fn test_ens_shapes_export() {
    use ironcalc_base::types::Shape;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    let base = Shape {
        kind: 0,
        text: String::new(),
        fill: String::new(),
        line_color: String::new(),
        line_width: 0,
        text_color: String::new(),
        font_size: 0.0,
        bold: false,
        align: 0,
        flip: false,
        flip_h: false,
        flip_v: false,
        rotation: 0,
        row: 3,
        column: 2,
        dx: 4,
        dy: 5,
        width: 120,
        height: 60,
        ens_macro: String::new(),
    };
    let rect = Shape {
        ens_macro: "[0]!Макрос1".to_string(),
        text: "Итог & проверка\nвторая строка".to_string(),
        fill: "#FFE699".to_string(),
        line_color: "#7F6000".to_string(),
        line_width: 2,
        text_color: "#C00000".to_string(),
        font_size: 14.0,
        bold: true,
        align: 1,
        ..base.clone()
    };
    let round = Shape {
        kind: 1,
        fill: "#DDEBF7".to_string(),
        line_color: "#2F75B5".to_string(),
        line_width: 1,
        rotation: 45,
        ..base.clone()
    };
    let ellipse = Shape {
        kind: 2,
        fill: "#E2EFDA".to_string(),
        row: 8,
        ..base.clone()
    };
    let line = Shape {
        kind: 3,
        line_color: "#000000".to_string(),
        line_width: 3,
        width: 100,
        height: 0,
        row: 10,
        ..base.clone()
    };
    let arrow = Shape {
        kind: 4,
        line_color: "#FF0000".to_string(),
        line_width: 2,
        flip: true,
        rotation: 270,
        width: 80,
        height: 80,
        row: 12,
        ..base.clone()
    };
    let tbox = Shape {
        kind: 5,
        text: "Надпись".to_string(),
        align: 2,
        row: 14,
        ..base.clone()
    };
    let mut all = vec![rect, round, ellipse, line, arrow, tbox];
    // Галерея фигур: каждый вид из таблицы сохраняется и читается обратно тем же видом.
    for (i, (kind, _)) in ironcalc::util::SHAPE_PRST.iter().enumerate() {
        all.push(Shape {
            kind: *kind,
            fill: "#DDEBF7".to_string(),
            line_color: "#2F75B5".to_string(),
            line_width: 1,
            row: 16 + i as i32,
            ..base.clone()
        });
    }
    assert!(model
        .set_shapes(
            0,
            vec![Shape {
                kind: 99,
                ..base.clone()
            }]
        )
        .is_err());
    model.set_shapes(0, vec![all[0].clone()]).unwrap();
    model.set_shapes(0, all.clone()).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_shapes(0).unwrap().len(), 1);
    model.redo().unwrap();
    let name = "temp_ens_shapes.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut drawing = String::new();
    zip.by_name("xl/drawings/drawing1.xml")
        .unwrap()
        .read_to_string(&mut drawing)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        drawing.contains("prst=\"roundRect\"")
            && drawing.contains("prst=\"ellipse\"")
            && drawing.contains("<a:tailEnd type=\"triangle\"/>")
            && drawing.contains("txBox=\"1\"")
            && drawing.contains("rot=\"2700000\"")
            && drawing.contains("rot=\"16200000\"")
            && drawing.contains("Итог &amp; проверка"),
        "{drawing}"
    );
    let mut back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_shapes(0).unwrap(), all);
    back.insert_rows(0, 1, 2).unwrap();
    assert_eq!(back.get_shapes(0).unwrap()[0].row, 5);
    back.undo().unwrap();
    assert_eq!(back.get_shapes(0).unwrap()[0].row, 3);
}

// ENS-Office: mirrored shapes and pictures (flipH, flipV) round trip, with undo.
#[test]
fn test_ens_flip_export() {
    use ironcalc_base::types::{Image, Shape};
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    let base = Shape {
        ens_macro: String::new(),
        kind: 0,
        text: String::new(),
        fill: "#DDEBF7".to_string(),
        line_color: String::new(),
        line_width: 0,
        text_color: String::new(),
        font_size: 0.0,
        bold: false,
        align: 0,
        flip: false,
        flip_h: false,
        flip_v: false,
        rotation: 0,
        row: 3,
        column: 2,
        dx: 0,
        dy: 0,
        width: 120,
        height: 60,
    };
    let h = Shape {
        flip_h: true,
        kind: 9,
        ..base.clone()
    };
    let v = Shape {
        flip_v: true,
        row: 6,
        ..base.clone()
    };
    let both = Shape {
        flip_h: true,
        flip_v: true,
        rotation: 30,
        row: 9,
        ..base.clone()
    };
    model
        .set_shapes(0, vec![h.clone(), v.clone(), both.clone()])
        .unwrap();
    let png = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
    let img = Image {
        name: "Рис".to_string(),
        row: 12,
        column: 2,
        dx: 0,
        dy: 0,
        width: 50,
        height: 40,
        ext: "png".to_string(),
        data: png,
        flip_h: false,
        flip_v: false,
    };
    let i = model.add_image(0, img.clone()).unwrap();
    model.set_image_flip(0, i, true, false).unwrap();
    model.undo().unwrap();
    assert_eq!(model.get_images(0).unwrap(), vec![img.clone()]);
    model.redo().unwrap();
    let name = "temp_ens_flip.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(name).unwrap()).unwrap();
    let mut drawing = String::new();
    zip.by_name("xl/drawings/drawing1.xml")
        .unwrap()
        .read_to_string(&mut drawing)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        drawing.contains("flipH=\"1\"") && drawing.contains("flipV=\"1\""),
        "{drawing}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_shapes(0).unwrap(), vec![h, v, both]);
    assert_eq!(
        back.get_images(0).unwrap(),
        vec![Image {
            flip_h: true,
            ..img
        }]
    );
}

// ENS-Office: the built-in format 14 is the short date of the locale: a Russian file shows «07.12.2026», not the American «12-07-26».
#[test]
fn test_ens_builtin_date_format_14_follows_locale() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "ru", "UTC", "ru").unwrap();
    model.set_user_input(0, 1, 1, "46363").unwrap();
    model
        .update_range_style(
            &ironcalc_base::expressions::types::Area {
                sheet: 0,
                row: 1,
                column: 1,
                width: 1,
                height: 1,
            },
            "num_fmt",
            "mm-dd-yy",
        )
        .unwrap();
    let name = "temp_ens_date14.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    // Русская локаль: id 14 даёт ДД.ММ.ГГГГ.
    let ru = load_from_xlsx(name, "ru", "UTC", "ru").unwrap();
    assert_eq!(ru.get_formatted_cell_value(0, 1, 1).unwrap(), "07.12.2026");
    // Английская локаль: короткая дата США, год из четырёх цифр.
    let en = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    assert_eq!(en.get_formatted_cell_value(0, 1, 1).unwrap(), "12/7/2026");
    std::fs::remove_file(name).unwrap();
}

// ENS-Office: «:» between the results of INDEX / OFFSET stays a range operator through «save, open».
#[test]
fn test_ens_range_operator_formulas_round_trip() {
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "ru", "UTC", "ru").unwrap();
    for r in 1..=9 {
        model
            .set_user_input(0, r, 1, &(r * 10).to_string())
            .unwrap();
    }
    let forms = ["=СУММ(ИНДЕКС(A1:A9;2):ИНДЕКС(A1:A9;4))", "=СУММ(A1:ИНДЕКС(A1:A9;3))", "=СУММ(СМЕЩ(A1;1;0):СМЕЩ(A1;2;0))", "=ОКРУГЛ(СРЗНАЧ(ИНДЕКС(A1:A9;ПОИСКПОЗ(50;A1:A9;0)-2):ИНДЕКС(A1:A9;ПОИСКПОЗ(50;A1:A9;0)))+СРЗНАЧ(ИНДЕКС(A1:A9;1):ИНДЕКС(A1:A9;2));0)"];
    for (i, f) in forms.iter().enumerate() {
        model.set_user_input(0, 1 + i as i32, 3, f).unwrap();
    }
    let name = "temp_ens_range_op.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let back = load_from_xlsx(name, "ru", "UTC", "ru").unwrap();
    std::fs::remove_file(name).unwrap();
    let expected = ["90", "60", "50", "55"];
    for (i, want) in expected.iter().enumerate() {
        assert_eq!(
            model.get_formatted_cell_value(0, 1 + i as i32, 3).unwrap(),
            *want
        );
        assert_eq!(
            back.get_formatted_cell_value(0, 1 + i as i32, 3).unwrap(),
            *want,
            "после «сохранить и открыть»: {}",
            forms[i]
        );
        assert_eq!(
            back.get_localized_cell_content(0, 1 + i as i32, 3).unwrap(),
            forms[i]
        );
    }
}

// ENS-Office: drop-down lists (data validation): items, check on input, xlsx round trip, shifting with rows, undo.
#[test]
fn test_ens_validation_lists() {
    use ironcalc_base::types::Validation;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    for (i, v) in ["Москва", "Тверь", "Омск"].iter().enumerate() {
        model.set_user_input(0, i as i32 + 1, 1, v).unwrap();
    }
    let literal = Validation {
        sqref: "C2:C5 E2".to_string(),
        source: "\"Да,Нет,Возможно\"".to_string(),
        allow_blank: true,
        no_arrow: false,
        error: "Только да или нет".to_string(),
        ..Default::default()
    };
    let ranged = Validation {
        sqref: "D2:D5".to_string(),
        source: "$A$1:$A$3".to_string(),
        allow_blank: false,
        no_arrow: true,
        error: String::new(),
        ..Default::default()
    };
    assert!(model
        .set_validations(
            0,
            vec![Validation {
                sqref: "zz".to_string(),
                ..literal.clone()
            }]
        )
        .is_err());
    model
        .set_validations(0, vec![literal.clone(), ranged.clone()])
        .unwrap();
    assert_eq!(
        model.get_dropdown_items(0, 3, 3).unwrap(),
        vec!["Да", "Нет", "Возможно"]
    );
    assert_eq!(
        model.get_dropdown_items(0, 3, 4).unwrap(),
        vec!["Москва", "Тверь", "Омск"]
    );
    assert!(
        model.has_dropdown(0, 2, 5) && !model.has_dropdown(0, 3, 4) && !model.has_dropdown(0, 9, 9)
    );
    assert_eq!(
        model.set_user_input(0, 3, 3, "Может"),
        Err("Только да или нет".to_string())
    );
    assert!(model.set_user_input(0, 3, 3, "нет").is_ok());
    assert!(model.set_user_input(0, 3, 3, "").is_ok());
    assert!(model.set_user_input(0, 3, 4, "Тверь").is_ok());
    assert!(model.set_user_input(0, 3, 4, "Казань").is_err());
    assert!(model.set_user_input(0, 3, 4, "").is_err());
    model.insert_rows(0, 1, 2).unwrap();
    assert_eq!(model.get_validations(0).unwrap()[0].sqref, "C4:C7 E4");
    model.undo().unwrap();
    assert_eq!(model.get_validations(0).unwrap()[0].sqref, "C2:C5 E2");
    let name = "temp_ens_validation.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut sheet = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut sheet)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        sheet.contains("<dataValidations count=\"2\">")
            && sheet.contains("<formula1>&quot;Да,Нет,Возможно&quot;</formula1>")
            && sheet.contains("showDropDown=\"1\""),
        "{sheet}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_validations(0).unwrap(), vec![literal, ranged]);
}

// ENS-Office: data validation of numbers, dates and text length: operators, bounds from cells, warning styles, hints, xlsx round trip.
#[test]
fn test_ens_validation_numbers_dates_length() {
    use ironcalc_base::types::Validation;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "100").unwrap();
    let rule = |sqref: &str, kind: &str, op: &str, a: &str, b: &str| Validation {
        sqref: sqref.to_string(),
        kind: kind.to_string(),
        op: op.to_string(),
        source: a.to_string(),
        source2: b.to_string(),
        allow_blank: true,
        ..Default::default()
    };
    let whole = rule("C1", "whole", "", "1", "10");
    let dec = Validation {
        error_style: 1,
        error_title: "Внимание".to_string(),
        error: "Больше 0,5?".to_string(),
        prompt_title: "Доля".to_string(),
        prompt: "От 0 до 0,5".to_string(),
        ..rule("D1", "decimal", "lessThanOrEqual", "0,5", "")
    };
    let cell = rule("E1", "whole", "lessThan", "$A$1", "");
    let date = rule("F1", "date", "greaterThanOrEqual", "45000", "");
    let len = rule("G1", "textLength", "lessThanOrEqual", "5", "");
    let custom = rule("H1", "custom", "", "LEN(H1)>1", "");
    let all = vec![whole, dec, cell, date, len, custom];
    model.set_validations(0, all.clone()).unwrap();
    assert!(model.set_user_input(0, 1, 3, "5").is_ok());
    assert!(model.set_user_input(0, 1, 3, "11").is_err());
    assert!(model.set_user_input(0, 1, 3, "2.5").is_err());
    assert!(model.set_user_input(0, 1, 3, "abc").is_err());
    // A warning does not refuse the value, but is reported.
    assert!(model.set_user_input(0, 1, 4, "0.7").is_ok());
    let notice = model.get_validation_notice(0, 1, 4, "0.7").unwrap();
    assert_eq!((notice.style, notice.message.as_str()), (1, "Больше 0,5?"));
    assert!(model.get_validation_notice(0, 1, 4, "0,3").is_none());
    assert_eq!(model.get_validation_prompt(0, 1, 4).unwrap().title, "Доля");
    assert!(model.get_validation_prompt(0, 1, 3).is_none());
    // The bound is a cell.
    assert!(
        model.set_user_input(0, 1, 5, "99").is_ok()
            && model.set_user_input(0, 1, 5, "100").is_err()
    );
    // Dates: serial numbers and typed dates.
    assert!(
        model.set_user_input(0, 1, 6, "45001").is_ok()
            && model.set_user_input(0, 1, 6, "44000").is_err()
    );
    assert!(
        model.set_user_input(0, 1, 6, "2023-06-01").is_ok()
            && model.set_user_input(0, 1, 6, "2020-01-01").is_err()
    );
    // Length; custom is not checked; no arrow for non-list kinds.
    assert!(
        model.set_user_input(0, 1, 7, "12345").is_ok()
            && model.set_user_input(0, 1, 7, "123456").is_err()
    );
    assert!(model.set_user_input(0, 1, 8, "x").is_ok());
    assert!(!model.has_dropdown(0, 1, 3) && model.get_dropdown_items(0, 1, 3).is_none());
    let name = "temp_ens_validation2.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut sheet = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut sheet)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        sheet.contains("type=\"whole\"")
            && sheet.contains("operator=\"lessThanOrEqual\"")
            && sheet.contains("errorStyle=\"warning\"")
            && sheet.contains("<formula2>10</formula2>"),
        "{sheet}"
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_validations(0).unwrap(), all);
}

// Диаграмма на одном листе по данным другого («Свод2» по ячейкам «Свод1») не теряется при круге «сохранить → открыть».
#[test]
fn test_ens_chart_data_on_other_sheet() {
    use ironcalc_base::types::Chart;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "x").unwrap();
    model.set_user_input(0, 1, 2, "a").unwrap();
    model.set_user_input(0, 2, 1, "k").unwrap();
    model.set_user_input(0, 2, 2, "7").unwrap();
    model.set_user_input(0, 3, 1, "m").unwrap();
    model.set_user_input(0, 3, 2, "9").unwrap();
    model.rename_sheet(0, "Data 1").unwrap();
    model.new_sheet().unwrap();
    let chart = Chart {
        kind: 0,
        title: "T".to_string(),
        range: "Data 1!A1:B3".to_string(),
        row: 6,
        column: 5,
        dx: 0,
        dy: 0,
        width: 300,
        height: 200,
        colors: vec![],
        legend: 0,
        labels: false,
        x_title: String::new(),
        y_title: String::new(),
        y_min: None,
        y_max: None,
        no_grid: false,
        no_markers: false,
        smooth: false,
        thick: false,
    };
    model.set_charts(1, vec![chart]).unwrap();
    let name = "temp_ens_chart_other_sheet.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/charts/chart1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        xml.contains("&apos;Data 1&apos;!$B$2:$B$3") && xml.contains("<c:v>9</c:v>"),
        "{xml}"
    );
    let charts = &back.workbook.worksheet(1).unwrap().ens_charts;
    assert_eq!(charts.len(), 1);
    assert_eq!(charts[0].range, "Data 1!A1:B3");
    assert!(back.workbook.worksheet(0).unwrap().ens_charts.is_empty());
}

// Формула с неверным числом аргументов (ПСТР с лишней «,» вместо «;»: «+1,255» в русской записи — число 1.255)
// не должна делать xlsx «битым» для Excel и не должна пропадать: текст формулы сохраняется строкой.
#[test]
fn test_ens_wrong_args_formula_kept_as_text() {
    let mut model = Model::new_empty("Книга1", "ru", "UTC", "ru").unwrap();
    model
        .set_user_input(0, 1, 1, "=ПСТР(\"abc\";1,255)".to_string())
        .unwrap();
    model
        .set_user_input(0, 2, 1, "=ПСТР(\"abc\";2;1)".to_string())
        .unwrap();
    model.evaluate();
    let name = "temp_ens_wrong_args.xlsx";
    save_to_xlsx(&model, name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .unwrap()
        .read_to_string(&mut xml)
        .unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(!xml.contains("#ERROR!"), "{xml}");
    assert!(
        xml.contains("t=\"inlineStr\"") && xml.contains("1.255"),
        "{xml}"
    );
    assert!(xml.contains("<f>MID(&quot;abc&quot;,2,1)</f>"), "{xml}");
}

// Файл без кэша значений формул (openpyxl и подобные: `<v></v>`) при открытии пересчитывается:
// формулы показывают результат, а не 0.
#[test]
fn test_ens_open_without_cached_values_recalculates() {
    use std::io::Write;
    let mut model = Model::new_empty("Книга1", "en", "UTC", "en").unwrap();
    model.set_user_input(0, 1, 1, "2".to_string()).unwrap();
    model.set_user_input(0, 2, 1, "3".to_string()).unwrap();
    model.set_user_input(0, 3, 1, "=A1+A2".to_string()).unwrap();
    model
        .set_user_input(0, 4, 1, "=IF(A3>4,\"big\",\"small\")".to_string())
        .unwrap();
    model.evaluate();
    let name = "temp_ens_no_cache_src.xlsx";
    let out = "temp_ens_no_cache.xlsx";
    save_to_xlsx(&model, name).unwrap();
    // Переписываем архив: в формулах значения заменяются пустым `<v></v>`.
    let mut zip = zip::ZipArchive::new(std::fs::File::open(name).unwrap()).unwrap();
    let mut writer = zip::ZipWriter::new(std::fs::File::create(out).unwrap());
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        if file.name() == "xl/worksheets/sheet1.xml" {
            let text = String::from_utf8(bytes).unwrap();
            let mut result = String::new();
            let mut rest = text.as_str();
            while let Some(position) = rest.find("</f><v>") {
                let (head, tail) = rest.split_at(position + 4);
                result.push_str(head);
                let end = tail.find("</v>").unwrap() + 4;
                result.push_str("<v></v>");
                rest = &tail[end..];
            }
            result.push_str(rest);
            // Тип ячейки: пустое значение без t="str" — число.
            let result = result.replace(" t=\"str\"", "");
            bytes = result.into_bytes();
        }
        writer
            .start_file(file.name(), zip::write::FileOptions::default())
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.finish().unwrap();
    let back = load_from_xlsx(out, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    std::fs::remove_file(out).unwrap();
    assert_eq!(back.get_formatted_cell_value(0, 3, 1).unwrap(), "5");
    assert_eq!(back.get_formatted_cell_value(0, 4, 1).unwrap(), "big");
}

// ENS-Office: галерея диаграмм: виды 3–7 сохраняются своей разметкой и читаются тем же видом.
#[test]
fn test_ens_charts_gallery_kinds() {
    use ironcalc_base::types::Chart;
    let mut model = ironcalc_base::UserModel::new_empty("Book1", "en", "UTC", "en").unwrap();
    for (r, row) in [
        ["Кв.", "План", "Факт"],
        ["1", "10", "12"],
        ["2", "20", "18"],
        ["3", "30", "33"],
    ]
    .iter()
    .enumerate()
    {
        for (c, v) in row.iter().enumerate() {
            model
                .set_user_input(0, r as i32 + 1, c as i32 + 1, v)
                .unwrap();
        }
    }
    let make = |kind: u8, range: &str, row: i32| Chart {
        kind,
        title: String::new(),
        range: range.to_string(),
        row,
        column: 2,
        dx: 0,
        dy: 0,
        width: 300,
        height: 200,
        colors: vec![],
        legend: 0,
        labels: false,
        x_title: String::new(),
        y_title: String::new(),
        y_min: None,
        y_max: None,
        no_grid: false,
        no_markers: false,
        smooth: false,
        thick: false,
    };
    let all = vec![
        make(3, "A1:C4", 6),
        make(4, "A1:C4", 12),
        make(5, "A1:C4", 18),
        make(6, "A1:B4", 24),
        make(7, "A1:C4", 30),
    ];
    assert!(model.set_charts(0, vec![make(8, "A1:C4", 6)]).is_err());
    model.set_charts(0, all.clone()).unwrap();
    let name = "temp_ens_charts_gallery.xlsx";
    save_to_xlsx(model.get_model(), name).unwrap();
    let f = std::fs::File::open(name).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut read = |n: &str| {
        let mut s = String::new();
        zip.by_name(n).unwrap().read_to_string(&mut s).unwrap();
        s
    };
    let xml: Vec<String> = (1..=5)
        .map(|i| read(&format!("xl/charts/chart{i}.xml")))
        .collect();
    let back = load_from_xlsx(name, "en", "UTC", "en").unwrap();
    std::fs::remove_file(name).unwrap();
    assert!(
        xml[0].contains("<c:barDir val=\"col\"/><c:grouping val=\"stacked\"/>")
            && xml[0].contains("<c:overlap val=\"100\"/>"),
        "{}",
        xml[0]
    );
    assert!(
        xml[1].contains("<c:barDir val=\"bar\"/><c:grouping val=\"clustered\"/>")
            && xml[1].contains("<c:axPos val=\"l\"/>"),
        "{}",
        xml[1]
    );
    assert!(xml[2].contains("<c:areaChart>"), "{}", xml[2]);
    assert!(
        xml[3].contains("<c:doughnutChart>")
            && xml[3].contains("<c:holeSize val=\"50\"/>")
            && !xml[3].contains("$C$"),
        "{}",
        xml[3]
    );
    assert!(
        xml[4].contains("<c:barDir val=\"bar\"/><c:grouping val=\"stacked\"/>"),
        "{}",
        xml[4]
    );
    let back = ironcalc_base::UserModel::from_model(back);
    assert_eq!(back.get_charts(0).unwrap(), all);
}
