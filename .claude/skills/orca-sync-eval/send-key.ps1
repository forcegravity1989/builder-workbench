param([int]$TargetPid, [ValidateSet('F5','Ctrl+R')][string]$Key)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Name Native -Namespace Eval -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int c);
"@
function Get-FrontWindow {
    [uint32]$owner = 0
    $handle = [Eval.Native]::GetForegroundWindow()
    $null = [Eval.Native]::GetWindowThreadProcessId($handle,[ref]$owner)
    return @{ owner = $owner; handle = $handle.ToInt64() }
}
$window = (Get-Process -Id $TargetPid).MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw 'No main window' }
$initial = Get-FrontWindow
if ($initial.handle -ne $window.ToInt64()) {
    if ([Eval.Native]::IsIconic($window)) { $null = [Eval.Native]::ShowWindowAsync($window,9) }
    $null = [Eval.Native]::SetForegroundWindow($window)
    $null = (New-Object -ComObject WScript.Shell).AppActivate($TargetPid)
    Start-Sleep -Milliseconds 200
}
$keys = if ($Key -eq 'Ctrl+R') { '^r' } else { '{F5}' }
$before = Get-FrontWindow
$sent = $before.owner -eq $TargetPid -and $before.handle -eq $window.ToInt64()
if ($sent) { [Windows.Forms.SendKeys]::SendWait($keys) }
$after = Get-FrontWindow
@{ initial = $initial.owner; before = $before.owner; after = $after.owner; sent = $sent; sameWindow = $before.handle -eq $after.handle } | ConvertTo-Json -Compress
