//! ENS-Office: активный лист переживает круг «открыть, сохранить, открыть».
#![allow(clippy::unwrap_used)]

use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx_bytes;
use ironcalc_base::Model;

fn round(m: &Model) -> Model<'static> {
    let bytes = save_xlsx_to_writer(m, std::io::Cursor::new(Vec::new()))
        .unwrap()
        .into_inner();
    let w = load_from_xlsx_bytes(&bytes, "x", "en", "UTC").unwrap();
    Model::from_workbook(w, "en").unwrap()
}

fn selected(m: &Model) -> u32 {
    m.workbook.views.get(&0).map_or(0, |v| v.sheet)
}

#[test]
fn active_sheet_survives_round_trip() {
    let mut m = Model::new_empty("x", "en", "UTC", "en").unwrap();
    m.new_sheet();
    m.new_sheet();
    for tab in [2u32, 1, 0] {
        m.workbook.views.get_mut(&0).unwrap().sheet = tab;
        let again = round(&m);
        assert_eq!(selected(&again), tab);
        assert_eq!(selected(&round(&again)), tab);
    }
}
