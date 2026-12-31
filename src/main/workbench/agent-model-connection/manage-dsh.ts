import { homedir } from 'node:os'
import { runProcess } from '@orca/process-host'
import {
  dshInstallArgs,
  dshTuiPackage,
  type DshAction,
  type DshStatus
} from '../../../shared/workbench/agent-model-connection'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import { resolveExecutableCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { effectiveAgentCliUpdateMode } from '../../../shared/updater/agent-cli-update-mode'
import { getActiveAgentCliPolicy } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { resolveHostAgentBaseEnvironment } from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { latestAgentCliReleaseWithFreshness } from '../../agent-cli-update/agent-cli-latest-release'
import type { AgentCliUpdateSettings } from '../../agent-cli-update/agent-cli-own-install'
import { runAgentCliUpdater } from '../../agent-cli-update/agent-cli-updater-process'
import { plainUpdaterOutput } from '../../agent-cli-update/agent-cli-updater-output'

export function readDshVersions(output: string): DshStatus {
  const launcher = /^@deepseek-harness-tui\/dsh-tui (\S+) \(launcher\)\r?$/m.exec(output)?.[1]
  const profile = /^profile: (\S+)/m.exec(output)?.[1]
  if (!launcher || !isValidAppVersion(launcher)) {
    return { message: '无法识别 DSH TUI 启动器版本，请在终端执行 dsh-tui --version。' }
  }
  if (/^profile: (?:\(not installed\)|（未安装）)/m.test(output)) {
    return { launcher }
  }
  if (!profile || !isValidAppVersion(profile)) {
    return { launcher, message: '无法识别 DSH TUI 运行版本。' }
  }
  return { launcher, profile }
}

let writing = false

export async function manageDsh(
  action: DshAction,
  settings: AgentCliUpdateSettings
): Promise<DshStatus> {
  if (!['darwin', 'win32'].includes(process.platform) || settings.agentCmdOverrides?.dsh?.trim()) {
    return { message: '仅支持本机默认 DSH 命令。' }
  }
  if (
    Object.keys(settings.agentDefaultEnv?.dsh ?? {}).some((key) =>
      /^(DSH_HOME|PATH|HOME|USERPROFILE)$/i.test(key)
    )
  ) {
    return { message: 'DSH 使用自定义目录或路径，请在对应终端管理安装和更新。' }
  }
  if (writing) {
    return { message: '正在安装或更新 DSH TUI，请稍后再检查。' }
  }
  const mutate = action === 'install' || action === 'update'
  writing = mutate
  try {
    const policy = getActiveAgentCliPolicy()
    if (policy === 'pending' || policy === 'off') {
      return { message: '团队策略暂不允许管理 DSH TUI。' }
    }
    const env = await resolveHostAgentBaseEnvironment(settings)
    const cwd = homedir()
    const find = (command: string) =>
      resolveExecutableCommandAsync(command, {
        pathEnv: env.PATH ?? env.Path ?? null,
        homePath: cwd
      })
    const inspect = async (): Promise<DshStatus> => {
      const [program, backend] = await Promise.all([find('dsh-tui'), find('dsh')])
      if (!program && (await find('dst'))) {
        return { message: '仅找到 dst 别名，无法确认安装来源。请在终端检查 dsh-tui。' }
      }
      if (!program || !backend) {
        return { action: 'install' }
      }
      const version = (program: string) =>
        runProcess({
          program,
          args: ['--version'],
          env,
          cwd,
          timeoutMs: 8000,
          maxOutputBytes: 8192
        })
      const [result, server] = await Promise.all([version(program), version(backend)])
      if (server.code !== 0 || server.timedOut || !isValidAppVersion(server.stdout.trim())) {
        return {
          message:
            plainUpdaterOutput(server.stderr).slice(-600) ||
            '无法验证 DSH 后端，请在终端检查 dsh --version。'
        }
      }
      if (result.code !== 0 || result.timedOut) {
        return {
          message: plainUpdaterOutput(result.stderr).slice(-600) || '读取 DSH TUI 版本失败。'
        }
      }
      return readDshVersions(result.stdout)
    }
    const before = await inspect()
    if (before.message) {
      return before
    }
    let target: string | undefined
    if (before.launcher) {
      if (action === 'install') {
        return { ...before, message: '已检测到安装，请重新检查版本。' }
      }
      if (action === 'inspect' && effectiveAgentCliUpdateMode(settings, policy) === 'off') {
        return before
      }
      const release = await latestAgentCliReleaseWithFreshness({
        kind: 'npm',
        package: dshTuiPackage
      })
      if (!release.fresh || !release.value || !isValidAppVersion(release.value)) {
        return { ...before, message: '无法获取 npm 最新版本，请检查网络，稍后重试。' }
      }
      const latest = release.value
      target = latest
      const versions = [before.launcher, before.profile ?? before.launcher]
      if (versions.some((v) => compareAppVersions(v, latest) > 0)) {
        return { ...before, latest: target, message: '本机版本高于 npm 最新版，不执行降级。' }
      }
      if (!versions.some((v) => compareAppVersions(v, latest) < 0)) {
        return { ...before, latest: target }
      }
      if (action !== 'update') {
        return { ...before, latest: target, action: 'update' }
      }
    } else if (action !== 'install') {
      return before
    }

    const install = action === 'install'
    const program = install ? await find('npm') : await find('dsh-tui')
    if (!program) {
      return {
        ...before,
        message: install
          ? '找不到 npm，请先安装 Node.js 和 npm 并重启 Monica。'
          : '找不到 DSH TUI。'
      }
    }
    const result = await runAgentCliUpdater({
      program,
      args: install ? dshInstallArgs : ['update'],
      cwd,
      env,
      idleStop: false,
      valid: () => getActiveAgentCliPolicy() === policy,
      onStart: () => {}
    })
    const after = await inspect()
    if (result.code !== 0 || result.stoppedBecause) {
      return {
        ...after,
        message:
          result.stoppedBecause ||
          plainUpdaterOutput(result.stderr || result.stdout).slice(-1200) ||
          '命令执行失败，请在终端重试。'
      }
    }
    if (after.message) {
      return after
    }
    if (!after.launcher) {
      return { ...after, message: '命令已退出，但仍未找到 dsh 和 dsh-tui，请检查 PATH。' }
    }
    if (
      target &&
      (!after.profile ||
        after.profile !== after.launcher ||
        compareAppVersions(after.launcher, target) < 0)
    ) {
      return {
        ...after,
        latest: target,
        message: '更新后启动器或运行版本未达到目标或两者不一致，请检查 PATH 和 DSH Profile。'
      }
    }
    return {
      ...after,
      latest: target,
      message: install
        ? '已安装。首次启动还需联网初始化，请在新会话打开 DSH TUI。'
        : '更新完成，请新建会话使用。'
    }
  } catch {
    return { message: '无法执行本机命令，请检查 Node.js、npm 和 PATH 后重试。' }
  } finally {
    if (mutate) {
      writing = false
    }
  }
}
