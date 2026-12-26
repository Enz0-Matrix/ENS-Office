use serde::Serialize;
use wasm_bindgen::{
    prelude::{wasm_bindgen, JsError},
    JsValue,
};

use ironcalc_base::{
    cf_types::CfRuleInput,
    colors,
    expressions::{
        lexer::util::get_tokens as tokenizer,
        types::Area,
        utils::{column_to_number, number_to_column, quote_name as quote_name_ic},
    },
    types::{CellType, Color, Link, Style, StyleIncludes},
    worksheet::NavigationDirection,
    Blanks, BorderArea, ClipboardData, FindOptions, FoundCell, UserModel as BaseModel,
};

fn scope_of(mode: u8) -> ironcalc_base::UndoScope {
    if mode == 0 { ironcalc_base::UndoScope::Sheet } else { ironcalc_base::UndoScope::OtherSheets }
}

fn scoped_code(r: ironcalc_base::ScopedResult) -> u8 {
    match r {
        ironcalc_base::ScopedResult::Done => 0,
        ironcalc_base::ScopedResult::Nothing => 1,
        ironcalc_base::ScopedResult::Blocked => 2,
    }
}

fn to_js_error(error: String) -> JsError {
    JsError::new(&error.to_string())
}

/// Return an array with a list of all the tokens from a formula
/// This is used by the UI to color them according to a theme.
#[wasm_bindgen(js_name = "getTokens", unchecked_return_type = "MarkedToken[]")]
pub fn get_tokens(formula: &str) -> Result<JsValue, JsError> {
    let tokens = tokenizer(formula);
    serde_wasm_bindgen::to_value(&tokens).map_err(JsError::from)
}

#[wasm_bindgen(js_name = "columnNameFromNumber")]
pub fn column_name_from_number(column: i32) -> Result<String, JsError> {
    match number_to_column(column) {
        Some(c) => Ok(c),
        None => Err(JsError::new("Invalid column number")),
    }
}

#[wasm_bindgen(js_name = "columnNumberFromName")]
pub fn column_number_from_name(column: &str) -> Result<i32, JsError> {
    match column_to_number(column) {
        Ok(c) => Ok(c),
        Err(_) => Err(JsError::new("Invalid column name")),
    }
}

#[wasm_bindgen(js_name = "quoteName")]
pub fn quote_name(name: &str) -> String {
    quote_name_ic(name)
}

/// Gets all timezones
#[wasm_bindgen(js_name = "getAllTimezones")]
pub fn get_all_timezones() -> Vec<String> {
    ironcalc_base::get_all_timezones()
}

/// Gets all supported locales
#[wasm_bindgen(js_name = "getSupportedLocales")]
pub fn get_supported_locales() -> Vec<String> {
    ironcalc_base::get_supported_locales()
}

/// Returns the list of builtin themes with their color slots.
#[wasm_bindgen(js_name = "getThemeList", unchecked_return_type = "IronCalcTheme[]")]
#[allow(clippy::unwrap_used)]
pub fn get_theme_list() -> JsValue {
    serde_wasm_bindgen::to_value(&ironcalc_base::themes::builtin_themes()).unwrap()
}

/// Tint algorithm
#[wasm_bindgen(js_name = "hexWithTintToRgb")]
pub fn hex_with_tint_to_rgb(hex: &str, tint: f64) -> String {
    colors::hex_with_tint_to_rgb(hex, tint)
}

#[derive(Serialize)]
struct DefinedName {
    name: String,
    scope: Option<u32>,
    formula: String,
}

#[derive(Serialize)]
struct FmtSettings {
    currency: String,
    currency_format: String,
    short_date: String,
    short_date_example: String,
    long_date: String,
    long_date_example: String,
    number_fmt: String,
    number_example: String,
}

impl From<ironcalc_base::FmtSettings> for FmtSettings {
    fn from(settings: ironcalc_base::FmtSettings) -> Self {
        FmtSettings {
            currency: settings.currency,
            currency_format: settings.currency_format,
            short_date: settings.short_date,
            short_date_example: settings.short_date_example,
            long_date: settings.long_date,
            long_date_example: settings.long_date_example,
            number_fmt: settings.number_fmt,
            number_example: settings.number_example,
        }
    }
}

fn leak_str(s: &str) -> &'static str {
    Box::leak(s.to_owned().into_boxed_str())
}

#[wasm_bindgen]
pub struct Model {
    model: BaseModel<'static>,
}

// ENS-Office: вызов функции пользователя с чтением ячеек. Замыкание Rust живёт только на время вызова.
#[wasm_bindgen(inline_js = "export function ensCallUdf(f, name, args, context, read) { return f(name, args, context, read); }")]
extern "C" {
    #[wasm_bindgen(js_name = ensCallUdf, catch)]
    fn ens_call_udf(
        f: &js_sys::Function,
        name: &str,
        args: JsValue,
        context: JsValue,
        read: &mut dyn FnMut(u32, i32, i32, i32, i32) -> JsValue,
    ) -> Result<JsValue, JsValue>;
}

#[wasm_bindgen]
impl Model {
    #[wasm_bindgen(constructor)]
    pub fn new(
        name: &str,
        locale: &str,
        timezone: &str,
        language_id: &str,
    ) -> Result<Model, JsError> {
        let name = leak_str(name);
        let locale = leak_str(locale);
        let timezone = leak_str(timezone);
        let language_id = leak_str(language_id);
        let model =
            BaseModel::new_empty(name, locale, timezone, language_id).map_err(to_js_error)?;
        Ok(Model { model })
    }

    #[wasm_bindgen(js_name = "fromBytes")]
    pub fn from_bytes(bytes: &[u8], language_id: &str) -> Result<Model, JsError> {
        let language_id = leak_str(language_id);
        let model = BaseModel::from_bytes(bytes, language_id).map_err(to_js_error)?;
        Ok(Model { model })
    }

    /// Loads a workbook from the bytes of an xlsx file.
    /// Only available in `@ironcalc/wasm-xlsx`.
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "fromXlsx")]
    pub fn from_xlsx(
        bytes: &[u8],
        name: &str,
        locale: &str,
        timezone: &str,
        language_id: &str,
    ) -> Result<Model, JsError> {
        let workbook = ironcalc::import::load_from_xlsx_bytes(bytes, name, locale, timezone)
            .map_err(|e| to_js_error(e.to_string()))?;
        ironcalc::import::stage("tail");
        let language_id = leak_str(language_id);
        // ENS-Office: в файле без кэша значений (openpyxl и др.) формулы «не вычислены»: считаем при открытии.
        let needs_evaluation = ironcalc_base::Model::workbook_has_unevaluated_formulas(&workbook);
        let mut calc_model =
            ironcalc_base::Model::from_workbook(workbook, language_id).map_err(to_js_error)?;
        if needs_evaluation {
            calc_model.evaluate();
        }
        ironcalc::import::stage("model-build");
        Ok(Model {
            model: BaseModel::from_model(calc_model),
        })
    }

    /// ENS-Office: время по этапам последнего чтения xlsx через `fromXlsxProgress`: JSON `{"имя": мс, ...}`.
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "takeOpenStages")]
    pub fn take_open_stages() -> String {
        let parts: Vec<String> = ironcalc::import::take_stages()
            .into_iter()
            .map(|(n, ms)| format!("\"{n}\":{}", ms.round() as i64))
            .collect();
        format!("{{{}}}", parts.join(","))
    }

    /// ENS-Office: as `fromXlsx`, and `progress(sheet, sheetCount, fraction)` is called while a big sheet is read
    /// (about every 4 MB of its XML), so that a worker can show «Чтение листа 1 из 3: 35 %».
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "fromXlsxProgress")]
    pub fn from_xlsx_progress(
        bytes: &[u8],
        name: &str,
        locale: &str,
        timezone: &str,
        language_id: &str,
        progress: js_sys::Function,
    ) -> Result<Model, JsError> {
        ironcalc::import::set_clock(Some(js_sys::Date::now));
        ironcalc::import::set_progress(Some(Box::new(move |sheet, count, fraction| {
            let _ = progress.call3(
                &JsValue::NULL,
                &JsValue::from_f64(sheet as f64),
                &JsValue::from_f64(count as f64),
                &JsValue::from_f64(fraction),
            );
        })));
        let result = Self::from_xlsx(bytes, name, locale, timezone, language_id);
        ironcalc::import::set_progress(None);
        result
    }

    pub fn undo(&mut self) -> Result<(), JsError> {
        self.model.undo().map_err(to_js_error)
    }

    pub fn redo(&mut self) -> Result<(), JsError> {
        self.model.redo().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "canUndo")]
    pub fn can_undo(&self) -> bool {
        self.model.can_undo()
    }

    #[wasm_bindgen(js_name = "canRedo")]
    pub fn can_redo(&self) -> bool {
        self.model.can_redo()
    }

    #[wasm_bindgen(js_name = "pauseEvaluation")]
    pub fn pause_evaluation(&mut self) {
        self.model.pause_evaluation()
    }

    #[wasm_bindgen(js_name = "resumeEvaluation")]
    pub fn resume_evaluation(&mut self) {
        self.model.resume_evaluation()
    }

    pub fn evaluate(&mut self) {
        self.model.evaluate();
    }

    #[wasm_bindgen(js_name = "flushSendQueue")]
    pub fn flush_send_queue(&mut self) -> Vec<u8> {
        self.model.flush_send_queue()
    }

    #[wasm_bindgen(js_name = "applyExternalDiffs")]
    pub fn apply_external_diffs(&mut self, diffs: &[u8]) -> Result<(), JsError> {
        self.model.apply_external_diffs(diffs).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getCellContent")]
    pub fn get_cell_content(&self, sheet: u32, row: i32, column: i32) -> Result<String, JsError> {
        self.model
            .get_cell_content(sheet, row, column)
            .map_err(to_js_error)
    }

    /// Returns completion information for a formula being edited in a cell.
    /// `formula` is the raw cell input (it may start with `=`) and `cursor` is a
    /// char offset into it.
    #[wasm_bindgen(
        js_name = "getFormulaCompletion",
        unchecked_return_type = "CompletionContext"
    )]
    pub fn get_formula_completion(
        &mut self,
        sheet: u32,
        row: i32,
        column: i32,
        formula: &str,
        cursor: usize,
    ) -> Result<JsValue, JsError> {
        let context = self
            .model
            .formula_completion(sheet, row, column, formula, cursor)
            .map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&context).map_err(|e| to_js_error(e.to_string()))
    }

    /// Cycles the references touched by the cursor through the four
    /// absolute/relative states, Excel F4 style: A1 -> $A$1 -> A$1 -> $A1 -> A1.
    /// Returns the new text together with the new cursor start and end.
    /// `start` and `end` are char offsets into `value`.
    #[wasm_bindgen(
        js_name = "cycleReference",
        unchecked_return_type = "[string, number, number]"
    )]
    pub fn cycle_reference(
        &self,
        value: &str,
        start: usize,
        end: usize,
    ) -> Result<JsValue, JsError> {
        let result = self
            .model
            .cycle_reference(value, start, end)
            .map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&result).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "newSheet")]
    pub fn new_sheet(&mut self) -> Result<(), JsError> {
        self.model.new_sheet().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteSheet")]
    pub fn delete_sheet(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.delete_sheet(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "duplicateSheet")]
    pub fn duplicate_sheet(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.duplicate_sheet(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "hideSheet")]
    pub fn hide_sheet(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.hide_sheet(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "unhideSheet")]
    pub fn unhide_sheet(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.unhide_sheet(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "renameSheet")]
    pub fn rename_sheet(&mut self, sheet: u32, name: &str) -> Result<(), JsError> {
        self.model.rename_sheet(sheet, name).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setSheetColor")]
    pub fn set_sheet_color(
        &mut self,
        sheet: u32,
        #[wasm_bindgen(unchecked_param_type = "Color")] color: JsValue,
    ) -> Result<(), JsError> {
        let color: ironcalc_base::types::Color =
            serde_wasm_bindgen::from_value(color).unwrap_or(Color::None);
        self.model
            .set_sheet_color(sheet, &color)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "rangeClearAll")]
    pub fn range_clear_all(
        &mut self,
        sheet: u32,
        start_row: i32,
        start_column: i32,
        end_row: i32,
        end_column: i32,
    ) -> Result<(), JsError> {
        let range = Area {
            sheet,
            row: start_row,
            column: start_column,
            width: end_column - start_column + 1,
            height: end_row - start_row + 1,
        };
        self.model.range_clear_all(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "rangeClearContents")]
    pub fn range_clear_contents(
        &mut self,
        sheet: u32,
        start_row: i32,
        start_column: i32,
        end_row: i32,
        end_column: i32,
    ) -> Result<(), JsError> {
        let range = Area {
            sheet,
            row: start_row,
            column: start_column,
            width: end_column - start_column + 1,
            height: end_row - start_row + 1,
        };
        self.model.range_clear_contents(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "rangeClearFormatting")]
    pub fn range_clear_formatting(
        &mut self,
        sheet: u32,
        start_row: i32,
        start_column: i32,
        end_row: i32,
        end_column: i32,
    ) -> Result<(), JsError> {
        let range = Area {
            sheet,
            row: start_row,
            column: start_column,
            width: end_column - start_column + 1,
            height: end_row - start_row + 1,
        };
        self.model
            .range_clear_formatting(&range)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "insertRows")]
    pub fn insert_rows(&mut self, sheet: u32, row: i32, row_count: i32) -> Result<(), JsError> {
        self.model
            .insert_rows(sheet, row, row_count)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "insertColumns")]
    pub fn insert_columns(
        &mut self,
        sheet: u32,
        column: i32,
        column_count: i32,
    ) -> Result<(), JsError> {
        self.model
            .insert_columns(sheet, column, column_count)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteRows")]
    pub fn delete_rows(&mut self, sheet: u32, row: i32, row_count: i32) -> Result<(), JsError> {
        self.model
            .delete_rows(sheet, row, row_count)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteColumns")]
    pub fn delete_columns(
        &mut self,
        sheet: u32,
        column: i32,
        column_count: i32,
    ) -> Result<(), JsError> {
        self.model
            .delete_columns(sheet, column, column_count)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "moveColumns")]
    pub fn move_columns_action(
        &mut self,
        sheet: u32,
        column: i32,
        column_count: i32,
        delta: i32,
    ) -> Result<(), JsError> {
        self.model
            .move_columns_action(sheet, column, column_count, delta)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "moveRows")]
    pub fn move_rows_action(
        &mut self,
        sheet: u32,
        row: i32,
        row_count: i32,
        delta: i32,
    ) -> Result<(), JsError> {
        self.model
            .move_rows_action(sheet, row, row_count, delta)
            .map_err(to_js_error)
    }

    /// ENS-Office: влияющие ячейки — плоский список пятёрок «лист, строка1, столбец1, строка2, столбец2».
    #[wasm_bindgen(js_name = "getPrecedents")]
    pub fn get_precedents(&self, sheet: u32, row: i32, column: i32) -> Vec<i32> {
        self.model
            .ens_precedents(sheet, row, column)
            .into_iter()
            .flat_map(|a| [a.0 as i32, a.1, a.2, a.3, a.4])
            .collect()
    }

    /// ENS-Office: зависимые ячейки — плоский список троек «лист, строка, столбец».
    #[wasm_bindgen(js_name = "getDependents")]
    pub fn get_dependents(&self, sheet: u32, row: i32, column: i32) -> Vec<i32> {
        self.model
            .ens_dependents(sheet, row, column)
            .into_iter()
            .flat_map(|a| [a.0 as i32, a.1, a.2])
            .collect()
    }

    /// ENS-Office: «Вычислить формулу» по шагам (`{steps:[{formula,start,end}],result}`);
    /// `undefined` — в ячейке нет формулы.
    #[wasm_bindgen(js_name = "getEvaluationSteps", unchecked_return_type = "unknown")]
    pub fn get_evaluation_steps(&mut self, sheet: u32, row: i32, column: i32) -> Result<JsValue, JsError> {
        match self.model.ens_evaluate_steps(sheet, row, column) {
            Some(steps) => serde_wasm_bindgen::to_value(&steps).map_err(|e| JsError::new(&e.to_string())),
            None => Ok(JsValue::UNDEFINED),
        }
    }

    /// ENS-Office: сводные таблицы листа (`[{xml, definition, records, location, sourceSheet, sourceArea}]`).
    #[wasm_bindgen(js_name = "getPivots", unchecked_return_type = "unknown")]
    pub fn get_pivots(&self, sheet: u32) -> Result<JsValue, JsError> {
        let list = self.model.ens_pivots(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&list).map_err(|e| JsError::new(&e.to_string()))
    }

    /// ENS-Office: добавить (`index` = -1) или заменить сводную листа.
    #[wasm_bindgen(js_name = "setPivot")]
    pub fn set_pivot(
        &mut self,
        sheet: u32,
        index: i32,
        #[wasm_bindgen(unchecked_param_type = "unknown")] pivot: JsValue,
    ) -> Result<(), JsError> {
        let info = serde_wasm_bindgen::from_value(pivot).map_err(|e| JsError::new(&e.to_string()))?;
        self.model.ens_set_pivot(sheet, index, info).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "removePivot")]
    pub fn remove_pivot(&mut self, sheet: u32, index: u32) -> Result<(), JsError> {
        self.model.ens_remove_pivot(sheet, index).map_err(to_js_error)
    }

    /// ENS-Office: что изменено с открытия или сохранения (JSON: листы и диапазоны, заметки).
    #[wasm_bindgen(js_name = "getEnsChanges")]
    pub fn get_ens_changes(&self) -> String {
        self.model.get_ens_changes()
    }

    #[wasm_bindgen(js_name = "clearEnsChanges")]
    pub fn clear_ens_changes(&mut self) {
        self.model.clear_ens_changes()
    }

    #[wasm_bindgen(js_name = "sheetContentHash")]
    pub fn sheet_content_hash(&self, sheet: u32) -> Result<String, JsError> {
        self.model.sheet_content_hash(sheet).map_err(to_js_error)
    }

    /// ENS-Office: журнал изменений книги (JSON), хранится в xlsx.
    #[wasm_bindgen(js_name = "getChangeLog")]
    pub fn get_change_log(&self) -> String {
        self.model.get_change_log()
    }

    #[wasm_bindgen(js_name = "setChangeLog")]
    pub fn set_change_log(&mut self, json: &str) {
        self.model.set_change_log(json)
    }

    #[wasm_bindgen(js_name = "getLastModifiedBy")]
    pub fn get_last_modified_by(&self) -> String {
        self.model.get_last_modified_by()
    }

    #[wasm_bindgen(js_name = "setLastModifiedBy")]
    pub fn set_last_modified_by(&mut self, name: &str) {
        self.model.set_last_modified_by(name)
    }

    /// ENS-Office: which program wrote the file (`docProps/app.xml`, «Application»); decides whether the stored
    /// values of its formulas are trusted at once or recalculated after the file is shown.
    #[wasm_bindgen(js_name = "getApplication")]
    pub fn get_application(&self) -> String {
        self.model.get_model().workbook.metadata.application.clone()
    }

    #[wasm_bindgen(js_name = "getCreator")]
    pub fn get_creator(&self) -> String {
        self.model.get_creator()
    }

    #[wasm_bindgen(js_name = "setCreator")]
    pub fn set_creator(&mut self, name: &str) {
        self.model.set_creator(name)
    }

    /// ENS-Office: область печати листа [r1, c1, r2, c2] или пустой массив.
    #[wasm_bindgen(js_name = "getPrintArea")]
    pub fn get_print_area(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        Ok(self.model.get_print_area(sheet).map_err(to_js_error)?.map(|a| a.to_vec()).unwrap_or_default())
    }

    /// ENS-Office: задать область печати (пустой массив — убрать).
    #[wasm_bindgen(js_name = "setPrintArea")]
    pub fn set_print_area(&mut self, sheet: u32, area: Vec<i32>) -> Result<(), JsError> {
        let range = if area.len() == 4 { Some([area[0], area[1], area[2], area[3]]) } else { None };
        self.model.set_print_area(sheet, range).map_err(to_js_error)
    }

    /// ENS-Office: параметры страницы для печати (JSON), сохраняются в xlsx.
    /// ENS-Office: `[below, right]` — 1 if the outline buttons stand below the rows / right of the columns.
    #[wasm_bindgen(js_name = "getOutlineSummary")]
    pub fn get_outline_summary(&self, sheet: u32) -> Result<Vec<u8>, JsError> {
        let (below, right) = self.model.get_outline_summary(sheet).map_err(to_js_error)?;
        Ok(vec![u8::from(below), u8::from(right)])
    }

    #[wasm_bindgen(js_name = "setOutlineSummary")]
    pub fn set_outline_summary(&mut self, sheet: u32, below: bool, right: bool) -> Result<(), JsError> {
        self.model.set_outline_summary(sheet, below, right).map_err(to_js_error)
    }

    /// ENS-Office: undo limited to a sheet. `mode`: 0 — only this sheet, 1 — all sheets but this.
    /// Returns 0 — done, 1 — nothing to undo there, 2 — blocked by a structural step.
    #[wasm_bindgen(js_name = "undoScoped")]
    pub fn undo_scoped(&mut self, sheet: u32, mode: u8) -> Result<u8, JsError> {
        let r = self.model.undo_scoped(sheet, scope_of(mode)).map_err(to_js_error)?;
        Ok(scoped_code(r))
    }

    #[wasm_bindgen(js_name = "redoScoped")]
    pub fn redo_scoped(&mut self, sheet: u32, mode: u8) -> Result<u8, JsError> {
        let r = self.model.redo_scoped(sheet, scope_of(mode)).map_err(to_js_error)?;
        Ok(scoped_code(r))
    }

    #[wasm_bindgen(js_name = "canUndoScoped")]
    pub fn can_undo_scoped(&self, sheet: u32, mode: u8) -> bool {
        self.model.can_undo_scoped(sheet, scope_of(mode))
    }

    #[wasm_bindgen(js_name = "canRedoScoped")]
    pub fn can_redo_scoped(&self, sheet: u32, mode: u8) -> bool {
        self.model.can_redo_scoped(sheet, scope_of(mode))
    }

    /// ENS-Office: [row1, row2, column1, column2] repeated on every printed page (0 — none).
    #[wasm_bindgen(js_name = "getPrintTitles")]
    pub fn get_print_titles(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        Ok(self.model.get_print_titles(sheet).map_err(to_js_error)?.to_vec())
    }

    #[wasm_bindgen(js_name = "setPrintTitles")]
    pub fn set_print_titles(&mut self, sheet: u32, titles: Vec<i32>) -> Result<(), JsError> {
        let t: [i32; 4] = titles.try_into().map_err(|_| to_js_error("titles: four numbers expected".to_string()))?;
        self.model.set_print_titles(sheet, t).map_err(to_js_error)
    }

    /// ENS-Office: comments (notes) of the sheet, `[{ref, text, author}]`.
    #[wasm_bindgen(js_name = "getComments")]
    pub fn get_comments(&self, sheet: u32) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        struct C {
            #[serde(rename = "ref")]
            cell_ref: String,
            text: String,
            author: String,
        }
        let list: Vec<C> = self
            .model
            .get_comments(sheet)
            .map_err(to_js_error)?
            .into_iter()
            .map(|c| C { cell_ref: c.cell_ref, text: c.text, author: c.author_name })
            .collect();
        serde_wasm_bindgen::to_value(&list).map_err(JsError::from)
    }

    /// ENS-Office: sets the comment of a cell (an empty text deletes it).
    #[wasm_bindgen(js_name = "setComment")]
    pub fn set_comment(&mut self, sheet: u32, row: i32, column: i32, text: &str, author: &str) -> Result<(), JsError> {
        self.model.set_comment(sheet, row, column, text, author).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteComment")]
    pub fn delete_comment(&mut self, sheet: u32, row: i32, column: i32) -> Result<(), JsError> {
        self.model.delete_comment(sheet, row, column).map_err(to_js_error)
    }

    /// ENS-Office: manual page breaks, `[[after rows…], [after columns…]]`.
    #[wasm_bindgen(js_name = "getPageBreaks")]
    pub fn get_page_breaks(&self, sheet: u32) -> Result<JsValue, JsError> {
        let b = self.model.get_page_breaks(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&[b.0, b.1]).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "setPageBreak")]
    pub fn set_page_break(&mut self, sheet: u32, is_row: bool, index: i32, on: bool) -> Result<(), JsError> {
        self.model.set_page_break(sheet, is_row, index, on).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "clearPageBreaks")]
    pub fn clear_page_breaks(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.clear_page_breaks(sheet).map_err(to_js_error)
    }

    /// ENS-Office: formatted runs of a cell's text, `[{text, b, i, u, strike, sz, color, name, vert}]` or `null`.
    #[wasm_bindgen(js_name = "getRichText")]
    pub fn get_rich_text(&self, sheet: u32, row: i32, column: i32) -> Result<JsValue, JsError> {
        let r = self.model.get_rich_text(sheet, row, column).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&r).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "setRichText")]
    pub fn set_rich_text(&mut self, sheet: u32, row: i32, column: i32, runs: JsValue) -> Result<(), JsError> {
        let runs: Vec<ironcalc_base::types::RichRun> = serde_wasm_bindgen::from_value(runs).map_err(JsError::from)?;
        self.model.set_rich_text(sheet, row, column, runs).map_err(to_js_error)
    }

    /// ENS-Office: cells with a rich text in a rectangle, flat `[row, column, …]`.
    #[wasm_bindgen(js_name = "richTextCellsIn")]
    pub fn rich_text_cells_in(&self, sheet: u32, r1: i32, c1: i32, r2: i32, c2: i32) -> Result<Vec<i32>, JsError> {
        self.model.rich_text_cells_in(sheet, r1, c1, r2, c2).map_err(to_js_error)
    }

    /// ENS-Office: pictures of the sheet, `[{row, column, dx, dy, width, height, ext, name, sig}]`
    /// (`sig` changes when the picture's data changes).
    #[wasm_bindgen(js_name = "getImages")]
    pub fn get_images(&self, sheet: u32) -> Result<JsValue, JsError> {
        #[derive(Serialize)]
        struct I {
            row: i32,
            column: i32,
            dx: i32,
            dy: i32,
            width: i32,
            height: i32,
            ext: String,
            name: String,
            sig: u32,
            flip_h: bool,
            flip_v: bool,
        }
        let list: Vec<I> = self
            .model
            .get_images(sheet)
            .map_err(to_js_error)?
            .into_iter()
            .map(|i| {
                let step = (i.data.len() / 256).max(1);
                let sig = i.data.iter().step_by(step).fold(i.data.len() as u32, |h, b| h.wrapping_mul(16_777_619) ^ u32::from(*b));
                I { row: i.row, column: i.column, dx: i.dx, dy: i.dy, width: i.width, height: i.height, ext: i.ext, name: i.name, sig, flip_h: i.flip_h, flip_v: i.flip_v }
            })
            .collect();
        serde_wasm_bindgen::to_value(&list).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "getImageData")]
    pub fn get_image_data(&self, sheet: u32, index: u32) -> Result<Vec<u8>, JsError> {
        let list = self.model.get_images(sheet).map_err(to_js_error)?;
        list.get(index as usize).map(|i| i.data.clone()).ok_or_else(|| to_js_error("No such picture".to_string()))
    }

    #[wasm_bindgen(js_name = "addImage")]
    #[allow(clippy::too_many_arguments)]
    pub fn add_image(&mut self, sheet: u32, row: i32, column: i32, width: i32, height: i32, ext: &str, name: &str, data: Vec<u8>) -> Result<u32, JsError> {
        let image = ironcalc_base::types::Image { name: name.to_string(), row, column, dx: 0, dy: 0, width, height, ext: ext.to_string(), data, flip_h: false, flip_v: false };
        self.model.add_image(sheet, image).map(|i| i as u32).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "placeImage")]
    #[allow(clippy::too_many_arguments)]
    pub fn place_image(&mut self, sheet: u32, index: u32, row: i32, column: i32, dx: i32, dy: i32, width: i32, height: i32) -> Result<(), JsError> {
        self.model.place_image(sheet, index as usize, row, column, dx, dy, width, height).map_err(to_js_error)
    }

    /// ENS-Office: отразить картинку (слева направо и сверху вниз), один шаг отмены.
    #[wasm_bindgen(js_name = "setImageFlip")]
    pub fn set_image_flip(&mut self, sheet: u32, index: u32, flip_h: bool, flip_v: bool) -> Result<(), JsError> {
        self.model.set_image_flip(sheet, index as usize, flip_h, flip_v).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteImage")]
    pub fn delete_image(&mut self, sheet: u32, index: u32) -> Result<(), JsError> {
        self.model.delete_image(sheet, index as usize).map_err(to_js_error)
    }

    /// ENS-Office: drop-down lists of the sheet, `[{sqref, source, allow_blank, no_arrow, error}]`.
    #[wasm_bindgen(js_name = "getValidations")]
    pub fn get_validations(&self, sheet: u32) -> Result<JsValue, JsError> {
        let list = self.model.get_validations(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&list).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "setValidations")]
    pub fn set_validations(&mut self, sheet: u32, list: JsValue) -> Result<(), JsError> {
        let list: Vec<ironcalc_base::types::Validation> = serde_wasm_bindgen::from_value(list).map_err(JsError::from)?;
        self.model.set_validations(sheet, list).map_err(to_js_error)
    }

    /// ENS-Office: for the "warning" and "information" styles — `{style, title, message}` about a value that breaks the rule, or null.
    #[wasm_bindgen(js_name = "getValidationNotice")]
    pub fn get_validation_notice(&self, sheet: u32, row: i32, column: i32, value: &str) -> Result<JsValue, JsError> {
        serde_wasm_bindgen::to_value(&self.model.get_validation_notice(sheet, row, column, value)).map_err(JsError::from)
    }

    /// ENS-Office: the hint of the cell, `{title, message}`, or null.
    #[wasm_bindgen(js_name = "getValidationPrompt")]
    pub fn get_validation_prompt(&self, sheet: u32, row: i32, column: i32) -> Result<JsValue, JsError> {
        serde_wasm_bindgen::to_value(&self.model.get_validation_prompt(sheet, row, column)).map_err(JsError::from)
    }

    /// ENS-Office: whether the cell shows a drop-down arrow.
    #[wasm_bindgen(js_name = "hasDropdown")]
    pub fn has_dropdown(&self, sheet: u32, row: i32, column: i32) -> bool {
        self.model.has_dropdown(sheet, row, column)
    }

    /// ENS-Office: items of the cell's drop-down list (empty if none).
    #[wasm_bindgen(js_name = "getDropdownItems")]
    pub fn get_dropdown_items(&self, sheet: u32, row: i32, column: i32) -> Vec<String> {
        self.model.get_dropdown_items(sheet, row, column).unwrap_or_default()
    }

    /// ENS-Office: shapes and text boxes of the sheet.
    #[wasm_bindgen(js_name = "getShapes")]
    pub fn get_shapes(&self, sheet: u32) -> Result<JsValue, JsError> {
        let list = self.model.get_shapes(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&list).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "setShapes")]
    pub fn set_shapes(&mut self, sheet: u32, shapes: JsValue) -> Result<(), JsError> {
        let shapes: Vec<ironcalc_base::types::Shape> = serde_wasm_bindgen::from_value(shapes).map_err(JsError::from)?;
        self.model.set_shapes(sheet, shapes).map_err(to_js_error)
    }

    /// ENS-Office: charts of the sheet, `[{kind, title, range, row, column, dx, dy, width, height}]`.
    #[wasm_bindgen(js_name = "getCharts")]
    pub fn get_charts(&self, sheet: u32) -> Result<JsValue, JsError> {
        let list = self.model.get_charts(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&list).map_err(JsError::from)
    }

    #[wasm_bindgen(js_name = "setCharts")]
    pub fn set_charts(&mut self, sheet: u32, charts: JsValue) -> Result<(), JsError> {
        let charts: Vec<ironcalc_base::types::Chart> = serde_wasm_bindgen::from_value(charts).map_err(JsError::from)?;
        self.model.set_charts(sheet, charts).map_err(to_js_error)
    }

    /// ENS-Office: the numbers of a range, row by row (`NaN` — not a number).
    #[wasm_bindgen(js_name = "getRangeNumbers")]
    pub fn get_range_numbers(&self, sheet: u32, r1: i32, c1: i32, r2: i32, c2: i32) -> Result<Vec<f64>, JsError> {
        self.model.get_range_numbers(sheet, r1, c1, r2, c2).map_err(to_js_error)
    }

    /// ENS-Office: protection of the sheet (no password) and of the book structure.
    #[wasm_bindgen(js_name = "isSheetProtected")]
    pub fn is_sheet_protected(&self, sheet: u32) -> Result<bool, JsError> {
        self.model.is_sheet_protected(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "isSheetPasswordProtected")]
    pub fn is_sheet_password_protected(&self, sheet: u32) -> Result<bool, JsError> {
        self.model.is_sheet_password_protected(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setSheetProtected")]
    pub fn set_sheet_protected(&mut self, sheet: u32, on: bool) -> Result<(), JsError> {
        self.model.set_sheet_protected(sheet, on).map_err(to_js_error)
    }

    /// ENS-Office: protects the sheet with a password (empty — none); `salt` — random bytes.
    #[wasm_bindgen(js_name = "protectSheet")]
    pub fn protect_sheet(&mut self, sheet: u32, password: &str, salt: Vec<u8>, allowed: Vec<String>) -> Result<(), JsError> {
        self.model.protect_sheet_with(sheet, password, &salt, &allowed).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "unprotectSheet")]
    pub fn unprotect_sheet(&mut self, sheet: u32, password: &str) -> Result<(), JsError> {
        self.model.unprotect_sheet(sheet, password).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "isStructurePasswordProtected")]
    pub fn is_structure_password_protected(&self) -> bool {
        self.model.is_structure_password_protected()
    }

    #[wasm_bindgen(js_name = "lockStructure")]
    pub fn lock_structure(&mut self, password: &str, salt: Vec<u8>) -> Result<(), JsError> {
        self.model.lock_structure(password, &salt).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "unlockStructure")]
    pub fn unlock_structure(&mut self, password: &str) -> Result<(), JsError> {
        self.model.unlock_structure(password).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "isStructureLocked")]
    pub fn is_structure_locked(&self) -> bool {
        self.model.is_structure_locked()
    }

    #[wasm_bindgen(js_name = "setStructureLocked")]
    pub fn set_structure_locked(&mut self, on: bool) -> Result<(), JsError> {
        self.model.set_structure_locked(on).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getPageSetup")]
    pub fn get_page_setup(&self, sheet: u32) -> Result<String, JsError> {
        self.model.get_page_setup(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setPageSetup")]
    pub fn set_page_setup(&mut self, sheet: u32, json: &str) -> Result<(), JsError> {
        self.model.set_page_setup(sheet, json).map_err(to_js_error)
    }

    /// ENS-Office: отбор фильтров листа (JSON), сохраняется в xlsx.
    #[wasm_bindgen(js_name = "getFilterCriteria")]
    pub fn get_filter_criteria(&self, sheet: u32) -> Result<String, JsError> {
        self.model.get_filter_criteria(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setFilterCriteria")]
    pub fn set_filter_criteria(&mut self, sheet: u32, json: &str) -> Result<(), JsError> {
        self.model.set_filter_criteria(sheet, json).map_err(to_js_error)
    }

    /// ENS-Office: группы строк: [строка, уровень, свёрнуто 0/1, …].
    #[wasm_bindgen(js_name = "getRowOutline")]
    pub fn get_row_outline(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        self.model.get_row_outline(sheet).map_err(to_js_error)
    }

    /// ENS-Office: группы столбцов: [столбец, уровень, свёрнуто 0/1, …].
    #[wasm_bindgen(js_name = "getColumnOutline")]
    pub fn get_column_outline(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        self.model.get_column_outline(sheet).map_err(to_js_error)
    }

    /// ENS-Office: уровень группы строк r1..r2.
    #[wasm_bindgen(js_name = "setRowsOutline")]
    pub fn set_rows_outline(&mut self, sheet: u32, r1: i32, r2: i32, level: u8) -> Result<(), JsError> {
        self.model.set_rows_outline(sheet, r1, r2, level).map_err(to_js_error)
    }

    /// ENS-Office: метка «группа свёрнута» у строки рядом с группой.
    #[wasm_bindgen(js_name = "setRowCollapsed")]
    pub fn set_row_collapsed(&mut self, sheet: u32, row: i32, collapsed: bool) -> Result<(), JsError> {
        self.model.set_row_collapsed(sheet, row, collapsed).map_err(to_js_error)
    }

    /// ENS-Office: с какой строки и какого столбца начинается закреплённая область: [строка, столбец].
    #[wasm_bindgen(js_name = "getFrozenFrom")]
    pub fn get_frozen_from(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        let (row, column) = self.model.get_frozen_from(sheet).map_err(to_js_error)?;
        Ok(vec![row, column])
    }

    /// ENS-Office: задать начало закреплённой области (строка и столбец), без шага отмены.
    #[wasm_bindgen(js_name = "setFrozenFrom")]
    pub fn set_frozen_from(&mut self, sheet: u32, row: i32, column: i32) -> Result<(), JsError> {
        self.model.set_frozen_from(sheet, row, column).map_err(to_js_error)
    }

    /// ENS-Office: пакетная метка «свёрнуто» у строк, одна отмена. `flat`: [строка, 0/1, ...].
    #[wasm_bindgen(js_name = "setRowsCollapsedList")]
    pub fn set_rows_collapsed_list(&mut self, sheet: u32, flat: Vec<i32>) -> Result<(), JsError> {
        let items: Vec<(i32, bool)> = flat.chunks_exact(2).map(|c| (c[0], c[1] != 0)).collect();
        self.model.set_rows_collapsed_list(sheet, &items).map_err(to_js_error)
    }

    /// ENS-Office: то же для столбцов.
    #[wasm_bindgen(js_name = "setColumnsCollapsedList")]
    pub fn set_columns_collapsed_list(&mut self, sheet: u32, flat: Vec<i32>) -> Result<(), JsError> {
        let items: Vec<(i32, bool)> = flat.chunks_exact(2).map(|c| (c[0], c[1] != 0)).collect();
        self.model.set_columns_collapsed_list(sheet, &items).map_err(to_js_error)
    }

    /// ENS-Office: уровень группы столбцов c1..c2.
    #[wasm_bindgen(js_name = "setColumnsOutline")]
    pub fn set_columns_outline(&mut self, sheet: u32, c1: i32, c2: i32, level: u8) -> Result<(), JsError> {
        self.model.set_columns_outline(sheet, c1, c2, level).map_err(to_js_error)
    }

    /// ENS-Office: метка «группа свёрнута» у столбца рядом с группой.
    #[wasm_bindgen(js_name = "setColumnCollapsed")]
    pub fn set_column_collapsed(&mut self, sheet: u32, column: i32, collapsed: bool) -> Result<(), JsError> {
        self.model.set_column_collapsed(sheet, column, collapsed).map_err(to_js_error)
    }

    /// ENS-Office: the default font of a new book.
    #[wasm_bindgen(js_name = "setDefaultFont")]
    pub fn set_default_font(&mut self, name: &str, size: i32) {
        self.model.set_default_font(name, size);
    }

    /// ENS-Office: шрифты книги (оформление ячеек и оформленного текста), без повторов.
    #[wasm_bindgen(js_name = "usedFontNames")]
    pub fn used_font_names(&self) -> Vec<String> {
        self.model.used_font_names()
    }

    /// ENS-Office: новые книги — по центру по вертикали (формат по умолчанию).
    #[wasm_bindgen(js_name = "setDefaultVerticalCenter")]
    pub fn set_default_vertical_center(&mut self) {
        self.model.set_default_vertical_center();
    }

    /// ENS-Office: метка в истории отмены — для склейки шагов.
    #[wasm_bindgen(js_name = "undoMark")]
    pub fn undo_mark(&self) -> u32 {
        self.model.undo_mark() as u32
    }

    /// ENS-Office: все шаги после метки — одной отменой (действие на несколько диапазонов).
    #[wasm_bindgen(js_name = "mergeUndoSince")]
    pub fn merge_undo_since(&mut self, mark: u32) {
        self.model.merge_undo_since(mark as usize);
    }

    /// ENS-Office: значение ячейки в формате `code`, книга не меняется (образец в «Формате ячеек»).
    #[wasm_bindgen(js_name = "formatCellValueAs")]
    pub fn format_cell_value_as(&self, sheet: u32, row: i32, column: i32, code: &str) -> Result<String, JsError> {
        self.model.format_cell_value_as(sheet, row, column, code).map_err(to_js_error)
    }

    /// ENS-Office: число с заполнителем `*x`: `[до, знак, после]` или `undefined`.
    #[wasm_bindgen(js_name = "getCellFill")]
    pub fn get_cell_fill(&self, sheet: u32, row: i32, column: i32) -> Result<Option<Vec<String>>, JsError> {
        Ok(self
            .model
            .get_cell_fill(sheet, row, column)
            .map_err(to_js_error)?
            .map(|(left, fill, right)| vec![left, fill.to_string(), right]))
    }

    /// ENS-Office: цвет из числового формата ([Red] и т. п.): номер палитры Excel 1..56, 0 — нет.
    #[wasm_bindgen(js_name = "getFormattedCellColor")]
    pub fn get_formatted_cell_color(&self, sheet: u32, row: i32, column: i32) -> Result<i32, JsError> {
        self.model.get_formatted_cell_color(sheet, row, column).map_err(to_js_error)
    }

    /// ENS-Office: «Вставить вырезанные строки» — ровно на `delta` строк,
    /// с высотой и скрытием (одна отмена).
    #[wasm_bindgen(js_name = "moveRowsExact")]
    pub fn move_rows_exact(&mut self, sheet: u32, row: i32, row_count: i32, delta: i32) -> Result<(), JsError> {
        self.model.move_rows_exact(sheet, row, row_count, delta).map_err(to_js_error)
    }

    /// ENS-Office: «Вставить вырезанные столбцы» — с шириной и скрытием.
    #[wasm_bindgen(js_name = "moveColumnsExact")]
    pub fn move_columns_exact(&mut self, sheet: u32, column: i32, column_count: i32, delta: i32) -> Result<(), JsError> {
        self.model.move_columns_exact(sheet, column, column_count, delta).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setRowsHeight")]
    pub fn set_rows_height(
        &mut self,
        sheet: u32,
        row_start: i32,
        row_end: i32,
        height: f64,
    ) -> Result<(), JsError> {
        self.model
            .set_rows_height(sheet, row_start, row_end, height)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setColumnsWidth")]
    pub fn set_columns_width(
        &mut self,
        sheet: u32,
        column_start: i32,
        column_end: i32,
        width: f64,
    ) -> Result<(), JsError> {
        self.model
            .set_columns_width(sheet, column_start, column_end, width)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setColumnsHidden")]
    pub fn set_columns_hidden(
        &mut self,
        sheet: u32,
        column_start: i32,
        column_end: i32,
        hidden: bool,
    ) -> Result<(), JsError> {
        self.model
            .set_columns_hidden(sheet, column_start, column_end, hidden)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setRowsHidden")]
    pub fn set_rows_hidden(
        &mut self,
        sheet: u32,
        row_start: i32,
        row_end: i32,
        hidden: bool,
    ) -> Result<(), JsError> {
        self.model
            .set_rows_hidden(sheet, row_start, row_end, hidden)
            .map_err(to_js_error)
    }

    /// ENS-Office: hides or shows runs of rows at once: `runs` is
    /// `[first, last, hidden(0/1), first, last, hidden, ...]`. One undo step,
    /// one recalculation (the autofilter on long lists).
    #[wasm_bindgen(js_name = "setRowsHiddenRuns")]
    pub fn set_rows_hidden_runs(&mut self, sheet: u32, runs: Vec<i32>) -> Result<(), JsError> {
        let runs: Vec<(i32, i32, bool)> = runs.chunks_exact(3).map(|c| (c[0], c[1], c[2] != 0)).collect();
        self.model
            .set_rows_hidden_runs(sheet, &runs)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getRowHeight")]
    pub fn get_row_height(&mut self, sheet: u32, row: i32) -> Result<f64, JsError> {
        self.model.get_row_height(sheet, row).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getColumnWidth")]
    pub fn get_column_width(&mut self, sheet: u32, column: i32) -> Result<f64, JsError> {
        self.model
            .get_column_width(sheet, column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setUserInput")]
    pub fn set_user_input(
        &mut self,
        sheet: u32,
        row: i32,
        column: i32,
        input: &str,
    ) -> Result<(), JsError> {
        self.model
            .set_user_input(sheet, row, column, input)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setUserArrayFormula")]
    pub fn set_user_array_formula(
        &mut self,
        sheet: u32,
        row: i32,
        column: i32,
        width: i32,
        height: i32,
        formula: &str,
    ) -> Result<(), JsError> {
        self.model
            .set_user_array_formula(sheet, row, column, width, height, formula)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getFormattedCellValue")]
    pub fn get_formatted_cell_value(
        &self,
        sheet: u32,
        row: i32,
        column: i32,
    ) -> Result<String, JsError> {
        self.model
            .get_formatted_cell_value(sheet, row, column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getFrozenRowsCount")]
    pub fn get_frozen_rows_count(&self, sheet: u32) -> Result<i32, JsError> {
        self.model.get_frozen_rows_count(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getFrozenColumnsCount")]
    pub fn get_frozen_columns_count(&self, sheet: u32) -> Result<i32, JsError> {
        self.model
            .get_frozen_columns_count(sheet)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setFrozenRowsCount")]
    pub fn set_frozen_rows_count(&mut self, sheet: u32, count: i32) -> Result<(), JsError> {
        self.model
            .set_frozen_rows_count(sheet, count)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setFrozenColumnsCount")]
    pub fn set_frozen_columns_count(&mut self, sheet: u32, count: i32) -> Result<(), JsError> {
        self.model
            .set_frozen_columns_count(sheet, count)
            .map_err(to_js_error)
    }

    // This two are only used when we want to compute the automatic width of a column or height of a row
    #[wasm_bindgen(js_name = "getRowsWithData")]
    pub fn get_rows_with_data(&self, sheet: u32, column: i32) -> Result<Vec<i32>, JsError> {
        let sheet_data = &self
            .model
            .get_model()
            .workbook
            .worksheet(sheet)
            .map_err(to_js_error)?
            .sheet_data;
        Ok(sheet_data
            .rows()
            .into_iter()
            .filter(|row| sheet_data.cell(*row, column).is_some())
            .collect())
    }

    #[wasm_bindgen(js_name = "getColumnsWithData")]
    pub fn get_columns_with_data(&self, sheet: u32, row: i32) -> Result<Vec<i32>, JsError> {
        Ok(self
            .model
            .get_model()
            .workbook
            .worksheet(sheet)
            .map_err(to_js_error)?
            .sheet_data
            .columns_in_row(row))
    }

    /// ENS-Office: recognize dates typed into General cells.
    #[wasm_bindgen(js_name = "setRecognizeDates")]
    pub fn set_recognize_dates(&mut self, on: bool) {
        self.model.set_recognize_dates(on);
    }

    /// ENS-Office: autofilter range of the sheet [row1, column1, row2, column2] (empty: none).
    #[wasm_bindgen(js_name = "getAutoFilter")]
    pub fn get_auto_filter(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        Ok(self.model.get_auto_filter(sheet).map_err(to_js_error)?.map(|r| r.to_vec()).unwrap_or_default())
    }

    /// ENS-Office: set the autofilter range (an empty array removes it).
    #[wasm_bindgen(js_name = "setAutoFilter")]
    pub fn set_auto_filter(&mut self, sheet: u32, range: Vec<i32>) -> Result<(), JsError> {
        let r = (range.len() == 4).then(|| [range[0], range[1], range[2], range[3]]);
        self.model.set_auto_filter(sheet, r).map_err(to_js_error)
    }

    /// ENS-Office: параметры книги для отчёта о скорости (без содержимого ячеек): по листам — размеры, число
    /// формул, летучих формул (СЕГОДНЯ, СМЕЩ, ДВССЫЛ и т. п.), объединений, условного форматирования, примечаний,
    /// картинок, диаграмм, фигур, скрытых строк. Один проход по ячейкам.
    #[wasm_bindgen(js_name = "perfStats")]
    pub fn perf_stats(&self) -> Result<JsValue, JsError> {
        use ironcalc_base::types::Cell;
        const VOLATILE: [&str; 18] = [
            "NOW(", "TODAY(", "RAND(", "RANDBETWEEN(", "OFFSET(", "INDIRECT(", "INFO(", "CELL(",
            "СЕГОДНЯ(", "ТДАТА(", "СЛЧИС(", "СЛУЧМЕЖДУ(", "СМЕЩ(", "ДВССЫЛ(", "ИНФОРМ(", "ЯЧЕЙКА(", "RANDARRAY(", "СЛМАССИВ(",
        ];
        #[derive(Serialize)]
        struct SheetStats {
            index: usize,
            rows: i32,
            columns: i32,
            cells: u64,
            formulas: u64,
            volatile_formulas: u64,
            unique_formulas: usize,
            merged: usize,
            conditional_formats: usize,
            comments: usize,
            images: usize,
            charts: usize,
            shapes: usize,
            validations: usize,
            hidden_rows: usize,
            custom_rows: usize,
        }
        #[derive(Serialize)]
        struct BookStats {
            sheets: Vec<SheetStats>,
            defined_names: usize,
            tables: usize,
            shared_strings: usize,
            styles_cell_xfs: usize,
        }
        let wb = &self.model.get_model().workbook;
        let mut sheets = Vec::new();
        for (index, ws) in wb.worksheets.iter().enumerate() {
            let volatile: Vec<bool> = ws
                .shared_formulas
                .iter()
                .map(|f| {
                    let up = f.to_uppercase();
                    VOLATILE.iter().any(|v| up.contains(v))
                })
                .collect();
            let (mut cells, mut formulas, mut vol) = (0u64, 0u64, 0u64);
            let (mut max_row, mut max_col) = (0, 0);
            for (row, column, cell) in ws.sheet_data.cells() {
                cells += 1;
                max_row = max_row.max(row);
                max_col = max_col.max(column);
                let f = match &*cell {
                    Cell::CellFormula { f, .. } | Cell::ArrayFormula { f, .. } => Some(*f),
                    _ => None,
                };
                if let Some(f) = f {
                    formulas += 1;
                    if volatile.get(f as usize).copied().unwrap_or(false) {
                        vol += 1;
                    }
                }
            }
            sheets.push(SheetStats {
                index,
                rows: max_row,
                columns: max_col,
                cells,
                formulas,
                volatile_formulas: vol,
                unique_formulas: ws.shared_formulas.len(),
                merged: ws.merged_cells.len(),
                conditional_formats: ws.conditional_formatting.len(),
                comments: ws.comments.len(),
                images: ws.ens_images.len(),
                charts: ws.ens_charts.len(),
                shapes: ws.ens_shapes.len(),
                validations: ws.ens_validations.len(),
                hidden_rows: ws.rows.iter().filter(|r| r.hidden).count(),
                custom_rows: ws.rows.iter().filter(|r| r.custom_height).count(),
            });
        }
        let stats = BookStats {
            sheets,
            defined_names: wb.defined_names.len(),
            tables: wb.tables.len(),
            shared_strings: wb.shared_strings.len(),
            styles_cell_xfs: wb.styles.cell_xfs.len(),
        };
        serde_wasm_bindgen::to_value(&stats).map_err(|e| to_js_error(e.to_string()))
    }

    /// ENS-Office: used range [min_row, min_column, max_row, max_column].
    #[wasm_bindgen(js_name = "getSheetDimension")]
    pub fn get_sheet_dimension(&self, sheet: u32) -> Result<Vec<i32>, JsError> {
        self.model.get_sheet_dimension(sheet).map(|d| d.to_vec()).map_err(to_js_error)
    }

    /// ENS-Office: paste the values of the source range at the selected cell.
    #[wasm_bindgen(js_name = "pasteValues")]
    pub fn paste_values(
        &mut self,
        source_sheet: u32,
        #[wasm_bindgen(unchecked_param_type = "[number, number, number, number]")] source_range: JsValue,
        transpose: bool,
    ) -> Result<(), JsError> {
        let range: (i32, i32, i32, i32) =
            serde_wasm_bindgen::from_value(source_range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.paste_values(source_sheet, range, transpose).map_err(to_js_error)
    }

    /// ENS-Office: values of a range as texts for a paste in another workbook (rows of strings).
    #[wasm_bindgen(js_name = "valueTexts")]
    pub fn value_texts(
        &self,
        source_sheet: u32,
        #[wasm_bindgen(unchecked_param_type = "[number, number, number, number]")] source_range: JsValue,
    ) -> Result<JsValue, JsError> {
        let range: (i32, i32, i32, i32) =
            serde_wasm_bindgen::from_value(source_range).map_err(|e| to_js_error(e.to_string()))?;
        let rows = self.model.value_texts(source_sheet, range).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&rows).map_err(JsError::from)
    }

    /// ENS-Office: paste texts from `valueTexts` (possibly of another workbook) at the selected cell.
    #[wasm_bindgen(js_name = "pasteValueTexts")]
    pub fn paste_value_texts(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "string[][]")] rows: JsValue,
        transpose: bool,
    ) -> Result<(), JsError> {
        let rows: Vec<Vec<String>> = serde_wasm_bindgen::from_value(rows).map_err(|e| to_js_error(e.to_string()))?;
        self.model.paste_value_texts(&rows, transpose).map_err(to_js_error)
    }

    /// ENS-Office: sort by several columns. `keys` = [column, descending (0/1), …];
    /// `blanks`: 0 — at the end, 1 — at the beginning, 2 — as zero.
    /// `visible_only`: hidden (filtered out) rows stay in place.
    #[wasm_bindgen(js_name = "sortRangeBy")]
    pub fn sort_range_by(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] area: JsValue,
        keys: Vec<i32>,
        blanks: u8,
        visible_only: bool,
    ) -> Result<(), JsError> {
        let area: Area = serde_wasm_bindgen::from_value(area).map_err(|e| to_js_error(e.to_string()))?;
        let keys: Vec<(i32, bool)> = keys.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0], c[1] != 0)).collect();
        let blanks = match blanks { 1 => Blanks::First, 2 => Blanks::AsZero, _ => Blanks::Last };
        self.model.sort_range_by_rows(&area, &keys, blanks, visible_only).map_err(to_js_error)
    }

    /// ENS-Office: rows with a non-default height: [row, height, …] (hidden — 0).
    #[wasm_bindgen(js_name = "getRowLayout")]
    pub fn get_row_layout(&self, sheet: u32) -> Result<Vec<f64>, JsError> {
        self.model.get_row_layout(sheet).map_err(to_js_error)
    }

    /// ENS-Office: sort the rows of `area` by `key_column` (one undo step).
    #[wasm_bindgen(js_name = "sortRange")]
    pub fn sort_range(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] area: JsValue,
        key_column: i32,
        descending: bool,
    ) -> Result<(), JsError> {
        let area: Area = serde_wasm_bindgen::from_value(area).map_err(|e| to_js_error(e.to_string()))?;
        self.model.sort_range(&area, key_column, descending).map_err(to_js_error)
    }

    /// ENS-Office: cells containing `text` (shown value, or formula when `in_formulas`).
    /// `sheet` < 0 searches the whole workbook.
    #[wasm_bindgen(js_name = "findAll", unchecked_return_type = "{ sheet: number; row: number; column: number }[]")]
    pub fn find_all(
        &self,
        text: &str,
        match_case: bool,
        whole_cell: bool,
        in_formulas: bool,
        sheet: i32,
    ) -> Result<JsValue, JsError> {
        let options = FindOptions { match_case, whole_cell, in_formulas, sheet: u32::try_from(sheet).ok() };
        let found = self.model.find_all(text, options).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&found).map_err(|e| to_js_error(e.to_string()))
    }

    /// ENS-Office: replace in the content of every match (one undo step);
    /// with `only_row` > 0 — only in that cell of `sheet` ("Заменить").
    /// Returns how many cells changed.
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(js_name = "replaceAll")]
    pub fn replace_all(
        &mut self,
        text: &str,
        with: &str,
        match_case: bool,
        whole_cell: bool,
        sheet: i32,
        only_row: i32,
        only_column: i32,
    ) -> Result<u32, JsError> {
        let options = FindOptions { match_case, whole_cell, in_formulas: true, sheet: u32::try_from(sheet).ok() };
        let cells = (only_row > 0 && sheet >= 0)
            .then(|| vec![FoundCell { sheet: sheet as u32, row: only_row, column: only_column }]);
        let n = self.model.replace_all(text, with, options, cells).map_err(to_js_error)?;
        Ok(n as u32)
    }

    #[wasm_bindgen(js_name = "getRecognizeDates")]
    pub fn get_recognize_dates(&self) -> bool {
        self.model.get_recognize_dates()
    }

    #[wasm_bindgen(js_name = "updateRangeStyle")]
    pub fn update_range_style(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
        style_path: &str,
        value: &str,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .update_range_style(&range, style_path, value)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "mergeCells")]
    pub fn merge_cells(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.merge_cells(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "mergeCellsCenter")]
    pub fn merge_cells_center(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.merge_cells_center(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "mergeCellsAcross")]
    pub fn merge_cells_across(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.merge_cells_across(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "mergeCellsDown")]
    pub fn merge_cells_down(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.merge_cells_down(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "unmergeCells")]
    pub fn unmerge_cells(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] range: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(range).map_err(|e| to_js_error(e.to_string()))?;
        self.model.unmerge_cells(&range).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getMergedCells", unchecked_return_type = "MergedCell[]")]
    pub fn get_merged_cells(&self, sheet: u32) -> Result<JsValue, JsError> {
        let merged_cells = self.model.get_merged_cells(sheet).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&merged_cells).map_err(|e| to_js_error(e.to_string()))
    }

    /// ENS-Office: only the merged ranges that touch the rectangle (rows `row1..=row2`, columns `column1..=column2`).
    /// The sheet draws and hit-tests with this: a 1C export has 605 thousand merged ranges, and handing all of them to
    /// JavaScript on every frame cost 140 ms plus the walk over them there.
    #[wasm_bindgen(js_name = "getMergedCellsIn", unchecked_return_type = "MergedCell[]")]
    pub fn get_merged_cells_in(&self, sheet: u32, row1: i32, column1: i32, row2: i32, column2: i32) -> Result<JsValue, JsError> {
        // Straight from the sheet, no copy of all the ranges (the public getter clones them: 13 ms for 605 thousand).
        let all = &self
            .model
            .get_model()
            .workbook
            .worksheet(sheet)
            .map_err(to_js_error)?
            .merged_cells;
        let inside: Vec<_> = all
            .iter()
            .filter(|m| m.row <= row2 && m.last_row() >= row1 && m.column <= column2 && m.last_column() >= column1)
            .cloned()
            .collect();
        serde_wasm_bindgen::to_value(&inside).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "getCellStyle", unchecked_return_type = "ExtendedCellStyle")]
    pub fn get_cell_style(
        &mut self,
        sheet: u32,
        row: i32,
        column: i32,
    ) -> Result<JsValue, JsError> {
        let style = self
            .model
            .get_extended_cell_style(sheet, row, column)
            .map_err(to_js_error)?;

        serde_wasm_bindgen::to_value(&style).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "onPasteStyles")]
    pub fn on_paste_styles(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "CellStyle[][]")] styles: JsValue,
    ) -> Result<(), JsError> {
        let styles: &Vec<Vec<Style>> =
            &serde_wasm_bindgen::from_value(styles).map_err(|e| to_js_error(e.to_string()))?;
        self.model.on_paste_styles(styles).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getCellType")]
    pub fn get_cell_type(&self, sheet: u32, row: i32, column: i32) -> Result<i32, JsError> {
        Ok(
            match self
                .model
                .get_cell_type(sheet, row, column)
                .map_err(to_js_error)?
            {
                CellType::Number => 1,
                CellType::Text => 2,
                CellType::LogicalValue => 4,
                CellType::ErrorValue => 16,
                CellType::Array => 64,
                CellType::CompoundData => 128,
            },
        )
    }

    // I don't _think_ serializing to JsValue can't fail
    // FIXME: Remove this clippy directive
    #[wasm_bindgen(
        js_name = "getWorksheetsProperties",
        unchecked_return_type = "WorksheetProperties[]"
    )]
    #[allow(clippy::unwrap_used)]
    pub fn get_worksheets_properties(&self) -> JsValue {
        serde_wasm_bindgen::to_value(&self.model.get_worksheets_properties()).unwrap()
    }

    #[wasm_bindgen(js_name = "getSelectedSheet")]
    pub fn get_selected_sheet(&self) -> u32 {
        self.model.get_selected_sheet()
    }

    #[wasm_bindgen(js_name = "getSelectedCell")]
    pub fn get_selected_cell(&self) -> Vec<i32> {
        let (sheet, row, column) = self.model.get_selected_cell();
        vec![sheet as i32, row, column]
    }

    // I don't _think_ serializing to JsValue can't fail
    // FIXME: Remove this clippy directive
    #[wasm_bindgen(js_name = "getSelectedView", unchecked_return_type = "SelectedView")]
    #[allow(clippy::unwrap_used)]
    pub fn get_selected_view(&self) -> JsValue {
        serde_wasm_bindgen::to_value(&self.model.get_selected_view()).unwrap()
    }

    #[wasm_bindgen(js_name = "setSelectedSheet")]
    pub fn set_selected_sheet(&mut self, sheet: u32) -> Result<(), JsError> {
        self.model.set_selected_sheet(sheet).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setSelectedCell")]
    pub fn set_selected_cell(&mut self, row: i32, column: i32) -> Result<(), JsError> {
        self.model
            .set_selected_cell(row, column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setSelectedRange")]
    pub fn set_selected_range(
        &mut self,
        start_row: i32,
        start_column: i32,
        end_row: i32,
        end_column: i32,
    ) -> Result<(), JsError> {
        self.model
            .set_selected_range(start_row, start_column, end_row, end_column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setTopLeftVisibleCell")]
    pub fn set_top_left_visible_cell(
        &mut self,
        top_row: i32,
        top_column: i32,
    ) -> Result<(), JsError> {
        self.model
            .set_top_left_visible_cell(top_row, top_column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setShowGridLines")]
    pub fn set_show_grid_lines(
        &mut self,
        sheet: u32,
        show_grid_lines: bool,
    ) -> Result<(), JsError> {
        self.model
            .set_show_grid_lines(sheet, show_grid_lines)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getShowGridLines")]
    pub fn get_show_grid_lines(&mut self, sheet: u32) -> Result<bool, JsError> {
        self.model.get_show_grid_lines(sheet).map_err(to_js_error)
    }

    /// Returns the link attached to the cell or undefined if there isn't one.
    #[wasm_bindgen(js_name = "getCellLink", unchecked_return_type = "Link | undefined")]
    pub fn get_cell_link(&self, sheet: u32, row: i32, column: i32) -> Result<JsValue, JsError> {
        let link = self
            .model
            .get_cell_link(sheet, row, column)
            .map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&link).map_err(|e| to_js_error(e.to_string()))
    }

    /// Attaches a link to a cell, replacing the existing one if there was one.
    /// If `label` is given it becomes the content of the cell (the displayed text).
    /// A new link also applies the link style (underline + theme hyperlink color)
    /// to the cell. The whole operation is a single undo step.
    #[wasm_bindgen(js_name = "setCellLink")]
    pub fn set_cell_link(
        &mut self,
        sheet: u32,
        row: i32,
        column: i32,
        #[wasm_bindgen(unchecked_param_type = "Link")] link: JsValue,
        label: Option<String>,
    ) -> Result<(), JsError> {
        let link: Link =
            serde_wasm_bindgen::from_value(link).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .set_cell_link(sheet, row, column, link, label.as_deref())
            .map_err(to_js_error)
    }

    /// Removes the link attached to the cell. It is not an error if the cell has no link.
    #[wasm_bindgen(js_name = "deleteCellLink")]
    pub fn delete_cell_link(&mut self, sheet: u32, row: i32, column: i32) -> Result<(), JsError> {
        self.model
            .delete_cell_link(sheet, row, column)
            .map_err(to_js_error)
    }

    /// Returns all the links in the worksheet sorted by (row, column).
    #[wasm_bindgen(js_name = "getLinks", unchecked_return_type = "CellLink[]")]
    pub fn get_links(&self, sheet: u32) -> Result<JsValue, JsError> {
        let links = self.model.get_links_list(sheet).map_err(to_js_error)?;
        // The `CellLink` entries have the link fields flattened, which serde
        // serializes through its map machinery; the json_compatible serializer
        // produces plain JS objects for maps instead of `Map` instances.
        links
            .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
            .map_err(|e| to_js_error(e.to_string()))
    }

    /// Sets the workbook theme.
    #[wasm_bindgen(js_name = "setTheme")]
    pub fn set_theme(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "IronCalcTheme")] theme: JsValue,
    ) -> Result<(), JsError> {
        let theme: ironcalc_base::types::Theme =
            serde_wasm_bindgen::from_value(theme).map_err(|e| to_js_error(e.to_string()))?;
        self.model.set_theme(theme);
        Ok(())
    }

    /// Returns the current workbook theme.
    #[wasm_bindgen(js_name = "getTheme", unchecked_return_type = "IronCalcTheme")]
    pub fn get_theme(&self) -> Result<JsValue, JsError> {
        serde_wasm_bindgen::to_value(&self.model.get_theme())
            .map_err(|e| to_js_error(e.to_string()))
    }

    /// Resolves a `Color` value to a CSS hex string using the current workbook theme.
    /// Accepts `Color`; returns `""` for absent/None colors.
    #[wasm_bindgen(js_name = "resolveColor")]
    pub fn resolve_color(
        &self,
        #[wasm_bindgen(unchecked_param_type = "Color")] color: JsValue,
    ) -> String {
        let color: ironcalc_base::types::Color =
            serde_wasm_bindgen::from_value(color).unwrap_or(ironcalc_base::types::Color::None);
        self.model.resolve_color(&color)
    }

    #[wasm_bindgen(js_name = "autoFillRows")]
    pub fn auto_fill_rows(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] source_area: JsValue,
        to_row: i32,
    ) -> Result<(), JsError> {
        let area: Area =
            serde_wasm_bindgen::from_value(source_area).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .auto_fill_rows(&area, to_row)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "autoFillColumns")]
    pub fn auto_fill_columns(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] source_area: JsValue,
        to_column: i32,
    ) -> Result<(), JsError> {
        let area: Area =
            serde_wasm_bindgen::from_value(source_area).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .auto_fill_columns(&area, to_column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onArrowRight")]
    pub fn on_arrow_right(&mut self) -> Result<(), JsError> {
        self.model.on_arrow_right().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onArrowLeft")]
    pub fn on_arrow_left(&mut self) -> Result<(), JsError> {
        self.model.on_arrow_left().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onArrowUp")]
    pub fn on_arrow_up(&mut self) -> Result<(), JsError> {
        self.model.on_arrow_up().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onArrowDown")]
    pub fn on_arrow_down(&mut self) -> Result<(), JsError> {
        self.model.on_arrow_down().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onPageDown")]
    pub fn on_page_down(&mut self) -> Result<(), JsError> {
        self.model.on_page_down().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onPageUp")]
    pub fn on_page_up(&mut self) -> Result<(), JsError> {
        self.model.on_page_up().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onNavigateToEdgeInDirection")]
    pub fn on_navigate_to_edge_in_direction(&mut self, direction: &str) -> Result<(), JsError> {
        let direction = match direction {
            "ArrowLeft" => NavigationDirection::Left,
            "ArrowRight" => NavigationDirection::Right,
            "ArrowUp" => NavigationDirection::Up,
            "ArrowDown" => NavigationDirection::Down,
            _ => return Err(JsError::new(&format!("Invalid direction: {direction}"))),
        };
        self.model
            .on_navigate_to_edge_in_direction(direction)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setWindowWidth")]
    pub fn set_window_width(&mut self, window_width: f64) {
        self.model.set_window_width(window_width);
    }

    #[wasm_bindgen(js_name = "setWindowHeight")]
    pub fn set_window_height(&mut self, window_height: f64) {
        self.model.set_window_height(window_height);
    }

    #[wasm_bindgen(js_name = "getScrollX")]
    pub fn get_scroll_x(&self) -> Result<f64, JsError> {
        self.model.get_scroll_x().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getScrollY")]
    pub fn get_scroll_y(&self) -> Result<f64, JsError> {
        self.model.get_scroll_y().map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onExpandSelectedRange")]
    pub fn on_expand_selected_range(&mut self, key: &str) -> Result<(), JsError> {
        self.model
            .on_expand_selected_range(key)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "onAreaSelecting")]
    pub fn on_area_selecting(
        &mut self,
        target_row: i32,
        target_column: i32,
    ) -> Result<(), JsError> {
        self.model
            .on_area_selecting(target_row, target_column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "setAreaWithBorder")]
    pub fn set_area_with_border(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] area: JsValue,
        #[wasm_bindgen(unchecked_param_type = "BorderArea")] border_area: JsValue,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(area).map_err(|e| to_js_error(e.to_string()))?;
        let border: BorderArea =
            serde_wasm_bindgen::from_value(border_area).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .set_area_with_border(&range, &border)
            .map_err(|e| to_js_error(e.to_string()))?;
        Ok(())
    }

    #[wasm_bindgen(js_name = "toBytes")]
    pub fn to_bytes(&self) -> Vec<u8> {
        self.model.to_bytes()
    }

    /// Serializes the workbook to xlsx bytes.
    /// Only available in `@ironcalc/wasm-xlsx`.
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "toXlsx")]
    pub fn to_xlsx(&self) -> Result<Vec<u8>, JsError> {
        let writer = std::io::Cursor::new(Vec::new());
        let writer = ironcalc::export::save_xlsx_to_writer(self.model.get_model(), writer)
            .map_err(|e| to_js_error(e.to_string()))?;
        Ok(writer.into_inner())
    }

    /// ENS-Office: копия книги в xlsx без макросов («Сохранить как» .xlsx для книги из .xlsm).
    /// Сама книга макросы сохраняет.
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "toXlsxWithoutMacros")]
    pub fn to_xlsx_without_macros(&mut self) -> Result<Vec<u8>, JsError> {
        let parts = self.model.take_macros();
        let result = self.to_xlsx();
        self.model.restore_macros(parts);
        result
    }

    /// ENS-Office: книги-источники внешних ссылок: `[{ file, target }]`.
    #[wasm_bindgen(js_name = "externalBooks", unchecked_return_type = "{ file: string; target: string }[]")]
    #[allow(clippy::unwrap_used)]
    pub fn external_books(&self) -> JsValue {
        #[derive(serde::Serialize)]
        struct Book {
            file: String,
            target: String,
        }
        let list: Vec<Book> =
            self.model.external_books().into_iter().map(|(file, target)| Book { file, target }).collect();
        serde_wasm_bindgen::to_value(&list).unwrap()
    }

    /// ENS-Office: лист в байтах для вставки в другую книгу (ADR-012). `file` — имя этой книги
    /// (для ссылок на её другие листы), `target` — её путь на диске (пусто — неизвестен).
    #[wasm_bindgen(js_name = "exportSheet")]
    pub fn export_sheet(&mut self, sheet: u32, file: &str, target: &str) -> Result<Vec<u8>, JsError> {
        self.model.ens_export_sheet(sheet, file, target).map_err(to_js_error)
    }

    /// ENS-Office: лист из другой книги (байты `exportSheet`) перед листом `index`; одно действие
    /// отмены. Возвращает номер нового листа.
    #[wasm_bindgen(js_name = "importSheet")]
    pub fn import_sheet(&mut self, bytes: &[u8], index: u32) -> Result<u32, JsError> {
        self.model.ens_import_sheet(bytes, index).map_err(to_js_error)
    }

    /// ENS-Office: имя листа в книге-источнике и имя её файла из пакета `exportSheet`.
    #[wasm_bindgen(js_name = "sheetPackageInfo")]
    pub fn sheet_package_info(&self, bytes: &[u8]) -> Result<Vec<String>, JsError> {
        let p = ironcalc_base::ens_sheet_transfer::sheet_package_from_bytes(bytes).map_err(to_js_error)?;
        Ok(vec![p.name, p.source_file])
    }

    /// ENS-Office: листы пришли пачкой из книги `file`: ссылки между ними снова внутренние
    /// (`olds[i]` — имя в источнике, `news[i]` — здесь). Один шаг отмены.
    #[wasm_bindgen(js_name = "relinkMovedSheets")]
    pub fn relink_moved_sheets(&mut self, file: &str, olds: Vec<String>, news: Vec<String>) -> Result<usize, JsError> {
        let moved: Vec<(String, String)> = olds.into_iter().zip(news).collect();
        self.model.ens_relink_moved_sheets(file, &moved).map_err(to_js_error)
    }

    /// ENS-Office: значения прямоугольника в байтах (для «Вставить связь» в другой книге).
    #[wasm_bindgen(js_name = "rangeValues")]
    pub fn range_values(&self, sheet: u32, r1: i32, c1: i32, r2: i32, c2: i32) -> Vec<u8> {
        self.model.ens_range_values(sheet, r1, c1, r2, c2)
    }

    /// ENS-Office: значения из другой книги (`rangeValues`) — в кэш ссылок на её лист `sheet`.
    #[wasm_bindgen(js_name = "mergeExternalValues")]
    pub fn merge_external_values(&mut self, file: &str, target: &str, sheet: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.model.ens_merge_external_values(file, target, sheet, bytes).map_err(to_js_error)
    }

    /// ENS-Office: обновляет ссылки на книгу `file` из байтов её xlsx (файл читается с диска,
    /// запускать его не нужно). Возвращает листы, которых в ней нет.
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "updateExternalBook")]
    pub fn update_external_book(&mut self, file: &str, bytes: &[u8]) -> Result<Vec<String>, JsError> {
        let workbook = ironcalc::import::load_from_xlsx_bytes(bytes, file, "en", "UTC")
            .map_err(|e| to_js_error(e.to_string()))?;
        let mut source = ironcalc_base::Model::from_workbook(workbook, "en").map_err(to_js_error)?;
        source.evaluate();
        self.model.update_external_book(file, &source).map_err(to_js_error)
    }

    /// ENS-Office: открывает `.xls` (Excel 97–2003) или `.ods` (OpenDocument): листы, значения,
    /// формулы, даты. Оформление не переносится (см. `lostFeatures`).
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "fromOtherFormat")]
    pub fn from_other_format(
        bytes: &[u8],
        name: &str,
        locale: &str,
        timezone: &str,
        language_id: &str,
    ) -> Result<Model, JsError> {
        let language_id = leak_str(language_id);
        let model = ironcalc::import::load_from_other_bytes(bytes, name, locale, timezone, language_id)
            .map_err(|e| to_js_error(e.to_string()))?;
        Ok(Model { model: BaseModel::from_model(model) })
    }

    /// ENS-Office: открывает `.csv` (UTF-8 или Windows-1251; разделитель `;`, `,` или табуляция).
    #[cfg(feature = "xlsx")]
    #[wasm_bindgen(js_name = "fromCsv")]
    pub fn from_csv(
        bytes: &[u8],
        name: &str,
        locale: &str,
        timezone: &str,
        language_id: &str,
    ) -> Result<Model, JsError> {
        let language_id = leak_str(language_id);
        let model = ironcalc::import::load_from_csv_bytes(bytes, name, locale, timezone, language_id)
            .map_err(|e| to_js_error(e.to_string()))?;
        Ok(Model { model: BaseModel::from_model(model) })
    }

    /// ENS-Office: лист в CSV (значения, как видны; UTF-8 с BOM).
    #[wasm_bindgen(js_name = "sheetToCsv")]
    pub fn sheet_to_csv(&self, sheet: u32) -> Result<Vec<u8>, JsError> {
        self.model.sheet_to_csv(sheet).map_err(to_js_error)
    }

    /// ENS-Office: в книге есть макросы (сохраняются только в .xlsm).
    #[wasm_bindgen(js_name = "hasMacros")]
    pub fn has_macros(&self) -> bool {
        self.model.has_macros()
    }

    /// ENS-Office (макросы): функции VBA в формулах. `handler(name, args, context, read)` возвращает
    /// `{ value, volatile }` или `undefined` (посчитать нечем: остаётся значение из файла).
    /// `read(sheet, r1, c1, r2, c2)` читает ячейки, пока обработчик выполняется. Пустой список отключает.
    #[wasm_bindgen(js_name = "setUserFunctions")]
    pub fn set_user_functions(&mut self, names: Vec<String>, handler: js_sys::Function) {
        use ironcalc_base::udf::{UdfArg, UdfContext, UdfOutcome, UdfReader};
        let call = move |name: &str, args: &[UdfArg], context: &UdfContext, read: &mut UdfReader<'_>| -> Option<UdfOutcome> {
            let serializer = serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true);
            let js_args = serde::Serialize::serialize(args, &serializer).ok()?;
            let js_context = serde::Serialize::serialize(context, &serializer).ok()?;
            let mut reader = |sheet: u32, r1: i32, c1: i32, r2: i32, c2: i32| -> JsValue {
                read(sheet, r1, c1, r2, c2)
                    .and_then(|rows| serde::Serialize::serialize(&rows, &serializer).ok())
                    .unwrap_or(JsValue::NULL)
            };
            let result = ens_call_udf(&handler, name, js_args, js_context, &mut reader).ok()?;
            if result.is_undefined() {
                return None;
            }
            let value = js_sys::Reflect::get(&result, &JsValue::from_str("value")).ok()?;
            let volatile = js_sys::Reflect::get(&result, &JsValue::from_str("volatile")).ok()?.is_truthy();
            Some(UdfOutcome { value: serde_wasm_bindgen::from_value(value).ok()?, volatile })
        };
        self.model.set_user_functions(&names, std::rc::Rc::new(call));
    }

    /// ENS-Office (макросы): имена модулей листов (codeName) по порядку листов.
    #[wasm_bindgen(js_name = "sheetCodeNames")]
    pub fn sheet_code_names(&self) -> Vec<String> {
        self.model.sheet_code_names()
    }

    /// ENS-Office (запись макроса): формула ячейки по-английски (A1 или R1C1).
    #[wasm_bindgen(js_name = "formulaEnglish")]
    pub fn formula_english(&self, sheet: u32, row: i32, column: i32, r1c1: bool) -> Result<Option<String>, JsError> {
        self.model.formula_english(sheet, row, column, r1c1).map_err(|e| JsError::new(&e))
    }

    /// ENS-Office (макросы): английская формула в вид для `setUserInput` этой книги.
    #[wasm_bindgen(js_name = "formulaFromEnglish")]
    pub fn formula_from_english(&mut self, sheet: u32, row: i32, column: i32, formula: &str, r1c1: bool) -> Result<String, JsError> {
        self.model.formula_from_english(sheet, row, column, formula, r1c1).map_err(|e| JsError::new(&e))
    }

    /// ENS-Office (запись макроса): добавить стандартный модуль в проект VBA книги.
    #[wasm_bindgen(js_name = "addVbaModule")]
    pub fn add_vba_module(&mut self, name: &str, source: &str) -> Result<(), JsError> {
        self.model.add_vba_module(name, source).map_err(|e| JsError::new(&e))
    }

    /// ENS-Office (редактор макросов): заменить текст модуля проекта VBA.
    #[wasm_bindgen(js_name = "setVbaModule")]
    pub fn set_vba_module(&mut self, name: &str, source: &str) -> Result<(), JsError> {
        self.model.set_vba_module(name, source).map_err(|e| JsError::new(&e))
    }

    /// ENS-Office: модули макросов `[{ name, kind, source }]` только для чтения (код не выполняется).
    #[wasm_bindgen(js_name = "vbaModules")]
    pub fn vba_modules(&self) -> Result<JsValue, JsError> {
        let mods = self.model.vba_modules().map_err(|e| JsError::new(&e))?;
        serde_wasm_bindgen::to_value(&mods).map_err(JsError::from)
    }

    /// ENS-Office: потоки форм `[{ name, files: [{ path, data }] }]`, разбор в интерфейсе.
    #[wasm_bindgen(js_name = "vbaForms")]
    pub fn vba_forms(&self) -> Result<JsValue, JsError> {
        let forms = self.model.vba_forms().map_err(|e| JsError::new(&e))?;
        serde_wasm_bindgen::to_value(&forms).map_err(JsError::from)
    }

    /// ENS-Office: что было в открытом файле и не будет сохранено (список по-русски).
    #[wasm_bindgen(js_name = "lostFeatures")]
    pub fn lost_features(&self) -> Vec<String> {
        self.model.lost_features()
    }

    #[wasm_bindgen(js_name = "getName")]
    pub fn get_name(&self) -> String {
        self.model.get_name()
    }

    #[wasm_bindgen(js_name = "setName")]
    pub fn set_name(&mut self, name: &str) {
        self.model.set_name(name);
    }

    #[wasm_bindgen(js_name = "copyToClipboard", unchecked_return_type = "Clipboard")]
    pub fn copy_to_clipboard(&self) -> Result<JsValue, JsError> {
        let data = self
            .model
            .copy_to_clipboard()
            .map_err(|e| to_js_error(e.to_string()))?;

        serde_wasm_bindgen::to_value(&data).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "pasteFromClipboard")]
    pub fn paste_from_clipboard(
        &mut self,
        source_sheet: u32,
        #[wasm_bindgen(unchecked_param_type = "[number, number, number, number]")]
        source_range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "ClipboardData")] clipboard: JsValue,
        is_cut: bool,
    ) -> Result<(), JsError> {
        let source_range: (i32, i32, i32, i32) =
            serde_wasm_bindgen::from_value(source_range).map_err(|e| to_js_error(e.to_string()))?;
        let clipboard: ClipboardData =
            serde_wasm_bindgen::from_value(clipboard).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .paste_from_clipboard(source_sheet, source_range, &clipboard, is_cut)
            .map_err(|e| to_js_error(e.to_string()))
    }

    /// ENS-Office: paste cells copied in another workbook (values, formulas, styles, links).
    #[wasm_bindgen(js_name = "pasteFromOtherBook")]
    pub fn paste_from_other_book(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "[number, number, number, number]")] source_range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "ClipboardData")] clipboard: JsValue,
    ) -> Result<(), JsError> {
        let source_range: (i32, i32, i32, i32) =
            serde_wasm_bindgen::from_value(source_range).map_err(|e| to_js_error(e.to_string()))?;
        let clipboard: ClipboardData =
            serde_wasm_bindgen::from_value(clipboard).map_err(|e| to_js_error(e.to_string()))?;
        self.model.paste_from_other_book(source_range, &clipboard).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "pasteCsvText")]
    pub fn paste_csv_string(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Area")] area: JsValue,
        csv: &str,
    ) -> Result<(), JsError> {
        let range: Area =
            serde_wasm_bindgen::from_value(area).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .paste_csv_string(&range, csv)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(
        js_name = "getDefinedNameList",
        unchecked_return_type = "DefinedName[]"
    )]
    pub fn get_defined_name_list(&self) -> Result<JsValue, JsError> {
        let data: Vec<DefinedName> = self
            .model
            .get_defined_name_list()
            .iter()
            .map(|s| DefinedName {
                name: s.0.to_owned(),
                scope: s.1,
                formula: s.2.to_owned(),
            })
            .collect();
        serde_wasm_bindgen::to_value(&data).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "newDefinedName")]
    pub fn new_defined_name(
        &mut self,
        name: &str,
        scope: Option<u32>,
        formula: &str,
    ) -> Result<(), JsError> {
        self.model
            .new_defined_name(name, scope, formula)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "updateDefinedName")]
    pub fn update_defined_name(
        &mut self,
        name: &str,
        scope: Option<u32>,
        new_name: &str,
        new_scope: Option<u32>,
        new_formula: &str,
    ) -> Result<(), JsError> {
        self.model
            .update_defined_name(name, scope, new_name, new_scope, new_formula)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "deleteDefinedName")]
    pub fn delete_definedname(&mut self, name: &str, scope: Option<u32>) -> Result<(), JsError> {
        self.model
            .delete_defined_name(name, scope)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "getLastNonEmptyInRowBeforeColumn")]
    pub fn get_last_non_empty_in_row_before_column(
        &self,
        sheet: u32,
        row: i32,
        column: i32,
    ) -> Result<Option<i32>, JsError> {
        self.model
            .get_last_non_empty_in_row_before_column(sheet, row, column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "getFirstNonEmptyInRowAfterColumn")]
    pub fn get_first_non_empty_in_row_after_column(
        &self,
        sheet: u32,
        row: i32,
        column: i32,
    ) -> Result<Option<i32>, JsError> {
        self.model
            .get_first_non_empty_in_row_after_column(sheet, row, column)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "isValidDefinedName")]
    pub fn is_valid_defined_name(
        &mut self,
        name: &str,
        scope: Option<u32>,
        formula: &str,
    ) -> Result<(), JsError> {
        match self.model.is_valid_defined_name(name, scope, formula) {
            Ok(_) => Ok(()),
            Err(e) => Err(to_js_error(e.to_string())),
        }
    }

    #[wasm_bindgen(js_name = "setTimezone")]
    pub fn set_timezone(&mut self, timezone: &str) -> Result<(), JsError> {
        self.model
            .set_timezone(timezone)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "setLocale")]
    pub fn set_locale(&mut self, locale: &str) -> Result<(), JsError> {
        self.model
            .set_locale(locale)
            .map_err(|e| to_js_error(e.to_string()))
    }

    /// Gets the timezone of the model
    #[wasm_bindgen(js_name = "getTimezone")]
    pub fn get_timezone(&self) -> String {
        self.model.get_timezone()
    }

    /// Gets the locale of the model
    #[wasm_bindgen(js_name = "getLocale")]
    pub fn get_locale(&self) -> String {
        self.model.get_locale()
    }

    /// Gets the language of the model
    #[wasm_bindgen(js_name = "getLanguage")]
    pub fn get_language(&self) -> String {
        self.model.get_language()
    }

    /// Sets the language of the model
    #[wasm_bindgen(js_name = "setLanguage")]
    pub fn set_language(&mut self, language: &str) -> Result<(), JsError> {
        self.model
            .set_language(language)
            .map_err(|e| to_js_error(e.to_string()))
    }

    /// Gets Settings format info
    #[wasm_bindgen(js_name = "getFmtSettings", unchecked_return_type = "FmtSettings")]
    pub fn get_fmt_settings(&self) -> Result<JsValue, JsError> {
        let settings: FmtSettings = self.model.get_fmt_settings().into();
        serde_wasm_bindgen::to_value(&settings).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(
        js_name = "getCellArrayStructure",
        unchecked_return_type = "CellArrayStructure"
    )]
    pub fn get_cell_array_structure(
        &self,
        sheet: u32,
        row: i32,
        column: i32,
    ) -> Result<JsValue, JsError> {
        let cell_structure = self
            .model
            .get_cell_array_structure(sheet, row, column)
            .map_err(|e| to_js_error(e.to_string()))?;
        serde_wasm_bindgen::to_value(&cell_structure).map_err(JsError::from)
    }

    // -----------------------------------------------------------------------
    // Conditional formatting
    // -----------------------------------------------------------------------

    #[wasm_bindgen(
        js_name = "getConditionalFormattingList",
        unchecked_return_type = "ConditionalFormattingView[]"
    )]
    pub fn get_conditional_formatting_list(&self, sheet: u32) -> Result<JsValue, JsError> {
        let list = self
            .model
            .get_conditional_formatting_list(sheet)
            .map_err(|e| to_js_error(e.to_string()))?;
        serde_wasm_bindgen::to_value(&list).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "addConditionalFormatting")]
    pub fn add_conditional_formatting(
        &mut self,
        sheet: u32,
        range: &str,
        #[wasm_bindgen(unchecked_param_type = "CfRuleInput")] rule: JsValue,
    ) -> Result<(), JsError> {
        let rule: CfRuleInput =
            serde_wasm_bindgen::from_value(rule).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .add_conditional_formatting(sheet, range, rule)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(
        js_name = "getDxfForConditionalFormatting",
        unchecked_return_type = "Dxf | null"
    )]
    pub fn get_dxf_for_conditional_formatting(
        &self,
        sheet: u32,
        index: u32,
    ) -> Result<JsValue, JsError> {
        let dxf = self
            .model
            .get_dxf_for_conditional_formatting(sheet, index)
            .map_err(|e| to_js_error(e.to_string()))?;
        serde_wasm_bindgen::to_value(&dxf).map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "deleteConditionalFormatting")]
    pub fn delete_conditional_formatting(&mut self, sheet: u32, index: u32) -> Result<(), JsError> {
        self.model
            .delete_conditional_formatting(sheet, index)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "updateConditionalFormatting")]
    pub fn update_conditional_formatting(
        &mut self,
        sheet: u32,
        index: u32,
        new_range: &str,
        #[wasm_bindgen(unchecked_param_type = "CfRuleInput")] new_rule: JsValue,
    ) -> Result<(), JsError> {
        let new_rule: CfRuleInput =
            serde_wasm_bindgen::from_value(new_rule).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .update_conditional_formatting(sheet, index, new_range, new_rule)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "raiseConditionalFormattingPriority")]
    pub fn raise_conditional_formatting_priority(
        &mut self,
        sheet: u32,
        index: u32,
    ) -> Result<(), JsError> {
        self.model
            .raise_conditional_formatting_priority(sheet, index)
            .map_err(|e| to_js_error(e.to_string()))
    }

    #[wasm_bindgen(js_name = "lowerConditionalFormattingPriority")]
    pub fn lower_conditional_formatting_priority(
        &mut self,
        sheet: u32,
        index: u32,
    ) -> Result<(), JsError> {
        self.model
            .lower_conditional_formatting_priority(sheet, index)
            .map_err(|e| to_js_error(e.to_string()))
    }

    // Named styles

    #[wasm_bindgen(js_name = "getNamedStyleList", unchecked_return_type = "string[]")]
    pub fn get_named_style_list(&self) -> Vec<String> {
        self.model.get_named_style_list()
    }

    #[wasm_bindgen(js_name = "getNamedStyle", unchecked_return_type = "CellStyle")]
    pub fn get_named_style(&self, name: &str) -> Result<JsValue, JsError> {
        let style = self.model.get_named_style(name).map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&style).map_err(|e| to_js_error(e.to_string()))
    }

    /// Returns which formatting categories the named style includes.
    #[wasm_bindgen(
        js_name = "getNamedStyleIncludes",
        unchecked_return_type = "StyleIncludes"
    )]
    pub fn get_named_style_includes(&self, name: &str) -> Result<JsValue, JsError> {
        let includes = self
            .model
            .get_named_style_includes(name)
            .map_err(to_js_error)?;
        serde_wasm_bindgen::to_value(&includes).map_err(|e| to_js_error(e.to_string()))
    }

    /// Creates a new named style. `includes` selects which formatting
    /// categories the style carries.
    #[wasm_bindgen(js_name = "createNamedStyle")]
    pub fn create_named_style(
        &mut self,
        name: &str,
        #[wasm_bindgen(unchecked_param_type = "CellStyle")] style: JsValue,
        #[wasm_bindgen(unchecked_param_type = "StyleIncludes")] includes: JsValue,
    ) -> Result<(), JsError> {
        let style: Style =
            serde_wasm_bindgen::from_value(style).map_err(|e| to_js_error(e.to_string()))?;
        let includes: StyleIncludes =
            serde_wasm_bindgen::from_value(includes).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .create_named_style(name, &style, includes)
            .map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "deleteNamedStyle")]
    pub fn delete_named_style(&mut self, name: &str) -> Result<(), JsError> {
        self.model.delete_named_style(name).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "updateNamedStyle")]
    pub fn update_named_style(
        &mut self,
        name: &str,
        new_name: &str,
        #[wasm_bindgen(unchecked_param_type = "CellStyle")] style: JsValue,
        #[wasm_bindgen(unchecked_param_type = "StyleIncludes")] includes: JsValue,
    ) -> Result<(), JsError> {
        let style: Style =
            serde_wasm_bindgen::from_value(style).map_err(|e| to_js_error(e.to_string()))?;
        let includes: StyleIncludes =
            serde_wasm_bindgen::from_value(includes).map_err(|e| to_js_error(e.to_string()))?;
        self.model
            .update_named_style(name, new_name, &style, includes)
            .map_err(to_js_error)
    }

    /// Returns all Excel built-in named styles as a `NamedStyle[]`.
    /// These are always available regardless of whether the workbook uses them.
    #[wasm_bindgen(
        js_name = "getBuiltinNamedStyles",
        unchecked_return_type = "NamedStyle[]"
    )]
    pub fn get_builtin_named_styles(&self) -> Result<JsValue, JsError> {
        #[derive(serde::Serialize)]
        struct NamedStyleEntry {
            name: String,
            style: Style,
        }
        let entries: Vec<NamedStyleEntry> = self
            .model
            .get_builtin_named_styles()
            .into_iter()
            .map(|(name, style)| NamedStyleEntry { name, style })
            .collect();
        serde_wasm_bindgen::to_value(&entries).map_err(|e| to_js_error(e.to_string()))
    }

    /// Applies a named style to the current selection.
    /// If the style is a built-in not yet in the workbook, it is added first.
    #[wasm_bindgen(js_name = "onApplyNamedStyle")]
    pub fn on_apply_named_style(&mut self, name: &str) -> Result<(), JsError> {
        self.model.on_apply_named_style(name).map_err(to_js_error)
    }

    #[wasm_bindgen(js_name = "moveSheet")]
    pub fn move_sheet(&mut self, sheet: u32, new_index: u32) -> Result<(), JsError> {
        self.model.move_sheet(sheet, new_index).map_err(to_js_error)
    }
}
