#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Пакеты модуля чата (ставится по желанию): rpm, deb и tar.gz для установки без прав администратора.
# Модуль кладётся рядом с ENS-Dialog: /opt/ENS-Office/ENS-Dialog, там его ищет программа.
# Использование: pack-linux.sh <версия> <бинарник> <каталог результата>
set -euo pipefail
ver=${1:?версия}; bin=${2:?бинарник}; out=${3:?каталог результата}
[ -f "$bin" ] || { echo "нет бинарника $bin" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d)
pkg=ens-dialog-chat
dest=/opt/ENS-Office/ENS-Dialog
summary="Модуль чата ENS-Dialog (Matrix), ставится по желанию"
mkdir -p "${work:?}/root$dest" "${work:?}/root/DEBIAN" "${work:?}/tar/$pkg"
install -m 0755 "$bin" "$work/root$dest/$pkg"

printf '%s\n' "Package: $pkg" "Version: $ver" "Section: net" "Priority: optional" "Architecture: amd64" \
  "Maintainer: ENS-Office <noreply@ens-office.invalid>" "Homepage: https://github.com/Enz0-Matrix/ENS-Office" \
  "Description: $summary" > "$work/root/DEBIAN/control"
dpkg-deb --root-owner-group -b "$work/root" "$out/${pkg}_${ver}_amd64.deb" >/dev/null

# Служебная папка DEBIAN в rpm не нужна: копируем только opt.
printf '%s\n' "Name: $pkg" "Version: $ver" "Release: 1" "Summary: $summary" "License: AGPL-3.0-or-later" \
  "URL: https://github.com/Enz0-Matrix/ENS-Office" "BuildArch: x86_64" "AutoReqProv: no" \
  "" "%description" "$summary." "" "%install" "cp -a $work/root/opt %{buildroot}/" "" "%files" "$dest/$pkg" > "$work/$pkg.spec"
rpmbuild -bb "$work/$pkg.spec" --define "_topdir $work/rpm" --define "_rpmdir $work/rpms" --define "_build_id_links none" >/dev/null
find "$work/rpms" -name '*.rpm' -exec mv {} "$out/" \;

install -m 0755 "$bin" "$work/tar/$pkg/$pkg"
install -m 0755 "$here/install-user.sh" "$work/tar/$pkg/install-user.sh"
tar -C "$work/tar" -czf "$out/${pkg}_${ver}_linux.tar.gz" "$pkg"
rm -rf "${work:?}"
ls -l "$out"
