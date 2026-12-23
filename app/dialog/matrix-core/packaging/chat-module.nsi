; SPDX-License-Identifier: AGPL-3.0-or-later
; Установщик модуля чата ENS-Dialog: кладёт ens-dialog-chat.exe в папку установленной ENS-Dialog.
; Сборка: makensis /INPUTCHARSET UTF8 /DVERSION=x.y.z /DBINARY=путь /DOUTFILE=путь chat-module.nsi
; НЕ ПРОВЕРЕНО на живой Windows.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
Name "Модуль чата ENS-Dialog ${VERSION}"
OutFile "${OUTFILE}"
RequestExecutionLevel highest

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ENS-Dialog"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Function .onInit
  SetRegView 64
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 == ""
    ReadRegStr $0 HKLM "${KEY}" "InstallLocation"
  ${EndIf}
  ; Tauri записывает путь в кавычках.
  StrCpy $1 $0 1
  ${If} $1 == '"'
    StrCpy $0 $0 -1 1
  ${EndIf}
  ${If} $0 == ""
    StrCpy $0 "$PROGRAMFILES64\ENS-Office\ENS-Dialog"
  ${EndIf}
  StrCpy $INSTDIR $0
FunctionEnd

Section
  ${IfNot} ${FileExists} "$INSTDIR\ens-dialog.exe"
    MessageBox MB_ICONSTOP "В этой папке нет ENS-Dialog. Сначала установите её или выберите её папку." /SD IDOK
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR"
  File "/oname=ens-dialog-chat.exe" "${BINARY}"
SectionEnd
