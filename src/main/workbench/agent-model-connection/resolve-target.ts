import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { app } from 'electron'
import {
  getTuiAgentLaunchCommand,
  TUI_AGENT_CONFIG
} from '../../../shared/agent-launch/catalog/tui-agent-config'
import { isTuiAgentEnabled } from '../../../shared/agent-launch/catalog/tui-agent-selection'
import { projectAgentLaunchProfile } from '../../../shared/agent-launch/choices/agent-launch-profile'
import { nativeChatPreferenceFor } from '../../../shared/agent-launch/choices/structured-native-chat-launch-route'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { forEachWithConcurrency } from '../../../shared/concurrency/map-with-concurrency'
import {
  getConnectionExecutionHostId,
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { normalizeGlobalWindowsRuntimeDefault } from '../../../shared/execution-host/project-runtime-preference'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { canonicalizeWindowsShellOverride } from '../../../shared/shell/launch/windows-terminal-shell'
import {
  isOpenCodeModelConnectionAgent,
  type ModelConnectionAgent
} from '../../../shared/workbench/agent-model-connection'
import { getSelectedClaudeAccountIdForTarget } from '../../claude-accounts/selection/runtime-selection'
import {
  daemonOwnsFreshPersistentPtys,
  getDaemonSpawner
} from '../../daemon/providers/lifecycle/daemon-provider-state'
import { readWorktreeList } from '../../git/worktrees/catalog/worktree-list-reader'
import { getDefaultFloatingWorkspacePath } from '../../ipc/worktrees/floating-workspace-directory'
import { getManagedDataAccountService } from '../../managed-data-accounts/service'
import type { Store } from '../../persistence/loading-store/store'
import { resolveFloatingWorkspacePath } from '../../persistence/restoring-sessions/floating-workspace-normalization'
import { resolveLocalWorkspaceRuntime } from '../../workspaces/execution-host/local-project-runtime-resolution'
import { resolveLocalPtyOptions } from '../../workspaces/execution-host/local-project-runtime-pty-options'
import { resolveClaudeTarget } from './claude'
import { resolveDshTarget } from './dsh'
import type { NativeAvailability } from './native-target'
import { resolveOpenCodeTarget } from './opencode'

type LaunchStore = Pick<Store, 'getSettings' | 'getRepos' | 'getProjects' | 'getFolderWorkspaces'>

function isNativeDirectory(path: string): boolean {
  // Only fully qualified drive paths: drive-relative/root-relative and network paths do not
  // identify the same location in both launch contexts.
  return process.platform === 'win32'
    ? /^[a-z]:[\\/]/iu.test(path) && !parseWslUncPath(path)
    : isAbsolute(path)
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function localLaunchDirectories(
  store: LaunchStore,
  home: string,
  floating: string
): Promise<string[]> {
  const dirs = new Map<string, string>()
  const include = (path: string) => {
    if (!isNativeDirectory(path)) {
      throw new Error('Unresolved local launch directory')
    }
    dirs.set(process.platform === 'win32' ? path.toLowerCase() : path, path)
  }
  include(home)
  include(getDefaultFloatingWorkspacePath())
  include(resolveFloatingWorkspacePath(floating.trim() || '~', home))
  for (const workspace of store.getFolderWorkspaces()) {
    const host = workspace.executionHostId ?? getConnectionExecutionHostId(workspace.connectionId)
    if (host === LOCAL_EXECUTION_HOST_ID && !parseWslUncPath(workspace.folderPath)) {
      include(workspace.folderPath)
    }
  }
  const repos = store.getRepos().filter((repo) => {
    if (getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID || parseWslUncPath(repo.path)) {
      return false
    }
    const runtime = resolveLocalWorkspaceRuntime(store, repo, repo.path)
    return runtime?.status !== 'repair-required' && runtime?.runtime.kind !== 'wsl'
  })
  await forEachWithConcurrency(repos, 4, async (repo) => {
    if (!isNativeDirectory(repo.path)) {
      throw new Error('Unresolved local repository directory')
    }
    // Missing/deleted local worktrees cannot launch. An unreadable checkout is not an empty one.
    const entry = await lstat(repo.path).catch((error: unknown) => {
      if (isMissing(error)) {
        return null
      }
      throw error
    })
    if (!entry) {
      return
    }
    include(repo.path)
    if (!isFolderRepo(repo)) {
      for (const worktree of await readWorktreeList(repo.path, { timeout: 5_000 })) {
        if (!worktree.isBare && !worktree.prunable && !parseWslUncPath(worktree.path)) {
          include(worktree.path)
        }
      }
    }
  })
  return [...dirs.values()]
}

async function hasCurrentDirectoryCommand(
  command: string,
  dirs: readonly string[],
  env: NodeJS.ProcessEnv,
  shell: AgentStartupShell
): Promise<boolean> {
  if (process.platform !== 'win32') {
    return false
  }
  const parsed = tokenizeStartupCommand(command, shell)
  if (!parsed.ok) {
    return true
  }
  const name = parsed.tokens[parsed.tokens[0] === '&' ? 1 : 0]
  if (
    !name ||
    isAbsolute(name) ||
    !/^(?:claude|opencode2?|dsh(?:-tui)?|dst|node)(?:\.(?:exe|cmd))?$/iu.test(name)
  ) {
    // Adapter validates explicit paths and unsupported commands.
    return false
  }
  const pathExt = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATHEXT')?.[1]
  const extensions = (pathExt ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  if (extensions.some((extension) => !/^\.[a-z0-9]+$/iu.test(extension))) {
    return true
  }
  const names = [name, ...extensions.map((extension) => `${name}${extension}`), `${name}.ps1`]
  for (const directory of dirs) {
    for (const executable of names) {
      const entry = await lstat(join(directory, executable)).catch((error: unknown) => {
        if (isMissing(error)) {
          return null
        }
        throw error
      })
      if (entry && !entry.isDirectory()) {
        return true
      }
    }
  }
  return false
}

export async function resolveModelConnectionTarget(
  store: LaunchStore,
  agent: ModelConnectionAgent
): Promise<NativeAvailability> {
  const settings = store.getSettings()
  // These three agents offer Chat separately (Claude builtin, OpenCode 1/2 via ACP).
  if (nativeChatPreferenceFor(settings, agent)) {
    return { kind: 'unavailable', reason: 'chat' }
  }
  if (
    process.platform === 'win32' &&
    (settings.localAgentRuntime === 'wsl' ||
      normalizeGlobalWindowsRuntimeDefault(settings.localWindowsRuntimeDefault).kind === 'wsl')
  ) {
    return { kind: 'unavailable', reason: 'unsupported-platform' }
  }
  // An adopted PTY daemon keeps its old environment, including tokens and config overrides.
  const daemon = getDaemonSpawner()?.getHandle()
  if (daemonOwnsFreshPersistentPtys() && (!daemon || daemon.adopted)) {
    return { kind: 'unavailable', reason: 'session-environment' }
  }
  const terminal = canonicalizeWindowsShellOverride(
    settings.terminalWindowsShell?.trim() || 'powershell.exe'
  )
  if (
    !isTuiAgentEnabled(agent, settings.disabledTuiAgents) ||
    (process.platform === 'win32' &&
      terminal !== 'powershell.exe' &&
      terminal !== 'pwsh.exe' &&
      terminal !== 'cmd.exe')
  ) {
    return { kind: 'unavailable', reason: 'launch-override' }
  }
  const shell: AgentStartupShell =
    process.platform === 'win32' ? (terminal === 'cmd.exe' ? 'cmd' : 'powershell') : 'posix'
  const command =
    settings.agentCmdOverrides?.[agent] ||
    getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent], process.platform)
  const projection = projectAgentLaunchProfile(agent, settings, { target: 'terminal', shell })
  if (settings.agentLaunchChoices?.[agent]?.model || projection.choices.model) {
    return { kind: 'unavailable', reason: 'launch-override' }
  }
  const env = { ...process.env }
  const agentEnv = resolveTuiAgentLaunchEnv(agent, settings, process.platform)
  if (
    [...Object.keys(env), ...Object.keys(agentEnv)].some((key) =>
      /^GIT_(?:DIR|COMMON_DIR|WORK_TREE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/iu.test(
        key
      )
    )
  ) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  const home = homedir()
  const appHome = app.getPath('home')
  if (
    !isNativeDirectory(home) ||
    relative(
      process.platform === 'win32' ? home.toLowerCase() : home,
      process.platform === 'win32' ? appHome.toLowerCase() : appHome
    ) !== ''
  ) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  try {
    const managedClaude =
      agent === 'claude' &&
      getSelectedClaudeAccountIdForTarget(settings, { runtime: 'host' }) !== null
    if (
      isOpenCodeModelConnectionAgent(agent) &&
      getManagedDataAccountService().list('opencode').activeAccountId
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    const workdirs = await localLaunchDirectories(store, home, settings.floatingTerminalCwd ?? '')
    if (await hasCurrentDirectoryCommand(command, workdirs, env, shell)) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    if (
      agent === 'dsh' &&
      ((await hasCurrentDirectoryCommand('dsh', workdirs, env, shell)) ||
        (await hasCurrentDirectoryCommand('node', workdirs, env, shell)))
    ) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    const input = {
      agent,
      command,
      args: projection.args,
      env,
      cwd: home,
      home,
      shellPath:
        process.platform === 'win32'
          ? undefined
          : resolveLocalPtyOptions(settings, undefined, undefined).shellOverride ||
            agentEnv.SHELL ||
            env.SHELL,
      agentEnv,
      managedClaude
    }
    if (agent === 'dsh') {
      return await resolveDshTarget(input, workdirs, shell)
    }
    return agent === 'claude'
      ? await resolveClaudeTarget(input, workdirs, shell)
      : await resolveOpenCodeTarget(input, workdirs, shell)
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}
