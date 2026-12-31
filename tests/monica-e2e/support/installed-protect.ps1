# Loaded by the existing wizard only after it has checked the signed-off packages and old path.
if ($MyInvocation.InvocationName -ne '.' -or $Stage -ne 'Protect' -or
    $env:MONICA_E2E_CASE -cnotin @('M002-02','M002-03')) { throw 'Expected a project protection test' }
$blocked = $env:MONICA_E2E_CASE -ceq 'M002-02'
$packages.Protect = $packages.New
$originalTarget = $target
$originalExe = $exe
foreach ($leaf in @('aa-notes','zz-projects')) { Assert-LocalDirectory (Join-Path $target $leaf) }
if (Test-Path -LiteralPath "$target\.git") { throw 'Unexpected install root repository' }
$oldDigest = (Get-FileHash -LiteralPath $exe).Hash
if (!$blocked) {
  $target = Join-Path $root 'Relocated'
  if (Test-Path -LiteralPath $target) { throw 'Unexpected relocation destination' }
  New-Item -ItemType Directory -Path $target | Out-Null
  $exe = Join-Path $target 'Workbench.exe'
}

function Invoke-ProtectedInstall {
  if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($root)).DriveFormat -ne 'NTFS') { throw 'Expected NTFS' }
  $watcher = [IO.FileSystemWatcher]::new($root)
  $watcher.IncludeSubdirectories = $true
  $watcher.NotifyFilter = [IO.NotifyFilters]::DirectoryName
  $watcher.InternalBufferSize = 65536
  $hold = $null
  try {
    foreach ($kind in @('Created','Deleted','Renamed','Error')) {
      Register-ObjectEvent -InputObject $watcher -EventName $kind -SourceIdentifier "$RunId-$kind" | Out-Null
    }
    $watcher.EnableRaisingEvents = $true
    if ($blocked) {
      $file = "$originalTarget\zz-projects\locked.txt"
      $hold = [IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    }
    Invoke-Control $install
    if ($blocked) {
      $warning = Wait-Reading {
        foreach ($candidate in (Get-WindowElements $installer.Id)) {
          $words = @(Get-Controls $candidate ([System.Windows.Automation.ControlType]::Text) |
            ForEach-Object { $_.Current.Name }) -join ' '
          if ($words.Contains('could not safely protect projects') -and $words.Contains($originalTarget)) { return $candidate }
        }
      } 'Missing directory protection warning'
      Save-WindowImage $warning 'Blocked'
      $ok = @(Get-Controls $warning ([System.Windows.Automation.ControlType]::Button) | Where-Object { $_.Current.AutomationId -eq '1' })
      if ($ok.Count -ne 1) { throw 'Unexpected protection dialog' }
      Invoke-Control $ok[0]
      if (!$installer.WaitForExit(30000) -or $installer.ExitCode -ne 2) { throw 'Protection did not abort installation' }
      if ((Get-FileHash -LiteralPath $originalExe).Hash -ne $oldDigest -or
          (Get-ReleaseVersion (Get-Item -LiteralPath $originalExe)) -ne $old -or
          (Get-ItemProperty -LiteralPath $reg).InstallLocation.TrimEnd('\') -ine $originalTarget) {
        throw 'Old installation was modified'
      }
    } else {
      Complete-Wizard
    }
    $required = if ($blocked) { @('aa-notes') } else { @('aa-notes','zz-projects') }
    # Same-volume moves can arrive as a rename or a removal and addition.
    # Require both ends in sequence, plus the original NTFS identities read by the caller.
    $events = Wait-Reading {
      $seen = @(Get-Event | Where-Object SourceIdentifier -Like "$RunId-*" | Sort-Object EventIdentifier | ForEach-Object {
        $item = $_.SourceEventArgs
        switch ($_.SourceIdentifier) {
          "$RunId-Error"   { throw 'Incomplete directory monitoring' }
          "$RunId-Renamed" { "-$($item.OldFullPath)"; "+$($item.FullPath)" }
          "$RunId-Deleted" { "-$($item.FullPath)" }
          "$RunId-Created" { "+$($item.FullPath)" }
        }
      })
      $staging = $null
      $moves = foreach ($child in $required) {
        $original = "$originalTarget\$child"
        $steps = @($seen | Where-Object {
          $_.Substring(1) -eq $original -or $_.Substring(1) -like "$originalTarget.user-keep-*\$child"
        })
        if ($steps.Count -ne 4) { return }
        $temp = $steps[1].Substring(1)
        if ($temp -notlike "$originalTarget.user-keep-*\$child" -or
            $steps[0] -ne "-$original" -or $steps[1] -ne "+$temp" -or
            $steps[2] -ne "-$temp" -or $steps[3] -ne "+$original") { return }
        $parent = [IO.Path]::GetDirectoryName($temp)
        if ([IO.Path]::GetDirectoryName($parent) -ine $root -or ($staging -and $staging -ine $parent)) {
          throw 'Unexpected staging directory'
        }
        $staging = $parent
        $temp
        $original
      }
      if ($blocked -and ($seen -like "?$originalTarget.user-keep-*\zz-projects" -or
          $seen -contains "-$originalTarget\zz-projects")) { throw 'Locked directory unexpectedly moved' }
      $moves
    } 'Missing staged directory or restoration'
    $events | Set-Content -LiteralPath "$root\moves.txt" -Encoding UTF8
  } finally {
    if ($hold) { $hold.Dispose() }
    $watcher.Dispose()
    foreach ($kind in @('Created','Deleted','Renamed','Error')) {
      Unregister-Event -SourceIdentifier "$RunId-$kind" -ErrorAction SilentlyContinue
    }
  }
}
