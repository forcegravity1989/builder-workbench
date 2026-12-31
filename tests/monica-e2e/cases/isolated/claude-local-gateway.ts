import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { z } from 'zod'

export const model = 'claude-sonnet-4-6'
const request = z.object({
  model: z.string(),
  max_tokens: z.number().positive(),
  stream: z.boolean().optional(),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() }))
})

function writeReply(response: ServerResponse, text: string, requested: string, stream: boolean) {
  const message = {
    id: `msg_${randomUUID().replaceAll('-', '')}`,
    type: 'message',
    role: 'assistant',
    model: requested,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 1 }
  }
  if (!stream) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({ ...message, stop_reason: 'end_turn', content: [{ type: 'text', text }] })
    )
    return
  }
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  const frames = [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 13 }
    },
    { type: 'message_stop' }
  ]
  for (const event of frames) {
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  }
  response.end()
}

export async function openGateway() {
  const turns = Array.from({ length: 2 }, () => ({
    prompt: `question-${randomUUID()}`,
    answer: `answer-${randomUUID()}`
  }))
  const seen: { model: string; number: number; continued: boolean }[] = []
  let probes = 0
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url?.split('?')[0] !== '/v1/messages') {
        res.writeHead(404).end()
        return
      }
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4_000_000) {
          throw new Error('请求超限')
        }
      }
      const parsed = JSON.parse(raw)
      if (parsed.max_tokens === 1 || parsed.max_output_tokens === 1) {
        probes++
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            type: 'error',
            error: { type: 'invalid_request_error', message: 'max_tokens must be at least 16' }
          })
        )
        return
      }
      const payload = request.parse(parsed)
      const last = payload.messages.findLast((m) => m.role === 'user')
      const number = turns.findIndex((turn) =>
        JSON.stringify(last?.content ?? '').includes(turn.prompt)
      )
      const turn = turns[number]
      if (turn && payload.stream) {
        const continued = payload.messages.some(
          (m) => m.role === 'assistant' && JSON.stringify(m.content ?? '').includes(turns[0].answer)
        )
        seen.push({ model: payload.model, number, continued })
      }
      writeReply(
        res,
        (payload.stream ? turn?.answer : undefined) ?? 'Auxiliary request',
        payload.model,
        !!payload.stream
      )
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('未取得测试网关地址')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    turns,
    seen,
    probes: () => probes,
    async close() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
  }
}
