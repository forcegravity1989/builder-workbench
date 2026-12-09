import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { request, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import {
  CodexOptimizerDiagnosticsSchema,
  type CodexOptimizerDiagnostics
} from '../../shared/workbench/codex-request-optimizer'
import { readCodexDiagnosticThreads } from './codex-optimizer-diagnostic-threads'

export async function readCodexOptimizerDiagnostics(
  directory: string,
  enabled?: boolean
): Promise<CodexOptimizerDiagnostics> {
  let manifest: unknown
  try {
    manifest = JSON.parse(await readFile(join(directory, 'controller.json'), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && enabled !== true) {
      return { enabled: false, records: [], threads: {} }
    }
    throw error
  }
  const { port, key } = manifest as { port?: number; key?: string }
  if (
    !port ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !key ||
    !/^[a-f0-9]{64}$/.test(key)
  ) {
    throw new Error('Invalid Codex optimizer controller.')
  }

  const nonce = randomBytes(16).toString('hex')
  const sign = (tag: string, data: Uint8Array): Buffer =>
    createHmac('sha256', key).update(`${tag}:`).update(data).digest()
  const body = Buffer.from(
    JSON.stringify({ op: 'diagnostics', timestamp: Date.now() / 1000, enabled })
  )
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port,
        path: '/monica-control',
        method: 'POST',
        agent: false,
        headers: {
          'Content-Length': body.length,
          'X-Monica-Nonce': nonce,
          'X-Monica-Mac': sign(nonce, body).toString('hex')
        },
        signal: AbortSignal.timeout(3000)
      },
      resolve
    )
    outgoing.on('error', reject)
    outgoing.end(body)
  })
  const signature = response.headers['x-monica-mac']
  const length = Number(response.headers['content-length'])
  if (
    response.statusCode !== 200 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !Number.isInteger(length) ||
    length < 1 ||
    length > 1024 * 1024
  ) {
    response.destroy()
    throw new Error('Invalid Codex optimizer response.')
  }
  const chunks: Buffer[] = []
  let received = 0
  for await (const chunk of response) {
    received += chunk.length
    if (received > length) {
      throw new Error('Invalid Codex optimizer response length.')
    }
    chunks.push(chunk)
  }
  const payload = Buffer.concat(chunks)
  if (!timingSafeEqual(sign(`${nonce}-reply`, payload), Buffer.from(signature, 'hex'))) {
    throw new Error('Invalid Codex optimizer signature.')
  }
  const diagnostics = CodexOptimizerDiagnosticsSchema.parse(
    JSON.parse(payload.toString('utf8')).result
  )
  return { ...diagnostics, threads: readCodexDiagnosticThreads(diagnostics.records) }
}
