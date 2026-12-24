; SPDX-License-Identifier: AGPL-3.0-or-later
; Стенд для проверки hooks.nsh: повторяет порядок шаблона Tauri NSIS (installMode both) — hooks подключаются до
; определений и страниц, папку задаёт MultiUser.nsh. Ничего не устанавливает: пишет выбранную папку в файл.
;   makensis -DHOOKS=<hooks.nsh> -DPRODUCT=ENS-PDF -DOUT=<test.exe> harness.nsi
Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include "${HOOKS}"
!define PRODUCTNAME "${PRODUCT}"
!define KEY "Software\ENS-Office-test\${PRODUCTNAME}"
Name "${PRODUCTNAME}"
OutFile "${OUT}"
InstallDir "placeholder\${PRODUCTNAME}"
!define MULTIUSER_MUI
!define MULTIUSER_INSTALLMODE_INSTDIR "${PRODUCTNAME}"
!define MULTIUSER_INSTALLMODE_COMMANDLINE
!define MULTIUSER_USE_PROGRAMFILES64
!define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_KEY "${KEY}"
!define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_VALUENAME "CurrentUser"
!define MULTIUSER_INSTALLMODE_FUNCTION RestorePreviousInstallLocation
!define MULTIUSER_EXECUTIONLEVEL Highest
!include MultiUser.nsh
!insertmacro MULTIUSER_PAGE_INSTALLMODE
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
Function .onInit
  ${If} $INSTDIR == "placeholder\${PRODUCTNAME}"
    Call RestorePreviousInstallLocation
  ${EndIf}
  !insertmacro MULTIUSER_INIT
FunctionEnd
Function RestorePreviousInstallLocation
  ReadRegStr $4 SHCTX "${KEY}" ""
  StrCmp $4 "" +2 0
    StrCpy $INSTDIR $4
FunctionEnd
Section
  SetOutPath $INSTDIR
  !insertmacro NSIS_HOOK_PREINSTALL
  FileOpen $0 "$TEMP\ens-nsis-test.txt" w
  FileWriteUTF16LE $0 "$INSTDIR"
  FileClose $0
  SetAutoClose true
SectionEnd
