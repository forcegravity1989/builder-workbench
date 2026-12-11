import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

export const CLAUDE_GATEWAY_TOKEN = 'ANTHROPIC_AUTH_TOKEN'

const configEnvKeys = new Set([
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
  'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR',
  'CLAUDE_CODE_SKIP_AUTH_LOGIN',
  'CLAUDE_CODE_FORCE_LOGIN_METHOD',
  'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
  'CLAUDE_CODE_SETTINGS',
  'CLAUDE_CODE_MODEL_CAPABILITIES',
  'CLAUDE_CODE_CUSTOM_MODEL_OPTION',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'ORCA_CLAUDE_PROFILE_POINTER',
  'ORCA_CLAUDE_INJECTED_CONFIG_DIR',
  'ORCA_CLAUDE_USER_CONFIG_DIR',
  'AWS_BEARER_TOKEN_BEDROCK'
])

export function isClaudeRouteEnv(name: string): boolean {
  const key = name.toUpperCase()
  return (
    key.startsWith('ANTHROPIC_') ||
    key.startsWith('CLAUDE_CODE_USE_') ||
    key.startsWith('CLAUDE_CODE_DISABLE_1M_CONTEXT') ||
    configEnvKeys.has(key)
  )
}

const homeEnvKeys = new Set(['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME'])
const runtimeEnvKeys = new Set([
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SYSTEMROOT',
  'PSMODULEPATH',
  'NODE_OPTIONS'
])

export function hasClaudeEnvConflict(
  env: NodeJS.ProcessEnv,
  agentEnv: Record<string, string>,
  home: string
): boolean {
  if (
    Object.keys(agentEnv).some((name) => {
      const key = name.toUpperCase()
      return isClaudeRouteEnv(key) || homeEnvKeys.has(key) || runtimeEnvKeys.has(key)
    })
  ) {
    return true
  }
  return Object.entries(env).some(([name, value]) => {
    if (value === undefined) {
      return false
    }
    const key = name.toUpperCase()
    if (key === 'HOME' || key === 'USERPROFILE') {
      return (
        !isAbsolute(value) ||
        relative(
          process.platform === 'win32' ? home.toLowerCase() : home,
          process.platform === 'win32' ? value.toLowerCase() : value
        ) !== ''
      )
    }
    return (key !== CLAUDE_GATEWAY_TOKEN && isClaudeRouteEnv(key)) || key === 'XDG_CONFIG_HOME'
  })
}

async function statIfPresent(path: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function readObjectIfPresent(path: string): Promise<Record<string, unknown> | null> {
  const stat = await statIfPresent(path)
  if (!stat) {
    return null
  }
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
    throw new Error('Unsupported settings file')
  }
  const value = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as unknown
  if (!isObject(value)) {
    throw new Error('Invalid settings file')
  }
  return value
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const overridingSettings = [
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
  'gcpAuthRefresh',
  'forceLoginMethod',
  'availableModels',
  'deniedModels',
  'modelOverrides',
  'fallbackModels',
  'allowedProviders',
  'forceRemoteSettingsRefresh'
]

async function settingsOverride(path: string, userSettings: boolean): Promise<boolean> {
  const settings = await readObjectIfPresent(path)
  if (!settings) {
    return false
  }
  if (
    overridingSettings.some((key) => Object.hasOwn(settings, key)) ||
    (!userSettings && Object.hasOwn(settings, 'model'))
  ) {
    return true
  }
  if (!Object.hasOwn(settings, 'env')) {
    return false
  }
  return (
    !isObject(settings.env) ||
    Object.keys(settings.env).some(
      (key) => isClaudeRouteEnv(key) && !(userSettings && key === 'ANTHROPIC_BASE_URL')
    )
  )
}

async function projectSettingsDirectories(cwd: string): Promise<string[]> {
  const directories = new Set<string>()
  for (let dir = cwd; ; dir = dirname(dir)) {
    directories.add(join(dir, '.claude'))
    const dotGit = join(dir, '.git')
    const metadata = await statIfPresent(dotGit)
    if (metadata?.isFile()) {
      if (metadata.size > 32_768) {
        throw new Error('Unsupported Git worktree metadata')
      }
      const gitDir = /^gitdir: ([^\r\n]+)\s*$/u.exec(await readFile(dotGit, 'utf8'))?.[1]
      if (!gitDir) {
        throw new Error('Unknown Git worktree directory')
      }
      const commonPath = join(resolve(dir, gitDir), 'commondir')
      const common = await statIfPresent(commonPath)
      if (common) {
        if (!common.isFile() || common.size > 32_768) {
          throw new Error('Unsupported Git common directory')
        }
        const commonDir = resolve(dirname(commonPath), (await readFile(commonPath, 'utf8')).trim())
        if (basename(commonDir).toLowerCase() !== '.git') {
          throw new Error('Unknown main checkout path')
        }
        directories.add(join(dirname(commonDir), '.claude'))
      }
    } else if (metadata && !metadata.isDirectory()) {
      throw new Error('Unknown Git worktree directory')
    }
    if (dir === dirname(dir)) {
      break
    }
  }
  return [...directories]
}

export async function claudeHasSettingsOverride(
  config: string,
  workdirs: readonly string[],
  programFiles: string
): Promise<boolean> {
  const configStat = await statIfPresent(config)
  if ((configStat && !configStat.isDirectory()) || workdirs.some((cwd) => !isAbsolute(cwd))) {
    return true
  }
  const system =
    process.platform === 'win32'
      ? join(programFiles, 'ClaudeCode')
      : process.platform === 'darwin'
        ? '/Library/Application Support/ClaudeCode'
        : '/etc/claude-code'
  if (
    (await statIfPresent(join(system, 'managed-settings.json'))) ||
    (await statIfPresent(join(system, 'managed-settings.d'))) ||
    (await statIfPresent(join(config, 'remote-settings.json'))) ||
    (await settingsOverride(join(config, 'settings.json'), true))
  ) {
    return true
  }
  const projectSettings = new Set<string>()
  for (const cwd of workdirs) {
    for (const dir of await projectSettingsDirectories(cwd)) {
      projectSettings.add(dir)
    }
  }
  for (const dir of projectSettings) {
    const dirStat = await statIfPresent(dir)
    if (dirStat && !dirStat.isDirectory()) {
      return true
    }
    if (
      (relative(dir, config) !== '' &&
        (await settingsOverride(join(dir, 'settings.json'), false))) ||
      (await settingsOverride(join(dir, 'settings.local.json'), false))
    ) {
      return true
    }
  }
  return false
}
