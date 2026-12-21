Attribute VB_Name = "Dialogs"
' Для чего: диалоги с пользователем (MsgBox с кнопками, InputBox, Application.InputBox с выбором диапазона).
' Сложность: простая.
Option Explicit

Sub Ask()
    Dim name As String, rng As Range, ans As VbMsgBoxResult
    name = InputBox("Введите фамилию:", "Поиск", "Иванов")
    If name = "" Then Exit Sub
    Set rng = Application.InputBox("Выберите диапазон", Type:=8)
    ans = MsgBox("Обработать " & rng.Cells.Count & " ячеек для " & name & "?", vbYesNo + vbQuestion, "Подтверждение")
    If ans = vbYes Then
        rng.Value = UCase(name)
        MsgBox "Готово", vbInformation
    End If
End Sub
