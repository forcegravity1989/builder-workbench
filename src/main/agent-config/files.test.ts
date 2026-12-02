import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const testState = { userDataDir: '' }

import {
  listAgentConfigFiles,
  readAgentConfigFile,
  validateAgentConfigContent,
  writeAgentConfigFile
} from './files'
import type { AgentConfigAccountsSnapshot } from './resolve'

const ENV_KEYS = ['HOME', 'USERPROFILE', 'ORCA_USER_DATA_PATH', 'CLAUDE_CONFIG_DIR', 'DSH_HOME']
let savedEnv: Record<string, string | undefined> = {}
let rootDir = ''
let claudeDir = ''
let dshDir = ''
const emptySnapshot: AgentConfigAccountsSnapshot = { claude: null, codex: null }

beforeEach(() => {
  rootDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bw-agent-config-files-')))
  claudeDir = join(rootDir, 'claude')
  dshDir = join(rootDir, 'dsh')
  testState.userDataDir = join(rootDir, 'userData')
  mkdirSync(claudeDir, { recursive: true })
  mkdirSync(dshDir, { recursive: true })
  mkdirSync(testState.userDataDir, { recursive: true })
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  process.env.HOME = rootDir
  process.env.USERPROFILE = rootDir
  process.env.ORCA_USER_DATA_PATH = testState.userDataDir
  process.env.CLAUDE_CONFIG_DIR = claudeDir
  process.env.DSH_HOME = dshDir
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key]
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  rmSync(rootDir, { recursive: true, force: true })
})

describe('agent config file protocol', () => {
  it('validates content by format: accepts legal multi-document YAML, blocks malformed content with a stable code, never quotes secrets, and leaves disk unchanged on block', () => {
    // A user-owned patch file may carry `---` document separators; that is legal
    // YAML and must not be rejected by syntax-only validation.
    expect(validateAgentConfigContent('yaml', '- id: a\n---\n- id: b\n')).toBeNull()
    expect(validateAgentConfigContent('yaml', 'refs:\n  k: v\n')).toBeNull()

    const settingsPath = join(claudeDir, 'settings.json')
    writeFileSync(settingsPath, '{"env":{}}\n')
    const invalidJson = writeAgentConfigFile(
      {
        agent: 'claude',
        fileId: 'settings.json',
        content: '{"env":{"ANTHROPIC_AUTH_TOKEN":"sk-do-not-leak"} bad',
        baseContent: '{"env":{}}\n'
      },
      emptySnapshot
    )
    expect(invalidJson.status).toBe('invalid')
    if (invalidJson.status === 'invalid') {
      expect(invalidJson.code).toBe('invalid-json')
      expect(invalidJson.message).not.toContain('sk-do-not-leak')
    }
    expect(readFileSync(settingsPath, 'utf-8')).toBe('{"env":{}}\n')

    const invalidYaml = writeAgentConfigFile(
      {
        agent: 'dsh',
        fileId: '.credentials.yaml',
        content: 'refs:\n  DEEPSEEK_API_KEY: sk-super-secret\n bad: [unclosed\n',
        baseContent: null
      },
      emptySnapshot
    )
    expect(invalidYaml.status).toBe('invalid')
    if (invalidYaml.status === 'invalid') {
      expect(invalidYaml.code).toBe('invalid-yaml')
      expect(invalidYaml.message).toContain('YAML')
      expect(invalidYaml.message).not.toContain('sk-super-secret')
    }
  })

  it('creates a missing file on save, reads it back, reports existence from disk, and derives the DSH managed-region note from the native detector', () => {
    const before = listAgentConfigFiles('claude', emptySnapshot)
    expect(before.support).toBe('ok')
    if (before.support === 'ok') {
      expect(before.files).toEqual([
        {
          id: 'settings.json',
          format: 'json',
          path: join(claudeDir, 'settings.json'),
          exists: false
        }
      ])
    }
    const missing = readAgentConfigFile('claude', 'settings.json', emptySnapshot)
    expect(missing).toEqual({
      status: 'ok',
      path: join(claudeDir, 'settings.json'),
      exists: false,
      content: null,
      managedRegion: false
    })

    const content = '{"env":{"ANTHROPIC_BASE_URL":"https://proxy.example.com"}}\n'
    const saved = writeAgentConfigFile(
      { agent: 'claude', fileId: 'settings.json', content, baseContent: null },
      emptySnapshot
    )
    expect(saved).toEqual({ status: 'saved', path: join(claudeDir, 'settings.json'), content })
    expect(readFileSync(join(claudeDir, 'settings.json'), 'utf-8')).toBe(content)
    if (process.platform !== 'win32') {
      expect(statSync(join(claudeDir, 'settings.json')).mode & 0o777).toBe(0o600)
    }
    const after = listAgentConfigFiles('claude', emptySnapshot)
    if (after.support === 'ok') {
      expect(after.files[0]?.exists).toBe(true)
    }

    // The managed-region note tracks Orca's native markers via findManagedDshPatchRegion,
    // not a copied token, so it stays correct if the markers are reworded upstream.
    const patchPath = join(dshDir, 'cordis.patch.yml')
    const managed = [
      '- id: user-row',
      '# >>> orca-managed-dsh-hooks (managed by Orca; do not edit) >>>',
      '- id: orca-agent-hooks',
      '# <<< orca-managed-dsh-hooks <<<',
      ''
    ].join('\n')
    writeFileSync(patchPath, managed)
    const withRegion = readAgentConfigFile('dsh', 'cordis.patch.yml', emptySnapshot)
    expect(withRegion.status === 'ok' && withRegion.managedRegion).toBe(true)
    writeFileSync(patchPath, '- id: user-row\n')
    const withoutRegion = readAgentConfigFile('dsh', 'cordis.patch.yml', emptySnapshot)
    expect(withoutRegion.status === 'ok' && withoutRegion.managedRegion).toBe(false)
  })

  it('blocks saves when disk changed externally and accepts the reloaded baseline', () => {
    const settingsPath = join(claudeDir, 'settings.json')
    const original = '{"env":{"ANTHROPIC_AUTH_TOKEN":"sk-original"}}\n'
    writeFileSync(settingsPath, original)

    const external = '{"env":{"ANTHROPIC_AUTH_TOKEN":"sk-external"}}\n'
    writeFileSync(settingsPath, external)
    const stale = writeAgentConfigFile(
      { agent: 'claude', fileId: 'settings.json', content: '{"env":{}}\n', baseContent: original },
      emptySnapshot
    )
    expect(stale).toEqual({ status: 'conflict' })
    expect(readFileSync(settingsPath, 'utf-8')).toBe(external)

    // Create-only baseline (null) must also refuse to overwrite an existing file.
    const createOnly = writeAgentConfigFile(
      { agent: 'claude', fileId: 'settings.json', content: '{"env":{}}\n', baseContent: null },
      emptySnapshot
    )
    expect(createOnly).toEqual({ status: 'conflict' })

    const reloaded = readAgentConfigFile('claude', 'settings.json', emptySnapshot)
    expect(reloaded.status === 'ok' && reloaded.content).toBe(external)
    const next = '{"env":{"ANTHROPIC_AUTH_TOKEN":"sk-mine"}}\n'
    const saved = writeAgentConfigFile(
      { agent: 'claude', fileId: 'settings.json', content: next, baseContent: external },
      emptySnapshot
    )
    expect(saved).toEqual({ status: 'saved', path: settingsPath, content: next })
  })
})
