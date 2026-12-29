# M001 post-install evidence only. Run with -NoProfile -NonInteractive -File.
# No install or app launch. Use the checkout for the release under test.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AppPath,
    [Parameter(Mandatory)][string]$InstallerPath,
    [ValidateSet('CurrentUser', 'AllUsers')][string]$Scope = 'CurrentUser'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-MonicaFile([string]$Path, [string]$Name) {
    if ($Path -notmatch '^[a-zA-Z]:\\' -or ![IO.File]::Exists($Path)) {
        throw "Expected an existing absolute drive path for $Name"
    }
    $file = Get-Item -LiteralPath $Path
    if ($file.Name -cne $Name) { throw "Incorrect filename for $Name" }
    return $file
}

function Assert-MonicaLink([string]$Folder, [string]$Expected) {
    # Like tests/tools/win-update-e2e/registry-shortcut-backup.mjs, respect
    # redirected desktops. Look up only the exact NSIS shortcut, never recurse.
    $directory = [Environment]::GetFolderPath($Folder)
    if ($directory -notmatch '^[a-zA-Z]:\\') { throw "Unavailable local folder: $Folder" }
    $link = Get-Item -LiteralPath ([IO.Path]::Combine($directory, 'Monica.lnk'))
    if ($link.Name -cne 'Monica.lnk' -or $link.PSIsContainer) { throw "Incorrect link in $Folder" }
    # CreateShortcut opens an existing link. Never call Save or launch its target.
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link.FullName)
    if ($shortcut.TargetPath -ine $Expected) { throw "Wrong Monica shortcut target in $Folder" }
}

function Assert-MonicaRegistration([string]$Exe) {
    # electron-builder NsisTarget UUIDv5 for build-win-workbench.mjs's
    # com.stablyai.workbench.dev. NSIS writes location and uninstall data separately.
    $id = '6acb4b93-8abf-505b-809e-c496e5d91033'
    # multiUser.nsh chooses HKCU or HKLM with the shortcut scope.
    # common.nsh selects the 64-bit registry view for x64 and ARM64.
    $root = if ($Scope -eq 'AllUsers') { 'LocalMachine' } else { 'CurrentUser' }
    $hive = [Microsoft.Win32.RegistryKey]::OpenBaseKey($root, 'Registry64')
    $install = $uninstall = $null
    try {
        $install = $hive.OpenSubKey("Software\$id")
        $uninstall = $hive.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\Uninstall\$id")
        if (!$install -or !$uninstall) { throw "Missing Monica registration for $Scope" }
        $dir = [IO.Path]::GetDirectoryName($Exe)
        $location = [string]$install.GetValue('InstallLocation')
        if ($location.TrimEnd('\') -ine $dir -or $uninstall.GetValue('DisplayName') -cne 'Monica') {
            throw 'Monica display name or install location does not match'
        }
        if ($uninstall.GetValue('SystemComponent', 0) -eq 1) {
            throw 'Monica registration is hidden from installed apps'
        }
        # Match the executable only, not NSIS arguments or quoting. Do not run it.
        $remove = [IO.Path]::Combine($dir, 'Uninstall Workbench.exe')
        $target = [regex]::Escape($remove)
        $command = [string]$uninstall.GetValue('UninstallString')
        if ($command.TrimStart() -inotmatch ('^(?:"{0}"|{0})(?:\s|$)' -f $target) -or
            ![IO.File]::Exists($remove)) { throw 'Uninstaller does not belong to this installation' }
    } finally {
        if ($uninstall) { $uninstall.Dispose() }
        if ($install) { $install.Dispose() }
        $hive.Dispose()
    }
}

function Get-MonicaIconSize([string]$Exe, [string]$Reference) {
    # Compare the shell-selected frame against the matching checked-in ICO
    # frame. This does not inspect every scale or the live shell icon cache.
    $actual = $expected = $a = $b = $null
    try {
        $actual = [Drawing.Icon]::ExtractAssociatedIcon($Exe)
        if (!$actual -or $actual.Width -ne $actual.Height -or
            $actual.Width -notin 16, 32, 48, 64, 128, 256) { throw 'No comparable icon frame' }
        $expected = [Drawing.Icon]::new($Reference, $actual.Width, $actual.Height)
        $a = $actual.ToBitmap()
        $b = $expected.ToBitmap()
        if ($a.Size -ne $b.Size) { throw 'Icon frame size mismatch' }
        for ($x = 0; $x -lt $a.Width; $x++) {
            for ($y = 0; $y -lt $a.Height; $y++) {
                $actualPixel = $a.GetPixel($x, $y)
                $expectedPixel = $b.GetPixel($x, $y)
                if ($actualPixel.A -eq 0 -and $expectedPixel.A -eq 0) { continue }
                if ($actualPixel.ToArgb() -ne $expectedPixel.ToArgb()) {
                    throw ('Monica icon mismatch on ' + [IO.Path]::GetFileName($Exe))
                }
            }
        }
        return $actual.Width
    } finally {
        foreach ($item in @($a, $b, $actual, $expected)) {
            if ($item) { $item.Dispose() }
        }
    }
}

try {
    if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Requires Windows' }
    $app = Get-MonicaFile $AppPath 'Workbench.exe'
    $setup = Get-MonicaFile $InstallerPath 'monica-windows-setup.exe'
    Assert-MonicaRegistration $app.FullName
    if ($Scope -eq 'AllUsers') {
        Assert-MonicaLink 'CommonPrograms' $app.FullName
        Assert-MonicaLink 'CommonDesktopDirectory' $app.FullName
    } else {
        Assert-MonicaLink 'Programs' $app.FullName
        Assert-MonicaLink 'DesktopDirectory' $app.FullName
    }
    Add-Type -AssemblyName System.Drawing
    $ico = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..\resources\build\icon.ico")
    $appSize = Get-MonicaIconSize $app.FullName $ico
    $setupSize = Get-MonicaIconSize $setup.FullName $ico
    [ordered]@{
        scope = $Scope
        installerFilename = $setup.Name
        'M001/name/start' = 'Monica.lnk targets the supplied Workbench.exe'
        'M001/name/desktop' = 'Monica.lnk targets the supplied Workbench.exe'
        'M001/name/apps' = 'Unhidden Monica uninstall registration matches this installation'
        'M001/icon/setup' = "Matched $setupSize px frame"
        'M001/icon/app' = "Matched $appSize px frame"
        notVerified = @('Windows Settings list UI', 'M001/name/package (wizard)', 'M001/choose', 'M001/guard', 'M001/tray', 'install', 'upgrade')
    } | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
