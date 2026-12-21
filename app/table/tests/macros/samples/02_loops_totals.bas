Attribute VB_Name = "LoopsTotals"
' Для чего: пройти по строкам, накопить итоги по категориям, вывести в соседний столбец (For, For Each, Do While, Dictionary).
' Сложность: простая-средняя.
Option Explicit

Sub TotalsByCategory()
    Dim ws As Worksheet, r As Long, d As Object, k As Variant, out As Long
    Set ws = ThisWorkbook.Worksheets("Данные")
    Set d = CreateObject("Scripting.Dictionary")
    r = 2
    Do While ws.Cells(r, 1).Value <> ""
        d(ws.Cells(r, 1).Value) = d(ws.Cells(r, 1).Value) + ws.Cells(r, 3).Value
        r = r + 1
    Loop
    out = 2
    For Each k In d.Keys
        ws.Cells(out, 6).Value = k
        ws.Cells(out, 7).Value = d(k)
        out = out + 1
    Next k
    Dim c As Range, s As Double
    For Each c In ws.Range("C2:C" & r - 1)
        If IsNumeric(c.Value) Then s = s + c.Value
    Next c
    ws.Range("G1").Value = s
End Sub
