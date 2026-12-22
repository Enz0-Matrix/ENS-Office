Attribute VB_Name = "FuelReport"
' Учёт топлива по рейсам: литры и стоимость, итоги по водителям и ведомость в Word.
' Только обычные объекты Excel и Word: тот же макрос рассчитан на настоящий Excel и на ENS-Table.
Option Explicit

Sub РасчётТоплива()
    Dim ws As Worksheet, last As Long, i As Long
    Set ws = ThisWorkbook.Worksheets("Рейсы")
    last = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
    If last < 2 Then
        MsgBox "На листе «Рейсы» нет данных."
        Exit Sub
    End If
    For i = 2 To last
        ws.Cells(i, 8).Formula = "=ROUND(E" & i & "*F" & i & "/100,2)"
        ws.Cells(i, 9).Formula = "=ROUND(H" & i & "*G" & i & ",2)"
    Next i
    ws.Range("H2:I" & last).NumberFormat = "#,##0.00"
    ws.Range("A1:I1").Font.Bold = True
    ws.Range("A1:I1").Interior.Color = RGB(221, 235, 247)
    ws.Range("A1:I" & last).Borders.LineStyle = xlContinuous
    ws.Columns("A:I").AutoFit
    ИтогиПоВодителям
    MsgBox "Расчёт готов. Рейсов: " & (last - 1)
End Sub

Sub ИтогиПоВодителям()
    Dim ws As Worksheet, res As Worksheet, drivers As Object
    Dim last As Long, i As Long, r As Long, name As Variant
    Set ws = ThisWorkbook.Worksheets("Рейсы")
    Set res = ThisWorkbook.Worksheets("Итоги")
    last = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
    Set drivers = CreateObject("Scripting.Dictionary")
    For i = 2 To last
        name = ws.Cells(i, 2).Value
        If Not drivers.Exists(name) Then drivers.Add name, 0
    Next i
    res.Range("A1:D100").ClearContents
    res.Range("A1").Value = "Водитель"
    res.Range("B1").Value = "Км"
    res.Range("C1").Value = "Литры"
    res.Range("D1").Value = "Сумма, руб."
    r = 2
    For Each name In drivers.Keys
        res.Cells(r, 1).Value = name
        res.Cells(r, 2).Formula = "=SUMIF(Рейсы!B:B,A" & r & ",Рейсы!E:E)"
        res.Cells(r, 3).Formula = "=SUMIF(Рейсы!B:B,A" & r & ",Рейсы!H:H)"
        res.Cells(r, 4).Formula = "=SUMIF(Рейсы!B:B,A" & r & ",Рейсы!I:I)"
        r = r + 1
    Next name
    res.Cells(r, 1).Value = "Всего"
    res.Cells(r, 2).Formula = "=SUM(B2:B" & r - 1 & ")"
    res.Cells(r, 3).Formula = "=SUM(C2:C" & r - 1 & ")"
    res.Cells(r, 4).Formula = "=SUM(D2:D" & r - 1 & ")"
    res.Range("C2:D" & r).NumberFormat = "#,##0.00"
    res.Range("A1:D1").Font.Bold = True
    res.Range("A" & r & ":D" & r).Font.Bold = True
    res.Range("A1:D" & r).Borders.LineStyle = xlContinuous
    res.Columns("A:D").AutoFit
End Sub

Sub ВедомостьВWord()
    Dim res As Worksheet, wd As Object, doc As Object
    Dim last As Long, i As Long, k As Long, line As String
    РасчётТоплива
    Set res = ThisWorkbook.Worksheets("Итоги")
    last = res.Cells(res.Rows.Count, 1).End(xlUp).Row
    Set wd = CreateObject("Word.Application")
    Set doc = wd.Documents.Open(ThisWorkbook.Path & "\Ведомость-шаблон.docx")
    doc.Paragraphs(2).Range.Text = "Составлена " & Format(Date, "dd.mm.yyyy") & vbCr
    k = 3
    For i = 2 To last - 1
        line = (i - 1) & ". " & res.Cells(i, 1).Value & ": " & res.Cells(i, 2).Value & " км, " _
            & Format(res.Cells(i, 3).Value, "0.00") & " л, " & Format(res.Cells(i, 4).Value, "0.00") & " руб."
        doc.Paragraphs(k).Range.InsertAfter line & vbCr
        k = k + 1
    Next i
    doc.Paragraphs(k + 2).Range.Text = "Всего: " & Format(res.Cells(last, 3).Value, "0.00") & " л на сумму " _
        & Format(res.Cells(last, 4).Value, "0.00") & " руб." & vbCr
    doc.SaveAs ThisWorkbook.Path & "\Ведомость.docx"
    doc.Close
    wd.Quit
End Sub
