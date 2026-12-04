import { readFileSync } from 'node:fs'

export async function getJson(base, path, init) {
  const response = await fetch(base + path, init)
  if (!response.ok) {
    throw new Error(`${init?.method ?? 'GET'} ${path} -> HTTP ${response.status}`)
  }
  return response.json()
}

export async function cdp(port, targetId, method, params = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener(
      'error',
      () => reject(new Error(`无法连接调试端口 ${port}（浏览器未启动或端口不对）`)),
      { once: true }
    )
  })
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} 30 秒无响应`)), 30_000)
      socket.addEventListener('message', (event) => {
        const data = JSON.parse(event.data)
        if (data.id !== 1) {
          return
        }
        clearTimeout(timer)
        if (data.error) {
          reject(new Error(`${method}: ${data.error.message}`))
        } else {
          resolve(data.result)
        }
      })
      socket.send(JSON.stringify({ id: 1, method, params }))
    })
  } finally {
    socket.close()
  }
}

export async function evaluate(port, targetId, expression) {
  const result = await cdp(port, targetId, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  })
  if (result.exceptionDetails) {
    throw new Error(
      `页面脚本异常: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`
    )
  }
  return result.result?.value ?? null
}

export function readExpression(source) {
  try {
    return readFileSync(source, 'utf8')
  } catch {
    return source
  }
}
