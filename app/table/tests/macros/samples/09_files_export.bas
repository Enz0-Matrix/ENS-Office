Attribute VB_Name = "FilesExport"
' Для чего: сохранить копию, экспорт в CSV и PDF, обойти файлы папки (SaveAs, SaveCopyAs, ExportAsFixedFormat, Dir).
' Сложность: средняя-высокая. Файловая система: основная причина ограничений безопасности.
Option Explicit

Sub ExportAll()
    Dim f As String, p As String, n As Long
    p = ThisWorkbook.Path & "\out\"
    If Dir(p, vbDirectory) = "" Then MkDir p
    ThisWorkbook.Worksheets("Отчёт").ExportAsFixedFormat xlTypePDF, p & "report.pdf"
    ThisWorkbook.SaveCopyAs p & "backup.xlsx"
    ThisWorkbook.Worksheets("Данные").Copy
    ActiveWorkbook.SaveAs p & "data.csv", xlCSV
    ActiveWorkbook.Close False
    f = Dir(p & "*.xlsx")
    Do While f <> ""
        n = n + 1
        f = Dir()
    Loop
    MsgBox "Файлов: " & n
End Sub
