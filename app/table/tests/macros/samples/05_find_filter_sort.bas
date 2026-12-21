Attribute VB_Name = "FindFilterSort"
' Для чего: найти значение, отфильтровать, отсортировать, удалить дубликаты (Find, AutoFilter, Sort, RemoveDuplicates).
' Сложность: средняя.
Option Explicit

Sub Clean()
    Dim ws As Worksheet, f As Range
    Set ws = ActiveSheet
    Set f = ws.Columns(2).Find(What:="Иванов", LookIn:=xlValues, LookAt:=xlPart)
    If Not f Is Nothing Then f.EntireRow.Interior.Color = vbYellow
    ws.Range("A1:D100").RemoveDuplicates Columns:=Array(1, 2), Header:=xlYes
    ws.Range("A1:D100").AutoFilter Field:=3, Criteria1:=">500"
    ws.Range("A1:D100").Sort Key1:=ws.Range("C1"), Order1:=xlDescending, Header:=xlYes
    ws.AutoFilterMode = False
End Sub
