import { createServer, type IncomingHttpHeaders } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { connect, type Server, type Socket } from 'node:net'
import { createSelfSignedCertForHost } from '../../../src/main/network/node-env-proxy-fetch.test-fixture'

const fixtureHost = '1.1.1.1'

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected a loopback server port')
  }
  return address.port
}

export async function startProviderIconProxy() {
  const certificate = createSelfSignedCertForHost(fixtureHost)
  const image =
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#414ec6"/></svg>'
  const originRequests: { path: string | undefined; headers: IncomingHttpHeaders }[] = []
  const clientSockets = new Set<Socket>()
  const origin = createHttpsServer(certificate, (request, response) => {
    originRequests.push({ path: request.url, headers: request.headers })
    if (request.url === '/') {
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<head><link rel="icon" href="/logo.svg"></head>')
    } else if (request.url === '/logo.svg') {
      response.writeHead(200, { 'content-type': 'image/svg+xml' }).end(image)
    } else {
      response.writeHead(404).end()
    }
  })
  const proxy = createServer((_request, response) => response.writeHead(502).end())
  try {
    const originPort = await listen(origin)
    const destinations: string[] = []
    proxy.on('connect', (request, client, head) => {
      const destination = request.url ?? ''
      destinations.push(destination)
      if (destination !== `${fixtureHost}:443`) {
        client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
        return
      }
      const upstream = connect(originPort, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) {
          upstream.write(head)
        }
        client.pipe(upstream).pipe(client)
      })
      client.once('close', () => upstream.destroy())
      upstream.once('close', () => client.destroy())
      client.once('error', () => upstream.destroy())
      upstream.once('error', () => client.destroy())
    })
    proxy.on('connection', (client) => {
      clientSockets.add(client)
      client.once('close', () => clientSockets.delete(client))
    })
    const proxyPort = await listen(proxy)
    return {
      cert: certificate.cert,
      proxyUrl: `http://127.0.0.1:${proxyPort}`,
      baseUrl: `https://${fixtureHost}/v1`,
      destinations,
      originRequests,
      close() {
        for (const client of clientSockets) {
          client.destroy()
        }
        proxy.close()
        origin.close()
      }
    }
  } catch (error) {
    proxy.close()
    origin.close()
    throw error
  }
}
