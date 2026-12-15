import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMissingCommandBinaryError } from './exec-error'
import { spawnCommandCapture } from './spawn-command-capture'
import { commandExecFileAsync } from './command-exec-file'

function envWithPath(pathValue: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toLowerCase() !== 'path') {
      env[key] = value
    }
  }
  env.PATH = pathValue
  return env
}

// Write the first byte, then the rest 50 ms later, so the first character straddles two pipe reads.
const writeSplitChars = `
const split = (stream, text) => {
  const bytes = Buffer.from(text)
  stream.write(bytes.subarray(0, 1))
  setTimeout(() => stream.write(bytes.subarray(1)), 50)
}
split(process.stdout, 'é中😀')
split(process.stderr, 'ø界🚀')
`

describe('spawnCommandCapture', () => {
  it('delivers multiline stdin and EOF through both capture paths', async () => {
    const stdin = '正文\r\nReview A & B\n'
    for (const run of [commandExecFileAsync, spawnCommandCapture]) {
      await expect(
        run(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
          stdin,
          timeout: 5000
        })
      ).resolves.toEqual({ stdout: stdin, stderr: '' })
    }
  })

  it('decodes multibyte characters split across pipe reads', async () => {
    await expect(
      spawnCommandCapture(process.execPath, ['-e', writeSplitChars], { timeout: 5_000 })
    ).resolves.toEqual({ stdout: 'é中😀', stderr: 'ø界🚀' })
  })

  it.runIf(process.platform === 'win32')(
    'resolves bare Windows .cmd shims on absolute PATH entries without searching cwd',
    async () => {
      const shimDir = mkdtempSync(join(tmpdir(), 'bw-cmd-shim-'))
      const cwdDir = mkdtempSync(join(tmpdir(), 'bw-cmd-cwd-'))
      try {
        writeFileSync(join(shimDir, 'bw-test-shim.cmd'), '@echo off\r\necho shim:%~1\r\n', 'utf8')
        writeFileSync(join(shimDir, 'bw-test-bat.bat'), '@echo off\r\necho bat:%~1\r\n', 'utf8')
        writeFileSync(join(shimDir, 'node.cmd'), '@echo off\r\necho wrong-shim\r\n', 'utf8')
        writeFileSync(join(cwdDir, 'bw-cwd-only.cmd'), '@echo off\r\necho from-cwd\r\n', 'utf8')

        const env = envWithPath(`.;${shimDir};${dirname(process.execPath)}`)
        const ok = await commandExecFileAsync('bw-test-shim', ['1.4.0'], {
          cwd: cwdDir,
          env,
          timeout: 5_000
        })
        expect(ok.stdout.trim()).toBe('shim:1.4.0')

        const batOk = await commandExecFileAsync('bw-test-bat', ['1.4.0'], {
          cwd: cwdDir,
          env,
          timeout: 5_000
        })
        expect(batOk.stdout.trim()).toBe('bat:1.4.0')

        const nativeExe = await commandExecFileAsync(
          'node',
          ['-e', 'process.stdout.write("native-exe")'],
          { cwd: cwdDir, env, timeout: 5_000 }
        )
        expect(nativeExe.stdout).toBe('native-exe')

        await expect(
          commandExecFileAsync('bw-cwd-only', [], { cwd: cwdDir, env, timeout: 5_000 })
        ).rejects.toSatisfy((error: unknown) => isMissingCommandBinaryError(error))

        await expect(
          commandExecFileAsync('bw-missing-cli-1102', [], { env, timeout: 5_000 })
        ).rejects.toSatisfy((error: unknown) => isMissingCommandBinaryError(error))
      } finally {
        rmSync(shimDir, { recursive: true, force: true })
        rmSync(cwdDir, { recursive: true, force: true })
      }
    }
  )
})
