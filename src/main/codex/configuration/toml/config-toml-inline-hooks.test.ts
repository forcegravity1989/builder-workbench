import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as CodexHomePaths from '../homes/codex-home-paths'
import type * as CodexHookDefinition from '../../hooks/definitions/codex-hook-definition'
import { readHooksJson } from '../../../agent-hooks/installation/configuration/hooks-json-read'
import {
  extractInlineTomlHooks,
  hasAnyHookEntries,
  isCodexHooksFeatureDisabled,
  stripInlineHookDefinitionTomlSections
} from './config-toml-inline-hooks'
import { syncSystemConfigIntoManagedCodexHome } from '../settings/codex-config-mirror'

const { mockPaths } = vi.hoisted(() => ({
  mockPaths: {
    systemHome: '',
    runtimeHome: '',
    scriptPath: ''
  }
}))

vi.mock('../homes/codex-home-paths', async (importOriginal) => {
  const actual = await importOriginal<typeof CodexHomePaths>()
  return {
    ...actual,
    getSystemCodexHomePath: () => mockPaths.systemHome || actual.getSystemCodexHomePath(),
    getOrcaManagedCodexHomePath: () => mockPaths.runtimeHome || actual.getOrcaManagedCodexHomePath()
  }
})

vi.mock('../../hooks/definitions/codex-hook-definition', async (importOriginal) => {
  const actual = await importOriginal<typeof CodexHookDefinition>()
  return {
    ...actual,
    getManagedScriptPath: () => mockPaths.scriptPath || actual.getManagedScriptPath(),
    getSystemConfigPath: () =>
      mockPaths.systemHome
        ? join(mockPaths.systemHome, 'hooks.json')
        : actual.getSystemConfigPath(),
    getSystemCodexConfigTomlPath: () =>
      mockPaths.systemHome
        ? join(mockPaths.systemHome, 'config.toml')
        : actual.getSystemCodexConfigTomlPath()
  }
})

const { writeCodexHookInstallEffects } =
  await import('../../hooks/installation/codex-hook-install-effects')
const { writeCodexRuntimeUserHookRefreshEffects } =
  await import('../../hooks/installation/codex-hook-refresh-effects')

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  mockPaths.systemHome = ''
  mockPaths.runtimeHome = ''
  mockPaths.scriptPath = ''
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('config-toml-inline-hooks', () => {
  it('extracts allowed [[hooks.<Event>]] definitions while ignoring [hooks.state.*], plain tables, and unknown events', () => {
    const toml = `model = "gpt-5"

[features]
hooks = true

[hooks.custom]
flag = "keep"

[[hooks.unknown_event]]
command = "ignore-me"

[[hooks.PreToolUse]]
matcher = "Bash"

[[hooks.PreToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"
timeout = 15

[[hooks.Stop]]

[[hooks.Stop.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[hooks.state]

[hooks.state."/home/user/.codex/config.toml:pre_tool_use:0:0"]
enabled = true
trusted_hash = "sha256:abc"
`
    const extracted = extractInlineTomlHooks(toml)
    expect(extracted).toEqual({
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            {
              command: 'git-ai checkpoint codex --hook-input stdin',
              type: 'command',
              timeout: 15
            }
          ]
        }
      ],
      Stop: [
        {
          hooks: [
            {
              command: 'git-ai checkpoint codex --hook-input stdin',
              type: 'command'
            }
          ]
        }
      ]
    })
    expect(hasAnyHookEntries(extracted)).toBe(true)
  })

  it('strips only allowed [[hooks.<Event>]] array tables while preserving plain [hooks.*] tables, unknown arrays, comments, and multiline strings', () => {
    const toml = `model = "gpt-5"
# [[hooks.PreToolUse]] inside a comment must remain untouched
doc = """
[[hooks.PreToolUse]]
[[hooks.PreToolUse.hooks]]
command = "inside-multiline-string"
"""

[features]
hooks = true

[hooks.custom]
keep_plain = true

[hooks.SessionStart]
plain_table_not_array = true

[[hooks.custom_unknown]]
keep_unknown_array = true

[[hooks.PostToolUse]]

[[hooks.PostToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[[hooks.PreToolUse]]

[[hooks.PreToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[[hooks.PreToolUse.extra]]
keep_unknown_subtable = true

[hooks.state]

[hooks.state."/home/user/.codex/hooks.json:stop:0:0"]
enabled = true
trusted_hash = "sha256:keep"

[custom_section]
value = 42
`
    const stripped = stripInlineHookDefinitionTomlSections(toml)
    expect(stripped).not.toContain('[[hooks.PostToolUse]]')
    expect(stripped).not.toContain('[[hooks.PostToolUse.hooks]]')
    expect(stripped).not.toContain('git-ai checkpoint')
    // Comment and multiline string mentions must remain untouched.
    expect(stripped).toContain('# [[hooks.PreToolUse]] inside a comment must remain untouched')
    expect(stripped).toContain('command = "inside-multiline-string"')
    // Plain [hooks.*] tables, unknown array tables, [hooks.state.*], and other sections stay intact.
    expect(stripped).toContain('[hooks.custom]\nkeep_plain = true')
    expect(stripped).toContain('[hooks.SessionStart]\nplain_table_not_array = true')
    expect(stripped).toContain('[[hooks.custom_unknown]]\nkeep_unknown_array = true')
    expect(stripped).toContain('[[hooks.PreToolUse.extra]]\nkeep_unknown_subtable = true')
    expect(stripped).toContain('[features]\nhooks = true')
    expect(stripped).toContain('[hooks.state]')
    expect(stripped).toContain('[hooks.state."/home/user/.codex/hooks.json:stop:0:0"]')
    expect(stripped).toContain('[custom_section]\nvalue = 42')
  })

  it('returns config verbatim when no allowed inline hook array tables are present', () => {
    const toml =
      'model = "gpt-5"\n\n[hooks.custom]\nfoo = 1\n\n[hooks.state."/a/hooks.json:stop:0:0"]\nenabled = true\n'
    expect(stripInlineHookDefinitionTomlSections(toml)).toBe(toml)
  })

  it('detects [features].hooks = false across table, dotted, and legacy codex_hooks spellings', () => {
    expect(isCodexHooksFeatureDisabled('[features]\nhooks = false\n')).toBe(true)
    expect(isCodexHooksFeatureDisabled('features.hooks = false\n')).toBe(true)
    expect(isCodexHooksFeatureDisabled('[features]\ncodex_hooks = false\n')).toBe(true)
    expect(isCodexHooksFeatureDisabled('[features]\nhooks = true\ncodex_hooks = false\n')).toBe(
      false
    )
    expect(isCodexHooksFeatureDisabled('[features]\nhooks = true\n')).toBe(false)
    expect(isCodexHooksFeatureDisabled('model = "gpt-5"\n')).toBe(false)
  })

  it('preserves pure single-file config.toml hooks when runtime hooks.json is absent during standalone mirror', () => {
    const root = makeTempDir('orca-single-toml-hooks-')
    const systemHome = join(root, 'system')
    const runtimeHome = join(root, 'runtime')
    mkdirSync(systemHome, { recursive: true })
    mkdirSync(runtimeHome, { recursive: true })

    const systemToml = `model = "gpt-5"

[features]
hooks = true

[[hooks.Stop]]

[[hooks.Stop.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"
`
    writeFileSync(join(systemHome, 'config.toml'), systemToml, 'utf-8')
    expect(
      syncSystemConfigIntoManagedCodexHome({
        runtimeHomePath: runtimeHome,
        systemHomePath: systemHome
      })
    ).toBe(true)
    const mirrored = readFileSync(join(runtimeHome, 'config.toml'), 'utf-8')
    expect(mirrored).toContain('[[hooks.Stop]]')
    expect(mirrored).toContain('git-ai checkpoint codex --hook-input stdin')
  })

  it('extracts and preserves pure config.toml inline hooks across consecutive refresh passes when system hooks.json is absent', () => {
    const root = makeTempDir('orca-pure-toml-refresh-')
    const systemHome = join(root, 'system')
    const runtimeHome = join(root, 'runtime')
    mkdirSync(systemHome, { recursive: true })
    mkdirSync(runtimeHome, { recursive: true })

    mockPaths.systemHome = systemHome
    mockPaths.runtimeHome = runtimeHome

    const systemTomlPath = join(systemHome, 'config.toml')
    const systemToml = `model = "gpt-5"

[features]
hooks = true

[hooks.custom]
keep_me = "yes"

[[hooks.PreToolUse]]

[[hooks.PreToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[[hooks.Stop]]

[[hooks.Stop.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[hooks.state."${systemTomlPath.replaceAll('\\', '\\\\')}:pre_tool_use:0:0"]
enabled = true
trusted_hash = "sha256:gitai-refresh-pre"
`
    writeFileSync(systemTomlPath, systemToml, 'utf-8')

    // Consecutive refreshes must extract, merge, and stay stable without clearing runtime hooks.json.
    const refresh1 = writeCodexRuntimeUserHookRefreshEffects(runtimeHome)
    expect(refresh1.kind).toBe('written')
    const refresh2 = writeCodexRuntimeUserHookRefreshEffects(runtimeHome)
    expect(refresh2.kind).toBe('written')
    expect(
      syncSystemConfigIntoManagedCodexHome({
        runtimeHomePath: runtimeHome,
        systemHomePath: systemHome
      })
    ).toBe(true)

    const runtimeHooks = readHooksJson(join(runtimeHome, 'hooks.json'))
    const preCommands = (runtimeHooks?.hooks?.PreToolUse ?? []).flatMap((g) =>
      (g.hooks ?? []).map((h) => h.command ?? '')
    )
    const stopCommands = (runtimeHooks?.hooks?.Stop ?? []).flatMap((g) =>
      (g.hooks ?? []).map((h) => h.command ?? '')
    )
    expect(preCommands).toEqual(['git-ai checkpoint codex --hook-input stdin'])
    expect(stopCommands).toEqual(['git-ai checkpoint codex --hook-input stdin'])

    const runtimeToml = readFileSync(join(runtimeHome, 'config.toml'), 'utf-8')
    expect(runtimeToml).not.toContain('[[hooks.PreToolUse]]')
    expect(runtimeToml).not.toContain('[[hooks.Stop]]')
    expect(runtimeToml).toContain('[hooks.custom]\nkeep_me = "yes"')
    expect(runtimeToml).toContain('trusted_hash = "sha256:gitai-refresh-pre"')
  })

  it('respects [features].hooks = false in both install and refresh without backfilling or enabling hooks', () => {
    const root = makeTempDir('orca-hooks-feature-disabled-')
    const systemHome = join(root, 'system')
    const runtimeHome = join(root, 'runtime')
    const scriptDir = join(root, 'scripts')
    mkdirSync(systemHome, { recursive: true })
    mkdirSync(runtimeHome, { recursive: true })
    mkdirSync(scriptDir, { recursive: true })

    mockPaths.systemHome = systemHome
    mockPaths.runtimeHome = runtimeHome
    mockPaths.scriptPath = join(
      scriptDir,
      process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh'
    )

    const systemToml = `model = "gpt-5"

[features]
hooks = false

[[hooks.PreToolUse]]

[[hooks.PreToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"
`
    writeFileSync(join(systemHome, 'config.toml'), systemToml, 'utf-8')

    // Refresh path: must not backfill inline TOML hooks into hooks.json or enable hooks.
    const refreshed = writeCodexRuntimeUserHookRefreshEffects(runtimeHome)
    expect(refreshed.kind).toBe('written')
    const hooksAfterRefresh = readHooksJson(join(runtimeHome, 'hooks.json'))
    expect(hooksAfterRefresh?.hooks?.PreToolUse ?? []).toEqual([])
    const tomlAfterRefresh = readFileSync(join(runtimeHome, 'config.toml'), 'utf-8')
    expect(tomlAfterRefresh).toContain('hooks = false')
    expect(tomlAfterRefresh).toContain('[[hooks.PreToolUse]]')

    // Install path: must not backfill inline TOML hooks or flip hooks = false to true.
    const installed = writeCodexHookInstallEffects(runtimeHome, {
      pre_tool_use: 'sha256:orca-pre'
    })
    expect(installed.kind).toBe('written')
    const hooksAfterInstall = readHooksJson(join(runtimeHome, 'hooks.json'))
    const preCommandsAfterInstall = (hooksAfterInstall?.hooks?.PreToolUse ?? []).flatMap((g) =>
      (g.hooks ?? []).map((h) => h.command ?? '')
    )
    expect(preCommandsAfterInstall.some((c) => c.includes('git-ai checkpoint'))).toBe(false)
    const tomlAfterInstall = readFileSync(join(runtimeHome, 'config.toml'), 'utf-8')
    expect(tomlAfterInstall).toContain('hooks = false')
    expect(tomlAfterInstall).toContain('[[hooks.PreToolUse]]')
  })

  it('consolidates dual-representation hooks into hooks.json and stays single-representation across repeated syncs', () => {
    const root = makeTempDir('orca-dual-hooks-consolidate-')
    const systemHome = join(root, 'system')
    const runtimeHome = join(root, 'runtime')
    const scriptDir = join(root, 'scripts')
    mkdirSync(systemHome, { recursive: true })
    mkdirSync(runtimeHome, { recursive: true })
    mkdirSync(scriptDir, { recursive: true })

    mockPaths.systemHome = systemHome
    mockPaths.runtimeHome = runtimeHome
    mockPaths.scriptPath = join(
      scriptDir,
      process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh'
    )

    const systemTomlPath = join(systemHome, 'config.toml')
    const systemToml = `model = "gpt-5"
keep_custom_setting = "yes"

[features]
hooks = true

[[hooks.PreToolUse]]

[[hooks.PreToolUse.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[[hooks.Stop]]

[[hooks.Stop.hooks]]
command = "git-ai checkpoint codex --hook-input stdin"
type = "command"

[hooks.state."${systemTomlPath.replaceAll('\\', '\\\\')}:pre_tool_use:0:0"]
enabled = true
trusted_hash = "sha256:gitai-pre"
`
    writeFileSync(systemTomlPath, systemToml, 'utf-8')
    writeFileSync(
      join(systemHome, 'hooks.json'),
      JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              {
                hooks: [{ type: 'command', command: 'echo user-json-hook', timeout: 10 }]
              }
            ]
          }
        },
        null,
        2
      ),
      'utf-8'
    )

    const hashes = {
      session_start: 'sha256:orca-ss',
      user_prompt_submit: 'sha256:orca-ups',
      pre_tool_use: 'sha256:orca-pre',
      permission_request: 'sha256:orca-perm',
      post_tool_use: 'sha256:orca-post',
      stop: 'sha256:orca-stop'
    }

    // Pass 1: initial install
    const first = writeCodexHookInstallEffects(runtimeHome, hashes)
    expect(first.kind).toBe('written')

    // Pass 2: repeated install + repeated standalone config mirror (simulating restart/reload)
    const second = writeCodexHookInstallEffects(runtimeHome, hashes)
    expect(second.kind).toBe('written')
    expect(
      syncSystemConfigIntoManagedCodexHome({
        runtimeHomePath: runtimeHome,
        systemHomePath: systemHome
      })
    ).toBe(true)

    const runtimeHooks = readHooksJson(join(runtimeHome, 'hooks.json'))
    const preCommands = (runtimeHooks?.hooks?.PreToolUse ?? []).flatMap((g) =>
      (g.hooks ?? []).map((h) => h.command ?? '')
    )
    expect(preCommands.filter((c) => c.includes('codex-hook'))).toHaveLength(1)
    expect(preCommands.filter((c) => c === 'echo user-json-hook')).toHaveLength(1)
    expect(preCommands.filter((c) => c.includes('git-ai checkpoint'))).toHaveLength(1)

    const stopCommands = (runtimeHooks?.hooks?.Stop ?? []).flatMap((g) =>
      (g.hooks ?? []).map((h) => h.command ?? '')
    )
    expect(stopCommands.filter((c) => c.includes('codex-hook'))).toHaveLength(1)
    expect(stopCommands.filter((c) => c.includes('git-ai checkpoint'))).toHaveLength(1)

    const runtimeToml = readFileSync(join(runtimeHome, 'config.toml'), 'utf-8')
    expect(runtimeToml).not.toContain('[[hooks.PreToolUse]]')
    expect(runtimeToml).not.toContain('[[hooks.Stop]]')
    expect(runtimeToml).toContain('keep_custom_setting = "yes"')
    expect(runtimeToml).toContain('[features]')
    expect(runtimeToml).toContain('hooks = true')
    expect(runtimeToml).toContain('trusted_hash = "sha256:gitai-pre"')

    // Canonical system config.toml must remain untouched.
    expect(readFileSync(systemTomlPath, 'utf-8')).toBe(systemToml)
  })
})
