Attribute VB_Name = "FormulasToValues"
' Для чего: заменить формулы выделенного диапазона их значениями (Selection, Value = Value, HasFormula).
' Сложность: простая. Использует выделение пользователя.
Option Explicit

Sub ToValues()
    If TypeName(Selection) <> "Range" Then Exit Sub
    Selection.Value = Selection.Value
    Dim c As Range, n As Long
    For Each c In Selection.Cells
        If c.HasFormula Then n = n + 1
    Next c
    MsgBox "Формул осталось: " & n
End Sub
