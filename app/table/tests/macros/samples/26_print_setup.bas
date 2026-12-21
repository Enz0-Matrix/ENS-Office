Attribute VB_Name = "PrintSetup"
' Для чего: настроить и напечатать листы (PageSetup, PrintArea, PrintOut, PrintPreview).
' Сложность: средняя.
Option Explicit

Sub PrintReport()
    With ActiveSheet.PageSetup
        .Orientation = xlLandscape
        .PrintArea = "$A$1:$F$50"
        .Zoom = False
        .FitToPagesWide = 1
        .CenterFooter = "Стр. &P из &N"
    End With
    ActiveSheet.PrintOut Copies:=1
End Sub
