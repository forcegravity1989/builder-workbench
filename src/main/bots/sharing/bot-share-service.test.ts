import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import { makeTestBot } from '../bot.test-fixture'
import { useBotToolCredentialsRoot } from '../bot-tool-credentials'
import { BotShareCandidates } from './bot-package-export'
import { BotShareClient } from './bot-share-client'
import { BotShareService } from './bot-share-service'
import { readBotShareable } from './bot-share-sources'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-bot-share-service-test-'))
  useBotToolCredentialsRoot(join(root, 'credentials'))
})

afterEach(async () => {
  useBotToolCredentialsRoot(null)
  await rm(root, { recursive: true, force: true })
})

// STA-16989: an older pick that finished late replaced the newer pick's preview, which then expired.
it("never lets an older build's preview replace the newer one's", async () => {
  const bot = makeTestBot({ id: '3f2b6c1e-8d4a-4b7e-9c1f-5a6d7e8f9a0b', name: 'Release notes' })
  const home = join(root, 'home')
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'SOUL.md'), '# Release notes\n')
  const shareable = await readBotShareable({ bot, home, automations: [] })
  let finishOlder: () => void = () => {}
  const olderRead = new Promise<void>((resolve) => {
    finishOlder = resolve
  })
  let reads = 0
  const candidates = new BotShareCandidates(join(root, 'candidates'))
  const service = new BotShareService({
    // Local-only builds never ask the cloud for the package id.
    client: new BotShareClient({
      auth: async () => {
        throw new Error('not signed in')
      }
    }),
    candidates,
    readShareable: async () => {
      reads += 1
      if (reads === 1) {
        await olderRead
      }
      return shareable
    }
  })
  try {
    const older = service.prepare(bot, {}, { localOnly: true })
    const newer = await service.prepare(bot, {}, { localOnly: true })

    finishOlder()

    await expect(older).rejects.toThrow(BOT_SHARE_ERRORS.prepareAgain)
    expect(candidates.get(newer.candidate.candidateId)).not.toBeNull()
  } finally {
    await candidates.dispose()
  }
})

import { vi } from 'vitest'
import { HostedBotShares } from './hosted-bot-shares'
import { parseBotShareId } from '../../../shared/skills/sharing/skill-share-link'
import { SHARE_SERVER_URL } from '../../../shared/workbench/share-server'

const gateway = vi.hoisted(() => ({ base: '', uploadToken: '' }))
vi.mock('../../artifacts/self-hosted-share-runtime', () => ({
  fetchShare: (input: string, init: RequestInit) =>
    fetch(String(input).replace(SHARE_SERVER_URL, gateway.base), init),
  nativeShareService: () => ({
    botRequest: (send: (credentials: typeof gateway) => unknown) => send(gateway)
  })
}))

it('publishes a reviewed bot to bw-share and reads the pinned archive without Orca auth', async () => {
  const helpers = '../../../../services/bw-share/test/helpers.mjs'
  const { startTestServer } = await import(helpers)
  const server = await startTestServer()
  const candidates = new BotShareCandidates(join(root, 'candidates'))
  try {
    gateway.base = server.base
    gateway.uploadToken = (await server.clientTokens.issue()).token
    const bot = makeTestBot({ id: '3f2b6c1e-8d4a-4b7e-9c1f-5a6d7e8f9a0b', name: 'Release notes' })
    const home = join(root, 'home')
    await mkdir(home)
    await writeFile(join(home, 'SOUL.md'), '# Release notes\n')
    const client = new BotShareClient({
      auth: async () => {
        throw new Error('unexpected Orca auth')
      }
    })
    client.hosted = new HostedBotShares()
    const service = new BotShareService({
      client,
      candidates,
      readShareable: () => readBotShareable({ bot, home, automations: [] }),
      download: { temporaryRoot: root, allowedOrigins: [], requireHttps: true }
    })
    const first = await service.prepare(bot, {})
    const published = await service.publish(bot, first.candidate.candidateId, '')
    if (published.status !== 'ok') throw new Error('publish failed')
    const { share } = published.value
    expect(parseBotShareId(share.url)).toBe(share.id)
    expect(await service.review(share.id)).toBeTruthy()
    const next = await service.prepare(bot, {})
    const updated = await service.update(bot, next.candidate.candidateId, 'updated', {
      shareId: share.id,
      expectedVersionId: share.pinnedVersionId
    })
    expect(updated).toMatchObject({ status: 'ok', value: { share: { url: share.url } } })
    expect(await service.review(share.id, share.pinnedVersionId)).toBeNull()
    expect(await service.review(share.id)).toBeTruthy()
    await service.stop(share.id, bot.id)
    expect(await service.review(share.id)).toBeNull()
  } finally {
    await candidates.dispose()
    await server.close()
  }
}, 30000)
