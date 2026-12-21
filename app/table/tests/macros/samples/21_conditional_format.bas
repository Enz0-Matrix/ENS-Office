Attribute VB_Name = "CondFormat"
' Для чего: условное форматирование средствами VBA (FormatConditions.Add, цветовые шкалы, подсветка дубликатов).
' Сложность: средняя.
Option Explicit

Sub AddRules()
    With Range("D2:D500").FormatConditions
        .Delete
        With .Add(Type:=xlCellValue, Operator:=xlGreater, Formula1:="=1000")
            .Interior.Color = RGB(255, 199, 206)
        End With
        .AddUniqueValues.DupeUnique = xlDuplicate
        .AddColorScale ColorScaleType:=3
    End With
End Sub
