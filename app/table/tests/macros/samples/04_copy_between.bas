Attribute VB_Name = "CopyBetween"
' Для чего: перенести данные между листами и из другой книги (Copy, PasteSpecial, Workbooks.Open, Close).
' Сложность: средняя. Файловые операции: открытие чужой книги.
Option Explicit

Sub ImportFromBook()
    Dim src As Workbook, p As String
    p = ThisWorkbook.Path & "\import.xlsx"
    Set src = Workbooks.Open(p, ReadOnly:=True)
    src.Worksheets(1).Range("A1").CurrentRegion.Copy
    ThisWorkbook.Worksheets("Импорт").Range("A1").PasteSpecial xlPasteValues
    Application.CutCopyMode = False
    src.Close SaveChanges:=False
    ThisWorkbook.Worksheets("Архив").Rows(2).Insert
    ThisWorkbook.Worksheets("Данные").Range("A2:D2").Cut ThisWorkbook.Worksheets("Архив").Range("A2")
End Sub
