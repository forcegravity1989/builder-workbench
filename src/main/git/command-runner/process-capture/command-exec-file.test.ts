// Why (BW #1102): npm 全局 CLI 在 Windows 只产出 .cmd 垫片；v1.4.287 同步后
// resolveCommand 的裸名解析只枚举 .com/.exe，垫片-only 机器上执行链 ENOENT，
// 用户看到「codehub-cli is not installed or not on PATH」。本组用例在真实
// win32 主机用合成 PATH fixture 看护 cmd 垫片 / exe / 两份并存三种安装形态
// 的执行链边界；上游「绝不裸名 spawn（防 cwd 劫持）」语义由缺装用例看护。
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandExecFileAsync } from './command-exec-file'
import { isMissingCommandBinaryError } from './exec-error'

const describeWin = describe.skipIf(process.platform !== 'win32')

describeWin('commandExecFileAsync windows install-form resolution', () => {
  let dir: string
  let savedPath: string | undefined
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cmd-shim-1102-'))
    savedPath = process.env.PATH
    process.env.PATH = [dir, 'C:\\Windows\\System32', 'C:\\Windows'].join(';')
  })
  afterEach(() => {
    if (savedPath !== undefined) {
      process.env.PATH = savedPath
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('runs a bare command that exists only as a .cmd shim', async () => {
    writeFileSync(join(dir, 'bw-shim-probe.cmd'), '@echo off\r\necho shim-ok %1\r\n')
    const { stdout } = await commandExecFileAsync('bw-shim-probe', ['--version'])
    expect(stdout.trim()).toBe('shim-ok --version')
  }, 30_000)

  it('prefers the PATH .exe over a same-name .cmd shim', async () => {
    writeFileSync(join(dir, 'bw-both-probe.cmd'), '@echo off\r\necho shim-wins\r\n')
    copyFileSync('C:\\Windows\\System32\\cmd.exe', join(dir, 'bw-both-probe.exe'))
    const { stdout } = await commandExecFileAsync('bw-both-probe', ['/c', 'echo', 'exe-wins'])
    expect(stdout.trim()).toBe('exe-wins')
  }, 30_000)

  it('keeps ENOENT semantics (no bare-name cwd spawn) when nothing is installed', async () => {
    const error = await commandExecFileAsync('bw-missing-probe', []).catch((value) => value)
    expect(isMissingCommandBinaryError(error)).toBe(true)
    // 兜底必须落在 System32 绝对路径：裸名会被 libuv 先搜 cwd（上游加固防仓库植入二进制）。
    expect(String((error as Error).message)).toContain('System32')
  }, 30_000)

  it('never adopts a relative PATH entry that resolves into the cwd', async () => {
    // 仓库植入 bin\x.cmd + PATH 含相对条目时，join 结果含分隔符但仍是相对路径；
    // 采纳即绕回上游防 cwd 劫持的加固面，必须保留 System32 兜底 ENOENT。
    const previousCwd = process.cwd()
    mkdirSync(join(dir, 'bin'))
    writeFileSync(join(dir, 'bin', 'bw-rel-probe.cmd'), '@echo off\r\necho rel-hijack\r\n')
    process.chdir(dir)
    try {
      process.env.PATH = ['bin', 'C:\\Windows\\System32', 'C:\\Windows'].join(';')
      const error = await commandExecFileAsync('bw-rel-probe', []).catch((value) => value)
      expect(isMissingCommandBinaryError(error)).toBe(true)
      expect(String((error as Error).message)).not.toContain('rel-hijack')
      expect(String((error as Error).message)).toContain('System32')
    } finally {
      process.chdir(previousCwd)
    }
  }, 30_000)
})
