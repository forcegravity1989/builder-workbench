import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import {
  ModelIdSchema,
  prioritizeAutoModels,
  ProviderProbeSchema,
  type ProviderProbe,
  type ProviderProbeResult,
  type ProviderProtocol
} from '../../../shared/workbench/agent-model-connection'
import { getMainHttpClient } from '../../network/http-client'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import type { createModelProviderStore } from './provider-store'

const PROBE_TIMEOUT_MS = 15_000
const RESPONSE_MAX_BYTES = 2 * 1024 * 1024
const MODEL_LIMIT = 500
const PROMPT = 'Reply with OK.'

function requestForProbe(
  url: URL,
  { protocol, model }: ProviderProbe,
  key: string | null
): RequestInit {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const path = url.pathname.replace(/\/+$/u, '')
  let body: Record<string, unknown> | undefined
  switch (protocol) {
    case 'openai-chat':
    case 'openai-responses':
      if (key) {
        headers.Authorization = `Bearer ${key}`
      }
      if (!model) {
        url.pathname = `${path}/models`
      } else if (protocol === 'openai-chat') {
        url.pathname = `${path}/chat/completions`
        body = { model, messages: [{ role: 'user', content: PROMPT }], max_completion_tokens: 256 }
      } else {
        url.pathname = `${path}/responses`
        body = { model, input: PROMPT, max_output_tokens: 256, store: false }
      }
      break
    case 'anthropic': {
      if (key) {
        headers['x-api-key'] = key
      }
      headers['anthropic-version'] = '2023-06-01'
      const versioned = path.endsWith('/v1') ? path : `${path}/v1`
      url.pathname = `${versioned}/${model ? 'messages' : 'models'}`
      if (model) {
        body = { model, messages: [{ role: 'user', content: PROMPT }], max_tokens: 64 }
      } else {
        url.searchParams.set('limit', String(MODEL_LIMIT))
      }
      break
    }
    case 'gemini': {
      if (key) {
        headers['x-goog-api-key'] = key
      }
      const versioned = /\/v\d+(?:(?:alpha|beta)\d*)?$/u.test(path) ? path : `${path}/v1beta`
      url.pathname = `${versioned}/models`
      if (model) {
        const id = model.replace(/^models\//u, '')
        url.pathname += `/${encodeURIComponent(id)}:generateContent`
        body = {
          contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
          generationConfig: { maxOutputTokens: 256 }
        }
      } else {
        url.searchParams.set('pageSize', String(MODEL_LIMIT))
      }
      break
    }
  }
  if (body) {
    headers['Content-Type'] = 'application/json'
  }
  return {
    headers,
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function isText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function hasModelResponse(protocol: ProviderProtocol, data: Record<string, unknown>): boolean {
  switch (protocol) {
    case 'openai-chat':
      return records(data.choices).some(
        ({ message }) => isRecord(message) && isText(message.content)
      )
    case 'openai-responses':
      return (
        data.status !== 'failed' &&
        records(data.output).some(
          ({ type, content }) =>
            type === 'message' &&
            records(content).some((part) => part.type === 'output_text' && isText(part.text))
        )
      )
    case 'anthropic':
      return records(data.content).some((part) => part.type === 'text' && isText(part.text))
    case 'gemini':
      return records(data.candidates).some(
        ({ content }) =>
          isRecord(content) &&
          records(content.parts).some((part) => part.thought !== true && isText(part.text))
      )
  }
}

function modelList(
  protocol: ProviderProtocol,
  data: Record<string, unknown>,
  key: string | null
): ProviderProbeResult {
  const entries = protocol === 'gemini' ? data.models : data.data
  if (!Array.isArray(entries)) {
    return { kind: 'invalid-response' }
  }
  const models = new Set<string>()
  for (const entry of records(entries)) {
    const raw =
      protocol === 'gemini' && typeof entry.name === 'string'
        ? entry.name.replace(/^models\//u, '')
        : entry.id
    const model = ModelIdSchema.safeParse(raw)
    if (model.success && (!key || !model.data.includes(key))) {
      models.add(model.data)
      if (models.size === MODEL_LIMIT) {
        break
      }
    }
  }
  return entries.length > 0 && models.size === 0
    ? { kind: 'invalid-response' }
    : { kind: 'model-list', models: prioritizeAutoModels([...models], (model) => model) }
}

function failure(status: number, model: string | undefined): ProviderProbeResult {
  if (status === 401 || status === 403) {
    return { kind: 'auth' }
  }
  if (status === 429) {
    return { kind: 'rate-limit' }
  }
  if (!model && (status === 404 || status === 405 || status === 501)) {
    return { kind: 'no-list' }
  }
  return { kind: 'unavailable' }
}

export async function probeModelProvider(
  input: ProviderProbe,
  store: Pick<ReturnType<typeof createModelProviderStore>, 'read'>,
  cancellation?: AbortSignal
): Promise<ProviderProbeResult> {
  if (cancellation?.aborted) {
    return { kind: 'cancelled' }
  }
  const parsed = ProviderProbeSchema.safeParse(input)
  if (!parsed.success) {
    return { kind: 'invalid-response' }
  }
  const probe = parsed.data
  const url = new URL(probe.baseUrl)
  let key = probe.key
  if (key === undefined && probe.providerId) {
    const saved = await store.read(probe.providerId)
    if (saved?.revision !== probe.expectedRevision) {
      return { kind: 'provider-changed' }
    }
    // Testing a different origin requires an explicitly supplied key, even when reusing one on save.
    if (saved?.endpoints.some(({ baseUrl }) => new URL(baseUrl).origin === url.origin)) {
      key = saved.key
    }
  }
  return probeModelEndpoint(probe, key ?? null, cancellation)
}

export async function probeModelEndpoint(
  probe: ProviderProbe,
  key: string | null,
  cancellation?: AbortSignal
): Promise<ProviderProbeResult> {
  const first = await sendProbe(probe, key, cancellation)
  if (
    probe.model ||
    key === null ||
    first.kind === 'model-list' ||
    first.kind === 'cancelled' ||
    first.kind === 'proxy-auth-failed'
  ) {
    return first
  }
  const fallback = await sendProbe(probe, null, cancellation)
  if (fallback.kind === 'model-list') {
    return { ...fallback, models: fallback.models.filter((model) => !model.includes(key)) }
  }
  return first
}

async function sendProbe(
  probe: ProviderProbe,
  key: string | null,
  cancellation?: AbortSignal
): Promise<ProviderProbeResult> {
  if (cancellation?.aborted) {
    return { kind: 'cancelled' }
  }
  const url = new URL(probe.baseUrl)
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout
  let response: Response
  try {
    const request = requestForProbe(url, probe, key)
    const client = getMainHttpClient()
    const init = { ...request, signal }
    response = client.fetchWithProxyAuthentication
      ? await client.fetchWithProxyAuthentication(url.href, init)
      : await client.fetch(url.href, init)
  } catch (error) {
    return cancellation?.aborted
      ? { kind: 'cancelled' }
      : isProxyAuthenticationError(error)
        ? { kind: 'proxy-auth-failed' }
        : { kind: 'unavailable' }
  }
  if (cancellation?.aborted) {
    await response.body?.cancel().catch(() => {})
    return { kind: 'cancelled' }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    return failure(response.status, probe.model)
  }
  try {
    const data = await readFetchResponseJsonWithinLimit<unknown>(response, RESPONSE_MAX_BYTES)
    if (cancellation?.aborted) {
      return { kind: 'cancelled' }
    }
    if (!isRecord(data) || data.error != null) {
      return { kind: 'invalid-response' }
    }
    if (!probe.model) {
      return modelList(probe.protocol, data, key)
    }
    return { kind: hasModelResponse(probe.protocol, data) ? 'model-response' : 'invalid-response' }
  } catch {
    if (cancellation?.aborted) {
      return { kind: 'cancelled' }
    }
    return { kind: signal.aborted ? 'unavailable' : 'invalid-response' }
  }
}
