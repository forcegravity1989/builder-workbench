import { once } from 'node:events'
import { createServer } from 'node:http'

// Count only the requested page, never favicon or other auxiliary requests.
export async function withBrowserDocument(
  path: string,
  html: (request: number) => string,
  run: (url: string, requests: () => number) => Promise<void>
) {
  let count = 0
  const server = createServer((req, res) => {
    if (req.url !== path || req.method !== 'GET') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(html(++count))
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('回环服务未启动')
    }
    await run(`http://127.0.0.1:${address.port}${path}`, () => count)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
