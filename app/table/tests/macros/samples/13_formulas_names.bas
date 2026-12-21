Attribute VB_Name = "FormulasNames"
' Для чего: формулы в ячейках и именованные диапазоны (Formula, FormulaR1C1, Names.Add, Range("Имя"), Calculate).
' Сложность: средняя.
Option Explicit

Sub SetFormulas()
    ThisWorkbook.Names.Add Name:="Ставка", RefersTo:="=Данные!$F$1"
    Range("D2:D100").Formula = "=B2*C2*Ставка"
    Range("E2").FormulaR1C1 = "=RC[-1]*2"
    Range("E2").AutoFill Range("E2:E100")
    Range("F1").Value = 0.2
    Application.Calculate
    Range("D101").Formula = "=SUM(D2:D100)"
    Range("D2:D101").NumberFormat = "#,##0.00"
End Sub
