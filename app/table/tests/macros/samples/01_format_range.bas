Attribute VB_Name = "FormatRange"
' Для чего: оформить шапку и подсветить значения выше порога (форматирование диапазона, условно по значению).
' Сложность: простая. Примеры типичных объектов: Range, Interior, Font, Borders, Cells, End(xlUp).
Option Explicit

Sub FormatReport()
    Dim ws As Worksheet, lastRow As Long, r As Long
    Set ws = ActiveSheet
    lastRow = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
    With ws.Range("A1:D1")
        .Font.Bold = True
        .Interior.Color = RGB(31, 78, 121)
        .Font.Color = vbWhite
        .HorizontalAlignment = xlCenter
    End With
    For r = 2 To lastRow
        If ws.Cells(r, 4).Value > 1000 Then
            ws.Cells(r, 4).Interior.Color = RGB(255, 199, 206)
        End If
    Next r
    ws.Range("A1:D" & lastRow).Borders.LineStyle = xlContinuous
    ws.Columns("A:D").AutoFit
End Sub
