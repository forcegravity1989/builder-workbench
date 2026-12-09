import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { spawnCommandCapture } from './spawn-command-capture'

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

const echoStdinScript = 'process.stdin.pipe(process.stdout)'

// Every character the Windows batch argument guard rejects, plus a CRLF break.
const argvUnsafeBody = '第一行 & "引号" %PATH% !delayed! ^caret^ <in> |out|\r\n第二行'

describe('spawnCommandCapture', () => {
  it('decodes multibyte characters split across pipe reads', async () => {
    await expect(
      spawnCommandCapture(process.execPath, ['-e', writeSplitChars], { timeout: 5_000 })
    ).resolves.toEqual({ stdout: 'é中😀', stderr: 'ø界🚀' })
  })

  it('delivers stdin to the child byte-for-byte', async () => {
    await expect(
      spawnCommandCapture(process.execPath, ['-e', echoStdinScript], {
        stdin: argvUnsafeBody,
        timeout: 10_000
      })
    ).resolves.toEqual({ stdout: argvUnsafeBody, stderr: '' })
  })

  // npm/pnpm CLIs resolve to .cmd shims that must run through cmd.exe; only the
  // stdin channel carries bodies whose text the argument guard (rightly) rejects.
  it.skipIf(process.platform !== 'win32')(
    'streams stdin through a .cmd shim without cmd reparsing the body',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'bw-cmd-shim-'))
      try {
        const shim = join(dir, 'echo-shim.cmd')
        await writeFile(shim, `@echo off\r\n"${process.execPath}" -e "${echoStdinScript}" %*\r\n`)
        await expect(
          spawnCommandCapture(shim, ['42'], { stdin: argvUnsafeBody, timeout: 10_000 })
        ).resolves.toEqual({ stdout: argvUnsafeBody, stderr: '' })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  it.skipIf(process.platform !== 'win32')(
    'still rejects cmd-unsafe argv for batch shims',
    async () => {
      await expect(
        spawnCommandCapture(join(tmpdir(), 'tool.cmd'), ['ok', '& echo pwned'], { timeout: 5_000 })
      ).rejects.toThrow('UNSAFE_WINDOWS_BATCH_ARGUMENTS')
    }
  )
})
