// SPDX-License-Identifier: AGPL-3.0-or-later
// Орфография для интерфейса: простой C-интерфейс без wasm-bindgen.
// Строки передаются через память модуля в UTF-8: alloc → записать → вызвать → free.
// Обёртка на TypeScript: app/shared/src/proof/engine.ts.

use spellbook::Dictionary;

pub struct Speller {
    dict: Dictionary,
    out: String,
}

/// Выделить `n` байт для строки.
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; n].into_boxed_slice()) as *mut u8
}

/// Освободить то, что выдал `alloc(n)`.
///
/// # Safety
/// `p` и `n` — от одного вызова `alloc`.
#[no_mangle]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)));
}

unsafe fn text<'a>(p: *const u8, n: usize) -> &'a str {
    std::str::from_utf8(std::slice::from_raw_parts(p, n)).unwrap_or("")
}

/// Загрузить словарь Hunspell (aff + dic). 0 — словарь не разобран.
///
/// # Safety
/// Указатели и длины описывают живые строки в памяти модуля.
#[no_mangle]
pub unsafe extern "C" fn load(aff: *const u8, an: usize, dic: *const u8, dn: usize) -> *mut Speller {
    match Dictionary::new(text(aff, an), text(dic, dn)) {
        Ok(dict) => Box::into_raw(Box::new(Speller { dict, out: String::new() })),
        Err(_) => std::ptr::null_mut(),
    }
}

/// 1 — слово написано верно.
///
/// # Safety
/// `s` — от `load`, строка живая.
#[no_mangle]
pub unsafe extern "C" fn check(s: *mut Speller, p: *const u8, n: usize) -> u32 {
    (*s).dict.check(text(p, n)) as u32
}

/// Варианты замены через перевод строки; возвращает длину, сама строка — по `result`.
///
/// # Safety
/// `s` — от `load`, строка живая.
#[no_mangle]
pub unsafe extern "C" fn suggest(s: *mut Speller, p: *const u8, n: usize) -> usize {
    let speller = &mut *s;
    let mut list = Vec::new();
    speller.dict.suggest(text(p, n), &mut list);
    speller.out = list.join("\n");
    speller.out.len()
}

/// # Safety
/// `s` — от `load`.
#[no_mangle]
pub unsafe extern "C" fn result(s: *mut Speller) -> *const u8 {
    (*s).out.as_ptr()
}
