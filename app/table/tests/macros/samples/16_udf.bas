Attribute VB_Name = "Udf"
' Для чего: пользовательские функции для формул листа: =СуммаПрописью(A1), =ВНачалоМесяца(A1), =Склей(A1:A5;", ").
' Сложность: простая-средняя. Вызываются из ячеек, не должны менять книгу.
Option Explicit

Function ВНачалоМесяца(d As Date) As Date
    ВНачалоМесяца = DateSerial(Year(d), Month(d), 1)
End Function

Function Склей(rng As Range, sep As String) As String
    Dim c As Range, s As String
    For Each c In rng.Cells
        If c.Value <> "" Then s = s & IIf(s = "", "", sep) & c.Value
    Next c
    Склей = s
End Function
