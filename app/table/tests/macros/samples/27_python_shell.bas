Attribute VB_Name = "PythonShell"
' Для чего: запустить внешний скрипт (Python) и забрать результат из файла (Shell, WScript.Shell, ожидание).
' Сложность: высокая. Запуск процессов: по умолчанию запрещено политикой.
Option Explicit

Sub RunPython()
    Dim sh As Object
    Set sh = CreateObject("WScript.Shell")
    sh.Run "python """ & ThisWorkbook.Path & "\calc.py""", 1, True
    Workbooks.Open ThisWorkbook.Path & "\result.csv"
End Sub
