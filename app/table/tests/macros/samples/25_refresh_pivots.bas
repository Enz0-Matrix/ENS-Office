Attribute VB_Name = "RefreshPivots"
' Для чего: обновить сводные таблицы и подключения, пересчитать книгу (PivotTables, RefreshAll, Calculate).
' Сложность: высокая (сводные таблицы).
Option Explicit

Sub RefreshAllReports()
    Dim ws As Worksheet, pt As PivotTable
    ThisWorkbook.RefreshAll
    For Each ws In ThisWorkbook.Worksheets
        For Each pt In ws.PivotTables
            pt.PivotCache.Refresh
        Next pt
    Next ws
    Application.CalculateFull
End Sub
