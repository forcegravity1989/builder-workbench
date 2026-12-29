import type { WebContents } from 'electron'
import {
  providerIconMimeType,
  type ProviderIconRequest,
  type ProviderIconSource
} from '../../../shared/workbench/provider-icon'
import { linkPreviewTarget } from '../../link-preview/link-preview-address-guard'
import { fetchLinkPreviewResource } from '../../link-preview/link-preview-page-fetch'
import { decodeHtmlBody } from '../../link-preview/link-preview-page-metadata'
import { findIconHref } from '../../network/page-metadata/html-head-tags'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import { createProviderIconAgentSelector } from './provider-icon-network'

type IconRoute = ReturnType<typeof createProviderIconAgentSelector>

const PAGE_TYPES = new Set(['text/html', 'application/xhtml+xml'])
const IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/svg+xml',
  'application/octet-stream'
])
const FETCH_TIMEOUT_MS = 5_000
const MAX_PAGE_BYTES = 256 * 1024
const MAX_REMOTE_IMAGE_BYTES = 512 * 1024

async function fetchIcon(
  url: URL,
  signal: AbortSignal,
  httpsAgent: IconRoute
): Promise<Uint8Array | null> {
  const resource = await fetchLinkPreviewResource(url.href, {
    kind: 'image',
    mimeTypes: IMAGE_TYPES,
    maxBytes: MAX_REMOTE_IMAGE_BYTES,
    httpsOnly: true,
    httpsAgent,
    signal
  })
  return resource && providerIconMimeType(resource.body) ? Uint8Array.from(resource.body) : null
}

async function readIcon(
  input: ProviderIconRequest,
  signal: AbortSignal,
  httpsAgent: IconRoute
): Promise<ProviderIconSource | null> {
  const target = linkPreviewTarget(input.url)
  if (!target || target.protocol !== 'https:') {
    return null
  }
  const home = new URL(target.origin)
  const fallback = new URL('/favicon.ico', home)
  if (input.kind === 'favicon') {
    const page = await fetchLinkPreviewResource(home.href, {
      kind: 'page',
      mimeTypes: PAGE_TYPES,
      maxBytes: MAX_PAGE_BYTES,
      httpsOnly: true,
      httpsAgent,
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)])
    })
    const href = page && findIconHref(decodeHtmlBody(page.body, page.contentType))
    const declared = href ? linkPreviewTarget(href, page?.url) : null
    if (declared?.protocol === 'https:' && declared.href !== fallback.href) {
      const bytes = await fetchIcon(declared, signal, httpsAgent)
      if (bytes) {
        return { bytes, canTryFallback: true }
      }
    }
  }
  const bytes = await fetchIcon(fallback, signal, httpsAgent)
  return bytes ? { bytes } : null
}

export function createProviderIconLoader(readProxySettings: () => NetworkProxySettings) {
  const pending = new WeakMap<WebContents, AbortController>()
  return async (
    input: ProviderIconRequest,
    sender: WebContents
  ): Promise<ProviderIconSource | null> => {
    pending.get(sender)?.abort()
    const operation = new AbortController()
    pending.set(sender, operation)
    const stop = () => operation.abort()
    sender.once('destroyed', stop)
    try {
      return await readIcon(
        input,
        AbortSignal.any([operation.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
        createProviderIconAgentSelector(readProxySettings())
      )
    } finally {
      sender.removeListener('destroyed', stop)
      if (pending.get(sender) === operation) {
        pending.delete(sender)
      }
    }
  }
}
