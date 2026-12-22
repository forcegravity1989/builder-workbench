import { linkSync, writeFileSync, mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectShares } from './project-shares'
import { inspectTree, ProjectSandbox } from './project-sandbox'
import { fileCommand } from './project-files'
import { effectiveRuntimeAccessMode } from '../rpc/server/pairing/device-entry'

import { projectStatus } from './project-status'
import { verifyRemotePairingRuntimeStatus } from '../../../shared/remote-runtime/pairing/remote-pairing-verification'

it('allows pairing without exposing a desktop graph', () => {
  const status = projectStatus('team-host')
  expect(verifyRemotePairingRuntimeStatus(status).ok).toBe(true)
  expect(status).toMatchObject({ capabilities: [], liveTabCount: 0, authoritativeWindowId: null })
})
afterEach(() => vi.restoreAllMocks())
it.runIf(process.platform === 'win32')(
  'binds credentials to member, link and project and stops the old sandbox on downgrade',
  async () => {
    const base = mkdtempSync(join(tmpdir(), 'monica-share-'))
    try {
      const data = join(base, 'data'),
        root = join(base, 'root'),
        other = join(base, 'other')
      for (const path of [data, root, other, join(root, 'child')]) {
        mkdirSync(path)
      }
      vi.spyOn(ProjectSandbox, 'check').mockResolvedValue()
      const stop = vi.spyOn(ProjectSandbox.prototype, 'stop')
      const call = vi.spyOn(ProjectSandbox.prototype, 'call').mockResolvedValue({ text: 'ok' })
      const record = vi.fn()
      const service = new ProjectShares(data, record)
      const parent = () => 'link'
      const grant = (deviceId: string, mode: 'read' | 'full', path = root) =>
        service.edit({ action: 'grant', deviceId, mode, root: path }, parent)
      const { code } = await grant('a', 'full')
      const reader = await grant('b', 'read')
      const second = await grant('a', 'read', other)
      await expect(grant('a', 'full', join(root, 'child'))).rejects.toThrow()
      const start = { action: 'start', program: 'codex', code }
      await expect(service.request('a', 'link', start)).rejects.toThrow()
      await service.request('a', 'link', { action: 'open', code })
      await service.request('a', 'link', { action: 'open', code: second.code })
      await service.request('b', 'link', { action: 'open', code: reader.code })
      await expect(service.request('a', 'link', start)).resolves.toEqual({ text: 'ok' })
      await expect(service.request('b', 'link', start)).rejects.toThrow()
      await expect(service.request('a', 'another', start)).rejects.toThrow()
      await expect(service.request('a', 'link', { ...start, code: second.code })).rejects.toThrow()
      await expect(service.request('b', 'link', { ...start, code: reader.code })).rejects.toThrow()
      expect(call).toHaveBeenCalledTimes(1)
      call.mockRejectedValueOnce(new Error('private failure'))
      await expect(service.request('a', 'link', start)).rejects.toThrow()
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'project.start', result: 'error' })
      )
      let release!: () => void
      stop.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      let resume!: () => void
      vi.mocked(ProjectSandbox.check).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resume = resolve
          })
      )
      const reconnect = service.request('b', 'link', { action: 'open', code: reader.code })
      const downgrade = grant('a', 'read')
      await expect(service.request('a', 'link', start)).rejects.toThrow()
      await expect(
        service.request('b', 'link', { action: 'browse', code: reader.code })
      ).resolves.toEqual({ text: 'ok' })
      release()
      await downgrade
      resume()
      await expect(reconnect).resolves.toMatchObject({ mode: 'read' })
      expect(stop).toHaveBeenCalledTimes(1)
      await expect(service.request('a', 'link', start)).rejects.toThrow()
      expect(readFileSync(join(data, 'project-shares.json'), 'utf8')).not.toContain(reader.code)
      const restarted = new ProjectShares(data, record)
      const browse = { action: 'browse', code: reader.code }
      await expect(restarted.request('b', 'link', browse)).rejects.toThrow()
      await restarted.request('b', 'link', { action: 'open', code: reader.code })
      await expect(restarted.request('b', 'link', browse)).resolves.toEqual({ text: 'ok' })
      await restarted.request('b', 'link', {
        action: 'search',
        code: reader.code,
        query: 'private query'
      })
      restarted.revoke('link')
      const events = record.mock.calls.map(([entry]) => entry)
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            method: 'project.start',
            deviceId: 'a',
            result: 'allowed',
            sourceWorkspace: expect.stringMatching(/^root #[a-f0-9]{10} · 完全访问 · codex$/)
          }),
          expect.objectContaining({ method: 'project.start', deviceId: 'b', result: 'denied' }),
          expect.objectContaining({ method: 'project.replace', deviceId: 'a' }),
          expect.objectContaining({ method: 'project.revoke', deviceId: 'b' }),
          expect.objectContaining({ method: 'project.search', deviceId: 'b', result: 'allowed' })
        ])
      )
      for (const secret of [
        code!,
        reader.code!,
        'monica-share-',
        'private query',
        'private failure',
        '"text":"ok"'
      ]) {
        expect(JSON.stringify(events)).not.toContain(secret)
      }
      await expect(restarted.request('b', 'link', browse)).rejects.toThrow()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  }
)
it('rejects paths outside the project before starting the file reader', () => {
  for (const path of [
    '../secret',
    '..\\key',
    'x/../y',
    'D:\\file',
    'a:b',
    '\\\\server\\share',
    'a. /b'
  ]) {
    expect(() => fileCommand('Windows', { action: 'read', path })).toThrow()
  }
  expect(
    effectiveRuntimeAccessMode({
      scope: 'runtime',
      accessMode: 'full',
      teamBinding: { teamGroupId: 't', memberId: 'm' }
    })
  ).toBe('team-read')
})

it.runIf(process.platform === 'win32')(
  'checks existing directories and rejects hard links before sharing',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'share-check-'))
    try {
      const root = join(dir, 'project')
      mkdirSync(root)
      writeFileSync(join(dir, 'outside'), 'private')
      await inspectTree(root)
      linkSync(join(dir, 'outside'), join(root, 'alias'))
      await expect(inspectTree(root)).rejects.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  20000
)
