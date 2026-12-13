#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Сверка собственного разбора .ods с LibreOffice (ADR-033): LibreOffice сохраняет .ods как .xlsx,
# `ods_compare` сравнивает с тем, что прочитал наш разбор. Использование: tools/ods-vs-libreoffice.sh файл.ods|файл.xls…
set -euo pipefail
export LANG=C.UTF-8
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
for f in "$@"; do
  abs="$(realpath "$f")"
  soffice --headless --convert-to xlsx --outdir "$tmp" "$abs" >/dev/null 2>&1
  x="$tmp/$(basename "${abs%.*}").xlsx"
  (cd "$root/core/ironcalc/xlsx" && cargo run -q --example ods_compare -- "$abs" "$x" 2>&1 | grep -v "^warning\|^ *|\|^ *=\|^ *-->\|^[0-9 ]*|\|^$") || fail=1
done
exit $fail
