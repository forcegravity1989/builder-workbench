# Only called by installed journeys on a disposable, offline, interactive Windows VM.
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$who = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($env:MONICA_E2E_INSTALLED -ne '1' -or $env:MONICA_E2E_CASE -cnotin @('M001-02','M001-03','M137-02','M137-03','M006-06','M020-04','M055-02','M002-02','M002-03') -or
    !$env:MONICA_E2E_DISPOSABLE_USER -or $who.Name -ine $env:MONICA_E2E_DISPOSABLE_USER -or
    $who.Name -notmatch ('^' + [regex]::Escape($env:COMPUTERNAME) + '\\MonicaE2E[A-Za-z0-9_-]*$') -or
    ([Security.Principal.WindowsPrincipal]::new($who)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or
    ![Environment]::UserInteractive -or ![Environment]::Is64BitProcess) {
  throw 'Requires a non-elevated disposable local MonicaE2E user in an interactive 64-bit VM.'
}
$model = (Get-CimInstance -ClassName Win32_ComputerSystem).Model
if ($model -notmatch '^(Virtual Machine|VirtualBox|VMware Virtual Platform|KVM|Standard PC.*)$') {
  throw 'Expected a dedicated virtual machine.'
}
if (Get-NetAdapter | Where-Object Status -eq 'Up') { throw 'Disconnect VM network adapters first.' }
if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid run identifier' }
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "MonicaE2E-$RunId"
$target = Join-Path $root 'Monica'
$exe = Join-Path $target 'Workbench.exe'
$guid = '6acb4b93-8abf-505b-809e-c496e5d91033'
$reg = "HKCU:\Software\$guid"
$remove = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid"
$roaming = [Environment]::GetFolderPath('ApplicationData')
$programs = [Environment]::GetFolderPath('Programs')
$menuLink = Join-Path $programs 'Monica.lnk'
$pinnedLink = Join-Path $roaming 'Microsoft\Windows\Internet Explorer\Quick Launch\User Pinned\TaskBar\Monica.lnk'
function Assert-LocalDirectory([string]$Directory) {
  if ($Directory -notmatch '^[A-Za-z]:\\') { throw 'Expected local drive' }
  $item = Get-Item -LiteralPath $Directory
  while ($item) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected test directory' }
    $item = $item.Parent
  }
}
foreach ($dir in @($roaming,$programs,[Environment]::GetFolderPath('DesktopDirectory'),[Environment]::GetFolderPath('LocalApplicationData'))) {
  Assert-LocalDirectory $dir
  if (!$dir.StartsWith($env:USERPROFILE+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected test profile' }
}
$profileDirectory = [Environment]::GetFolderPath('UserProfile')
if ($env:USERPROFILE -ine $profileDirectory -or $env:APPDATA -ine $roaming -or
    $env:LOCALAPPDATA -ine [Environment]::GetFolderPath('LocalApplicationData') -or
    (Split-Path $profileDirectory -Leaf) -ine $who.Name.Split('\')[-1] -or
    $programs -ine "$roaming\Microsoft\Windows\Start Menu\Programs") { throw 'Unexpected user folders' }
$ancestor = Split-Path $pinnedLink -Parent
while (!(Test-Path -LiteralPath $ancestor)) { $ancestor = Split-Path $ancestor -Parent }
Assert-LocalDirectory $ancestor
function Wait-Reading([scriptblock]$Read,[string]$Failure,[int]$Seconds=25) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  do {
    $value = & $Read
    if ($value) { return $value }
    Start-Sleep -Milliseconds 180
  } while ($watch.Elapsed.TotalSeconds -lt $Seconds)
  throw $Failure
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Drawing
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
function Get-WindowElements([int]$Owner) {
  $match = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$Owner)
  $desktop.FindAll([System.Windows.Automation.TreeScope]::Children,$match)
}
function Get-Controls($Element,[System.Windows.Automation.ControlType]$Kind) {
  $match = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,$Kind)
  $Element.FindAll([System.Windows.Automation.TreeScope]::Descendants,$match) | Where-Object { !$_.Current.IsOffscreen }
}
function Invoke-Control($Control) {
  if (!$Control.Current.IsEnabled) { throw 'Required control disabled' }
  $Control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Save-WindowImage($Element,[string]$Name) {
  $box = $Element.Current.BoundingRectangle
  if ($box.Width -lt 4 -or $box.Height -lt 4 -or $Element.Current.IsOffscreen) { throw 'No visible target to capture' }
  $image = [Drawing.Bitmap]::new([int]$box.Width,[int]$box.Height)
  try {
    $graphics = [Drawing.Graphics]::FromImage($image)
    try { $graphics.CopyFromScreen([int]$box.Left,[int]$box.Top,0,0,$image.Size) }
    finally { $graphics.Dispose() }
    $image.Save((Join-Path $root "$Name.png"),[Drawing.Imaging.ImageFormat]::Png)
  } finally { $image.Dispose() }
}
