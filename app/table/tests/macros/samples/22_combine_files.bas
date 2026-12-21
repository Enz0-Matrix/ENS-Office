Attribute VB_Name = "CombineFiles"
' Для чего: собрать все книги папки в листы одной книги (Dir, Workbooks.Open, Copy After, Close).
' Сложность: средняя-высокая. Файловая система.
Option Explicit

Sub CombineFolder()
    Dim p As String, f As String, wb As Workbook
    p = ThisWorkbook.Path & "\inbox\"
    f = Dir(p & "*.xlsx")
    Do While f <> ""
        Set wb = Workbooks.Open(p & f)
        wb.Worksheets(1).Copy After:=ThisWorkbook.Sheets(ThisWorkbook.Sheets.Count)
        ActiveSheet.Name = Left(f, 25)
        wb.Close False
        f = Dir()
    Loop
End Sub
