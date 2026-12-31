if ($MyInvocation.InvocationName -ne '.' -or $Stage -ne 'Guard' -or $env:MONICA_E2E_CASE -cne 'M001-03') { throw 'Expected an isolated wizard run' }
# Only sourced by the disposable installation wizard after all preflight checks.
# The final successful install is a positive control for all three rejected attempts.
$project = Join-Path $root 'project\Monica'
New-Item -ItemType Directory -Path $project | Out-Null
Assert-LocalDirectory $project
function Invoke-ProjectGit {
  $result = & git -C $project -c commit.gpgSign=false -c "core.hooksPath=$root\no-hooks" -c user.name=MonicaE2E -c user.email=fixture@example.invalid @args
  if ($LASTEXITCODE -ne 0) { throw 'Cannot prepare or read the temporary Git project' }
  $result
}
Invoke-ProjectGit init -q
Set-Content -LiteralPath (Join-Path $project 'keep.txt') -Value $RunId -Encoding ASCII
Invoke-ProjectGit add keep.txt
Invoke-ProjectGit commit -q -m 'Installer guard fixture'
$commit = Invoke-ProjectGit rev-parse HEAD
function Read-ProjectFiles {
  Get-ChildItem -LiteralPath $project -Force -Recurse | Sort-Object FullName | ForEach-Object {
    if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected redirected content' }
    $relative = $_.FullName.Substring($project.Length)
    if ($_.PSIsContainer) { "dir $relative" }
    else { "$relative $((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash)" }
  }
}
$original = @(Read-ProjectFiles)
function Assert-OriginalProject {
  Assert-LocalDirectory $project
  if ((Invoke-ProjectGit rev-parse HEAD) -cne $commit -or
      (Compare-Object -CaseSensitive $original @(Read-ProjectFiles)) -or
      (Test-Path -LiteralPath (Join-Path $project 'Workbench.exe')) -or
      (Test-Path -LiteralPath $remove)) { throw 'Installer changed the project or installed unexpectedly' }
}
function Test-DirectoryRejection([string]$Step) {
  . $openWizard
  $value.SetValue($project)
  if ($value.Current.Value.TrimEnd('\') -ine $project) { throw 'Wrong input in directory page' }
  $button = Wait-Reading { Get-Next } 'Missing install button'
  if ($button.Current.Name -notmatch 'Install|\u5b89\u88c5') { throw 'Unexpected installer action' }
  Invoke-Control $button
  $warning = Wait-Reading {
    if ($installer.HasExited) { throw 'Missing project warning' }
    foreach ($dialog in (Get-WindowElements $installer.Id)) {
      if ($dialog.Current.ClassName -ne '#32770' -or $dialog.Current.IsOffscreen) { continue }
      $message = ((Get-Controls $dialog ([System.Windows.Automation.ControlType]::Text) | ForEach-Object { $_.Current.Name }) -join ' ')
      if ($message.Contains('Monica needs an empty installation folder') -and $message.Contains($project)) {
        return $dialog
      }
    }
  } 'Missing empty-folder warning for the selected project'
  Save-WindowImage $warning $Step
  $ok = @(Get-Controls $warning ([System.Windows.Automation.ControlType]::Button) | Where-Object {
    $_.Current.AutomationId -eq '1' -and $_.Current.Name -match '^(OK|\u786e\u5b9a)'
  })
  if ($ok.Count -ne 1) { throw 'Cannot identify the warning confirmation' }
  Invoke-Control $ok[0]
  if (!$installer.WaitForExit(30000) -or $installer.ExitCode -ne 2) { throw 'Unexpected directory rejection exit code' }
  Assert-OriginalProject
}
Test-DirectoryRejection 'Occupied'
if (Test-Path -LiteralPath $reg) { throw 'Unexpected registration before the stale-location check' }
New-Item -Path $reg | Out-Null
New-ItemProperty -LiteralPath $reg -Name InstallLocation -PropertyType String -Value $project | Out-Null
Test-DirectoryRejection 'Stale'
if ((Get-ItemProperty -LiteralPath $reg).InstallLocation -ine $project) { throw 'Missing stale location before silent run' }
$silent = Start-Process -FilePath $packages.New.FullName -ArgumentList '/currentuser','/S',"/D=$project" -PassThru -WindowStyle Hidden
if (!$silent.WaitForExit(60000) -or $silent.ExitCode -ne 2) { throw 'Silent setup did not reject the protected project' }
Assert-OriginalProject
if ((Get-ItemProperty -LiteralPath $reg).InstallLocation -ine $project) { throw 'Test location changed' }
Remove-ItemProperty -LiteralPath $reg -Name InstallLocation
