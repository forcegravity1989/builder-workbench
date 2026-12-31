[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RunId,
  [Parameter(Mandatory)][int]$AppPid,
  [Parameter(Mandatory)][ValidateSet('About','Hover','Menu','Apps')][string]$Stage,
  [string]$Version
)
. "$PSScriptRoot\installed-windows.ps1"
Assert-LocalDirectory $target
if ((Get-Process -Id $AppPid).Path -ine $exe) { throw 'Unexpected process' }
if ($Stage -eq 'Apps') {
  if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version' }
  function Get-Settings {
    Get-Process -Name SystemSettings -ErrorAction SilentlyContinue | Where-Object {
      $_.Path -ieq "$env:SystemRoot\ImmersiveControlPanel\SystemSettings.exe"
    } | ForEach-Object { Get-WindowElements $_.Id } | Where-Object { !$_.Current.IsOffscreen }
  }
  if (Get-Settings) { throw 'Close existing Settings before this test' }
  Start-Process 'ms-settings:appsfeatures'
  $settings = Wait-Reading { Get-Settings } 'No Settings window on this Windows 11 desktop'
  if (@($settings).Count -ne 1) { throw 'Ambiguous Settings window' }
  try {
    $field = Wait-Reading {
      Get-Controls $settings ([System.Windows.Automation.ControlType]::Edit) | Where-Object {
        $_.Current.Name -match '搜索应用|搜索此列表|Search apps|Search this list'
      }
    } 'Missing installed-app search field'
    if (@($field).Count -ne 1) { throw 'Ambiguous Settings search field' }
    $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('Monica')
    Wait-Reading {
      $items = @(Get-Controls $settings ([System.Windows.Automation.ControlType]::ListItem) | Where-Object {
        $_.Current.Name -cmatch '^Monica(?:\b|$)'
      })
      if ($items.Count -gt 1) { throw 'Duplicate Monica installations' }
      if ($items.Count -eq 1) {
        $text = @(Get-Controls $items[0] ([System.Windows.Automation.ControlType]::Text) | ForEach-Object { $_.Current.Name })
        $text -ccontains 'Monica' -and (($text -join ' ') -match ('(?<![\d.])'+[regex]::Escape($Version)+'(?![\d.])'))
      }
    } 'Missing installed Monica version' | Out-Null
    Save-WindowImage $settings 'Apps'
    "Monica $Version"
  } finally { $settings.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close() }
  return
}
if ($Stage -eq 'About') {
  if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid product version' }
  $panel = Wait-Reading {
    Get-WindowElements $AppPid | Where-Object {
      if ($_.Current.ClassName -ne '#32770') { return $false }
      $labels = @(Get-Controls $_ ([System.Windows.Automation.ControlType]::Text) | ForEach-Object { $_.Current.Name }) -join ' '
      ($_.Current.Name + ' ' + $labels) -cmatch 'Monica' -and
        $labels -match ('(?<![\d.])'+[regex]::Escape($Version)+'\s*·\s*Orca\s+\d+\.')
    }
  } 'Missing Monica product version before the Orca baseline'
  Save-WindowImage $panel 'About'
  $ok = @(Get-Controls $panel ([System.Windows.Automation.ControlType]::Button) | Where-Object { $_.Current.AutomationId -eq '1' })
  if ($ok.Count -ne 1) { throw 'Unexpected About controls' }
  Invoke-Control $ok[0]
  'Monica '+$Version
  return
}
$session = (Get-Process -Id $AppPid).SessionId
$shell = @(Get-Process -Name explorer | Where-Object { $_.SessionId -eq $session -and $_.Path -ieq "$env:SystemRoot\explorer.exe" })
if ($shell.Count -ne 1) { throw 'Expected one Explorer instance' }
$owner = $shell[0].Id
$bar = Wait-Reading { Get-WindowElements $owner | Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } } 'Missing system taskbar'
function Get-TrayIcon {
  $panels = Get-WindowElements $owner | Where-Object {
    $_.Current.ClassName -in @('Shell_TrayWnd','NotifyIconOverflowWindow','TopLevelWindowForOverflowXamlIsland')
  }
  foreach ($panel in $panels) {
    Get-Controls $panel ([System.Windows.Automation.ControlType]::Button) | Where-Object {
      $_.Current.Name -ceq 'Monica' -and $_.Current.ClassName -notmatch 'TaskList' -and
        ($_.Current.ClassName -match 'NotifyIcon|IconView|TrayButton|ToolbarWindow32' -or $panel.Current.ClassName -ne 'Shell_TrayWnd')
    }
  }
}
$icon = @(Get-TrayIcon)
if (!$icon.Count -and $Stage -eq 'Hover') {
  $expand = @(Get-Controls $bar ([System.Windows.Automation.ControlType]::Button) | Where-Object {
    $_.Current.Name -match '显示隐藏的图标|显示隐藏图标|Show hidden icons|隐藏图标菜单|Hidden icons menu'
  })
  if ($expand.Count -eq 1) { Invoke-Control $expand[0] }
}
$icons = @(Wait-Reading { Get-TrayIcon } 'Missing Monica notification icon')
if ($icons.Count -ne 1) { throw 'Ambiguous notification icon' }
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MonicaTestMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
}
"@
$point = $icons[0].GetClickablePoint()
if (![MonicaTestMouse]::SetCursorPos([int]$point.X,[int]$point.Y)) { throw 'No interactive desktop' }
$hit = [System.Windows.Automation.AutomationElement]::FromPoint($point)
if ($hit.Current.ProcessId -ne $owner -or $hit.Current.Name -cne 'Monica') { throw 'Tray icon obscured' }
if ($Stage -eq 'Hover') {
  $tip = Wait-Reading {
    Get-WindowElements $owner | Where-Object {
      $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::ToolTip -and $_.Current.Name -ceq 'Monica'
    }
  } 'Missing Monica tooltip'
  Save-WindowImage $tip 'Hover'
  $tip.Current.Name
  return
}
if ((Get-Process -Id $AppPid).Path -ine $exe) { throw 'Process changed' }
[MonicaTestMouse]::mouse_event(0x0008,0,0,0,[UIntPtr]::Zero)
[MonicaTestMouse]::mouse_event(0x0010,0,0,0,[UIntPtr]::Zero)
$menu = Wait-Reading {
  Get-WindowElements $AppPid | Where-Object { $_.Current.ClassName -eq '#32768' -and !$_.Current.IsOffscreen }
} 'Missing application tray menu'
$open = @(Get-Controls $menu ([System.Windows.Automation.ControlType]::MenuItem) | Where-Object {
  $_.Current.Name.Replace('&','') -match '^(打开\s*Monica|Open Monica)$'
})
if ($open.Count -ne 1) { throw 'Missing unique Open Monica item' }
Save-WindowImage $menu 'Menu'
$label = $open[0].Current.Name
Invoke-Control $open[0]
$label
