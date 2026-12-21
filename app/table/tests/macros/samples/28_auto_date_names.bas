Attribute VB_Name = "TaskTracker"
' Для чего: учёт задач: цветом по статусу, дата выполнения, переход к первой пустой строке (Select Case, Offset, Application.Goto).
' Сложность: средняя. Select Case есть почти в каждом реальном макросе.
Option Explicit

Sub Mark()
    Dim c As Range
    For Each c In Range("C2:C200")
        Select Case c.Value
            Case "Готово": c.Interior.Color = RGB(198, 239, 206): c.Offset(0, 1).Value = Date
            Case "В работе": c.Interior.Color = RGB(255, 235, 156)
            Case "", " ": c.Interior.Pattern = xlNone
            Case Else: c.Interior.Color = RGB(255, 199, 206)
        End Select
    Next c
    Application.Goto Cells(Rows.Count, 1).End(xlUp).Offset(1, 0), True
End Sub
