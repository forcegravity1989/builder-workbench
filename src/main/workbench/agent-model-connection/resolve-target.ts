import { homedir } from 'node:os'
import { relative } from 'node:path'
import { app } from 'electron'
import {
  getTuiAgentLaunchCommand,
  TUI_AGENT_CONFIG
} from '../../../shared/agent-launch/catalog/tui-agent-config'
import { projectAgentLaunchProfile } from '../../../shared/agent-launch/choices/agent-launch-profile'
import { nativeChatPreferenceFor } from '../../../shared/agent-launch/choices/structured-native-chat-launch-route'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { isRepoOnCatalogHost } from '../../../shared/execution-host/execution-host'
import { normalizeGlobalWindowsRuntimeDefault } from '../../../shared/execution-host/project-runtime-preference'
import { deriveGlobalWindowsRuntimeDefaultFromLegacySettings } from '../../../shared/execution-host/project-runtime-legacy-migration'
import type {
  ModelConnectionAgent,
  ModelConnectionNotice
} from '../../../shared/workbench/agent-model-connection'
import { getSelectedClaudeAccountIdForTarget } from '../../claude-accounts/selection/runtime-selection'
import {
  daemonOwnsFreshPersistentPtys,
  getDaemonSpawner
} from '../../daemon/providers/lifecycle/daemon-provider-state'
import { getManagedDataAccountService } from '../../managed-data-accounts/service'
import type { Store } from '../../persistence/loading-store/store'
import { nativeFileNotices } from './native-file-notices'
import { credentialDigest } from './native-config'
import { resolveClaudeTarget } from './claude'
import { resolveByokTarget } from './byok-target'
import { resolveDshTarget } from './dsh'
import type { NativeAvailability } from './native-target'
import { resolveOpenCodeTarget } from './opencode'

type LaunchStore = Pick<Store, 'getSettings' | 'getRepos' | 'getProjects' | 'getFolderWorkspaces'>

export async function resolveModelConnectionTarget(
  store: LaunchStore,
  agent: ModelConnectionAgent
): Promise<NativeAvailability> {
  const settings = store.getSettings()
  if (process.platform === 'win32') {
    const runtime = settings.localWindowsRuntimeDefault
      ? normalizeGlobalWindowsRuntimeDefault(settings.localWindowsRuntimeDefault)
      : deriveGlobalWindowsRuntimeDefaultFromLegacySettings(settings).defaultRuntime
    if (runtime.kind === 'wsl') {
      return { kind: 'unavailable', reason: 'unsupported-platform' }
    }
  }
  const home = homedir()
  if (
    !(process.platform === 'win32' ? /^[a-z]:[\\/]/iu.test(home) : home.startsWith('/')) ||
    relative(home, app.getPath('home')) !== ''
  ) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  const notices: ModelConnectionNotice[] = []
  const warn = (source: string, message: string) =>
    notices.push({ kind: 'runtime', source, message })
  if (nativeChatPreferenceFor(settings, agent)) {
    warn(
      'Chat 启动方式',
      'Chat 启动可能不读取本机 CLI 默认文件。本次只管理该文件，会话生效未确认。'
    )
  }
  if (settings.agentCmdOverrides?.[agent] || settings.agentLaunchChoices?.[agent]?.model) {
    warn(
      '智能体启动设置',
      '已设置启动命令或模型覆盖。本次不改启动设置，默认文件已保存不代表会话使用它。'
    )
  }
  const daemon = getDaemonSpawner()?.getHandle()
  if (daemonOwnsFreshPersistentPtys() && (!daemon || daemon.adopted)) {
    warn(
      'Monica 终端后台服务',
      '终端服务可能沿用旧环境。保存后须自行核对或重启，Monica 不自动结束服务。'
    )
  }
  if (settings.terminalWindowsShell) {
    warn('终端 Shell', '所选 Shell 的初始化配置可能影响会话。本次不修改 Shell 或初始化脚本。')
  }
  try {
    const command =
      settings.agentCmdOverrides?.[agent] ||
      getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent], process.platform)
    const projection = projectAgentLaunchProfile(agent, settings, {
      target: 'terminal',
      shell: process.platform === 'win32' ? 'powershell' : 'posix'
    })
    const input = {
      agent,
      command,
      args: projection.args,
      env: { ...process.env },
      cwd: home,
      home,
      agentEnv: resolveTuiAgentLaunchEnv(agent, settings, process.platform),
      managedClaude:
        agent === 'claude' &&
        getSelectedClaudeAccountIdForTarget(settings, { runtime: 'host' }) !== null
    }
    if (
      (agent === 'opencode' || agent === 'opencode2') &&
      getManagedDataAccountService().list('opencode').activeAccountId
    ) {
      warn('OpenCode 账户目录', '托管账户可能读取独立目录。本次不修改账户，管理本机默认文件。')
    }
    const workdirs = [
      ...new Set([
        home,
        ...store
          .getRepos()
          .filter(isRepoOnCatalogHost)
          .map((repo) => repo.path)
      ])
    ]
    let documents: string | null = null
    try {
      documents = app.getPath('documents')
    } catch {
      warn(
        '终端初始化文件目录',
        '无法定位初始化脚本目录。只影响会话说明，不阻止安全管理原生默认文件。'
      )
    }
    notices.push(...(await nativeFileNotices(agent, home, documents, workdirs)))
    const availability =
      agent === 'claude'
        ? await resolveClaudeTarget(input, workdirs)
        : agent === 'dsh'
          ? await resolveDshTarget(input, workdirs)
          : agent === 'copilot' || agent === 'grok'
            ? await resolveByokTarget(input, agent)
            : await resolveOpenCodeTarget(input, workdirs)
    if (availability.kind === 'ready') {
      availability.target.notices = [...notices, ...(availability.target.notices ?? [])]
      availability.target.runtimeRevision = credentialDigest(
        JSON.stringify({
          command,
          args: projection.args,
          env: input.env,
          agentEnv: input.agentEnv,
          settings
        })
      )
    }
    return availability
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}
