import { accounts } from './welink-business'
import { createServer } from 'node:http'

type Push = (
  assistant: string,
  groupId: string | null,
  text: string,
  atList?: string[]
) => string | null | Promise<string | null>

export function createWelinkPushServer(push: Push) {
  return createServer({ requestTimeout: 10000 }, async (req, res) => {
    const finish = (status: number, error?: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify(error ? { success: false, error } : { success: true }))
    }
    // Reject browser requests and DNS aliases before reading message content.
    const port = req.socket.localPort
    if (
      req.headers.origin !== undefined ||
      req.headers['sec-fetch-site'] !== undefined ||
      ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')
    ) {
      return finish(403, 'FORBIDDEN')
    }
    if (req.method === 'HEAD' && req.url === '/push') {
      res.writeHead(204, { 'X-Monica-Push': '1', Connection: 'close' })
      res.end()
      return
    }
    if (req.method !== 'POST' || req.url !== '/push') {
      return finish(404, 'NOT_FOUND')
    }
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return finish(415, 'EXPECTED_JSON')
    }
    const chunks: Buffer[] = []
    let size = 0
    let body: unknown
    try {
      for await (const chunk of req) {
        size += chunk.length
        if (size > 65536) {
          return finish(413, 'TOO_LARGE')
        }
        chunks.push(chunk)
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return finish(400, 'INVALID_JSON')
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Object.keys(body).some(
        (key) => !['assistant', 'groupId', 'text', 'atAccountList'].includes(key)
      )
    ) {
      return finish(400, 'INVALID_FIELDS')
    }
    const { assistant, groupId, text, atAccountList } = body as Record<string, unknown>
    if (
      typeof assistant !== 'string' ||
      !assistant.trim() ||
      typeof text !== 'string' ||
      !text.trim() ||
      (groupId !== undefined && (typeof groupId !== 'string' || !groupId.trim()))
    ) {
      return finish(400, 'INVALID_FIELDS')
    }
    const atList = accounts(atAccountList)
    if (atAccountList !== undefined && (!groupId || !atList)) {
      return finish(400, 'INVALID_MENTIONS')
    }
    try {
      const error = await push(assistant, groupId ?? null, text, atList)
      return error ? finish(409, error) : finish(200)
    } catch {
      return finish(500, 'SEND_FAILED')
    }
  })
}
