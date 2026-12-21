' Для чего: форма ввода данных (UserForm: поля, список, кнопки, проверка ввода); записывает строку в конец таблицы.
' Сложность: высокая. Объекты: UserForm, TextBox, ComboBox, CommandButton, Label, ListBox; события Click, Initialize.
' Примечание: настоящий .frm содержит заголовок VERSION 5.00 и бинарный .frx; здесь только код-часть.
Private Sub UserForm_Initialize()
    cmbDept.AddItem "Бухгалтерия"
    cmbDept.AddItem "Склад"
    cmbDept.ListIndex = 0
    txtName.SetFocus
End Sub

Private Sub btnOK_Click()
    Dim r As Long
    If Trim(txtName.Text) = "" Then
        MsgBox "Введите ФИО", vbExclamation
        txtName.SetFocus
        Exit Sub
    End If
    r = Worksheets("Данные").Cells(Rows.Count, 1).End(xlUp).Row + 1
    Worksheets("Данные").Cells(r, 1).Value = txtName.Text
    Worksheets("Данные").Cells(r, 2).Value = cmbDept.Value
    Worksheets("Данные").Cells(r, 3).Value = CDbl(txtSum.Text)
    Unload Me
End Sub

Private Sub btnCancel_Click()
    Unload Me
End Sub
