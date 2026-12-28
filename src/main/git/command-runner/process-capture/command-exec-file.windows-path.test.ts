import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../shared/repository/repo-types'
import { createCodeHubService } from '../../../codehub/service'
import { getSystem32ExePath } from '../../../windows/windows-command-paths'
import { commandExecFileAsync } from './command-exec-file'
import { isMissingCommandBinaryError } from './exec-error'

const describeOnWindows = process.platform === 'win32' ? describe : describe.skip

describeOnWindows('commandExecFileAsync Windows PATH resolution', () => {
  const tempDirs: string[] = []

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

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

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resolves .cmd and .bat shims from absolute PATH while ignoring cwd decoys', async () => {
    const binDir = makeTempDir('bw-cmd-only-bin-')
    const decoyCwd = makeTempDir('bw-cmd-only-cwd-')
    writeFileSync(join(binDir, 'fake-cli'), '#!/bin/sh\necho posix\n')
    writeFileSync(join(binDir, 'fake-cli.cmd'), '@echo off\r\necho from-cmd %*\r\n')
    writeFileSync(join(binDir, 'fake-bat.bat'), '@echo off\r\necho from-bat %*\r\n')
    writeFileSync(join(decoyCwd, 'fake-cli.cmd'), '@echo off\r\necho from-cwd-decoy\r\n')

    const env = envWithPath(`.;"${binDir}"`)
    const cmdResult = await commandExecFileAsync('fake-cli', ['--version'], {
      cwd: decoyCwd,
      env,
      timeout: 5_000
    })
    expect(cmdResult.stdout.trim()).toBe('from-cmd --version')

    const batResult = await commandExecFileAsync('fake-bat', ['ok'], {
      cwd: decoyCwd,
      env,
      timeout: 5_000
    })
    expect(batResult.stdout.trim()).toBe('from-bat ok')
  })

  it('executes native .exe binaries when only .exe exists on PATH', async () => {
    const binDir = makeTempDir('bw-exe-only-bin-')
    copyFileSync(getSystem32ExePath('cmd.exe'), join(binDir, 'fake-exe-tool.exe'))

    const result = await commandExecFileAsync('fake-exe-tool', ['/d', '/c', 'echo', 'from-exe'], {
      env: envWithPath(binDir),
      timeout: 5_000
    })
    expect(result.stdout.trim()).toBe('from-exe')
  })

  it('prefers native .exe over .cmd shim when both exist on PATH', async () => {
    const binDir = makeTempDir('bw-both-bin-')
    copyFileSync(getSystem32ExePath('cmd.exe'), join(binDir, 'fake-both-tool.exe'))
    writeFileSync(join(binDir, 'fake-both-tool.cmd'), '@echo off\r\necho from-cmd\r\n')

    const result = await commandExecFileAsync('fake-both-tool', ['/d', '/c', 'echo', 'from-exe'], {
      env: envWithPath(binDir),
      timeout: 5_000
    })
    expect(result.stdout.trim()).toBe('from-exe')
  })

  it('rejects missing commands with ENOENT without executing cwd decoys', async () => {
    const emptyBinDir = makeTempDir('bw-missing-bin-')
    const decoyCwd = makeTempDir('bw-missing-cwd-')
    writeFileSync(join(decoyCwd, 'absent-tool.cmd'), '@echo off\r\necho hijacked-cmd\r\n')
    copyFileSync(getSystem32ExePath('cmd.exe'), join(decoyCwd, 'absent-tool.exe'))

    const error = await commandExecFileAsync('absent-tool', ['--version'], {
      cwd: decoyCwd,
      env: envWithPath(`.;${emptyBinDir}`),
      timeout: 5_000
    }).catch((caught: unknown) => caught)

    expect(isMissingCommandBinaryError(error)).toBe(true)
  })

  it('recovers CodeHub list and detail reads after installing only a .cmd shim on PATH', async () => {
    const binDir = makeTempDir('bw-codehub-cmd-bin-')
    const repoDir = makeTempDir('bw-codehub-repo-')
    const originalPathEntries = Object.entries(process.env).filter(
      ([key]) => key.toLowerCase() === 'path'
    )
    for (const [key] of originalPathEntries) {
      delete process.env[key]
    }
    process.env.PATH = binDir

    try {
      const repo = {
        id: 'repo-1102',
        path: repoDir,
        gitRemoteIdentity: {
          remoteName: 'origin',
          remoteUrl: 'https://codehub-g.huawei.com/team/project.git',
          canonicalKey: 'codehub-g.huawei.com/team/project'
        }
      } as Repo
      const service = createCodeHubService({
        resolveRepo: async () => repo,
        localGitOptions: () => ({})
      })
      const list = () =>
        service.listTasks({ repoId: repo.id, repoPath: repo.path, kind: 'issue', state: 'opened' })
      vi.useFakeTimers({ toFake: ['Date'] })
      const beforeInstall = Date.now()
      await expect(list()).rejects.toThrow('codehub-cli is not installed or not on PATH')

      const issue = JSON.stringify({
        iid: 1102,
        title: 'CodeHub cmd shim issue',
        state: 'opened',
        web_url: 'https://codehub-g.huawei.com/team/project/issues/1102'
      })
      writeFileSync(
        join(binDir, 'codehub-cli.cmd'),
        `@echo off\r\nif "%~2"=="list" (echo [${issue}]) else (echo ${issue})\r\n`
      )
      // Windows caches a missing executable for 5s. Model time spent installing before refresh.
      vi.setSystemTime(beforeInstall + 5_000)
      await expect(list()).resolves.toMatchObject({
        items: [{ iid: 1102, title: 'CodeHub cmd shim issue' }],
        hasMore: false
      })
      const detail = await service.viewTask({
        repoId: repo.id,
        repoPath: repo.path,
        kind: 'issue',
        iid: 1102
      })
      expect(detail).toMatchObject({
        iid: 1102,
        title: 'CodeHub cmd shim issue',
        url: 'https://codehub-g.huawei.com/team/project/issues/1102'
      })
    } finally {
      vi.useRealTimers()
      delete process.env.PATH
      for (const [key, value] of originalPathEntries) {
        if (value !== undefined) {
          process.env[key] = value
        }
      }
    }
  })
})
