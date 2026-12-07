import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getSystem32ExePath } from '../../windows/windows-command-paths'
import { refreshWindowsClaudeHookConfig } from './windows-claude-hook-config-refresh'
import { getWindowsManagedLifecycleHook, removeManagedHooks } from './hook-settings'

it('refreshes only existing guards for the installed Claude entry, preserving user hook data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-claude-hook-refresh-'))
  try {
    const configPath = join(directory, 'settings.json')
    const scriptPath = String.raw`C:\Users\profile\.orca\agent-hooks\claude-hook.cmd`
    const guard = {
      type: 'command' as const,
      command: getSystem32ExePath('cmd.exe'),
      args: [
        '/d',
        '/v:off',
        '/c',
        '2>nul',
        String.raw`C:\Users\profile\.orca\agent-hooks\orca-agent-hook.exe`,
        'claude',
        '||',
        '(echo',
        '{}&',
        'exit',
        '0)'
      ],
      timeout: 17,
      async: true,
      statusMessage: 'Waiting'
    }
    const userCmd = { ...guard, command: String.raw`C:\Tools\cmd.exe` }
    const userExe = {
      ...guard,
      args: guard.args.map((arg) =>
        arg.endsWith('.exe') ? String.raw`C:\Tools\orca-agent-hook.exe` : arg
      )
    }
    const config = {
      otherSetting: true,
      hooks: {
        PermissionRequest: [{ matcher: 'Bash', hooks: [userCmd, guard, userExe] }]
      }
    }
    const removal = removeManagedHooks(config, 'claude-hook.cmd', guard.args[4])
    expect(removal.config.hooks?.PermissionRequest).toEqual([
      { matcher: 'Bash', hooks: [userCmd, userExe] }
    ])
    await writeFile(configPath, JSON.stringify(config))

    await refreshWindowsClaudeHookConfig(configPath, scriptPath)

    const updated = await readFile(configPath, 'utf8')
    expect(JSON.parse(updated)).toEqual({
      otherSetting: true,
      hooks: {
        PermissionRequest: [
          {
            matcher: 'Bash',
            hooks: [
              userCmd,
              {
                type: 'command',
                command: getWindowsManagedLifecycleHook(scriptPath).command,
                timeout: 17,
                async: true,
                statusMessage: 'Waiting'
              },
              userExe
            ]
          }
        ]
      }
    })
    await refreshWindowsClaudeHookConfig(configPath, scriptPath)
    expect(await readFile(configPath, 'utf8')).toBe(updated)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('migrates an older direct executable entry in a spaced Windows profile', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-claude-hook-refresh-'))
  try {
    const configPath = join(directory, 'settings.json')
    const scriptPath = String.raw`C:\Users\Jane Doe\.orca\agent-hooks\claude-hook.cmd`
    const direct = {
      type: 'command',
      command: String.raw`C:\Users\Jane Doe\.orca\agent-hooks\orca-agent-hook.exe`,
      args: ['claude', scriptPath],
      timeout: 17
    }
    const custom = { ...direct, args: [...direct.args, '--custom'] }
    await writeFile(
      configPath,
      JSON.stringify({ hooks: { PreToolUse: [{ hooks: [direct, custom] }] } })
    )

    await refreshWindowsClaudeHookConfig(configPath, scriptPath)

    expect(JSON.parse(await readFile(configPath, 'utf8')).hooks.PreToolUse).toEqual([
      {
        hooks: [
          {
            type: 'command',
            command: getWindowsManagedLifecycleHook(scriptPath).command,
            timeout: 17
          },
          custom
        ]
      }
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
