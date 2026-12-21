Attribute VB_Name = "ProtectSheets"
' Для чего: защитить или снять защиту со всех листов, скрыть и показать листы (Protect, Unprotect, Visible).
' Сложность: простая.
Option Explicit

Sub ProtectAll()
    Dim ws As Worksheet
    For Each ws In ActiveWorkbook.Worksheets
        ws.Protect Password:="1234", UserInterfaceOnly:=True
        If Left(ws.Name, 1) = "_" Then ws.Visible = xlSheetVeryHidden
    Next ws
End Sub
