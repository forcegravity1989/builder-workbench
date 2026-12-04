#!/usr/bin/env node
// 连接用户自己的 Chrome/Edge 调试端口。不使用 web-access。
import process from 'node:process'

import { cdp, evaluate, getJson, readExpression } from './lib/cdp.mjs'

const [port, command, ...rest] = process.argv.slice(2)
if (!port || !command) {
  console.error('usage: node minutes-cdp.mjs <port> <version|new|list|navigate|eval|close> [args]')
  process.exit(2)
}
const base = `http://127.0.0.1:${port}`

try {
  switch (command) {
    case 'version': {
      console.log(JSON.stringify(await getJson(base, '/json/version')))
      break
    }
    case 'new': {
      const [url] = rest
      if (!url) {
        throw new Error('new 需要 <url>')
      }
      const target = await getJson(base, `/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
      console.log(JSON.stringify({ targetId: target.id }))
      break
    }
    case 'list': {
      const targets = await getJson(base, '/json/list')
      console.log(
        JSON.stringify(
          targets.map((item) => ({ targetId: item.id, url: item.url, title: item.title }))
        )
      )
      break
    }
    case 'navigate': {
      const [targetId, url] = rest
      if (!targetId || !url) {
        throw new Error('navigate 需要 <targetId> <url>')
      }
      await cdp(port, targetId, 'Page.enable')
      console.log(JSON.stringify(await cdp(port, targetId, 'Page.navigate', { url })))
      break
    }
    case 'eval': {
      const [targetId, source] = rest
      if (!targetId || !source) {
        throw new Error('eval 需要 <targetId> <js 或 js 文件路径>')
      }
      console.log(JSON.stringify(await evaluate(port, targetId, readExpression(source))))
      break
    }
    case 'close': {
      const [targetId] = rest
      if (!targetId) {
        throw new Error('close 需要 <targetId>')
      }
      const response = await fetch(`${base}/json/close/${targetId}`)
      if (!response.ok) {
        throw new Error(`close ${targetId} -> HTTP ${response.status}`)
      }
      console.log(JSON.stringify({ closed: true }))
      break
    }
    default:
      throw new Error(`未知命令 ${command}`)
  }
} catch (error) {
  console.error(String(error?.message ?? error))
  process.exit(1)
}
