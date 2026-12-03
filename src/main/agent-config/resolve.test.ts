import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testState = { userDataDir: '' }

import type {
  ClaudeManagedAccountSummary,
  CodexManagedAccountSummary
} from '../../shared/agent-accounts/managed-account-types'
import { resolveAgentConfigDir, type AgentConfigAccountsSnapshot } from './resolve'

const ENV_KEYS = ['HOME', 'USERPROFILE', 'ORCA_USER_DATA_PATH', 'CLAUDE_CONFIG_DIR', 'DSH_HOME']
let savedEnv: Record<string, string | undefined> = {}
let rootDir = ''
let homeDir = ''

function claudeSummary(id: string, runtime: 'host' | 'wsl' = 'host'): ClaudeManagedAccountSummary {
  return {
    id,
    email: `${id}@example.com`,
    managedAuthRuntime: runtime,
    authMethod: 'subscription-oauth',
    createdAt: 1,
    updatedAt: 1,
    lastAuthenticatedAt: 1
  }
}

function codexSummary(id: string, runtime: 'host' | 'wsl' = 'host'): CodexManagedAccountSummary {
  return {
    id,
    email: `${id}@example.com`,
    managedHomeRuntime: runtime,
    createdAt: 1,
    updatedAt: 1,
    lastAuthenticatedAt: 1
  }
}

function snapshot(
  claude: AgentConfigAccountsSnapshot['claude'],
  codex: AgentConfigAccountsSnapshot['codex']
): AgentConfigAccountsSnapshot {
  return { claude, codex }
}

beforeEach(() => {
  rootDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bw-agent-config-resolve-')))
  homeDir = join(rootDir, 'home')
  testState.userDataDir = join(rootDir, 'userData')
  mkdirSync(homeDir, { recursive: true })
  mkdirSync(testState.userDataDir, { recursive: true })
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  process.env.HOME = homeDir
  process.env.USERPROFILE = homeDir
  process.env.ORCA_USER_DATA_PATH = testState.userDataDir
  delete process.env.CLAUDE_CONFIG_DIR
  delete process.env.DSH_HOME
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
  vi.restoreAllMocks()
  rmSync(rootDir, { recursive: true, force: true })
})

describe('resolveAgentConfigDir', () => {
  it('resolves system directories when no managed account is selected', () => {
    const claudeCfg = join(homeDir, 'claude-cfg')
    const dshHome = join(homeDir, 'dsh-home')
    process.env.CLAUDE_CONFIG_DIR = claudeCfg
    process.env.DSH_HOME = dshHome
    const empty = snapshot(
      { accounts: [], activeAccountId: null },
      { accounts: [], activeAccountId: null }
    )
    expect(resolveAgentConfigDir('claude', empty)).toEqual({
      support: 'ok',
      dir: claudeCfg,
      managed: false
    })
    expect(resolveAgentConfigDir('codex', empty)).toEqual({
      support: 'ok',
      dir: join(homeDir, '.codex'),
      managed: false
    })
    expect(resolveAgentConfigDir('dsh', empty)).toEqual({
      support: 'ok',
      dir: dshHome,
      managed: false
    })
    delete process.env.CLAUDE_CONFIG_DIR
    delete process.env.DSH_HOME
    expect(resolveAgentConfigDir('claude', empty)).toMatchObject({ dir: join(homeDir, '.claude') })
    expect(resolveAgentConfigDir('dsh', empty)).toMatchObject({ dir: join(homeDir, '.dsh') })
  })

  it('resolves the Codex managed lane by ownership, keeps Claude host on the system dir, and gates WSL', () => {
    const codexHome = join(testState.userDataDir, 'codex-accounts', 'acc-2', 'home')
    mkdirSync(codexHome, { recursive: true })
    writeFileSync(join(codexHome, '.orca-managed-home'), 'acc-2\n')
    const codexState = { accounts: [codexSummary('acc-2')], activeAccountId: 'acc-2' }
    expect(resolveAgentConfigDir('codex', snapshot(null, codexState))).toEqual({
      support: 'ok',
      dir: realpathSync.native(codexHome),
      managed: true
    })

    // Break the ownership marker: resolution must be unavailable, never the system lane.
    writeFileSync(join(codexHome, '.orca-managed-home'), 'someone-else\n')
    const untrusted = resolveAgentConfigDir('codex', snapshot(null, codexState))
    expect(untrusted.support).toBe('unavailable')
    expect(untrusted.support === 'unavailable' && untrusted.code).toBe('codex-managed-untrusted')

    // Claude host reads the system dir even with a managed account selected: native
    // syncs managed credentials into CLAUDE_CONFIG_DIR || ~/.claude, not a separate lane.
    const claudeState = { accounts: [claudeSummary('acc-1')], activeAccountId: 'acc-1' }
    expect(resolveAgentConfigDir('claude', snapshot(claudeState, null))).toEqual({
      support: 'ok',
      dir: join(homeDir, '.claude'),
      managed: false
    })

    // WSL-run managed accounts are out of scope for the first phase.
    const wslClaude = { accounts: [claudeSummary('acc-w', 'wsl')], activeAccountId: 'acc-w' }
    const wslCodex = { accounts: [codexSummary('acc-w', 'wsl')], activeAccountId: 'acc-w' }
    expect(resolveAgentConfigDir('claude', snapshot(wslClaude, null))).toEqual({
      support: 'wsl-unsupported'
    })
    expect(resolveAgentConfigDir('codex', snapshot(null, wslCodex))).toEqual({
      support: 'wsl-unsupported'
    })
  })
})
