Attribute VB_Name = "SplitByColumn"
' Для чего: разбить таблицу по значениям столбца на отдельные файлы (Dictionary, AutoFilter, Copy, SaveAs).
' Сложность: высокая.
Option Explicit

Sub SplitFiles()
    Dim d As Object, c As Range, k As Variant, wb As Workbook
    Set d = CreateObject("Scripting.Dictionary")
    For Each c In Range("B2:B" & Cells(Rows.Count, 2).End(xlUp).Row)
        d(c.Value) = 1
    Next c
    For Each k In d.Keys
        Range("A1").CurrentRegion.AutoFilter Field:=2, Criteria1:=k
        Set wb = Workbooks.Add
        ThisWorkbook.Sheets(1).UsedRange.SpecialCells(xlCellTypeVisible).Copy wb.Sheets(1).Range("A1")
        wb.SaveAs ThisWorkbook.Path & "\" & k & ".xlsx"
        wb.Close
    Next k
    ActiveSheet.AutoFilterMode = False
End Sub
