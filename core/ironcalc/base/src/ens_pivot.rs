//! ENS-Office: доступ интерфейса к сводным таблицам листа. Сама сводная (расчёт и XML) строится
//! в интерфейсе (`app/table/src/pivot.ts`); значения лежат в обычных ячейках, здесь хранится описание.

use crate::types::{Pivot, PivotCache};
use crate::user_model::UserModel;

/// Сводная листа вместе с кэшем, как её видит интерфейс.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PivotInfo {
    pub xml: String,
    pub definition: String,
    #[serde(default)]
    pub records: String,
    /// `[строка1, столбец1, строка2, столбец2]`.
    pub location: [i32; 4],
    /// Номер листа-источника (нет — источник задан именем или лист удалён).
    pub source_sheet: Option<u32>,
    pub source_area: Option<[i32; 4]>,
}

impl UserModel<'_> {
    pub fn ens_pivots(&self, sheet: u32) -> Result<Vec<PivotInfo>, String> {
        let workbook = &self.model.workbook;
        let worksheet = workbook.worksheet(sheet)?;
        Ok(worksheet
            .ens_pivots
            .iter()
            .map(|p| {
                let cache = workbook
                    .ens_pivot_caches
                    .iter()
                    .find(|c| c.cache_id == p.cache_id);
                PivotInfo {
                    xml: p.xml.clone(),
                    definition: cache.map(|c| c.definition.clone()).unwrap_or_default(),
                    records: cache
                        .map(|c| String::from_utf8_lossy(&c.records).into_owned())
                        .unwrap_or_default(),
                    location: p.location,
                    source_sheet: cache.and_then(|c| c.source_sheet).and_then(|id| {
                        workbook
                            .worksheets
                            .iter()
                            .position(|w| w.sheet_id == id)
                            .map(|i| i as u32)
                    }),
                    source_area: cache.and_then(|c| c.source_area),
                }
            })
            .collect())
    }

    /// Добавляет (`index` = -1) или заменяет сводную листа. Кэш у неё всегда свой: прежний
    /// убирается, когда им больше никто не пользуется. В `xml` метка `{cacheId}` заменяется номером.
    pub fn ens_set_pivot(&mut self, sheet: u32, index: i32, info: PivotInfo) -> Result<(), String> {
        let workbook = &mut self.model.workbook;
        let source_sheet = match info.source_sheet {
            Some(s) => Some(workbook.worksheet(s)?.sheet_id),
            None => None,
        };
        let cache_id = workbook
            .ens_pivot_caches
            .iter()
            .map(|c| c.cache_id)
            .max()
            .unwrap_or(0)
            + 1;
        let pivot = Pivot {
            cache_id,
            xml: info.xml.replace("{cacheId}", &cache_id.to_string()),
            location: info.location,
            num_fmts: Vec::new(),
        };
        let worksheet = workbook.worksheet_mut(sheet)?;
        match usize::try_from(index) {
            Ok(i) => {
                *worksheet
                    .ens_pivots
                    .get_mut(i)
                    .ok_or("Сводной таблицы нет")? = pivot;
            }
            Err(_) => worksheet.ens_pivots.push(pivot),
        }
        workbook.ens_pivot_caches.push(PivotCache {
            cache_id,
            definition: info.definition,
            records: info.records.into_bytes(),
            source_sheet,
            source_area: info.source_area,
            num_fmts: Vec::new(),
        });
        self.ens_drop_unused_caches();
        Ok(())
    }

    pub fn ens_remove_pivot(&mut self, sheet: u32, index: u32) -> Result<(), String> {
        let worksheet = self.model.workbook.worksheet_mut(sheet)?;
        if (index as usize) < worksheet.ens_pivots.len() {
            worksheet.ens_pivots.remove(index as usize);
        }
        self.ens_drop_unused_caches();
        Ok(())
    }

    fn ens_drop_unused_caches(&mut self) {
        let workbook = &mut self.model.workbook;
        let used: Vec<u32> = workbook
            .worksheets
            .iter()
            .flat_map(|w| w.ens_pivots.iter().map(|p| p.cache_id))
            .collect();
        workbook
            .ens_pivot_caches
            .retain(|c| used.contains(&c.cache_id));
    }
}
