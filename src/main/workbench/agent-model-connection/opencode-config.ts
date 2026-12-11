import { getNodeValue, parseTree, type Node, type ParseError } from 'jsonc-parser'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ancestry } from '../../native-chat/agent-model-catalog/agent-project-model-override'
import { openCodeConfigMayPickModel } from '../../native-chat/agent-model-catalog/agent-project-model-config-keys'
import { resolveOpenCodeDatabasePath } from '../../opencode/accounts/opencode-data-directory'
import { openCodeModelConfigFiles } from '../../opencode/model-launch/opencode-model-config-files'
import SyncDatabase from '../../sqlite/sync-database'

type Config = Record<string, unknown>
const MAX_CONFIG_BYTES = 1024 * 1024
const ORCA_PLUGINS = new Set([
  'orca-opencode-status.js',
  'orca-opencode-status-tui',
  'orca-opencode2-status.js',
  'orca-opencode2-status-tui'
])

function record(value: unknown): Config | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Config)
    : null
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function entry(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (!isMissing(error)) {
      throw error
    }
    return null
  }
}

function uniqueProperties(root: Node): boolean {
  if (root.type === 'object') {
    const keys = new Set<string>()
    for (const property of root.children ?? []) {
      const key: unknown = property.children?.[0]?.value
      if (typeof key !== 'string' || keys.has(key) || key === '__proto__') {
        return false
      }
      keys.add(key)
    }
  }
  return (root.children ?? []).every(uniqueProperties)
}

async function readConfig(path: string): Promise<{ text: string; value: Config } | null> {
  const found = await entry(path)
  if (!found) {
    return null
  }
  if (!found.isFile() || found.size > MAX_CONFIG_BYTES) {
    throw new Error('Unresolved OpenCode config candidate')
  }
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(found.size + 1)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    if (bytesRead !== found.size) {
      throw new Error('OpenCode config changed while reading')
    }
    const text = buffer
      .subarray(0, bytesRead)
      .toString('utf8')
      .replace(/^\uFEFF/, '')
    const errors: ParseError[] = []
    const tree = parseTree(text, errors, { allowTrailingComma: true })
    if (tree?.type !== 'object' || errors.length || !uniqueProperties(tree)) {
      throw new Error('Unresolved OpenCode JSONC')
    }
    return { text, value: getNodeValue(tree) as Config }
  } finally {
    await file.close()
  }
}

function mayOverrideRoute(value: Config): boolean {
  if (
    ['default_agent', 'enabled_providers', 'disabled_providers', 'permissions'].some((key) =>
      Object.hasOwn(value, key)
    )
  ) {
    return true
  }
  for (const key of ['agent', 'agents', 'mode']) {
    if (!Object.hasOwn(value, key)) {
      continue
    }
    const agents = record(value[key])
    if (
      !agents ||
      Object.values(agents).some((agent) => {
        const fields = record(agent)
        return (
          !fields ||
          ['model', 'variant', 'request', 'options', 'disable', 'disabled'].some((name) =>
            Object.hasOwn(fields, name)
          )
        )
      })
    ) {
      return true
    }
  }
  return ['plugin', 'plugins'].some(
    (key) => Object.hasOwn(value, key) && !(Array.isArray(value[key]) && value[key].length === 0)
  )
}

async function hasAgentOrPluginOverride(root: string, globalDirectory: string): Promise<boolean> {
  for (const name of ['agent', 'agents', 'mode', 'modes', 'plugin', 'plugins']) {
    const folder = join(root, name)
    const found = await entry(folder)
    if (!found) {
      continue
    }
    if (!found.isDirectory()) {
      return true
    }
    if (
      (await readdir(folder)).some(
        (item) => !(root === globalDirectory && name === 'plugins' && ORCA_PLUGINS.has(item))
      )
    ) {
      return true
    }
  }
  return false
}

async function hasTuiOverride(root: string, globalDirectory: string): Promise<boolean> {
  const managedEntry = pathToFileURL(
    join(globalDirectory, 'plugins', 'orca-opencode-status-tui', 'tui.js')
  ).href.toLowerCase()
  for (const name of ['tui.json', 'tui.jsonc']) {
    const config = await readConfig(join(root, name))
    if (!config) {
      continue
    }
    const { plugin, ...settings } = config.value
    if (
      openCodeConfigMayPickModel(JSON.stringify(settings)) ||
      mayOverrideRoute(settings) ||
      (plugin !== undefined &&
        (!Array.isArray(plugin) ||
          plugin.some(
            (item) =>
              root !== globalDirectory ||
              typeof item !== 'string' ||
              item.toLowerCase() !== managedEntry
          )))
    ) {
      return true
    }
  }
  return false
}

async function mayHaveConsoleConfig(env: NodeJS.ProcessEnv, home: string): Promise<boolean> {
  const path = resolveOpenCodeDatabasePath(env, home)
  const found = path ? await entry(path) : null
  if (!path || !found) {
    return false
  }
  if (!found.isFile()) {
    return true
  }
  const db = new SyncDatabase(path, { readonly: true, fileMustExist: true, timeout: 0 })
  try {
    const hasTable = (name: string) =>
      db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name)
    return Boolean(
      (hasTable('account_state') &&
        db.prepare('SELECT 1 FROM account_state WHERE active_org_id IS NOT NULL LIMIT 1').get()) ||
      (hasTable('control_account') &&
        db.prepare('SELECT 1 FROM control_account WHERE active = 1 LIMIT 1').get())
    )
  } finally {
    db.close()
  }
}

function onlyKeys(value: unknown, keys: string[]): boolean {
  const object = record(value)
  return object !== null && Object.keys(object).every((key) => keys.includes(key))
}

function canUseProvider(config: Config, id: string, owned: boolean): boolean {
  const nativeProviders = record(config.providers)
  const legacyProviders = record(config.provider)
  if (
    (nativeProviders && Object.hasOwn(nativeProviders, id)) ||
    (!legacyProviders && 'provider' in config)
  ) {
    return false
  }
  const existing = legacyProviders?.[id]
  if (existing === undefined) {
    return true
  }
  const managed = record(existing)
  return (
    owned &&
    managed !== null &&
    managed.name === 'Monica' &&
    managed.npm === '@ai-sdk/openai-compatible' &&
    onlyKeys(managed, ['name', 'npm', 'options', 'models']) &&
    onlyKeys(managed.options, ['baseURL', 'apiKey']) &&
    Object.values(record(managed.models) ?? {}).every((model) =>
      onlyKeys(model, [
        'name',
        'cost',
        'limit',
        'modalities',
        'attachment',
        'reasoning',
        'temperature',
        'knowledge',
        'release_date',
        'last_updated',
        'experimental',
        'status'
      ])
    )
  )
}

export async function inspectOpenCodeConfig(input: {
  workdirs: readonly string[]
  home: string
  directory: string
  env: NodeJS.ProcessEnv
}): Promise<{ path: string; canUseProvider(id: string, owned?: boolean): boolean } | null> {
  const { workdirs, home, directory, env } = input
  const path = join(directory, 'opencode.jsonc')
  try {
    const externalEnv = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)
    )
    const candidates = new Set(
      workdirs.flatMap((cwd) =>
        openCodeModelConfigFiles({ env: externalEnv, homePath: home, directory: cwd })
      )
    )
    for (const candidate of candidates) {
      if (candidate === path) {
        continue
      }
      const source = await readConfig(candidate)
      if (source && (openCodeConfigMayPickModel(source.text) || mayOverrideRoute(source.value))) {
        return null
      }
    }

    // V1 loads its machine policy after every user layer. V2 may also inherit a service env.
    const managedDir =
      process.platform === 'win32'
        ? join(env.PROGRAMDATA || 'C:\\ProgramData', 'opencode')
        : process.platform === 'darwin'
          ? '/Library/Application Support/opencode'
          : '/etc/opencode'
    for (const candidate of [
      join(directory, 'config'),
      join(directory, 'service.json'),
      join(managedDir, 'opencode.json'),
      join(managedDir, 'opencode.jsonc')
    ]) {
      if (await entry(candidate)) {
        return null
      }
    }
    if (await mayHaveConsoleConfig(env, home)) {
      return null
    }

    const parents = new Set(workdirs.flatMap((cwd) => ancestry(cwd)))
    const roots = new Set([
      directory,
      join(home, '.opencode'),
      join(home, '.claude'),
      join(home, '.agents'),
      ...[...parents].flatMap((ancestor) =>
        ['.opencode', '.claude', '.agents'].map((name) => join(ancestor, name))
      )
    ])
    for (const root of roots) {
      if (await hasAgentOrPluginOverride(root, directory)) {
        return null
      }
    }
    for (const root of new Set([...roots, ...parents])) {
      if (await hasTuiOverride(root, directory)) {
        return null
      }
    }
    const canonical = (await readConfig(path))?.value ?? {}
    return mayOverrideRoute(canonical)
      ? null
      : { path, canUseProvider: (id, owned = false) => canUseProvider(canonical, id, owned) }
  } catch {
    return null
  }
}
