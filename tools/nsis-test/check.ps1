# SPDX-License-Identifier: AGPL-3.0-or-later
# Проверка окна выбора папки установщика на Windows: собирает стенд harness.nsi с hooks.nsh каждого приложения,
# открывает его, переходит на страницу выбора папки и читает поле. Нужны makensis и права администратора.
#   powershell -ExecutionPolicy Bypass -File tools/nsis-test/check.ps1
param([string]$Makensis = "makensis")
$ErrorActionPreference = "Stop"
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
"@
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$work = Join-Path $env:TEMP "ens-nsis"
New-Item -ItemType Directory -Force $work | Out-Null
$failed = 0

function Get-Field($main) {
  $child = [IntPtr]::Zero
  while (($child = [W]::FindWindowEx($main, $child, "#32770", $null)) -ne [IntPtr]::Zero) {
    $edit = [W]::GetDlgItem($child, 1019)
    if ($edit -ne [IntPtr]::Zero) { return $edit }
  }
  return [IntPtr]::Zero
}
function Get-Text($edit) { $s = New-Object Text.StringBuilder 1024; [void][W]::SendMessage($edit, 0x000D, [IntPtr]1024, $s); $s.ToString() }

# Открыть установщик и дойти до страницы выбора папки.
function Open-Dir($exe, $mode) {
  $p = Start-Process $exe -ArgumentList "/$mode" -PassThru
  for ($i = 0; $i -lt 100 -and $p.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 100; $p.Refresh() }
  $main = $p.MainWindowHandle
  Start-Sleep -Milliseconds 500
  [void][W]::PostMessage($main, 0x0111, [IntPtr]1, [IntPtr]::Zero)  # «Далее» на странице «для кого»
  for ($i = 0; $i -lt 50 -and (Get-Field $main) -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 100 }
  Start-Sleep -Milliseconds 500
  return @{ Process = $p; Edit = (Get-Field $main) }
}

function Check($what, $got, $want) {
  if ($got -eq $want) { Write-Host "  ок  $what : $got" } else { Write-Host "  НЕТ $what : $got (ожидалось $want)"; $script:failed++ }
}

foreach ($app in @(@("table","ENS-Table"), @("text","ENS-Text"), @("slides","ENS-Slides"), @("dialog","ENS-Dialog"), @("pdf","ENS-PDF"))) {
  $dir, $name = $app
  $exe = Join-Path $work "$dir.exe"
  & $Makensis /V2 /INPUTCHARSET UTF8 "/DHOOKS=$root\app\$dir\src-tauri\installer\hooks.nsh" "/DPRODUCT=$name" "/DOUT=$exe" "$PSScriptRoot\harness.nsi" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "makensis: $dir" }
  Write-Host $name
  $all = "$env:ProgramFiles\ENS-Office\$name"
  $me = "$env:LOCALAPPDATA\Programs\ENS-Office\$name"

  foreach ($case in @(@("AllUsers", $all), @("CurrentUser", $me))) {
    $w = Open-Dir $exe $case[0]
    Check "чистая установка, $($case[0])" (Get-Text $w.Edit) $case[1]
    Stop-Process -Id $w.Process.Id -Force
  }

  # Прежняя установка на старом месте: показываем её папку (о переносе спросит PREINSTALL).
  $old = "$env:ProgramFiles\$name"
  New-Item -ItemType Directory -Force $old | Out-Null
  New-Item -ItemType File -Force "$old\uninstall.exe" | Out-Null
  New-Item -Force "HKLM:\Software\ENS-Office-test\$name" | Out-Null
  Set-ItemProperty "HKLM:\Software\ENS-Office-test\$name" -Name "(default)" -Value $old
  $w = Open-Dir $exe "AllUsers"
  Check "прежняя установка" (Get-Text $w.Edit) $old
  Stop-Process -Id $w.Process.Id -Force
  Remove-Item -Recurse -Force $old, "HKLM:\Software\ENS-Office-test\$name"
}
if ($failed) { Write-Host "Не прошло: $failed"; exit 1 }
Write-Host "Все проверки прошли."
