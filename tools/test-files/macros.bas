Attribute VB_Name = "Module1"
Option Explicit

' Проверка макросов. Каждая строка на листе «Результаты»: что проверяли, получено, ожидается.
Private Sub Итог(r As Long, что As String, получено As Variant, ожидается As Variant)
    With ThisWorkbook.Worksheets("Результаты")
        .Cells(r, 1).Value = что
        .Cells(r, 2).Value = получено
        .Cells(r, 3).Value = ожидается
        If CStr(получено) = CStr(ожидается) Then .Cells(r, 4).Value = "да" Else .Cells(r, 4).Value = "НЕТ"
    End With
End Sub

Sub ПроверитьВсё()
    Dim ws As Worksheet, r As Long, i As Long, s As Long, a(1 To 5) As Long
    Dim d As Object, c As New Collection, k As Variant, t As String
    Set ws = ThisWorkbook.Worksheets("Результаты")
    ws.Range("A2:D40").ClearContents
    r = 2
    For i = 1 To 100: s = s + i: Next i
    Итог r, "Цикл For: сумма 1..100", s, 5050: r = r + 1
    i = 0
    Do While i * i < 50: i = i + 1: Loop
    Итог r, "Цикл Do While", i, 8: r = r + 1
    t = "ENS-Office"
    Итог r, "Строки: Left, Mid, Len", Left(t, 3) & "|" & Mid(t, 5, 6) & "|" & Len(t), "ENS|Office|10": r = r + 1
    Итог r, "Split и Join", Join(Split("а;б;в", ";"), "+"), "а+б+в": r = r + 1
    For i = 1 To 5: a(i) = i * i: Next i
    Итог r, "Массив", a(1) + a(5), 26: r = r + 1
    Set d = CreateObject("Scripting.Dictionary")
    d("яблоко") = 2: d("груша") = 3: d("яблоко") = d("яблоко") + 1
    Итог r, "Dictionary", d("яблоко") & "," & d.Count, "3,2": r = r + 1
    c.Add 10: c.Add 20
    Итог r, "Collection", c(1) + c(2), 30: r = r + 1
    Select Case 7
        Case 1 To 5: t = "мало"
        Case Is > 5: t = "много"
    End Select
    Итог r, "Select Case", t, "много": r = r + 1
    Итог r, "WorksheetFunction.Sum", Application.WorksheetFunction.Sum(ThisWorkbook.Worksheets("Данные").Range("B2:B6")), 150: r = r + 1
    Итог r, "Последняя строка End(xlUp)", ThisWorkbook.Worksheets("Данные").Cells(1000, 1).End(xlUp).Row, 6: r = r + 1
    On Error Resume Next
    i = 1 / 0
    Итог r, "Обработка ошибки деления", Err.Number, 11: r = r + 1
    Err.Clear
    On Error GoTo 0
    ws.Columns("A:D").AutoFit
    MsgBox "Готово. Откройте лист «Результаты»: в столбце D везде должно быть «да».", vbInformation
End Sub

' Функция для формулы: =УдвоитьСумму(Данные!B2:B6) должна дать 300.
Public Function УдвоитьСумму(r As Range) As Double
    Dim c As Range
    For Each c In r.Cells
        УдвоитьСумму = УдвоитьСумму + c.Value * 2
    Next c
End Function

Sub Окна()
    Dim имя As String
    имя = InputBox("Введите любое слово", "Проверка InputBox", "проба")
    If MsgBox("Вы ввели: " & имя & ". Показать ещё раз?", vbYesNo + vbQuestion) = vbYes Then MsgBox имя
End Sub

Sub ОформитьДанные()
    With ThisWorkbook.Worksheets("Данные")
        .Range("A1:B1").Font.Bold = True
        .Range("A1:B1").Interior.Color = RGB(221, 235, 247)
        .Range("A1:B6").Borders.LineStyle = xlContinuous
        .Range("B2:B6").NumberFormat = "#,##0.00"
    End With
    MsgBox "На листе «Данные»: шапка жирная с голубой заливкой, рамки, два знака после запятой. Отмена: Ctrl+Z."
End Sub

Sub ПостроитьДиаграмму()
    Dim co As ChartObject
    With ThisWorkbook.Worksheets("Данные")
        .Activate
        Set co = .ChartObjects.Add(250, 20, 320, 200)
        co.Chart.SetSourceData .Range("A1:B6")
        co.Chart.ChartType = xlColumnClustered
        co.Chart.HasTitle = True
        co.Chart.ChartTitle.Text = "Из макроса"
    End With
End Sub

' Всё ниже просит разрешения (в ENS-Table) и работает только в установленной программе.
Sub СписокФайлов()
    Dim f As String, n As Long
    f = Dir(ThisWorkbook.Path & Application.PathSeparator & "*.*")
    Do While f <> ""
        n = n + 1
        f = Dir()
    Loop
    MsgBox "Файлов в папке книги: " & n
End Sub

Sub КопияЛиста()
    ThisWorkbook.Worksheets("Данные").Copy
    ActiveWorkbook.SaveAs ThisWorkbook.Path & Application.PathSeparator & "Данные-копия.xlsx"
    ActiveWorkbook.Close
    MsgBox "Рядом с книгой появился файл «Данные-копия.xlsx»."
End Sub

Sub ЧерновикПисьма()
    Dim m As Object
    Set m = CreateObject("Outlook.Application").CreateItem(0)
    m.To = "test@example.com"
    m.Subject = "Проверка из макроса"
    m.Body = "Это черновик. Отправлять не нужно."
    m.Display
End Sub
