import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { encodePowerShellCommand } from '../../../shared/shell/launch/powershell-command-encoding'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { mergePersistedWindowsPathAsync } from '../../pty/environment/windows-environment-path'

// These relays pass argv through to the same executable from both cmd and PowerShell.
const verifiedShims = new Map([
  ['0116ccaa122bb5554174801113c292e4a05ab590c1406dd0c0d6a263b2001253', 'v1'],
  ['7dc7f9e963b88bbfb7a529a82d1922adf642d386f096fc250e891e374884ee8e', 'v1'],
  ['29b47377c2c16cb54132cafceaad1e23920b29f1933b7d7d0f5c0d1b24b2fc10', 'v2'],
  ['e02a0a4a19be7b58c8f13e35308b1f30ae38b57dc428558b901ed0e403d680ab', 'v2'],
  ['19d5a2bbe658b2c46e2e2ec7dc1ba9466e2e0c671dd37cba7a55d73112fd41c1', 'v2-cmd-relay'],
  ['d2315bfc15e18757a94ef354a29773e2282c2759c034a203210be5122837ee3b', 'v2-ps-relay']
])

async function nativeExecutable(
  path: string,
  home: string,
  allowRelay = true
): Promise<string | null> {
  const found = await lstat(path)
  if (!found.isFile()) {
    return null
  }
  if (/^opencode2?\.exe$/iu.test(basename(path))) {
    return realpath(path)
  }
  if (found.size > 4096) {
    return null
  }
  const source = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
  const kind = verifiedShims.get(createHash('sha256').update(source).digest('hex'))
  if (kind === 'v1' || kind === 'v2') {
    const pkg = kind === 'v1' ? 'opencode-ai' : '@opencode/cli'
    return nativeExecutable(
      join(dirname(path), 'node_modules', pkg, 'bin', 'opencode.exe'),
      home,
      false
    )
  }
  if (allowRelay && (kind === 'v2-cmd-relay' || kind === 'v2-ps-relay')) {
    const ext = kind === 'v2-ps-relay' ? 'ps1' : 'cmd'
    return nativeExecutable(join(home, 'opencode2', `opencode.${ext}`), home, false)
  }
  return null
}

function shellState(command: string | null): string {
  // Only a validated literal command name may be used for the native shell lookups.
  const name = command && /^opencode2?(?:\.(?:exe|cmd))?$/iu.test(command) ? command : ''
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

export async function resolveWindowsOpenCodeLaunch(
  command: string,
  options: {
    env: NodeJS.ProcessEnv
    cwd: string
    home: string
    isConfigOverride(name: string): boolean
  }
): Promise<
  | { kind: 'ready'; executable: string }
  | {
      kind:
        | 'not-installed'
        | 'launch-override'
        | 'shell-override'
        | 'config-override'
        | 'unverified'
    }
> {
  const commandPath = await resolveCommandOnLocalPath(command, options)
  if (!commandPath) {
    return { kind: 'not-installed' }
  }
  const executable = await nativeExecutable(commandPath, options.home)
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
    return { kind: 'unverified' }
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
      const actual = candidate && (await nativeExecutable(candidate, options.home))
      if (actual?.toLowerCase() !== executable.toLowerCase()) {
        return { kind: 'launch-override' }
      }
    }
  }
  return { kind: 'ready', executable }
}
