Attribute VB_Name = "FsoDictionary"
' Для чего: работа с файлами и текстом: FileSystemObject, текстовый файл, Dictionary, Collection, Split/Join.
' Сложность: высокая (внешние COM-объекты).
Option Explicit

Sub ReadLog()
    Dim fso As Object, ts As Object, line As String, parts() As String
    Dim col As New Collection, i As Long
    Set fso = CreateObject("Scripting.FileSystemObject")
    If Not fso.FileExists("C:\data\log.txt") Then Exit Sub
    Set ts = fso.OpenTextFile("C:\data\log.txt", 1)
    Do Until ts.AtEndOfStream
        line = ts.ReadLine
        parts = Split(line, ";")
        If UBound(parts) >= 2 Then col.Add Join(parts, " | ")
    Loop
    ts.Close
    For i = 1 To col.Count
        Cells(i, 1).Value = col(i)
    Next i
End Sub
