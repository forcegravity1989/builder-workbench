import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cursorCliConfigPath, disableCursorAgentHttp1 } from './cli-config-http1-repair'

describe('disableCursorAgentHttp1', () => {
  it('flips a forced HTTP/1 back to the default and keeps every other field in place', () => {
    const current = JSON.stringify(
      {
        version: 1,
        network: { useHttp1ForAgent: true, keep: 'x' },
        serverConfigCache: { serverHttp2Config: 0 }
      },
      null,
      2
    )

    const rewritten = disableCursorAgentHttp1(current)

    expect(rewritten).not.toBeNull()
    expect(JSON.parse(rewritten!)).toEqual({
      version: 1,
      network: { useHttp1ForAgent: false, keep: 'x' },
      serverConfigCache: { serverHttp2Config: 0 }
    })
    expect(Object.keys(JSON.parse(rewritten!))).toEqual(['version', 'network', 'serverConfigCache'])
  })

  it('leaves a config that is already on HTTP/2 alone', () => {
    expect(disableCursorAgentHttp1('{"network":{"useHttp1ForAgent":false}}')).toBeNull()
    expect(disableCursorAgentHttp1('{"network":{}}')).toBeNull()
    expect(disableCursorAgentHttp1('{"version":1}')).toBeNull()
  })

  it('never rewrites a file it cannot understand', () => {
    expect(disableCursorAgentHttp1('not json')).toBeNull()
    expect(disableCursorAgentHttp1('null')).toBeNull()
    expect(disableCursorAgentHttp1('[]')).toBeNull()
    expect(disableCursorAgentHttp1('{"network":"nope"}')).toBeNull()
  })

  it('preserves the trailing newline of the file it read', () => {
    expect(disableCursorAgentHttp1('{"network":{"useHttp1ForAgent":true}}\n')!.endsWith('\n')).toBe(
      true
    )
    expect(disableCursorAgentHttp1('{"network":{"useHttp1ForAgent":true}}')!.endsWith('\n')).toBe(
      false
    )
  })
})

describe('cursorCliConfigPath', () => {
  it('follows the agent own precedence: pinned dir, then XDG, then home', () => {
    expect(cursorCliConfigPath({ CURSOR_CONFIG_DIR: '/pinned', XDG_CONFIG_HOME: '/xdg' })).toBe(
      join('/pinned', 'cli-config.json')
    )
    expect(cursorCliConfigPath({ XDG_CONFIG_HOME: '/xdg' })).toBe(
      join('/xdg', 'cursor', 'cli-config.json')
    )
    // A blank pin must fall through rather than resolve against the cwd.
    expect(cursorCliConfigPath({ CURSOR_CONFIG_DIR: '   ', XDG_CONFIG_HOME: '/xdg' })).toBe(
      join('/xdg', 'cursor', 'cli-config.json')
    )
    expect(cursorCliConfigPath({})).toBe(join(homedir(), '.cursor', 'cli-config.json'))
  })
})
