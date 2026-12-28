import { copyFile, lstat, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parse as parseToml } from 'smol-toml'
import { removeTree } from '../../../shared/file-write/windows-transient-lock-removal'
import type { ProviderProtocol } from '../../../shared/workbench/agent-model-connection'
import {
  maxProviderImportRows,
  type ProviderImportSource
} from '../../../shared/workbench/provider-import'
import { readDshCredentialRef } from './dsh-credential-file'
import { dshProfileLocations, readDshNativeInput } from './dsh-model-route'
import { parseDshProfileConfig, readDshProfileField } from './dsh-profile-config'
import { isAbsent, parseNativeConfig, readField, readPrivateRegularFile } from './native-config'
import { hasCanonicalPath } from './native-credential'
import {
  claudeImport,
  endpoint,
  list,
  magpieImport,
  object,
  openCodeEntry,
  openCodeImport,
  staticImportKey,
  type NativeImportRow,
  type RecordValue
} from './provider-import-parsers'

const paths = {
  claude: ['.claude', 'settings.json'],
  opencode: ['.config', 'opencode', 'opencode.jsonc'],
  dsh: ['.dsh', 'profiles', 'dsh-tui', 'cordis.patch.yml'],
  'cc-switch': ['.cc-switch', 'cc-switch.db'],
  magpie: ['.config', 'magpie', 'providers.json']
} as const

async function readConfig(path: string) {
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unexpected provider import path')
  }
  return readPrivateRegularFile(path)
}

function direct(
  id: string,
  protocol: ProviderProtocol,
  url: unknown,
  models: unknown[],
  key: unknown
): NativeImportRow[] {
  const endpoints = endpoint(protocol, url, models)
  return endpoints.length ? [{ identity: id, endpoints, key: staticImportKey(key) }] : []
}

async function dshImport(path: string): Promise<NativeImportRow[]> {
  const text = await readDshNativeInput(path)
  if (text === null) {
    return []
  }
  const config = parseDshProfileConfig(text)
  const providers = object(readDshProfileField(config, ['llm-pi-ai', 'config', 'providers']))
  const credentials = dshProfileLocations(path).credentials
  return (
    await Promise.all(
      Object.entries(providers)
        .slice(0, maxProviderImportRows)
        .map(async ([id, value]) => {
          const provider = object(value)
          if (provider.api !== 'openai-completions') {
            return []
          }
          const ref = provider.apiKeyEnv
          const key =
            provider.apiKey ??
            (typeof ref === 'string' && /^[A-Za-z_][A-Za-z_0-9]*$/u.test(ref)
              ? await readDshCredentialRef(credentials, ref).catch(() => null)
              : undefined)
          return direct(
            id,
            'openai-chat',
            provider.baseURL,
            list(provider.models).map((model) => object(model).id),
            key
          )
        })
    )
  ).flat()
}

function codexImport(config: RecordValue, id: string): NativeImportRow[] {
  if (typeof config.config !== 'string') {
    return []
  }
  const toml = parseToml(config.config)
  const providers = object(toml.model_providers)
  const auth = object(config.auth)
  if (auth.auth_mode === 'chatgpt' || auth.tokens) {
    return []
  }
  return Object.entries(providers).flatMap(([name, value]) => {
    const provider = object(value)
    if (
      provider.requires_openai_auth === true ||
      provider.env_key ||
      provider.http_headers ||
      provider.env_http_headers
    ) {
      return []
    }
    const active = toml.model_provider === name
    const protocol =
      provider.wire_api === 'chat'
        ? 'openai-chat'
        : provider.wire_api === 'responses' || provider.wire_api === undefined
          ? 'openai-responses'
          : null
    return protocol
      ? direct(
          JSON.stringify([id, name]),
          protocol,
          provider.base_url,
          active ? [toml.model] : [],
          active ? auth.OPENAI_API_KEY : undefined
        )
      : []
  })
}

const dshProtocols: ReadonlyMap<unknown, ProviderProtocol> = new Map([
  ['openai-completions', 'openai-chat'],
  ['openai-responses', 'openai-responses'],
  ['anthropic-messages', 'anthropic']
])

function ccRow(value: RecordValue): NativeImportRow[] {
  try {
    const identity = JSON.stringify([value.app_type, value.id])
    const config = object(JSON.parse(String(value.settings_config)))
    const meta = object(JSON.parse(String(value.meta ?? '{}')))
    if (
      value.category === 'official' ||
      (meta.authBinding && object(meta.authBinding).source !== 'provider_config') ||
      meta.isFullUrl === true ||
      meta.localProxyRequestOverrides ||
      /oauth|copilot|subscription|account/iu.test(String(meta.providerType ?? ''))
    ) {
      return []
    }
    if (value.app_type === 'claude') {
      const format = meta.apiFormat
      const protocol =
        format === 'openai_chat'
          ? 'openai-chat'
          : format === 'openai_responses'
            ? 'openai-responses'
            : !format || format === 'anthropic'
              ? 'anthropic'
              : null
      return protocol ? claudeImport(config, identity, protocol) : []
    }
    if (value.app_type === 'codex') {
      return codexImport(config, identity)
    }
    if (value.app_type === 'opencode') {
      return openCodeEntry(config, identity)
    }
    if (value.app_type === 'dsh') {
      const protocol = dshProtocols.get(config.api)
      const options = object(config.options)
      return protocol
        ? direct(
            identity,
            protocol,
            options.baseURL ?? config.baseURL,
            Object.keys(object(config.models)),
            options.apiKey
          )
        : []
    }
    if (value.app_type === 'gemini') {
      const env = object(config.env)
      return direct(
        identity,
        'gemini',
        env.GOOGLE_GEMINI_BASE_URL,
        [env.GEMINI_MODEL, object(config.config).model],
        env.GEMINI_API_KEY
      )
    }
  } catch {
    return []
  }
  return []
}

async function copyDatabaseFile(source: string, target: string): Promise<boolean> {
  try {
    const stat = await lstat(source)
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > 256 * 1024 * 1024 ||
      !(await hasCanonicalPath(source))
    ) {
      throw new Error('Unexpected configuration database file')
    }
    await copyFile(source, target)
    return true
  } catch (error) {
    if (isAbsent(error)) {
      return false
    }
    throw error
  }
}

async function ccSwitchImport(path: string): Promise<NativeImportRow[]> {
  const directory = await mkdtemp(join(tmpdir(), 'monica-provider-import-'))
  const snapshot = join(directory, 'providers.db')
  try {
    if (!(await copyDatabaseFile(path, snapshot))) {
      return []
    }
    // SQLite can create or update a WAL index even through a read-only connection. Open only the private snapshot.
    await copyDatabaseFile(`${path}-wal`, `${snapshot}-wal`)
    const database = new DatabaseSync(snapshot, { readOnly: true })
    try {
      return database
        .prepare(
          'SELECT id, app_type, category, settings_config, meta FROM providers ORDER BY app_type, id LIMIT ?'
        )
        .all(maxProviderImportRows)
        .flatMap(ccRow)
    } finally {
      database.close()
    }
  } finally {
    await removeTree(directory)
  }
}

export async function readProviderImportSource(home: string, source: ProviderImportSource) {
  const path = join(home, ...paths[source])
  switch (source) {
    case 'cc-switch':
      return { path, rows: await ccSwitchImport(path) }
    case 'dsh':
      return { path, rows: await dshImport(path) }
    case 'magpie': {
      const text = await readConfig(path)
      return { path, rows: text === null ? [] : magpieImport(JSON.parse(text)) }
    }
    case 'claude': {
      const text = await readConfig(path)
      return { path, rows: text === null ? [] : claudeImport(JSON.parse(text), 'settings') }
    }
    case 'opencode': {
      const jsonc = await readConfig(path)
      const chosen = jsonc !== null ? path : join(home, '.config', 'opencode', 'opencode.json')
      const text = jsonc ?? (await readConfig(chosen))
      const config = parseNativeConfig(text)
      return { path: text === null ? path : chosen, rows: openCodeImport(readField(config, [])) }
    }
  }
}
