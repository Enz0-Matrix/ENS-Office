#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# rpm и deb приложения ENS-Office для Linux с установкой в общую папку /opt/ENS-Office/ENS-<Приложение>.
# Бандлер Tauri кладёт программу в /usr/bin и не умеет /opt/ENS-Office/..., поэтому rpm и deb собираем сами из его бинарника.
# Имя пакета то же, что у пакета бандлера (ens-text, ens-table): обновление заменяет прежний пакет, его файлы удаляются.
# Использование: tools/pack-linux.sh <text|table|slides|dialog|pdf> <версия> <бинарник> <значок 128x128.png> <каталог результата>
# Нужны dpkg-deb (deb) и rpmbuild (rpm); чего нет, то пропускается с предупреждением.
set -euo pipefail
app=${1:?приложение: text, table, slides, dialog или pdf}; ver=${2:?версия}; bin=${3:?бинарник}; icon=${4:?значок}; out=${5:?каталог результата}
here=$(cd "$(dirname "$0")/.." && pwd)
case "$app" in
  text)  App=Text;  summary="ENS-Text — текстовый редактор ENS-Office (совместим с Word)";;
  table) App=Table; summary="ENS-Table — редактор таблиц ENS-Office (совместим с Excel)";;
  pdf) App=PDF; summary="ENS-PDF — просмотр и правка PDF (ENS-Office)";;
  dialog) App=Dialog; summary="ENS-Dialog — почта ENS-Office: переписка как в мессенджере";;
  slides) App=Slides; summary="ENS-Slides — редактор презентаций ENS-Office (совместим с PowerPoint)";;
  *) echo "неизвестное приложение: $app" >&2; exit 2;;
esac
pkg="ens-$app"; dest="/opt/ENS-Office/ENS-$App"
section=editors; [ "$app" = dialog ] && section=mail
desktop="$here/app/$app/linux/$pkg.desktop"
[ -f "$bin" ] && [ -f "$icon" ] && [ -f "$desktop" ] || { echo "нет бинарника, значка или .desktop" >&2; exit 2; }
mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d)
stage="$work/root"
mkdir -p "$stage$dest" "$stage/usr/bin" "$stage/usr/share/applications" "$stage/usr/share/icons/hicolor/128x128/apps"
install -m 0755 "$bin" "$stage$dest/$pkg"
ln -s "$dest/$pkg" "$stage/usr/bin/$pkg"
install -m 0644 "$desktop" "$stage/usr/share/applications/$pkg.desktop"
install -m 0644 "$icon" "$stage/usr/share/icons/hicolor/128x128/apps/$pkg.png"

if command -v dpkg-deb >/dev/null; then
  mkdir -p "$stage/DEBIAN"
  cat > "$stage/DEBIAN/control" <<EOF
Package: $pkg
Version: $ver
Section: $section
Priority: optional
Architecture: amd64
Depends: libwebkit2gtk-4.1-0, libgtk-3-0
Maintainer: ENS-Office <noreply@ens-office.invalid>
Homepage: https://github.com/Enz0-Matrix/ENS-Office
Description: $summary
 Работает без интернета.
EOF
  printf '#!/bin/sh\nupdate-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :\ngtk-update-icon-cache -q /usr/share/icons/hicolor >/dev/null 2>&1 || :\nexit 0\n' > "$stage/DEBIAN/postinst"
  cp "$stage/DEBIAN/postinst" "$stage/DEBIAN/postrm"
  chmod 0755 "$stage/DEBIAN/postinst" "$stage/DEBIAN/postrm"
  dpkg-deb --root-owner-group -b "$stage" "$out/ENS-${App}_${ver}_amd64.deb" >/dev/null
  rm -rf "$stage/DEBIAN"
  echo "deb: $out/ENS-${App}_${ver}_amd64.deb"
else
  echo "::warning::dpkg-deb не найден, deb не собран" >&2
fi

if command -v rpmbuild >/dev/null; then
  cat > "$work/$pkg.spec" <<EOF
Name:           $pkg
Version:        $ver
Release:        1
Summary:        $summary
License:        AGPL-3.0-or-later
URL:            https://github.com/Enz0-Matrix/ENS-Office
BuildArch:      x86_64
AutoReqProv:    no
Requires:       webkit2gtk4.1, gtk3

%description
$summary
Работает без интернета.

%install
cp -a $stage/. %{buildroot}/

%files
%dir /opt/ENS-Office
$dest
/usr/bin/$pkg
/usr/share/applications/$pkg.desktop
/usr/share/icons/hicolor/128x128/apps/$pkg.png

%post
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :
gtk-update-icon-cache -q /usr/share/icons/hicolor >/dev/null 2>&1 || :

%postun
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :
EOF
  rpmbuild -bb "$work/$pkg.spec" --define "_topdir $work/rpm" --define "_rpmdir $out" --define "_build_id_links none" >/dev/null
  find "$out" -name '*.rpm' -exec mv {} "$out/" \; 2>/dev/null || true
  echo "rpm: $out/$pkg-$ver-1.x86_64.rpm"
else
  echo "::warning::rpmbuild не найден, rpm не собран" >&2
fi
