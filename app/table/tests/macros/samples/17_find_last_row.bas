Attribute VB_Name = "BigData"
' Для чего: быстрая обработка большой таблицы массивом вместо цикла по ячейкам (Value в Variant, For по массиву, запись обратно).
' Сложность: средняя. Критично для скорости на 100 тыс. строк.
Option Explicit

Sub FastTotals()
    Dim v As Variant, i As Long, n As Long, t As Double
    Application.Calculation = xlCalculationManual
    n = Cells(Rows.Count, 1).End(xlUp).Row
    v = Range("A1:D" & n).Value
    For i = 2 To n
        v(i, 4) = v(i, 2) * v(i, 3)
        t = t + v(i, 4)
    Next i
    Range("A1:D" & n).Value = v
    Range("F1").Value = t
    Application.Calculation = xlCalculationAutomatic
End Sub
