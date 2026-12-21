Attribute VB_Name = "ExportPowerPoint"
' Для чего: вставить диапазон и диаграмму в презентацию PowerPoint (CreateObject, внешнее приложение).
' Сложность: высокая. Внешний COM: в ENS-Table не реализуется, возможная замена: экспорт в ENS-Slides позже.
Option Explicit

Sub ToSlides()
    Dim pp As Object, sl As Object
    Set pp = CreateObject("PowerPoint.Application")
    pp.Visible = True
    Set sl = pp.Presentations.Add.Slides.Add(1, 12)
    Range("A1:D10").Copy
    sl.Shapes.PasteSpecial 2
End Sub
