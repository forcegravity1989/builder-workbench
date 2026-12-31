[CmdletBinding()]
param([Parameter(Mandatory)][string]$RunId)
. "$PSScriptRoot\installed-windows.ps1"
if ($env:MONICA_E2E_CASE -cnotin @('M137-02','M137-03')) { throw 'Not a profile recovery test' }
Assert-LocalDirectory $target
if ((Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $target -or
    (Get-FileHash -LiteralPath $exe).Hash -ne (Get-Content -LiteralPath "$root\installed.sha256") -or
    (Get-Process -Name Workbench -ErrorAction SilentlyContinue)) { throw 'Unexpected installed instance' }
# Only the replacement process may be inspected. The two earlier processes exit by design.
$requested = if ($env:MONICA_E2E_CASE -ceq 'M137-02') { 'SQLite' } else { 'JSON' }
$reservation = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$reservation.Start()
try { $port = $reservation.LocalEndpoint.Port } finally { $reservation.Stop() }
$process = Start-Process -FilePath $exe -ArgumentList '--remote-debugging-address=127.0.0.1',"--remote-debugging-port=$port" -WindowStyle Normal -PassThru
$dialog = Wait-Reading {
  if ($process.HasExited) { throw 'Process quit before showing a conflict' }
  foreach ($win in (Get-WindowElements $process.Id)) {
    if ($win.Current.ClassName -ne '#32770') { continue }
    $buttons = @(Get-Controls $win ([System.Windows.Automation.ControlType]::Button))
    if (@($buttons | Where-Object { $_.Current.Name -cmatch 'SQLite' }).Count -eq 1 -and
        @($buttons | Where-Object { $_.Current.Name -cmatch 'JSON' }).Count -eq 1) { return $win }
  }
} 'Missing native copy choice dialog' 60
Save-WindowImage $dialog 'Conflict'
$button = @(Get-Controls $dialog ([System.Windows.Automation.ControlType]::Button) |
  Where-Object { $_.Current.Name -cmatch $requested })
if ($button.Count -ne 1) { throw 'Ambiguous copy choice' }
Invoke-Control $button[0]
if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 1) { throw 'The original process did not hand off recovery' }
$owner = @(Wait-Reading {
  foreach ($next in (Get-Process -Name Workbench -ErrorAction SilentlyContinue)) {
    if ($next.Id -eq $process.Id -or $next.Path -ine $exe) { continue }
    $main = @(Get-WindowElements $next.Id | Where-Object { $_.Current.ClassName -eq 'Chrome_WidgetWin_1' -and !$_.Current.IsOffscreen })
    if ($main.Count) { $next.Id }
  }
} 'No new workbench window after recovery' 90)
if ($owner.Count -ne 1) { throw 'Multiple possible recovery windows' }
Wait-Reading {
  Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort $port -OwningProcess $owner[0] -ErrorAction SilentlyContinue
} 'Cannot identify the replacement desktop loopback listener' | Out-Null
[pscustomobject]@{pid=$owner[0];port=$port} | ConvertTo-Json -Compress
