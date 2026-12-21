Attribute VB_Name = "StringsDates"
' Для чего: строковые и датовые функции, массивы (Left, Mid, InStr, Replace, Format, DateAdd, DateDiff, Array, UBound).
' Сложность: простая-средняя.
Option Explicit

Sub Normalize()
    Dim arr As Variant, v As Variant, i As Long, s As String
    arr = Range("A2:A100").Value
    For i = 1 To UBound(arr, 1)
        s = Trim(Replace(CStr(arr(i, 1)), Chr(160), " "))
        If InStr(s, ",") > 0 Then s = Left(s, InStr(s, ",") - 1) & Mid(s, InStr(s, ",") + 1)
        arr(i, 1) = UCase(Left(s, 1)) & LCase(Mid(s, 2))
    Next i
    Range("A2:A100").Value = arr
    Range("C1").Value = Format(DateAdd("m", 1, Date), "dd.mm.yyyy")
    Range("C2").Value = DateDiff("d", DateSerial(2026, 1, 1), Date)
    Range("C3").Value = Format(1234.5, "#,##0.00")
End Sub
