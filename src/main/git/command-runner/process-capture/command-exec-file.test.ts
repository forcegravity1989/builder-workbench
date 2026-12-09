import { describe, expect, it } from 'vitest'
import { commandExecFileAsync } from './command-exec-file'

// Non-batch resolutions (native .exe on Windows, POSIX binaries, WSL routing) run
// through execFileCapture; bodies streamed via stdin must arrive there byte-for-byte,
// or `--body-file -` callers silently post empty text (#721 / #1005 regression).
describe('commandExecFileAsync stdin forwarding', () => {
  it('forwards stdin to a non-batch binary', async () => {
    const body = '第一行 & "引号" %PATH% !delayed! ^caret^\r\n第二行'
    await expect(
      commandExecFileAsync(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
        stdin: body,
        timeout: 10_000
      })
    ).resolves.toEqual({ stdout: body, stderr: '' })
  })
})
