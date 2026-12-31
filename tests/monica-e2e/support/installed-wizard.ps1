[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RunId,
  [Parameter(Mandatory)][ValidateSet('Old','New','Update','Guard','Profile','Protect')][string]$Stage
)
. "$PSScriptRoot\installed-windows.ps1"
if (Get-Process -Name Workbench,Orca,monica-windows-setup -ErrorAction SilentlyContinue) {
  throw 'Existing desktop or installer process'
}
if (($Stage -eq 'New' -and $env:MONICA_E2E_CASE -cne 'M001-02') -or
    ($Stage -eq 'Update' -and $env:MONICA_E2E_CASE -cne 'M006-06')) { throw 'Unexpected scenario' }
if ($env:MONICA_E2E_CASE -ceq 'M001-02') {
if ($env:MONICA_E2E_ORCA_EXE -notmatch '^[a-zA-Z]:\\' -or $env:MONICA_E2E_ORCA_SHA256 -notmatch '^[a-f0-9]{64}$') {
  throw 'Missing Orca control or digest'
}
$control = Get-Item -LiteralPath $env:MONICA_E2E_ORCA_EXE
Assert-LocalDirectory $control.Directory.FullName
if ($control.Name -cne 'Orca.exe' -or ($control.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $control.FullName -Algorithm SHA256).Hash -ine $env:MONICA_E2E_ORCA_SHA256) {
  throw 'Invalid Orca control'
}
}
$packages = @{}
foreach ($side in @('Old','New')) {
  $file = [Environment]::GetEnvironmentVariable("MONICA_E2E_${side}_SETUP")
  $digest = [Environment]::GetEnvironmentVariable("MONICA_E2E_${side}_SHA256")
  if ($file -notmatch '^[a-zA-Z]:\\' -or $digest -notmatch '^[a-f0-9]{64}$') { throw 'Missing package or digest' }
  $package = Get-Item -LiteralPath $file
  Assert-LocalDirectory $package.Directory.FullName
  if ($package.Name -cne 'monica-windows-setup.exe' -or ($package.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $digest) { throw 'Invalid installer name or digest' }
  $packages[$side] = $package
}
function Get-ReleaseVersion($File) {
  if ($File.VersionInfo.ProductVersion -notmatch '^(\d+\.\d+\.\d+)(?:\.0)?$') { throw 'Expected a stable version' }
  [version]$Matches[1]
}
$old = Get-ReleaseVersion $packages.Old
$new = Get-ReleaseVersion $packages.New
if ($old -ge $new) { throw 'Versions are not increasing' }
if (($Stage -eq 'Guard') -ne ($env:MONICA_E2E_CASE -ceq 'M001-03')) { throw 'Unexpected directory guard scenario' }
if (($Stage -eq 'Profile') -ne ($env:MONICA_E2E_CASE -cin @('M137-02','M137-03','M055-02','M020-04'))) { throw 'Unexpected profile recovery scenario' }
if ($Stage -in @('Old','Guard','Profile')) {
  foreach ($entry in @($root,$reg,$remove,"HKLM:\Software\$guid",
      "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid",
      "$roaming\workbench","$roaming\orca",$menuLink,$pinnedLink,
      (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Monica.lnk'))) {
    if (Test-Path -LiteralPath $entry) { throw 'Existing profile, shortcut or installation' }
  }
  New-Item -ItemType Directory -Path $root | Out-Null
  New-Item -ItemType Directory -Path $target | Out-Null
} else {
  Assert-LocalDirectory $target
  if ((Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $target -or
      (Get-ReleaseVersion (Get-Item -LiteralPath $exe)) -ne $old -or
      !(Test-Path -LiteralPath "$root\Old.png")) { throw 'Upgrade target is not the disposable first installation' }
}
if ($Stage -eq 'Protect') { . "$PSScriptRoot\installed-protect.ps1" }
if ($Stage -eq 'Update') {
  # Same visible update flags used by electron-updater. No clicks after launch.
  # A visible UIA node can still be behind another app. Read the active
  # top-level window and sample the bar before accepting the screenshot.
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MonicaSetupFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
  $installer = Start-Process -FilePath $packages.New.FullName -ArgumentList '--updated','--force-run' -WindowStyle Normal -PassThru
  $progress = Wait-Reading {
    if ($installer.HasExited) { throw 'Update exited before a progress window was observed' }
    foreach ($dialog in (Get-WindowElements $installer.Id)) {
      if ($dialog.Current.IsOffscreen -or $dialog.Current.Name -cnotmatch 'Monica' -or
          [MonicaSetupFocus]::GetForegroundWindow().ToInt64() -ne $dialog.Current.NativeWindowHandle) { continue }
      foreach ($bar in (Get-Controls $dialog ([System.Windows.Automation.ControlType]::ProgressBar))) {
        $box = $bar.Current.BoundingRectangle
        if ($box.Width -le 1 -or $box.Height -le 1) { continue }
        $visible = $true
        foreach ($ratio in @(0.2,0.5,0.8)) {
          $point = [Windows.Point]::new($box.Left + $box.Width * $ratio, $box.Top + $box.Height / 2)
          $hit = [System.Windows.Automation.AutomationElement]::FromPoint($point)
          if (!$hit -or $hit.Current.ProcessId -ne $installer.Id) { $visible = $false; break }
        }
        if ($visible) { return $dialog }
      }
    }
  } 'Missing visible progress'
  Save-WindowImage $progress 'Progress'
  if (!$installer.WaitForExit(180000) -or $installer.ExitCode -ne 0) { throw 'Update did not finish without clicks' }
  $reopened = Wait-Reading {
    foreach ($candidate in (Get-Process -Name Workbench -ErrorAction SilentlyContinue)) {
      if ($candidate.Path -ine $exe) { continue }
      Get-WindowElements $candidate.Id | Where-Object { !$_.Current.IsOffscreen -and $_.Current.Name -cmatch 'Monica$' }
    }
  } 'Missing automatically reopened window' 60
  if (@($reopened).Count -ne 1) { throw 'Ambiguous relaunched desktop' }
  Save-WindowImage $reopened 'Relaunch'
  $actual = Get-ReleaseVersion (Get-Item -LiteralPath $exe)
  if ($actual -ne $new -or (Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $target) {
    throw 'Unexpected relaunched build'
  }
  [pscustomobject]@{version=$actual.ToString();exe=$exe;root=$root;initial=$target;roaming=$roaming} | ConvertTo-Json -Compress
  return
}
# Keep one synthetic same-name process outside the target alive until the wizard exits.
if ($Stage -eq 'New') {
  $other = Join-Path $root 'Workbench.exe'
  if (Test-Path -LiteralPath $other) { throw 'Unexpected comparison executable' }
  Add-Type -OutputAssembly $other -OutputType ConsoleApplication -TypeDefinition @"
using System.Threading;
public static class MonicaComparison {
  public static void Main() { Thread.Sleep(300000); }
}
"@
  $peer = Start-Process -FilePath $other -WindowStyle Hidden -PassThru
  $running = Start-Process -FilePath $exe -WindowStyle Normal -PassThru
  Wait-Reading {
    if ($running.HasExited -or $peer.HasExited) { throw 'Comparison not running' }
    Get-WindowElements $running.Id | Where-Object { !$_.Current.IsOffscreen -and $_.Current.Name -cmatch 'Monica$' }
  } 'Missing previous Monica desktop' 60 | Out-Null
  if ($peer.Path -ine $other -or $running.Path -ine $exe) { throw 'Unexpected process paths' }
}
# Never select all-users, consent to elevation, or automate an unrecognized page.
$openWizard = {
  $installer = Start-Process -FilePath $packages[$Stage].FullName -ArgumentList '/currentuser' -PassThru -WindowStyle Normal
  $window = Wait-Reading {
    if ($installer.HasExited) { throw 'Installer exited before directory selection' }
    Get-WindowElements $installer.Id | Where-Object { $_.Current.ClassName -eq '#32770' -and $_.Current.Name -cmatch 'Monica' }
  } 'No Monica wizard'
  if (@($window).Count -ne 1) { throw 'Ambiguous installer window' }
  function Get-Next {
    $controls = @(Get-Controls $window ([System.Windows.Automation.ControlType]::Button) | Where-Object {
      $_.Current.AutomationId -eq '1' -and $_.Current.IsEnabled
    })
    if ($controls.Count -eq 1) { return $controls[0] }
  }
  $edit = Wait-Reading {
    $fields = @(Get-Controls $window ([System.Windows.Automation.ControlType]::Edit) | Where-Object { $_.Current.AutomationId -eq '1019' })
    if ($fields.Count -eq 1) { return $fields[0] }
    $next = Get-Next
    if ($next -and $next.Current.Name -match 'Next|下一步') {
      $radios = @(Get-Controls $window ([System.Windows.Automation.ControlType]::RadioButton))
      if ($radios.Count) {
        $mine = @($radios | Where-Object { $_.Current.Name -match 'only for me|仅为我|只为我|仅为当前用户' })
        if ($mine.Count -ne 1) { throw 'Unknown install scope' }
        $mine[0].GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
      }
      Invoke-Control $next
    }
  } 'No install directory page'
  $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
}
if ($Stage -eq 'Guard') {
  $packages.Guard = $packages.New
  . "$PSScriptRoot\installed-guard.ps1"
}
if ($Stage -eq 'Profile') { $packages.Profile = $packages.New }
. $openWizard
$initial = $value.Current.Value.TrimEnd('\')
if ($Stage -in @('Old','Guard','Profile')) {
  if ((Split-Path $initial -Leaf) -cne 'Monica' -or $initial -ieq $target -or (Test-Path -LiteralPath $initial)) { throw 'Unexpected default location' }
  Save-WindowImage $window 'Default'
  $value.SetValue($target)
} elseif ($Stage -eq 'Protect') {
  if ($initial -ine $originalTarget) { throw 'Expected the old installation directory' }
  $value.SetValue($target)
} elseif ($initial -ine $target) { throw 'Upgrade changed the directory' }
if ($value.Current.Value.TrimEnd('\') -ine $target) { throw 'Chosen folder rejected' }
Save-WindowImage $window $Stage
$install = Wait-Reading { Get-Next } 'No install button'
if ($install.Current.Name -notmatch 'Install|安装') { throw 'Unexpected directory page action' }
if ($Stage -eq 'New' -and ($running.HasExited -or $peer.HasExited)) { throw 'Process ended before install' }
function Complete-Wizard {
Wait-Reading {
  if ($installer.HasExited) { return $true }
  $finish = Get-Next
  if ($finish -and $finish.Current.Name -match 'Finish|完成') {
    foreach ($box in (Get-Controls $window ([System.Windows.Automation.ControlType]::CheckBox))) {
      $toggle = $box.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
      if ($toggle.Current.ToggleState -eq 'On') { $toggle.Toggle() }
      if ($toggle.Current.ToggleState -ne 'Off') { throw 'Unable to suppress automatic launch' }
    }
    Invoke-Control $finish
    return $true
  }
} 'Installation did not finish' 180 | Out-Null
if (!$installer.WaitForExit(30000) -or $installer.ExitCode -ne 0) { throw 'Installer did not exit successfully' }
}
if ($Stage -eq 'Protect') {
  Invoke-ProtectedInstall
  if ($blocked) {
    [pscustomobject]@{version=$old.ToString();exe=$exe;root=$root;initial=$initial;roaming=$roaming} | ConvertTo-Json -Compress
    return
  }
} else {
  Invoke-Control $install
  Complete-Wizard
}
if ($Stage -eq 'New') {
  if (!$running.HasExited -or $peer.HasExited -or $peer.Path -ine $other) { throw 'Wrong process cleanup scope' }
  # Only this generated five-minute sleeper, never a process looked up by name.
  $peer.Kill()
}
Assert-LocalDirectory $target
if ($Stage -eq 'Guard') {
  if ((Invoke-ProjectGit rev-parse HEAD) -cne $commit -or (Compare-Object -CaseSensitive $original @(Read-ProjectFiles))) { throw 'Project changed during the empty-folder control' }
}
if ($Stage -eq 'Profile') { (Get-FileHash -LiteralPath $exe).Hash | Set-Content -LiteralPath "$root\installed.sha256" -Encoding ASCII }
$actual = Get-ReleaseVersion (Get-Item -LiteralPath $exe)
if ($actual -ne (Get-ReleaseVersion $packages[$Stage]) -or
    (Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $target -or
    ($Stage -eq 'Old' -and (Test-Path -LiteralPath "$initial\Workbench.exe"))) { throw 'Wrong installation path or version' }
[pscustomobject]@{version=$actual.ToString();exe=$exe;root=$root;initial=$initial;roaming=$roaming} | ConvertTo-Json -Compress
