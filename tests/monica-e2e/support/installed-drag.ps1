[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RunId,
  [Parameter(Mandatory)][int]$AppPid,
  [Parameter(Mandatory)][long]$Handle,
  [Parameter(Mandatory)][int]$X,
  [Parameter(Mandatory)][int]$Y
)
. "$PSScriptRoot\installed-windows.ps1"
if ($env:MONICA_E2E_CASE -cne 'M055-02' -or $env:MONICA_E2E_VM_DRAG -cne '1') {
  throw 'Requires explicit permission for pointer input on this disposable VM'
}
Assert-LocalDirectory $target
if ((Get-FileHash -LiteralPath $exe).Hash -cne (Get-Content -LiteralPath "$root\installed.sha256") -or
    (Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $target) { throw 'Installation changed' }
$process = Get-Process -Id $AppPid
if ($process.Path -ine $exe -or $process.SessionId -ne (Get-Process -Id $PID).SessionId -or
    !$Handle -or $process.MainWindowHandle.ToInt64() -ne $Handle) { throw 'Unexpected target window' }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MonicaDrag {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point pt);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
}
"@
if ([MonicaDrag]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero) { throw 'Cannot verify DPI' }
$point = [MonicaDrag+Point]::new()
$point.X = $X
$point.Y = $Y
$dpi = [MonicaDrag]::GetDpiForWindow([IntPtr]$Handle)
if (!$dpi) { throw 'Unknown window DPI' }
function Assert-Target([bool]$Down) {
  if ($process.HasExited -or [MonicaDrag]::GetForegroundWindow().ToInt64() -ne $Handle -or
      [MonicaDrag]::GetDpiForWindow([IntPtr]$Handle) -ne $dpi -or
      [MonicaDrag]::GetAncestor([MonicaDrag]::WindowFromPoint($point),2).ToInt64() -ne $Handle -or
      ([MonicaDrag]::GetAsyncKeyState(1) -lt 0) -ne $Down -or
      [MonicaDrag]::GetAsyncKeyState(2) -lt 0 -or [MonicaDrag]::GetAsyncKeyState(4) -lt 0) {
    throw 'Unexpected window, DPI or button state'
  }
}
function Assert-Position {
  $actual = [MonicaDrag+Point]::new()
  if (![MonicaDrag]::GetCursorPos([ref]$actual) -or $actual.X -ne $point.X -or $actual.Y -ne $point.Y) {
    throw 'Unexpected pointer position'
  }
}
Assert-Target $false
if (![MonicaDrag]::SetCursorPos($X,$Y)) { throw 'No input desktop' }
Start-Sleep -Milliseconds 120
Assert-Position
Assert-Target $false
try {
  [MonicaDrag]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 100
  for ($i=1; $i -le 12; $i++) {
    Assert-Position
    Assert-Target $true
    $point.X = $X + 6*$i
    $point.Y = $Y + 4*$i
    Assert-Target $true
    if (![MonicaDrag]::SetCursorPos($point.X,$point.Y)) { throw 'Drag interrupted' }
    Start-Sleep -Milliseconds 25
  }
  Assert-Position
  Assert-Target $true
} finally {
  [MonicaDrag]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
}
Start-Sleep -Milliseconds 100
Assert-Position
Assert-Target $false
$dpi
