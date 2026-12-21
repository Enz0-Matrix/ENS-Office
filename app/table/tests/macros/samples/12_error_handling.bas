Attribute VB_Name = "ErrorHandling"
' Для чего: обработка ошибок (On Error GoTo, Resume Next, Err.Number, Err.Description, Exit Sub).
' Сложность: средняя. Для интерпретатора важна точная семантика Resume/GoTo.
Option Explicit

Sub Safe()
    Dim x As Double
    On Error GoTo Fail
    x = 1 / CDbl(Range("A1").Value)
    Range("B1").Value = x
    Exit Sub
Fail:
    If Err.Number = 11 Then
        Range("B1").Value = "деление на ноль"
        Resume Next
    End If
    MsgBox "Ошибка " & Err.Number & ": " & Err.Description, vbCritical
End Sub
