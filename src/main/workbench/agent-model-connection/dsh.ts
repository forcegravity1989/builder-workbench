import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { runProcess } from '@orca/process-host'
import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { prepareDshProfileTarget, readDshNativeInput } from './dsh-model-route'
import { resolveWindowsDshCommand, resolveWindowsDshNode, type DshCommand } from './dsh-windows'
import { canonicalNativePath, credentialDigest, parseNativeConfig } from './native-config'
import type { NativeAvailability, NativeTargetInput } from './native-target'
import {
  nativeEnvironmentNotices,
  nativeProbeCommand,
  nativeProbeEnvironment
} from './native-notices'
import { resolvePosixNativeLaunch } from './posix-native-launch'

const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u
const safeEnv = new Set([
  'DSH_TUI_LANG',
  'DSH_TELEMETRY_DISABLED',
  'DSH_PERMISSION_MODE',
  'DSH_TUI_DISABLE_MOUSE'
])
const bootstrapEnv = new Set([
  'NODE_OPTIONS',
  'NODE_PATH',
  'BUN_OPTIONS',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME'
])

function isConfigOverride(name: string): boolean {
  return (
    bootstrapEnv.has(name) ||
    (name.startsWith('DSH_') && !safeEnv.has(name)) ||
    name.startsWith('MONICA_MODEL_')
  )
}

function launchCommand(
  input: NativeTargetInput,
  shell: AgentStartupShell
): { command: string; kind: DshCommand } | null {
  const raw = `${input.command} ${input.args}`.trim()
  const parsed = tokenizeStartupCommand(raw, shell)
  if (
    !parsed.ok ||
    (shell === 'powershell' && /^["']/u.test(raw)) ||
    /[\r\n`$%!|<>;^()]/u.test(raw) ||
    parsed.spans.some((span) => span.divergesFromShell)
  ) {
    return null
  }
  const tokens = [...parsed.tokens]
  if (tokens[0] === '&' && shell === 'powershell') {
    tokens.shift()
  }
  if (tokens.some((token) => token.includes('&'))) {
    return null
  }
  const [command, ...args] = tokens
  const kind =
    command &&
    basename(command)
      .replace(/\.(?:cmd|exe)$/iu, '')
      .toLowerCase()
  if (
    (kind !== 'dsh-tui' && kind !== 'dst') ||
    (!isAbsolute(command) && command !== basename(command)) ||
    (isAbsolute(command) && process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(command)) ||
    !isDeepStrictEqual(args, ['.', '--backend=dsh'])
  ) {
    return null
  }
  return { command, kind }
}

export async function resolveDshTarget(
  input: NativeTargetInput,
  workdirs: readonly string[] = [input.cwd],
  shell: AgentStartupShell = process.platform === 'win32' ? 'powershell' : 'posix'
): Promise<NativeAvailability> {
  const fallback = nativeProbeCommand(input.command, 'dsh-tui', ['dsh-tui', 'dst'])
  const launch = launchCommand(input, shell) ?? {
    command: fallback,
    kind:
      basename(fallback).replace(/\.(?:exe|cmd|ps1)$/iu, '') === 'dst'
        ? ('dst' as const)
        : ('dsh-tui' as const)
  }
  if (!isAbsolute(input.home)) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  const env = nativeProbeEnvironment(input.env, input.home)
  try {
    const options = {
      env,
      cwd: input.cwd,
      home: input.home,
      shellPath: input.shellPath,
      isConfigOverride
    }
    const tui =
      process.platform === 'win32'
        ? await resolveWindowsDshCommand(launch.command, launch.kind, options)
        : await resolvePosixNativeLaunch(launch.command, options)
    if (tui.kind !== 'ready') {
      return { kind: 'unavailable', reason: tui.kind }
    }
    const core =
      process.platform === 'win32'
        ? await resolveWindowsDshCommand('dsh', 'dsh', options)
        : await resolvePosixNativeLaunch('dsh', options)
    if (core.kind !== 'ready') {
      return { kind: 'unavailable', reason: core.kind }
    }
    const node =
      process.platform === 'win32'
        ? await resolveWindowsDshNode(options)
        : await resolvePosixNativeLaunch('node', options)
    if (node.kind !== 'ready') {
      return { kind: 'unavailable', reason: node.kind }
    }
    const profile = join(input.home, '.dsh', 'profiles', 'dsh-tui')
    const path = join(profile, 'cordis.patch.yml')
    const canonical = await canonicalNativePath(path)
    if (
      (process.platform === 'win32' ? canonical.toLowerCase() : canonical) !==
      (process.platform === 'win32' ? path.toLowerCase() : path)
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    const inputs: { path: string; digest: string | null }[] = []
    const read = async (file: string) => {
      const path = await canonicalNativePath(file)
      const raw = await readDshNativeInput(path)
      inputs.push({ path, digest: raw === null ? null : credentialDigest(raw) })
      return raw
    }
    const manifest = async (file: string) => {
      const raw = await read(file)
      if (raw === null) {
        throw new Error('Missing Harness package manifest')
      }
      parseNativeConfig(raw)
      return JSON.parse(raw) as Record<string, unknown>
    }
    const tuiPackage = dirname(dirname(tui.executable))
    const corePackage = dirname(dirname(core.executable))
    const installed = await manifest(join(tuiPackage, 'package.json'))
    const host = await manifest(join(corePackage, 'package.json'))
    const profileTui = join(profile, 'node_modules', '@deepseek-harness-tui', 'dsh-tui')
    const active = await manifest(join(profileTui, 'package.json'))
    if (
      installed.name !== '@deepseek-harness-tui/dsh-tui' ||
      host.name !== '@deepseek-ai/dsh' ||
      active.name !== installed.name
    ) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    const tuiVersion = installed.version
    const coreVersion = host.version
    if (
      typeof tuiVersion !== 'string' ||
      !versionPattern.test(tuiVersion) ||
      typeof coreVersion !== 'string' ||
      !versionPattern.test(coreVersion)
    ) {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    if (active.version !== tuiVersion) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    const root = await manifest(join(profile, 'package.json'))
    if (
      !isDeepStrictEqual(root.dsh, {
        profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-tui/dsh-tui'] }
      })
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    const bundleManifest = async (name: string) => {
      for (const anchor of [join(corePackage, 'package.json'), join(profile, 'package.json')]) {
        for (const modules of createRequire(anchor).resolve.paths(name) ?? []) {
          const file = join(modules, name, 'package.json')
          const raw = await read(file)
          if (raw !== null) {
            parseNativeConfig(raw)
            return {
              file: await canonicalNativePath(file),
              value: JSON.parse(raw) as Record<string, unknown>
            }
          }
        }
      }
      throw new Error('Missing Harness profile bundle')
    }
    const base = await bundleManifest('@deepseek-ai/dsh-base')
    const tuiBundle = await bundleManifest('@deepseek-harness-tui/dsh-tui')
    if (
      base.value.name !== '@deepseek-ai/dsh-base' ||
      tuiBundle.value.name !== '@deepseek-harness-tui/dsh-tui' ||
      base.value.version !== coreVersion ||
      tuiBundle.value.version !== tuiVersion
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    for (const bundle of [base, tuiBundle]) {
      const dsh = bundle.value.dsh as { bundle?: { patch?: unknown } } | undefined
      if (
        dsh?.bundle?.patch !== './cordis.patch.yml' ||
        (await read(join(dirname(bundle.file), 'cordis.patch.yml'))) === null
      ) {
        return { kind: 'unavailable', reason: 'config-override' }
      }
    }
    const notices = nativeEnvironmentNotices(input)
    for (const dir of new Set([...workdirs, join(input.home, '.dsh')])) {
      if ((await read(join(dir, '.env'))) !== null) {
        notices.push({
          kind: 'runtime',
          source: join(dir, '.env'),
          message: '此环境文件可能覆盖会话模型或凭据。本次不修改它，保存不代表会话已生效。'
        })
      }
    }
    const versionEnv = Object.fromEntries(
      Object.entries(env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/u.test(name))
    )
    for (const [script, expected] of [
      [core.executable, coreVersion],
      [tui.executable, tuiVersion]
    ] as const) {
      const result = await runProcess({
        program: node.executable,
        args: [script, '--version'],
        cwd: input.cwd,
        env: versionEnv,
        timeoutMs: 5_000,
        maxOutputBytes: 8192
      })
      const firstLine = result.stdout.trim().split(/\r?\n/u)[0]
      const matches =
        script === core.executable
          ? firstLine === expected
          : ['launcher', 'profile'].some(
              (role) => firstLine === `@deepseek-harness-tui/dsh-tui ${expected} (${role})`
            )
      if (result.code !== 0 || result.timedOut || result.outputTruncated || !matches) {
        return { kind: 'unavailable', reason: 'unknown-version' }
      }
      await read(script)
    }
    return {
      kind: 'ready',
      target: {
        ...(await prepareDshProfileTarget(path, `dsh-tui ${tuiVersion} / dsh ${coreVersion}`)),
        inputs,
        notices
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}
