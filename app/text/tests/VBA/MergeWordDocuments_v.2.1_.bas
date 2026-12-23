Attribute VB_Name = "NewMacros"

Sub MergeWordDocuments()
' Объединенеи нескольких документов .doc* из выбранной папки в один
    Dim FilesToMerge As Variant
    Dim SelectedFolder As String
    Dim NewDoc As Document
    
    ' Выбор папки с файлами
     With Application.FileDialog(msoFileDialogFolderPicker)
        .Title = "Выберите папку с файлами .docx"
        If .Show = -1 Then
            SelectedFolder = .SelectedItems(1) & "\"
          Else
            Exit Sub
        End If
     End With
           
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
           
    ' Создание нового документа
    Set NewDoc = Documents.Add
    
    FilesToMerge = Dir(SelectedFolder & "*.doc*") ' Поиск файлов docx
    Do While FilesToMerge <> ""
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd ' Перемещаем диапазон в самый конец документа
        rng.InsertAfter "Начало документа." & vbCrLf  'Вставляем сам текст и  vbCrLf добавит перенос строки в конце
        
        ' Вставка содержимого файла
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd ' Перемещаем диапазон в самый конец документа
        rng.InsertFile fileName:=SelectedFolder & FilesToMerge, _
               ConfirmConversions:=False, _
               Link:=False, _
               Attachment:=False
               
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd  ' Перемещаем диапазон в самый конец документа
        rng.InsertAfter "Конец документа." & vbCrLf  'Вставляем сам текст и  vbCrLf добавит перенос строки в конце
        
        Set rng = NewDoc.Content
        rng.Collapse Direction:=wdCollapseEnd  ' Перемещаем диапазон в самый конец докумен
        rng.InsertBreak Type:=wdPageBreak  ' Вставка разрыва страницы после каждого файла
                        
        FilesToMerge = Dir() ' Переход к следующему файлу
    Loop
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Объединение завершено!", vbInformation
    
    Set NewDoc = Nothing
    Set rng = Nothing
    
End Sub

Sub ReplaceInWordDoc(aStr As String, bStr As String)
    ' Замена текста в активном документе Word
    Dim doc As Document
    Set doc = ActiveDocument
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With doc.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = aStr
        .Replacement.Text = bStr
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        .Execute Replace:=wdReplaceAll ' Заменить все
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Замены выполнены.", vbInformation
    
    Set doc = Nothing
    
End Sub

Sub RemoveAllEmptyParagraphs()
    ' Удаление всех абзацев в активном документе Word
    Dim doc As Document
    Set doc = ActiveDocument
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With doc.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "^p" ' ^p - специальный код для разрыва страницы
        .Replacement.Text = " "
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        .Execute Replace:=wdReplaceAll ' Заменить все
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Все абзацы удалены.", vbInformation
    
    Set doc = Nothing
End Sub

Sub DeleteBetweenMarkers(startStr As String, endStr As String)
' Удаление лишнего текста
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With ActiveDocument.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        ' Используем подстановочный знак * для любого текста между ними
        .Text = startStr & "*" & endStr
        .Replacement.Text = "" ' На что заменяем (пусто — для удаления)
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = True ' Обязательно True для работы *
        .Execute Replace:=wdReplaceAll
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
End Sub

Sub RemoveAllPageBreaks()
    ' Макрос для удаления все разрывы страниц в активном документе Word
    Dim doc As Document
    Set doc = ActiveDocument
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With doc.Content.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "^m" ' ^m - специальный код для разрыва страницы
        .Replacement.Text = ""
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        .Execute Replace:=wdReplaceAll ' Заменить все
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Все разрывы страниц удалены.", vbInformation
    
    Set doc = Nothing
    
End Sub

Sub RemoveCharacters()
' Удаляем все двойные и более пробеллы
    Dim doc As Object
    ' Для Word используйте ActiveDocument, для Excel - ActiveSheet.Cells
    Set doc = ActiveDocument.Content.Find ' В Word
    ' Set doc = ActiveSheet.Cells ' В Excel
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With doc
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "_" ' Ищем два пробела
        .Replacement.Text = " " ' Заменяем на один
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        .Execute Replace:=wdReplaceAll ' Заменить все
        
        ' Заменяем, пока двойные пробелы существуют
        Do While .Execute(Replace:=wdReplaceAll)
        Loop
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Двойные пробелы удалены!", vbInformation
    
    Set doc = Nothing
    
End Sub


Sub RemoveDoubleSpaces()
' Удаляем все двойные и более пробеллы
    Dim doc As Object
    ' Для Word используйте ActiveDocument, для Excel - ActiveSheet.Cells
    Set doc = ActiveDocument.Content.Find ' В Word
    ' Set doc = ActiveSheet.Cells ' В Excel
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With doc
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "  " ' Ищем два пробела
        .Replacement.Text = " " ' Заменяем на один
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        .Execute Replace:=wdReplaceAll ' Заменить все
        
        ' Заменяем, пока двойные пробелы существуют
        Do While .Execute(Replace:=wdReplaceAll)
        Loop
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Двойные пробелы удалены!", vbInformation
    
    Set doc = Nothing

End Sub

Sub AddParagraphAfterSpecificText(targetText As String)
    Dim doc As Document
    Set doc = ActiveDocument
    Dim searchRange As Range
    Set searchRange = doc.Content
    
    ' Укажите ваш текст для поиска здесь
    'Dim targetText As String
    'targetText = "В результате осмотра выявлено следующее:"
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With searchRange.Find
        .Text = targetText
        .Forward = True
        .Wrap = wdFindStop
        .Format = False
        
        Do While .Execute
            ' Перемещаем выделение за найденный блок
            searchRange.Collapse Direction:=wdCollapseEnd
            
            ' Вставляем знак абзаца после найденного текста
            searchRange.InsertParagraphAfter
            
            ' Сдвигаем диапазон дальше, чтобы не зациклиться
            searchRange.Collapse Direction:=wdCollapseEnd
        Loop
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    
    Set doc = Nothing
    Set searchRange = Nothing
End Sub

Sub InsertParagraphBeforeBlocks(strTarget As String)
    'Dim strTarget As String
    'strTarget = "В результате осмотра выявлено следующее::" ' Укажите ваш текст блока здесь
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    Selection.HomeKey Unit:=wdStory
    
    With Selection.Find
        .ClearFormatting
        .Text = strTarget
        .Forward = True
        .Wrap = wdFindStop
        .Format = False
        .MatchCase = False
        .MatchWholeWord = False
        .MatchWildcards = False
        .MatchSoundsLike = False
        .MatchAllWordForms = False
        
        Do While .Execute
            ' Вставляем абзац перед найденным текстом
            Selection.InsertParagraphBefore
            ' Сдвигаем курсор, чтобы не зациклиться
            Selection.Collapse Direction:=wdCollapseEnd
        Loop
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
End Sub


Sub RemoveLeadingSpacesWord()
    Dim rng As Range
    Set rng = ActiveDocument.Content
    
    Application.ScreenUpdating = False   ' Отключаем обновление экрана для скорости
    Application.DisplayAlerts = wdAlertsNone
    Options.Pagination = False ' Принудительно отключаем пересчет страниц
    
    With rng.Find
        .ClearFormatting
        .Replacement.ClearFormatting
        .Text = "(^13)([ ]{1;})" ' Находит начало абзаца и следующую за ним последовательность пробелов
        .Replacement.Text = "\1"
        .Forward = True
        .Wrap = wdFindContinue
        .Format = False
        .MatchWildcards = True ' Использовать подстановочные знаки
        .Execute Replace:=wdReplaceAll
    End With
    
    Options.Pagination = True  ' Включаем пересчет страниц
    Application.DisplayAlerts = wdAlertsAll
    Application.ScreenUpdating = True   ' Включаем обновление экрана
    
    Selection.HomeKey Unit:=wdStory
    MsgBox "Готово! Последние правки внесены.", vbInformation
    
    Set rng = Nothing
End Sub

Sub DeleteBetween()

    DeleteBetweenMarkers "Начало документа.", "В результате осмотра установлено:"
    DeleteBetweenMarkers "Приложения:", "Конец документа."
    DeleteBetweenMarkers "Члены инвентаризационной комиссии", "Конец документа."
    
    DeleteBetweenMarkers "Приложение фотоматериалов технической документации к актам:", "Конец документа."
    DeleteBetweenMarkers "Приложения фотоматериалов технической документации к актам:", "Конец документа."
            
    MsgBox "Удаление лишнего текста завершено!", vbInformation
End Sub

Sub InsertParagraph()

    AddParagraphAfterSpecificText ("В результате осмотра выявлено следующее:")
    AddParagraphAfterSpecificText ("Выводы комиссии:")
    InsertParagraphBeforeBlocks ("Выводы комиссии:")
    
    MsgBox "Необхлдимые абзацы добавлены.", vbInformation
End Sub

Sub AllExecute()
    
    MergeWordDocuments
    
    RemoveAllPageBreaks
    DeleteBetween
    RemoveAllEmptyParagraphs
    RemoveCharacters
    RemoveDoubleSpaces
    
    InsertParagraph
    
    ReplaceInWordDoc " В результате осмотра выявлено следующее:", "В результате осмотра выявлено следующее:"
    ReplaceInWordDoc " Полный пакет технической документации хранится", "Полный пакет технической документации хранится"
    
    
    RemoveLeadingSpacesWord
End Sub

