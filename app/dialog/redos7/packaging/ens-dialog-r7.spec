# ENS-Dialog для РЕД ОС 7 («Муром»): окно Chromium в режиме приложения +
# помощник ens-dialog-r7 (файлы, сохранение на место, восстановление).
# Собирается в CI: rpmbuild -bb --define "_ensroot <каталог с файлами>" …

Name:           ens-dialog-r7
Version:        %{ens_version}
Release:        1
Summary:        ENS-Dialog — почтовый клиент ENS-Office для РЕД ОС 7
License:        Proprietary
URL:            https://github.com/Enz0-Matrix/ENS-Office
BuildArch:      x86_64
AutoReqProv:    no

%description
ENS-Dialog: почта ENS-Office, где переписка показана как беседа в мессенджере.
Версия для РЕД ОС 7: открывается своим окном (на основе установленного
Chromium), хранит данные в домашней папке пользователя. Предварительная версия.

%install
mkdir -p %{buildroot}/usr/bin %{buildroot}/opt/ENS-Office/ENS-Dialog %{buildroot}/usr/share/applications %{buildroot}/usr/share/icons/hicolor/128x128/apps
# Общая папка пакета ENS-Office, внутри своя папка приложения; интерфейс (ui) лежит рядом с программой.
install -m 0755 %{_ensroot}/ens-dialog-r7 %{buildroot}/opt/ENS-Office/ENS-Dialog/ens-dialog-r7
cp -r %{_ensroot}/ui %{buildroot}/opt/ENS-Office/ENS-Dialog/ui
ln -s /opt/ENS-Office/ENS-Dialog/ens-dialog-r7 %{buildroot}/usr/bin/ens-dialog-r7
install -m 0644 %{_ensroot}/ens-dialog-r7.desktop %{buildroot}/usr/share/applications/ens-dialog-r7.desktop
install -m 0644 %{_ensroot}/ens-dialog-r7.png %{buildroot}/usr/share/icons/hicolor/128x128/apps/ens-dialog-r7.png

%files
%dir /opt/ENS-Office
/opt/ENS-Office/ENS-Dialog
/usr/bin/ens-dialog-r7
/usr/share/applications/ens-dialog-r7.desktop
/usr/share/icons/hicolor/128x128/apps/ens-dialog-r7.png

%post
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :
gtk-update-icon-cache -q /usr/share/icons/hicolor >/dev/null 2>&1 || :

%postun
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :
