; SPDX-License-Identifier: AGPL-3.0-or-later
; ENS-Office: установка в общую папку ENS-Office, внутри папка приложения (ENS-Office\ENS-Table).
; Хуки установщика Tauri (bundle.windows.nsis.installerHooks). Правила:
;  - новая установка идёт в «Program Files\ENS-Office\ENS-Table» (для установки на пользователя: «%LOCALAPPDATA%\Programs\ENS-Office\ENS-Table»);
;  - если найдена прежняя установка в «...\ENS-Table» (до 1.0.2 и Table 2.0.1), предлагаем удалить её и поставить в новую папку;
;    ответ «Нет» оставляет программу на прежнем месте и обновляет её там (ничего не переносится молча);
;  - документы, настройки и копии (%APPDATA%) установка не трогает: тихое удаление старой версии их не стирает.
; НЕ ПРОВЕРЕНО на живой Windows: написано по шаблону установщика Tauri 2, нужна проверка чистой установки, обновления и удаления.

; Окно выбора папки. Шаблон Tauri предлагает «…\ENS-Table»: страница показывается раньше хука PREINSTALL, и пользователь
; видел не ту папку, куда лягут файлы. Подменяем только предложенное по умолчанию: набранное в поле руками
; (у поля стоит признак «изменено») и папку с прежней установкой не трогаем — о ней спросит PREINSTALL.
Function .onVerifyInstDir
  Push $0
  Push $1
  Push $2
  StrCpy $2 ""
  ${If} $INSTDIR == "$PROGRAMFILES64\ENS-Table"
    StrCpy $2 "$PROGRAMFILES64\ENS-Office\ENS-Table"
  ${ElseIf} $INSTDIR == "$LOCALAPPDATA\Programs\ENS-Table"
  ${OrIf} $INSTDIR == "$LOCALAPPDATA\ENS-Table"
    StrCpy $2 "$LOCALAPPDATA\Programs\ENS-Office\ENS-Table"
  ${EndIf}
  ${If} $2 != ""
  ${AndIfNot} ${FileExists} "$INSTDIR\uninstall.exe"
    FindWindow $0 "#32770" "" $HWNDPARENT
    GetDlgItem $1 $0 1019 ; поле с папкой на странице выбора
    ${If} $1 <> 0
      SendMessage $1 0x00B8 0 0 $0 ; EM_GETMODIFY: пользователь печатал в поле
      ${If} $0 = 0
        SendMessage $1 ${WM_SETTEXT} 0 "STR:$2"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Push $R8
  Push $R9
  ${If} $INSTDIR == "$PROGRAMFILES64\ENS-Table"
    StrCpy $R8 "$PROGRAMFILES64\ENS-Table"
    StrCpy $R9 "$PROGRAMFILES64\ENS-Office\ENS-Table"
  ${ElseIf} $INSTDIR == "$LOCALAPPDATA\Programs\ENS-Table"
    StrCpy $R8 "$LOCALAPPDATA\Programs\ENS-Table"
    StrCpy $R9 "$LOCALAPPDATA\Programs\ENS-Office\ENS-Table"
  ${ElseIf} $INSTDIR == "$LOCALAPPDATA\ENS-Table"
    ; папка без Programs: так шаблон Tauri ставит «только для меня» (как в hooks.nsh других редакторов)
    StrCpy $R8 "$LOCALAPPDATA\ENS-Table"
    StrCpy $R9 "$LOCALAPPDATA\Programs\ENS-Office\ENS-Table"
  ${Else}
    ; папку выбрал пользователь (или уже стоит общая): не трогаем
    StrCpy $R8 ""
  ${EndIf}
  ${If} $R8 != ""
    ${If} ${FileExists} "$R8\uninstall.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "Найдена прежняя установка ENS-Table в папке $R8.$\r$\n$\r$\nУдалить её и установить в новую общую папку $R9? Документы и настройки не затрагиваются.$\r$\n$\r$\nНет: обновить программу на прежнем месте." /SD IDNO IDYES migrate_Table IDNO keep_Table
      migrate_Table:
        ExecWait '"$R8\uninstall.exe" /S _?=$R8'
        Delete "$R8\uninstall.exe"
        RMDir "$R8"
        StrCpy $INSTDIR "$R9"
        Goto done_Table
      keep_Table:
        Goto done_Table
    ${Else}
      StrCpy $INSTDIR "$R9"
    ${EndIf}
  ${EndIf}
  done_Table:
  ; Шаблон Tauri уже вызвал SetOutPath со старым $INSTDIR до этого хука: без этой строки файлы
  ; ложатся в прежнюю папку, а ярлык, запись об удалении и uninstall.exe идут в новую.
  SetOutPath "$INSTDIR"
  Pop $R9
  Pop $R8
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Общая папка ENS-Office остаётся, пока в ней есть другие приложения; пустую убираем.
  RMDir "$PROGRAMFILES64\ENS-Office"
  RMDir "$LOCALAPPDATA\Programs\ENS-Office"
!macroend
