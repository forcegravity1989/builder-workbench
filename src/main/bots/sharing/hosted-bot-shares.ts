import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import {
  SHARE_SERVER_URL,
  BOT_SHARE_PREFIX,
  isHostedBotId
} from '../../../shared/workbench/share-server'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import { ShareServiceError } from '../../artifacts/self-hosted-share-client'
import { fetchShare, nativeShareService } from '../../artifacts/self-hosted-share-runtime'
import { BotSharedVersionSchema, BotCloudOwnedShareSchema } from './bot-share-client'
import type { NotedCandidate } from './bot-package-export'

const api = `${SHARE_SERVER_URL}/api/bot-shares`
const owned = z.lazy(() =>
  BotCloudOwnedShareSchema.omit({ url: true })
    .extend({ id: z.string().refine(isHostedBotId), pinnedVersionId: z.string() })
    .transform((share) => ({ ...share, url: `${BOT_SHARE_PREFIX}${share.id}` }))
)

async function request(path: string, method: string, token?: string, body?: string) {
  const response = await fetchShare(api + path, {
    method,
    body,
    headers: {
      ...(token ? { 'x-upload-token': token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {})
    },
    redirect: 'error',
    signal: AbortSignal.timeout(body ? 120000 : 15000)
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401) {
      throw new ShareServiceError('unauthorized', 'Device token rejected.')
    }
    if (response.status === 404) {
      return null
    }
    if (response.status === 409) {
      return { moved: true } as const
    }
    throw new Error(`Bot share request failed (${response.status})`)
  }
  return { data: await readFetchResponseJsonWithinLimit(response, 4 * 1024 * 1024) }
}

export class HostedBotShares {
  async list() {
    const result = await nativeShareService().botRequest(({ uploadToken }) =>
      request('', 'GET', uploadToken)
    )
    if (!result || 'moved' in result) {
      throw new Error('Bot sharing unavailable')
    }
    return z.array(owned).parse(result.data)
  }
  async publish(
    name: string,
    candidate: NotedCandidate,
    link?: { shareId: string; expectedVersionId: string }
  ) {
    const { packageId, versionId, archiveSha256, botDigest, bot } = candidate.summary
    const archive = await readFile(candidate.archivePath)
    if (createHash('sha256').update(archive).digest('hex') !== archiveSha256) {
      throw new Error(BOT_SHARE_ERRORS.prepareAgain)
    }
    const body = JSON.stringify({
      name,
      packageId,
      versionId,
      archiveSha256,
      packageDigest: botDigest,
      displayName: bot.name,
      link,
      content: archive.toString('base64')
    })
    const result = await nativeShareService().botRequest(({ uploadToken }) =>
      request('', 'POST', uploadToken, body)
    )
    if (!result) {
      throw new Error(BOT_SHARE_ERRORS.stopped)
    }
    if ('moved' in result) {
      throw new Error(BOT_SHARE_ERRORS.moved)
    }
    const value = z.object({ share: owned, version: BotSharedVersionSchema }).parse(result.data)
    if (
      value.version.packageDigest !== botDigest ||
      value.version.archiveSha256 !== archiveSha256 ||
      value.share.pinnedVersionId !== versionId ||
      value.version.versionId !== versionId ||
      value.version.packageId !== packageId
    ) {
      throw new Error('Bot share version mismatch')
    }
    return value
  }
  async revoke(id: string) {
    const result = await nativeShareService().botRequest(({ uploadToken }) =>
      request(`/${id}`, 'DELETE', uploadToken)
    )
    return !!result && 'data' in result && result.data === true
  }
  async resolve(id: string, versionId?: string) {
    const result = await request(
      `/${id}${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''}`,
      'GET'
    )
    return result && 'data' in result ? BotSharedVersionSchema.parse(result.data) : result
  }
  async download(id: string, versionId: string) {
    const version = await this.resolve(id, versionId)
    if (!version || 'moved' in version) {
      return version
    }
    return {
      version,
      grant: {
        url: `${api}/${id}/archive?versionId=${encodeURIComponent(versionId)}`,
        expiresAt: new Date(Date.now() + 300000).toISOString()
      }
    }
  }
  readonly downloadPolicy = {
    allowedOrigins: [new URL(api).origin],
    requireHttps: true,
    fetcher: fetchShare
  }
}
