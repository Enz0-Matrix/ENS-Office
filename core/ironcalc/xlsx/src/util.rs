use ironcalc_base::Model;

pub fn get_metadata_sheet_index(model: &Model) -> Option<u32> {
    for (index, ws) in model.workbook.worksheets.iter().enumerate() {
        if ws.name.eq_ignore_ascii_case("METADATA") {
            return Some(index as u32);
        }
    }
    None
}

// Cheesy way to get the locale from the workbook metadata sheet
pub fn get_workbook_metadata(model: &Model) -> String {
    let metadata_sheet_index = get_metadata_sheet_index(model);
    let default_locale = "en".to_string();
    if let Some(sheet_index) = metadata_sheet_index {
        if let Ok(a1) = model.get_formatted_cell_value(sheet_index, 1, 1) {
            if a1 == "Locale" {
                match model.get_formatted_cell_value(sheet_index, 1, 2) {
                    Ok(v) if v == "en-GB" => {
                        return "en-GB".to_string();
                    }
                    _ => return default_locale,
                }
            }
        }
    }
    default_locale
}

/// `Shape::kind` (6 и далее) → имя предустановленной фигуры DrawingML (`prstGeom prst`). Виды 0–5 (прямоугольник,
/// скруглённый, эллипс, линия, стрелка-линия, надпись) разбираются отдельно.
pub const SHAPE_PRST: [(u8, &str); 15] = [
    (6, "triangle"),
    (7, "rtTriangle"),
    (8, "diamond"),
    (9, "parallelogram"),
    (10, "trapezoid"),
    (11, "pentagon"),
    (12, "hexagon"),
    (13, "star5"),
    (14, "mathPlus"),
    (15, "rightArrow"),
    (16, "leftArrow"),
    (17, "upArrow"),
    (18, "downArrow"),
    (19, "heart"),
    (20, "chevron"),
];
