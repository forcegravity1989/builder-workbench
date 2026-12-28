import {
  getAgentLaunchCommandToken,
  getAgentLaunchExecutableName
} from '../../../shared/agent-launch/startup/agent-command-line-intent'
import { isAbsolute, join, normalize } from 'node:path'
import type { ModelConnectionNotice } from '../../../shared/workbench/agent-model-connection'
import type { NativeTargetInput } from './native-target'

export function nativeEnvironmentNotices(input: NativeTargetInput): ModelConnectionNotice[] {
  const notices: ModelConnectionNotice[] = []
  const env = { ...input.env, ...input.agentEnv }
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || value === '') {
      continue
    }
    const key = name.toUpperCase()
    const comparable = (path: string) =>
      process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path)
    if (['HOME', 'USERPROFILE'].includes(key) && comparable(value) === comparable(input.home)) {
      continue
    }
    if (
      /^(?:NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|XDG_.*|HOME|USERPROFILE|GIT_(?:DIR|COMMON_DIR|WORK_TREE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)|OPENCODE_CONFIG.*|OPENCODE_SERVER.*|COPILOT_.*|GROK_.*|XAI_.*|ORCA_.*(?:CONFIG|ACCOUNT).*|DSH_(?:HOME|PROFILE|BACKEND)|ANTHROPIC_.*|CLAUDE_CODE_.*|CLAUDE_CONFIG_DIR)$/iu.test(
        name
      )
    ) {
      notices.push({
        kind: 'runtime',
        source: name,
        message:
          '此环境设置可能改变客户端的配置、模型或凭据来源。本次只管理默认文件，会话生效未确认。'
      })
    }
  }
  if (input.managedClaude) {
    notices.push({
      kind: 'runtime',
      source: 'Claude 订阅账户',
      message: 'Monica 选择了托管账户，其启动目录可能不读取本机默认配置。不会修改订阅登录。'
    })
  }
  const address = Object.entries(env).find(
    ([name]) => name.toUpperCase() === 'ANTHROPIC_BASE_URL'
  )?.[1]
  if (
    input.agent === 'claude' &&
    address &&
    Object.keys(env).some((name) =>
      /^(?:ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)$/iu.test(name)
    )
  ) {
    notices.push({
      kind: 'route-risk',
      source: 'ANTHROPIC_BASE_URL / 环境认证',
      message:
        '环境中同时存在地址和认证覆盖。客户端可能将凭据发送到非所选地址；保存不代表会话已生效。'
    })
  }
  if (/--(?:model|settings|config|provider)(?:[=\s]|$)/u.test(input.args)) {
    notices.push({
      kind: 'runtime',
      source: '智能体启动参数',
      message: '启动参数可能覆盖本机默认模型。本次不修改启动设置。'
    })
  }
  return notices.slice(0, 64)
}

export function nativeProbeEnvironment(
  env: NodeJS.ProcessEnv,
  home: string
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (
      value !== undefined &&
      !/^(?:NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|ENV|BASH_ENV|ZDOTDIR|XDG_.*|OPENCODE_.*|ORCA_.*|DSH_.*|COPILOT_.*|GROK_.*|XAI_.*|ANTHROPIC_.*|CLAUDE_.*|GIT_.*)$/iu.test(
        name
      ) &&
      !/KEY|TOKEN|SECRET|PASSWORD/iu.test(name)
    ) {
      result[name] = value
    }
  }
  result.HOME = home
  if (process.platform === 'win32') {
    result.USERPROFILE = home
  }
  return result
}

export function nativeProbeCommand(
  command: string,
  fallback: string,
  allowed: string[] = [fallback]
): string {
  const token = getAgentLaunchCommandToken(command)
  if (
    !allowed.includes(getAgentLaunchExecutableName(command)) ||
    /[\r\n`$%!|<>;^()]/u.test(token)
  ) {
    return fallback
  }
  if (isAbsolute(token) && process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(token)) {
    return fallback
  }
  if (!isAbsolute(token) && /[\\/]/u.test(token)) {
    return fallback
  }
  return token || fallback
}

export function defaultConfigDirectory(home: string): string {
  if (!isAbsolute(home)) {
    throw new Error('Unresolved system user directory')
  }
  return join(home, '.config', 'opencode')
}
