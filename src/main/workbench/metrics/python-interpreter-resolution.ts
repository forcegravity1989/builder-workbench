import { runProcess } from '@orca/process-host'

export type ResolvedCollectorCommand = {
  program: string
  args: string[]
}

export type PythonProbeResult = {
  ok: boolean
  detail?: string
}

export type PythonProbe = (
  program: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>
) => Promise<PythonProbeResult>

const PYTHON3_SENTINEL = 'BW_PY3'
const PYTHON3_CHECK_CODE =
  'import sys; print("BW_PY3") if sys.version_info[0] >= 3 else sys.exit(1)'
const PROBE_TIMEOUT_MS = 5_000

const WINDOWS_PYTHON3_CANDIDATES: readonly (readonly [string, ...string[]])[] = [
  ['python3'],
  ['python'],
  ['py', '-3']
]

// Cache successful resolution and deduplicate concurrent probes per PATH so
// refreshing all scoreboard metrics probes once; failures are never cached.
let cachedWindowsPython3: { pathKey: string; command: readonly [string, ...string[]] } | null = null
let pendingWindowsPython3: {
  pathKey: string
  promise: Promise<readonly [string, ...string[]] | null>
} | null = null

export function invalidateWindowsPython3Cache(): void {
  cachedWindowsPython3 = null
  pendingWindowsPython3 = null
}

export function isBarePython3Token(token: string): boolean {
  const normalized = token.trim().toLowerCase()
  return normalized === 'python3' || normalized === 'python3.exe'
}

function readPathEnv(env: Readonly<Record<string, string | undefined>>): string {
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === 'path' && typeof value === 'string') {
      return value
    }
  }
  return ''
}

export async function probePython3(
  program: string,
  prefixArgs: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): Promise<PythonProbeResult> {
  try {
    const result = await runProcess({
      program,
      args: [...prefixArgs, '-c', PYTHON3_CHECK_CODE],
      env,
      timeoutMs: PROBE_TIMEOUT_MS
    })
    if (result.code === 0 && !result.timedOut && result.stdout.trim() === PYTHON3_SENTINEL) {
      return { ok: true }
    }
    const detail = result.stderr.trim() || result.stdout.trim()
    return { ok: false, detail: detail || undefined }
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error)
    }
  }
}

async function probeWindowsPython3Candidate(
  env: Readonly<Record<string, string | undefined>>,
  probe: PythonProbe
): Promise<readonly [string, ...string[]] | null> {
  for (const candidate of WINDOWS_PYTHON3_CANDIDATES) {
    const [candidateProgram, ...candidatePrefix] = candidate
    const verdict = await probe(candidateProgram, candidatePrefix, env)
    if (verdict.ok) {
      return candidate
    }
  }
  return null
}

/**
 * Resolves a collector's `run` command for execution. On Windows (non-WSL),
 * bare `python3` tokens often hit ENOENT or the Microsoft Store alias (exit 9009);
 * fall back to a verified Python 3 interpreter (`python`, `py -3`) without
 * requiring users to edit cross-platform `.bw/metrics.toml`.
 */
export async function resolveMetricCollectorCommand(input: {
  run: readonly string[]
  args: readonly string[]
  env: Readonly<Record<string, string | undefined>>
  platform?: NodeJS.Platform
  wsl?: boolean
  probe?: PythonProbe
}): Promise<ResolvedCollectorCommand | null> {
  const [program = '', ...runRest] = input.run
  const tailArgs = [...runRest, ...input.args]
  const platform = input.platform ?? process.platform

  if (input.wsl || platform !== 'win32' || !isBarePython3Token(program)) {
    return { program, args: tailArgs }
  }

  const useCache = input.probe === undefined && platform === process.platform
  const pathKey = useCache ? readPathEnv(input.env) : ''
  if (useCache && cachedWindowsPython3 && cachedWindowsPython3.pathKey === pathKey) {
    const [cachedProgram, ...cachedPrefix] = cachedWindowsPython3.command
    return { program: cachedProgram, args: [...cachedPrefix, ...tailArgs] }
  }

  const probe = input.probe ?? probePython3
  let resolvedCandidate: readonly [string, ...string[]] | null
  if (useCache) {
    if (pendingWindowsPython3 && pendingWindowsPython3.pathKey === pathKey) {
      resolvedCandidate = await pendingWindowsPython3.promise
    } else {
      const promise = probeWindowsPython3Candidate(input.env, probe)
      pendingWindowsPython3 = { pathKey, promise }
      try {
        resolvedCandidate = await promise
      } finally {
        if (pendingWindowsPython3?.promise === promise) {
          pendingWindowsPython3 = null
        }
      }
      if (resolvedCandidate) {
        cachedWindowsPython3 = { pathKey, command: resolvedCandidate }
      }
    }
  } else {
    resolvedCandidate = await probeWindowsPython3Candidate(input.env, probe)
  }

  if (!resolvedCandidate) {
    return null
  }
  const [candidateProgram, ...candidatePrefix] = resolvedCandidate
  return { program: candidateProgram, args: [...candidatePrefix, ...tailArgs] }
}
