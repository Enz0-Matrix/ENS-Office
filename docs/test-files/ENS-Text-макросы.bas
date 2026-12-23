Attribute VB_Name = "Проверка"
' Макросы для проверочного документа ENS-Text. Работают в ENS-Text 2.0.0 и в Word.

Sub ЗаменитьМетку()
    With ActiveDocument.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "[МЕТКА]"
        .Replacement.Text = "заменено макросом"
        .Wrap = wdFindContinue
        .MatchWildcards = False
        .Execute Replace:=wdReplaceAll
    End With
    MsgBox "Метки заменены.", vbInformation
End Sub

Sub УбратьДвойныеПробелы()
    With ActiveDocument.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "  "
        .Replacement.Text = " "
        .Wrap = wdFindContinue
        Do While .Execute(Replace:=wdReplaceAll)
        Loop
    End With
    MsgBox "Двойные пробелы убраны.", vbInformation
End Sub

Sub ДобавитьАбзацы()
    Selection.HomeKey Unit:=wdStory
    With Selection.Find
        .ClearFormatting
        .Text = "Выводы комиссии:"
        .Forward = True
        .Wrap = wdFindStop
        Do While .Execute
            Selection.InsertParagraphBefore
            Selection.Collapse Direction:=wdCollapseEnd
        Loop
    End With
    Selection.HomeKey Unit:=wdStory
    MsgBox "Перед «Выводы комиссии» добавлен пустой абзац.", vbInformation
End Sub

Sub ОбъединитьДокументы()
    Dim Folder As String
    Dim FileName As String
    Dim NewDoc As Document
    With Application.FileDialog(msoFileDialogFolderPicker)
        .Title = "Выберите папку с документами"
        If .Show <> -1 Then Exit Sub
        Folder = .SelectedItems(1) & "\"
    End With
    Set NewDoc = Documents.Add
    FileName = Dir(Folder & "*.doc*")
    Do While FileName <> ""
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd
        rng.InsertFile FileName:=Folder & FileName
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd
        rng.InsertBreak Type:=wdPageBreak
        FileName = Dir()
    Loop
    MsgBox "Объединение завершено.", vbInformation
End Sub
