import { describe, expect, it, vi } from 'vitest'
import { interpretOutcome } from './metrics-runtime'
import { MetricCollectorError } from './metrics/collector-output'
import {
  isBarePython3Token,
  probePython3,
  resolveMetricCollectorCommand
} from './metrics/python-interpreter-resolution'

const base = {
  stdout: '{"value":1}',
  stderr: '',
  code: 0,
  signal: null,
  timedOut: false,
  outputTruncated: false
}

describe('interpretOutcome', () => {
  it('maps collector stdout: clean output passes through, truncation never yields partial JSON', () => {
    expect(interpretOutcome({ ...base }, 900_000)).toEqual({ stdout: '{"value":1}' })
    let error: unknown = null
    try {
      interpretOutcome({ ...base, outputTruncated: true, stdout: '{"value":1' }, 900_000)
    } catch (reason) {
      error = reason
    }
    expect(error).toBeInstanceOf(MetricCollectorError)
    expect((error as MetricCollectorError).code).toBe('output-truncated')
  })
  it('maps timeout and non-zero exit to typed collector errors instead of readings', async () => {
    expect(() => interpretOutcome({ ...base, timedOut: true }, 900_000)).toThrowError(
      expect.objectContaining({
        name: 'MetricCollectorError',
        code: 'collector-timeout'
      })
    )
    expect(() => interpretOutcome({ ...base, code: 2, stderr: 'boom' }, 900_000)).toThrowError(
      expect.objectContaining({
        name: 'MetricCollectorError',
        code: 'collector-failed'
      })
    )
    // #788/#838/#1074: an interpreter/command that never ran (Windows `python3`
    // Store alias exits 9009) is reported as a missing interpreter, without
    // telling users to edit `.bw/metrics.toml`.
    for (const code of [127, 9009]) {
      let caught: unknown = null
      try {
        interpretOutcome({ ...base, code, stdout: '', stderr: 'Python was not found' }, 900_000)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(MetricCollectorError)
      if (!(caught instanceof MetricCollectorError)) {
        throw new Error('expected MetricCollectorError')
      }
      expect(caught.code).toBe('collector-interpreter-missing')
      expect(caught.message).toContain('Python 3')
      expect(caught.message).not.toContain('请用 python 而非 python3')
    }

    // #1074: Windows bare `python3` / `python3.exe` falls back to `python` or `py -3`.
    expect(isBarePython3Token('python3')).toBe(true)
    expect(isBarePython3Token('PYTHON3.EXE')).toBe(true)
    expect(isBarePython3Token('python')).toBe(false)
    expect(isBarePython3Token('C:\\Python312\\python3.exe')).toBe(false)

    // Falls back to `python` when `python3` hits Store alias or ENOENT.
    const fallbackToPython = vi.fn(async (program: string, _args: readonly string[]) => ({
      ok: program === 'python'
    }))
    expect(
      await resolveMetricCollectorCommand({
        run: ['python3', '.bw/scripts/collect.py', '指标'],
        args: ['--since', '2026-09-21'],
        env: {},
        platform: 'win32',
        probe: fallbackToPython
      })
    ).toEqual({
      program: 'python',
      args: ['.bw/scripts/collect.py', '指标', '--since', '2026-09-21']
    })
    expect(fallbackToPython.mock.calls.map(([p, a]) => [p, a])).toEqual([
      ['python3', []],
      ['python', []]
    ])

    // Falls back to `py -3` when both `python3` and `python` are unavailable.
    const fallbackToPyLauncher = vi.fn(async (program: string, prefix: readonly string[]) => ({
      ok: program === 'py' && prefix[0] === '-3'
    }))
    expect(
      await resolveMetricCollectorCommand({
        run: ['python3.exe', '.bw/scripts/collect.py'],
        args: ['--granularity', 'week'],
        env: {},
        platform: 'win32',
        probe: fallbackToPyLauncher
      })
    ).toEqual({
      program: 'py',
      args: ['-3', '.bw/scripts/collect.py', '--granularity', 'week']
    })

    // Uses `python3` directly when a real Python 3 is installed on Windows.
    const directPython3 = vi.fn(async (program: string) => ({ ok: program === 'python3' }))
    expect(
      await resolveMetricCollectorCommand({
        run: ['python3', '.bw/scripts/collect.py'],
        args: [],
        env: {},
        platform: 'win32',
        probe: directPython3
      })
    ).toEqual({ program: 'python3', args: ['.bw/scripts/collect.py'] })
    expect(directPython3).toHaveBeenCalledTimes(1)

    // Returns null when no Python 3 interpreter is installed on Windows.
    const noneAvailable = vi.fn(async () => ({ ok: false, detail: 'not found' }))
    expect(
      await resolveMetricCollectorCommand({
        run: ['python3', '.bw/scripts/collect.py'],
        args: [],
        env: {},
        platform: 'win32',
        probe: noneAvailable
      })
    ).toBeNull()
    expect(noneAvailable).toHaveBeenCalledTimes(3)

    // Non-Windows platforms, WSL, and non-python3 commands never probe or rewrite.
    const untouched = vi.fn(async () => ({ ok: false }))
    for (const input of [
      { run: ['python3', 'a.py'], platform: 'darwin' as const, wsl: false },
      { run: ['python3', 'a.py'], platform: 'linux' as const, wsl: false },
      { run: ['python3', 'a.py'], platform: 'win32' as const, wsl: true },
      { run: ['node', 'a.js'], platform: 'win32' as const, wsl: false },
      { run: ['C:\\custom\\python3.exe', 'a.py'], platform: 'win32' as const, wsl: false }
    ]) {
      expect(
        await resolveMetricCollectorCommand({
          run: input.run,
          args: ['--since', '2026-09-21'],
          env: {},
          platform: input.platform,
          wsl: input.wsl,
          probe: untouched
        })
      ).toEqual({ program: input.run[0], args: [input.run[1], '--since', '2026-09-21'] })
    }
    expect(untouched).not.toHaveBeenCalled()

    // probePython3 returns { ok: false } instead of throwing on ENOENT.
    const enoentProbe = await probePython3('bw-nonexistent-python3-xyz', [], {})
    expect(enoentProbe.ok).toBe(false)
  })
})
