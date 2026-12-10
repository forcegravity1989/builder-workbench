import { createHash, timingSafeEqual } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { runProcess } from '@orca/process-host'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { encodePowerShellCommand } from '../../../shared/shell/launch/powershell-command-encoding'
import { CLAUDE_GATEWAY_TOKEN } from './claude-settings'

const NATIVE_STATE = String.raw`
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'ModuleQualified'
$programFiles = [Environment]::GetFolderPath('ProgramFiles')
$userProfile = [Environment]::GetFolderPath('UserProfile', 'DoNotVerify')
$documents = [Environment]::GetFolderPath('MyDocuments', 'DoNotVerify')
$user = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$machine = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment')
$volatile = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Volatile Environment')
if (!$machine) { throw 'The Windows environment could not be read' }
$tokenDigest = ''
if ($user -and $user.GetValueNames() -icontains '${CLAUDE_GATEWAY_TOKEN}' -and
    (!$volatile -or $volatile.GetValueNames() -inotcontains '${CLAUDE_GATEWAY_TOKEN}') -and
    $user.GetValueKind('${CLAUDE_GATEWAY_TOKEN}') -eq [Microsoft.Win32.RegistryValueKind]::String) {
    $value = $user.GetValue('${CLAUDE_GATEWAY_TOKEN}')
    if ($value) {
        $sha = [Security.Cryptography.SHA256]::Create()
        $tokenDigest = [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($value)))
        $sha.Dispose()
    }
}
$persisted = @()
foreach ($key in @($machine, $user)) {
    if ($key) { $persisted += $key.GetValueNames() }
}
if ($volatile) {
    foreach ($name in $volatile.GetValueNames()) {
        if ($name -ine 'USERPROFILE') { $persisted += $name }
    }
}
$managed = $false
$shellOverride = $false
foreach ($hive in @([Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryHive]::LocalMachine)) {
    foreach ($view in @([Microsoft.Win32.RegistryView]::Registry64, [Microsoft.Win32.RegistryView]::Registry32)) {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
        $policy = $base.OpenSubKey('SOFTWARE\Policies\ClaudeCode')
        if ($policy -and ($policy.ValueCount -ne 0 -or $policy.SubKeyCount -ne 0)) { $managed = $true }
        $cmd = $base.OpenSubKey('SOFTWARE\Microsoft\Command Processor')
        if ($cmd -and $cmd.GetValue('AutoRun')) { $shellOverride = $true }
    }
}
$profiles = @($PROFILE.AllUsersAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.CurrentUserCurrentHost)
foreach ($pfDir in @("$documents\WindowsPowerShell", "$documents\PowerShell", "$programFiles\PowerShell\7")) {
    $profiles += @("$pfDir\profile.ps1", "$pfDir\Microsoft.PowerShell_profile.ps1")
}
$claude = $ExecutionContext.InvokeCommand.GetCommand('claude', [System.Management.Automation.CommandTypes]'Application,ExternalScript')
$where = [IO.Path]::Combine([Environment]::GetFolderPath('System'), 'where.exe')
$cmdMatches = @(& $where claude 2>$null)
if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1) { throw 'CMD command lookup did not finish' }
$cmdClaude = ''
foreach ($candidate in $cmdMatches) {
    if ($candidate.EndsWith('\claude', [StringComparison]::OrdinalIgnoreCase)) { continue }
    $cmdClaude = $candidate
    break
}
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
@{
    ProgramFiles = $programFiles
    UserProfile = $userProfile
    Persisted = @($persisted)
    TokenDigest = $tokenDigest
    Managed = $managed
    ShellOverride = $shellOverride
    Profiles = @($profiles)
    Command = if ($claude) { $claude.Source } else { '' }
    CmdCommand = $cmdClaude
} | Microsoft.PowerShell.Utility\ConvertTo-Json -Compress
`

export type ClaudeWindowsState = {
  ProgramFiles: string
  UserProfile: string
  Persisted: string[]
  TokenDigest: string
  Managed: boolean
  ShellOverride: boolean
  Profiles: string[]
  Command: string
  CmdCommand: string
}

export async function readClaudeWindowsState(
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<ClaudeWindowsState | null> {
  const result = await runProcess({
    program: windowsPowerShellPath(),
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      encodePowerShellCommand(NATIVE_STATE)
    ],
    cwd,
    env,
    timeoutMs: 5_000,
    maxOutputBytes: 32_768
  })
  if (result.code !== 0 || result.timedOut) {
    return null
  }
  const value = JSON.parse(result.stdout) as ClaudeWindowsState
  return value &&
    isAbsolute(value.ProgramFiles) &&
    isAbsolute(value.UserProfile) &&
    Array.isArray(value.Persisted) &&
    Array.isArray(value.Profiles) &&
    typeof value.TokenDigest === 'string' &&
    typeof value.Managed === 'boolean' &&
    typeof value.ShellOverride === 'boolean' &&
    typeof value.Command === 'string' &&
    typeof value.CmdCommand === 'string'
    ? value
    : null
}

export function activeClaudeTokenDigest(
  env: NodeJS.ProcessEnv,
  persistedTokenDigest: string
): string | null {
  const inherited = Object.entries(env).filter(
    ([name, value]) => name.toUpperCase() === CLAUDE_GATEWAY_TOKEN && value !== undefined
  )
  const value = inherited[0]?.[1]
  const active =
    inherited.length === 1 && value ? createHash('sha256').update(value).digest() : null
  const persisted = Buffer.from(persistedTokenDigest, 'base64')
  return active && persisted.length === active.length && timingSafeEqual(active, persisted)
    ? active.toString('hex')
    : null
}

export async function hasClaudeShellProfile(state: ClaudeWindowsState): Promise<boolean> {
  for (const profile of new Set(state.Profiles)) {
    if (!isAbsolute(profile)) {
      return true
    }
    try {
      const info = await lstat(profile)
      if (!info.isFile() || info.size !== 0) {
        return true
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
  }
  return false
}

// The npm launchers verified for this CLI relay argv without setting any environment variables.
const verifiedNpmShim = new Map([
  ['claude.ps1', 'b5f3d62824ffd02d9e9ca8786868f4d1233d78a68a199d8e91d3cd3a9a11b4f7'],
  ['claude.cmd', '542d9d1ddde28df8887d15e13c583b0243589dd30a6f5ecc5dc844c344af1412']
])

async function nativeClaudeExecutable(command: string): Promise<string | null> {
  if (!isAbsolute(command)) {
    return null
  }
  const name = basename(command).toLowerCase()
  const info = await lstat(command)
  if (!info.isFile()) {
    return null
  }
  if (name === 'claude.exe') {
    return command
  }
  const hash = verifiedNpmShim.get(name)
  if (!hash || info.size > 4096) {
    return null
  }
  const source = (await readFile(command, 'utf8')).replaceAll('\r\n', '\n')
  if (createHash('sha256').update(source).digest('hex') !== hash) {
    return null
  }
  const exe = join(
    dirname(command),
    'node_modules',
    '@anthropic-ai',
    'claude-code',
    'bin',
    'claude.exe'
  )
  return (await lstat(exe)).isFile() ? exe : null
}

export async function resolveStockWindowsClaude(
  powerShellCommand: string,
  cmdCommand: string
): Promise<{ kind: 'ready'; executable: string } | { kind: 'not-installed' | 'launch-override' }> {
  if (!powerShellCommand && !cmdCommand) {
    return { kind: 'not-installed' }
  }
  const exe = await nativeClaudeExecutable(powerShellCommand)
  const cmdExe = await nativeClaudeExecutable(cmdCommand)
  return exe && cmdExe && relative(exe.toLowerCase(), cmdExe.toLowerCase()) === ''
    ? { kind: 'ready', executable: exe }
    : { kind: 'launch-override' }
}
