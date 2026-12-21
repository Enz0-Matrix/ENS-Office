Attribute VB_Name = "RemoveBlankRows"
' Для чего: удалить пустые строки и столбцы данных (SpecialCells, цикл снизу вверх, Delete).
' Сложность: простая-средняя.
Option Explicit

Sub DeleteBlankRows()
    Dim r As Long, last As Long
    last = ActiveSheet.UsedRange.Rows.Count
    For r = last To 1 Step -1
        If Application.WorksheetFunction.CountA(Rows(r)) = 0 Then Rows(r).Delete
    Next r
    On Error Resume Next
    Range("A1:A1000").SpecialCells(xlCellTypeBlanks).EntireRow.Delete
End Sub
