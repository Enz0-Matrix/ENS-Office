' Для чего: события книги и листа (Workbook_Open, Worksheet_Change, Worksheet_SelectionChange, Workbook_BeforeClose).
' Сложность: средняя. Код лежит в модулях ЭтаКнига и листа (Document modules), не в обычных модулях.
Private Sub Workbook_Open()
    Sheets(1).Range("A1").Value = "Открыто " & Format(Now, "dd.mm.yyyy hh:nn")
End Sub

Private Sub Workbook_BeforeClose(Cancel As Boolean)
    If MsgBox("Закрыть книгу?", vbYesNo) = vbNo Then Cancel = True
End Sub

Private Sub Worksheet_Change(ByVal Target As Range)
    If Not Intersect(Target, Range("C2:C1000")) Is Nothing Then
        Application.EnableEvents = False
        Target.Offset(0, 1).Value = Date
        Application.EnableEvents = True
    End If
End Sub

Private Sub Worksheet_SelectionChange(ByVal Target As Range)
    Range("H1").Value = Target.Address
End Sub
