Attribute VB_Name = "OutlookShell"
' Для чего: внешние программы: письмо через Outlook (CreateObject), запуск программы (Shell), таймер (OnTime), вызов API (Declare).
' Сложность: высокая. Это ровно то, что песочница обязана запретить или спросить разрешение: в ENS-Table не реализуется.
Option Explicit
Private Declare Function GetTickCount Lib "kernel32" () As Long

Sub SendReport()
    Dim ol As Object, m As Object
    Set ol = CreateObject("Outlook.Application")
    Set m = ol.CreateItem(0)
    m.To = "boss@example.com"
    m.Subject = "Отчёт"
    m.Attachments.Add ThisWorkbook.FullName
    m.Send
    Shell "notepad.exe", vbNormalFocus
    Application.OnTime Now + TimeValue("00:10:00"), "SendReport"
    Debug.Print GetTickCount
End Sub
