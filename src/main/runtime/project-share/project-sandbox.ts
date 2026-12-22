import { runProcess } from '@orca/process-host'
import { setTimeout as delay } from 'node:timers/promises'
import { isIPv4 } from 'node:net'
import { finished } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve, parse } from 'node:path'
import type { ContainerRequest, MxcPtyProcess } from '@microsoft/mxc-sdk/v1'
import type { ProjectMode, ProjectResult } from '../../../shared/project-share'
import { fileCommand, ProjectDenied } from './project-files'

const system = process.env.SystemRoot || 'C:\\Windows'
const tools = join(process.env.LOCALAPPDATA || system, 'Monica', 'SharedTools')
const cmd = join(system, 'System32', 'cmd.exe')
const tool = (name: string): string => `"${join(tools, `${name}.exe`)}"`
const programs = new Map([
  ['shell', `"${cmd}" /d`],
  ['codex', `${tool('codex')} -s danger-full-access -a on-request`],
  ['claude', tool('claude')],
  ['cursor', `${tool('cursor-agent')} --sandbox disabled`],
  ['dsh', tool('dsh')]
])

export function overlaps(a: string, b: string): boolean {
  const x = `${resolve(a).toLowerCase()}\\`
  const y = `${resolve(b).toLowerCase()}\\`
  return x.startsWith(y) || y.startsWith(x)
}
export function validateRoot(input: string, data: string): { root: string; identity: string } {
  if (
    process.platform !== 'win32' ||
    !/^[a-z]:[\\/]/i.test(input) ||
    input.slice(2).includes(':')
  ) {
    throw new Error('仅支持 Windows 本地项目目录')
  }
  const root = realpathSync.native(input)
  const stat = lstatSync(root, { bigint: true })
  if (
    !stat.isDirectory() ||
    root === parse(root).root ||
    root.toLowerCase() !== resolve(input).toLowerCase() ||
    [data, system, tools].some((path) => overlaps(path, root))
  ) {
    throw new Error('请使用独立的本地项目目录，避开应用数据、系统目录和链接')
  }
  const git = join(root, '.git')
  if (existsSync(git) && !lstatSync(git).isDirectory()) {
    throw new Error('请使用独立仓库，不能共享外部工作树')
  }
  return { root, identity: `${String(stat.dev)}/${String(stat.ino)}` }
}

// Reject aliases before exposing an existing tree. MXC must still enforce paths
// for every operation, including changes made after this snapshot.
export async function inspectTree(root: string): Promise<void> {
  const script = [
    "$ErrorActionPreference='Stop'",
    '$root=$env:MONICA_ROOT',
    "if([IO.DriveInfo]::new([IO.Path]::GetPathRoot($root)).DriveType -ne 'Fixed'){exit 2}",
    '$dirs=[Collections.Generic.Stack[string]]::new()',
    '$dirs.Push($root)',
    'while($dirs.Count){foreach($item in [IO.DirectoryInfo]::new($dirs.Pop()).EnumerateFileSystemInfos()){if($item.Attributes -band 1024){exit 3}; if($item.Attributes -band 16){$dirs.Push($item.FullName)}}}'
  ].join('\n')
  const result = await runProcess({
    program: join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')
    ],
    cwd: system,
    input: '',
    timeoutMs: 20000,
    env: { SystemRoot: system, MONICA_ROOT: root }
  })
  if (result.code !== 0 || result.timedOut) {
    throw new Error('无法确认目录安全，请检查磁盘类型和目录链接')
  }
  const { opendir, lstat } = await import('node:fs/promises')
  const dirs = [root]
  while (dirs.length) {
    const dir = await opendir(dirs.pop()!)
    for await (const item of dir) {
      const path = join(dir.path, item.name)
      const stat = await lstat(path)
      if (stat.isDirectory()) {
        dirs.push(path)
      } else if (!stat.isFile() || stat.nlink !== 1) {
        throw new ProjectDenied()
      }
    }
  }
}

function policy(root: string, mode: ProjectMode, command: string, home?: string): ContainerRequest {
  const sys = join(system, 'System32')
  const shell = join(sys, 'WindowsPowerShell', 'v1.0')
  const proxy = home && process.env.MONICA_PROJECT_PROXY_IP
  const gateway = proxy && isIPv4(proxy) ? proxy : undefined
  const writable = mode === 'full'
  return {
    containment: { type: 'processcontainer' },
    containerName: `monica-${randomUUID()}`,
    command,
    workingDirectory: root,
    inheritDefaultEnvironment: false,
    environment: {
      ...(gateway ? { HTTPS_PROXY: `http://${gateway}:3128` } : {}),
      SystemRoot: system,
      WINDIR: system,
      ComSpec: cmd,
      PATH: [sys, shell, ...(home ? [tools] : [])].join(';'),
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      ...(home
        ? {
            HOME: home,
            USERPROFILE: home,
            TEMP: home,
            TMP: home,
            APPDATA: home,
            LOCALAPPDATA: home
          }
        : {})
    },
    filesystem: {
      deniedPaths: Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (c) => `${c}:\\`).filter((path) =>
        existsSync(path)
      ),
      readonlyPaths: [
        sys,
        join(system, 'WinSxS'),
        ...(writable ? [] : [root]),
        ...(home && existsSync(tools) ? [tools] : [])
      ],
      readwritePaths: [...(writable ? [root] : []), ...(home ? [home] : [])],
      clearPolicyOnExit: true
    },
    network: {
      egress: {
        default: 'deny',
        ...(gateway
          ? {
              allow: [
                {
                  to: [{ cidr: `${gateway}/32` }],
                  ports: [{ protocol: 'tcp' as const, port: 3128 }]
                }
              ]
            }
          : {})
      },
      ingress: { default: 'deny', hostLoopback: 'deny' }
    },
    ui: { disable: true, clipboard: 'none', allowInputInjection: false }
  }
}
async function supported(request: ContainerRequest) {
  const sdk = await import('@microsoft/mxc-sdk/v1')
  const support = sdk.probe(request)
  if (
    support.error ||
    support.tier !== 'base-container' ||
    support.needsDaclAugmentation ||
    !support.probes.baseContainerSupportsDenyPaths
  ) {
    throw new Error('当前系统无法强制执行 MXC 项目隔离，请更新 Windows 后重试')
  }
  return sdk
}

type Session = {
  program: string
  timer: ReturnType<typeof setTimeout>
  child: MxcPtyProcess
  text: string
  ended: boolean
}
export class ProjectSandbox {
  private stopped = false
  private busy = false
  private readonly sessions = new Map<string, Session>()
  private readonly children = new Set<{ kill(): void }>()
  constructor(
    private readonly root: string,
    private readonly mode: ProjectMode,
    private readonly home: string,
    private readonly onExit: (program: string, ok: boolean) => void
  ) {}
  static async check(root: string, mode: ProjectMode): Promise<void> {
    const request = policy(root, mode, `"${cmd}" /d /c exit 0`)
    const sdk = await supported(request)
    try {
      await inspectTree(root)
    } catch {
      throw new Error('请检查本地固定盘目录，移除链接并确认所有文件可读取')
    }
    const child = await sdk.spawn(request, { telemetry: { enabled: false } })
    const timeout = setTimeout(() => child.kill(), 10000)
    try {
      child.standardInput?.end()
      child.standardOutput?.resume()
      child.standardError?.resume()
      if ((await child.wait()).exitCode !== 0 || child.warnings.length) {
        throw new Error('无法启动隔离环境')
      }
    } finally {
      clearTimeout(timeout)
      child.dispose()
    }
  }
  async stop(): Promise<void> {
    this.stopped = true
    for (const child of this.children) {
      try {
        child.kill()
      } catch {
        /* Already exited. */
      }
    }
    for (const session of this.sessions.values()) {
      clearTimeout(session.timer)
    }
    this.sessions.clear()
    const deadline = Date.now() + 10000
    while (this.busy || this.children.size) {
      if (Date.now() >= deadline) {
        throw new Error('未能确认沙箱退出，请检查主机进程')
      }
      await delay(25)
    }
  }
  resumable(): { id: string; program: string }[] {
    return [...this.sessions].flatMap(([id, s]) => (s.ended ? [] : [{ id, program: s.program }]))
  }
  async call(p: Record<string, unknown>): Promise<ProjectResult> {
    if (this.stopped) {
      throw new ProjectDenied()
    }
    if (this.mode === 'full' && typeof p.session === 'string') {
      const session = this.sessions.get(p.session)
      if (!session) {
        throw new ProjectDenied()
      }
      session.timer.refresh()
      if (p.action === 'close') {
        clearTimeout(session.timer)
        this.sessions.delete(p.session)
        if (!session.ended) {
          session.child.kill()
        }
        return { ended: true }
      }
      if (
        p.action === 'input' &&
        typeof p.input === 'string' &&
        p.input.length <= 32768 &&
        !session.ended
      ) {
        session.child.input.write(p.input)
        return {}
      }
      if (p.action !== 'poll') {
        throw new ProjectDenied()
      }
      const text = session.text
      session.text = ''
      if (session.ended) {
        clearTimeout(session.timer)
        this.sessions.delete(p.session)
      }
      return { text, ended: session.ended }
    }
    if (this.busy) {
      throw new ProjectDenied()
    }
    this.busy = true
    try {
      if (p.action === 'start' && this.mode === 'full' && typeof p.program === 'string') {
        const program = programs.get(p.program)
        if (!program || this.sessions.size >= 4) {
          throw new ProjectDenied()
        }
        mkdirSync(this.home, { recursive: true })
        const request = policy(this.root, this.mode, program, this.home)
        const sdk = await supported(request)
        if (this.stopped) {
          throw new ProjectDenied()
        }
        const child = await sdk.spawnWithPty(request, {
          size: { columns: 100, rows: 30 },
          telemetry: { enabled: false }
        })
        const id = randomUUID()
        const timer = setTimeout(() => {
          this.sessions.delete(id)
          if (!session.ended) {
            child.kill()
          }
        }, 30000)
        const session: Session = {
          program: p.program,
          timer,
          child,
          text: '',
          ended: false
        }
        this.children.add(child)
        child.input.on('error', () => {})
        child.output.setEncoding('utf8')
        child.output
          .on('error', () => {})
          .on('data', (text: string) => {
            session.text = (session.text + text).slice(-131072)
          })
        const finish = ({ exitCode }: { exitCode: number }): void => {
          this.onExit(session.program, exitCode === 0)
          session.ended = true
          this.children.delete(child)
          child.dispose()
        }
        void child.wait().then(finish, () => {
          session.ended = true
          this.onExit(session.program, false)
          console.warn('Unable to verify sandbox termination')
        })
        if (child.warnings.length || this.stopped) {
          clearTimeout(timer)
          child.kill()
          throw new Error('沙箱执行失败')
        }
        this.sessions.set(id, session)
        return { session: id }
      }
      const request = policy(this.root, 'read', fileCommand(system, p))
      const sdk = await supported(request)
      if (this.stopped) {
        throw new ProjectDenied()
      }
      const child = await sdk.spawn(request, { telemetry: { enabled: false } })
      this.children.add(child)
      const timeout = setTimeout(() => child.kill(), 15000)
      const exit = child.wait().then((result) => {
        this.children.delete(child)
        return result
      })
      try {
        if (child.warnings.length || this.stopped) {
          child.kill()
          throw new Error('沙箱执行失败')
        }
        child.standardInput?.end()
        if (!child.standardOutput || !child.standardError) {
          child.kill()
          throw new Error('沙箱执行失败')
        }
        child.standardError.resume()
        let text = ''
        child.standardOutput.setEncoding('utf8')
        child.standardOutput.on('data', (chunk: string) => {
          if (text.length <= 262144) {
            text += chunk
          }
        })
        const [result] = await Promise.all([exit, finished(child.standardOutput)])
        if (result.exitCode !== 0 || text.length > 262144 || this.stopped) {
          throw new Error('文件操作失败')
        }
        return { text }
      } finally {
        clearTimeout(timeout)
        await exit
        child.dispose()
      }
    } finally {
      this.busy = false
    }
  }
}
