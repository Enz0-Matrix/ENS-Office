Attribute VB_Name = "ChartMacro"
' Для чего: построить диаграмму по данным (ChartObjects.Add, SetSourceData, ChartType, HasTitle).
' Сложность: высокая (диаграммы Excel).
Option Explicit

Sub MakeChart()
    Dim co As ChartObject
    Set co = ActiveSheet.ChartObjects.Add(Left:=300, Top:=20, Width:=400, Height:=250)
    With co.Chart
        .SetSourceData Source:=Range("A1:B10")
        .ChartType = xlColumnClustered
        .HasTitle = True
        .ChartTitle.Text = "Продажи по месяцам"
    End With
End Sub
