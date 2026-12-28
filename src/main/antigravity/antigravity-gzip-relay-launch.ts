// Attaches the in-process Antigravity gzip relay and local CONNECT 407 retry proxy to an
// `agy acp` launch: injects `--cloud_code_endpoint`, routes API-key `GOOGLE_GEMINI_BASE_URL`
// through the gzip relay, routes `HTTPS_PROXY`/`HTTP_PROXY` through the 407 retry proxy when
// an upstream HTTP/HTTPS proxy is configured, guarantees loopback NO_PROXY, and ties teardown
// to launch release.

import type { AntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import {
  AntigravityGzipRelay,
  DEFAULT_CLOUD_CODE_UPSTREAM,
  DEFAULT_GEMINI_API_UPSTREAM,
  ensureLoopbackNoProxy,
  isAntigravityGzipRelayEnabled
} from './antigravity-gzip-relay'
import { AntigravityProxyRetryServer } from './antigravity-proxy-retry-server'
import { hasRelayHttpProxyConfigured } from './antigravity-relay-upstream'

const CLOUD_CODE_FLAGS = new Set(['--cloud_code_endpoint', '-cloud_code_endpoint'])

export function extractCloudCodeEndpointArg(args: readonly string[]): {
  endpoint?: string
  rest: string[]
} {
  let endpoint: string | undefined
  const rest: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    if (CLOUD_CODE_FLAGS.has(arg)) {
      if (i + 1 < args.length) {
        endpoint = args[i + 1]
        i += 1
      }
      continue
    }
    const eqIndex = arg.indexOf('=')
    if (eqIndex > 0 && CLOUD_CODE_FLAGS.has(arg.slice(0, eqIndex))) {
      endpoint = arg.slice(eqIndex + 1)
      continue
    }
    rest.push(arg)
  }
  return { ...(endpoint ? { endpoint } : {}), rest }
}

function validHttpUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) {
    return undefined
  }
  try {
    const parsed = new URL(value.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.toString()
      : undefined
  } catch {
    return undefined
  }
}

export async function attachAntigravityGzipRelayToLaunch(input: {
  sessionId: string
  args: readonly string[]
  env: Record<string, string>
  inheritedEnv: NodeJS.ProcessEnv
  authMethod?: AntigravityChatAuthConfig['method']
  existingRelease?: () => Promise<void>
}): Promise<{
  args: string[]
  env: Record<string, string>
  release?: () => Promise<void>
  relayUrl?: string
  proxyRetryUrl?: string
}> {
  const combinedEnv: Record<string, string | undefined> = {
    ...input.inheritedEnv,
    ...input.env
  }

  let proxyRetryServer: AntigravityProxyRetryServer | null = null
  let proxyRetryUrl: string | undefined
  if (hasRelayHttpProxyConfigured(combinedEnv)) {
    const candidate = new AntigravityProxyRetryServer({ env: combinedEnv })
    try {
      proxyRetryUrl = await candidate.start()
      proxyRetryServer = candidate
    } catch {
      await candidate.close().catch(() => undefined)
    }
  }

  const nextEnv: Record<string, string> = { ...input.env }
  if (proxyRetryUrl) {
    nextEnv.HTTPS_PROXY = proxyRetryUrl
    nextEnv.https_proxy = proxyRetryUrl
    if (
      combinedEnv.HTTP_PROXY?.trim() ||
      combinedEnv.http_proxy?.trim() ||
      combinedEnv.ALL_PROXY?.trim() ||
      combinedEnv.all_proxy?.trim()
    ) {
      nextEnv.HTTP_PROXY = proxyRetryUrl
      nextEnv.http_proxy = proxyRetryUrl
    }
    ensureLoopbackNoProxy(nextEnv, input.inheritedEnv)
  }

  let relay: AntigravityGzipRelay | null = null
  let relayUrl: string | undefined
  let nextArgs: string[] = [...input.args]

  if (isAntigravityGzipRelayEnabled(combinedEnv)) {
    const { endpoint, rest } = extractCloudCodeEndpointArg(input.args)
    const cloudCodeUpstream = validHttpUrl(endpoint) ?? DEFAULT_CLOUD_CODE_UPSTREAM
    const existingGeminiBaseUrl = validHttpUrl(input.env.GOOGLE_GEMINI_BASE_URL)
    const geminiApiUpstream = existingGeminiBaseUrl ?? DEFAULT_GEMINI_API_UPSTREAM

    const candidate = new AntigravityGzipRelay({
      sessionId: input.sessionId,
      cloudCodeUpstream,
      geminiApiUpstream,
      env: combinedEnv
    })
    try {
      relayUrl = await candidate.start()
      relay = candidate
      nextArgs = [...rest, '--cloud_code_endpoint', relayUrl]
      ensureLoopbackNoProxy(nextEnv, input.inheritedEnv)
      if (input.authMethod === 'gemini-api-key' || existingGeminiBaseUrl !== undefined) {
        nextEnv.GOOGLE_GEMINI_BASE_URL = relayUrl
      }
    } catch {
      await candidate.close().catch(() => undefined)
    }
  }

  if (!relay && !proxyRetryServer) {
    return {
      args: [...input.args],
      env: input.env,
      ...(input.existingRelease ? { release: input.existingRelease } : {})
    }
  }

  const release = async (): Promise<void> => {
    await relay?.close().catch(() => undefined)
    await proxyRetryServer?.close().catch(() => undefined)
    await input.existingRelease?.().catch(() => undefined)
  }

  return {
    args: nextArgs,
    env: nextEnv,
    release,
    ...(relayUrl ? { relayUrl } : {}),
    ...(proxyRetryUrl ? { proxyRetryUrl } : {})
  }
}
