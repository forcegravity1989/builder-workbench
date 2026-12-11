import { isAbsolute } from 'node:path'
import { runProcess } from '@orca/process-host'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { encodePowerShellCommand } from '../../../shared/shell/launch/powershell-command-encoding'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { mergePersistedWindowsPathAsync } from '../../pty/environment/windows-environment-path'

export type WindowsNativeLaunch =
  | { kind: 'ready'; executable: string }
  | {
      kind: 'not-installed' | 'launch-override' | 'shell-override' | 'config-override' | 'unknown'
    }

function shellState(command: string | null): string {
  const name =
    command && /^(?:opencode2?|dsh(?:-tui)?|dst|node)(?:\.(?:exe|cmd))?$/iu.test(command)
      ? command
      : ''
  return String.raw`
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'ModuleQualified'
$docs = [Environment]::GetFolderPath('MyDocuments', 'DoNotVerify')
$pf = [Environment]::GetFolderPath('ProgramFiles', 'DoNotVerify')
$profiles = @($PROFILE.AllUsersAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.CurrentUserCurrentHost)
foreach ($dir in @("$docs\WindowsPowerShell", "$docs\PowerShell", "$pf\PowerShell\7")) {
  $profiles += @("$dir\profile.ps1", "$dir\Microsoft.PowerShell_profile.ps1")
}
foreach ($profilePath in $profiles) {
  if ([IO.File]::Exists($profilePath) -and ([IO.FileInfo]::new($profilePath)).Length -ne 0) { exit 3 }
}
foreach ($hive in @([Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryHive]::LocalMachine)) {
  foreach ($view in @([Microsoft.Win32.RegistryView]::Registry64, [Microsoft.Win32.RegistryView]::Registry32)) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    $cmd = $base.OpenSubKey('SOFTWARE\Microsoft\Command Processor')
    if ($cmd -and $cmd.GetValue('AutoRun')) { exit 3 }
  }
}
$user = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$machine = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment')
$volatile = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Volatile Environment')
if (!$machine) { throw 'The Windows environment could not be read' }
$persisted = @()
foreach ($key in @($machine, $user, $volatile)) {
  if ($key) { $persisted += $key.GetValueNames() }
}
$psFound = ''
$cmdFound = ''
if ('${name}') {
  $program = $ExecutionContext.InvokeCommand.GetCommand('${name}', [System.Management.Automation.CommandTypes]'Application,ExternalScript')
  if ($program) { $psFound = $program.Source }
  $where = [IO.Path]::Combine([Environment]::GetFolderPath('System'), 'where.exe')
  $cmdMatches = @(& $where '${name}' 2>$null)
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1) { throw 'CMD command lookup did not finish' }
  foreach ($candidate in $cmdMatches) {
    if (!$candidate.EndsWith('\${name}', [StringComparison]::OrdinalIgnoreCase) -or '${name}'.Contains('.')) {
      $cmdFound = $candidate
      break
    }
  }
}
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
@{
  ProgramData = [Environment]::GetFolderPath('CommonApplicationData', 'DoNotVerify')
  UserProfile = [Environment]::GetFolderPath('UserProfile', 'DoNotVerify')
  Persisted = @($persisted)
  PSCommand = $psFound
  CmdCommand = $cmdFound
} | Microsoft.PowerShell.Utility\ConvertTo-Json -Compress
`
}

export async function resolveWindowsNativeLaunch(
  command: string,
  options: {
    env: NodeJS.ProcessEnv
    cwd: string
    home: string
    isConfigOverride(name: string): boolean
    nativeExecutable(path: string): Promise<string | null>
  }
): Promise<WindowsNativeLaunch> {
  const commandPath = await resolveCommandOnLocalPath(command, options)
  if (!commandPath) {
    return { kind: 'not-installed' }
  }
  const executable = await options.nativeExecutable(commandPath)
  if (!executable) {
    return { kind: 'launch-override' }
  }
  const explicit = isAbsolute(command)
  const result = await runProcess({
    program: windowsPowerShellPath(),
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      encodePowerShellCommand(shellState(explicit ? null : command))
    ],
    cwd: options.cwd,
    env: options.env,
    timeoutMs: 5_000,
    maxOutputBytes: 32_768
  })
  if (result.code === 3) {
    return { kind: 'shell-override' }
  }
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    return { kind: 'unknown' }
  }
  const state = JSON.parse(result.stdout) as {
    ProgramData: string
    UserProfile: string
    Persisted: string[]
    PSCommand: string
    CmdCommand: string
  }
  if (
    state.UserProfile.toLowerCase() !== options.home.toLowerCase() ||
    state.ProgramData.toLowerCase() !==
      (options.env.PROGRAMDATA || 'C:\\ProgramData').toLowerCase() ||
    state.Persisted.some(
      (key) => key.toUpperCase() === 'HOME' || options.isConfigOverride(key.toUpperCase())
    )
  ) {
    return { kind: 'config-override' }
  }
  if (!explicit) {
    const ptyEnv = { ...options.env }
    await mergePersistedWindowsPathAsync(ptyEnv)
    const pty = await resolveCommandOnLocalPath(command, { ...options, env: ptyEnv })
    for (const candidate of [state.PSCommand, state.CmdCommand, pty]) {
      const actual = candidate && (await options.nativeExecutable(candidate))
      if (actual?.toLowerCase() !== executable.toLowerCase()) {
        return { kind: 'launch-override' }
      }
    }
  }
  return { kind: 'ready', executable }
}
