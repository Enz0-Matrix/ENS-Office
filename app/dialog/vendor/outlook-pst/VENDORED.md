# Копия outlook-pst 1.2.0 с одной правкой

Источник: https://github.com/microsoft/outlook-pst-rs, пакет crates.io `outlook-pst` 1.2.0, лицензия MIT (файл `LICENSE`).
Примеры и зависимости для разработки убраны.

Правка (`src/ltp/heap.rs`, `HeapNodePageMap::new`): несовпадение `cFree` с вычисленным числом свободных ячеек
больше не считается ошибкой. Без этого из `enron.pst` (набор проверок `pst-extractor`) не читалось ни одно письмо.

Когда исправление появится в самой библиотеке, удалить эту папку и блоки `[patch.crates-io]` в
`mail-core`, `src-tauri` и `redos7`.
