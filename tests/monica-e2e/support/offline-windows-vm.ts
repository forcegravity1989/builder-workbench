import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect } from '@playwright/test'

// The offline probes use a disposable interactive Windows VM without changing its network settings.
export function requireOfflineVm(id: 'M111-05' | 'M119-03' | 'M223-03' | 'M223-04' | 'M234-02') {
  const systemRoot = process.env.SystemRoot
  if (
    process.platform !== 'win32' ||
    !systemRoot ||
    process.env.MONICA_E2E_INSTALLED !== '1' ||
    process.env.MONICA_E2E_CASE !== id
  ) {
    throw new Error('仅限显式选择的断网专机用例')
  }
  const shell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const check = String.raw`
    $ErrorActionPreference='Stop'
    $who=[Security.Principal.WindowsIdentity]::GetCurrent()
    if ($who.Name -ine $env:MONICA_E2E_DISPOSABLE_USER -or
        $who.Name -notmatch ('^'+[regex]::Escape($env:COMPUTERNAME)+'\\MonicaE2E[A-Za-z0-9_-]*$') -or
        ([Security.Principal.WindowsPrincipal]::new($who)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or
        ![Environment]::Is64BitProcess -or ![Environment]::UserInteractive) {throw 'Expected a disposable non-admin user'}
    if((Get-CimInstance Win32_ComputerSystem).Model -notmatch '^(Virtual Machine|VirtualBox|VMware Virtual Platform|KVM|Standard PC.*)$'){throw 'VM required'}
    if(Get-NetAdapter | Where-Object Status -eq 'Up'){throw 'VM must be offline'}
    if(Get-NetIPInterface | Where-Object { $_.InterfaceIndex -ne 1 -and $_.ConnectionState -eq 'Connected' }){throw 'Unexpected connected IP interface'}
    $paths=@([IO.Path]::GetTempPath())
    if($env:MONICA_E2E_CASE -eq 'M234-02'){ $paths+=$env:MONICA_E2E_CLAUDE_EXE }
    if($env:MONICA_E2E_CASE -eq 'M119-03'){
      if(Get-Process -Name codex -ErrorAction SilentlyContinue){throw 'Another Codex is running'}
      $paths+=$env:ORCA_CODEX_CONTRACT_BINARY
    }
    foreach($path in $paths){
      if($path -notmatch '^[A-Za-z]:\\' -or [IO.DriveInfo]::new([IO.Path]::GetPathRoot($path)).DriveType -ne 'Fixed'){throw 'Local fixed drive required'}
      $item=Get-Item -LiteralPath $path
      if($item.PSDrive.DisplayRoot -or $item.FullName -notmatch '^[A-Za-z]:\\'){throw 'Local disk required'}
      while($item){
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
        if($item.PSIsContainer){$item=$item.Parent}else{$item=$item.Directory}
      }
    }
    'isolated'
  `
  expect(
    execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', check], {
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8'
    }).trim()
  ).toBe('isolated')
  return systemRoot
}
