Attribute VB_Name = "SummarySheets"
' Для чего: свести данные со всех листов книги на лист «Сводка» (Worksheets, Count, Add, перебор листов).
' Сложность: средняя.
Option Explicit

Sub BuildSummary()
    Dim ws As Worksheet, sm As Worksheet, i As Long
    Application.ScreenUpdating = False
    On Error Resume Next
    Application.DisplayAlerts = False
    ThisWorkbook.Worksheets("Сводка").Delete
    Application.DisplayAlerts = True
    On Error GoTo 0
    Set sm = ThisWorkbook.Worksheets.Add(Before:=ThisWorkbook.Worksheets(1))
    sm.Name = "Сводка"
    i = 2
    For Each ws In ThisWorkbook.Worksheets
        If ws.Name <> sm.Name Then
            sm.Cells(i, 1).Value = ws.Name
            sm.Cells(i, 2).Value = Application.WorksheetFunction.Sum(ws.Range("C:C"))
            sm.Cells(i, 3).Formula = "=COUNTA('" & ws.Name & "'!A:A)"
            i = i + 1
        End If
    Next ws
    Application.ScreenUpdating = True
End Sub
