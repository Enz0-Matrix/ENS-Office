; SPDX-License-Identifier: AGPL-3.0-or-later
; ENS-Office: установка в общую папку ENS-Office, внутри папка приложения (ENS-Office\ENS-Slides).
; Хуки установщика Tauri (bundle.windows.nsis.installerHooks). Правила:
;  - новая установка идёт в «Program Files\ENS-Office\ENS-Slides» (для установки на пользователя: «%LOCALAPPDATA%\Programs\ENS-Office\ENS-Slides»);
;  - если найдена установка в «...\ENS-Slides» (до общей папки; так ставилась 0.1.0 «только для меня»: %LOCALAPPDATA%\ENS-Slides), предлагаем удалить её и поставить в новую папку;
;    ответ «Нет» оставляет программу на прежнем месте и обновляет её там (ничего не переносится молча);
;  - документы, настройки и копии (%APPDATA%) установка не трогает: тихое удаление старой версии их не стирает.
; НЕ ПРОВЕРЕНО на живой Windows: написано по шаблону установщика Tauri 2, нужна проверка чистой установки, обновления и удаления.

!macro NSIS_HOOK_PREINSTALL
  Push $R8
  Push $R9
  ${If} $INSTDIR == "$PROGRAMFILES64\ENS-Slides"
    StrCpy $R8 "$PROGRAMFILES64\ENS-Slides"
    StrCpy $R9 "$PROGRAMFILES64\ENS-Office\ENS-Slides"
  ${ElseIf} $INSTDIR == "$LOCALAPPDATA\Programs\ENS-Slides"
    StrCpy $R8 "$LOCALAPPDATA\Programs\ENS-Slides"
    StrCpy $R9 "$LOCALAPPDATA\Programs\ENS-Office\ENS-Slides"
  ${ElseIf} $INSTDIR == "$LOCALAPPDATA\ENS-Slides"
    ; так шаблон Tauri называет папку при установке «только для меня»
    StrCpy $R8 "$LOCALAPPDATA\ENS-Slides"
    StrCpy $R9 "$LOCALAPPDATA\Programs\ENS-Office\ENS-Slides"
  ${Else}
    ; папку выбрал пользователь (или уже стоит общая): не трогаем
    StrCpy $R8 ""
  ${EndIf}
  ${If} $R8 != ""
    ${If} ${FileExists} "$R8\uninstall.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "Найдена прежняя установка ENS-Slides в папке $R8.$\r$\n$\r$\nУдалить её и установить в новую общую папку $R9? Документы и настройки не затрагиваются.$\r$\n$\r$\nНет: обновить программу на прежнем месте." /SD IDNO IDYES migrate_Slides IDNO keep_Slides
      migrate_Slides:
        ExecWait '"$R8\uninstall.exe" /S _?=$R8'
        Delete "$R8\uninstall.exe"
        RMDir "$R8"
        StrCpy $INSTDIR "$R9"
        Goto done_Slides
      keep_Slides:
        Goto done_Slides
    ${Else}
      StrCpy $INSTDIR "$R9"
    ${EndIf}
  ${EndIf}
  done_Slides:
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
