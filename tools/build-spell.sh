#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Пересобрать app/shared/src/proof/spell.wasm из core/ens-spell.
# Нужны Rust и цель wasm32-unknown-unknown (rustup target add wasm32-unknown-unknown).
# Собранный файл хранится в репозитории: сборкам редакторов Rust для него не нужен.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
cargo build --release --target wasm32-unknown-unknown --manifest-path "$here/core/ens-spell/Cargo.toml"
cp "$here/core/ens-spell/target/wasm32-unknown-unknown/release/ens_spell.wasm" "$here/app/shared/src/proof/spell.wasm"
ls -l "$here/app/shared/src/proof/spell.wasm"
